import "server-only";
import { cache } from "react";
import { db } from "../desk/db";
import { type Read, type Row, read, readOne } from "../driver";
import { type Role, cleanRoles } from "./access";
import { newId } from "./data";
import { type LeaveItem, type Pattern, type PatternReq, patternOf } from "./leave-model";
import { assertWritableColumns } from "./protected-fields";
import type { FieldMap } from "./sales";

type Stmt = [text: string, params: unknown[]];

// Leave, day changes, public holidays and work patterns (hq_leave and desk_users). Callers check
// access first; the rules live in leave-model.ts.

const day = (col: string) => `coalesce(to_char(${col}, 'YYYY-MM-DD'), '')`;
const iso = (col: string) => `coalesce(to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '')`;

const COLS = `id, user_id::int as "userId", type, ${day("start_date")} as start, ${day("end_date")} as "end", relief_id::int as "reliefId",
  relief_answer as "reliefAnswer", relief_note as "reliefNote", done_text as "doneText", todo_text as "todoText", handover, note,
  shift_from as "shiftFrom", shift_to as "shiftTo", status, reply, ${iso("created_at")} as "createdAt"`;

/** Cached for the request: the frame, the page and its parts share one read. */
export const listLeave = cache(readListLeave);

/**
 * Everything from the start of last year on: enough for this year's allowance and the calendar.
 * With `userId`, only that person's own items and the public holidays (what their day depends on).
 */
export const leaveRead = (userId?: number): Read<LeaveItem[]> =>
  read(
    `select ${COLS} from hq_leave where coalesce(end_date, start_date) >= date_trunc('year', now()) - interval '1 year'${userId === undefined ? "" : " and (user_id = $1 or user_id is null)"} order by start_date`,
    userId === undefined ? [] : [userId],
    (rows) => rows as LeaveItem[],
  );

async function readListLeave(): Promise<LeaveItem[]> {
  return readOne(await db(), leaveRead());
}

export const leaveByIdRead = (id: string): Read<LeaveItem | null> => read(`select ${COLS} from hq_leave where id = $1`, [id], (rows) => (rows[0] as LeaveItem) ?? null);

export async function getLeave(id: string) {
  return readOne(await db(), leaveByIdRead(id));
}

export type LeaveInput = Partial<Omit<LeaveItem, "id" | "createdAt">> & { type: string; start: string };

/** addLeave's statement and the new item's id, for `batch()`. */
export function addLeaveStmt(l: LeaveInput, by: number): { id: string; stmt: Stmt } {
  const id = newId();
  return {
    id,
    stmt: [
      `insert into hq_leave (id, user_id, type, start_date, end_date, relief_id, done_text, todo_text, handover, note, shift_from, shift_to, status, created_by)
     values ($1, $2, $3, $4::date, $5::date, $6, $7, $8, $9::text[], $10, $11, $12, $13, $14)`,
    [
      id, l.userId ?? null, l.type, l.start, l.end || l.start, l.reliefId ?? null, l.doneText ?? "", l.todoText ?? "", l.handover ?? [], l.note ?? "",
      l.shiftFrom ?? "", l.shiftTo ?? "", l.status ?? "pending", by,
      ],
    ],
  };
}

export async function addLeave(l: LeaveInput, by: number) {
  const { id, stmt } = addLeaveStmt(l, by);
  await (await db()).query(...stmt);
  return id;
}

const FIELDS: FieldMap = {
  status: ["status", "text"],
  reply: ["reply", "text"],
  reliefId: ["relief_id", "bigint"],
  reliefAnswer: ["relief_answer", "text"],
  reliefNote: ["relief_note", "text"],
  reviewedBy: ["reviewed_by", "bigint"],
};

/**
 * patchLeave's statement, for `batch()`: only the fields given (blank dates and numbers become
 * null), with relief_at following the relief officer's answer and reviewed_at stamped on review.
 */
export function patchLeaveStmt(id: string, patch: Partial<LeaveItem> & { reviewedBy?: number }): Stmt | null {
  const sets: string[] = [];
  const params: unknown[] = [id];
  for (const [k, v] of Object.entries(patch)) {
    if (!Object.hasOwn(FIELDS, k)) continue;
    const [col, cast] = FIELDS[k];
    assertWritableColumns("hq_leave", [col]);
    params.push(cast === "jsonb" ? JSON.stringify(v ?? null) : v === "" && cast !== "text" ? null : v);
    sets.push(`${col} = $${params.length}::${cast}`);
    // the answer just set, not the one before (a single update reads the old row)
    if (k === "reliefAnswer") sets.push(`relief_at = case when $${params.length}::${cast} = '' then null else now() end`);
    if (k === "reviewedBy") sets.push(`reviewed_at = now()`);
  }
  if (!sets.length) return null;
  return [`update hq_leave set ${sets.join(", ")}, updated_at = now() where id = $1`, params];
}

export async function patchLeave(id: string, patch: Partial<LeaveItem> & { reviewedBy?: number }) {
  const stmt = patchLeaveStmt(id, patch);
  if (stmt) await (await db()).query(...stmt);
}

export const deleteLeaveStmt = (id: string): Stmt => [`delete from hq_leave where id = $1`, [id]];

export async function deleteLeave(id: string) {
  await (await db()).query(...deleteLeaveStmt(id));
}

/* ── Work patterns ───────────────────────────────────────────────────── */

export type TeamPerson = { id: number; name: string; roles: Role[]; title: string; pattern: Pattern; patternSet: boolean; patternReq: PatternReq | null; leaveDays: number | null };

/** Cached for the request: the frame, the page and its parts share one read. */
export const listTeamPatterns = cache(readListTeamPatterns);

/** Active people with their usual week (or just one of them, with `userId`). */
export const teamPatternsRead = (userId?: number): Read<TeamPerson[]> =>
  read(
    `select id::int, name, roles, title, pattern, pattern_req as "patternReq", leave_days as "leaveDays" from desk_users where active${userId === undefined ? "" : " and id = $1"} order by name`,
    userId === undefined ? [] : [userId],
    toTeam,
  );

/** One active person with their usual week, or null. */
export const teammateRead = (userId: number): Read<TeamPerson | null> => {
  const r = teamPatternsRead(userId);
  return { stmts: r.stmts, map: (results) => r.map(results)[0] ?? null };
};

async function readListTeamPatterns(): Promise<TeamPerson[]> {
  return readOne(await db(), teamPatternsRead());
}

function toTeam(rows: Row[]): TeamPerson[] {
  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    roles: cleanRoles(r.roles),
    title: String(r.title ?? ""),
    pattern: patternOf(r.pattern),
    patternSet: !!r.pattern,
    patternReq: r.patternReq && typeof r.patternReq === "object" ? { ...(r.patternReq as PatternReq), pattern: patternOf((r.patternReq as PatternReq).pattern) } : null,
    leaveDays: r.leaveDays === null || r.leaveDays === undefined ? null : Number(r.leaveDays),
  }));
}

export async function setPattern(userId: number, pattern: Pattern) {
  await (await db()).query(`update desk_users set pattern = $2::jsonb where id = $1`, [userId, JSON.stringify(pattern)]);
}

export async function setPatternReq(userId: number, req: PatternReq | null) {
  await (await db()).query(...patternReqStmt(userId, req));
}

/** Sets someone's request for a new week, and their week too when `pattern` is given, in one statement for `batch()`. */
export function patternReqStmt(userId: number, req: PatternReq | null, pattern?: Pattern): Stmt {
  return pattern
    ? [`update desk_users set pattern = $3::jsonb, pattern_req = $2::jsonb where id = $1`, [userId, req ? JSON.stringify(req) : null, JSON.stringify(pattern)]]
    : [`update desk_users set pattern_req = $2::jsonb where id = $1`, [userId, req ? JSON.stringify(req) : null]];
}

export async function setLeaveDays(userId: number, n: number | null) {
  await (await db()).query(`update desk_users set leave_days = $2 where id = $1`, [userId, n]);
}

/* ── Relief cover ────────────────────────────────────────────────────── */

/** The roles of everyone this person is the relief for on approved leave covering `day`. */
export async function borrowedRoles(userId: number, on: string): Promise<{ absentId: number; name: string; roles: Role[]; end: string }[]> {
  const rows = await (await db()).query(
    `select a.id::int as "absentId", a.name, a.roles, ${day("coalesce(l.end_date, l.start_date)")} as "end"
     from hq_leave l join desk_users a on a.id = l.user_id
     where l.relief_id = $1 and l.user_id <> $1 and l.status = 'approved' and l.type <> 'shift'
       and $2::date between l.start_date and coalesce(l.end_date, l.start_date)`,
    [userId, on],
  );
  return rows.map((r) => ({ absentId: Number(r.absentId), name: String(r.name), roles: cleanRoles(r.roles), end: String(r.end) }));
}
