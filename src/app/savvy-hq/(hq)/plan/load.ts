import "server-only";
import type { DeskUser } from "@/lib/desk/auth";
import { db } from "@/lib/desk/db";
import { read, readAll } from "@/lib/driver";
import { canUse, isOwner } from "@/lib/hq/access";
import { listPeople } from "@/lib/hq/data";
import { loadBooks } from "@/lib/hq/finance";
import { finance } from "@/lib/hq/finance-model";
import * as plan from "@/lib/hq/plan";
import { type Cycle, currentCycle, leadsPlan, weekNo } from "@/lib/hq/plan-model";
import { lagosToday } from "@/lib/hq/work";

const contractorOnly = (roles: readonly string[]) => roles.length > 0 && roles.every((r) => r === "Contractor" || r === "Cold Caller");

/**
 * Where each goal is now. Goals that track HQ numbers count them since the cycle began; revenue
 * comes from Finance only for people who can see Finance, otherwise the last number typed in.
 */
export async function goalsNow(c: Cycle, seesFinance: boolean) {
  const out: Record<string, number> = {};
  if (!c.goals.length) return out;
  // Revenue goals are in naira, so they follow the naira account. The books are read alongside the counts.
  const [counts, revenue] = await Promise.all([
    plan.sinceCounts(c.start),
    seesFinance && c.goals.some((g) => g.source === "revenue") ? loadBooks({ ledger: true }).then((b) => Math.round(finance(b, "NGN").finStats().rev)) : null,
  ]);
  for (const g of c.goals)
    out[g.id] =
      g.source === "newclients"
        ? counts.newclients
        : g.source === "leads"
          ? counts.leads
          : g.source === "tasks"
            ? counts.tasks
            : g.source === "revenue" && revenue !== null
              ? revenue
              : g.current;
  return out;
}

/**
 * The plan page. Everyone sees the goals and the team's tactics and scores, as in HQ, except
 * Contractors, who see only their own. Weekly reviews are private to their writer and the owner.
 */
/** "tactic:week" for each tactic week already on someone's task list and not finished. */
const taskedRead = (userId: number) =>
  read(
    `select tactic_id || ':' || tactic_week as k from hq_tasks
     where assignee_id = $1 and tactic_id is not null and tactic_week is not null and tactic_week <> 0 and tactic_id <> '' and status <> 'done' order by due nulls last, title`,
    [userId],
    (rows) => rows.map((r) => String(r.k)),
  );

export async function loadPlan(user: DeskUser) {
  const today = lagosToday();
  const [cycles, team] = await Promise.all([plan.listCycles(), listPeople()]);
  const cycle = currentCycle(cycles);
  const lead = leadsPlan(user.roles);
  const owner = isOwner(user.roles);
  const solo = contractorOnly(user.roles);
  const everyone = team.filter((p) => p.active && !contractorOnly(p.roles));
  const people = (solo ? [] : everyone).map((p) => ({
    id: p.id,
    name: p.name,
  }));
  if (!people.some((p) => p.id === user.id)) people.push({ id: user.id, name: user.name });
  const base = {
    today,
    lead,
    owner,
    solo,
    me: user.id,
    people,
    // Contractors don't get the team list: only the names of the goals' owners
    everyone: everyone.filter((p) => !solo || cycle?.goals.some((g) => g.owner === p.id)).map((p) => ({ id: p.id, name: p.name })),
    closed: cycles.filter((c) => c.status === "closed").length,
  };
  if (!cycle)
    return {
      ...base,
      cycle: null,
      week: 0,
      tactics: [],
      reviews: [],
      now: {} as Record<string, number>,
      tasked: [] as string[],
    };
  const ids = new Set(people.map((p) => p.id));
  // tactics, reviews and my tactic tasks in one round trip, beside the goal counts
  const [[tactics, reviews, tasked], now] = await Promise.all([
    readAll(await db(), [plan.tacticsRead(cycle.id), plan.reviewsRead(cycle.id, owner ? undefined : user.id), taskedRead(user.id)]),
    goalsNow(cycle, canUse(user.roles, "finance")),
  ]);
  return {
    ...base,
    cycle,
    week: weekNo(cycle.start, today),
    tactics: tactics.filter((t) => ids.has(t.userId)),
    reviews,
    now,
    // tactic weeks already on my task list and not finished
    tasked,
  };
}

export type PlanData = Awaited<ReturnType<typeof loadPlan>>;
