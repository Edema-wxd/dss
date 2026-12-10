import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, disconnect, isLocalUrl } from "../driver";

// Clients, contacts, contracts and timelines against a real Postgres.
// Needs TEST_DATABASE_URL (local, "test" in the name); it is wiped first.

const url = process.env.TEST_DATABASE_URL ?? "";
const usable = isLocalUrl(url) && /test/.test(new URL(url).pathname);

describe.skipIf(!usable)("clients, CRM and contracts in Postgres", () => {
  let sales: typeof import("./sales");
  let ada: { id: number; name: string; email: string };

  beforeAll(async () => {
    const sql = connect(url);
    await sql.query(`drop schema public cascade`);
    await sql.query(`create schema public`);
    process.env.DATABASE_URL = url;
    sales = await import("./sales");
    const { createUser, listUsers } = await import("../desk/auth");
    await createUser({ name: "Ada Owner", email: "ada@example.test", password: "a-long-password", roles: ["Owner"] });
    ada = (await listUsers())[0];
  });

  afterAll(() => disconnect());

  it("creates a client and edits only the fields given", async () => {
    const id = await sales.createClient({ name: "Acme", service: "AI Automation", fee: 500000, startDate: "2026-11-01", leadId: ada.id, links: { drive: "https://drive.test" } }, ada.id);
    await sales.updateClient(id, { health: "watch", endDate: "" });
    expect(await sales.getClient(id)).toMatchObject({ name: "Acme", fee: 500000, health: "watch", startDate: "2026-11-01", endDate: "", leadId: ada.id, links: { drive: "https://drive.test" } });
  });

  it("keeps a contact's tags, talents and money, and records a win", async () => {
    const id = await sales.createContact({ name: "Kemi", company: "Shop", tags: ["warm", "lagos"], value: 200000, stage: "new" }, ada.id);
    await sales.updateContact(id, { stage: "won", wonAt: "2026-11-19T10:00:00Z", talentIds: ["tal-1"] });
    expect(await sales.getContact(id)).toMatchObject({ name: "Kemi", tags: ["warm", "lagos"], value: 200000, stage: "won", wonAt: "2026-11-19T10:00:00Z", talentIds: ["tal-1"], kind: "sales" });
  });

  it("writes each record's timeline into the shared activity log", async () => {
    await sales.logActivity(ada, "client", "acme-1", "meeting", "Kick-off call");
    await sales.logActivity(ada, "contact", "c-1", "call", "Spoke on the phone");
    await sales.logActivity(ada, "contact", "c-1", "note", "Prefers WhatsApp");
    expect((await sales.timeline("client", "acme-1")).map((e) => [e.type, e.text, e.actor])).toEqual([["meeting", "Kick-off call", "Ada Owner"]]);
    expect(await sales.timeline("contact", "c-1")).toHaveLength(2);
    const touches = await sales.touchesSince("2026-01-01");
    expect(touches.get(ada.id)).toBe(1);
  });

  it("saves a contract and ends a client's contracts together", async () => {
    const id = await sales.saveContract(null, { kind: "client", clientId: "acme-1", start: "2026-01-01", end: "2026-12-31", value: 100, noticeDays: 45 }, ada.id);
    expect(await sales.getContract(id)).toMatchObject({ clientId: "acme-1", end: "2026-12-31", noticeDays: 45, value: 100, status: "active", history: [] });
    await sales.endClientContracts("acme-1");
    expect((await sales.getContract(id))!.status).toBe("ended");
  });

  it("stores the onboarding template", async () => {
    expect(await sales.getOnbTemplate()).toBeNull();
    await sales.saveOnbTemplate([{ t: "Welcome pack", day: 0, who: "point" }], ada.id);
    expect(await sales.getOnbTemplate()).toEqual([{ t: "Welcome pack", day: 0, who: "point" }]);
  });

  it("creates a record and its timeline line together, and deletes and logs in one statement", async () => {
    const id = await sales.createContact({ name: "Femi", company: "Ade Foods" }, ada.id, (cid) => [sales.activityStmt(ada, "contact", cid, "update", "Added as a sales lead")]);
    expect(await sales.getContact(id)).toMatchObject({ name: "Femi", company: "Ade Foods" });
    expect((await sales.timeline("contact", id)).map((e) => e.text)).toEqual(["Added as a sales lead"]);
    const gone = await sales.deleteWithActivity("hq_contacts", id, ada, "contact", "update", `'Deleted the contact ' || d.name`);
    expect(gone).toMatchObject({ id, name: "Femi" });
    expect(await sales.getContact(id)).toBeNull();
    expect((await sales.timeline("contact", id)).map((e) => [e.type, e.text, e.actor])).toEqual([
      ["update", "Deleted the contact Femi", "Ada Owner"],
      ["update", "Added as a sales lead", "Ada Owner"],
    ]);
    expect(await sales.deleteWithActivity("hq_contacts", id, ada, "contact", "update", `'Deleted the contact ' || d.name`)).toBeNull();
    expect(await sales.timeline("contact", id)).toHaveLength(2);
  });

  it("checks people ids without reading everyone", async () => {
    const { createUser, setUserActive } = await import("../desk/auth");
    const bo = await createUser({ name: "Bo Gone", email: "bo@example.test", password: "a-long-password", roles: ["Sales"] });
    await setUserActive(bo, false);
    const active = await sales.activePeople([String(ada.id), bo, "", null, "1.5", "nope"]);
    expect([...active]).toEqual([ada.id]);
    expect(sales.activePerson(String(ada.id), active)).toBe(ada.id);
    expect(sales.activePerson(bo, active)).toBeNull();
    expect(sales.activePerson("", active)).toBeNull();
  });

  it("adds tasks as createTask would, and finds an onboarding's done ones", async () => {
    const data = await import("./data");
    const { ids, stmt } = sales.newTasksStmt(
      [
        { title: "Kick-off: Acme", clientId: "acme-2", assigneeId: ada.id, due: "2026-12-01", estimate: 30 },
        { title: "Renewal decision: Acme", clientId: "acme-2", due: "2026-12-05", priority: "top", notes: "Ends soon", checklist: [{ t: "Decide", done: false }] },
      ],
      ada.id,
    );
    const viaCreate = await data.createTask({ title: "Kick-off: Acme", clientId: "acme-2", assigneeId: ada.id, due: "2026-12-01", estimate: 30 }, ada.id);
    const { connect, readOne } = await import("../driver");
    await connect(url).batch([stmt]);
    const strip = (t: Record<string, unknown>) => ({ ...t, id: "" });
    const [a, b, c] = await Promise.all([data.getTask(ids[0]), data.getTask(ids[1]), data.getTask(viaCreate)]);
    expect(strip(a!)).toEqual(strip(c!));
    expect(b).toMatchObject({ status: "todo", priority: "top", notes: "Ends soon", checklist: [{ t: "Decide", done: false }], assigneeId: null, createdBy: ada.id });
    await connect(url).query(`update hq_tasks set status = 'done' where id = $1`, [ids[0]]);
    const cid = await sales.createClient(
      { name: "Acme Two", onb: { steps: [{ t: "Kick-off", day: 0, who: "lead", taskId: ids[0], done: false }, { t: "Renewal", day: 3, who: "lead", taskId: ids[1], done: false }], status: "in_progress", startedAt: "" } },
      ada.id,
    );
    expect([...(await readOne(connect(url), sales.doneOnbTasksRead(cid)))]).toEqual([ids[0]]);
    expect(await sales.tickOnbStep(cid, 1, true, ada.id)).toBe(true);
    expect(await sales.tickOnbStep(cid, 2, true, ada.id)).toBe(false);
    expect(await sales.tickOnbStep(cid, -1, true, ada.id)).toBe(false);
    const steps = (await sales.getClient(cid))!.onb!.steps;
    expect(steps[0]).toEqual({ t: "Kick-off", day: 0, who: "lead", taskId: ids[0], done: false });
    expect(steps[1]).toMatchObject({ t: "Renewal", taskId: ids[1], done: true, doneBy: ada.id, doneAt: expect.stringMatching(/^\d{4}-/) });
    await sales.tickOnbStep(cid, 1, false, ada.id);
    expect((await sales.getClient(cid))!.onb!.steps[1]).toMatchObject({ done: false, doneBy: null, doneAt: null });
  });

  it("adds a client agreement for each live client that has none", async () => {
    const { connect } = await import("../driver");
    const live = await sales.createClient({ name: "Live Co", service: "Brand strategy", fee: 250000, currency: "USD", billing: "project", startDate: "2026-02-01", endDate: "2026-08-01", leadId: ada.id }, ada.id);
    await sales.createClient({ name: "Ended Co", status: "ended" }, ada.id);
    const blank = await sales.createClient({ name: "Blank Status Co" }, ada.id);
    await connect(url).query(`update hq_clients set status = '' where id = $1`, [blank]);
    const before = (await sales.listContracts()).length;
    const n = await sales.addMissingClientContracts(ada.id);
    const after = await sales.listContracts();
    expect(after.length - before).toBe(n);
    expect(after.find((k) => k.clientId === live)).toMatchObject({ kind: "client", status: "active", title: "Brand strategy", start: "2026-02-01", end: "2026-08-01", renewal: "manual", noticeDays: 30, value: 250000, currency: "USD", period: "total", ownerId: ada.id });
    expect(after.some((k) => k.clientId === blank)).toBe(true);
    expect(await sales.addMissingClientContracts(ada.id)).toBe(0);
  });
});
