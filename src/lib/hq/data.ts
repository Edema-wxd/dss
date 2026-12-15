import "server-only";
import { cache } from "react";
import { randomBytes } from "node:crypto";
import { db } from "../desk/db";
import { type Read, read, readOne } from "../driver";
import { cleanRoles, type Role } from "./access";
import { kpiPercent, lagosToday, periodKey, periodStart } from "./work";
import { byCur } from "./money";
import { assertWritableColumns } from "./protected-fields";

// Reading and writing HQ's day-to-day work: people, tasks, standups, KPIs, procedures and
// settings, plus the read-only client and CRM figures Today and the Command centre show.
// Every caller checks access first (src/lib/desk/auth.ts requireModule).

/** A new document id, in the same style as HQ's: 20 url-safe characters. */
export const newId = () => randomBytes(15).toString("base64url");

type Stmt = [text: string, params: unknown[]];

/** store.audit()'s insert, for `batch()` alongside the change it records. */
export function auditStmt(e: { actor: string; actorEmail: string; action: string; target: string; summary: string }): Stmt {
  return [
    // clock_timestamp: several lines in one batch keep their order in the log
    `insert into desk_audit (at, actor, actor_email, action, target, summary, changes) values (clock_timestamp(), $1, $2, $3, $4, $5, null)`,
    [e.actor, e.actorEmail, e.action, e.target, e.summary.slice(0, 1000)],
  ];
}

/** Runs statements in one round trip (one transaction), skipping any left out. */
export async function batch(stmts: readonly (Stmt | null | undefined | false)[]) {
  const list = stmts.filter((x): x is Stmt => !!x);
  if (list.length) await (await db()).batch(list);
}

// Dates come back as plain strings, so a server in another time zone can't shift them.
const day = (col: string) => `coalesce(to_char(${col}, 'YYYY-MM-DD'), '')`;
const iso = (col: string) => `coalesce(to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '')`;
const lagosDay = (col: string) => `coalesce(to_char(${col} at time zone 'Africa/Lagos', 'YYYY-MM-DD'), '')`;
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

/* ── People ──────────────────────────────────────────────────────────── */

export type Person = {
  id: number;
  name: string;
  email: string;
  roles: Role[];
  active: boolean;
  title: string;
  hours: number | null;
  whatsapp: string;
  notifyEmail: string;
  notifyMode: string;
  kpiSelf: boolean;
};

/** Cached for the request: the frame, the page and its parts share one read. */
export const listPeople = cache(readListPeople);

const PERSON_COLS = `id::int, name, email, roles, active, title, hours, whatsapp, notify_email as "notifyEmail", notify_mode as "notifyMode",
       kpi_self as "kpiSelf"`;

export const peopleRead: Read<Person[]> = read(`select ${PERSON_COLS} from desk_users order by name`, [], (rows) => rows.map((r) => ({ ...r, roles: cleanRoles(r.roles) })) as Person[]);

async function readListPeople(): Promise<Person[]> {
  return readOne(await db(), peopleRead);
}

/** One person, active or not, or null. */
export const personRead = (id: number): Read<Person | null> =>
  read(`select ${PERSON_COLS} from desk_users where id = $1`, [Number.isSafeInteger(id) ? id : 0], (rows) =>
    rows[0] ? ({ ...rows[0], roles: cleanRoles(rows[0].roles) } as Person) : null,
  );

export async function getPerson(id: number) {
  return readOne(await db(), personRead(id));
}

type ProfileInput = Partial<Pick<Person, "name" | "title" | "hours" | "whatsapp" | "notifyEmail" | "notifyMode">>;

/** updateProfile's statement, for `batch()`. */
export function updateProfileStmt(id: number, p: ProfileInput): Stmt {
  return [
    `update desk_users set name = coalesce($2, name), title = coalesce($3, title), hours = case when $8 then $4::integer else hours end,
       whatsapp = coalesce($5, whatsapp), notify_email = coalesce($6, notify_email), notify_mode = coalesce($7, notify_mode) where id = $1`,
    [id, p.name ?? null, p.title ?? null, p.hours ?? null, p.whatsapp ?? null, p.notifyEmail ?? null, p.notifyMode ?? null, "hours" in p],
  ];
}

export async function updateProfile(id: number, p: ProfileInput) {
  await (await db()).query(...updateProfileStmt(id, p));
}

export async function setKpiSelf(id: number, on: boolean) {
  await (await db()).query(`update desk_users set kpi_self = $2 where id = $1`, [id, on]);
}

/* ── Clients and CRM (read-only until Phase 3) ───────────────────────── */

export type ClientLite = { id: string; name: string; status: string; health: string; nextDate: string; nextDeliverable: string; endDate: string; leadId: number | null };

/** Cached for the request: the frame, the page and its parts share one read. */
export const listClients = cache(readListClients);

async function readListClients(): Promise<ClientLite[]> {
  return (await (await db()).query(
    `select id, name, status, health, ${day("next_date")} as "nextDate", next_deliverable as "nextDeliverable", ${day("end_date")} as "endDate",
       lead_id::int as "leadId" from hq_clients order by name`,
  )) as ClientLite[];
}

export type ContactLite = {
  id: string;
  name: string;
  company: string;
  kind: string;
  stage: string;
  ownerId: number | null;
  nextDate: string;
  nextAction: string;
  value: number | null;
  currency: string;
  wonAt: string;
  phone: string;
  whatsapp: string;
  email: string;
};

/** CRM contacts, or only one person's (`ownerId`). */
export const contactsRead = (ownerId?: number): Read<ContactLite[]> =>
  read(
    `select id, name, company, kind, stage, owner_id::int as "ownerId", ${day("next_date")} as "nextDate", next_action as "nextAction",
       value, currency, coalesce(${iso("won_at")}, '') as "wonAt", phone, whatsapp, email from hq_contacts${ownerId === undefined ? "" : " where owner_id = $1"}`,
    ownerId === undefined ? [] : [ownerId],
    (rows) => rows.map((r) => ({ ...r, value: num(r.value) })) as ContactLite[],
  );

export async function listContacts(): Promise<ContactLite[]> {
  return readOne(await db(), contactsRead());
}

/** Deals from negotiating to delivering: how many, and their fees added up per currency. */
export async function liveDeals() {
  const rows = await (await db()).query(
    `select coalesce(nullif(currency, ''), 'NGN') as currency, count(*)::int as n, coalesce(sum(fee), 0)::float as fees
     from hq_deals where stage in ('negotiating', 'contracted', 'delivering') group by 1`,
  );
  return { count: rows.reduce((t, r) => t + Number(r.n), 0), fees: byCur(rows, (r) => String(r.currency), (r) => Number(r.fees)) };
}

/* ── Tasks ───────────────────────────────────────────────────────────── */

export type ChecklistItem = { t: string; done: boolean };
export type Task = {
  id: string;
  title: string;
  assigneeId: number | null;
  due: string;
  status: string;
  priority: string;
  estimate: number | null;
  notes: string;
  clientId: string | null;
  checklist: ChecklistItem[];
  repeat: string;
  doneAt: string;
  doneDay: string;
  sopId: string | null;
  carried: number;
  createdBy: number | null;
  /** a 12-week plan tactic and the week this task does it for */
  tacticId: string | null;
  tacticWeek: number | null;
  /** minutes spent in the focus timer on this task, all sessions together */
  focusMins: number;
};

const TASK_COLS = `id, title, assignee_id::int as "assigneeId", ${day("due")} as due, status, priority, estimate, notes, client_id as "clientId",
  checklist, repeat, ${iso("done_at")} as "doneAt", ${lagosDay("done_at")} as "doneDay", sop_id as "sopId", carried, created_by::int as "createdBy",
  tactic_id as "tacticId", tactic_week as "tacticWeek", coalesce(focus_mins, 0)::int as "focusMins"`;

export type TaskFilter = {
  /** only this person's (null: nobody's) */
  assigneeId?: number | null;
  /** only these people's */
  assigneeIds?: readonly number[];
  /** finished tasks from before this day are left out */
  doneSince?: string;
  /** only tasks not finished */
  open?: boolean;
  /** only these tasks */
  ids?: readonly string[];
  /** only tasks made from a procedure */
  sop?: boolean;
  /** only the tasks named in this leave request's handover */
  handoverOf?: string;
};

/**
 * Tasks to show. `assigneeId` limits them to one person. Finished tasks older than
 * `doneSince` are left out, so the list doesn't grow forever.
 */
export function tasksRead(opts: TaskFilter = {}): Read<Task[]> {
  const params: unknown[] = [opts.doneSince ?? "1900-01-01"];
  let where = `(status <> 'done' or done_at is null or (done_at at time zone 'Africa/Lagos')::date >= $1::date)`;
  if (opts.assigneeId !== undefined) where += ` and assignee_id is not distinct from $${params.push(opts.assigneeId)}`;
  if (opts.assigneeIds) where += ` and assignee_id = any($${params.push(opts.assigneeIds)}::bigint[])`;
  if (opts.open) where += ` and status <> 'done'`;
  if (opts.ids) where += ` and id = any($${params.push(opts.ids)}::text[])`;
  if (opts.sop) where += ` and sop_id is not null`;
  if (opts.handoverOf !== undefined) where += ` and id in (select unnest(handover) from hq_leave where id = $${params.push(opts.handoverOf)})`;
  return read(`select ${TASK_COLS} from hq_tasks where ${where} order by due nulls last, title`, params, (rows) => rows as Task[]);
}

export async function listTasks(opts: TaskFilter = {}): Promise<Task[]> {
  return readOne(await db(), tasksRead(opts));
}

export const taskRead = (id: string): Read<Task | null> => read(`select ${TASK_COLS} from hq_tasks where id = $1`, [id], (rows) => (rows[0] as Task) ?? null);

export async function getTask(id: string) {
  return readOne(await db(), taskRead(id));
}

/** Adds a focus session's minutes to the task. */
export async function addFocusMins(id: string, mins: number) {
  await (await db()).query(`update hq_tasks set focus_mins = coalesce(focus_mins, 0) + $2, updated_at = now() where id = $1`, [id, mins]);
}

export type TaskInput = Partial<Pick<Task, "title" | "assigneeId" | "due" | "status" | "priority" | "estimate" | "notes" | "clientId" | "checklist" | "repeat" | "sopId">>;

type NewTask = TaskInput & { title: string; tacticId?: string | null; tacticWeek?: number | null };

/** createTask's statement and the new task's id, for `batch()`. */
export function createTaskStmt(t: NewTask, by: number): { id: string; stmt: Stmt } {
  const id = newId();
  return {
    id,
    stmt: [
      `insert into hq_tasks (id, title, assignee_id, due, status, priority, estimate, notes, client_id, checklist, repeat, sop_id, created_by, tactic_id, tactic_week)
     values ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14, $15)`,
      [
        id, t.title, t.assigneeId ?? null, t.due || null, t.status || "todo", t.priority || "normal", t.estimate ?? null, t.notes ?? "",
        t.clientId || null, JSON.stringify(t.checklist ?? []), t.repeat ?? "", t.sopId ?? null, by, t.tacticId ?? null, t.tacticWeek ?? null,
      ],
    ],
  };
}

export async function createTask(t: NewTask, by: number) {
  const { id, stmt } = createTaskStmt(t, by);
  await (await db()).query(...stmt);
  return id;
}

const TASK_FIELDS: Record<keyof TaskInput, [string, string]> = {
  title: ["title", "text"],
  assigneeId: ["assignee_id", "bigint"],
  due: ["due", "date"],
  status: ["status", "text"],
  priority: ["priority", "text"],
  estimate: ["estimate", "integer"],
  notes: ["notes", "text"],
  clientId: ["client_id", "text"],
  checklist: ["checklist", "jsonb"],
  repeat: ["repeat", "text"],
  sopId: ["sop_id", "text"],
};

/**
 * updateTask's statement, for `batch()` (null when nothing in the patch is a known field). Moving
 * status to or from done sets or clears done_at, and finishing a task made from a 12-week tactic
 * ticks that tactic's week in the same statement, however it was finished.
 */
export function updateTaskStmt(id: string, patch: TaskInput & { carried?: number }): Stmt | null {
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const [k, v] of Object.entries(patch) as [keyof TaskInput | "carried", unknown][]) {
    if (k === "carried") {
      params.push(v);
      sets.push(`carried = $${params.length}::integer`);
      continue;
    }
    if (!Object.hasOwn(TASK_FIELDS, k)) continue;
    const f = TASK_FIELDS[k as keyof TaskInput];
    assertWritableColumns("hq_tasks", [f[0]]);
    params.push(k === "checklist" ? JSON.stringify(v ?? []) : v === "" && f[1] !== "text" ? null : v);
    sets.push(`${f[0]} = $${params.length}::${f[1]}`);
  }
  if ("status" in patch) sets.push(`done_at = case when status <> 'done' and $${params.push(patch.status)}::text = 'done' then now() when $${params.length}::text <> 'done' then null else done_at end`);
  if (!sets.length) return null;
  const update = `update hq_tasks set ${sets.join(", ")}, updated_at = now() where id = $1`;
  if (patch.status !== "done") return [update, params];
  return [
    `with k as (${update} returning status, tactic_id, tactic_week)
     update hq_tactics t set done = t.done || jsonb_build_object(k.tactic_week::text, to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')), updated_at = now()
     from k where k.status = 'done' and k.tactic_id = t.id and k.tactic_week is not null and not (t.done ? k.tactic_week::text)`,
    params,
  ];
}

/** Updates only the fields given. Moving status to or from done sets or clears done_at. */
export async function updateTask(id: string, patch: TaskInput & { carried?: number }) {
  const stmt = updateTaskStmt(id, patch);
  if (stmt) await (await db()).query(...stmt);
}

/** Gives tasks to someone, each with its new notes, in one statement for `batch()` (as updateTask with assigneeId and notes). */
export function handTasksStmt(toId: number, tasks: readonly { id: string; notes: string }[]): Stmt {
  return [
    `update hq_tasks k set assignee_id = $2::bigint, notes = v.notes, updated_at = now() from unnest($1::text[], $3::text[]) as v(id, notes) where k.id = v.id`,
    [tasks.map((t) => t.id), toId, tasks.map((t) => t.notes)],
  ];
}

export async function deleteTask(id: string) {
  await (await db()).query(`delete from hq_tasks where id = $1`, [id]);
}

/* ── Standups (the day: your three, then the close) ──────────────────── */

export type Standup = {
  startedAt?: string;
  energy?: string;
  top?: string[];
  closedAt?: string;
  doneText?: string;
  blockers?: string;
  blockersCleared?: boolean;
  tomorrow?: string;
};

export async function getStandups(dayKey: string) {
  const rows = await (await db()).query(`select user_id::int as "userId", data from hq_standups where day = $1::date`, [dayKey]);
  return new Map(rows.map((r) => [Number(r.userId), r.data as Standup]));
}

/** One person's standup for the day, or null. */
export const standupRead = (userId: number, dayKey: string): Read<Standup | null> =>
  read(`select data from hq_standups where user_id = $1 and day = $2::date`, [userId, dayKey], (rows) => (rows[0]?.data as Standup) ?? null);

/**
 * saveStandup's statement, for `batch()`: merges `patch` into the person's standup for the day.
 * When there is none yet it starts from `defaults`, with `patch` on top.
 */
export function standupStmt(userId: number, dayKey: string, patch: Standup, defaults: Standup = {}): Stmt {
  return [
    `insert into hq_standups (user_id, day, data) values ($1, $2::date, $4::jsonb || $3::jsonb)
     on conflict (user_id, day) do update set data = hq_standups.data || $3::jsonb`,
    [userId, dayKey, JSON.stringify(patch), JSON.stringify(defaults)],
  ];
}

/** Merges `patch` into the person's standup for the day, creating it (from `defaults`) when there is none. */
export async function saveStandup(userId: number, dayKey: string, patch: Standup, defaults: Standup = {}) {
  await (await db()).query(...standupStmt(userId, dayKey, patch, defaults));
}

/* ── KPIs ────────────────────────────────────────────────────────────── */

export type Kpi = {
  id: string;
  title: string;
  ownerId: number | null;
  unit: string;
  target: number;
  period: string;
  direction: string;
  source: string;
  weight: number | null;
  how: string;
  proposedBy: number | null;
};

export type KpiWithState = Kpi & { actual: number | null; pct: number };

/** Cached for the request: the frame, the page and its parts share one read. */
export const listKpis = cache(readListKpis);

const KPI_COLS = `id, title, owner_id::int as "ownerId", unit, target, period, direction, source, weight, how, proposed_by::int as "proposedBy"`;
const toKpi = (r: Record<string, unknown>) => ({ ...r, target: Number(r.target ?? 0), weight: num(r.weight) }) as Kpi;

export const kpisRead: Read<Kpi[]> = read(`select ${KPI_COLS} from hq_kpis order by created_at`, [], (rows) => rows.map(toKpi));

async function readListKpis(): Promise<Kpi[]> {
  return readOne(await db(), kpisRead);
}

export async function getKpi(id: string): Promise<Kpi | null> {
  const rows = await (await db()).query(`select ${KPI_COLS} from hq_kpis where id = $1`, [id]);
  return rows[0] ? toKpi(rows[0]) : null;
}

export type KpiInput = Omit<Kpi, "id" | "proposedBy"> & { proposedBy?: number | null };

/** saveKpi's statement and the KPI's id, for `batch()`. */
export function saveKpiStmt(id: string | null, k: KpiInput, by: number): { id: string; stmt: Stmt } {
  const kid = id ?? newId();
  return {
    id: kid,
    stmt: [
      // clock_timestamp: several made in one batch keep the order they were made in
      `insert into hq_kpis (id, title, owner_id, unit, target, period, direction, source, weight, how, proposed_by, created_by, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, clock_timestamp())
     on conflict (id) do update set title = excluded.title, owner_id = excluded.owner_id, unit = excluded.unit, target = excluded.target,
       period = excluded.period, direction = excluded.direction, source = excluded.source, weight = excluded.weight, how = excluded.how,
       updated_at = now()`,
      [kid, k.title, k.ownerId, k.unit, k.target, k.period, k.direction, k.source, k.weight ?? 1, k.how, k.proposedBy ?? null, by],
    ],
  };
}

export async function saveKpi(id: string | null, k: KpiInput, by: number) {
  const { id: kid, stmt } = saveKpiStmt(id, k, by);
  await (await db()).query(...stmt);
  return kid;
}

export async function deleteKpi(id: string) {
  await (await db()).query(`delete from hq_kpis where id = $1`, [id]);
}

/** Saves a person's numbers for manual KPIs in the current period (one per KPI per period), in one statement. */
export function logKpisStmt(entries: readonly { kpi: Pick<Kpi, "id" | "period">; value: number }[], userId: number): Stmt {
  const today = lagosToday();
  const pks = entries.map((e) => periodKey(e.kpi.period || "month", today));
  return [
    `insert into hq_kpi_logs (id, kpi_id, period_key, value, user_id)
     select t.id, t.kpi_id, t.period_key, t.value, $5::bigint from unnest($1::text[], $2::text[], $3::text[], $4::numeric[]) as t(id, kpi_id, period_key, value)
     on conflict (kpi_id, period_key) do update set value = excluded.value, user_id = excluded.user_id, at = now()`,
    [entries.map((e, i) => `${e.kpi.id}_${pks[i].replace(/[^\w-]/g, "-")}`), entries.map((e) => e.kpi.id), pks, entries.map((e) => e.value), userId],
  ];
}

/** Saves a person's number for a manual KPI in the current period (one per period). */
export async function logKpi(k: Pick<Kpi, "id" | "period">, value: number, userId: number) {
  await (await db()).query(...logKpisStmt([{ kpi: k, value }], userId));
}

/**
 * Each KPI with its number so far this period and its percent of target. Auto sources are
 * counted the way HQ counts them. Revenue needs Finance, so until then it reads "not counted
 * yet" (null).
 */
const AUTO_SOURCES = ["auto_tasks", "auto_won", "auto_revenue", "auto_touches"];

/**
 * kpiStates as one read: only the counts the KPIs given use, and only for their owners. Each KPI
 * with its number so far this period and its percent of target.
 */
export function kpiStatesRead(kpis: readonly Kpi[], today = lagosToday()): Read<KpiWithState[]> {
  if (!kpis.length) return { stmts: [], map: () => [] };
  const uses = (src: string) => kpis.some((k) => k.source === src);
  const owners = [...new Set(kpis.map((k) => k.ownerId).filter((id): id is number => id !== null))];
  const noOwner = kpis.some((k) => k.ownerId === null);
  const agg = (fields: string, from: string) => `coalesce((select json_agg(json_build_object(${fields})) from ${from}), '[]'::json)`;
  return read(
    `select
       ${agg(`'kpiId', kpi_id, 'periodKey', period_key, 'value', value`, `hq_kpi_logs where kpi_id = any($1::text[])`)} as logs,
       case when $3 then ${agg(
         `'userId', assignee_id, 'day', (done_at at time zone 'Africa/Lagos')::date::text`,
         `hq_tasks where status = 'done' and done_at >= now() - interval '100 days' and (assignee_id = any($2::bigint[]) or ($6 and assignee_id is null))`,
       )} else '[]'::json end as done,
       case when $4 then ${agg(
         `'userId', owner_id, 'day', coalesce(${lagosDay("won_at")}, '')`,
         `hq_contacts where stage = 'won' and (owner_id = any($2::bigint[]) or ($6 and owner_id is null))`,
       )} else '[]'::json end as won,
       case when $5 then ${agg(
         `'userId', actor_id, 'day', ${lagosDay("at")}`,
         `desk_audit where ref_type = 'contact' and action in ('activity.call', 'activity.whatsapp', 'activity.email', 'activity.meeting') and at >= now() - interval '100 days'
            and (actor_id = any($2::bigint[]) or ($6 and actor_id is null))`,
       )} else '[]'::json end as touches`,
    [kpis.filter((k) => !AUTO_SOURCES.includes(k.source)).map((k) => k.id), owners, uses("auto_tasks"), uses("auto_won"), uses("auto_touches"), noOwner],
    (rows) => {
      type R = { userId: number | null; day: string };
      const { logs, done, won, touches } = rows[0] as { logs: { kpiId: string; periodKey: string; value: unknown }[]; done: R[]; won: R[]; touches: R[] };
      return kpis.map((k) => {
        const start = periodStart(k.period || "month", today);
        let actual: number | null = 0;
        if (k.source === "auto_tasks") actual = done.filter((r) => r.userId === k.ownerId && r.day >= start).length;
        else if (k.source === "auto_won") actual = won.filter((r) => r.userId === k.ownerId && r.day >= start).length;
        else if (k.source === "auto_revenue") actual = null;
        else if (k.source === "auto_touches") actual = touches.filter((r) => r.userId === k.ownerId && r.day >= start).length;
        else {
          const log = logs.find((l) => l.kpiId === k.id && l.periodKey === periodKey(k.period || "month", today));
          actual = log ? Number(log.value) : 0;
        }
        return { ...k, actual, pct: kpiPercent(actual, k.target, k.direction) };
      });
    },
  );
}

/**
 * Each KPI with its number so far this period and its percent of target. Auto sources are
 * counted the way HQ counts them. Revenue needs Finance, so until then it reads "not counted
 * yet" (null). One query.
 */
export async function kpiStates(kpis: readonly Kpi[], today = lagosToday()): Promise<KpiWithState[]> {
  if (!kpis.length) return [];
  return readOne(await db(), kpiStatesRead(kpis, today));
}

export type Proposal = {
  id: string;
  userId: number;
  title: string;
  unit: string;
  target: number;
  period: string;
  direction: string;
  source: string;
  how: string;
  why: string;
  status: string;
  final: string;
  note: string;
  createdAt: string;
};

const PROPOSAL_COLS = `id, user_id::int as "userId", title, unit, target, period, direction, source, how, why, status, final, note, ${iso("created_at")} as "createdAt"`;

export const proposalsRead = (userId?: number): Read<Proposal[]> =>
  read(`select ${PROPOSAL_COLS} from hq_kpi_proposals ${userId ? "where user_id = $1" : ""} order by created_at desc`, userId ? [userId] : [], (rows) =>
    rows.map((r) => ({ ...r, target: Number(r.target) })) as Proposal[],
  );

export async function listProposals(userId?: number): Promise<Proposal[]> {
  return readOne(await db(), proposalsRead(userId));
}

export async function getProposal(id: string): Promise<Proposal | null> {
  const rows = await (await db()).query(`select ${PROPOSAL_COLS} from hq_kpi_proposals where id = $1`, [id]);
  return rows[0] ? ({ ...rows[0], target: Number(rows[0].target) } as Proposal) : null;
}

type ProposalInput = Pick<Proposal, "title" | "unit" | "target" | "period" | "direction" | "source" | "how" | "why">;

/** createProposal's statement, for `batch()`. */
export function createProposalStmt(userId: number, p: ProposalInput): Stmt {
  return [
    `insert into hq_kpi_proposals (id, user_id, title, unit, target, period, direction, source, how, why) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [newId(), userId, p.title, p.unit, p.target, p.period, p.direction, p.source, p.how, p.why],
  ];
}

export async function createProposal(userId: number, p: ProposalInput) {
  const stmt = createProposalStmt(userId, p);
  await (await db()).query(...stmt);
  return stmt[1][0] as string;
}

/** reviewProposal's statement, for `batch()`. */
export function reviewProposalStmt(id: string, r: { status: string; kpiId?: string | null; note?: string; final?: string }, by: number): Stmt {
  return [
    `update hq_kpi_proposals set status = $2, kpi_id = coalesce($3, kpi_id), note = coalesce($4, note), final = coalesce($5, final),
       reviewed_by = $6, reviewed_at = now() where id = $1`,
    [id, r.status, r.kpiId ?? null, r.note ?? null, r.final ?? null, by],
  ];
}

export async function reviewProposal(id: string, r: { status: string; kpiId?: string | null; note?: string; final?: string }, by: number) {
  await (await db()).query(...reviewProposalStmt(id, r, by));
}

export async function deleteProposal(id: string, userId: number) {
  await (await db()).query(`delete from hq_kpi_proposals where id = $1 and user_id = $2 and status = 'pending'`, [id, userId]);
}

/* ── Procedures ──────────────────────────────────────────────────────── */

export type Sop = {
  id: string;
  title: string;
  area: string;
  ownerId: number | null;
  purpose: string;
  steps: { t: string; note: string }[];
  links: { label: string; url: string }[];
  updatedAt: string;
  updatedBy: number | null;
};

const SOP_COLS = `id, title, area, owner_id::int as "ownerId", purpose, steps, links, ${day("updated_at")} as "updatedAt",
  coalesce((extra->>'updatedById')::int, created_by::int) as "updatedBy"`;

export const sopsRead: Read<Sop[]> = read(`select ${SOP_COLS} from hq_sops order by title`, [], (rows) => rows as Sop[]);

export async function listSops(): Promise<Sop[]> {
  return readOne(await db(), sopsRead);
}

export async function getSop(id: string) {
  const rows = (await (await db()).query(`select ${SOP_COLS} from hq_sops where id = $1`, [id])) as Sop[];
  return rows[0] ?? null;
}

/** saveSop's statement, for `batch()`. */
export function saveSopStmt(id: string | null, s: Pick<Sop, "title" | "area" | "ownerId" | "purpose" | "steps" | "links">, by: number): { id: string; stmt: Stmt } {
  const sid = id ?? newId();
  return {
    id: sid,
    stmt: [
      `insert into hq_sops (id, title, area, owner_id, purpose, steps, links, created_by, extra) values ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, jsonb_build_object('updatedById', $8::bigint))
     on conflict (id) do update set title = excluded.title, area = excluded.area, owner_id = excluded.owner_id, purpose = excluded.purpose,
       steps = excluded.steps, links = excluded.links, updated_at = now(), extra = hq_sops.extra || jsonb_build_object('updatedById', $8::bigint)`,
      [sid, s.title, s.area, s.ownerId, s.purpose, JSON.stringify(s.steps), JSON.stringify(s.links), by],
    ],
  };
}

export async function saveSop(id: string | null, s: Pick<Sop, "title" | "area" | "ownerId" | "purpose" | "steps" | "links">, by: number) {
  const { id: sid, stmt } = saveSopStmt(id, s, by);
  await (await db()).query(...stmt);
  return sid;
}

export async function deleteSop(id: string) {
  await (await db()).query(`delete from hq_sops where id = $1`, [id]);
}

/* ── Settings ────────────────────────────────────────────────────────── */

export type Workday = { start: string; end: string; fullHours: number; halfHours: number; grace: number };
export type GeneralSettings = {
  annualGoal?: number;
  monthlyGoal?: number;
  dataFeed?: string;
  studioDesk?: string;
  workday?: Partial<Workday>;
  lastBackup?: string;
  mktPillars?: string[];
};

/** HQ version 24's working day: 9 to 5, a full day is 9 hours worked, a half day 4 hours 15. */
export const WORKDAY_DEFAULTS: Workday = { start: "09:00", end: "17:00", fullHours: 9, halfHours: 4.25, grace: 15 };

/** Cached for the request: the frame, the page and its parts share one read. */
export const getGeneral = cache(readGetGeneral);

export const generalRead: Read<GeneralSettings> = read(`select value from hq_settings where key = 'general'`, [], (rows) => (rows[0]?.value as GeneralSettings) ?? {});

async function readGetGeneral(): Promise<GeneralSettings> {
  return readOne(await db(), generalRead);
}

/** The keys set to undefined: a merge in JS drops them, so the SQL merge removes them too. */
const unset = (o: object | undefined) => Object.entries(o ?? {}).filter(([, v]) => v === undefined).map(([k]) => k);

/**
 * Merges into settings/general, one level deep for workday, in one statement (so two saves at once
 * can't undo each other). Returns the merged settings.
 */
export function patchGeneralStmt(patch: GeneralSettings, by: number): Stmt {
  return [
    `insert into hq_settings (key, value, updated_by) values ('general', $1::jsonb, $2)
     on conflict (key) do update set value = (hq_settings.value - $3::text[]) || $1::jsonb
       || case when jsonb_typeof($1::jsonb -> 'workday') = 'object' then jsonb_build_object('workday',
            (case when jsonb_typeof(hq_settings.value -> 'workday') = 'object' then hq_settings.value -> 'workday' else '{}'::jsonb end - $4::text[]) || ($1::jsonb -> 'workday'))
          else '{}'::jsonb end,
       updated_at = now(), updated_by = excluded.updated_by
     returning value`,
    [JSON.stringify(patch), by, unset(patch), patch.workday && typeof patch.workday === "object" ? unset(patch.workday) : []],
  ];
}

export async function patchGeneral(patch: GeneralSettings, by: number) {
  const rows = await (await db()).query(...patchGeneralStmt(patch, by));
  return (rows[0]?.value ?? {}) as GeneralSettings;
}

/* ── Backup ──────────────────────────────────────────────────────────── */

/**
 * Every table HQ keeps, for the owner's JSON backup. Passwords, sign-in sessions and the devices
 * signed up for push notifications are never included.
 */
export async function backupData() {
  const q = await db();
  const tables = (await q.query(
    `select table_name as name from information_schema.tables where table_schema = 'public'
       and (table_name like 'hq\\_%' or table_name like 'vs\\_%' or table_name = 'desk_audit') and table_name <> 'hq_push_subs' order by table_name`,
  )) as { name: string }[];
  // every table in one call (one read-only transaction on Neon, so it's also one consistent moment):
  // a query per table would pass the 50 outgoing calls a request may make on Cloudflare's free plan
  const results = await q.many([
    ...tables.map(({ name }): [string] => [`select * from ${name}`]),
    [`select id, email, name, roles, active, removed_at, title, hours, whatsapp, notify_email, notify_mode, pattern, joined_at, kpi_self, hq_uid, extra from desk_users`],
  ]);
  const out: Record<string, unknown[]> = {};
  tables.forEach(({ name }, i) => (out[name] = results[i]));
  out.people = results[tables.length];
  return out;
}
