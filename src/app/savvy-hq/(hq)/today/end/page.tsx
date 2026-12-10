import { Suspense } from "react";
import { DeskSetupNotice } from "@/components/desk/setup-notice";
import { EndOfDay } from "@/components/hq/end-of-day";
import { PageHeader } from "@/components/hq/shell";
import { connection } from "next/server";
import { NotConfiguredError, db } from "@/lib/desk/db";
import { requireModule } from "@/lib/desk/auth";
import { readAll } from "@/lib/driver";
import { standupRead, tasksRead } from "@/lib/hq/data";
import { loadWork } from "@/lib/hq/load";
import { addDays, lagosToday, nextWorkingDay } from "@/lib/hq/work";

export default function EndOfDayPage() {
  return (
    <main className="mx-auto max-w-[900px] px-4 pt-6 pb-20 lg:px-8 lg:pt-8">
      <PageHeader title="End of day" lead="What you finished, what moves to tomorrow, and anything blocking you." />
      <Suspense fallback={<p className="p-10 text-center text-slate">Loading your day…</p>}>
        <End />
      </Suspense>
    </main>
  );
}

async function End() {
  let props;
  try {
    const user = await requireModule("today");
    await connection();
    const today = lagosToday();
    // my tasks and check-in in one round trip, alongside the team and client lists
    const [w, [tasks, sd]] = await Promise.all([loadWork(user, today), readAll(await db(), [tasksRead({ assigneeId: user.id, doneSince: today }), standupRead(user.id, today)])]);
    const week = addDays(w.today, 7);
    props = {
      w,
      standup: sd,
      next: nextWorkingDay(w.today),
      done: tasks.filter((t) => t.status === "done" && t.doneDay === w.today),
      // overdue and due today first, then anything picked as the three, then the rest of this week
      open: tasks.filter((t) => t.status !== "done" && ((t.due && t.due <= week) || sd?.top?.includes(t.id))),
    };
  } catch (e) {
    if (e instanceof NotConfiguredError) return <DeskSetupNotice />;
    throw e;
  }
  return <EndOfDay {...props} />;
}
