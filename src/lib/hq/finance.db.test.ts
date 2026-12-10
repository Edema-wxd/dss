import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, disconnect, isLocalUrl, readOne } from "../driver";
import { CURRENCIES } from "./money";
import { finance } from "./finance-model";

// Finance and Invoices against a real Postgres. Needs TEST_DATABASE_URL (local, "test" in the
// name); it is wiped first. Every name and amount here is made up.

const url = process.env.TEST_DATABASE_URL ?? "";
const usable = isLocalUrl(url) && /test/.test(new URL(url).pathname);

describe.skipIf(!usable)("finance and invoices in Postgres", () => {
  let fin: typeof import("./finance");
  let ada: { id: number; name: string; email: string };
  let clientId: string;
  let talentId: string;

  beforeAll(async () => {
    const sql = connect(url);
    await sql.query(`drop schema public cascade`);
    await sql.query(`create schema public`);
    process.env.DATABASE_URL = url;
    fin = await import("./finance");
    const { createUser, listUsers } = await import("../desk/auth");
    await createUser({ name: "Ada Owner", email: "ada@example.test", password: "a-long-password", roles: ["Owner"] });
    ada = (await listUsers())[0];
    const sales = await import("./sales");
    clientId = await sales.createClient({ name: "Acme", service: "Brand Strategy", fee: 400000, startDate: "2026-09-10", health: "good" }, ada.id);
    const talent = await import("./talent");
    talentId = await talent.createTalent({ name: "Toby Forge", commission: 20 }, ada.id);
  });

  afterAll(() => disconnect());

  it("saves expenses and income, and puts capital purchases on the asset register", async () => {
    await fin.saveExpense(null, { date: "2026-11-02", amount: 30000, cat: "subs", description: "Design tool", acct: "business" }, ada.id);
    const cam = await fin.saveExpense(null, { date: "2026-11-03", amount: 720000, cat: "capital", description: "Camera", life: 24 }, ada.id);
    expect(cam.addedAsset).toBe(true);
    await fin.saveIncome(null, { date: "2026-11-05", amount: 150000, type: "speaking", description: "Workshop" }, ada.id);
    const assets = await fin.listAssets();
    expect(assets).toMatchObject([{ name: "Camera", cost: 720000, firstMonth: "2026-11", life: 24 }]);
    const f = finance(await fin.loadBooks({ ledger: true }, "2026-11-19"));
    const p = f.plFor("2026-11");
    expect(p.r.other).toBe(150000);
    expect(p.opex).toBe(30000);
    expect(p.dep).toBe(30000);
    expect(f.cashAt("2026-11-30")).toBe(150000 - 30000 - 720000);
  });

  it("keeps a dollar purchase in the dollar account, asset and all", async () => {
    const mic = await fin.saveExpense(null, { date: "2026-11-06", amount: 240, currency: "USD", cat: "capital", description: "Mic", life: 24 }, ada.id);
    expect(mic.addedAsset).toBe(true);
    expect((await fin.listAssets()).find((a) => a.name === "Mic")).toMatchObject({ cost: 240, currency: "USD" });
    const books = await fin.loadBooks({ ledger: true }, "2026-11-19");
    expect(finance(books, "USD").plFor("2026-11").dep).toBe(10);
    expect(finance(books).plFor("2026-11").dep).toBe(30000); // the naira camera only
    await fin.deleteAsset((await fin.listAssets()).find((a) => a.name === "Mic")!.id);
    await fin.deleteExpense(mic.id);
  });

  it("files this month's retainers and adds them to earlier months", async () => {
    const changed = await fin.syncBooked("2026-11-19");
    expect(changed.sort()).toEqual(["2026-09", "2026-10", "2026-11"]);
    const f = finance(await fin.loadBooks({ ledger: true }, "2026-11-19"));
    expect(f.plFor("2026-10").r.retainers).toBe(400000);
    expect(await fin.syncBooked("2026-11-19")).toEqual([]);
    await fin.setRetainerSkip("2026-11", clientId, true);
    const g = finance(await fin.loadBooks({ ledger: true }, "2026-11-19"));
    expect(g.plFor("2026-11").r.retainers).toBe(0);
  });

  it("numbers, checks and saves invoices", async () => {
    expect(await fin.suggestInvoiceNo("client", "2026-11-19")).toBe("DSS-INV-2026-001");
    const draft = {
      no: "DSS-INV-2026-001", kind: "client", status: "draft", currency: "NGN", issueDate: "2026-11-19", dueDate: "2026-12-03",
      items: [{ d: "Audit", q: 1, p: 200000 }, { d: "", q: 1, p: 0 }], vat: true, vatRate: 7.5, wht: false, discType: "pct", discValue: null,
      discLabel: "", notes: "", billTo: { name: " Acme " }, clientId, period: "", talentId: null, dealId: null, commissionPct: null,
      talentLine: "", payBank: true, payPaystack: false, bankId: "", payLink: "", payments: [],
    };
    const id = await fin.saveInvoice(null, draft, ada, { send: true });
    const inv = await fin.getInvoice(id);
    expect(inv).toMatchObject({ status: "sent", items: [{ d: "Audit", q: 1, p: 200000 }], billTo: { name: "Acme" }, vatRate: 7.5 });
    expect(inv!.sentAt).not.toBe("");
    await expect(fin.saveInvoice(null, draft, ada)).rejects.toThrow("already used");
    expect(await fin.recordPayment(id, { amt: 100000, wht: 0, date: "2026-11-20", method: "Bank transfer", note: "" }, ada)).toContain("left");
    expect(await fin.recordPayment(id, { amt: 105000, wht: 10000, date: "2026-11-21", method: "Bank transfer", note: "" }, ada)).toContain("paid in full");
    const f = finance(await fin.loadBooks({ ledger: true }, "2026-11-25"));
    expect(f.plFor("2026-11").r.services).toBeCloseTo(215000 * (200000 / 215000));
  });

  it("makes the talent's payout when a brand pays in full", async () => {
    const id = await fin.saveInvoice(
      null,
      {
        no: "DSS-TAL-2026-001", kind: "talent", status: "sent", currency: "NGN", issueDate: "2026-11-19", dueDate: "2026-12-03",
        items: [{ d: "Campaign", q: 1, p: 1000000 }], vat: false, vatRate: 7.5, wht: false, discType: "pct", discValue: null, discLabel: "",
        notes: "", billTo: { name: "Brandco" }, clientId: null, period: "", talentId, dealId: null, commissionPct: 20, talentLine: "",
        payBank: true, payPaystack: false, bankId: "", payLink: "", payments: [],
      },
      ada,
    );
    expect(await fin.recordPayment(id, { amt: 1000000, wht: 0, date: "2026-11-22", method: "Bank transfer", note: "" }, ada)).toContain("Toby Forge's payout");
    const [po] = await fin.listPayouts();
    expect(po).toMatchObject({ invoiceNo: "DSS-TAL-2026-001", gross: 1000000, commission: 200000, net: 800000, status: "due" });
    await fin.markPayoutPaid(po.id, "2026-11-23", "TRF-1");
    expect((await fin.listPayouts())[0]).toMatchObject({ status: "paid", paidAt: "2026-11-23", ref: "TRF-1" });
    await fin.saveTalentBank(talentId, { bank: "Test Bank", number: "0001112223" });
    expect(await fin.getTalentBank(talentId)).toEqual({ bank: "Test Bank", name: "", number: "0001112223" });
  });

  it("drafts retainer invoices once a month", async () => {
    const { createClient } = await import("./sales");
    await createClient({ name: "Beacon", service: "", fee: 250000, startDate: "2026-11-01" }, ada.id);
    const before = await fin.retainerCandidates("2026-11-19");
    expect(before.map((c) => c.name)).toEqual(["Beacon"]); // Acme already has November's invoice
    expect(await fin.createRetainerDrafts({}, ada, "November 2026", "2026-11-19")).toBe(1);
    expect(await fin.retainerCandidates("2026-11-19")).toEqual([]);
    const beacon = (await fin.listInvoices()).find((i) => i.billTo.name === "Beacon")!;
    expect(beacon).toMatchObject({ no: "DSS-INV-2026-002", status: "draft", period: "2026-11", items: [{ d: "Retainer: November 2026", q: 1, p: 250000 }] });
  });

  it("merges finance settings one level deep", async () => {
    await fin.patchFinSettings({ company: { name: "DSS", rc: "RC-1" }, terms: 14 }, ada.id);
    await fin.patchFinSettings({ company: { email: "a@example.test" } }, ada.id);
    expect(await fin.getFinSettings()).toMatchObject({ company: { name: "DSS", rc: "RC-1", email: "a@example.test" }, terms: 14 });
    await fin.patchFinSettings({ accounts: { USD: { openingCash: 500, openingDate: "2026-11-01" } } }, ada.id);
    await fin.patchFinSettings({ accounts: { GBP: { openingCash: 80 } } }, ada.id);
    expect((await fin.getFinSettings()).accounts).toEqual({ USD: { openingCash: 500, openingDate: "2026-11-01" }, GBP: { openingCash: 80 } });
  });
  it("removes keys set to undefined when merging settings", async () => {
    await fin.patchFinSettings({ tax: { tin: "T-1", cash: 5 }, loanBalance: 3 }, ada.id);
    await fin.patchFinSettings({ tax: { cash: undefined }, loanBalance: undefined }, ada.id);
    const s = await fin.getFinSettings();
    expect(s.tax).toEqual({ tin: "T-1" });
    expect("loanBalance" in s).toBe(false);
    expect(s.company).toMatchObject({ name: "DSS", email: "a@example.test" });
  });

  it("gives a client's money panel the same figures from its own part of the books", async () => {
    const { db } = await import("../desk/db");
    for (const ledger of [true, false]) {
      const all = await fin.loadBooks({ ledger }, "2026-11-25");
      const one = await readOne(await db(), fin.clientBooksRead(clientId, ledger, "2026-11-25"));
      for (const c of CURRENCIES) expect(finance(one, c).clientMoney(clientId)).toEqual(finance(all, c).clientMoney(clientId));
      const line = (b: typeof all) => finance(b).bookedFor("2026-11").find((l) => l.clientId === clientId);
      expect(line(one)).toEqual(line(all));
      expect(one.invoices).toEqual(all.invoices.filter((i) => i.clientId === clientId));
    }
  });

  it("edits an invoice in one statement, keeping its payments less the ones removed", async () => {
    const inv = (await fin.listInvoices()).find((i) => i.no === "DSS-INV-2026-001")!;
    expect(inv.payments).toHaveLength(2);
    const { id, createdAt, sentAt, ...draft } = inv;
    void createdAt;
    void sentAt;
    await fin.saveInvoice(id, { ...draft, notes: "Edited", payments: [] }, ada, { keepPayments: [0] });
    const after = await fin.getInvoice(id);
    expect(after).toMatchObject({ notes: "Edited", payments: [{ amt: 105000, wht: 10000 }] });
    await expect(fin.saveInvoice(id, { ...draft, no: "DSS-TAL-2026-001" }, ada, { keepPayments: [] })).rejects.toThrow("already used");
    await expect(fin.saveInvoice("nope", draft, ada, { keepPayments: [] })).rejects.toThrow("isn't here any more");
    await expect(fin.saveInvoice("nope", { ...draft, billTo: {} }, ada, { keepPayments: [] })).rejects.toThrow("isn't here any more");
    await expect(fin.saveInvoice(id, { ...draft, billTo: {} }, ada, { keepPayments: [] })).rejects.toThrow("Add who the invoice is for.");
  });

  it("voids, restores and deletes only unpaid drafts", async () => {
    const list = await fin.listInvoices();
    const paid = list.find((i) => i.no === "DSS-INV-2026-001")!;
    const beacon = list.find((i) => i.no === "DSS-INV-2026-002")!;
    expect(await fin.setInvoiceStatus(paid.id, "void")).toBe("DSS-INV-2026-001");
    expect(await fin.setInvoiceStatus(paid.id, "sent")).toBe("DSS-INV-2026-001");
    expect(await fin.setInvoiceStatus("nope", "void")).toBeNull();
    expect(await fin.deleteUnpaidDraft(paid.id)).toBe("notDraft");
    expect(await fin.deleteUnpaidDraft("nope")).toBe("gone");
    expect(await fin.deleteUnpaidDraft(beacon.id)).toEqual({ no: "DSS-INV-2026-002" });
    expect(await fin.getInvoice(beacon.id)).toBeNull();
  });

  it("drafts retainers with the stored settings, in one batch with their timeline lines", async () => {
    const { db } = await import("../desk/db");
    const q = await db();
    const before = Number((await q.query(`select count(*) from desk_audit where action = 'activity.invoice'`))[0].count);
    expect(await fin.createRetainerDrafts(null, ada, "December 2026", "2026-12-02")).toBe(2);
    const dec = (await fin.listInvoices()).filter((i) => i.period === "2026-12");
    expect(dec.map((i) => [i.billTo.name, i.no, i.dueDate]).sort()).toEqual([
      ["Acme", "DSS-INV-2026-002", "2026-12-16"],
      ["Beacon", "DSS-INV-2026-003", "2026-12-16"],
    ]);
    expect(Number((await q.query(`select count(*) from desk_audit where action = 'activity.invoice'`))[0].count)).toBe(before + 2);
  });

  it("reads what an invoice from a deal needs in one go", async () => {
    const { createDeal } = await import("./talent");
    const dealId = await createDeal({ talentId, brand: "Brandco", title: "Launch", fee: 500000, commissionPct: 15, usage: "Six months\nOnline" }, ada.id);
    const { found, settings, used } = await fin.dealInvoiceInputs(dealId);
    expect(found).toMatchObject({ deal: { id: dealId, talentId, brand: "Brandco", title: "Launch", fee: 500000, commissionPct: 15 }, talent: { name: "Toby Forge", commission: 20 } });
    expect(settings.terms).toBe(14);
    expect(used).toContain("DSS-TAL-2026-001");
    expect((await fin.dealInvoiceInputs("nope")).found).toBeNull();
  });

  it("edits a capital expense onto the asset register, then keeps that entry up to date", async () => {
    const tool = (await fin.listExpenses()).find((e) => e.description === "Design tool")!;
    expect(await fin.saveExpense(tool.id, { cat: "capital", life: 12 }, ada.id)).toEqual({ id: tool.id, addedAsset: true });
    const asset = (await fin.listAssets()).find((a) => a.name === "Design tool")!;
    expect(asset).toMatchObject({ cost: 30000, life: 12, firstMonth: "2026-11", currency: "NGN" });
    expect(await fin.saveExpense(tool.id, { amount: 36000 }, ada.id)).toEqual({ id: tool.id, addedAsset: false });
    expect((await fin.listAssets()).filter((a) => a.name === "Design tool")).toEqual([{ ...asset, cost: 36000 }]);
    expect((await fin.listExpenses()).find((e) => e.id === tool.id)!.assetId).toBe(asset.id);
  });

  it("copies regular costs into a month once", async () => {
    await fin.saveExpense(null, { date: "2026-10-31", amount: 9000, cat: "subs", description: "Hosting", recurring: true }, ada.id);
    expect(await fin.copyRecurring("2026-12", ada.id)).toBe(1);
    expect((await fin.listExpenses()).find((e) => e.description === "Hosting" && e.date.startsWith("2026-12"))).toMatchObject({ date: "2026-12-28", amount: 9000, recurring: true });
    expect(await fin.copyRecurring("2026-12", ada.id)).toBe(0);
  });

  it("won't change the retainers of a closed month, and adds a client to a month not on file", async () => {
    const { db } = await import("../desk/db");
    const q = await db();
    await q.query(`update hq_fin_booked set locked = true where month = '2026-10'`);
    await expect(fin.setRetainerSkip("2026-10", clientId, true)).rejects.toThrow("closed");
    await fin.setRetainerSkip("2031-01", clientId, true);
    const [row] = await q.query(`select lines, seen from hq_fin_booked where month = '2031-01'`);
    expect(row).toEqual({ lines: [{ clientId, name: "Acme", fee: 400000, currency: "NGN", skip: true }], seen: [clientId] });
    await expect(fin.setRetainerSkip("2031-01", "nobody", true)).rejects.toThrow("isn't here any more");
  });
});
