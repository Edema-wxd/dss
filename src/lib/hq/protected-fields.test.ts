import { describe, expect, it } from "vitest";
import { PROTECTED_FIELDS, assertWritableColumns, withoutProtected } from "./protected-fields";
import { patchRow } from "./sales";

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
});
