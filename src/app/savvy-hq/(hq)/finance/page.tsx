import { Suspense } from "react";
import { connection } from "next/server";
import { DeskSetupNotice } from "@/components/desk/setup-notice";
import { FinanceView } from "@/components/hq/finance";
import { ReportSlot } from "@/components/hq/report-slot";
import { PageHeader } from "@/components/hq/shell";
import { NotConfiguredError, db } from "@/lib/desk/db";
import { requireModule } from "@/lib/desk/auth";
import { canUse } from "@/lib/hq/access";
import { readAll } from "@/lib/driver";
import { generalRead } from "@/lib/hq/data";
import { booksRead, syncBooked } from "@/lib/hq/finance";
import { asCur } from "@/lib/hq/money";

export default function FinancePage({ searchParams }: PageProps<"/savvy-hq/finance">) {
  return (
    <main className="mx-auto max-w-[1400px] px-4 pt-6 pb-20 lg:px-8 lg:pt-8">
      <PageHeader title="Money, clearly." lead="Budget, spend, profit, projections and tax for Digital Savvy Studios.">
        <ReportSlot type="finance" />
      </PageHeader>
      <Suspense fallback={<p className="p-10 text-center text-slate">Loading Finance…</p>}>
        <Finance searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Finance({ searchParams }: Pick<PageProps<"/savvy-hq/finance">, "searchParams">) {
  let props;
  try {
    const user = await requireModule("finance");
    await connection();
    const [books, general] = await readAll(await db(), [booksRead(true), generalRead]);
    // Keep this month's retainers on file (and earlier months for new clients), as HQ did on load.
    await syncBooked(books.today, books);
    const clients = books.clients.map((c) => ({ id: c.id, name: c.name }));
    // Opens on the naira account unless the address asks for another (?cur=USD).
    const cur = asCur((await searchParams).cur);
    props = { books, cur, clients, goal: Number(general.monthlyGoal) || 20000000, canInvoices: canUse(user.roles, "invoices") };
  } catch (e) {
    if (e instanceof NotConfiguredError) return <DeskSetupNotice />;
    throw e;
  }
  return <FinanceView {...props} />;
}
