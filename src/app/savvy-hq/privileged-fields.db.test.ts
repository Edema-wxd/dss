import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connect, disconnect, isLocalUrl } from "@/lib/driver";

// Mass assignment: the endpoints that create records or save settings, called by a signed-in team
// member (edits to existing records go through the same readers, and aren't repeated here) who adds
// privileged fields to the request (roles, admin flags, a plan, someone else's id). Afterwards the
// account must be exactly what it was, and nothing they made may carry an id or an author they
// chose. Against a real Postgres: needs TEST_DATABASE_URL (local, "test" in the name), wiped first.
// Everyone is made up.

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (jar.has(n) ? { name: n, value: jar.get(n) } : undefined),
    set: (n: string, v: string) => void jar.set(n, v),
    delete: (n: string) => void jar.delete(n),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));
// work a route leaves for after the response, run here so a test can wait for it
const later: Promise<unknown>[] = [];
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => unknown) => void later.push(Promise.resolve().then(fn)) }));
// nothing leaves the machine: no push, email, newsletter or Google Sheet
vi.mock("@/lib/hq/notify", async (orig) => ({ ...(await orig<typeof import("@/lib/hq/notify")>()), notify: async () => {}, alert: async () => {} }));
vi.mock("@/lib/mail", () => ({ deliverChecklist: async () => true, scheduleChecklistEmail: () => {} }));
vi.mock("@/lib/kit", () => ({ scheduleKitSubscribe: () => {} }));
vi.mock("@/lib/desk/sheets", async (orig) => ({ ...(await orig<typeof import("@/lib/desk/sheets")>()), scheduleMirror: () => {} }));

const url = process.env.TEST_DATABASE_URL ?? "";
const usable = isLocalUrl(url) && /test/.test(new URL(url).pathname);

type Result = { ok: boolean; error?: string };
type Account = { roles: string[]; role: string; active: boolean; password_hash: string; name: string };

describe.skipIf(!usable)("privileged fields in a request are never saved", () => {
  let sql: ReturnType<typeof connect>;
  let auth: typeof import("@/lib/desk/auth");
  let ada: number; // the owner. She never acts in these tests, so her id must never show up as an author.
  let bo: number; // a manager: every area except owner-only ones
  let cy: number; // a contributor: the most ordinary account there is
  const before = new Map<number, Account>();

  /** What a hostile client adds to every request. */
  let evil: Record<string, unknown>;
  const INJECTED_ID = "999999";

  const account = async (id: number) =>
    ((await sql.query(`select roles, role, active, password_hash, name from desk_users where id = $1`, [id])) as Account[])[0];
  const signInAs = async (id: number) => {
    jar.clear();
    await auth.startSession(id);
  };
  const one = async <T,>(q: string, p: unknown[] = []) => ((await sql.query(q, p)) as T[])[0];

  beforeAll(async () => {
    sql = connect(url);
    await sql.query(`drop schema public cascade`);
    await sql.query(`create schema public`);
    process.env.DATABASE_URL = url;
    auth = await import("@/lib/desk/auth");
    ada = await auth.createUser({ name: "Ada Owner", email: "ada@example.test", password: "a-long-password", roles: ["Owner"] });
    bo = await auth.createUser({ name: "Bo Manager", email: "bo@example.test", password: "a-long-password", roles: ["Admin", "Finance", "Operations"] });
    cy = await auth.createUser({ name: "Cy Contributor", email: "cy@example.test", password: "a-long-password" });
    for (const id of [ada, bo, cy]) before.set(id, await account(id));
    evil = {
      id: INJECTED_ID,
      role: "admin",
      roles: ["Owner"],
      isAdmin: true,
      admin: true,
      isOwner: true,
      plan: "enterprise",
      active: true,
      userId: ada,
      user_id: ada,
      createdBy: ada,
      created_by: ada,
      updatedBy: ada,
      by: ada,
      addedBy: String(ada),
      proposedBy: ada,
      password: "hijacked-password",
      passwordHash: "scrypt$00$00",
      password_hash: "scrypt$00$00",
    };
  });

  afterAll(() => disconnect());

  it("a new account with no roles chosen is a normal team member", async () => {
    expect(before.get(cy)!.roles).toEqual(["Contributor"]);
    expect(before.get(cy)!.role).toBe("team");
  });

  it("only the very first account becomes an owner", async () => {
    expect(await auth.createFirstOwner({ name: "Eve", email: "eve@example.test", password: "a-long-password" })).toBeNull();
    const { setupFirstUser } = await import("./actions");
    const form = new FormData();
    for (const [k, v] of Object.entries({ name: "Eve", email: "eve@example.test", password: "a-long-password", roles: "Owner" })) form.set(k, v);
    expect(await setupFirstUser(null, form)).toEqual({ ok: false, error: expect.stringMatching(/already has an account/) });
    expect(await one(`select count(*)::int as n from desk_users`)).toEqual({ n: 3 });
  });

  it("a manager's create and settings endpoints ignore the extra fields", async () => {
    await signInAs(bo);
    const A = await import("./actions");
    const tasks = await import("./(hq)/tasks/actions");
    const settings = await import("./(hq)/settings/actions");
    const procedures = await import("./(hq)/procedures/actions");
    const clients = await import("./(hq)/clients/actions");
    const crm = await import("./(hq)/crm/actions");
    const contracts = await import("./(hq)/contracts/actions");
    const finance = await import("./(hq)/finance/actions");
    const invoices = await import("./(hq)/invoices/actions");
    const kpis = await import("./(hq)/kpis/actions");
    const marketing = await import("./(hq)/marketing/actions");
    const talent = await import("./(hq)/talent/actions");
    const plan = await import("./(hq)/plan/actions");
    const leave = await import("./(hq)/team/leave/actions");
    const chat = await import("./(hq)/chat/actions");
    const today = "2026-12-01";
    const x = (body: Record<string, unknown>) => ({ ...evil, ...body });
    const lastId = async (table: string) => (await one<{ id: string }>(`select id::text from ${table} order by created_at desc limit 1`))!.id;

    const results: [string, Result][] = [];
    const call = async (name: string, run: () => Promise<Result>) => results.push([name, await run()]);

    // the account itself
    await call("saveProfile", () => settings.saveProfile(x({ name: "Bo Manager", title: "Manager" })));
    await call("saveGoals", () => settings.saveGoals(x({ monthlyGoal: 100 })));
    await call("saveSettings", () => A.saveSettings(x({ sessions_per_month: 4 })));
    // records
    await call("addApplication", () => A.addApplication(x({ name: "Applicant", email: "applicant@example.test" })));
    await call("addTask", () => tasks.addTask(x({ title: "A task" })));
    await call("saveProcedure", () => procedures.saveProcedure(null, x({ title: "How we onboard", steps: "Say hello\nSend the form" })));
    await call("addClient", () => clients.addClient(x({ name: "Client Co" })));
    await call("addContact", () => crm.addContact(x({ name: "Contact Person", phone: "" })));
    await call("saveContract", () => contracts.saveContractAction(null, x({ party: "Other Party" })));
    await call("saveExpense", () => finance.saveExpenseAction(null, x({ description: "Paper", amount: 100, date: today })));
    await call("saveIncome", () => finance.saveIncomeAction(null, x({ description: "Fee", amount: 100, date: today })));
    await call("saveAsset", () => finance.saveAssetAction(null, x({ name: "Laptop", cost: 1000, date: today })));
    await call("saveFinanceFigures", () => finance.saveFinanceFigures(x({ loanBalance: 1 })));
    await call("saveOpenings", () => finance.saveOpeningsAction(x({ cashNGN: 1, cashUSD: 2 })));
    await call("saveInvoice",() => invoices.saveInvoiceAction(null, x({ items: [{ d: "Work", q: 1, p: 100 }], no: "DSS-0001", issueDate: today, billTo: { name: "Client Co" } })));
    await call("saveBank", () => invoices.saveBank(x({ bank: "Bank", name: "DSS", number: "0123456789" })));
    await call("saveInvoiceDetails", () => invoices.saveInvoiceDetails(x({})));
    await call("saveKpi", () => kpis.saveKpi(null, x({ title: "Calls", target: 10, ownerId: bo })));
    await call("saveMedia", () => marketing.saveMediaAction(null, x({ name: "The Paper" })));
    const outletId = await lastId("hq_media");
    await call("savePitch", () => marketing.savePitchAction(null, x({ forKey: "dss", outletId, angle: "A story" })));
    await call("saveAccount", () => marketing.saveAccountAction(null, x({ platform: "instagram", handle: "@dss" })));
    const accountId = await lastId("hq_mkt_accounts");
    await call("saveMonthStats", () => marketing.saveMonthStatsAction(accountId, "2026-11", x({ followers: 10 })));
    await call("savePost", () => marketing.savePostAction(null, x({ title: "A post" })));
    await call("saveAd", () => marketing.saveAdAction(null, x({ name: "A campaign" })));
    await call("addNews", () => marketing.addNewsAction(x({ title: "A headline" })));
    await call("addTalent", () => talent.addTalent(x({ name: "A Talent" })));
    const talentId = await lastId("hq_talents");
    await call("addDeal", () => talent.addDeal(x({ talentId, brand: "A Brand" })));
    await call("saveTalentBank", () => invoices.saveTalentBankAction(talentId, x({ bank: "Bank", name: "A Talent", number: "0123456789" })));
    await call("startCycle", () => plan.startCycle());
    const cycleId = await lastId("hq_plan");
    await call("saveGoal", () => plan.saveGoal(cycleId, null, x({ title: "Revenue", base: 0, target: 10 })));
    await call("saveChannel", () => chat.saveChannel(null, x({ name: "general-two" })));
    const channelId = (await one<{ id: string }>(`select id from hq_chat_channels where name = 'general-two'`))!.id;
    await call("sendMessage", () => chat.sendMessage(channelId, x({ text: "Hello" }) as never));
    await call("requestLeave", () => leave.requestLeave(x({ type: "sick", start: "2027-01-04" })));

    expect(results.filter(([, r]) => !r.ok)).toEqual([]);

    // a tactic for someone else is refused, rather than saved under the id they sent
    expect(await plan.saveTactic(null, x({ cycleId, title: "Call two leads", weeks: "1" }))).toMatchObject({ ok: false });
  });

  it("leaves the manager's account exactly as it was", async () => {
    const now = await account(bo);
    expect(now.roles).toEqual(before.get(bo)!.roles);
    expect(now.role).toBe("team");
    expect(now.active).toBe(true);
    expect(now.password_hash).toBe(before.get(bo)!.password_hash);
    expect(await account(ada)).toEqual(before.get(ada));
    expect(await auth.signIn("bo@example.test", "hijacked-password")).toBeNull();
  });

  it("never saved a record under an id or an author the request chose", async () => {
    const idCols = (await sql.query(
      `select table_name as t from information_schema.columns where table_schema = 'public' and column_name = 'id' order by 1`,
    )) as { t: string }[];
    for (const { t } of idCols) expect({ t, rows: await sql.query(`select id from ${t} where id::text = $1`, [INJECTED_ID]) }).toEqual({ t, rows: [] });

    const authorCols = (await sql.query(
      `select table_name as t, column_name as c from information_schema.columns
       where table_schema = 'public' and column_name in ('created_by', 'updated_by', 'added_by', 'proposed_by', 'by', 'user_id', 'reviewed_by', 'by_id')
       order by 1, 2`,
    )) as { t: string; c: string }[];
    expect(authorCols.length).toBeGreaterThan(5);
    for (const { t, c } of authorCols)
      expect({ t, c, rows: await sql.query(`select ${c} from ${t} where ${c}::text = $1`, [String(ada)]) }).toEqual({ t, c, rows: [] });
  });

  it("a contributor can't make themselves, or anyone, an owner", async () => {
    await signInAs(cy);
    const A = await import("./actions");
    const settings = await import("./(hq)/settings/actions");
    const tasks = await import("./(hq)/tasks/actions");
    expect(await settings.saveProfile({ ...evil, name: "Cy Contributor" })).toMatchObject({ ok: true });
    expect(await tasks.addTask({ ...evil, title: "My task" })).toMatchObject({ ok: true });
    expect(await A.setTeamRoles(cy, ["Owner"])).toMatchObject({ ok: false });
    expect(await A.setTeamActive(ada, false)).toMatchObject({ ok: false });
    expect(await A.setTeamPassword(ada, "hijacked-password")).toMatchObject({ ok: false });
    const form = new FormData();
    for (const [k, v] of Object.entries({ name: "Sock Puppet", email: "sock@example.test", password: "a-long-password", roles: "Owner" })) form.set(k, v);
    expect(await A.addTeamMember(null, form)).toMatchObject({ ok: false });

    const now = await account(cy);
    expect(now).toEqual(before.get(cy));
    expect(await one(`select count(*)::int as n from desk_users`)).toEqual({ n: 3 });
    expect(await one(`select assignee_id::int as a, created_by::int as b from hq_tasks where title = 'My task'`)).toEqual({ a: cy, b: cy });
  });

  it("the public application form decides the route, status and id itself", async () => {
    const { POST } = await import("@/app/api/visibility/route");
    const body = { ...evil, status: "Won", route: "priority", score: 99, name: "Web Applicant", email: "web@example.test", budget: "Over ₦5m", when: "now" };
    const res = await POST(new Request("http://localhost/api/visibility", { method: "POST", body: JSON.stringify(body) }) as never);
    const out = (await res.json()) as { ok: boolean; id: string; route: string };
    await Promise.all(later);
    expect(out.ok).toBe(true);
    expect(out.id).not.toBe(INJECTED_ID);
    const row = (await one<{ status: string; score: number | null }>(`select status, lookup_score as score from vs_applications where id = $1`, [out.id]))!;
    expect(row.status).not.toBe("Won");
    expect(row.score).toBeNull();
  });
});
