import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, disconnect, isLocalUrl } from "../driver";
import type { SheetIO } from "./records-sheet";
import { type Cell, TABS, TAB_NAMES } from "./sheet-sync-model";

// The two-way Records sheet sync against a real Postgres and a pretend sheet held in memory:
// nothing reaches Google. Needs TEST_DATABASE_URL (local, "test" in the name); it is wiped
// first. Everyone and everything here is made up.

const url = process.env.TEST_DATABASE_URL ?? "";
const usable = isLocalUrl(url) && /test/.test(new URL(url).pathname);

const book: Record<string, Cell[][]> = {};
const tabOf = (range: string) => range.split("!")[0].replace(/^'|'$/g, "");
const io: SheetIO = {
  read: async (ranges) => Object.fromEntries(ranges.map((r) => [tabOf(r), structuredClone(book[tabOf(r)] ?? [])])),
  clear: async (ranges) => {
    for (const r of ranges) book[tabOf(r)] = (book[tabOf(r)] ?? []).slice(0, 1);
  },
  writeAll: async (data) => {
    for (const { range, values } of data) {
      const tab = tabOf(range);
      book[tab] = tab === "Read me" ? values : [...(book[tab] ?? []).slice(0, 1), ...structuredClone(values)];
    }
  },
};
const rowOf = (tab: string, find: (r: Cell[]) => boolean) => book[tab].slice(1).find(find)!;

describe.skipIf(!usable)("the Records sheet, both ways", () => {
  let sync: typeof import("./records-sheet");
  let sql: ReturnType<typeof connect>;
  let ada: number, bo: number;
  let taskId: string, clientId: string, talentId: string, expenseId: string;

  beforeAll(async () => {
    sql = connect(url);
    await sql.query(`drop schema public cascade`);
    await sql.query(`create schema public`);
    process.env.DATABASE_URL = url;
    sync = await import("./records-sheet");
    const auth = await import("../desk/auth");
    const data = await import("./data");
    const sales = await import("./sales");
    const talent = await import("./talent");
    const fin = await import("./finance");
    await auth.createUser({ name: "Ada Owner", email: "ada@example.test", password: "a-long-password", roles: ["Owner"] });
    await auth.createUser({ name: "Bo Staff", email: "bo@example.test", password: "a-long-password", roles: ["Sales"] });
    const users = await auth.listUsers();
    [ada, bo] = ["ada", "bo"].map((n) => users.find((u) => u.email.startsWith(n))!.id);
    taskId = await data.createTask({ title: "Send the deck", assigneeId: ada, due: "2026-12-08", status: "todo" }, ada);
    clientId = await sales.createClient({ name: "Acme Test", status: "active", fee: 500000, currency: "NGN", nextDeliverable: "Plan" }, ada);
    await sales.createContact({ name: "Kemi Test", kind: "sales", stage: "new" }, ada);
    talentId = await talent.createTalent({ name: "Tola Test" }, ada);
    await talent.updateTalent(talentId, { rates: [{ id: "r1", item: "Reel", platform: "Instagram", price: 50000, currency: "NGN" }] });
    ({ id: expenseId } = await fin.saveExpense(null, { date: "2026-12-01", amount: 75000, currency: "NGN", cat: "subs", description: "Software", vendor: "Test Vendor", method: "Card", acct: "" }, ada));
    // the sheet starts with its header rows, as the real one has
    for (const t of TAB_NAMES) book[t] = [TABS[t].cols.map((_, i) => (t === "Clients" && i === 5 ? "Fee" : `${t} ${i + 1}`))];
  });

  afterAll(() => disconnect());

  it("first sync: writes HQ into the sheet, reading no sheet edits yet", async () => {
    const r = await sync.syncRecordsSheet(io);
    expect(r.ok).toBe(true);
    expect(r.firstTime.sort()).toEqual([...TAB_NAMES].sort());
    expect(rowOf("Tasks", (x) => x[0] === taskId)[1]).toBe("Send the deck");
    expect(rowOf("Clients", (x) => x[0] === clientId)[5]).toBe(500000);
    expect(book["Read me"][0][0]).toMatch(/Lagos$/);
  });

  it("second sync: sheet edits come in, HQ wins clashes, money is put back, new rows are added", async () => {
    const sales = await import("./sales");
    // in the sheet
    const task = rowOf("Tasks", (x) => x[0] === taskId);
    task[1] = "Send the new deck";
    task[4] = "Done";
    task[3] = 46364; // the same 2026-12-08, as Sheets stores a typed date: not a change
    const client = rowOf("Clients", (x) => x[0] === clientId);
    client[5] = 1; // the fee: read-only
    client[11] = "Sheet plan"; // also changed in HQ below
    book.Tasks.push(["", "Book the venue", "Bo Staff", "2026-12-20", "To do"]);
    book.Tasks.push(["", "", "Bo Staff"]);
    rowOf("Rate cards", (x) => x[0] === `${talentId}:r1`)[3] = "Instagram Reel";
    const exp = rowOf("Expenses", (x) => x[0] === expenseId);
    exp[2] = "Design software";
    exp[6] = 1; // the amount: read-only
    book.Expenses.push(["", "2026-12-05", "Taxi", "", "transport", "", 3000, "NGN", "Cash"]);
    book.CRM[0][2] = "Firm"; // someone renamed a column
    rowOf("CRM", (x) => x[1] === "Kemi Test")[2] = "Should not land";
    // meanwhile in HQ
    await sales.updateClient(clientId, { nextDeliverable: "HQ plan" });

    const r = await sync.syncRecordsSheet(io);
    expect(r).toMatchObject({ ok: true, updated: 3, created: 1, conflicts: 1, putBack: 2 });
    expect(r.problems.join("\n")).toMatch(/needs a title/);
    expect(r.problems.join("\n")).toMatch(/Expenses: rows can't be added here/);
    expect(r.problems.join("\n")).toMatch(/CRM: the columns changed/);

    const one = async (q: string, p: unknown[]) => (await sql.query(q, p))[0];
    expect(await one(`select title, status, to_char(due, 'YYYY-MM-DD') as due from hq_tasks where id = $1`, [taskId])).toEqual({ title: "Send the new deck", status: "done", due: "2026-12-08" });
    expect(await one(`select fee::float as fee, next_deliverable as nd from hq_clients where id = $1`, [clientId])).toEqual({ fee: 500000, nd: "HQ plan" });
    expect(await one(`select assignee_id::int as who, to_char(due, 'YYYY-MM-DD') as due from hq_tasks where title = 'Book the venue'`, [])).toEqual({ who: bo, due: "2026-12-20" });
    expect(await one(`select description, amount::float as amount from hq_fin_expenses where id = $1`, [expenseId])).toEqual({ description: "Design software", amount: 75000 });
    expect((await one(`select rates from hq_talents where id = $1`, [talentId])).rates[0]).toMatchObject({ item: "Instagram Reel", price: 50000 });
    expect(await one(`select count(*)::int as n from hq_contacts where company = 'Should not land'`, [])).toEqual({ n: 0 });

    // the sheet now shows HQ: the clash and the money put back, the new task with its id
    const after = rowOf("Clients", (x) => x[0] === clientId);
    expect([after[5], after[11]]).toEqual([500000, "HQ plan"]);
    expect(rowOf("Tasks", (x) => x[1] === "Book the venue")[0]).toBeTruthy();
    expect(book.Tasks.slice(1).some((x) => x[0] === "")).toBe(false);
    expect(rowOf("Expenses", (x) => x[0] === expenseId)[6]).toBe(75000);
    // the CRM tab was left exactly as it was
    expect(book.CRM[0][2]).toBe("Firm");

    // and Activity says what happened, without amounts
    const log = (await sql.query(`select action, summary from desk_audit where actor = 'Google Sheet' order by id`)) as { action: string; summary: string }[];
    expect(log.map((l) => l.action)).toEqual(expect.arrayContaining(["sheet.update", "sheet.create", "sheet.conflict", "sheet.readonly"]));
    expect(log.find((l) => l.action === "sheet.conflict")!.summary).toMatch(/sheet "Sheet plan", HQ "HQ plan" \(HQ kept\)/);
    expect(log.map((l) => l.summary).join(" ")).not.toMatch(/500000|75000/);
  });

  it("won't overwrite a sheet that holds another HQ's data on its first sync", async () => {
    // a fresh start for the Media list tab, with rows this HQ has never seen
    await sql.query(`delete from hq_sheet_rows where tab = 'Media list'`);
    const header = book["Media list"][0];
    book["Media list"] = [header, ["other-1", "Radio One Test"], ["other-2", "TV Two Test"], ["other-3", "Blog Three Test"]];
    const r = await sync.syncRecordsSheet(io);
    expect(r.ok).toBe(true);
    expect(r.problems.join("\n")).toMatch(/Media list: the sheet already holds 3 rows and only 0 are records this HQ knows/);
    expect(book["Media list"].map((x) => x[0])).toEqual([header[0], "other-1", "other-2", "other-3"]);
    // the other tabs synced as usual
    expect(r.rows.Tasks).toBeGreaterThan(0);
    // cleared down to its header, it starts fresh
    book["Media list"] = [header];
    expect((await sync.syncRecordsSheet(io)).firstTime).toEqual(["Media list"]);
  });

  it("brings in a copy of the sheet: missing rows always, other differences only when asked", async () => {
    const copy = structuredClone(book);
    // the earlier test's leftover CRM edit, put back so only this test's changes differ
    copy.CRM.find((x) => x[1] === "Kemi Test")![2] = "";
    copy.Tasks.push(["sheet-only-1", "Call the venue", "Bo Staff", "2026-12-15", "To do", "normal"]);
    const edited = copy.Tasks.find((x) => x[0] === taskId)!;
    edited[7] = "A note from the copy";

    const r = await sync.adoptSheetCopy(copy);
    expect(r).toMatchObject({ ok: true, added: 1, updated: 0 });
    const one = async (q: string, p: unknown[]) => (await sql.query(q, p))[0];
    expect(await one(`select title, assignee_id::int as who from hq_tasks where id = 'sheet-only-1'`, [])).toEqual({ title: "Call the venue", who: bo });
    expect((await one(`select notes from hq_tasks where id = $1`, [taskId])).notes).not.toBe("A note from the copy");

    const r2 = await sync.adoptSheetCopy(copy, { edits: true });
    expect(r2).toMatchObject({ ok: true, added: 0, updated: 1 });
    expect((await one(`select notes from hq_tasks where id = $1`, [taskId])).notes).toBe("A note from the copy");
    // the sync's memory is cleared, so the next real sync starts fresh
    expect(await one(`select count(*)::int as n from hq_sheet_rows`, [])).toEqual({ n: 0 });
  });

  it("never runs twice at once", async () => {
    await sql.query(`insert into hq_settings (key, value) values ('sheet_sync_lock', jsonb_build_object('until', now() + interval '5 minutes'))`);
    const r = await sync.syncRecordsSheet(io);
    expect(r).toMatchObject({ ok: false, problems: [expect.stringMatching(/Another sync is running/)] });
    await sql.query(`delete from hq_settings where key = 'sheet_sync_lock'`);
    expect((await sync.syncRecordsSheet(io)).ok).toBe(true);
  });
});
