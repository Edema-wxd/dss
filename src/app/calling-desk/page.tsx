import { Suspense } from "react";
import { connection } from "next/server";
import { CallingDesk } from "@/components/calling/desk";
import { DeskBar } from "@/components/desk/desk-bar";
import { DeskSetupNotice } from "@/components/desk/setup-notice";
import { requireModule, usersRead } from "@/lib/desk/auth";
import { NotConfiguredError, db } from "@/lib/desk/db";
import { readAll } from "@/lib/driver";
import { canUse, leadsCalling } from "@/lib/hq/access";
import { callerWeekRead, listsRead, prospectsRead } from "@/lib/hq/calling";
import { lagosToday, weekStart } from "@/lib/hq/work";

export default function CallingDeskPage({ searchParams }: PageProps<"/calling-desk">) {
  return (
    <Suspense fallback={<p className="p-10 text-center text-slate">Opening the Calling Desk…</p>}>
      <Loader tab={searchParams.then((q) => String(q.tab ?? ""))} />
    </Suspense>
  );
}

async function Loader({ tab }: { tab: Promise<string> }) {
  let loaded;
  try {
    const user = await requireModule("calling");
    await connection();
    const today = lagosToday();
    const viewer = { id: user.id, lead: leadsCalling(user.roles) };
    // prospects, lists, this week's work and the team, in one round trip
    const [rows, lists, week, users] = await readAll(await db(), [prospectsRead(viewer), listsRead, callerWeekRead(weekStart(today), viewer), usersRead]);
    loaded = {
      user,
      tab: await tab,
      data: {
        rows,
        lists,
        week,
        today,
        // eslint-disable-next-line react-hooks/purity -- a server render reads the clock once, on purpose
        now: Date.now(),
        me: { id: user.id, name: user.name, lead: viewer.lead, crm: canUse(user.roles, "crm") },
        // who a prospect can be given to; callers only need names for what they can see, which is their own
        people: viewer.lead ? users.filter((u) => u.active && canUse(u.roles, "calling")).map((u) => ({ id: u.id, name: u.name })) : [{ id: user.id, name: user.name }],
      },
    };
  } catch (e) {
    if (e instanceof NotConfiguredError) return <DeskSetupNotice />;
    throw e;
  }
  const { user, data, tab: first } = loaded;
  return (
    <>
      <DeskBar app="calling" name={user.name} roles={(user.ownRoles ?? user.roles).join(", ")} />
      <CallingDesk {...data} tab={first} />
    </>
  );
}
