import { SERVICES } from "./sales-model";
import { addDays, weekday } from "./work";

// The Calling Desk's rules, from the cold outreach tracker's Stage Guide: stages, the touch
// sequences and when each next touch falls due, what a call does to a prospect, and reading
// contact details. Pure, shared by server and browser.

/* ── Stages ──────────────────────────────────────────────────────────── */

export const PROSPECT_STAGES = [
  ["research", "Researching", "The contact or decision maker still needs confirming."],
  ["ready", "Ready to send", "The first message is written and waiting."],
  ["t1", "Touch 1 sent", "Round 1 sent: what we found. No links and no deck."],
  ["t2", "Touch 2 sent", "Round 1 follow-up sent."],
  ["t3", "Touch 3 sent", "Round 2 sent: the story they are not telling yet."],
  ["t4", "Touch 4 sent", "Round 2 follow-up sent."],
  ["t5", "Touch 5 sent", "Round 3 sent: why now."],
  ["t6", "Touch 6 sent", "Final follow-up sent. Six touches is the limit."],
  ["replied", "Replied", "They answered. Send the deck if it hasn't gone, and offer two Visibility Session times."],
  ["requested", "Session requested", "Waiting for the team to confirm a Visibility Session time."],
  ["booked", "Session booked", "A Visibility Session date is set."],
  ["held", "Session held", "Session done. A proposal goes out within two working days."],
  ["proposal", "Proposal sent", "The proposal is with them."],
  ["won", "Won", "Signed."],
  ["lost", "Lost", "They said no. Revisit in six months if it was timing or budget."],
  ["hold", "On hold", "Something has to be fixed first. See Fix before contact."],
  ["nurture", "Nurture", "Not now. One useful note a quarter, never a pitch."],
  ["dnc", "Do not contact", "Not a fit, or they asked us to stop. Nobody calls or writes."],
] as const;
export type ProspectStage = (typeof PROSPECT_STAGES)[number][0];

export const isProspectStage = (v: unknown): v is ProspectStage => PROSPECT_STAGES.some(([k]) => k === v);
export const stageLabel = (k: string) => PROSPECT_STAGES.find(([x]) => x === k)?.[1] ?? k;
export const stageNote = (k: string) => PROSPECT_STAGES.find(([x]) => x === k)?.[2] ?? "";

/** Stages someone can pick by hand. The rest follow from what happened: a touch, a reply, a session. */
export const PICK_STAGES: readonly ProspectStage[] = ["research", "ready", "hold", "nurture", "lost", "dnc"];
/** Nothing more goes out to these. */
export const CLOSED: readonly string[] = ["won", "lost", "dnc"];
/** They've answered: the sequence is over and they're in the CRM. */
export const ANSWERED: readonly string[] = ["replied", "requested", "booked", "held", "proposal", "won"];
/** Stages an unclaimed prospect can be picked up in. */
export const POOL: readonly string[] = ["research", "ready", "t1", "t2", "t3", "t4", "t5", "t6", "nurture"];

/**
 * Where a prospect really is. Once they're in the CRM, the team works them there and on the
 * Session Desk, so those decide the later stages and nobody enters them twice.
 */
export function stageNow(p: { stage: string; crmStage?: string | null; appStatus?: string | null }): string {
  if (p.stage === "dnc") return "dnc";
  if (p.crmStage === "won" || p.appStatus === "Won") return "won";
  if (p.crmStage === "lost" || p.appStatus === "Not a fit") return "lost";
  if (["proposal", "negotiating"].includes(p.crmStage ?? "") || p.appStatus === "Proposal sent") return "proposal";
  if (["Held", "Review sent"].includes(p.appStatus ?? "")) return "held";
  return p.stage;
}

/* ── Markets ─────────────────────────────────────────────────────────── */

/** Each list's market: its clock, its country code for local numbers, and the sequence it usually runs. */
export const MARKETS = [
  { key: "dubai", label: "Dubai", tz: "Asia/Dubai", code: "971", cadence: "three" },
  { key: "newyork", label: "New York", tz: "America/New_York", code: "1", cadence: "six" },
  { key: "sanfrancisco", label: "San Francisco", tz: "America/Los_Angeles", code: "1", cadence: "six" },
  { key: "london", label: "London", tz: "Europe/London", code: "44", cadence: "six" },
  { key: "lagos", label: "Lagos", tz: "Africa/Lagos", code: "234", cadence: "six" },
] as const satisfies readonly { key: string; label: string; tz: string; code: string; cadence: Cadence }[];
export type MarketKey = (typeof MARKETS)[number]["key"];
export const marketOf = (key: string) => MARKETS.find((m) => m.key === key) ?? MARKETS[MARKETS.length - 1];
export const isMarket = (v: unknown): v is MarketKey => MARKETS.some((m) => m.key === v);

/** The market a sheet's name points to, or Lagos. */
export function guessMarket(name: string): MarketKey {
  const n = name.toLowerCase();
  if (/dubai|uae|abu dhabi/.test(n)) return "dubai";
  if (/new york|\bny\b|nyc/.test(n)) return "newyork";
  if (/san francisco|\bsf\b|california|los angeles/.test(n)) return "sanfrancisco";
  if (/london|\buk\b/.test(n)) return "london";
  return "lagos";
}

/** The time there now, and whether it's a sensible hour to ring: 9am to 5pm, Monday to Friday. */
export function localTime(tz: string, now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const hour = Number(get("hour"));
  return { text: `${get("weekday")} ${get("hour")}:${get("minute")}`, open: hour >= 9 && hour < 17 && !["Sat", "Sun"].includes(get("weekday")) };
}

/* ── The touch sequences ─────────────────────────────────────────────── */

/**
 * six: three rounds by email, each a message and a short follow-up (New York, San Francisco).
 * dm: the lighter version for leads with no email: round 1, its follow-up, then round 3 as a DM.
 * three: Instagram or WhatsApp, then Nurture (Dubai).
 */
export type Cadence = "six" | "dm" | "three";
export const CADENCES = [
  ["six", "Six touches by email"],
  ["dm", "Three touches by DM, for leads with no email"],
  ["three", "Three touches by Instagram or WhatsApp"],
] as const;
export const isCadence = (v: unknown): v is Cadence => v === "six" || v === "dm" || v === "three";

const ORDER: Record<Cadence, readonly number[]> = { six: [1, 2, 3, 4, 5, 6], dm: [1, 2, 5], three: [1, 2, 3] };
export const touchesIn = (c: Cadence) => ORDER[c].length;

export const TOUCH_NAMES: Record<number, string> = {
  1: "First message: what we found",
  2: "Follow-up, two working days later",
  3: "Round 2: the story they're not telling",
  4: "Follow-up, two working days later",
  5: "Round 3: why now",
  6: "Final follow-up",
};

/** The touch to send next, or null when there isn't one: not ready yet, answered, or the sequence is done. */
export function nextTouch(stage: string, cadence: Cadence): number | null {
  if (stage === "ready") return 1;
  const m = /^t([1-6])$/.exec(stage);
  if (!m) return null;
  const at = ORDER[cadence].indexOf(Number(m[1]));
  // a cadence changed midway (a DM lead gave an email) carries on from the next number up
  return at >= 0 ? (ORDER[cadence][at + 1] ?? null) : (ORDER[cadence].find((n) => n > Number(m[1])) ?? null);
}

/** Where someone picks up after a hold: the touch they'd reached, so nobody gets a first message twice. */
export const resumeStage = (cadence: Cadence, touches: number): ProspectStage =>
  touches > 0 ? (`t${ORDER[cadence][Math.min(touches, ORDER[cadence].length) - 1]}` as ProspectStage) : "ready";

/** The stages someone can be moved to by hand from where they are. */
export function movesFrom(stage: string): ProspectStage[] {
  // once they've answered, or messages have gone out, the sequence can't be started over
  const only: readonly string[] | null = ANSWERED.includes(stage) ? ["nurture", "lost", "dnc"] : /^t[1-6]$/.test(stage) ? ["hold", "nurture", "lost", "dnc"] : null;
  return PICK_STAGES.filter((s) => s !== stage && (!only || only.includes(s)));
}

/** True once the last touch has gone and its wait is over: time to move them to Nurture. */
export const sequenceDone = (stage: string, cadence: Cadence) => /^t[1-6]$/.test(stage) && nextTouch(stage, cadence) === null;

/** `n` Mondays-to-Fridays after a date, as a spreadsheet's WORKDAY counts. */
export function addWorkdays(day: string, n: number) {
  let d = day;
  for (let left = n; left > 0; ) {
    d = addDays(d, 1);
    if (![0, 6].includes(weekday(d))) left--;
  }
  return d;
}

const nextTuesday = (day: string) => {
  let d = addDays(day, 1);
  while (weekday(d) !== 2) d = addDays(d, 1);
  return d;
};

/** Thanksgiving: the fourth Thursday of November. */
function thanksgiving(year: string) {
  let d = `${year}-11-22`;
  while (weekday(d) !== 4) d = addDays(d, 1);
  return d;
}

/** Nothing goes out from 21 December to 2 January, or to New York in Thanksgiving week: those move to the next Tuesday after. */
export function clearHolidays(day: string, market: string) {
  const [y, md] = [day.slice(0, 4), day.slice(5)];
  if (md >= "12-21") return nextTuesday(`${Number(y) + 1}-01-02`);
  if (md <= "01-02") return nextTuesday(`${y}-01-02`);
  if (market === "newyork") {
    const t = thanksgiving(y);
    if (day >= addDays(t, -3) && day <= addDays(t, 1)) return nextTuesday(addDays(t, 1));
  }
  return day;
}

/** The first day on or after `day` that messages go out: Tuesday to Thursday, outside the holidays. */
export function sendDay(day: string, market: string) {
  let d = clearHolidays(day, market);
  while (weekday(d) < 2 || weekday(d) > 4) d = clearHolidays(addDays(d, 1), market);
  return d;
}

/** When the next step falls due after touch `n` went out on `day`. */
export function dueAfterTouch(cadence: Cadence, n: number, day: string, market: string) {
  // the last touch: wait, then Nurture
  if (nextTouch(`t${n}`, cadence) === null) return addDays(day, cadence === "three" ? 21 : 28);
  if (cadence === "dm" && n === 2) return sendDay(addDays(addWorkdays(addDays(day, 14), 2), 21), market); // round 3's usual date
  if (n === 2) return sendDay(addDays(day, 14), market);
  if (n === 4) return sendDay(addDays(day, 21), market);
  return sendDay(addWorkdays(day, 2), market);
}

/** Nurture's next quarterly note. */
export const nurtureDate = (day: string, market: string) => clearHolidays(addDays(day, 91), market);

/** A date from an uploaded sheet: one already past, or in the holidays, moves to the next sending day. */
export const importedDate = (day: string, today: string, market: string) => (!day ? "" : day < today ? sendDay(today, market) : clearHolidays(day, market));

/* ── Messages ────────────────────────────────────────────────────────── */

/** A written message. `dm` marks round 3's shorter version for leads reached by DM. */
export type Message = { touch: number; subject: string; body: string; channel: string; dm?: boolean };

export function messageFor(messages: readonly Message[], touch: number, cadence: Cadence) {
  const mine = messages.filter((m) => m.touch === touch);
  return mine.find((m) => Boolean(m.dm) === (cadence === "dm")) ?? mine[0] ?? null;
}

export const CHANNELS = [
  ["email", "Email"],
  ["instagram", "Instagram"],
  ["whatsapp", "WhatsApp"],
  ["linkedin", "LinkedIn"],
  ["form", "Website form"],
  ["text", "Text message"],
] as const;
export type Channel = (typeof CHANNELS)[number][0];
export const isChannel = (v: unknown): v is Channel => CHANNELS.some(([k]) => k === v);

/** The channel a touch most likely goes by: what the message says, else the prospect's first channel, else what we have. */
export function guessChannel(p: { firstChannel: string; email: string; whatsapp: string; instagram: string }, message: Message | null): Channel {
  const find = (s: string): Channel | null => {
    const at = ([["email", /e-?mail/i], ["instagram", /instagram|\bdm\b/i], ["whatsapp", /whats ?app/i], ["linkedin", /linkedin/i], ["form", /\bform\b/i], ["text", /\btext\b/i]] as const)
      .map(([k, re]) => [k, s.search(re)] as const)
      .filter(([, i]) => i >= 0)
      .sort((a, b) => a[1] - b[1]);
    return at[0]?.[0] ?? null;
  };
  return find((message?.channel ?? "").replace(/\(.*?\)/g, "")) ?? find(p.firstChannel) ?? (p.email ? "email" : p.whatsapp ? "whatsapp" : p.instagram ? "instagram" : "email");
}

/* ── Calls ───────────────────────────────────────────────────────────── */

export const CALL_OUTCOMES = [
  ["noanswer", "No answer"],
  ["voicemail", "Left a voicemail"],
  ["callback", "Asked to call back"],
  ["spoke", "Spoke, no decision yet"],
  ["interested", "Interested"],
  ["notinterested", "Not interested"],
  ["wrong", "Wrong number"],
  ["dnc", "Asked not to be contacted"],
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number][0];
export const isOutcome = (v: unknown): v is CallOutcome => CALL_OUTCOMES.some(([k]) => k === v);

/** Unanswered calls in a row before the desk stops suggesting another. */
export const MAX_MISSES = 3;

export type CallPatch = { stage?: ProspectStage; nextDate?: string; callDate: string; misses: number; phoneBad?: boolean; outcome?: string };

/** What a call changes. `when` is the call-back date they gave. Stops the written sequence whenever they answer yes or no. */
export function afterCall(outcome: CallOutcome, p: { stage: string; misses: number; market: string }, today: string, when: string, reason: string): CallPatch {
  switch (outcome) {
    case "noanswer":
    case "voicemail": {
      const misses = p.misses + 1;
      return { misses, callDate: misses >= MAX_MISSES ? "" : clearHolidays(addWorkdays(today, 2), p.market) };
    }
    case "callback":
    case "spoke":
      return { misses: 0, callDate: when };
    case "interested":
      return { misses: 0, callDate: "", ...(ANSWERED.includes(p.stage) ? {} : { stage: "replied" as const, nextDate: addWorkdays(today, 1) }) };
    case "notinterested":
      return { misses: 0, callDate: "", stage: "lost", nextDate: "", outcome: reason };
    case "wrong":
      return { misses: 0, callDate: "", phoneBad: true };
    case "dnc":
      return { misses: 0, callDate: "", stage: "dnc", nextDate: "", outcome: reason || "Asked not to be contacted" };
  }
}

/* ── What to do next ─────────────────────────────────────────────────── */

export type StepInput = { stage: string; cadence: Cadence; nextAction: string; nextDate: string; callDate: string; deckPlan: string; phone: string; phoneBad: boolean };

/** The next step in words, for lists and the prospect's panel. */
export function nextStep(p: StepInput) {
  const n = nextTouch(p.stage, p.cadence);
  if (n) return `Send touch ${n}`;
  if (sequenceDone(p.stage, p.cadence)) return "No reply: move to Nurture";
  switch (p.stage) {
    case "research":
      return p.nextAction || "Confirm the contact and decision maker";
    case "hold":
      return p.nextAction || "Make the fix, then mark ready";
    case "nurture":
      return "Send a useful note, never a pitch";
    case "replied":
      return "Offer two Visibility Session times";
    case "requested":
      return "Waiting for the team to confirm";
    case "booked":
      return "Session booked";
    default:
      return "";
  }
}

/** The earlier of the call-back and the next written step. */
export const dueDate = (p: { stage: string; nextDate: string; callDate: string }) =>
  CLOSED.includes(p.stage) || ["booked", "held", "proposal", "requested"].includes(p.stage) ? "" : [p.nextDate, p.callDate].filter(Boolean).sort()[0] ?? "";

export const isDue = (p: { stage: string; nextDate: string; callDate: string }, today: string) => {
  const d = dueDate(p);
  return Boolean(d) && d <= today;
};

export const callable = (p: { stage: string; phone: string; phoneBad: boolean }) => Boolean(p.phone) && !p.phoneBad && !CLOSED.includes(p.stage);

export const DECK_PLANS = ["Send deck", "Send on reply only", "Hold: tweak first", "Do not send"] as const;
/** The deck goes with touch 2 when the plan says so, and never with the first message. */
export const deckWith = (touch: number, deckPlan: string) => touch === 2 && deckPlan === "Send deck";

/** Best first: due date, then tier A to E, then rank. */
export const byPriority = (a: { due: string; tier: string; rank: number | null }, b: { due: string; tier: string; rank: number | null }) =>
  (a.due || "9999").localeCompare(b.due || "9999") || (a.tier || "Z").localeCompare(b.tier || "Z") || (a.rank ?? 9999) - (b.rank ?? 9999);

/* ── Contact details ─────────────────────────────────────────────────── */

/** A number people can tap from anywhere: local numbers get the market's country code. */
export function toPhone(raw: string, code: string) {
  const d = raw.replace(/\D/g, "");
  if (d.length < 7) return "";
  if (raw.trim().startsWith("+")) return `+${d}`;
  if (d.startsWith("00")) return `+${d.slice(2)}`;
  if (code === "1") return d.length === 10 ? `+1${d}` : d.length === 11 && d[0] === "1" ? `+${d}` : d;
  if (d.startsWith(code) && d.length > 10) return `+${d}`;
  // 0xx numbers drop the zero; short ones such as 800 lines only work inside the country
  return d[0] === "0" ? `+${code}${d.slice(1)}` : d.length >= 9 && code !== "971" ? `+${code}${d}` : d.length === 9 ? `+${code}${d}` : d;
}

export type Reach = { email: string; phone: string; whatsapp: string; instagram: string };

/** Reads the tracker's one "Verified contact" cell, such as "info@shop.test; 056 000 0000; @shop". */
export function readContact(raw: string, code: string): Reach {
  const out: Reach = { email: "", phone: "", whatsapp: "", instagram: "" };
  for (const part of raw.split(/[;\n|]/)) {
    const email = /[^\s@,;:<>()]+@[^\s@,;:<>()]+\.[a-z]{2,}/i.exec(part)?.[0] ?? "";
    if (email && !out.email) out.email = email.replace(/\.$/, "");
    const rest = email ? part.replace(email, " ") : part;
    const handle = /(?:^|[\s(,:])@([a-z0-9._]+)/i.exec(rest)?.[1] ?? "";
    if (handle && !out.instagram) out.instagram = handle.replace(/\.$/, "");
    const number = /\+?\d[\d\s().-]{5,}\d/.exec(rest.replace(/@[a-z0-9._]+/gi, " "))?.[0] ?? "";
    const phone = number ? toPhone(number, code) : "";
    if (!phone) continue;
    if (/whats ?app/i.test(part) && !out.whatsapp) out.whatsapp = phone;
    if (!out.phone) out.phone = phone;
  }
  return out;
}

/** "Ada Obi (founder)" as a name and a role, for the CRM. Blank when nobody is confirmed yet. */
export function readPerson(raw: string): { name: string; role: string } {
  const m = /^([^(]*)(?:\(([^)]*)\))?/.exec(raw.trim());
  const name = (m?.[1] ?? "").trim();
  if (!name || /\b(principals?|founders?|owners?|leadership|manager|marketing|head of|unknown|unclear|unconfirmed|to confirm|to find|not found)\b|^n\/?a$/i.test(name)) return { name: "", role: "" };
  return { name, role: (m?.[2] ?? "").trim() };
}

/** The first DSS service named in the tracker's "Lead service" text, as the CRM lists them. */
export function readService(raw: string) {
  const s = raw.toLowerCase();
  const hit = SERVICES.map((name) => ({ name, at: s.indexOf(name.replace(/ \(.*\)$/, "").toLowerCase()) }))
    .filter((x) => x.at >= 0 && x.name !== "Other")
    .sort((a, b) => a.at - b.at)[0];
  return hit?.name ?? "";
}

/* ── Types shared with the browser ───────────────────────────────────── */

export type SessionRequest = { times: string; note: string; name: string; email: string; at: string; byId: number; by: string; status: "waiting" | "booked" | "declined"; reply?: string };

export type ProspectList = { id: string; name: string; market: MarketKey; cadence: Cadence };

/** A prospect as lists show it. The research and messages load when one is opened. */
export type ProspectRow = {
  id: string;
  listId: string;
  rank: number | null;
  name: string;
  area: string;
  type: string;
  score: number | null;
  tier: string;
  deckPlan: string;
  decisionMaker: string;
  firstChannel: string;
  email: string;
  phone: string;
  whatsapp: string;
  instagram: string;
  phoneBad: boolean;
  cadence: Cadence;
  /** where they really are, counting the CRM and the Session Desk */
  stage: string;
  nextAction: string;
  nextDate: string;
  callDate: string;
  firstTouch: string;
  lastTouch: string;
  touches: number;
  calls: number;
  misses: number;
  ownerId: number | null;
  contactId: string | null;
  sessionDate: string;
  request: SessionRequest | null;
};

export type Prospect = ProspectRow & {
  deckNote: string;
  why: string;
  fix: string;
  contact: string;
  service: string;
  opener: string;
  hook: string;
  slide: string;
  objection: string;
  answer: string;
  deckSent: string;
  notes: string;
  outcome: string;
  followers: number | null;
  messages: Message[];
};

/* ── Results ─────────────────────────────────────────────────────────── */

/** The tracker's Pipeline Summary: how many in each stage per list, and the reply rate. */
export function pipeline(rows: readonly { listId: string; stage: string; touches: number; calls: number; contactId: string | null }[], lists: readonly { id: string }[]) {
  const count = (list: string | null, stage: string) => rows.filter((r) => (list === null || r.listId === list) && r.stage === stage).length;
  const stages = PROSPECT_STAGES.map(([key, label]) => ({ key, label, all: count(null, key), by: lists.map((l) => count(l.id, key)) }));
  const contacted = rows.filter((r) => r.touches > 0 || r.calls > 0 || r.contactId).length;
  const replied = rows.filter((r) => r.contactId || ANSWERED.includes(r.stage)).length;
  return { stages, contacted, replied, rate: contacted ? Math.round((replied / contacted) * 100) : 0, total: rows.length };
}
