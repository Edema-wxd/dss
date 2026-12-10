import { Suspense } from "react";
import { connection } from "next/server";
import { DeskSetupNotice } from "@/components/desk/setup-notice";
import { InvoicesView } from "@/components/hq/invoices";
import { PageHeader } from "@/components/hq/shell";
import { NotConfiguredError, db } from "@/lib/desk/db";
import { requireModule } from "@/lib/desk/auth";
import { canUse } from "@/lib/hq/access";
import { read, readAll } from "@/lib/driver";
import { booksRead, payoutsRead, talentBanksRead } from "@/lib/hq/finance";
import { finance } from "@/lib/hq/finance-model";
import { CURRENCIES, type CurTotals } from "@/lib/hq/money";

export default function InvoicesPage(props: PageProps<"/savvy-hq/invoices">) {
  return (
    <main className="mx-auto max-w-[1400px] px-4 pt-6 pb-20 lg:px-8 lg:pt-8">
      <PageHeader title="Invoices" lead="Client invoices, talent deals and commission. Paid by bank transfer or Paystack." />
      <Suspense fallback={<p className="p-10 text-center text-slate">Loading invoices…</p>}>
        <Invoices searchParams={props.searchParams} />
      </Suspense>
    </main>
  );
}

// The pickers' sources: only the fields the editor uses, mapped as listClientsFull,
// listContactsFull("talent") and listTalents map them, so they can share the round trip.
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const clientsRead = read(`select id, name, contact_name as "contactName", email, phone, currency, fee, service, billing from hq_clients order by name`, [], (rows) =>
  rows.map((c) => ({
    id: c.id as string,
    name: c.name as string,
    contactName: c.contactName as string,
    email: c.email as string,
    phone: c.phone as string,
    currency: c.currency as string,
    fee: num(c.fee),
    service: c.service as string,
    billing: (c.billing || "monthly") as string,
  })),
);
const brandsRead = read(`select id, name, company, email, phone from hq_contacts where kind = 'talent' order by next_date nulls last, name`, [], (rows) =>
  rows.map((c) => ({ id: c.id as string, name: c.name as string, company: c.company as string, email: c.email as string, phone: c.phone as string })),
);
const talentsRead = read(`select id, name, email, phone from hq_talents order by name`, [], (rows) =>
  rows.map((t) => ({ id: t.id as string, name: t.name as string, email: t.email as string, phone: t.phone as string })),
);

async function Invoices({ searchParams }: { searchParams: PageProps<"/savvy-hq/invoices">["searchParams"] }) {
  let props;
  try {
    const user = await requireModule("invoices");
    await connection();
    const open = (await searchParams).open;
    // Someone with invoices but not Finance (an Admin) sees invoice money only, as in HQ.
    // Everything in one round trip; the invoice settings come with the books.
    const [books, payouts, banks, clients, brands, talents] = await readAll(await db(), [
      booksRead(canUse(user.roles, "finance")),
      payoutsRead,
      talentBanksRead,
      clientsRead,
      brandsRead,
      talentsRead,
    ]);
    const settings = books.settings;
    // each account on its own: one figure per currency, nothing converted
    const per = CURRENCIES.map((c) => finance(books, c).finStats());
    const each = (k: "cash" | "out"): CurTotals => per.filter((s) => s[k]).map((s) => [s.cur, s[k]]);
    props = {
      invoices: books.invoices,
      payouts,
      settings,
      banks,
      today: books.today,
      openId: typeof open === "string" ? open : undefined,
      stats: {
        collected: each("cash"),
        outstanding: each("out"),
        open: per.reduce((t, s) => t + s.open, 0),
        overdue: per.reduce((t, s) => t + s.overdue, 0),
        payoutsDue: payouts.filter((p) => p.status !== "paid").length,
      },
      sources: {
        clients,
        brands,
        talents,
      },
    };
  } catch (e) {
    if (e instanceof NotConfiguredError) return <DeskSetupNotice />;
    throw e;
  }
  return <InvoicesView {...props} />;
}
