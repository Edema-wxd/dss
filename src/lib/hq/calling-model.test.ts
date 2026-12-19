import { describe, expect, it } from "vitest";
import {
  type CallOutcome,
  afterCall,
  byPriority,
  clearHolidays,
  deckWith,
  dueAfterTouch,
  dueDate,
  guessChannel,
  guessMarket,
  importedDate,
  localTime,
  messageFor,
  movesFrom,
  nextTouch,
  pipeline,
  readContact,
  readPerson,
  readService,
  resumeStage,
  sendDay,
  sequenceDone,
  stageNow,
  toPhone,
} from "./calling-model";

// The businesses and numbers here are made up.

describe("the touch sequences", () => {
  it("runs six touches by email, three by DM with round 3's last, and three for Dubai", () => {
    const run = (c: "six" | "dm" | "three") => {
      const out: number[] = [];
      for (let n = nextTouch("ready", c); n; n = nextTouch(`t${n}`, c)) out.push(n);
      return out;
    };
    expect(run("six")).toEqual([1, 2, 3, 4, 5, 6]);
    expect(run("dm")).toEqual([1, 2, 5]);
    expect(run("three")).toEqual([1, 2, 3]);
  });

  it("has nothing to send before the contact is confirmed, or after they answer", () => {
    for (const s of ["research", "hold", "replied", "requested", "nurture", "lost", "dnc"]) expect(nextTouch(s, "six")).toBeNull();
    expect(sequenceDone("t6", "six")).toBe(true);
    expect(sequenceDone("t3", "three")).toBe(true);
    expect(sequenceDone("t3", "six")).toBe(false);
    expect(sequenceDone("replied", "six")).toBe(false);
  });

  it("waits as the Stage Guide says, landing on a Tuesday to Thursday", () => {
    // Tuesday 2 February 2027
    expect(dueAfterTouch("six", 1, "2027-02-02", "newyork")).toBe("2027-02-04"); // two working days
    expect(dueAfterTouch("six", 2, "2027-02-04", "newyork")).toBe("2027-02-18"); // two weeks
    expect(dueAfterTouch("six", 4, "2027-02-23", "newyork")).toBe("2027-03-16"); // three weeks
    expect(dueAfterTouch("six", 6, "2027-03-18", "newyork")).toBe("2027-04-15"); // four weeks, then Nurture
    expect(dueAfterTouch("three", 3, "2027-02-23", "dubai")).toBe("2027-03-16"); // three weeks, then Nurture
    // sent on a Thursday, two working days is Monday, so it goes on Tuesday
    expect(dueAfterTouch("six", 1, "2027-02-04", "newyork")).toBe("2027-02-09");
    // the DM version skips to round 3's own date: two weeks, two working days, three weeks
    expect(dueAfterTouch("dm", 2, "2027-02-04", "sanfrancisco")).toBe("2027-03-16");
  });

  it("sends nothing over the holidays, or to New York in Thanksgiving week", () => {
    expect(sendDay("2026-12-19", "dubai")).toBe("2027-01-05");
    expect(clearHolidays("2026-12-21", "dubai")).toBe("2027-01-05");
    expect(clearHolidays("2027-01-02", "dubai")).toBe("2027-01-05");
    expect(clearHolidays("2026-12-20", "dubai")).toBe("2026-12-20");
    // a holiday ending midweek still waits for the next Tuesday
    expect(clearHolidays("2030-01-02", "lagos")).toBe("2030-01-08");
    expect(clearHolidays("2026-11-25", "newyork")).toBe("2026-12-01");
    expect(clearHolidays("2026-11-25", "sanfrancisco")).toBe("2026-11-25");
  });

  it("moves an uploaded date that's already past to the next sending day, and keeps a later one", () => {
    expect(importedDate("2026-11-18", "2026-12-19", "dubai")).toBe("2027-01-05");
    expect(importedDate("2027-01-13", "2026-12-19", "sanfrancisco")).toBe("2027-01-13");
    expect(importedDate("", "2026-12-19", "dubai")).toBe("");
  });

  it("picks up after a hold where it left off, and never starts over once messages have gone", () => {
    expect(resumeStage("six", 0)).toBe("ready");
    expect(resumeStage("six", 2)).toBe("t2");
    expect(resumeStage("dm", 3)).toBe("t5");
    expect(movesFrom("t2")).not.toContain("ready");
    expect(movesFrom("replied")).toEqual(["nurture", "lost", "dnc"]);
    expect(movesFrom("hold")).toContain("ready");
  });

  it("puts the deck with touch 2 only, and only when the plan says so", () => {
    expect(deckWith(1, "Send deck")).toBe(false);
    expect(deckWith(2, "Send deck")).toBe(true);
    expect(deckWith(2, "Send on reply only")).toBe(false);
  });
});

describe("messages", () => {
  const ms = [
    { touch: 5, subject: "a", body: "email", channel: "" },
    { touch: 5, subject: "", body: "dm", channel: "", dm: true },
  ];
  it("gives a DM lead round 3's DM version and everyone else the email", () => {
    expect(messageFor(ms, 5, "dm")?.body).toBe("dm");
    expect(messageFor(ms, 5, "six")?.body).toBe("email");
    expect(messageFor(ms, 1, "six")).toBeNull();
  });
  it("suggests the channel the message names first, ignoring what's in brackets", () => {
    const p = { firstChannel: "Instagram DM, then WhatsApp", email: "a@b.test", whatsapp: "", instagram: "" };
    expect(guessChannel(p, null)).toBe("instagram");
    expect(guessChannel(p, { touch: 3, subject: "", body: "x", channel: "WhatsApp +971 50 000 0000 (touch 1 was the Instagram DM)" })).toBe("whatsapp");
    expect(guessChannel({ ...p, firstChannel: "" }, null)).toBe("email");
  });
});

describe("calls", () => {
  const p = { stage: "t1", misses: 0, market: "newyork" };
  const call = (o: CallOutcome, over = {}, when = "", reason = "") => afterCall(o, { ...p, ...over }, "2027-02-02", when, reason);
  it("tries again two working days after no answer, and stops after three in a row", () => {
    expect(call("noanswer")).toEqual({ misses: 1, callDate: "2027-02-04" });
    expect(call("voicemail", { misses: 2 })).toEqual({ misses: 3, callDate: "" });
  });
  it("leaves the written sequence alone unless they give an answer", () => {
    for (const o of ["noanswer", "voicemail", "callback", "spoke", "wrong"] as const) expect(call(o, {}, "2027-02-09").stage).toBeUndefined();
    expect(call("interested")).toMatchObject({ stage: "replied", nextDate: "2027-02-03" });
    expect(call("notinterested", {}, "", "No budget")).toMatchObject({ stage: "lost", nextDate: "", outcome: "No budget" });
    expect(call("dnc")).toMatchObject({ stage: "dnc", nextDate: "", callDate: "" });
  });
  it("doesn't move someone back who has already replied", () => {
    expect(call("interested", { stage: "requested" }).stage).toBeUndefined();
  });
});

describe("where a prospect stands", () => {
  it("follows the CRM and the Session Desk once they're there", () => {
    expect(stageNow({ stage: "replied" })).toBe("replied");
    expect(stageNow({ stage: "booked", appStatus: "Held" })).toBe("held");
    expect(stageNow({ stage: "booked", crmStage: "proposal", appStatus: "Held" })).toBe("proposal");
    expect(stageNow({ stage: "replied", crmStage: "won" })).toBe("won");
    expect(stageNow({ stage: "dnc", crmStage: "won" })).toBe("dnc");
  });
  it("is due on the earlier of the call and the message, and never once closed", () => {
    expect(dueDate({ stage: "t1", nextDate: "2027-02-09", callDate: "2027-02-04" })).toBe("2027-02-04");
    expect(dueDate({ stage: "dnc", nextDate: "2027-02-09", callDate: "" })).toBe("");
    expect(dueDate({ stage: "ready", nextDate: "", callDate: "" })).toBe("");
  });
  it("puts the earliest due first, then the best tier, then rank", () => {
    const rows = [
      { due: "", tier: "A", rank: 1 },
      { due: "2027-01-05", tier: "B: Worth a call", rank: 2 },
      { due: "2027-01-05", tier: "A: Reach now", rank: 9 },
      { due: "2027-01-05", tier: "A: Reach now", rank: 3 },
    ];
    expect([...rows].sort(byPriority).map((r) => r.rank)).toEqual([3, 9, 2, 1]);
  });
  it("counts the pipeline per list, and the reply rate", () => {
    const row = (listId: string, stage: string, touches = 0, contactId: string | null = null) => ({ listId, stage, touches, calls: 0, contactId });
    const r = pipeline([row("a", "ready"), row("a", "t2", 2), row("b", "replied", 1, "c1"), row("b", "lost", 1), row("b", "t1", 1)], [{ id: "a" }, { id: "b" }]);
    expect(r).toMatchObject({ contacted: 4, replied: 1, rate: 25, total: 5 });
    expect(r.stages.find((s) => s.key === "t2")).toMatchObject({ all: 1, by: [1, 0] });
  });
});

describe("contact details", () => {
  it("makes numbers that can be tapped from anywhere", () => {
    expect(toPhone("050 000 0000", "971")).toBe("+971500000000");
    expect(toPhone("+971 50 000 0000", "971")).toBe("+971500000000");
    expect(toPhone("212 555 0100", "1")).toBe("+12125550100");
    expect(toPhone("0800 000 0000", "234")).toBe("+2348000000000");
    expect(toPhone("800 00000", "971")).toBe("80000000"); // only works inside the country
    expect(toPhone("12", "1")).toBe("");
  });
  it("reads the tracker's one contact cell", () => {
    expect(readContact("info@salon.test; press line 050 000 0000", "971")).toEqual({ email: "info@salon.test", phone: "+971500000000", whatsapp: "", instagram: "" });
    expect(readContact("@madeupsalon; WhatsApp +971 50 000 0001", "971")).toEqual({ email: "", phone: "+971500000001", whatsapp: "+971500000001", instagram: "madeupsalon" });
    expect(readContact("hi@studio.test; 212 555 0100; @studio.made.up", "1")).toEqual({ email: "hi@studio.test", phone: "+12125550100", whatsapp: "", instagram: "studio.made.up" });
    expect(readContact("Contact form only", "1")).toEqual({ email: "", phone: "", whatsapp: "", instagram: "" });
  });
  it("reads a person only when there's a name", () => {
    expect(readPerson("Ada Obi (founder)")).toEqual({ name: "Ada Obi", role: "founder" });
    for (const s of ["Owner (name to confirm)", "Head of marketing (to find)", "Two principals", "n/a", ""]) expect(readPerson(s).name).toBe("");
  });
  it("finds the first service named", () => {
    expect(readService("Web Design and Development with booking, inside a 90-Day Visibility Sprint; The Spotlight")).toBe("Web Design and Development");
    expect(readService("Something else")).toBe("");
  });
  it("guesses the market from a tab's name, and knows its clock", () => {
    expect(guessMarket("Dubai Nail Salons")).toBe("dubai");
    expect(guessMarket("San Francisco Interior Design")).toBe("sanfrancisco");
    expect(guessMarket("Leads")).toBe("lagos");
    const noonUtc = new Date("2027-02-02T15:00:00Z"); // a Tuesday
    expect(localTime("America/New_York", noonUtc)).toEqual({ text: "Tue 10:00", open: true });
    expect(localTime("America/Los_Angeles", noonUtc).open).toBe(false);
    expect(localTime("Asia/Dubai", new Date("2027-02-06T08:00:00Z")).open).toBe(false); // Saturday
  });
});
