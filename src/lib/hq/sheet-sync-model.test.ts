import { describe, expect, it } from "vitest";
import { buildPatch, byName, changeLine, diffRow, isNewRow, keyOf, missingForNew, norm, readDate } from "./sheet-sync-model";
import { TASK_STATUS } from "./work";

// Everyone and everything here is made up.

const lk = {
  people: [
    { id: 1, name: "Ada Owner" },
    { id: 2, name: "Bo Staff" },
    { id: 3, name: "Bo Other" },
  ],
  clients: [{ id: "c1", name: "Acme Test" }],
  talents: [{ id: "t1", name: "Tola Test" }],
  media: [{ id: "m1", name: "Radio Test" }],
};

describe("reading what people type in the sheet", () => {
  it("reads dates however Sheets or a person wrote them", () => {
    expect(readDate("2026-12-07")).toBe("2026-12-07");
    expect(readDate("7/12/2026")).toBe("2026-12-07");
    expect(readDate(46363)).toBe("2026-12-07"); // a date typed into Sheets, read unformatted
    expect(readDate("")).toBe("");
    expect(readDate("next week")).toBeNull();
  });

  it("treats the same value written differently as unchanged", () => {
    const date = { field: "due", kind: "date" } as const;
    expect(norm(date, 46363)).toBe(norm(date, "2026-12-07"));
    expect(norm({ kind: "ro", money: true }, "1,500,000")).toBe(norm({ kind: "ro", money: true }, 1500000));
  });

  it("matches names by full name, or a first name only one person has", () => {
    expect(byName(lk.people, "ada owner")?.id).toBe(1);
    expect(byName(lk.people, "Ada")?.id).toBe(1);
    expect(byName(lk.people, "Bo")).toBeUndefined(); // two Bos
    expect(keyOf(TASK_STATUS, "in progress")).toBe("doing");
    expect(keyOf(TASK_STATUS, "doing")).toBe("doing");
  });
});

describe("turning sheet cells into an HQ change", () => {
  it("maps a task's labels and names back to HQ's keys and ids", () => {
    const { patch, errors } = buildPatch("Tasks", { 1: "Send the deck", 2: "Bo Staff", 3: "2026-12-08", 4: "In progress", 5: "high", 6: "Acme Test" }, lk, null);
    expect(errors).toEqual([]);
    expect(patch).toEqual({ title: "Send the deck", assigneeId: 2, due: "2026-12-08", status: "doing", priority: "high", clientId: "c1" });
  });

  it("reports what it can't read instead of guessing", () => {
    const { patch, errors } = buildPatch("Tasks", { 2: "Nobody Here", 3: "soon", 4: "Maybe" }, lk, null);
    expect(patch).toEqual({});
    expect(errors).toHaveLength(3);
    expect(errors[0]).toMatch(/no team member called "Nobody Here"/);
  });

  it("reads a CRM stage for the kind it's in, and the relationship type for talent", () => {
    expect(buildPatch("CRM", { 3: "Talent relationships", 4: "Prospect", 7: "Brand partner" }, lk, { kind: "sales" }).patch).toMatchObject({ kind: "talent", relType: "Brand partner" });
    expect(buildPatch("CRM", { 4: "nonsense" }, lk, { kind: "sales" }).errors[0]).toMatch(/isn't a stage for DSS sales/);
  });

  it("reads talent goals, lists and audience, keeping a goal's dates", () => {
    const current = { goals: [{ t: "Grow to 50k", done: false, at: "2026-01-01" }] };
    const { patch } = buildPatch("Talent", { 6: "Brand pays talent", 8: "[done] Grow to 50k | Land a TV spot", 9: "food, travel", 15: "60%" }, lk, current);
    expect(patch).toEqual({
      payFlow: "direct",
      goals: [
        { t: "Grow to 50k", done: true, at: "2026-01-01" },
        { t: "Land a TV spot", done: false },
      ],
      interests: ["food", "travel"],
      "audience.female": 60,
    });
  });

  it("splits a client contact and finds a pitch's client", () => {
    expect(buildPatch("Clients", { 10: "Kemi Test (Brand lead)" }, lk, null).patch).toEqual({ contactName: "Kemi Test", contactRole: "Brand lead" });
    expect(buildPatch("Pitches", { 1: "Acme Test", 2: "Radio Test" }, lk, null).patch).toEqual({ forKey: "client:c1", outletId: "m1" });
    expect(buildPatch("Pitches", { 1: "Digital Savvy Studios" }, lk, null).patch).toEqual({ forKey: "dss" });
  });

  it("never takes money from the sheet", () => {
    // client fee and currency, a deal's amounts, a rate's price, a ledger amount
    expect(buildPatch("Clients", { 5: "999", 6: "USD" }, lk, null).patch).toEqual({});
    expect(buildPatch("Brand tracker", { 8: 1, 9: 2, 10: 3, 12: 20 }, lk, null).patch).toEqual({});
    expect(buildPatch("Rate cards", { 4: 50000 }, lk, null).patch).toEqual({});
    expect(buildPatch("Expenses", { 6: 75000, 2: "Laptop bag" }, lk, null).patch).toEqual({ description: "Laptop bag" });
  });
});

describe("who changed what since the last sync", () => {
  const base = ["t1", "Send the deck", "Bo Staff", "2026-12-08", "To do", "normal", "", "", ""];

  it("takes a sheet edit when HQ didn't change that cell", () => {
    const sheet = [...base];
    sheet[1] = "Send the new deck";
    expect(diffRow("Tasks", base, sheet, base)).toEqual({ apply: { 1: "Send the new deck" }, conflicts: [], readOnly: [] });
  });

  it("keeps HQ's value when both changed the same cell, and only that cell", () => {
    const sheet = [...base];
    const hq = [...base];
    sheet[1] = "Sheet title";
    hq[1] = "HQ title";
    sheet[7] = "A note from the sheet";
    const d = diffRow("Tasks", base, sheet, hq);
    expect(d.conflicts).toEqual([{ col: 1, sheet: "Sheet title", hq: "HQ title" }]);
    expect(d.apply).toEqual({ 7: "A note from the sheet" });
  });

  it("is quiet when both made the same change, or only HQ changed", () => {
    const both = [...base];
    both[3] = "2026-12-09";
    expect(diffRow("Tasks", base, both, both)).toEqual({ apply: {}, conflicts: [], readOnly: [] });
    expect(diffRow("Tasks", base, base, both)).toEqual({ apply: {}, conflicts: [], readOnly: [] });
  });

  it("puts back read-only cells and says so without showing the amount", () => {
    const row = ["c1", "Acme Test", "", "active", "On track", 500000, "NGN", "monthly", "", "", "", "", ""];
    const sheet = [...row];
    sheet[5] = 999;
    const d = diffRow("Clients", row, sheet, row);
    expect(d.readOnly).toHaveLength(1);
    expect(d.apply).toEqual({});
    const line = changeLine(["ID", "Name", "Service", "Status", "Health", "Fee"], d.readOnly[0], "readOnly");
    expect(line).toBe("Fee is read-only in the sheet, so it was put back");
    expect(line).not.toMatch(/999|500000/);
  });
});

describe("rows the sheet adds", () => {
  it("spots a new row by its blank id, only on tabs that allow it", () => {
    expect(isNewRow("Tasks", ["", "Book the venue"])).toBe(true);
    expect(isNewRow("Tasks", ["t9", "Book the venue"])).toBe(false);
    expect(isNewRow("Tasks", ["", "", ""])).toBe(false);
    expect(isNewRow("Income", ["", "2026-12-01", "Retainer"])).toBe(false);
    expect(isNewRow("Rate cards", ["", "Tola Test", "Instagram"])).toBe(false);
  });

  it("says what a new row still needs", () => {
    expect(missingForNew("Tasks", {})).toBe("a title");
    expect(missingForNew("Brand tracker", { talentId: "t1" })).toBe("a brand");
    expect(missingForNew("Clients", { name: "New Co" })).toBeNull();
  });
});
