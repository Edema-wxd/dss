import { Suspense } from "react";
import { connection } from "next/server";
import { DeskSetupNotice } from "@/components/desk/setup-notice";
import { LeaveView } from "@/components/hq/leave";
import { PageHeader } from "@/components/hq/shell";
import { SubTabs, TEAM_TABS } from "@/components/hq/subtabs";
import { NotConfiguredError, db } from "@/lib/desk/db";
import { requireModule } from "@/lib/desk/auth";
import { isOwner } from "@/lib/hq/access";
import { listLeave, listTeamPatterns } from "@/lib/hq/leave";
import { leaveFor } from "@/lib/hq/leave-model";
import { lagosToday } from "@/lib/hq/work";

export default function LeavePage() {
  return (
    <main className="mx-auto max-w-[1280px] px-4 pt-6 pb-20 lg:px-8 lg:pt-8">
      <PageHeader title="Team" lead="Who's in, who's out, and time off waiting for approval." />
      <SubTabs label="Team" tabs={TEAM_TABS} current="leave" />
      <Suspense fallback={<p className="p-10 text-center text-slate">Loading the calendar…</p>}>
        <Leave />
      </Suspense>
    </main>
  );
}

/**
 * Open tasks that are mine or named in a handover (not every task ever): the request form lists
 * mine, and the calendar shows the titles of tasks being handed over.
 */
async function openTasksFor(userId: number) {
  return (await (await db()).query(
    `select id, title, assignee_id::int as "assigneeId", coalesce(to_char(due, 'YYYY-MM-DD'), '') as due from hq_tasks
     where status <> 'done' and (assignee_id = $1 or id in (select unnest(handover) from hq_leave where coalesce(end_date, start_date) >= date_trunc('year', now()) - interval '1 year'))
     order by due nulls last, title`,
    [userId],
  )) as { id: string; title: string; assigneeId: number | null; due: string }[];
}

async function Leave() {
  let props;
  try {
    await connection();
    const user = await requireModule("team");
    const [people, all, tasks] = await Promise.all([listTeamPatterns(), listLeave(), openTasksFor(user.id)]);
    const me = { id: user.id, name: user.name, owner: isOwner(user.roles) };
    // full detail only on leave you're part of (yours, yours to cover, or all of it for owners); the rest is who's off and when
    const items = all.map((l) => leaveFor(l, me));
    const open = tasks;
    const wanted = new Set(items.flatMap((l) => l.handover));
    props = {
      me,
      today: lagosToday(),
      people: people.filter((p) => !p.roles.includes("Contractor") || p.id === user.id),
      items,
      myTasks: open
        .filter((t) => t.assigneeId === user.id)
        .slice(0, 15)
        .map((t) => ({ id: t.id, title: t.title, due: t.due })),
      taskTitles: Object.fromEntries(open.filter((t) => wanted.has(t.id)).map((t) => [t.id, t.title])),
    };
  } catch (e) {
    if (e instanceof NotConfiguredError) return <DeskSetupNotice />;
    throw e;
  }
  return <LeaveView {...props} />;
}
