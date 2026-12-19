import { describe, expect, it } from "vitest";
import { nameKey, readWorkbook } from "./prospect-sheet";
import { fakeXlsx as book, zip } from "./xlsx-fixture";
import { readXlsx, serialDate } from "./xlsx-read";

// Everything here is made up.

const SALONS = [
  ["Rank", "Salon", "Area", "Score /25", "Tier", "Deck plan", "Decision maker", "Verified contact", "Suggested opener (USD)", "Stage", "Next action date", "Days since last touch"],
  [1, "Made Up & Polished", "Marina", 18, "A: Reach now", "Send deck", "Ada Obi (founder)", "hi@polished.test", "USD 750/month", "Ready to send", 46344, null],
  [2, "Café Nails", "Downtown", 9, "E: Remove", "Do not send", "n/a", "050 000 0000", "n/a", "Do not contact", null, null],
  [null, null, null, null, null, null, null, null, null, null, null, null],
];
const ROUND2 = [
  ["Made-up salons: the sequence"],
  ["Some notes on how to use this tab."],
  [],
  ["No.", "Salon", "Deck plan", "Touch 2: follow-up (two working days after touch 1, on the other channel)", "Touch 3: round 2 (two weeks after touch 2)", "Touch 3 channel", "Last touch sent"],
  [1, "Made up and Polished".replace("and", "&"), "Send deck", "Hi Ada,\nFollowing up.", "Hi Ada, round two.", "WhatsApp", "No"],
  [2, "Nobody We Know", "Send deck", "Hello there.", null, null, "No"],
];

describe("reading an Excel file", () => {
  it("reads packed and unpacked files, hidden tabs and line breaks", async () => {
    for (const pack of [true, false]) {
      const sheets = await readXlsx(book({ "Dubai Salons": SALONS, "Round 2": ROUND2 }, pack));
      expect(sheets.map((s) => s.name)).toEqual(["Dubai Salons", "Round 2"]);
      expect(sheets[0].rows[1].slice(0, 4)).toEqual([1, "Made Up & Polished", "Marina", 18]);
      expect(sheets[1].rows[4][3]).toBe("Hi Ada,\nFollowing up.");
    }
  });
  it("says so when it isn't an Excel file", async () => {
    await expect(readXlsx(new TextEncoder().encode("name,phone\nA,1 and some more text here").buffer as ArrayBuffer)).rejects.toThrow("isn't an Excel file");
    await expect(readXlsx(zip({ "word/document.xml": "<w/>" }))).rejects.toThrow("isn't an Excel file");
  });
  it("turns date serials into dates", () => {
    expect(serialDate(46344)).toBe("2026-11-18");
    expect(serialDate("2027-01-05")).toBe("2027-01-05");
    expect(serialDate(12)).toBe("");
    expect(serialDate("soon")).toBe("");
  });
});

describe("finding prospects in a workbook", () => {
  it("reads lists by their headings, puts messages on the right prospect and skips other tabs", async () => {
    const wb = readWorkbook(await readXlsx(book({ "Dubai Salons": SALONS, "Round 2": ROUND2, Guide: [["How to use this"], ["Stage", "What it means"]] })));
    expect(wb.skipped).toEqual(["Guide"]);
    expect(wb.lists).toHaveLength(1);
    const [list] = wb.lists;
    expect(list).toMatchObject({ name: "Dubai Salons", market: "dubai", cadence: "three" });
    expect(list.rows).toHaveLength(2);
    expect(list.rows[0]).toMatchObject({ name: "Made Up & Polished", rank: 1, score: 18, stage: "ready", nextDate: "2026-11-18", opener: "USD 750/month", touches: 0 });
    expect(list.rows[0].messages).toEqual([
      { touch: 2, subject: "", body: "Hi Ada,\nFollowing up.", channel: "" },
      { touch: 3, subject: "", body: "Hi Ada, round two.", channel: "WhatsApp" },
    ]);
    // n/a is blank, not text to show a caller
    expect(list.rows[1]).toMatchObject({ stage: "dnc", decisionMaker: "", opener: "", messages: [] });
    expect(wb.messages.map((m) => m.name)).toEqual(["Nobody We Know"]);
  });
  it("reads the six-touch tab: subjects, bodies and the DM version", () => {
    const head = ["No.", "Studio", "Channel and address", "Subject (emails only)", "Touch 1: first message", "Touch 2: follow-up", "Touch 3 subject (round 2)", "Touch 3: round 2 email", "Round 3 DM version (only for DM leads)"];
    const wb = readWorkbook([{ name: "SF First Outreach", rows: [head, [1, "Studio Made Up", "Email to hi@studio.test", "a subject", "one", "two", "third subject", "three", "short"]] }]);
    expect(wb.messages[0].messages).toEqual([
      { touch: 1, subject: "a subject", body: "one", channel: "Email to hi@studio.test" },
      { touch: 2, subject: "", body: "two", channel: "" },
      { touch: 3, subject: "third subject", body: "three", channel: "" },
      { touch: 5, subject: "", body: "short", channel: "Instagram DM", dm: true },
    ]);
  });
  it("matches names whatever their accents, case and punctuation", () => {
    expect(nameKey("Café  Nails!")).toBe(nameKey("cafe nails"));
    expect(nameKey("صالون")).not.toBe("");
  });
});
