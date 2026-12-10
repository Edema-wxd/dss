import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, disconnect, isLocalUrl } from "../driver";
import { lagosToday, periodKey } from "./work";

// The single-statement and batched writes that replaced read-then-write loops, against a real
// Postgres. Needs TEST_DATABASE_URL (local, "test" in the name); it is wiped first. Everyone here
// is made up.

const url = process.env.TEST_DATABASE_URL ?? "";
const usable = isLocalUrl(url) && /test/.test(new URL(url).pathname);

describe.skipIf(!usable)("fewer round trips, same results", () => {
  let data: typeof import("./data");
  let plan: typeof import("./plan");
  let leave: typeof import("./leave");
  let time: typeof import("./time");
  let ada: number, bo: number;
  const sql = () => connect(url);
  const actor = () => ({ id: bo, name: "Bo Staff", email: "bo@example.test" });

  beforeAll(async () => {
    await sql().query(`drop schema public cascade`);
    await sql().query(`create schema public`);
    process.env.DATABASE_URL = url;
    data = await import("./data");
    plan = await import("./plan");
    leave = await import("./leave");
    time = await import("./time");
    const { createUser, listUsers } = await import("../desk/auth");
    await createUser({ name: "Ada Owner", email: "ada@example.test", password: "a-long-password", roles: ["Owner"] });
    await createUser({ name: "Bo Staff", email: "bo@example.test", password: "a-long-password", roles: ["Contributor"] });
    const users = await listUsers();
    [ada, bo] = ["ada", "bo"].map((n) => users.find((u) => u.email.startsWith(n))!.id);
  });

  afterAll(() => disconnect());

  it("finishes a repeating tactic task in one batch: done, next copy, log line and tactic tick", async () => {
    const { completeTask } = await import("./task-ops");
    const cycle = await plan.createCycle({ start: "2026-11-30", vision: "", target: 85, goals: [] }, ada);
    const tac = await plan.addTactic({ userId: bo, cycleId: cycle, goalId: null, title: "Call five leads", weeks: [2] }, bo);
    const id = await data.createTask({ title: "Weekly calls", assigneeId: bo, due: "2026-12-07", repeat: "weekly", tacticId: tac, tacticWeek: 2 }, bo);
    const next = await completeTask((await data.getTask(id))!, actor());
    expect(next).toBeTruthy();
    expect(await data.getTask(id)).toMatchObject({ status: "done", doneDay: lagosToday() });
    expect((await plan.getTactic(tac))!.done["2"]).toMatch(/Z$/);
    const copies = (await data.listTasks({ assigneeId: bo, open: true })).filter((t) => t.title === "Weekly calls");
    expect(copies).toEqual([expect.objectContaining({ due: next, repeat: "weekly", status: "todo" })]);
    const log = await sql().query(`select action, summary from desk_audit where action = 'task.done'`);
    expect(log).toEqual([{ action: "task.done", summary: `Done: Weekly calls. Next one due ${next}` }]);
  });

  it("filters tasks in the database: open, by id, from a procedure, several people, a handover", async () => {
    const a = await data.createTask({ title: "A", assigneeId: ada }, ada);
    const b = await data.createTask({ title: "B", assigneeId: bo, sopId: "sop1" }, ada);
    const c = await data.createTask({ title: "C", assigneeId: bo }, ada);
    await data.updateTask(c, { status: "done" });
    expect((await data.listTasks({ open: true, ids: [a, b, c] })).map((t) => t.title)).toEqual(["A", "B"]);
    expect((await data.listTasks({ open: true, sop: true })).map((t) => t.title)).toEqual(["B"]);
    expect((await data.listTasks({ assigneeIds: [ada], ids: [a, b, c] })).map((t) => t.title)).toEqual(["A"]);
    const lv = await leave.addLeave({ userId: bo, type: "leave", start: "2026-12-14", reliefId: ada, handover: [b, c] }, bo);
    expect((await data.listTasks({ open: true, handoverOf: lv })).map((t) => t.title)).toEqual(["B"]);
    // handing over: new owner and notes, one statement
    await data.batch([data.handTasksStmt(ada, [{ id: b, notes: "Covering for Bo" }])]);
    expect(await data.getTask(b)).toMatchObject({ assigneeId: ada, notes: "Covering for Bo" });
  });

  it("starts a standup from defaults only when there is none yet", async () => {
    const day = "2026-12-08";
    await data.saveStandup(bo, day, { top: ["x"] }, { startedAt: "2026-12-08T08:00:00Z", energy: "" });
    await data.saveStandup(bo, day, { top: ["y"] }, { startedAt: "2026-12-08T09:30:00Z", energy: "" });
    expect((await data.getStandups(day)).get(bo)).toEqual({ startedAt: "2026-12-08T08:00:00Z", energy: "", top: ["y"] });
  });

  it("counts every KPI source in one read, and logs several numbers in one statement", async () => {
    const k = (title: string, source: string, ownerId: number | null, period = "month") =>
      data.saveKpi(null, { title, ownerId, unit: "number", target: 4, period, direction: "up", source, weight: 1, how: "" }, ada);
    const [won, touches, tasks, nobody, m1, m2] = [
      await k("Deals won", "auto_won", bo),
      await k("Follow-ups", "auto_touches", bo),
      await k("Tasks done", "auto_tasks", bo, "week"),
      await k("Unowned tasks", "auto_tasks", null, "week"),
      await k("Pitches", "manual", bo),
      await k("Posts", "manual", bo, "week"),
    ];
    await sql().query(`insert into hq_contacts (id, name, stage, owner_id, won_at) values ('c1', 'Made Up Ltd', 'won', $1, now())`, [bo]);
    await sql().query(
      `insert into desk_audit (actor, actor_email, actor_id, action, target, summary, ref_type, ref_id) values ('Bo', 'bo@example.test', $1, 'activity.call', 'contact:c1', 'Called', 'contact', 'c1')`,
      [bo],
    );
    const loose = await data.createTask({ title: "Nobody's" }, ada);
    await data.updateTask(loose, { status: "done" });
    const kpis = await data.listKpis();
    await data.batch([data.logKpisStmt([{ kpi: kpis.find((x) => x.id === m1)!, value: 3 }, { kpi: kpis.find((x) => x.id === m2)!, value: 2 }], bo)]);
    await data.batch([data.logKpisStmt([{ kpi: kpis.find((x) => x.id === m1)!, value: 5 }], bo)]);
    const rows = await sql().query(`select kpi_id, period_key, value::float as value from hq_kpi_logs order by kpi_id`);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.kpi_id === m1)).toMatchObject({ period_key: periodKey("month", lagosToday()), value: 5 });
    const states = await data.kpiStates(kpis);
    const of = (id: string) => states.find((s) => s.id === id)!.actual;
    // Bo finished two tasks today in the tests above; "Nobody's" has no assignee
    expect([of(won), of(touches), of(tasks), of(nobody), of(m1), of(m2)]).toEqual([1, 1, 2, 1, 5, 2]);
    // only the sources and owners asked about are counted
    expect((await data.kpiStates(kpis.filter((x) => x.id === m2))).map((s) => s.actual)).toEqual([2]);
  });

  it("merges settings in SQL: one level deep for workday, and a cleared value goes", async () => {
    await data.patchGeneral({ monthlyGoal: 100, studioDesk: "https://example.test", workday: { start: "09:00", grace: 5 } }, ada);
    const next = await data.patchGeneral({ monthlyGoal: undefined, workday: { grace: 10 } }, ada);
    const want = { studioDesk: "https://example.test", workday: { start: "09:00", grace: 10 } };
    expect(next).toEqual(want);
    expect(await data.getGeneral()).toEqual(want);
  });

  it("stamps the relief officer's answer, and clears it with a blank one, in one update", async () => {
    const id = await leave.addLeave({ userId: bo, type: "leave", start: "2026-12-21", reliefId: ada }, bo);
    const stamps = async () => (await sql().query(`select relief_at is not null as relief, reviewed_at is not null as reviewed from hq_leave where id = $1`, [id]))[0];
    await leave.patchLeave(id, { reliefAnswer: "accepted" });
    expect(await stamps()).toEqual({ relief: true, reviewed: false });
    await leave.patchLeave(id, { reliefAnswer: "", status: "approved", reviewedBy: ada });
    expect(await stamps()).toEqual({ relief: false, reviewed: true });
    expect(await leave.getLeave(id)).toMatchObject({ reliefAnswer: "", status: "approved" });
  });

  it("puts a tactic's week on the task list once while it's open", async () => {
    const cycle = await plan.createCycle({ start: "2026-12-07", vision: "", target: 85, goals: [] }, ada);
    const tac = await plan.addTactic({ userId: ada, cycleId: cycle, goalId: null, title: "Write the newsletter", weeks: [1, 2] }, ada);
    const t = (await plan.getTacticWithStart(tac))!;
    expect(t).toMatchObject({ title: "Write the newsletter", cycleStart: "2026-12-07" });
    expect(await plan.addTacticTask(ada, t, 1, "2026-12-11")).toBe(true);
    expect(await plan.addTacticTask(ada, t, 1, "2026-12-11")).toBe(false);
    expect(await plan.addTacticTask(ada, t, 2, "2026-12-18")).toBe(true);
    const mine = (await data.listTasks({ assigneeId: ada, open: true })).filter((x) => x.tacticId === tac);
    expect(mine.map((x) => [x.tacticWeek, x.priority, x.due])).toEqual([
      [1, "high", "2026-12-11"],
      [2, "high", "2026-12-18"],
    ]);
  });

  it("clocks in once on a double tap, and only breaks while clocked in", async () => {
    const day = "2026-12-09";
    expect(await time.takeBreak(ada, day)).toBe(false);
    const [one, two] = await Promise.all([time.clockIn(ada, day), time.clockIn(ada, day)]);
    expect(one.ok && two.ok && one.day.segs[0].in === two.day.segs[0].in).toBe(true);
    expect(await time.takeBreak(ada, day)).toBe(true);
    expect(await time.takeBreak(ada, day)).toBe(false);
    const d = (await time.getDay(ada, day))!;
    expect(d.segs).toEqual([{ in: d.segs[0].in, out: expect.stringMatching(/Z$/) }]);
    expect(d.breaks).toEqual([{ start: d.segs[0].out, end: null }]);
  });

  it("writes a run's sent-mail lines in one query, in the order they went", async () => {
    const { mailLog } = await import("../mail");
    const log = mailLog();
    log.add({ kind: "hq.morning", to: "a@example.test", subject: "First", status: "sent", detail: "id-1", leadId: null });
    log.add({ kind: "hq.morning", to: "b@example.test", subject: "Second", status: "failed", detail: "x".repeat(1500), leadId: null });
    await log.flush();
    await log.flush();
    const rows = await sql().query(`select to_email, subject, status, length(detail)::int as len from vs_sent_mail order by at, id`);
    expect(rows).toEqual([
      { to_email: "a@example.test", subject: "First", status: "sent", len: 4 },
      { to_email: "b@example.test", subject: "Second", status: "failed", len: 1000 },
    ]);
  });
});
