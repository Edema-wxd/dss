import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Sql, connect, disconnect, isLocalUrl, readAll } from "../driver";

// The Calling Desk against a real Postgres: who sees what, claiming, touches, and the way into
// the CRM and the Session Desk. Needs TEST_DATABASE_URL (local, "test" in the name); it is wiped first.

const url = process.env.TEST_DATABASE_URL ?? "";
const usable = isLocalUrl(url) && /test/.test(new URL(url).pathname);

describe.skipIf(!usable)("the Calling Desk in Postgres", () => {
  let calling: typeof import("./calling");
  let sales: typeof import("./sales");
  let sql: Sql;
  const who: Record<string, { id: number; name: string; email: string }> = {};
  let list: import("./calling-model").ProspectList;
  const ids: Record<string, string> = {};
  const lead = () => ({ id: who.ada.id, lead: true });
  const as = (n: string) => ({ id: who[n].id, lead: false });

  const row = (name: string, over: Partial<import("./calling").CleanRow> = {}): import("./calling").CleanRow => ({
    name, rank: 1, area: "", type: "", score: 10, tier: "B: Worth a call", deckPlan: "Send deck", deckNote: "", why: "Busy but hard to find", fix: "", decisionMaker: "Kemi Ade (founder)", firstChannel: "Email",
    contact: `hi@${name.toLowerCase().replace(/\W/g, "")}.test; 212 555 0100`, service: "AI Automation", opener: "USD 750/month", hook: "", slide: "", objection: "", answer: "", stage: "ready", nextAction: "", nextDate: "2027-01-05",
    firstTouch: "", lastTouch: "", touches: 0, deckSent: "", notes: "", outcome: "", proposalValue: null, followers: null, messages: [], cadence: "six", ...over,
  });

  beforeAll(async () => {
    sql = connect(url);
    await sql.query(`drop schema public cascade`);
    await sql.query(`create schema public`);
    process.env.DATABASE_URL = url;
    calling = await import("./calling");
    sales = await import("./sales");
    const { createUser, listUsers } = await import("../desk/auth");
    await createUser({ name: "Ada Owner", email: "ada@example.test", password: "a-long-password", roles: ["Owner"] });
    await createUser({ name: "Cal Caller", email: "cal@example.test", password: "a-long-password", roles: ["Cold Caller"] });
    await createUser({ name: "Dee Caller", email: "dee@example.test", password: "a-long-password", roles: ["Cold Caller"] });
    for (const u of await listUsers()) who[u.name.split(" ")[0].toLowerCase()] = u;
    list = await calling.saveList("NY Studios", "newyork", "six", who.ada.id);
  });

  afterAll(() => disconnect());

  it("adds a list once, and adding it again keeps the desk's work", async () => {
    expect(await calling.upsertProspects(list, [row("Alpha", { rank: 2 }), row("Beta", { tier: "A: Reach now", rank: 5 }), row("Gamma", { stage: "dnc", nextDate: "" }), row("ALPHA!")], who.ada.id)).toEqual({ added: 3, updated: 0 });
    const [rows] = await readAll(sql, [calling.prospectsRead(lead())]);
    for (const r of rows) ids[r.name] = r.id;
    expect(await calling.saveList("ny studios", "dubai", "three", who.ada.id)).toEqual(list);
    await calling.saveProspect(ids.Alpha, { phone: "+12125550199", nextDate: "2027-02-02", notes: "Ask for Kemi" });
    expect(await calling.upsertProspects(list, [row("Alpha", { why: "New research", stage: "research", tier: "" })], who.ada.id)).toEqual({ added: 0, updated: 1 });
    expect(await calling.getProspect(ids.Alpha, lead())).toMatchObject({ why: "New research", stage: "ready", tier: "B: Worth a call", phone: "+12125550199", nextDate: "2027-02-02", notes: "Ask for Kemi", market: "newyork" });
    await calling.saveProspect(ids.Alpha, { nextDate: "2027-01-05" });
  });

  it("gives a lead with no email the DM sequence", async () => {
    await calling.upsertProspects(list, [row("Delta", { contact: "@delta; 212 555 0101", stage: "research", nextDate: "" })], who.ada.id);
    const [rows] = await readAll(sql, [calling.prospectsRead(lead())]);
    expect(rows.find((r) => r.name === "Delta")).toMatchObject({ cadence: "dm", instagram: "delta", email: "" });
    expect(rows.find((r) => r.name === "Alpha")).toMatchObject({ cadence: "six" });
  });

  it("shows a caller the pool and their own, never a closed or taken prospect", async () => {
    const names = async (v: { id: number; lead: boolean }) => (await readAll(sql, [calling.prospectsRead(v)]))[0].map((r) => r.name).sort();
    expect(await names(lead())).toEqual(["Alpha", "Beta", "Delta", "Gamma"]);
    expect(await names(as("cal"))).toEqual(["Alpha", "Beta", "Delta"]);
    expect(await calling.claim(ids.Alpha, who.cal)).toBe(true);
    expect(await calling.claim(ids.Alpha, who.dee)).toBe(false);
    expect(await names(as("dee"))).toEqual(["Beta", "Delta"]);
    expect(await calling.getProspect(ids.Alpha, as("dee"))).toBeNull();
    expect(await calling.getProspect(ids.Gamma, as("cal"))).toBeNull();
    expect(await calling.claim(ids.Gamma, who.cal)).toBe(false);
  });

  it("hands out the next one by date, tier and rank, and never the same one twice", async () => {
    await calling.saveProspect(ids.Alpha, {}, [calling.assignStmt(ids.Alpha, null)]);
    const got = await Promise.all([calling.claimNext(who.cal, null), calling.claimNext(who.dee, null)]);
    expect(new Set(got)).toEqual(new Set([ids.Alpha, ids.Beta]));
    expect(await calling.claimNext(who.cal, null)).toBeNull(); // Delta still needs research
    await calling.saveProspect(ids.Alpha, {}, [calling.assignStmt(ids.Alpha, null), calling.assignStmt(ids.Beta, null)]);
    expect(await calling.claimNext(who.cal, list.id)).toBe(ids.Beta); // same day, better tier
    await calling.claim(ids.Alpha, who.cal);
  });

  it("marks a touch once, even when it's tapped twice", async () => {
    const send = () => calling.recordTouch(ids.Alpha, "ready", 1, "2027-01-05", "2027-01-07", false, calling.logStmt(who.cal, ids.Alpha, "email", "Touch 1 sent by Email"));
    expect((await Promise.all([send(), send()])).sort()).toEqual([false, true]);
    expect(await calling.getProspect(ids.Alpha, as("cal"))).toMatchObject({ stage: "t1", touches: 1, firstTouch: "2027-01-05", lastTouch: "2027-01-05", nextDate: "2027-01-07", deckSent: "" });
    expect((await sales.timeline("prospect", ids.Alpha)).map((e) => [e.type, e.text, e.actor])).toEqual([["email", "Touch 1 sent by Email", "Cal Caller"]]);
  });

  it("makes a reply one CRM lead, with its history and without the price", async () => {
    const p = (await calling.getProspect(ids.Alpha, lead()))!;
    const go = () => calling.saveProspect(p.id, { stage: "replied" }, calling.toCrmStmts(p, "NY Studios", who.cal, null, "2027-01-06", "2027-01-07"));
    await go();
    await go();
    const contacts = (await sales.listContactsFull()).filter((c) => c.company === "Alpha");
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({ name: "Kemi Ade", role: "founder", stage: "contacted", source: "Cold outreach", service: "AI Automation", ownerId: null, currency: "USD", nextDate: "2027-01-07" });
    expect(contacts[0].tags).toEqual(["cold outreach", "ny studios"]);
    expect(JSON.stringify(contacts[0])).not.toContain("750");
    expect((await sales.timeline("contact", contacts[0].id)).map((e) => e.text)).toContain("Touch 1 sent by Email");
    expect((await calling.getProspect(ids.Alpha, lead()))!.contactId).toBe(contacts[0].id);
  });

  it("links a prospect to the CRM contact who already has that email", async () => {
    const existing = await sales.createContact({ name: "Beta Boss", email: "HI@beta.test" }, who.ada.id);
    const p = (await calling.getProspect(ids.Beta, lead()))!;
    await calling.saveProspect(p.id, { stage: "replied" }, calling.toCrmStmts(p, "NY Studios", who.ada, who.ada.id, "2027-01-06", "2027-01-07"));
    expect((await calling.getProspect(ids.Beta, lead()))!.contactId).toBe(existing);
    expect(await sales.listContactsFull()).toHaveLength(2);
  });

  it("books a session on the Session Desk, counts it in the month, and follows it from there", async () => {
    const { getApplication } = await import("../desk/db");
    const request = { times: "Tuesday 3pm", note: "Prefers Zoom", name: "Kemi Ade", email: "kemi@alpha.test", at: "2027-01-06T10:00:00Z", byId: who.cal.id, by: "Cal Caller", status: "waiting" as const };
    await calling.saveProspect(ids.Alpha, { stage: "requested", request });
    expect(await calling.sessionSlots("2027-01")).toEqual({ taken: 0, per: 8 });
    const p = (await calling.getProspect(ids.Alpha, lead()))!;
    await calling.bookSession(p, { date: "2027-01-12", time: "15:00", request }, who.ada, []);
    expect(await calling.sessionSlots("2027-01")).toEqual({ taken: 1, per: 8 });
    const after = (await calling.getProspect(ids.Alpha, as("cal")))!;
    expect(after).toMatchObject({ stage: "booked", sessionDate: "2027-01-12", request: { status: "booked" } });
    const contact = (await sales.listContactsFull()).find((c) => c.id === after.contactId)!;
    expect(contact).toMatchObject({ stage: "discovery", nextDate: "2027-01-12" });
    expect(await getApplication(contact.applicationId!)).toMatchObject({ name: "Kemi Ade", company: "Alpha", status: "Booked", sessionDate: "2027-01-12", sessionTime: "15:00", source: "Cold outreach" });
    await sql.query(`update vs_applications set status = 'Held' where id = $1`, [contact.applicationId]);
    expect((await calling.getProspect(ids.Alpha, as("cal")))!.stage).toBe("held");
    await sales.updateContact(contact.id, { stage: "won" });
    expect((await calling.getProspect(ids.Alpha, as("cal")))!.stage).toBe("won");
  });

  it("puts uploaded messages on prospects already here, replacing a touch that's sent again", async () => {
    const m = (touch: number, body: string) => ({ touch, subject: "", body, channel: "" });
    expect(await calling.addMessages([{ name: "delta", messages: [m(2, "two"), m(1, "one")] }, { name: "Who?", messages: [m(1, "x")] }])).toEqual({ matched: 1, missing: ["Who?"] });
    await calling.addMessages([{ name: "Delta", messages: [m(1, "one again")] }]);
    const id = (await readAll(sql, [calling.prospectsRead(lead())]))[0].find((r) => r.name === "Delta")!.id;
    expect((await calling.getProspect(id, lead()))!.messages.map((x) => x.body)).toEqual(["one again", "two"]);
  });

  it("counts each caller's week, and shows a caller only their own", async () => {
    const [all] = await readAll(sql, [calling.callerWeekRead("2020-01-01", lead())]);
    expect(all.find((w) => w.name === "Cal Caller")).toMatchObject({ touches: 1, calls: 0 });
    expect(all.map((w) => w.name)).toContain("Dee Caller");
    const [own] = await readAll(sql, [calling.callerWeekRead("2020-01-01", as("cal"))]);
    expect(own.map((w) => w.name)).toEqual(["Cal Caller"]);
  });
});
