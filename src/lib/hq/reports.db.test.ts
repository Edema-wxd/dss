import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, disconnect, isLocalUrl } from "../driver";

// The report archive against a real Postgres. Needs TEST_DATABASE_URL (local, "test" in the
// name); it is wiped first. Everything here is made up.

const url = process.env.TEST_DATABASE_URL ?? "";
const usable = isLocalUrl(url) && /test/.test(new URL(url).pathname);

describe.skipIf(!usable)("reports in Postgres", () => {
  let reports: typeof import("./reports");
  let ada: number;

  beforeAll(async () => {
    const sql = connect(url);
    await sql.query(`drop schema public cascade`);
    await sql.query(`create schema public`);
    process.env.DATABASE_URL = url;
    reports = await import("./reports");
    const { createUser, listUsers } = await import("../desk/auth");
    await createUser({ name: "Ada Owner", email: "ada@example.test", password: "a-long-password", roles: ["Owner"] });
    ada = (await listUsers())[0].id;
    const { createClient } = await import("./sales");
    await createClient({ name: "Acme", service: "Brand Strategy", fee: 400000, startDate: "2026-09-01" }, ada);
  });

  afterAll(() => disconnect());

  it("files last month's reports once, and keeps them", async () => {
    expect((await reports.fileLastMonth(undefined, true, "2026-11-02")).length).toBe(7);
    expect(await reports.fileLastMonth(undefined, true, "2026-11-20")).toEqual([]);
    const list = await reports.listReports(["finance", "clients"]);
    expect(list.map((r) => [r.id, r.auto])).toEqual([
      ["clients_2026-10", true],
      ["finance_2026-10", true],
    ]);
    const clients = await reports.getReport("clients_2026-10");
    expect(clients?.slides[1]).toMatchObject({ kind: "stats", items: expect.arrayContaining([{ k: "Live clients", v: "1", s: "0 onboarding" }]) });
  });

  it("leaves Finance out when whoever triggers the filing can't see it", async () => {
    expect(await reports.fileLastMonth(["finance", "overview"], false, "2026-12-01")).toEqual(["finance", "overview"]);
    expect(await reports.getReport("finance_2026-11")).toBeNull();
    const overview = await reports.getReport("overview_2026-11");
    const keys = overview?.slides[1].kind === "stats" ? overview.slides[1].items.map((x) => x.k) : [];
    expect(keys).not.toContain("Revenue");
  });

  it("a rebuild replaces the snapshot and records who made it", async () => {
    const data = await reports.loadReportData(true, "2026-11-20");
    await reports.saveReport("clients", "2026-10", data, ada);
    expect((await reports.listReports(["clients"]))[0]).toMatchObject({ auto: false, byName: "Ada Owner" });
  });

  it("goes by the archive the caller already read, and files what's missing in one go", async () => {
    const listed = await reports.listReports(["clients", "finance", "overview", "sales", "team", "talent", "marketing"]);
    expect(await reports.fileLastMonth(["clients", "finance"], true, "2026-11-20", listed)).toEqual([]);
    const lessClients = listed.filter((r) => !(r.type === "clients" && r.month === "2026-10"));
    expect(await reports.fileLastMonth(["clients", "finance"], true, "2026-11-20", lessClients)).toEqual(["clients"]);
    expect((await reports.listReports(["clients"])).find((r) => r.month === "2026-10")).toMatchObject({ auto: true, byName: "" });
  });

  it("reads the same report data with or without Finance, less the money", async () => {
    const withMoney = await reports.loadReportData(true, "2026-11-20");
    const without = await reports.loadReportData(false, "2026-11-20");
    expect(withMoney.f).not.toBeNull();
    expect(withMoney.others).toHaveLength(2);
    expect(without).toMatchObject({ f: null, others: [] });
    const strip = ({ f, others, mkt, ...rest }: typeof withMoney) => (void [f, others, mkt], rest);
    expect(strip(without)).toEqual(strip(withMoney));
    expect(without.clients).toEqual([{ id: expect.any(String), name: "Acme", service: "Brand Strategy", status: "active", health: expect.any(String), endDate: "", fee: 400000, currency: "NGN", billing: "monthly" }]);
    expect(without.people).toEqual([{ id: ada, name: "Ada Owner" }]);
  });
  it("reads its lists as the shared loaders map them", async () => {
    const sales = await import("./sales");
    await sales.createContact({ name: "Cara Lead", company: "Cornerco", stage: "won", value: 120000, nextDate: "2026-11-30", ownerId: ada, source: "instagram" }, ada);
    await sales.createContact({ name: "Dot Talent", kind: "talent" }, ada);
    const { createTalent } = await import("./talent");
    await createTalent({ name: "Tess Test" }, ada);
    const d = await reports.loadReportData(false, "2026-11-20");
    const [contacts, clients, talents, { listPeople }] = await Promise.all([sales.listContactsFull(), sales.listClientsFull(), (await import("./talent")).listTalents(), import("./data")]);
    expect(d.contacts).toEqual(
      contacts.map((c) => ({ id: c.id, kind: c.kind, name: c.name, company: c.company, stage: c.stage, createdAt: c.createdAt, wonAt: c.wonAt, source: c.source, value: c.value, currency: c.currency, nextDate: c.nextDate, ownerId: c.ownerId })),
    );
    expect(d.contacts).toHaveLength(2);
    expect(d.clients).toEqual(clients.map((c) => ({ id: c.id, name: c.name, service: c.service, status: c.status, health: c.health, endDate: c.endDate, fee: c.fee, currency: c.currency, billing: c.billing })));
    expect(d.talents).toEqual(talents.map((t) => ({ id: t.id, name: t.name })));
    expect(d.people).toEqual((await listPeople()).filter((p) => p.active).map((p) => ({ id: p.id, name: p.name })));
  });
});
