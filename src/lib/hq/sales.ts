import "server-only";
import { cache } from "react";
import { db } from "../desk/db";
import { type Read, read, readOne } from "../driver";
import { type Task, type TaskInput, newId } from "./data";
import { assertWritableColumns } from "./protected-fields";
import type { Onboarding } from "./sales-model";

// Clients, CRM contacts, contracts and their timelines. Callers check access first.

const day = (col: string) => `coalesce(to_char(${col}, 'YYYY-MM-DD'), '')`;
const iso = (col: string) => `coalesce(to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '')`;
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

export type FieldMap = Record<string, readonly [column: string, cast: string]>;

/** One statement for `batch()`. */
export type Stmt = [text: string, params?: unknown[]];

/** Statements to run with a new row, given its id (an activity line, say). */
export type Also = (id: string) => Stmt[];

/** Inserts a row and fills in the patch, plus anything `also` adds, in one round trip. */
export async function insertPatched(insert: Stmt, table: string, id: string, patch: Record<string, unknown>, fields: FieldMap, also?: Also) {
  const set = patchStmt(table, id, patch, fields);
  await (await db()).batch([insert, ...(set ? [set] : []), ...(also?.(id) ?? [])]);
}

/** The ids among `values` that are active people: listPeople().find(active) for a few ids, without reading everyone. */
export function activePeopleRead(values: readonly unknown[]): Read<Set<number>> {
  const ids = [...new Set(values.filter((v) => v !== "" && v !== null && v !== undefined).map(Number).filter(Number.isSafeInteger))];
  if (!ids.length) return { stmts: [], map: () => new Set() };
  return read(`select id::int from desk_users where id = any($1::bigint[]) and active`, [ids], (rows) => new Set(rows.map((r) => Number(r.id))));
}

/** A person's id from a form if they're active, else null (blank means nobody). `active` comes from activePeopleRead. */
export const activePerson = (v: unknown, active: Set<number>) => (v === "" || v === null || v === undefined || !active.has(Number(v)) ? null : Number(v));

/** Checks a few people ids from a form in one query. */
export async function activePeople(values: readonly unknown[]) {
  return readOne(await db(), activePeopleRead(values));
}

/** Updates only the fields given. Blank dates and numbers become null. */
export async function patchRow(table: string, id: string, patch: Record<string, unknown>, fields: FieldMap) {
  const stmt = patchStmt(table, id, patch, fields);
  if (stmt) await (await db()).query(...stmt);
}

/**
 * The "col = $n::cast" pairs for an update, adding their values to `params`. Only keys in the field
 * map are written (anything else a caller passes is dropped), and never a protected column.
 */
export function assignments(table: string, patch: Record<string, unknown>, fields: FieldMap, params: unknown[]) {
  const sets: string[] = [];
  for (const [k, v] of Object.entries(patch)) {
    if (!Object.hasOwn(fields, k)) continue;
    const [col, cast] = fields[k];
    assertWritableColumns(table, [col]);
    const value = cast === "jsonb" ? JSON.stringify(v ?? null) : v === "" && cast !== "text" ? null : v;
    params.push(value);
    sets.push(`${col} = $${params.length}::${cast}`);
  }
  return sets;
}

/** patchRow's statement, for `batch()` (null when nothing in the patch is a known field). */
export function patchStmt(table: string, id: string, patch: Record<string, unknown>, fields: FieldMap): [string, unknown[]] | null {
  const params: unknown[] = [id];
  const sets = assignments(table, patch, fields, params);
  if (!sets.length) return null;
  return [`update ${table} set ${sets.join(", ")}, updated_at = now() where id = $1`, params];
}

/* ── Timelines (the shared activity log) ─────────────────────────────── */

export type TimelineEntry = { id: number; at: string; actor: string; type: string; text: string };

type Actor = { id: number; name: string; email: string };

/**
 * Deletes a row and adds a line to its timeline in one statement. `summary` is SQL over the
 * deleted row `d`, such as `'Deleted the client ' || d.name`. Returns the row, or null if it wasn't there.
 */
export async function deleteWithActivity(table: string, id: string, actor: Actor, refType: string, type: string, summary: string) {
  const rows = await (await db()).query(
    `with d as (delete from ${table} where id = $1 returning *), a as (
       insert into desk_audit (actor, actor_email, actor_id, action, target, summary, ref_type, ref_id)
       select $2::text, $3::text, $4::bigint, $5::text, $6::text || ':' || d.id, left(${summary}, 1000), $6::text, d.id from d
     )
     select * from d`,
    [id, actor.name, actor.email, actor.id, `activity.${type}`, refType],
  );
  return rows[0] ?? null;
}

/** Adds a line to a record's timeline, which is also the Activity log. */
export async function logActivity(actor: { id: number; name: string; email: string }, refType: string, refId: string, type: string, text: string) {
  await (await db()).query(...activityStmt(actor, refType, refId, type, text));
}

/** logActivity's statement, for `batch()` with the change it records. */
export function activityStmt(actor: { id: number; name: string; email: string }, refType: string, refId: string, type: string, text: string): [string, unknown[]] {
  return [
    `insert into desk_audit (actor, actor_email, actor_id, action, target, summary, ref_type, ref_id) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [actor.name, actor.email, actor.id, `activity.${type}`, `${refType}:${refId}`, text.slice(0, 1000), refType, refId],
  ];
}

export async function timeline(refType: string, refId: string): Promise<TimelineEntry[]> {
  const rows = await (await db()).query(
    `select id::int, ${iso("at")} as at, actor, coalesce(nullif(split_part(action, '.', 2), ''), action) as type, summary as text
     from desk_audit where (ref_type = $1 and ref_id = $2)
       -- a lead from the Calling Desk brings along what happened there
       or ($1 = 'contact' and ref_type = 'prospect' and ref_id in (select id from hq_prospects where contact_id = $2))
     order by desk_audit.at desc, desk_audit.id desc limit 60`,
    [refType, refId],
  );
  return rows as TimelineEntry[];
}

/** How many follow-ups each person logged since a date (calls, WhatsApp, email, meetings), for KPIs. */
export async function touchesSince(since: string) {
  const rows = await (await db()).query(
    `select actor_id::int as "userId", count(*)::int as n from desk_audit
     where ref_type = 'contact' and action in ('activity.call', 'activity.whatsapp', 'activity.email', 'activity.meeting')
       and (at at time zone 'Africa/Lagos')::date >= $1::date and actor_id is not null group by actor_id`,
    [since],
  );
  return new Map(rows.map((r) => [Number(r.userId), Number(r.n)]));
}

/* ── Clients ─────────────────────────────────────────────────────────── */

export type Client = {
  id: string;
  name: string;
  service: string;
  status: string;
  health: string;
  fee: number | null;
  currency: string;
  billing: string;
  payMode: string;
  payDay: number | null;
  startDate: string;
  endDate: string;
  leadId: number | null;
  pointId: number | null;
  nextDeliverable: string;
  nextDate: string;
  contactName: string;
  contactRole: string;
  email: string;
  phone: string;
  links: { drive?: string; portal?: string; contract?: string };
  notes: string;
  onb: Onboarding | null;
  leavingOn: string;
};

const CLIENT_COLS = `id, name, service, status, health, fee, currency, billing, pay_mode as "payMode", pay_day as "payDay",
  ${day("start_date")} as "startDate", ${day("end_date")} as "endDate", lead_id::int as "leadId", point_id::int as "pointId",
  next_deliverable as "nextDeliverable", ${day("next_date")} as "nextDate", contact_name as "contactName", contact_role as "contactRole",
  email, phone, links, notes, onb, coalesce(extra->'offb'->>'lastDay', '') as "leavingOn"`;

const toClient = (r: Record<string, unknown>) => ({ ...r, fee: num(r.fee), billing: r.billing || "monthly", status: r.status || "active" }) as Client;

/** Cached for the request: the frame, the page and its parts share one read. */
export const listClientsFull = cache(readListClientsFull);

async function readListClientsFull(): Promise<Client[]> {
  return (await (await db()).query(`select ${CLIENT_COLS} from hq_clients order by name`)).map(toClient);
}

export const clientRead = (id: string): Read<Client | null> =>
  read(`select ${CLIENT_COLS} from hq_clients where id = $1`, [id], (rows) => (rows[0] ? toClient(rows[0]) : null));

export async function getClient(id: string) {
  return readOne(await db(), clientRead(id));
}

const CLIENT_FIELDS: FieldMap = {
  name: ["name", "text"],
  service: ["service", "text"],
  status: ["status", "text"],
  health: ["health", "text"],
  fee: ["fee", "numeric"],
  currency: ["currency", "text"],
  billing: ["billing", "text"],
  payMode: ["pay_mode", "text"],
  payDay: ["pay_day", "integer"],
  startDate: ["start_date", "date"],
  endDate: ["end_date", "date"],
  leadId: ["lead_id", "bigint"],
  pointId: ["point_id", "bigint"],
  nextDeliverable: ["next_deliverable", "text"],
  nextDate: ["next_date", "date"],
  contactName: ["contact_name", "text"],
  contactRole: ["contact_role", "text"],
  email: ["email", "text"],
  phone: ["phone", "text"],
  links: ["links", "jsonb"],
  notes: ["notes", "text"],
  onb: ["onb", "jsonb"],
};

/** Adds a client, and runs `also` with it, in one round trip. */
export async function createClient(c: Partial<Client> & { name: string }, by: number, also?: Also) {
  const id = newId();
  await insertPatched([`insert into hq_clients (id, name, created_by) values ($1, $2, $3)`, [id, c.name, by]], "hq_clients", id, { health: "good", links: {}, ...c }, CLIENT_FIELDS, also);
  return id;
}

export const updateClient = (id: string, patch: Partial<Client>) => patchRow("hq_clients", id, patch, CLIENT_FIELDS);

/** updateClient's statement, for `batch()` (null when the patch changes nothing). */
export const updateClientStmt = (id: string, patch: Partial<Client>) => patchStmt("hq_clients", id, patch, CLIENT_FIELDS);

export async function deleteClient(id: string) {
  await (await db()).query(`delete from hq_clients where id = $1`, [id]);
}

/* ── CRM contacts ────────────────────────────────────────────────────── */

export type Contact = {
  id: string;
  kind: string;
  name: string;
  company: string;
  role: string;
  industry: string;
  email: string;
  phone: string;
  whatsapp: string;
  instagram: string;
  linkedin: string;
  website: string;
  location: string;
  stage: string;
  ownerId: number | null;
  nextDate: string;
  nextAction: string;
  lastTouch: string;
  service: string;
  relType: string;
  value: number | null;
  currency: string;
  source: string;
  tags: string[];
  talentIds: string[];
  clientId: string | null;
  applicationId: string | null;
  wonAt: string;
  batch: string;
  notes: string;
  createdAt: string;
};

const CONTACT_COLS = `id, kind, name, company, role, industry, email, phone, whatsapp, instagram, linkedin, website, location, stage,
  owner_id::int as "ownerId", ${day("next_date")} as "nextDate", next_action as "nextAction", ${iso("last_touch")} as "lastTouch",
  service, rel_type as "relType", value, currency, source, tags, talent_ids as "talentIds", client_id as "clientId",
  application_id as "applicationId", ${iso("won_at")} as "wonAt", batch, notes, ${iso("created_at")} as "createdAt"`;

const toContact = (r: Record<string, unknown>) => ({ ...r, value: num(r.value), kind: r.kind || "sales" }) as Contact;

export async function listContactsFull(kind?: string): Promise<Contact[]> {
  const rows = await (await db()).query(`select ${CONTACT_COLS} from hq_contacts ${kind ? "where kind = $1" : ""} order by next_date nulls last, name`, kind ? [kind] : []);
  return rows.map(toContact);
}

/** What the Marketing overview counts: each contact's source, when it came in and whether it was won. */
export async function listContactLeads(): Promise<Pick<Contact, "source" | "createdAt" | "stage">[]> {
  return (await (await db()).query(`select source, ${iso("created_at")} as "createdAt", stage from hq_contacts order by next_date nulls last, name`)) as Pick<
    Contact,
    "source" | "createdAt" | "stage"
  >[];
}

export const contactRead = (id: string): Read<Contact | null> =>
  read(`select ${CONTACT_COLS} from hq_contacts where id = $1`, [id], (rows) => (rows[0] ? toContact(rows[0]) : null));

export async function getContact(id: string) {
  return readOne(await db(), contactRead(id));
}

const CONTACT_FIELDS: FieldMap = {
  kind: ["kind", "text"],
  name: ["name", "text"],
  company: ["company", "text"],
  role: ["role", "text"],
  industry: ["industry", "text"],
  email: ["email", "text"],
  phone: ["phone", "text"],
  whatsapp: ["whatsapp", "text"],
  instagram: ["instagram", "text"],
  linkedin: ["linkedin", "text"],
  website: ["website", "text"],
  location: ["location", "text"],
  stage: ["stage", "text"],
  ownerId: ["owner_id", "bigint"],
  nextDate: ["next_date", "date"],
  nextAction: ["next_action", "text"],
  lastTouch: ["last_touch", "timestamptz"],
  service: ["service", "text"],
  relType: ["rel_type", "text"],
  value: ["value", "numeric"],
  currency: ["currency", "text"],
  source: ["source", "text"],
  tags: ["tags", "text[]"],
  talentIds: ["talent_ids", "text[]"],
  clientId: ["client_id", "text"],
  wonAt: ["won_at", "timestamptz"],
  notes: ["notes", "text"],
};

/** Adds a contact, and runs `also` with it, in one round trip. */
export async function createContact(c: Partial<Contact> & { name: string }, by: number, also?: Also) {
  const id = newId();
  await insertPatched([`insert into hq_contacts (id, name, created_by) values ($1, $2, $3)`, [id, c.name, by]], "hq_contacts", id, c, CONTACT_FIELDS, also);
  return id;
}

export const updateContact = (id: string, patch: Partial<Contact>) => patchRow("hq_contacts", id, patch, CONTACT_FIELDS);

/** updateContact's statement, for `batch()` (null when the patch changes nothing). */
export const updateContactStmt = (id: string, patch: Partial<Contact>) => patchStmt("hq_contacts", id, patch, CONTACT_FIELDS);

export async function deleteContact(id: string) {
  await (await db()).query(`delete from hq_contacts where id = $1`, [id]);
}

/* ── Contracts ───────────────────────────────────────────────────────── */

export type Contract = {
  id: string;
  kind: string;
  status: string;
  clientId: string | null;
  talentId: string | null;
  party: string;
  title: string;
  start: string;
  end: string;
  renewal: string;
  noticeDays: number;
  value: number | null;
  period: string;
  currency: string;
  ownerId: number | null;
  link: string;
  notes: string;
  history: { start: string; end: string; value: number | null; at: string }[];
};

const CONTRACT_COLS = `id, kind, status, client_id as "clientId", talent_id as "talentId", party, title, ${day("start_date")} as start,
  ${day("end_date")} as "end", renewal, notice_days as "noticeDays", value, period, currency, owner_id::int as "ownerId", link, notes, history`;

const toContract = (r: Record<string, unknown>) => ({ ...r, value: num(r.value), noticeDays: Number(r.noticeDays ?? 30) }) as Contract;

/** Cached for the request: the frame, the page and its parts share one read. */
export const listContracts = cache(readListContracts);

async function readListContracts(): Promise<Contract[]> {
  return (await (await db()).query(`select ${CONTRACT_COLS} from hq_contracts order by end_date nulls last`)).map(toContract);
}

export const contractRead = (id: string): Read<Contract | null> =>
  read(`select ${CONTRACT_COLS} from hq_contracts where id = $1`, [id], (rows) => (rows[0] ? toContract(rows[0]) : null));

export async function getContract(id: string) {
  return readOne(await db(), contractRead(id));
}

const CONTRACT_FIELDS: FieldMap = {
  kind: ["kind", "text"],
  status: ["status", "text"],
  clientId: ["client_id", "text"],
  talentId: ["talent_id", "text"],
  party: ["party", "text"],
  title: ["title", "text"],
  start: ["start_date", "date"],
  end: ["end_date", "date"],
  renewal: ["renewal", "text"],
  noticeDays: ["notice_days", "integer"],
  value: ["value", "numeric"],
  period: ["period", "text"],
  currency: ["currency", "text"],
  ownerId: ["owner_id", "bigint"],
  link: ["link", "text"],
  notes: ["notes", "text"],
  history: ["history", "jsonb"],
};

/**
 * Adds a contract (no id) or changes one, and runs `also` with it, in one round trip. Changing one
 * that isn't there changes nothing; `also` still runs.
 */
export async function saveContract(id: string | null, c: Partial<Contract>, by: number, also?: Also) {
  const cid = id ?? newId();
  if (!id) await insertPatched([`insert into hq_contracts (id, created_by) values ($1, $2)`, [cid, by]], "hq_contracts", cid, c, CONTRACT_FIELDS, also);
  else {
    const set = patchStmt("hq_contracts", cid, c, CONTRACT_FIELDS);
    await (await db()).batch([...(set ? [set] : []), ...(also?.(cid) ?? [])]);
  }
  return cid;
}

export async function deleteContract(id: string) {
  await (await db()).query(`delete from hq_contracts where id = $1`, [id]);
}

/**
 * One client agreement for each live client that has none (a blank status counts as active, as
 * listClientsFull reads it), from the client's own dates, fee and lead, as saveContract would
 * make it. Two round trips however many there are. Returns how many were missing.
 */
export async function addMissingClientContracts(by: number) {
  const q = await db();
  const missing = (await q.query(
    `select id from hq_clients c where coalesce(nullif(c.status, ''), 'active') in ('active', 'onboarding', 'paused')
       and not exists (select 1 from hq_contracts k where k.client_id = c.id)`,
  )) as { id: string }[];
  if (!missing.length) return 0;
  await q.query(
    `insert into hq_contracts (id, created_by, kind, status, client_id, title, start_date, end_date, renewal, notice_days, value, currency, period, owner_id, updated_at)
     select m.id, $2::bigint, 'client', 'active', c.id, c.service, c.start_date, c.end_date, 'manual', 30, c.fee, c.currency,
       case when c.billing = 'project' then 'total' else 'month' end, c.lead_id, now()
     from jsonb_to_recordset($1::jsonb) as m(id text, client_id text) join hq_clients c on c.id = m.client_id
     where not exists (select 1 from hq_contracts k where k.client_id = c.id)`,
    [JSON.stringify(missing.map((c) => ({ id: newId(), client_id: c.id }))), by],
  );
  return missing.length;
}

/** Ends every contract for a client that isn't already ended. */
export async function endClientContracts(clientId: string) {
  await (await db()).query(...endClientContractsStmt(clientId));
}

/** endClientContracts's statement, for `batch()`. */
export const endClientContractsStmt = (clientId: string): Stmt => [
  `update hq_contracts set status = 'ended', updated_at = now() where client_id = $1 and status <> 'ended'`,
  [clientId],
];

/**
 * Ticks or unticks one onboarding step (by its place in the list), changing only that step. Returns
 * false when the client or the step isn't there.
 */
export async function tickOnbStep(clientId: string, index: number, done: boolean, by: number) {
  if (!Number.isInteger(index) || index < 0) return false;
  const rows = await (await db()).query(
    `update hq_clients set onb = jsonb_set(onb, array['steps', ($2::int)::text], (onb->'steps'->$2::int) || jsonb_build_object('done', $3::boolean, 'doneBy', $4::bigint, 'doneAt', $5::text)),
       updated_at = now()
     where id = $1 and jsonb_typeof(onb->'steps'->$2::int) = 'object' returning id`,
    [clientId, index, done, done ? by : null, done ? new Date().toISOString() : null],
  );
  return rows.length > 0;
}

/* ── Tasks made from clients and contracts ───────────────────────────── */

/**
 * data.createTask's insert for any number of tasks in one statement, for `batch()`: the same
 * columns and the same defaults. Returns the new ids in order.
 */
export function newTasksStmt(tasks: readonly (TaskInput & { title: string })[], by: number): { ids: string[]; stmt: Stmt } {
  const rows = tasks.map((t) => ({
    id: newId(),
    title: t.title,
    assignee_id: t.assigneeId ?? null,
    due: t.due || null,
    status: t.status || "todo",
    priority: t.priority || "normal",
    estimate: t.estimate ?? null,
    notes: t.notes ?? "",
    client_id: t.clientId || null,
    checklist: t.checklist ?? [],
    repeat: t.repeat ?? "",
    sop_id: t.sopId ?? null,
  }));
  return {
    ids: rows.map((r) => r.id),
    stmt: [
      `insert into hq_tasks (id, title, assignee_id, due, status, priority, estimate, notes, client_id, checklist, repeat, sop_id, created_by, tactic_id, tactic_week)
       select t.id, t.title, t.assignee_id, t.due, t.status, t.priority, t.estimate, t.notes, t.client_id, t.checklist, t.repeat, t.sop_id, $2::bigint, null::text, null::integer
       from jsonb_to_recordset($1::jsonb) as t(id text, title text, assignee_id bigint, due date, status text, priority text, estimate integer, notes text,
         client_id text, checklist jsonb, repeat text, sop_id text)`,
      [JSON.stringify(rows), by],
    ],
  };
}

/** Of the tasks a client's onboarding steps point at, the ones that are done. */
export const doneOnbTasksRead = (clientId: string): Read<Set<string>> =>
  read(
    `select id from hq_tasks where status = 'done' and id in (select jsonb_array_elements(onb->'steps')->>'taskId' from hq_clients where id = $1 and jsonb_typeof(onb->'steps') = 'array')`,
    [clientId],
    (rows) => new Set(rows.map((r) => String(r.id))),
  );

/** Of all tasks, the ones for a client (the Clients page's list). */
export const clientTasksRead = read(
  `select id, title, assignee_id::int as "assigneeId", ${day("due")} as due, status, priority, estimate, notes, client_id as "clientId",
     checklist, repeat, ${iso("done_at")} as "doneAt", coalesce(to_char(done_at at time zone 'Africa/Lagos', 'YYYY-MM-DD'), '') as "doneDay",
     sop_id as "sopId", carried, created_by::int as "createdBy", tactic_id as "tacticId", tactic_week as "tacticWeek", coalesce(focus_mins, 0)::int as "focusMins"
   from hq_tasks where client_id <> '' order by due nulls last, title`,
  undefined,
  (rows) => rows as Task[],
);

/* ── Onboarding template ─────────────────────────────────────────────── */

export const onbTemplateRead: Read<{ t: string; day: number; who: "lead" | "point" }[] | null> = read(
  `select value from hq_settings where key = 'onboarding'`,
  undefined,
  (rows) => (rows[0]?.value?.steps as { t: string; day: number; who: "lead" | "point" }[] | undefined) ?? null,
);

export async function getOnbTemplate() {
  return readOne(await db(), onbTemplateRead);
}

export async function saveOnbTemplate(steps: { t: string; day: number; who: string }[], by: number) {
  await (await db()).query(
    `insert into hq_settings (key, value, updated_by) values ('onboarding', $1::jsonb, $2)
     on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`,
    [JSON.stringify({ steps, updatedAt: new Date().toISOString(), by }), by],
  );
}
