import "server-only";
import { cache } from "react";
import { type Read, type Row, coalescing, connect, inWorkers, readOne } from "../driver";
import { ensureCurrentSchema } from "../schema";
import {
  type Application,
  type ApplicationEdit,
  type AuditEntry,
  type DeskData,
  type EditableSetting,
  type Lead,
  type LeadFlag,
  type SentMail,
  type Settings,
  SETTING_DEFAULTS,
  SETTING_KEYS,
  STATUSES,
  amount,
  nowStamp,
} from "./model";
import { derivedSettings } from "./logic";
import type { SyncStatus } from "./sheets";

// The Visibility Session backend lives in Neon Postgres. DATABASE_URL is set in .env.local
// (never committed) and in the host's environment settings.

export class NotConfiguredError extends Error {
  constructor() {
    super("DATABASE_URL is not set. Add the Neon connection string to .env.local or the host's environment.");
  }
}

function sql() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new NotConfiguredError();
  return connect(url);
}

let ready: Promise<void> | null = null;
let current = false;

async function bringUpToDate() {
  const db = sql();
  if (await ensureCurrentSchema(db)) {
    const keys = Object.keys(SETTING_DEFAULTS);
    await db.query(
      `insert into vs_settings (key, value) select * from unnest($1::text[], $2::text[]) on conflict (key) do nothing`,
      [keys, keys.map((k) => SETTING_DEFAULTS[k as keyof Settings] ?? "")],
    );
  }
  current = true;
}

/**
 * Brings the tables up to date on first use, and seeds the default settings without overwriting any.
 * On Cloudflare Workers each request checks for itself until one has finished: a promise started by
 * one request can't be awaited by another there, and a request cut short would leave every later
 * one waiting on a promise that never settles. Elsewhere concurrent first requests share one check.
 */
// On Workers, every db() call in one request shares one check (React's per-request cache).
const checkThisRequest = cache(bringUpToDate);

export function ensureSchema(): Promise<void> {
  if (current) return Promise.resolve();
  if (inWorkers) return checkThisRequest();
  ready ??= bringUpToDate().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

// One connection per request while a page renders, which lets the reads its parts start together
// go to the database as one call (see coalescing in driver.ts). Outside a render (server actions,
// jobs, scripts) cache() keeps nothing and every call gets its own.
const requestSql = cache(() => coalescing(sql()));

export async function db() {
  await ensureSchema();
  return requestSql();
}

/* ── Reading ─────────────────────────────────────────────────────────── */

// Dates and times are shown in Lagos time, the studio's working day.
const TZ = "Africa/Lagos";
const stampCol = (c: string) => `coalesce(to_char(${c} at time zone '${TZ}', 'YYYY-MM-DD HH24:MI'), '')`;
const dateCol = (c: string) => `coalesce(to_char(${c}, 'YYYY-MM-DD'), '')`;

// millisecond stamp of the last edit, so two people saving the same application can't overwrite each other
const VERSION = `(extract(epoch from updated) * 1000)::bigint::text`;

/** An application's columns as the desk reads them (unqualified, so they also read a CTE's rows). */
export const APP_COLS = `id, ${stampCol("submitted")} as submitted, name, role, company, site, email, whatsapp,
  moment, timing as "when", budget, decider, worth, route, source, coalesce(lookup_score::text, '') as score, consent,
  status, owner, ${dateCol("session_date")} as "sessionDate", session_time as "sessionTime",
  ${stampCol("first_reply")} as "firstReply", review_link as "reviewLink", outcome,
  coalesce(deal_value::text, '') as "dealValue", ${dateCol("follow_up")} as "followUp", notes,
  ${stampCol("updated")} as updated, ${VERSION} as version`;
const APP_SELECT = `select ${APP_COLS} from vs_applications`;

export async function getApplication(id: string) {
  const rows = (await (await db()).query(`${APP_SELECT} where id = $1`, [id])) as Application[];
  return rows[0] ?? null;
}

/** The stored settings the desk knows about, from vs_settings rows. */
function storedSettings(rows: Row[]) {
  const stored: Settings = {};
  for (const r of rows as { key: string; value: string }[]) if ((SETTING_KEYS as readonly string[]).includes(r.key)) stored[r.key as keyof Settings] = r.value;
  return stored;
}

// where loadDesk's copy to the Google Sheet records how it went (sheets.ts's SYNC_KEY)
const SHEET_SYNC_KEY = "sheet_last_sync";

/** Everything the desk shows, plus how the last copy to the Google Sheet went (sheets.ts's lastSync()). One round trip. */
export const deskRead: Read<{ data: DeskData; synced: SyncStatus }> = {
  stmts: [
    [`${APP_SELECT} order by submitted desc`],
    [
      `select id, ${stampCol("at")} as at, name, email, moment, source, email1_sent as email1, email2_sent as email2, applied, notes
       from vs_checklist_leads order by at desc`,
    ],
    [
      `select id, ${stampCol("at")} as at, kind, to_email as "to", subject, status, detail, lead_id as "leadId"
       from vs_sent_mail order by at desc limit 500`,
    ],
    [`select key, value from vs_settings`],
  ],
  map: ([appRows, leadRows, mailRows, settingRows]) => {
    const apps = appRows as Application[];
    const sync = settingRows.find((r) => r.key === SHEET_SYNC_KEY);
    let synced: SyncStatus = null;
    try {
      synced = sync ? JSON.parse(sync.value) : null;
    } catch {
      synced = null;
    }
    return {
      data: { apps, leads: leadRows as Lead[], mails: mailRows as SentMail[], settings: derivedSettings(apps, storedSettings(settingRows)), loadedAt: Date.now() },
      synced,
    };
  },
};

export async function loadDesk(): Promise<DeskData> {
  return (await readOne(await db(), deskRead)).data;
}

/**
 * The settings with the ones worked out from the applications filled in, as loadDesk gives them,
 * reading only the two columns of the applications that those need. One round trip.
 */
export const settingsRead: Read<Settings> = {
  stmts: [
    [`select status, ${dateCol("session_date")} as "sessionDate" from vs_applications where session_date is not null`],
    [`select key, value from vs_settings`],
  ],
  map: ([apps, settingRows]) => derivedSettings(apps as Application[], storedSettings(settingRows)),
};

export async function loadSettings() {
  return readOne(await db(), settingsRead);
}

/** The settings the public website may see. */
export async function publicSettings() {
  const s = await loadSettings();
  return {
    sessions_per_month: Number(s.sessions_per_month) || 0,
    sessions_remaining: Number(s.sessions_remaining) || 0,
    applications_open: s.applications_open === "TRUE",
    waitlist_when_full: s.waitlist_when_full === "TRUE",
    minimum_monthly_budget: amount(s.minimum_monthly_budget),
    priority_from_band: s.priority_from_band ?? "",
    session_value: amount(s.session_value),
    site_seats_line: s.site_seats_line ?? "",
    booking_link: s.booking_link ?? "",
    whatsapp_number: s.whatsapp_number ?? "",
    client_slots_total: Number(s.client_slots_total) || 0,
    client_slots_left: Number(s.client_slots_left) || 0,
    site_clients_line: s.site_clients_line ?? "",
  };
}

/* ── Writing ─────────────────────────────────────────────────────────── */

const blankToNull = (v: string) => (v.trim() ? v.trim() : null);

/** Lagos-time stamps like "2026-10-26 14:05" from the desk. */
const stampToTs = (v: string) => (v.trim() ? `${v.trim().replace(" ", "T")}:00+01:00` : null);

export function newApplicationId(d = new Date()) {
  const ymd = nowStamp(d).slice(2, 10).replace(/-/g, "");
  return `VS-${ymd}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

export type NewApplication = Omit<Application, "submitted" | "updated" | "version" | "score" | keyof ApplicationEdit> &
  Partial<ApplicationEdit> & { score?: number | null };

export async function insertApplication(a: NewApplication) {
  await (await db()).query(...insertApplicationStmt(a));
}

/** insertApplication's statement, for `batch()`. */
export function insertApplicationStmt(a: NewApplication): [string, unknown[]] {
  return [
    `insert into vs_applications (id, name, role, company, site, email, whatsapp, moment, timing, budget, decider, worth,
      route, source, lookup_score, consent, status, owner, notes)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
    [
      a.id, a.name, a.role, a.company, a.site, a.email, a.whatsapp, a.moment, a.when, a.budget, a.decider, a.worth,
      a.route, a.source, a.score ?? null, a.consent, a.status ?? "New", a.owner ?? "", a.notes ?? "",
    ],
  ];
}

/**
 * Saves the team's edits unless someone else saved since `expectedVersion`. Returns the application
 * as it was and as it is now, or null when it wasn't saved. One statement.
 */
export async function updateApplication(id: string, f: ApplicationEdit, expectedVersion: string) {
  const status = (STATUSES as readonly string[]).includes(f.status) ? f.status : "New";
  const rows = await (await db()).query(
    `with old as (${APP_SELECT} where id = $1), u as (
       update vs_applications set status=$2, owner=$3, session_date=$4::date, session_time=$5, first_reply=$6::timestamptz,
         review_link=$7, outcome=$8, deal_value=$9::bigint, follow_up=$10::date, notes=$11, updated=now()
       where id=$1 and ${VERSION} = $12 returning *
     )
     select (select row_to_json(old) from old) as before, row_to_json(n) as after from (select ${APP_COLS} from u) n`,
    [
      id, status, f.owner, blankToNull(f.sessionDate), f.sessionTime, stampToTs(f.firstReply), f.reviewLink.trim(),
      f.outcome.trim(), amount(f.dealValue) || null, blankToNull(f.followUp), f.notes, expectedVersion,
    ],
  );
  return rows[0] ? (rows[0] as { before: Application | null; after: Application }) : null;
}

/** Deletes an application and returns it as it was, or null if it wasn't there. */
export async function deleteApplication(id: string) {
  const rows = (await (await db()).query(`with d as (delete from vs_applications where id = $1 returning *) select ${APP_COLS} from d`, [id])) as Application[];
  return rows[0] ?? null;
}

/** Saves a checklist sign-up and returns its id. */
export async function insertLead(l: Pick<Lead, "name" | "email" | "moment" | "source">) {
  const rows = (await (await db()).query(
    `insert into vs_checklist_leads (name, email, moment, source) values ($1,$2,$3,$4) returning id`,
    [l.name, l.email, l.moment, l.source],
  )) as { id: number }[];
  return Number(rows[0].id);
}

export async function getLeadName(id: number) {
  const rows = (await (await db()).query(`select name from vs_checklist_leads where id = $1`, [id])) as { name: string }[];
  return rows[0]?.name ?? "";
}

const FLAG_COLS: Record<LeadFlag, string> = { email1: "email1_sent", email2: "email2_sent", applied: "applied" };

/** Sets one of a lead's ticks. Returns the lead's name ("" when there's no such lead). */
export async function setLeadFlag(id: number, flag: LeadFlag, value: boolean) {
  const rows = (await (await db()).query(`update vs_checklist_leads set ${FLAG_COLS[flag]} = $2 where id = $1 returning name`, [id, value])) as { name: string }[];
  return rows[0]?.name ?? "";
}

export async function markLeadApplied(email: string) {
  await (await db()).query(...markLeadAppliedStmt(email));
}

/** markLeadApplied's statement, for `batch()`. */
export const markLeadAppliedStmt = (email: string): [string, unknown[]] => [`update vs_checklist_leads set applied = true where lower(email) = lower($1)`, [email]];

/** Deletes a lead. Returns its name ("" when there was no such lead). */
export async function deleteLead(id: number) {
  const rows = (await (await db()).query(`delete from vs_checklist_leads where id = $1 returning name`, [id])) as { name: string }[];
  return rows[0]?.name ?? "";
}

export async function saveSettings(values: Partial<Record<EditableSetting, string>>, by: string) {
  const keys = Object.keys(values);
  if (!keys.length) return;
  await (await db()).query(
    `insert into vs_settings (key, value, updated, updated_by)
     select k, v, now(), $3 from unnest($1::text[], $2::text[]) as t(k, v)
     on conflict (key) do update set value = excluded.value, updated = now(), updated_by = excluded.updated_by`,
    [keys, keys.map((k) => values[k as EditableSetting] ?? ""), by],
  );
}

/* ── Sent mail ───────────────────────────────────────────────────────── */

export async function logMail(m: Pick<SentMail, "kind" | "to" | "subject" | "status" | "detail" | "leadId">) {
  await (await db()).query(
    `insert into vs_sent_mail (kind, to_email, subject, status, detail, lead_id) values ($1,$2,$3,$4,$5,$6)`,
    [m.kind, m.to, m.subject, m.status, m.detail.slice(0, 1000), m.leadId],
  );
}

/* ── Audit log ───────────────────────────────────────────────────────── */

/** Records one desk action. Never throws: a failed log line shouldn't undo work that already saved. */
export async function audit(e: Omit<AuditEntry, "id" | "at">) {
  try {
    await (await db()).query(
      `insert into desk_audit (actor, actor_email, action, target, summary, changes) values ($1,$2,$3,$4,$5,$6::jsonb)`,
      [e.actor, e.actorEmail, e.action, e.target, e.summary.slice(0, 1000), e.changes ? JSON.stringify(e.changes) : null],
    );
  } catch (err) {
    console.error("audit log write failed", err);
  }
}

export async function loadAudit() {
  return (await (await db()).query(
    `select id, ${stampCol("at")} as at, actor, actor_email as "actorEmail", action, target, summary, changes
     from desk_audit order by at desc limit 1000`,
  )) as AuditEntry[];
}

export async function getSettingValues(keys: string[]) {
  const rows = (await (await db()).query(`select key, value from vs_settings where key = any($1::text[])`, [keys])) as {
    key: string;
    value: string;
  }[];
  return Object.fromEntries(rows.map((r) => [r.key, r.value])) as Record<string, string>;
}

export async function getMail(id: number) {
  const rows = (await (await db()).query(
    `select id, kind, to_email as "to", subject, status, detail, lead_id as "leadId" from vs_sent_mail where id = $1`,
    [id],
  )) as Omit<SentMail, "at">[];
  return rows[0] ?? null;
}
