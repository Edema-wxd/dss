import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DeskSetupNotice } from "@/components/desk/setup-notice";
import { ClientDetail } from "@/components/hq/clients";
import { PageHeader } from "@/components/hq/shell";
import { NotConfiguredError, db } from "@/lib/desk/db";
import { requireModule } from "@/lib/desk/auth";
import { canUse, isOwner, seesMoney } from "@/lib/hq/access";
import { clientNoMoney, contractNoMoney } from "@/lib/hq/money-filter";
import { type Read, combine, readAll } from "@/lib/driver";
import { tasksRead } from "@/lib/hq/data";
import { loadWork } from "@/lib/hq/load";
import { clientRead, listContracts, timeline } from "@/lib/hq/sales";
import { type LoadedBooks, clientBooksRead } from "@/lib/hq/finance";
import { finance } from "@/lib/hq/finance-model";
import { invCalc, invStatus } from "@/lib/hq/invoice-model";
import { CURRENCIES, asCur, money } from "@/lib/hq/money";

export default function ClientPage(props: PageProps<"/savvy-hq/clients/[id]">) {
  return (
    <main className="mx-auto max-w-[1280px] px-4 pt-6 pb-20 lg:px-8 lg:pt-8">
      <Suspense fallback={<p className="p-10 text-center text-slate">Loading the client…</p>}>
        <OneClient params={props.params} />
      </Suspense>
    </main>
  );
}

async function OneClient({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let props;
  try {
    const user = await requireModule("clients");
    const cid = decodeURIComponent(id);
    const canContracts = canUse(user.roles, "contracts");
    // The money panel: invoices for anyone with Invoices access; money in and out needs Finance too.
    // It reads only this client's part of the books. Everything starts at once: the client, the
    // tasks and the books in one round trip, the rest alongside.
    const ledger = canUse(user.roles, "finance");
    const booksNow: Read<LoadedBooks | null> = canUse(user.roles, "invoices") ? clientBooksRead(cid, ledger) : combine([], () => null);
    const [[client, tasks, books], w, entries, contracts] = await Promise.all([
      db().then((q) => readAll(q, [clientRead(cid), tasksRead(), booksNow])),
      loadWork(user),
      timeline("client", cid),
      canContracts ? listContracts() : [],
    ]);
    if (!client) notFound();
    const contract = contracts.filter((c) => c.clientId === client.id && c.status !== "ended").sort((a, b) => b.end.localeCompare(a.end))[0] ?? null;
    let clientMoney = null;
    if (books) {
      const f = finance(books);
      const line = f.bookedFor(f.thisMonth).find((l) => l.clientId === client.id);
      const fc = books.clients.find((x) => x.id === client.id);
      const home = asCur(client.currency);
      clientMoney = {
        ledger,
        // One set of figures per account the client has used, their own currency first.
        accounts: [home, ...CURRENCIES.filter((c) => c !== home)]
          .map((c) => ({ cur: c, ...finance(books, c).clientMoney(client.id) }))
          .filter((a) => a.cur === home || a.inAll || a.owed || a.out),
        counting: line ? (line.skip ? "Skipped this month" : `Counting ${money(line.fee, line.currency)} a month as revenue`) : fc && Number(fc.fee) > 0 ? `Not counted: ${fc.status === "onboarding" ? "not active yet" : (fc.health || "good") !== "good" ? "not On track" : "not billed monthly"}` : "",
        invoices: books.invoices
          .filter((i) => i.clientId === client.id)
          .map((i) => ({ id: i.id, no: i.no, issueDate: i.issueDate, currency: i.currency, total: invCalc(i).total, balance: invCalc(i).balance, status: invStatus(i, books.today) })),
      };
    }
    const sees = seesMoney(user.roles);
    props = {
      // the fee and contract value stay on the server for roles that don't see money
      client: sees ? client : clientNoMoney(client),
      w,
      tasks: tasks.filter((t) => t.clientId === client.id),
      timeline: entries,
      contract: sees || !contract ? contract : contractNoMoney(contract),
      money: sees,
      owner: isOwner(user.roles),
      canContracts,
      clientMoney,
    };
  } catch (e) {
    if (e instanceof NotConfiguredError) return <DeskSetupNotice />;
    throw e;
  }
  return (
    <>
      <Link href="/savvy-hq/clients" className="mb-2 inline-block text-sm font-semibold text-pink underline">
        All clients
      </Link>
      <PageHeader title={props.client.name} lead={props.client.service || "Service not set"} />
      <ClientDetail {...props} />
    </>
  );
}
