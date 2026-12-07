import { PLATFORMS, POST_STATUS } from "./marketing-model";
import { HEALTH, LIVE, label, stagesFor } from "./sales-model";
import { DEAL_STAGES, type Deliverable } from "./talent-model";
import { addDays, relDay } from "./work";

// "Your desk" on Today (HQ's roleDesk): one small card for each role someone holds, with three
// numbers and the few things to act on first. Owners don't get one: they have the Command centre.
// Pure, so it can be tested; the Today page loads only what a person's roles need.

export type DeskNum = { n: number | string; label: string; hot?: boolean };
export type DeskItem = { title: string; sub: string; href: string };
export type DeskCard = { role: string; tint: "rose" | "sunset" | "lime" | "sky" | "ink" | "aqua"; nums: DeskNum[]; items: DeskItem[]; href: string; action: string };

export type DeskInput = {
  today: string;
  me: number;
  roles: readonly string[];
  /** areas they can open, for the parts of a desk that need one */
  can: { marketing: boolean; invoices: boolean };
  people: readonly { id: number; name: string }[];
  /** every open task on the team */
  tasks: readonly { id: string; title: string; assigneeId: number | null; due: string; clientId: string | null }[];
  contacts: readonly { id: string; name: string; company: string; kind: string; stage: string; ownerId: number | null; nextDate: string; wonAt: string }[];
  clients: readonly {
    id: string;
    name: string;
    status: string;
    health: string;
    leadId: number | null;
    pointId: number | null;
    nextDate: string;
    nextDeliverable: string;
    onb: { status: string; steps: { done: boolean; taskId: string | null }[] } | null;
  }[];
  posts: readonly { id: string; title: string; platform: string; date: string; status: string; ownerId: number | null }[];
  /** marketing accounts with no numbers for last month */
  accountsToUpdate: number;
  deals: readonly { id: string; talentId: string | null; brand: string; stage: string; ownerId: number | null; nextStep: string; nextDate: string; deliverables: readonly Deliverable[] }[];
  talents: readonly { id: string; name: string }[];
  /** people out today (on leave or a day off) */
  outToday: number;
  /** contracts to decide or lapsed, for those who see contracts */
  contracts: readonly { name: string; state: string }[];
  /** talent payouts not yet paid, for those with invoices access */
  payoutsDue: number;
  /** for the Finance role and anyone else with invoices access: worked out on the server */
  money: {
    overdue: readonly { id: string; title: string; sub: string }[];
    toInvoice: readonly { clientId: string; name: string }[];
    autoLate: number;
  } | null;
};

const first = (name: string) => name.split(" ")[0] || name;

export function roleDesk(d: DeskInput): DeskCard[] {
  const has = (r: string) => d.roles.includes(r);
  if (has("Owner")) return [];
  const t = d.today;
  const wk = addDays(t, 7);
  const rel = (day: string) => relDay(day, t).toLowerCase();
  const person = (id: number | null) => first(d.people.find((p) => p.id === id)?.name ?? "Unassigned");
  const client = (id: string | null) => d.clients.find((c) => c.id === id)?.name ?? "";
  const talent = (id: string | null) => d.talents.find((x) => x.id === id)?.name ?? "Talent";
  const openIds = new Set(d.tasks.map((x) => x.id));
  const cards: DeskCard[] = [];

  if (has("Sales")) {
    const mine = d.contacts.filter((c) => c.kind !== "talent" && c.ownerId === d.me);
    const due = mine.filter((c) => c.nextDate && c.nextDate <= t && !["won", "lost"].includes(c.stage)).sort((a, b) => a.nextDate.localeCompare(b.nextDate));
    cards.push({
      role: "Sales",
      tint: "rose",
      nums: [
        { n: due.length, label: "follow-ups due", hot: true },
        { n: mine.filter((c) => c.stage === "proposal").length, label: "proposals out" },
        { n: mine.filter((c) => c.stage === "won" && c.wonAt.slice(0, 7) === t.slice(0, 7)).length, label: "won this month" },
      ],
      items: due.map((c) => ({ title: c.company || c.name, sub: `${label(stagesFor("sales"), c.stage)}, ${rel(c.nextDate)}`, href: "/savvy-hq/crm" })),
      href: "/savvy-hq/crm",
      action: "Pipeline",
    });
  }

  if (has("Marketing") || (has("Assistant (VA)") && d.can.marketing)) {
    const next = d.posts.filter((p) => p.date >= t && p.date <= wk);
    const late = d.posts.filter((p) => p.date && p.date < t && p.status !== "published");
    cards.push({
      role: has("Marketing") ? "Marketing" : "Content",
      tint: "sunset",
      nums: [
        { n: next.length, label: "posts this week" },
        { n: late.length, label: "posts late", hot: true },
        { n: d.accountsToUpdate, label: "accounts to update", hot: true },
      ],
      items: [...late, ...next.filter((p) => p.ownerId === d.me && p.status !== "scheduled")].map((p) => ({
        title: p.title || "Untitled post",
        sub: `${label(PLATFORMS, p.platform)}, ${label(POST_STATUS, p.status).toLowerCase()}, ${rel(p.date)}`,
        href: "/savvy-hq/marketing/planner",
      })),
      href: "/savvy-hq/marketing",
      action: "Marketing",
    });
  }

  if (has("Finance") && d.money) {
    cards.push({
      role: "Finance",
      tint: "lime",
      nums: [
        { n: d.money.overdue.length, label: "invoices overdue", hot: true },
        { n: d.money.toInvoice.length, label: "retainers to invoice", hot: true },
        { n: d.money.autoLate, label: "auto payments late", hot: true },
      ],
      items: [
        ...d.money.overdue.map((i) => ({ title: i.title, sub: i.sub, href: "/savvy-hq/invoices" })),
        ...d.money.toInvoice.map((l) => ({ title: l.name, sub: "Retainer not invoiced yet", href: "/savvy-hq/invoices" })),
      ],
      href: "/savvy-hq/finance",
      action: "Finance",
    });
  }

  if (has("Project Manager")) {
    const od = d.tasks.filter((x) => x.due && x.due < t).sort((a, b) => a.due.localeCompare(b.due));
    cards.push({
      role: "Project Manager",
      tint: "sky",
      nums: [
        { n: od.length, label: "team tasks overdue", hot: true },
        { n: d.tasks.filter((x) => x.due && x.due >= t && x.due <= wk).length, label: "due this week" },
        { n: d.outToday, label: "people out today" },
      ],
      items: od.map((x) => ({ title: x.title, sub: [person(x.assigneeId), rel(x.due), client(x.clientId)].filter(Boolean).join(", "), href: "/savvy-hq/tasks" })),
      href: "/savvy-hq/tasks",
      action: "All tasks",
    });
  }

  if (has("Operations") || has("Operations (EA)")) {
    const onb = d.clients.filter((c) => c.onb && ["in_progress", "changes"].includes(c.onb.status));
    const doneOf = (c: (typeof onb)[number]) => c.onb!.steps.filter((s) => s.done || (s.taskId && !openIds.has(s.taskId))).length;
    cards.push({
      role: has("Operations") ? "Operations" : "Operations (EA)",
      tint: "ink",
      nums: [
        { n: onb.length, label: "onboarding" },
        { n: onb.filter((c) => c.onb!.status === "changes").length, label: "sent back", hot: true },
        { n: d.contracts.length, label: "contracts to decide", hot: true },
      ],
      items: [
        ...onb.map((c) => ({ title: c.name, sub: `Onboarding ${doneOf(c)}/${c.onb!.steps.length}${c.onb!.status === "changes" ? ", sent back" : ""}`, href: `/savvy-hq/clients/${c.id}` })),
        ...d.contracts.map((c) => ({ title: c.name, sub: c.state, href: "/savvy-hq/contracts" })),
      ],
      href: "/savvy-hq/clients",
      action: "Clients",
    });
  }

  if (has("Talent Manager")) {
    const neg = d.deals
      .filter((x) => ["prospect", "pitching", "negotiating"].includes(x.stage || "prospect") && (x.ownerId === null || x.ownerId === d.me))
      .sort((a, b) => (a.nextDate || "9999").localeCompare(b.nextDate || "9999"));
    const dl = d.deals.flatMap((x) => x.deliverables.filter((y) => !y.done && y.due && y.due <= wk).map((y) => ({ x, y })));
    cards.push({
      role: "Talent",
      tint: "sunset",
      nums: [
        { n: neg.length, label: "deals in play" },
        { n: dl.length, label: "deliverables due", hot: true },
        { n: d.can.invoices ? d.payoutsDue : "-", label: "payouts due", hot: true },
      ],
      items: [
        ...dl.map(({ x, y }) => ({ title: `${talent(x.talentId)} x ${x.brand}`, sub: `${y.t}, ${rel(y.due!)}`, href: x.talentId ? `/savvy-hq/talent/${x.talentId}` : "/savvy-hq/talent" })),
        ...neg.map((x) => ({
          title: `${talent(x.talentId)} x ${x.brand}`,
          sub: x.nextStep ? `${x.nextStep}${x.nextDate ? `, ${rel(x.nextDate)}` : ""}` : label(DEAL_STAGES, x.stage || "prospect"),
          href: x.talentId ? `/savvy-hq/talent/${x.talentId}` : "/savvy-hq/talent",
        })),
      ],
      href: "/savvy-hq/talent",
      action: "Talent",
    });
  }

  if (has("Strategist")) {
    const mine = d.clients.filter((c) => LIVE.includes(c.status) && (c.leadId === d.me || c.pointId === d.me));
    const risk = mine.filter((c) => c.health && c.health !== "good");
    const due = mine.filter((c) => c.nextDate && c.nextDate <= addDays(t, 3));
    cards.push({
      role: "Strategist",
      tint: "aqua",
      nums: [
        { n: mine.length, label: "my clients" },
        { n: risk.length, label: "need attention", hot: true },
        { n: due.length, label: "deliverables in 3 days" },
      ],
      items: [...new Set([...risk, ...due])].map((c) => ({
        title: c.name,
        sub: c.nextDeliverable && c.nextDate ? `${c.nextDeliverable}, ${rel(c.nextDate)}` : label(HEALTH, c.health),
        href: `/savvy-hq/clients/${c.id}`,
      })),
      href: "/savvy-hq/clients",
      action: "Clients",
    });
  }

  if (has("Admin")) {
    const od = d.tasks.filter((x) => x.due && x.due < t).sort((a, b) => a.due.localeCompare(b.due));
    const risk = d.clients.filter((c) => LIVE.includes(c.status) && c.health === "risk");
    cards.push({
      role: "Admin",
      tint: "rose",
      nums: [
        { n: od.length, label: "tasks overdue", hot: true },
        { n: risk.length, label: "clients at risk", hot: true },
        { n: d.money ? d.money.overdue.length : "-", label: "invoices overdue", hot: true },
      ],
      items: [
        ...risk.map((c) => ({ title: c.name, sub: "At risk", href: `/savvy-hq/clients/${c.id}` })),
        ...od.map((x) => ({ title: x.title, sub: `${person(x.assigneeId)}, ${rel(x.due)}`, href: "/savvy-hq/tasks" })),
      ],
      href: "/savvy-hq/overview",
      action: "Command centre",
    });
  }

  if (has("Assistant (VA)")) {
    const mineOpen = d.tasks.filter((x) => x.assigneeId === d.me);
    const fu = d.contacts.filter((c) => c.ownerId === d.me && c.nextDate && c.nextDate <= t && !["won", "lost", "nofit"].includes(c.stage));
    cards.push({
      role: "Assistant",
      tint: "sky",
      nums: [
        { n: mineOpen.filter((x) => x.due && x.due <= t).length, label: "tasks due", hot: true },
        { n: fu.length, label: "follow-ups due", hot: true },
        { n: mineOpen.length, label: "open tasks" },
      ],
      items: fu.map((c) => ({ title: c.company || c.name, sub: `${c.kind === "talent" ? "Talent relationship" : "Sales"}, ${rel(c.nextDate)}`, href: "/savvy-hq/crm" })),
      href: "/savvy-hq/crm",
      action: "CRM",
    });
  }

  // four items each is plenty for a glance; the button opens the rest
  return cards.map((c) => ({ ...c, items: c.items.slice(0, 4) }));
}
