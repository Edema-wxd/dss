import { describe, expect, it } from "vitest";
import { PROTECTED_FIELDS, assertWritableColumns, withoutProtected } from "./protected-fields";
import { patchLeaveStmt } from "./leave";
import { assignments, patchRow } from "./sales";

describe("protected fields", () => {
  it("lists the fields no request may set", () => {
    for (const k of ["role", "roles", "isAdmin", "plan", "userId", "id", "active", "password", "createdBy"]) expect(PROTECTED_FIELDS).toContain(k);
  });

  it("strips them from a request body and keeps everything else", () => {
    const body = { name: "Bo", title: "Designer", role: "admin", roles: ["Owner"], isAdmin: true, plan: "pro", userId: 1, id: 9, active: true };
    expect(withoutProtected(body)).toEqual({ name: "Bo", title: "Designer" });
  });

  it("copes with a body that isn't an object", () => {
    expect(withoutProtected(null as unknown as Record<string, unknown>)).toEqual({});
  });

  it("refuses an update that would write a protected column", () => {
    expect(() => assertWritableColumns("hq_clients", ["name", "roles"])).toThrow(/roles/);
    expect(() => assertWritableColumns("hq_clients", ["name", "notes"])).not.toThrow();
  });

  it("patchRow never writes a protected column, even if a field map names one", async () => {
    await expect(patchRow("hq_clients", "c1", { roles: ["Owner"] }, { roles: ["roles", "text[]"] })).rejects.toThrow(/can't be set/);
  });

  it("patchRow ignores keys that aren't in the field map, inherited ones included", async () => {
    // nothing matches, so it returns before touching the database
    const body = JSON.parse('{"roles":["Owner"],"constructor":"x","__proto__":{"x":1},"toString":"y"}');
    await expect(patchRow("hq_clients", "c1", body, { name: ["name", "text"] })).resolves.toBeUndefined();
  });

  it("invoice and leave updates follow the same rules", () => {
    const extra = JSON.parse('{"id":"x","userId":1,"createdBy":1,"constructor":"x"}');
    const params: unknown[] = ["i1"];
    expect(assignments("hq_fin_invoices", { ...extra, notes: "Thanks" }, { notes: ["notes", "text"] }, params)).toEqual(["notes = $2::text"]);
    expect(params).toEqual(["i1", "Thanks"]);
    expect(() => assignments("hq_fin_invoices", { createdBy: 1 }, { createdBy: ["created_by", "bigint"] }, [])).toThrow(/can't be set/);
    expect(patchLeaveStmt("l1", extra)).toBeNull();
    expect(patchLeaveStmt("l1", { ...extra, reply: "No" })).toEqual(["update hq_leave set reply = $2::text, updated_at = now() where id = $1", ["l1", "No"]]);
  });
});
