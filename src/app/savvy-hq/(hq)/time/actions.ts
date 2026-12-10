"use server";

import { refresh } from "next/cache";
import type { ActionResult } from "@/app/savvy-hq/actions";
import { requireModule } from "@/lib/desk/auth";
import { db } from "@/lib/desk/db";
import { readAll } from "@/lib/driver";
import { isOwner } from "@/lib/hq/access";
import * as data from "@/lib/hq/data";
import { notifyMany, notifyStmt } from "@/lib/hq/notify";
import * as plan from "@/lib/hq/plan";
import { completeTaskStmts } from "@/lib/hq/task-ops";
import * as time from "@/lib/hq/time";
import { MOODS, fmtHM, hhmm, lagosStamp, workedMin } from "@/lib/hq/time-model";
import { addDays, lagosToday } from "@/lib/hq/work";

// Clocking in and out. Each person only ever writes their own days, and every time is the server's.

const fail = (error: string): ActionResult => ({ ok: false, error });
const text = (v: unknown, max = 4000) => String(v ?? "").slice(0, max).trim();
const first = (n: string) => n.split(" ")[0] || n;
/** A real calendar day as YYYY-MM-DD, so it's safe to hand to the database as a date. */
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

export async function clockInAction(): Promise<ActionResult> {
  const user = await requireModule("time");
  const today = lagosToday();
  const r = await time.clockIn(user.id, today);
  if (!r.ok) return fail(r.error);
  if (r.late && !isOwner(user.ownRoles ?? user.roles))
    await notifyMany("owner", `${user.name} clocked in ${fmtHM(r.late)} late`, `Clocked in at ${hhmm(r.day.segs[0]?.in)}. Start time is ${r.workday.start}.`, "time", user.id);
  refresh();
  const back = r.day.segs.length > 1;
  return { ok: true, message: back ? "The clock is running again." : r.late ? `Clocked in, ${fmtHM(r.late)} after the start time.` : "You're clocked in. Have a good day." };
}

export async function breakAction(): Promise<ActionResult> {
  const user = await requireModule("time");
  if (!(await time.takeBreak(user.id, lagosToday()))) return fail("You're not clocked in.");
  refresh();
  return { ok: true, message: "Enjoy your break. Tap the clock when you're back." };
}

export type EodPrep = {
  day: string;
  isToday: boolean;
  mins: number;
  expected: number;
  mode: string;
  firstIn: string;
  breaks: number;
  late: number;
  done: string[];
  open: { id: string; title: string }[];
  /** this week's 12-week plan tactics */
  tactics: { id: string; title: string; done: boolean }[];
  tacticWeek: number;
};

/** What the end-of-day report shows: the day so far, what got done, and today's three still open. One round trip. */
export async function eodPrep(d?: string): Promise<EodPrep | null> {
  const user = await requireModule("time");
  const today = lagosToday();
  // an earlier day only when it was left open; anything else that isn't today shows nothing
  if (d && d !== today && !isDay(d)) return null;
  const target = d || today;
  const [open, tasks, sd, kind, tac] = await readAll(await db(), [
    time.openDaysRead(user.id, today),
    data.tasksRead({ assigneeId: user.id, doneSince: target }),
    data.standupRead(user.id, target),
    time.dayKindRead(user.id, target),
    plan.tacticsDueOnRead(user.id, target),
  ]);
  const row = open.find((x) => x.day === target) ?? null;
  if (target !== today && !row) return null;
  const w = kind.workday;
  const top = target === today ? (sd?.top ?? []) : [];
  const mode = row?.mode || kind.mode;
  return {
    day: target,
    isToday: target === today,
    mins: workedMin(row),
    expected: row?.expectedMin ?? (mode === "full" ? w.fullHours * 60 : mode === "half" ? w.halfHours * 60 : 0),
    mode,
    firstIn: row?.segs[0]?.in ?? "",
    breaks: row?.breaks.length ?? 0,
    late: row?.late ?? 0,
    done: tasks.filter((t) => t.status === "done" && t.doneDay === target).map((t) => t.title),
    open: top.map((id) => tasks.find((t) => t.id === id)).filter((t): t is data.Task => !!t && t.status !== "done").map((t) => ({ id: t.id, title: t.title })),
    tactics: tac.tactics.map((t) => ({ id: t.id, title: t.title, done: !!t.done[String(tac.week)] })),
    tacticWeek: tac.week,
  };
}

/** Clock out with the end-of-day report, for today or a day someone forgot to close. One read and one write. */
export async function clockOutAction(d: string, input: Record<string, unknown>): Promise<ActionResult> {
  const user = await requireModule("time");
  const today = lagosToday();
  const isToday = d === today;
  if (!isToday && !isDay(d)) return fail("That day is already closed.");
  // ticked-off tasks from today's three, and this week's tactics ticked off in the report
  const ids = Array.isArray(input.close) ? input.close.map(String) : [];
  const tacIds = Array.isArray(input.tac) ? input.tac.map(String) : [];
  const [open, kind, ticked, due, onDay] = await readAll(await db(), [
    time.openDaysRead(user.id, today),
    time.dayKindRead(user.id, d),
    // only the person's own, still open
    data.tasksRead({ assigneeId: user.id, open: true, ids }),
    plan.tacticsDueOnRead(user.id, d),
    data.tasksRead({ assigneeId: user.id, doneSince: d }),
  ]);
  // the day: today's, or an earlier one still open
  const row = open.find((x) => x.day === d) ?? null;
  if (!isToday && !row) return fail("That day is already closed.");
  const doneText = text(input.doneText);
  if (!doneText) return fail("Say what you got done.");
  const end = isToday ? null : lagosStamp(d, text(input.endTime, 5));
  const closing = [...new Set(ids)].map((id) => ticked.find((t) => t.id === id)).filter((t): t is data.Task => !!t);
  const closed = closing.map((t) => t.title);
  // only the person's own tactics due this week, not already ticked (finishing one of the tasks above ticks its own)
  const tick = due.tactics.filter(
    (t) => tacIds.includes(t.id) && !t.done[String(due.week)] && !closing.some((k) => k.tacticId === t.id && k.tacticWeek === due.week),
  );
  const already = onDay.filter((t) => t.status === "done" && t.doneDay === d && !closed.includes(t.title)).map((t) => t.title);
  const eod = {
    doneText,
    blockers: text(input.blockers),
    tomorrow: text(input.tomorrow, 300),
    mood: (MOODS as readonly string[]).includes(String(input.mood)) ? String(input.mood) : "",
    tasksDone: [...already, ...closed].slice(0, 40),
    tactics: tick.length,
  };
  const r = time.closeDayStmt(user.id, d, eod, end, row, kind);
  await data.batch([
    ...closing.flatMap((t) => completeTaskStmts(t, user).stmts),
    tick.length > 0 && plan.tickTacticsStmt(tick.map((t) => t.id), due.week),
    r.stmt,
    // the day's check-in closes too, so the Team page and Command centre show it
    data.standupStmt(user.id, d, { closedAt: r.end, doneText, blockers: eod.blockers, tomorrow: eod.tomorrow }, { startedAt: r.firstIn, energy: "", top: [] }),
    eod.tomorrow && input.addTomorrow ? data.createTaskStmt({ title: eod.tomorrow, assigneeId: user.id, due: isToday ? addDays(today, 1) : today, priority: "top" }, user.id).stmt : null,
    !isOwner(user.ownRoles ?? user.roles) &&
      notifyStmt(
        "owner",
        `${user.name} clocked out · ${fmtHM(r.worked)}`,
        `${eod.tasksDone.length} task${eod.tasksDone.length === 1 ? "" : "s"} finished.${eod.blockers ? ` Blocked on: ${eod.blockers.slice(0, 160)}` : ""} Read the full report on the Attendance page.`,
        "time",
        user.id,
      ),
  ]);
  refresh();
  return { ok: true, message: isToday ? `Clocked out after ${fmtHM(r.worked)}. Switch off properly, ${first(user.name)}.` : "That day is closed." };
}
