import "server-only";
import type { DeskUser } from "../desk/auth";
import { canUse } from "./access";
import * as data from "./data";
import { listPayouts, loadBooks } from "./finance";
import { finance, monthKey, retainerRows } from "./finance-model";
import { invCalc, invStatus } from "./invoice-model";
import type { TeamPerson } from "./leave";
import { type LeaveItem, dayMode } from "./leave-model";
import { listAccounts, listMonthStats, listPosts } from "./marketing";
import { shiftMonth } from "./marketing-model";
import { type DeskCard, type DeskInput, roleDesk } from "./role-desk";
import { listClientsFull, listContactsFull, listContracts } from "./sales";
import { contractState } from "./sales-model";
import { listDeals, listTalents } from "./talent";
import { relDay } from "./work";
import { CURRENCIES } from "./money";

// Loads only what a person's role desks need, then builds them (role-desk.ts). Money (overdue
// invoices, retainers to invoice) is loaded only for people with Invoices access.

const none = <T,>(): Promise<T[]> => Promise.resolve([]);

export async function loadRoleDesk(user: DeskUser, today: string, leave: readonly LeaveItem[], team: readonly TeamPerson[]): Promise<DeskCard[]> {
  const has = (r: string) => (user.roles as readonly string[]).includes(r);
  if (has("Owner")) return [];
  const can = { marketing: canUse(user.roles, "marketing"), invoices: canUse(user.roles, "invoices") };
  const content = has("Marketing") || (has("Assistant (VA)") && can.marketing);
  const needContacts = has("Sales") || has("Assistant (VA)");
  const needClients = has("Operations") || has("Operations (EA)") || has("Strategist") || has("Admin") || has("Project Manager");
  const needTasks = has("Project Manager") || has("Admin") || has("Assistant (VA)") || has("Operations") || has("Operations (EA)");
  const talentDesk = has("Talent Manager");
  const ops = (has("Operations") || has("Operations (EA)")) && canUse(user.roles, "contracts");
  const moneyDesk = can.invoices && (has("Finance") || has("Admin"));
  if (!needContacts && !needClients && !needTasks && !talentDesk && !content && !has("Finance")) return [];

  const [people, tasks, contacts, clients, posts, accounts, stats, deals, talents, contracts, payouts] = await Promise.all([
    data.listPeople(),
    // open tasks only: the desks never show finished ones
    needTasks ? data.listTasks({ open: true }) : none<data.Task>(),
    needContacts ? listContactsFull() : none<Awaited<ReturnType<typeof listContactsFull>>[number]>(),
    needClients || ops ? listClientsFull() : none<Awaited<ReturnType<typeof listClientsFull>>[number]>(),
    content ? listPosts() : none<Awaited<ReturnType<typeof listPosts>>[number]>(),
    content ? listAccounts() : none<Awaited<ReturnType<typeof listAccounts>>[number]>(),
    content ? listMonthStats() : none<Awaited<ReturnType<typeof listMonthStats>>[number]>(),
    talentDesk ? listDeals() : none<Awaited<ReturnType<typeof listDeals>>[number]>(),
    talentDesk ? listTalents() : none<Awaited<ReturnType<typeof listTalents>>[number]>(),
    ops ? listContracts() : none<Awaited<ReturnType<typeof listContracts>>[number]>(),
    talentDesk && can.invoices ? listPayouts() : none<Awaited<ReturnType<typeof listPayouts>>[number]>(),
  ]);

  let money: DeskInput["money"] = null;
  if (moneyDesk) {
    const books = await loadBooks({ ledger: canUse(user.roles, "finance") }, today);
    // Retainers from every account; each line keeps its own currency.
    const rows = CURRENCIES.flatMap((c) => retainerRows(finance(books, c), monthKey(today)));
    money = {
      overdue: books.invoices
        .filter((i) => invStatus(i, today) === "overdue")
        .map((i) => ({
          id: i.id,
          title: `${i.no}, ${i.billTo?.name || "no name"}`,
          sub: `${i.currency} ${Math.round(invCalc(i).balance).toLocaleString("en-GB")} overdue since ${relDay(i.dueDate, today).toLowerCase()}`,
        })),
      toInvoice: rows.filter((r) => r.status === "Not invoiced yet").map((r) => ({ clientId: r.clientId, name: r.name })),
      autoLate: rows.filter((r) => r.late).length,
    };
  }

  const lastMonth = shiftMonth(monthKey(today), -1);
  return roleDesk({
    today,
    me: user.id,
    roles: user.roles,
    can,
    people: people.map((p) => ({ id: p.id, name: p.name })),
    tasks: tasks.filter((x) => x.status !== "done").map((x) => ({ id: x.id, title: x.title, assigneeId: x.assigneeId, due: x.due, clientId: x.clientId })),
    contacts: contacts.map((c) => ({ id: c.id, name: c.name, company: c.company, kind: c.kind, stage: c.stage, ownerId: c.ownerId, nextDate: c.nextDate, wonAt: c.wonAt ?? "" })),
    clients: clients.map((c) => ({
      id: c.id,
      name: c.name,
      status: c.status,
      health: c.health,
      leadId: c.leadId,
      pointId: c.pointId,
      nextDate: c.nextDate,
      nextDeliverable: c.nextDeliverable,
      onb: c.onb ? { status: c.onb.status, steps: c.onb.steps.map((s) => ({ done: Boolean(s.done), taskId: s.taskId ?? null })) } : null,
    })),
    posts: posts.map((p) => ({ id: p.id, title: p.title, platform: p.platform, date: p.date, status: p.status, ownerId: p.ownerId })),
    accountsToUpdate: accounts.filter((a) => !stats.some((s) => s.accountId === a.id && s.month === lastMonth)).length,
    deals: deals.map((x) => ({ id: x.id, talentId: x.talentId, brand: x.brand, stage: x.stage, ownerId: x.ownerId, nextStep: x.nextStep, nextDate: x.nextDate, deliverables: x.deliverables })),
    talents: talents.map((t) => ({ id: t.id, name: t.name })),
    outToday: team.filter((p) => ["leave", "off"].includes(dayMode(leave, p.id, p.pattern, today))).length,
    contracts: contracts
      .map((c) => ({ c, s: contractState(c, today) }))
      .filter(({ s }) => s.k === "decide" || s.k === "lapsed")
      .map(({ c, s }) => ({ name: c.party || clients.find((x) => x.id === c.clientId)?.name || "Unnamed", state: s.l })),
    payoutsDue: payouts.filter((p) => p.status !== "paid").length,
    money,
  });
}
