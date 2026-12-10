import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Sql, connect, disconnect, isLocalUrl, readAll } from "../driver";

// The Session Desk's reads and writes against a real Postgres. Needs TEST_DATABASE_URL (local,
// "test" in the name); it is wiped first. Everyone here is made up.

const url = process.env.TEST_DATABASE_URL ?? "";
const usable = isLocalUrl(url) && /test/.test(new URL(url).pathname);

describe.skipIf(!usable)("the Session Desk in Postgres", () => {
  let sql: Sql;
  let desk: typeof import("./db");

  const app = (id: string, over: Record<string, unknown> = {}) => ({
    id, name: "Tolu Founder", role: "CEO", company: "Bright Co", site: "https://bright.test", email: "tolu@bright.test", whatsapp: "2348000000000",
    moment: "Launching in March", when: "This month", budget: "1.5m-3m", decider: "Me", worth: "Need clarity", route: "fit", source: "website",
    consent: true, status: "New", owner: "Ada", ...over,
  });
  const edit = (over: Record<string, string> = {}) => ({
    status: "New", owner: "Ada", sessionDate: "", sessionTime: "", firstReply: "", reviewLink: "", outcome: "", dealValue: "", followUp: "", notes: "", ...over,
  });

  beforeAll(async () => {
    sql = connect(url);
    await sql.query(`drop schema public cascade`);
    await sql.query(`create schema public`);
    process.env.DATABASE_URL = url;
    desk = await import("./db");
  });

  afterAll(() => disconnect());

  it("saves an application with its lead's applied tick in one batch", async () => {
    const leadId = await desk.insertLead({ name: "Tolu", email: "TOLU@bright.test", moment: "", source: "website" });
    await (await desk.db()).batch([desk.insertApplicationStmt(app("VS-1")), desk.markLeadAppliedStmt("tolu@bright.test")]);
    const { data } = await (await import("../driver")).readOne(await desk.db(), desk.deskRead);
    expect(data.apps.map((a) => a.id)).toEqual(["VS-1"]);
    expect(data.leads.find((l) => Number(l.id) === leadId)).toMatchObject({ applied: true });
  });

  it("returns the application as it was and as it is from the save, and refuses a stale version", async () => {
    const before = (await desk.getApplication("VS-1"))!;
    const saved = await desk.updateApplication("VS-1", edit({ status: "Booked", sessionDate: "2026-12-14", notes: "Call booked" }), before.version);
    expect(saved!.before).toEqual(before);
    expect(saved!.after).toEqual(await desk.getApplication("VS-1"));
    expect(saved!.after).toMatchObject({ status: "Booked", sessionDate: "2026-12-14", notes: "Call booked", consent: true, score: "" });
    expect(await desk.updateApplication("VS-1", edit(), before.version)).toBeNull();
    expect(await desk.updateApplication("VS-404", edit(), before.version)).toBeNull();
  });

  it("works out the website's settings from two columns, as the whole desk does", async () => {
    await desk.insertApplication(app("VS-2", { status: "Won" }));
    await sql.query(`update vs_applications set session_date = current_date where id = 'VS-2'`);
    await desk.saveSettings({ sessions_per_month: "4", client_slots_total: "3" }, "Ada");
    const [{ data, synced }, settings] = await readAll(await desk.db(), [desk.deskRead, desk.settingsRead]);
    expect(settings).toEqual(data.settings);
    expect(settings.sessions_remaining).toBe("2");
    expect(settings.client_slots_left).toBe("2");
    expect(await desk.publicSettings()).toMatchObject({ sessions_remaining: 2, client_slots_left: 2 });
    expect(synced).toBeNull();
    await sql.query(`insert into vs_settings (key, value) values ('sheet_last_sync', $1)`, [JSON.stringify({ at: "2026-12-01T06:00:00Z", ok: true, detail: "1 copied" })]);
    expect((await (await import("../driver")).readOne(await desk.db(), desk.deskRead)).synced).toEqual({ at: "2026-12-01T06:00:00Z", ok: true, detail: "1 copied" });
  });

  it("returns what it deleted or ticked", async () => {
    const leadId = await desk.insertLead({ name: "Kemi", email: "kemi@shop.test", moment: "", source: "website" });
    expect(await desk.setLeadFlag(leadId, "email1", true)).toBe("Kemi");
    expect(await desk.setLeadFlag(9999, "email1", true)).toBe("");
    expect(await desk.deleteLead(leadId)).toBe("Kemi");
    expect(await desk.deleteLead(leadId)).toBe("");
    const before = await desk.getApplication("VS-2");
    expect(await desk.deleteApplication("VS-2")).toEqual(before);
    expect(await desk.deleteApplication("VS-2")).toBeNull();
  });
});
