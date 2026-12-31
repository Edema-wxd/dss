import "server-only";
import { db, insertApplicationStmt, newApplicationId } from "../desk/db";
import { SLOT_STATUSES } from "../desk/model";
import { type Read, read } from "../driver";
import {
  type Message,
  POOL,
  type Prospect,
  type ProspectList,
  type ProspectRow,
  type SessionRequest,
  marketOf,
  readContact,
  readPerson,
  readService,
  stageNow,
} from "./calling-model";
import { newId } from "./data";
import { notifyStmt } from "./notify";
import { nameKey } from "./prospect-sheet";
import type { UploadRow } from "./prospect-sheet";
import { type FieldMap, type Stmt, activityStmt, patchStmt } from "./sales";

// The Calling Desk's data. Callers check access first (requireModule("calling")), then pass a
// viewer: someone who leads calling sees every prospect; a Cold Caller sees the unclaimed ones and
// their own, and that rule is part of every read here, so a prospect someone else holds never
// leaves the server.

export type Viewer = { id: number; lead: boolean };
type Actor = { id: number; name: string; email: string };

const day = (col: string) => `coalesce(to_char(${col}, 'YYYY-MM-DD'), '')`;

/** The rows a viewer may see, as SQL over `p`. $1 is their id, $2 whether they lead, $3 the pool's stages. */
const VISIBLE = `($2::boolean or p.owner_id = $1::bigint or (p.owner_id is null and p.stage = any($3::text[])))`;
const viewing = (v: Viewer): unknown[] => [v.id, v.lead, POOL];

const ROW_COLS = `p.id, p.list_id as "listId", p.rank, p.name, p.area, p.type, p.score, p.tier, p.deck_plan as "deckPlan",
  p.decision_maker as "decisionMaker", p.first_channel as "firstChannel", p.email, p.phone, p.whatsapp, p.instagram, p.phone_bad as "phoneBad",
  p.cadence, p.stage, p.next_action as "nextAction", ${day("p.next_date")} as "nextDate", ${day("p.call_date")} as "callDate",
  ${day("p.first_touch")} as "firstTouch", ${day("p.last_touch")} as "lastTouch", p.touches, p.calls, p.misses,
  p.owner_id::int as "ownerId", p.contact_id as "contactId", p.request, c.stage as "crmStage", a.status as "appStatus",
  ${day("a.session_date")} as "sessionDate"`;
const FULL_COLS = `${ROW_COLS}, p.deck_note as "deckNote", p.why, p.fix, p.contact, p.service, p.opener, p.hook, p.slide, p.objection, p.answer,
  ${day("p.deck_sent")} as "deckSent", p.notes, p.outcome, p.followers, p.messages`;
const FROM = `from hq_prospects p left join hq_contacts c on c.id = p.contact_id left join vs_applications a on a.id = c.application_id`;

/** Works out the stage from the CRM and the Session Desk, and leaves their own values behind. */
function toRow<T extends ProspectRow>({ crmStage, appStatus, ...r }: Record<string, unknown>): T {
  return { ...r, stage: stageNow({ stage: String(r.stage), crmStage: crmStage as string | null, appStatus: appStatus as string | null }) } as T;
}

export const prospectsRead = (v: Viewer): Read<ProspectRow[]> =>
  read(`select ${ROW_COLS} ${FROM} where ${VISIBLE} order by p.rank nulls last, p.name`, viewing(v), (rows) => rows.map((r) => toRow<ProspectRow>(r)));

export const listsRead: Read<ProspectList[]> = read(
  `select id, name, market, cadence from hq_prospect_lists order by created_at, name`,
  [],
  (rows) => rows as ProspectList[],
);

/** One prospect, with what its list decides. */
export type LoadedProspect = Prospect & { market: string; listName: string; listCadence: string };

export async function getProspect(id: string, v: Viewer): Promise<LoadedProspect | null> {
  const rows = await (await db()).query(
    `select ${FULL_COLS}, l.market, l.name as "listName", l.cadence as "listCadence" ${FROM} join hq_prospect_lists l on l.id = p.list_id where p.id = $4 and ${VISIBLE}`,
    [...viewing(v), id],
  );
  return rows[0] ? toRow<LoadedProspect>(rows[0]) : null;
}

const FIELDS: FieldMap = {
  stage: ["stage", "text"],
  cadence: ["cadence", "text"],
  nextAction: ["next_action", "text"],
  nextDate: ["next_date", "date"],
  callDate: ["call_date", "date"],
  firstTouch: ["first_touch", "date"],
  lastTouch: ["last_touch", "date"],
  deckSent: ["deck_sent", "date"],
  touches: ["touches", "integer"],
  misses: ["misses", "integer"],
  phoneBad: ["phone_bad", "boolean"],
  decisionMaker: ["decision_maker", "text"],
  email: ["email", "text"],
  phone: ["phone", "text"],
  whatsapp: ["whatsapp", "text"],
  instagram: ["instagram", "text"],
  firstChannel: ["first_channel", "text"],
  deckPlan: ["deck_plan", "text"],
  fix: ["fix", "text"],
  hook: ["hook", "text"],
  objection: ["objection", "text"],
  answer: ["answer", "text"],
  notes: ["notes", "text"],
  outcome: ["outcome", "text"],
  followers: ["followers", "integer"],
  messages: ["messages", "jsonb"],
  request: ["request", "jsonb"],
};
export type ProspectPatch = Partial<Pick<Prospect, "cadence" | "nextAction" | "nextDate" | "callDate" | "firstTouch" | "lastTouch" | "deckSent" | "touches" | "misses" | "phoneBad" | "decisionMaker" | "email" | "phone" | "whatsapp" | "instagram" | "firstChannel" | "deckPlan" | "fix" | "hook" | "objection" | "answer" | "notes" | "outcome" | "followers" | "messages">> & {
  stage?: string;
  request?: SessionRequest;
};

export const patchProspectStmt = (id: string, patch: ProspectPatch) => patchStmt("hq_prospects", id, patch, FIELDS);

/** Saves a change with its lines on the prospect's history, together or not at all. */
export async function saveProspect(id: string, patch: ProspectPatch, also: Stmt[] = []) {
  const set = patchProspectStmt(id, patch);
  await (await db()).batch([...(set ? [set] : []), ...also]);
}

/* ── Claiming ────────────────────────────────────────────────────────── */

/** Takes an unclaimed prospect. One statement, so when two people tap at once only one gets it. */
export async function claim(id: string, by: Actor) {
  const rows = await (await db()).query(
    `update hq_prospects set owner_id = $2, claimed_at = now(), updated_at = now() where id = $1 and owner_id is null and stage = any($3::text[]) returning name`,
    [id, by.id, POOL],
  );
  return rows.length > 0;
}

/**
 * Takes the best unclaimed prospect that's ready to contact, in one list or any: the earliest due,
 * then tier, then rank. Two people asking at once get different ones.
 */
export async function claimNext(by: Actor, listId: string | null): Promise<string | null> {
  const rows = await (await db()).query(
    `update hq_prospects set owner_id = $1, claimed_at = now(), updated_at = now() where id = (
       select id from hq_prospects where owner_id is null and stage in ('ready', 't1', 't2', 't3', 't4', 't5') and ($2::text is null or list_id = $2)
       order by next_date nulls last, tier = '', tier, rank nulls last, name limit 1 for update skip locked
     ) and owner_id is null returning id`,
    [by.id, listId],
  );
  return rows[0] ? String(rows[0].id) : null;
}

/** Gives a prospect to someone, or back to the pool (null). */
export const assignStmt = (id: string, ownerId: number | null): Stmt => [
  `update hq_prospects set owner_id = $2::bigint, claimed_at = case when $2::bigint is null then null else now() end, updated_at = now() where id = $1`,
  [id, ownerId],
];

/* ── Touches and calls ───────────────────────────────────────────────── */

/**
 * Records touch `n`, but only while the prospect is still at the stage it was sent from. Null
 * when it isn't: a second tap, or someone else got there first.
 */
export async function recordTouch(id: string, from: string, n: number, today: string, nextDate: string, deck: boolean, log: Stmt) {
  const rows = await (await db()).query(
    `with u as (
       update hq_prospects set stage = $3::text, touches = touches + 1, first_touch = coalesce(first_touch, $4::date), last_touch = $4::date,
         next_date = $5::date, next_action = '', deck_sent = case when $6::boolean then $4::date else deck_sent end, updated_at = now()
       where id = $1 and stage = $2 returning id
     )
     insert into desk_audit (actor, actor_email, actor_id, action, target, summary, ref_type, ref_id)
     select $7::text, $8::text, $9::bigint, $10::text, $11::text, $12::text, $13::text, u.id from u returning id`,
    [id, from, `t${n}`, today, nextDate, deck, ...(log[1] ?? []).slice(0, 7)],
  );
  return rows.length > 0;
}

/** One more call on the count, with the day it happened. */
export const countCallStmt = (id: string, today: string): Stmt => [
  `update hq_prospects set calls = calls + 1, last_touch = $2::date, first_touch = coalesce(first_touch, $2::date), updated_at = now() where id = $1`,
  [id, today],
];

export const logStmt = (by: Actor, id: string, type: string, text: string) => activityStmt(by, "prospect", id, type, text);

/* ── Into the CRM ────────────────────────────────────────────────────── */

/** The CRM contact a prospect becomes. Fixed, so replying twice can't make two. */
const contactIdFor = (prospectId: string) => `cold-${prospectId}`;

/**
 * Makes a replied prospect a CRM lead: the contact that already has their email, else a new one
 * at "Contacted". Their history follows through the link (see sales.ts timeline). The notes carry
 * the research but never the price, since not every role in the CRM sees money.
 */
export function toCrmStmts(p: Prospect, listName: string, by: Actor, ownerId: number | null, today: string, nextDate: string): Stmt[] {
  const person = readPerson(p.decisionMaker);
  const notes = [
    p.why && `Why them: ${p.why}`,
    p.hook && `Hook: ${p.hook}`,
    p.objection && `Likely objection: ${p.objection}`,
    p.answer && `How to answer it: ${p.answer}`,
    p.fix && !/^none\.?$/i.test(p.fix) && `Before contact: ${p.fix}`,
    p.notes && `Notes from the Calling Desk: ${p.notes}`,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 5000);
  const id = contactIdFor(p.id);
  return [
    [
      `update hq_prospects set contact_id = (select id from hq_contacts where kind = 'sales' and $2::text <> '' and lower(email) = lower($2::text) order by created_at limit 1)
       where id = $1 and contact_id is null`,
      [p.id, p.email],
    ],
    [
      `insert into hq_contacts (id, name, company, role, kind, stage, owner_id, email, phone, whatsapp, instagram, location, industry, source, service,
         value, currency, tags, notes, next_action, next_date, last_touch, created_by)
       select $2, $3, $4, $5, 'sales', 'contacted', $6::bigint, $7, $8, $9, $10, $11, $12, 'Cold outreach', $13, p.proposal_value, 'USD', $14::text[], $15,
         'Offer two Visibility Session times', $16::date, $17::date, $18::bigint
       from hq_prospects p where p.id = $1 and p.contact_id is null
       on conflict (id) do nothing`,
      [
        p.id, id, person.name || p.name, p.name, person.role, ownerId, p.email, p.phone, p.whatsapp || p.phone, p.instagram ? `@${p.instagram}` : "", p.area, p.type,
        readService(p.service), [...new Set(["cold outreach", listName.toLowerCase()].filter(Boolean))], notes, nextDate, today, by.id,
      ],
    ],
    [`update hq_prospects set contact_id = $2, updated_at = now() where id = $1 and contact_id is null`, [p.id, id]],
    logStmt(by, p.id, "stage", "Added to the CRM as a lead"),
  ];
}

/** Marks the CRM contact lost too, when someone already in the CRM says no to a caller. */
export const crmLostStmt = (contactId: string): Stmt => [`update hq_contacts set stage = 'lost', next_date = null, updated_at = now() where id = $1 and stage not in ('won', 'lost')`, [contactId]];

/** An email to everyone who leads calling. */
export async function tellLeadsStmt(title: string, body: string, from: number): Promise<Stmt> {
  const rows = await (await db()).query(`select id::int from desk_users where active and roles && array['Owner', 'Admin', 'Sales']`);
  return notifyStmt(rows.map((r) => Number(r.id)), title, body, "/calling-desk?tab=sessions", from);
}

export const tellStmt = (to: number | null, title: string, body: string, from: number): Stmt => notifyStmt([to], title, body, "/calling-desk", from);

/* ── Visibility Sessions ─────────────────────────────────────────────── */

/** How many of a month's sessions are taken, counted as the Session Desk does, and how many there are. */
export async function sessionSlots(month: string) {
  const [taken, per] = await (await db()).many([
    [`select count(*)::int as n from vs_applications where to_char(session_date, 'YYYY-MM') = $1 and status = any($2::text[])`, [month, SLOT_STATUSES]],
    [`select value from vs_settings where key = 'sessions_per_month'`],
  ]);
  return { taken: Number(taken[0]?.n ?? 0), per: Number(per[0]?.value || 8) };
}

/**
 * Books the session: an application on the Session Desk marked Booked, linked to the CRM contact,
 * which moves to Discovery call. A contact who already applied on the website keeps that application.
 */
export async function bookSession(p: Prospect, r: { date: string; time: string; request: SessionRequest }, by: Actor, also: Stmt[]) {
  const q = await db();
  const contact = (await q.query(`select application_id from hq_contacts where id = $1`, [p.contactId]))[0];
  const person = readPerson(p.decisionMaker);
  const existing = contact?.application_id ? String(contact.application_id) : null;
  const appId = existing ?? newApplicationId();
  const create: Stmt[] = existing
    ? []
    : [
        insertApplicationStmt({
          id: appId, name: r.request.name || person.name || p.name, role: person.role, company: p.name, site: "", email: r.request.email || p.email, whatsapp: p.whatsapp || p.phone,
          moment: "", when: "", budget: "", decider: "", worth: "", route: "fit", source: "Cold outreach", consent: false, status: "Booked", owner: by.name.split(" ")[0],
          notes: [r.request.note, p.why && `Why them: ${p.why}`].filter(Boolean).join("\n").slice(0, 5000),
        }),
        [`update hq_contacts set application_id = $2 where id = $1 and application_id is null`, [p.contactId, appId]],
      ];
  await q.batch([
    ...create,
    [`update vs_applications set status = 'Booked', session_date = $2::date, session_time = $3, updated = now() where id = $1`, [appId, r.date, r.time]],
    [
      `update hq_contacts set stage = case when stage in ('new', 'research', 'contacted') then 'discovery' else stage end, next_action = 'Visibility Session', next_date = $2::date, updated_at = now() where id = $1`,
      [p.contactId, r.date],
    ],
    ...([patchProspectStmt(p.id, { stage: "booked", request: { ...r.request, status: "booked" }, nextDate: "", callDate: "" })].filter(Boolean) as Stmt[]),
    ...also,
  ]);
}

/* ── Adding lists ────────────────────────────────────────────────────── */

export type CleanRow = UploadRow & { cadence: string };

/** The list with this name, made if it's new. */
export async function saveList(name: string, market: string, cadence: string, by: number): Promise<ProspectList> {
  const q = await db();
  const found = (await q.query(`select id, name, market, cadence from hq_prospect_lists where lower(name) = lower($1) limit 1`, [name]))[0];
  if (found) return found as ProspectList;
  const id = newId();
  await q.query(`insert into hq_prospect_lists (id, name, market, cadence, created_by) values ($1, $2, $3, $4, $5)`, [id, name, market, cadence, by]);
  return { id, name, market, cadence } as ProspectList;
}

/**
 * Adds prospects to a list, matched by business name. One that's already there only has its
 * research refreshed: its stage, dates, owner, contact details and history stay as the desk has
 * them, so uploading a list again never undoes anyone's work. One statement for the lot.
 */
export async function upsertProspects(list: ProspectList, rows: readonly CleanRow[], by: number) {
  const code = marketOf(list.market).code;
  const seen = new Set<string>();
  const data = rows
    .filter((r) => {
      const k = nameKey(r.name);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .map((r) => {
      const reach = readContact(r.contact, code);
      return {
        id: newId(), name_key: nameKey(r.name), name: r.name, rank: r.rank, area: r.area, type: r.type, score: r.score, tier: r.tier, deck_plan: r.deckPlan, deck_note: r.deckNote,
        why: r.why, fix: r.fix, decision_maker: r.decisionMaker, first_channel: r.firstChannel, contact: r.contact, ...reach, service: r.service, opener: r.opener, hook: r.hook,
        slide: r.slide, objection: r.objection, answer: r.answer, messages: r.messages, stage: r.stage, next_action: r.nextAction, next_date: r.nextDate || null,
        first_touch: r.firstTouch || null, last_touch: r.lastTouch || null, touches: r.touches, deck_sent: r.deckSent || null, notes: r.notes, outcome: r.outcome,
        proposal_value: r.proposalValue, followers: r.followers,
        // a six-touch list is an email sequence; a lead with no email gets the DM version
        cadence: r.cadence === "six" && !reach.email ? "dm" : r.cadence,
      };
    });
  if (!data.length) return { added: 0, updated: 0 };
  const cols =
    "id, name_key, name, rank, area, type, score, tier, deck_plan, deck_note, why, fix, decision_maker, first_channel, contact, email, phone, whatsapp, instagram, service, opener, hook, slide, objection, answer, messages, stage, next_action, next_date, first_touch, last_touch, touches, deck_sent, notes, outcome, proposal_value, followers, cadence";
  const keepOld = (c: string) => `${c} = coalesce(nullif(excluded.${c}, ''), hq_prospects.${c})`;
  const out = await (await db()).query(
    `insert into hq_prospects (list_id, created_by, ${cols})
     select $1, $2::bigint, ${cols} from jsonb_to_recordset($3::jsonb) as r(id text, name_key text, name text, rank int, area text, type text, score int, tier text, deck_plan text,
       deck_note text, why text, fix text, decision_maker text, first_channel text, contact text, email text, phone text, whatsapp text, instagram text, service text, opener text, hook text,
       slide text, objection text, answer text, messages jsonb, stage text, next_action text, next_date date, first_touch date, last_touch date, touches int, deck_sent date, notes text,
       outcome text, proposal_value numeric, followers int, cadence text)
     on conflict (list_id, name_key) do update set rank = coalesce(excluded.rank, hq_prospects.rank), score = coalesce(excluded.score, hq_prospects.score),
       ${["area", "type", "tier", "deck_plan", "deck_note", "why", "fix", "service", "opener", "hook", "slide", "objection", "answer"].map(keepOld).join(", ")},
       messages = case when excluded.messages = '[]'::jsonb then hq_prospects.messages else excluded.messages end, updated_at = now()
     returning (xmax = 0) as added`,
    [list.id, by, JSON.stringify(data)],
  );
  const added = out.filter((r) => r.added).length;
  return { added, updated: out.length - added };
}

/** Puts written messages on prospects already here, by business name. A touch that's sent again replaces the old wording. */
export async function addMessages(items: readonly { name: string; messages: Message[] }[]) {
  const q = await db();
  const byKey = new Map(items.map((i) => [nameKey(i.name), i.messages]));
  const rows = await q.query(`select id, name_key, messages from hq_prospects where name_key = any($1::text[])`, [[...byKey.keys()]]);
  const same = (a: Message, b: Message) => a.touch === b.touch && Boolean(a.dm) === Boolean(b.dm);
  const updates = rows.map((r) => {
    const fresh = byKey.get(String(r.name_key)) ?? [];
    return { id: r.id, messages: [...(r.messages as Message[]).filter((m) => !fresh.some((f) => same(f, m))), ...fresh].sort((a, b) => a.touch - b.touch) };
  });
  if (updates.length)
    await q.query(
      `update hq_prospects p set messages = r.messages, updated_at = now() from jsonb_to_recordset($1::jsonb) as r(id text, messages jsonb) where p.id = r.id`,
      [JSON.stringify(updates)],
    );
  const found = new Set(rows.map((r) => String(r.name_key)));
  return { matched: found.size, missing: items.filter((i) => !found.has(nameKey(i.name))).map((i) => i.name) };
}

/* ── Who did what ────────────────────────────────────────────────────── */

export type CallerWeek = { userId: number; name: string; calls: number; touches: number; replies: number; requests: number; holding: number };

/** Each person's calls, touches, replies and session requests since a date, and how many prospects they hold. */
export const callerWeekRead = (since: string, v: Viewer): Read<CallerWeek[]> =>
  read(
    `select u.id::int as "userId", u.name,
       count(a.id) filter (where a.action = 'activity.call')::int as calls,
       count(a.id) filter (where a.action in ('activity.email', 'activity.whatsapp', 'activity.message'))::int as touches,
       count(a.id) filter (where a.action = 'activity.reply')::int as replies,
       count(a.id) filter (where a.action = 'activity.request')::int as requests,
       (select count(*)::int from hq_prospects p where p.owner_id = u.id and p.stage not in ('won', 'lost', 'dnc')) as holding
     from desk_users u left join desk_audit a on a.actor_id = u.id and a.ref_type = 'prospect' and (a.at at time zone 'Africa/Lagos')::date >= $1::date
     where u.active and ($3::boolean or u.id = $2::bigint) and (u.roles && array['Cold Caller'] or a.id is not null or u.id = $2::bigint)
     group by u.id, u.name order by 3 desc, 4 desc, u.name`,
    [since, v.id, v.lead],
    (rows) => rows as CallerWeek[],
  );
