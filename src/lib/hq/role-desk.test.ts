import { describe, expect, it } from "vitest";
import { type DeskInput, roleDesk } from "./role-desk";

// Tuesday 8 December 2026. Everyone and everything here is made up.
const T = "2026-12-08";

const base = (over: Partial<DeskInput> = {}): DeskInput => ({
  today: T,
  me: 2,
  roles: ["Contributor"],
  can: { marketing: false, invoices: false },
  people: [
    { id: 1, name: "Ada Owner" },
    { id: 2, name: "Bo Staff" },
    { id: 3, name: "Cy Planner" },
  ],
  tasks: [],
  contacts: [],
  clients: [],
  posts: [],
  accountsToUpdate: 0,
  deals: [],
  talents: [],
  outToday: 0,
  contracts: [],
  payoutsDue: 0,
  money: null,
  ...over,
});

const client = (o: Partial<DeskInput["clients"][number]>): DeskInput["clients"][number] => ({
  id: "c1",
  name: "Acme Test",
  status: "active",
  health: "good",
  leadId: null,
  pointId: null,
  nextDate: "",
  nextDeliverable: "",
  onb: null,
  ...o,
});
const contact = (o: Partial<DeskInput["contacts"][number]>): DeskInput["contacts"][number] => ({
  id: "k",
  name: "Kemi Test",
  company: "",
  kind: "sales",
  stage: "new",
  ownerId: 2,
  nextDate: "",
  wonAt: "",
  ...o,
});
const nums = (s: ReturnType<typeof roleDesk>[number]) => s.nums.map((n) => n.n);

describe("Your desk on Today", () => {
  it("gives owners none (they have the Command centre) and Contributors none", () => {
    expect(roleDesk(base({ roles: ["Owner", "Sales"] }))).toEqual([]);
    expect(roleDesk(base())).toEqual([]);
  });

  it("Sales: follow-ups due first, proposals out, won this month", () => {
    const [c] = roleDesk(
      base({
        roles: ["Sales"],
        contacts: [
          contact({ id: "a", company: "Brand A", stage: "contacted", nextDate: "2026-12-07" }),
          contact({ id: "b", stage: "proposal" }),
          contact({ id: "c", stage: "won", wonAt: "2026-12-02T10:00:00Z" }),
          contact({ id: "d", stage: "proposal", ownerId: 3 }),
          contact({ id: "e", kind: "talent", stage: "talks", nextDate: "2026-12-01" }),
        ],
      }),
    );
    expect(c.role).toBe("Sales");
    expect(nums(c)).toEqual([1, 1, 1]);
    expect(c.items[0]).toMatchObject({ title: "Brand A", href: "/savvy-hq/crm" });
    expect(c.items[0].sub).toMatch(/yesterday$/);
  });

  it("Project Manager: the team's overdue tasks with who has them, and who's out", () => {
    const [c] = roleDesk(
      base({
        roles: ["Project Manager"],
        outToday: 2,
        clients: [client({})],
        tasks: [
          { id: "t1", title: "Send the deck", assigneeId: 3, due: "2026-12-04", clientId: "c1" },
          { id: "t2", title: "Book the shoot", assigneeId: 2, due: "2026-12-10", clientId: null },
        ],
      }),
    );
    expect(nums(c)).toEqual([1, 1, 2]);
    expect(c.items).toEqual([{ title: "Send the deck", sub: "Cy, 4 dec, Acme Test", href: "/savvy-hq/tasks" }]);
  });

  it("Operations: onboarding progress, sent-back ones, and contracts to decide", () => {
    const [c] = roleDesk(
      base({
        roles: ["Operations"],
        clients: [
          client({ id: "c1", onb: { status: "in_progress", steps: [{ done: true, taskId: null }, { done: false, taskId: "gone" }, { done: false, taskId: null }] } }),
          client({ id: "c2", name: "Beta Test", onb: { status: "changes", steps: [{ done: true, taskId: null }] } }),
        ],
        contracts: [{ name: "Acme Test", state: "Decide by 12 Dec" }],
      }),
    );
    expect(nums(c)).toEqual([2, 1, 1]);
    // a step whose task is finished (no longer open) counts as done
    expect(c.items.map((x) => x.sub)).toEqual(["Onboarding 2/3", "Onboarding 1/1, sent back", "Decide by 12 Dec"]);
  });

  it("Talent: deliverables due this week and deals in play, payouts only with Invoices", () => {
    const deal = { id: "d1", talentId: "t1", brand: "Brand A", stage: "negotiating", ownerId: null, nextStep: "Chase the brief", nextDate: "2026-12-09", deliverables: [{ t: "Reel", due: "2026-12-10", done: false }] };
    const desk = (invoices: boolean) => roleDesk(base({ roles: ["Talent Manager"], can: { marketing: true, invoices }, deals: [deal], talents: [{ id: "t1", name: "Tola Test" }], payoutsDue: 3 }))[0];
    expect(nums(desk(true))).toEqual([1, 1, 3]);
    expect(nums(desk(false))[2]).toBe("-");
    expect(desk(true).items.map((x) => `${x.title}: ${x.sub}`)).toEqual(["Tola Test x Brand A: Reel, thursday", "Tola Test x Brand A: Chase the brief, tomorrow"]);
  });

  it("Strategist: my clients, the ones needing attention, and what's due in 3 days", () => {
    const [c] = roleDesk(
      base({
        roles: ["Strategist"],
        clients: [
          client({ id: "c1", leadId: 2, health: "watch" }),
          client({ id: "c2", name: "Beta Test", pointId: 2, nextDate: "2026-12-10", nextDeliverable: "Monthly report" }),
          client({ id: "c3", name: "Not Mine", leadId: 3, health: "risk" }),
        ],
      }),
    );
    expect(nums(c)).toEqual([2, 1, 1]);
    expect(c.items.map((x) => x.sub)).toEqual(["Watch", "Monthly report, thursday"]);
  });

  it("Finance: only with the money worked out on the server", () => {
    expect(roleDesk(base({ roles: ["Finance"] }))).toEqual([]);
    const [c] = roleDesk(
      base({
        roles: ["Finance"],
        can: { marketing: false, invoices: true },
        money: { overdue: [{ id: "i1", title: "DSS-001, Acme Test", sub: "NGN 100 overdue since monday" }], toInvoice: [{ clientId: "c2", name: "Beta Test" }], autoLate: 0 },
      }),
    );
    expect(nums(c)).toEqual([1, 1, 0]);
    expect(c.items.map((x) => x.title)).toEqual(["DSS-001, Acme Test", "Beta Test"]);
  });

  it("an Assistant gets the content desk only with Marketing, and one card per role", () => {
    const post = { id: "p1", title: "Launch reel", platform: "instagram", date: "2026-12-05", status: "draft", ownerId: 2 };
    const without = roleDesk(base({ roles: ["Assistant (VA)"], posts: [post] }));
    expect(without.map((c) => c.role)).toEqual(["Assistant"]);
    const both = roleDesk(base({ roles: ["Assistant (VA)", "Sales"], can: { marketing: true, invoices: false }, posts: [post], accountsToUpdate: 2 }));
    expect(both.map((c) => c.role)).toEqual(["Sales", "Content", "Assistant"]);
    expect(nums(both[1])).toEqual([0, 1, 2]);
  });

  it("shows at most four items, and no long dashes", () => {
    const contacts = Array.from({ length: 9 }, (_, i) => contact({ id: `k${i}`, nextDate: "2026-12-01" }));
    const [c] = roleDesk(base({ roles: ["Sales"], contacts }));
    expect(c.nums[0].n).toBe(9);
    expect(c.items).toHaveLength(4);
    expect(JSON.stringify(c)).not.toMatch(/[–—]/);
  });
});
