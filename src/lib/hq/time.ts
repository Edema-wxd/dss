import "server-only";
import { db } from "../desk/db";
import { type Read, combine, read, readAll, readOne } from "../driver";
import { type GeneralSettings, WORKDAY_DEFAULTS, generalRead, getGeneral } from "./data";
import { leaveRead, teamPatternsRead } from "./leave";
import { type DayKind, dayMode } from "./leave-model";
import { type Eod, type TimeDay, type Workday, closeAt, expectedMin, lateBy, segMins } from "./time-model";

// Attendance rows (hq_time), one per person per day. Every stamp is the server's clock, so
// hours can't be moved by changing a laptop's time. Each person writes only their own days.

const day = (col: string) => `coalesce(to_char(${col}, 'YYYY-MM-DD'), '')`;
const iso = (col: string) => `coalesce(to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '')`;
const COLS = `user_id::int as "userId", ${day("day")} as day, segs, breaks, status, late, mode, expected_min as "expectedMin", worked_min as "workedMin", eod, ${iso("closed_at")} as "closedAt"`;

/** The working day from settings/general, with HQ's defaults for anything not set. */
export function workdayOf(g: GeneralSettings): Workday {
  const w = { ...WORKDAY_DEFAULTS, ...g.workday };
  return { start: String(w.start), end: String(w.end), fullHours: Number(w.fullHours) || 9, halfHours: Number(w.halfHours) || 4.25, grace: Number(w.grace) || 0 };
}

export async function workday(): Promise<Workday> {
  return workdayOf(await getGeneral());
}

/** Days from `since` on, for some people (or everyone). */
export async function listTime(since: string, userIds?: readonly number[]): Promise<TimeDay[]> {
  const params: unknown[] = [since];
  let where = `day >= $1::date`;
  if (userIds) {
    params.push(userIds);
    where += ` and user_id = any($2::bigint[])`;
  }
  return (await (await db()).query(`select ${COLS} from hq_time where ${where} order by day`, params)) as TimeDay[];
}

export const dayRead = (userId: number, d: string): Read<TimeDay | null> =>
  read(`select ${COLS} from hq_time where user_id = $1 and day = $2::date`, [userId, d], (rows) => (rows[0] as TimeDay) ?? null);

export async function getDay(userId: number, d: string): Promise<TimeDay | null> {
  return readOne(await db(), dayRead(userId, d));
}

/** Earlier days left clocked in or on a break. */
export async function openPastDays(userId: number, today: string): Promise<TimeDay[]> {
  return (await (await db()).query(`select ${COLS} from hq_time where user_id = $1 and day < $2::date and status in ('in', 'break') order by day`, [userId, today])) as TimeDay[];
}

/** Today's record and every earlier day left clocked in or on a break, oldest first. */
export const openDaysRead = (userId: number, today: string): Read<TimeDay[]> =>
  read(
    `select ${COLS} from hq_time where user_id = $1 and (day = $2::date or (day < $2::date and status in ('in', 'break'))) order by day`,
    [userId, today],
    (rows) => rows as TimeDay[],
  );

export const clockStateRead = (userId: number, today: string): Read<{ day: TimeDay | null; missed: string | null }> =>
  combine([openDaysRead(userId, today)], ([rows]) => ({ day: rows.find((r) => r.day === today) ?? null, missed: rows.find((r) => r.day < today)?.day ?? null }));

/** The clock in the top bar: today's record and the earliest earlier day left open, in one query. */
export async function clockState(userId: number, today: string): Promise<{ day: TimeDay | null; missed: string | null }> {
  return readOne(await db(), clockStateRead(userId, today));
}

/**
 * What kind of day it is for one person, from their week and the leave calendar (only their own
 * leave and the public holidays are read), and the working day's hours. One round trip.
 */
export const dayKindRead = (userId: number, d: string): Read<{ mode: DayKind; workday: Workday }> =>
  combine([teamPatternsRead(userId), leaveRead(userId), generalRead], ([people, items, g]) => ({
    mode: people[0] ? dayMode(items, userId, people[0].pattern, d) : "full",
    workday: workdayOf(g),
  }));

/** What kind of day it is for one person, from their week and the leave calendar. */
export async function modeFor(userId: number, d: string) {
  return (await readOne(await db(), dayKindRead(userId, d))).mode;
}

/** The server's time to the second, as the stamps are kept. */
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

export type ClockResult = { ok: true; late: number; day: TimeDay; workday: Workday } | { ok: false; missed?: string; error: string };

/** Clock in, back from a break, or back in after clocking out. Two round trips. */
export async function clockIn(userId: number, today: string): Promise<ClockResult> {
  const q = await db();
  const [state, kind] = await readAll(q, [clockStateRead(userId, today), dayKindRead(userId, today)]);
  if (state.missed) return { ok: false, missed: state.missed, error: "Close the day you didn't clock out of first." };
  const now = nowIso();
  const d = state.day;
  const w = kind.workday;
  if (d) {
    if (d.status === "in") return { ok: true, late: 0, day: d, workday: w };
    const segs = [...d.segs, { in: now, out: null }];
    const breaks = d.breaks.map((b) => (b.end ? b : { ...b, end: now }));
    const rows = (await q.query(`update hq_time set segs = $3::jsonb, breaks = $4::jsonb, status = 'in' where user_id = $1 and day = $2::date returning ${COLS}`, [
      userId,
      today,
      JSON.stringify(segs),
      JSON.stringify(breaks),
    ])) as TimeDay[];
    return { ok: true, late: 0, day: rows[0], workday: w };
  }
  const late = lateBy(now, w, kind.mode);
  // a double tap can race: the second insert does nothing, and the day the first one made comes back
  const rows = (await q.query(
    `with ins as (
       insert into hq_time (user_id, day, segs, breaks, status, late, mode, expected_min) values ($1, $2::date, $3::jsonb, '[]', 'in', $4, $5, $6)
       on conflict (user_id, day) do nothing returning *)
     select ${COLS} from ins union all select ${COLS} from hq_time where user_id = $1 and day = $2::date and not exists (select 1 from ins)`,
    [userId, today, JSON.stringify([{ in: now, out: null }]), late, kind.mode, expectedMin(kind.mode, w)],
  )) as TimeDay[];
  // a tap racing this one may have made the day after this statement began, out of its sight: read it again
  return { ok: true, late, day: rows[0] ?? (await getDay(userId, today))!, workday: w };
}

/** Starts a break, if the clock is running. One query. */
export async function takeBreak(userId: number, today: string) {
  const rows = await (await db()).query(
    `update hq_time set
       segs = (select coalesce(jsonb_agg(case when coalesce(s->>'out', '') = '' then s || jsonb_build_object('out', $3::text) else s end order by i), '[]'::jsonb)
               from jsonb_array_elements(segs) with ordinality as e(s, i)),
       breaks = breaks || jsonb_build_array(jsonb_build_object('start', $3::text, 'end', null)),
       status = 'break'
     where user_id = $1 and day = $2::date and status = 'in' returning 1`,
    [userId, today, nowIso()],
  );
  return rows.length > 0;
}

/**
 * closeDay's write, for `batch()`, worked out from the day as it stands (`cur`) and what kind of
 * day it is (used only when the day has no expected hours yet). Today ends now; an earlier day
 * someone forgot to close ends at the time they give (`end`).
 */
export function closeDayStmt(
  userId: number,
  d: string,
  eod: Eod,
  end: string | null,
  cur: Pick<TimeDay, "segs" | "breaks" | "expectedMin"> | null,
  kind: { mode: DayKind; workday: Workday },
) {
  const day = cur ?? { segs: [], breaks: [], expectedMin: null };
  const stop = end ?? nowIso();
  const { segs, breaks } = closeAt(day, stop);
  const worked = Math.round(segMins(segs));
  let expected = day.expectedMin;
  if (expected === null || expected === undefined) expected = expectedMin(kind.mode, kind.workday);
  const stmt: [string, unknown[]] = [
    `insert into hq_time (user_id, day, segs, breaks, status, worked_min, expected_min, eod, closed_at, mode)
     values ($1, $2::date, $3::jsonb, $4::jsonb, 'out', $5, $6, $7::jsonb, now(), '')
     on conflict (user_id, day) do update set segs = excluded.segs, breaks = excluded.breaks, status = 'out', worked_min = excluded.worked_min,
       expected_min = coalesce(hq_time.expected_min, excluded.expected_min), eod = excluded.eod, closed_at = now()`,
    [userId, d, JSON.stringify(segs), JSON.stringify(breaks), worked, expected, JSON.stringify(eod)],
  ];
  return { stmt, worked, firstIn: segs[0]?.in ?? stop, end: stop };
}

/**
 * Clock out and file the end-of-day report. Today ends now; an earlier day someone forgot to
 * close ends at the time they give (`end`). Returns the minutes worked.
 */
export async function closeDay(userId: number, d: string, eod: Eod, end: string | null) {
  const q = await db();
  const [cur, kind] = await readAll(q, [dayRead(userId, d), dayKindRead(userId, d)]);
  const r = closeDayStmt(userId, d, eod, end, cur, kind);
  await q.query(...r.stmt);
  return { worked: r.worked, firstIn: r.firstIn, end: r.end };
}
