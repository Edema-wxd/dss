"use server";

import { refresh } from "next/cache";
import type { ActionResult } from "@/app/savvy-hq/actions";
import { type DeskUser, listUsers, requireModule } from "@/lib/desk/auth";
import { scheduleMirror } from "@/lib/desk/sheets";
import { canUse, leadsCalling } from "@/lib/hq/access";
import * as calling from "@/lib/hq/calling";
import {
  ANSWERED,
  CALL_OUTCOMES,
  CHANNELS,
  CLOSED,
  DECK_PLANS,
  type Message,
  PICK_STAGES,
  POOL,
  type Prospect,
  type SessionRequest,
  addWorkdays,
  afterCall,
  callable,
  dueAfterTouch,
  importedDate,
  isCadence,
  isChannel,
  isMarket,
  isOutcome,
  isProspectStage,
  movesFrom,
  marketOf,
  nextTouch,
  nurtureDate,
  resumeStage,
  sendDay,
  stageLabel,
  toPhone,
} from "@/lib/hq/calling-model";
import { type Stmt, type TimelineEntry, timeline } from "@/lib/hq/sales";
import { label } from "@/lib/hq/sales-model";
import { lagosToday, longDate } from "@/lib/hq/work";

// Everything the Calling Desk changes. Each action checks the role, then that the prospect is one
// this person may work: a lead works any of them, a Cold Caller only the ones they hold.

const fail = (error: string): ActionResult => ({ ok: false, error });
const text = (v: unknown, max = 300) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max).trim() : "");
const date = (v: unknown) => {
  const s = String(v ?? "");
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`)) ? s : "";
};
const whole = (v: unknown, max = 1e9) => {
  const n = v === null || v === "" || v === undefined ? NaN : Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= max ? n : null;
};
const GONE = "That prospect isn't here any more. Someone may have taken it.";

const viewerOf = (u: DeskUser): calling.Viewer => ({ id: u.id, lead: leadsCalling(u.roles) });

/** The prospect, when this person may change it. */
async function working(id: string) {
  const user = await requireModule("calling");
  const viewer = viewerOf(user);
  const p = await calling.getProspect(text(id, 60), viewer);
  if (!p) return { error: GONE } as const;
  if (!viewer.lead && p.ownerId !== user.id) return { error: "Take this prospect first, so nobody else contacts them." } as const;
  return { user, p, lead: viewer.lead, today: lagosToday() } as const;
}

async function leading() {
  const user = await requireModule("calling");
  return leadsCalling(user.roles) ? user : null;
}
const LEADS_ONLY = "Only an Owner, Admin or Sales person can do that.";

const done = (message: string): ActionResult => {
  refresh();
  return { ok: true, message };
};

/* ── Opening and taking prospects ────────────────────────────────────── */

export async function openProspect(id: string): Promise<{ p: calling.LoadedProspect; history: TimelineEntry[] } | null> {
  const user = await requireModule("calling");
  const p = await calling.getProspect(text(id, 60), viewerOf(user));
  return p ? { p, history: await timeline("prospect", p.id) } : null;
}

export async function takeNext(listId: string): Promise<ActionResult & { id?: string }> {
  const user = await requireModule("calling");
  const id = await calling.claimNext(user, text(listId, 60) || null);
  if (!id) return fail("Nobody is waiting in the pool right now.");
  refresh();
  return { ok: true, message: "They're yours.", id };
}

export async function take(id: string): Promise<ActionResult> {
  const user = await requireModule("calling");
  return (await calling.claim(text(id, 60), user)) ? done("They're yours.") : fail("Someone else just took this one.");
}

export async function putBack(id: string): Promise<ActionResult> {
  const w = await working(id);
  if ("error" in w) return fail(w.error!);
  if (!POOL.includes(w.p.stage)) return fail("Only prospects still being contacted can go back to the pool.");
  await calling.saveProspect(w.p.id, {}, [calling.assignStmt(w.p.id, null), calling.logStmt(w.user, w.p.id, "update", "Put back in the pool")]);
  return done("Back in the pool.");
}

export async function assign(id: string, userId: string): Promise<ActionResult> {
  const user = await leading();
  if (!user) return fail(LEADS_ONLY);
  const p = await calling.getProspect(text(id, 60), { id: user.id, lead: true });
  if (!p) return fail(GONE);
  const to = userId ? (await listUsers()).find((u) => u.active && u.id === Number(userId) && canUse(u.roles, "calling")) : null;
  if (userId && !to) return fail("That person can't open the Calling Desk.");
  await calling.saveProspect(p.id, {}, [
    calling.assignStmt(p.id, to?.id ?? null),
    calling.logStmt(user, p.id, "update", to ? `Given to ${to.name}` : "Put back in the pool"),
    ...(to ? [calling.tellStmt(to.id, `New prospect: ${p.name}`, `${user.name.split(" ")[0]} gave you ${p.name} to contact.`, user.id)] : []),
  ]);
  return done(to ? `Given to ${to.name.split(" ")[0]}.` : "Back in the pool.");
}

/* ── Touches, calls and replies ──────────────────────────────────────── */

export async function sendTouch(id: string, input: { touch: number; channel: string; deck: boolean }): Promise<ActionResult> {
  const w = await working(id);
  if ("error" in w) return fail(w.error!);
  const { p, user, today } = w;
  const n = nextTouch(p.stage, p.cadence);
  if (!n || n !== Number(input.touch)) return fail("That touch is already marked, or isn't next. Reopen the prospect to see where they are.");
  const channel = isChannel(input.channel) ? input.channel : "email";
  const deck = Boolean(input.deck);
  if (deck && n === 1) return fail("The first message never carries the deck.");
  if (deck && p.deckPlan !== "Send deck") return fail(`The deck plan for them is "${p.deckPlan || "not set"}", so the deck can't go with this touch.`);
  const next = dueAfterTouch(p.cadence, n, today, p.market);
  const type = channel === "email" || channel === "whatsapp" ? channel : "message";
  const log = calling.logStmt(user, p.id, type, `Touch ${n} sent by ${label(CHANNELS, channel)}${deck ? ", with the deck" : ""}`);
  if (!(await calling.recordTouch(p.id, p.stage, n, today, next, deck, log))) return fail("That touch was already marked.");
  return done(`Touch ${n} marked. Next step ${longDate(next)}.`);
}

/** They answered: into the CRM as a lead, and the sequence stops. */
async function replied(w: { user: DeskUser; p: calling.LoadedProspect; today: string }, line: Stmt, patch: calling.ProspectPatch, also: Stmt[] = []) {
  const { user, p, today } = w;
  const next = addWorkdays(today, 1);
  // whoever has the CRM keeps the lead; a Cold Caller's goes in unassigned for the team to pick up
  const owner = canUse(user.ownRoles ?? user.roles, "crm") ? user.id : null;
  await calling.saveProspect(p.id, { stage: "replied", nextDate: next, callDate: "", nextAction: "", ...patch }, [
    line,
    ...also,
    ...calling.toCrmStmts(p, p.listName, user, owner, today, next),
    await calling.tellLeadsStmt(`${p.name} replied`, `${user.name.split(" ")[0]} got an answer from ${p.name}. They're now a lead in the CRM${owner ? "" : ", with nobody assigned yet"}.`, user.id),
  ]);
}

export async function markReplied(id: string, note: string): Promise<ActionResult> {
  const w = await working(id);
  if ("error" in w) return fail(w.error!);
  if (ANSWERED.includes(w.p.stage)) return fail("They're already marked as replied.");
  if (w.p.stage === "dnc") return fail("They're marked Do not contact.");
  await replied(w, calling.logStmt(w.user, w.p.id, "reply", `Replied${text(note, 900) ? `: ${text(note, 900)}` : ""}`), {});
  return done("Marked as replied, and added to the CRM.");
}

export async function logCall(id: string, input: { outcome: string; note?: string; when?: string }): Promise<ActionResult> {
  const w = await working(id);
  if ("error" in w) return fail(w.error!);
  const { p, user, today } = w;
  const outcome = input.outcome;
  if (!isOutcome(outcome)) return fail("Choose how the call went.");
  if (!callable(p)) return fail(p.phoneBad ? "This number is marked wrong. Add the right one first." : "There's no number to call, or they're closed.");
  const note = text(input.note, 900);
  const when = date(input.when);
  if (outcome === "callback" && (!when || when < today)) return fail("Pick the day they asked you to call back.");
  if (when && when < today) return fail("Pick today or a later day to call back.");
  if (outcome === "notinterested" && !note) return fail("Add why they said no, so we know whether to come back.");
  const { stage, nextDate, outcome: why, ...rest } = afterCall(outcome, p, today, when, note);
  const line = calling.logStmt(user, p.id, "call", `Called: ${label(CALL_OUTCOMES, outcome).toLowerCase()}${when ? `, ring again ${longDate(when)}` : ""}${note ? `. ${note}` : ""}`);
  const count = calling.countCallStmt(p.id, today);
  if (stage === "replied") {
    await replied(w, line, { misses: 0 }, [count, calling.logStmt(user, p.id, "reply", "Interested on the phone")]);
    return done("Logged, and added to the CRM.");
  }
  await calling.saveProspect(p.id, { ...rest, ...(stage ? { stage, nextDate: nextDate ?? "", nextAction: "" } : {}), ...(why !== undefined ? { outcome: why } : {}) }, [
    count,
    line,
    ...(stage && p.contactId ? [calling.crmLostStmt(p.contactId)] : []),
  ]);
  if (outcome === "noanswer" || outcome === "voicemail") return done(rest.callDate ? `Logged. Try again ${longDate(rest.callDate)}.` : "Logged. That's three unanswered calls, so stick to messages.");
  return done("Call logged.");
}

/** Moves someone by hand: ready once the contact is confirmed, on hold, Nurture, lost, or do not contact. */
export async function setStage(id: string, stage: string, reason: string): Promise<ActionResult> {
  const w = await working(id);
  if ("error" in w) return fail(w.error!);
  const { p, user, today, lead } = w;
  if (!isProspectStage(stage) || !PICK_STAGES.includes(stage)) return fail("That stage follows from what happens, so it can't be picked.");
  if (stage === p.stage) return fail(`They're already at ${stageLabel(stage)}.`);
  if (p.stage === "dnc" && !lead) return fail("Only an Owner, Admin or Sales person can reopen someone marked Do not contact.");
  if (!movesFrom(p.stage).includes(stage)) return fail("Messages have already gone to them, so the sequence can't start again.");
  const why = text(reason, 500);
  if ((stage === "lost" || stage === "dnc" || stage === "hold") && !why) return fail("Add the reason.");
  const nextDate = stage === "ready" ? sendDay(today, p.market) : stage === "nurture" ? nurtureDate(today, p.market) : stage === "research" ? today : "";
  // after a hold they carry on from the touch they'd reached; from Nurture or lost it's a fresh start
  const resumes = stage === "ready" && (p.stage === "hold" || p.stage === "research");
  const to = resumes ? resumeStage(p.cadence, p.touches) : stage;
  await calling.saveProspect(
    p.id,
    { stage: to, ...(stage === "ready" && !resumes ? { touches: 0 } : {}), nextDate, callDate: "", nextAction: stage === "hold" ? why : "", ...(stage === "lost" || stage === "dnc" ? { outcome: why } : {}) },
    [
      calling.logStmt(user, p.id, "stage", `Moved to ${stageLabel(to)}${why ? `: ${why}` : ""}`),
      ...(p.contactId && (stage === "lost" || stage === "dnc") ? [calling.crmLostStmt(p.contactId)] : []),
    ],
  );
  return done(`Moved to ${stageLabel(to)}.`);
}

export async function markDeckSent(id: string): Promise<ActionResult> {
  const w = await working(id);
  if ("error" in w) return fail(w.error!);
  if (!["Send deck", "Send on reply only"].includes(w.p.deckPlan)) return fail(`The deck plan for them is "${w.p.deckPlan || "not set"}".`);
  if (!ANSWERED.includes(w.p.stage)) return fail("Before they reply, the deck goes with touch 2.");
  await calling.saveProspect(w.p.id, { deckSent: w.today }, [calling.logStmt(w.user, w.p.id, "update", "Deck sent")]);
  return done("Deck marked as sent.");
}

export async function addNote(id: string, note: string): Promise<ActionResult> {
  const w = await working(id);
  if ("error" in w) return fail(w.error!);
  const t = text(note, 900);
  if (!t) return fail("Write the note first.");
  await calling.saveProspect(w.p.id, {}, [calling.logStmt(w.user, w.p.id, "note", t)]);
  return done("Note added.");
}

/* ── Details ─────────────────────────────────────────────────────────── */

export async function saveDetails(id: string, input: Record<string, unknown>): Promise<ActionResult> {
  const w = await working(id);
  if ("error" in w) return fail(w.error!);
  const { p, user, lead } = w;
  const has = (k: string) => k in input;
  const patch: calling.ProspectPatch = {};
  if (has("decisionMaker")) patch.decisionMaker = text(input.decisionMaker, 200);
  if (has("firstChannel")) patch.firstChannel = text(input.firstChannel, 100);
  if (has("instagram")) patch.instagram = text(input.instagram, 80).replace(/^.*instagram\.com\//i, "").replace(/^@/, "").replace(/[/?].*$/, "");
  if (has("notes")) patch.notes = text(input.notes, 5000);
  if (has("followers")) patch.followers = whole(input.followers);
  if (has("nextDate") && !CLOSED.includes(p.stage)) patch.nextDate = date(input.nextDate);
  if (has("callDate") && !CLOSED.includes(p.stage)) patch.callDate = date(input.callDate);
  if (has("email")) {
    const email = text(input.email, 200);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail("That email doesn't look right.");
    patch.email = email;
    // a lead with no email runs the short DM sequence; an email address puts them on the full one
    if (p.listCadence === "six" && email && p.cadence === "dm") patch.cadence = "six";
  }
  for (const k of ["phone", "whatsapp"] as const)
    if (has(k)) {
      const raw = text(input[k], 40);
      const number = toPhone(raw, marketOf(p.market).code);
      if (raw && !number) return fail("That number is too short.");
      patch[k] = number;
    }
  if (patch.phone !== undefined && patch.phone !== p.phone) Object.assign(patch, { phoneBad: false, misses: 0 });
  if (lead) {
    for (const k of ["fix", "hook", "objection", "answer"] as const) if (has(k)) patch[k] = text(input[k], 2000);
    if (has("deckPlan")) patch.deckPlan = (DECK_PLANS as readonly string[]).includes(String(input.deckPlan)) ? String(input.deckPlan) : "";
  }
  const changed = (Object.keys(patch) as (keyof typeof patch)[]).filter((k) => k !== "misses" && k !== "phoneBad" && String(patch[k] ?? "") !== String(p[k as keyof Prospect] ?? ""));
  if (!changed.length) return { ok: true, message: "Nothing to save." };
  await calling.saveProspect(p.id, patch, [calling.logStmt(user, p.id, "update", "Updated their details")]);
  return done(patch.cadence ? "Saved. With an email, they're now on the six-touch sequence." : "Saved.");
}

function cleanMessage(v: unknown): Message | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Record<string, unknown>;
  const touch = whole(m.touch, 6);
  const body = text(m.body, 4000);
  if (!touch || !body) return null;
  return { touch, subject: text(m.subject, 300), body, channel: text(m.channel, 300), ...(m.dm === true ? { dm: true } : {}) };
}

/** Writes or rewrites one touch's message. Leads only, so the wording stays the studio's. */
export async function saveMessage(id: string, input: Message): Promise<ActionResult> {
  const user = await leading();
  if (!user) return fail(LEADS_ONLY);
  const p = await calling.getProspect(text(id, 60), { id: user.id, lead: true });
  const m = cleanMessage(input);
  if (!p) return fail(GONE);
  if (!m) return fail("Write the message first.");
  const rest = p.messages.filter((x) => x.touch !== m.touch || Boolean(x.dm) !== Boolean(m.dm));
  await calling.saveProspect(p.id, { messages: [...rest, m].sort((a, b) => a.touch - b.touch) }, [calling.logStmt(user, p.id, "update", `Wrote the touch ${m.touch} message`)]);
  return done("Message saved.");
}

/* ── Visibility Sessions ─────────────────────────────────────────────── */

export async function requestSession(id: string, input: { name?: string; email?: string; times?: string; note?: string }): Promise<ActionResult> {
  const w = await working(id);
  if ("error" in w) return fail(w.error!);
  const { p, user, today } = w;
  if (CLOSED.includes(p.stage) || ["booked", "held", "proposal"].includes(p.stage)) return fail("There's already a session for them, or they're closed.");
  const times = text(input.times, 500);
  if (!times) return fail("Add the times that suit them.");
  const email = text(input.email, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail("That email doesn't look right.");
  const request: SessionRequest = { times, note: text(input.note, 1000), name: text(input.name, 120), email, at: new Date().toISOString(), byId: user.id, by: user.name, status: "waiting" };
  const first = user.name.split(" ")[0];
  const owner = canUse(user.ownRoles ?? user.roles, "crm") ? user.id : null;
  await calling.saveProspect(p.id, { stage: "requested", request, callDate: "", nextDate: "", nextAction: "", ...(email && !p.email ? { email } : {}) }, [
    calling.logStmt(user, p.id, "request", `Asked for a Visibility Session: ${times}`),
    // someone who agrees on a first call goes straight to the CRM too
    ...(p.contactId ? [] : calling.toCrmStmts({ ...p, email: p.email || email }, p.listName, user, owner, today, addWorkdays(today, 1))),
    await calling.tellLeadsStmt(`${p.name} wants a Visibility Session`, `${first} has a session to confirm with ${p.name}.\n\nTimes that suit them: ${times}`, user.id),
  ]);
  return done("Sent to the team to confirm.");
}

/** A lead confirms the time, or sends the request back with a reason. */
export async function answerRequest(id: string, input: { ok: boolean; date?: string; time?: string; reply?: string }): Promise<ActionResult> {
  const user = await leading();
  if (!user) return fail(LEADS_ONLY);
  const p = await calling.getProspect(text(id, 60), { id: user.id, lead: true });
  if (!p) return fail(GONE);
  if (p.stage !== "requested" || p.request?.status !== "waiting") return fail("That request has already been answered.");
  const reply = text(input.reply, 500);
  if (!input.ok) {
    if (!reply) return fail("Say why, or which times to offer instead.");
    await calling.saveProspect(p.id, { stage: "replied", request: { ...p.request, status: "declined", reply }, nextDate: addWorkdays(lagosToday(), 1) }, [
      calling.logStmt(user, p.id, "update", `Session not confirmed: ${reply}`),
      calling.tellStmt(p.request.byId, `${p.name}: offer other times`, `${user.name.split(" ")[0]} couldn't confirm the session with ${p.name}.\n\n${reply}`, user.id),
    ]);
    return done("Sent back to the caller.");
  }
  const day = date(input.date);
  const time = /^\d{2}:\d{2}$/.test(String(input.time ?? "")) ? String(input.time) : "";
  if (!day || day < lagosToday()) return fail("Pick a date from today on.");
  if (!time) return fail("Pick a time.");
  if (!p.contactId) return fail("Their CRM contact was deleted. Send the request back and ask the caller to send it again.");
  const { taken, per } = await calling.sessionSlots(day.slice(0, 7));
  if (taken >= per) return fail(`All ${per} Visibility Sessions that month are taken. Pick a date in the next month.`);
  await calling.bookSession(p, { date: day, time, request: reply ? { ...p.request, reply } : p.request }, user, [
    calling.logStmt(user, p.id, "update", `Visibility Session confirmed for ${longDate(day)} at ${time}, Lagos time`),
    calling.tellStmt(p.request.byId, `Session confirmed: ${p.name}`, `The Visibility Session with ${p.name} is on ${longDate(day)} at ${time}, Lagos time.${reply ? `\n\n${reply}` : ""}`, user.id),
  ]);
  scheduleMirror();
  return done("Session confirmed. It's on the Session Desk.");
}

/* ── Adding lists ────────────────────────────────────────────────────── */

const MAX_ROWS = 50;
const FIELD_MAX = 2000;

/** One uploaded row, every field cleaned again: the browser read the file, so nothing it sends is trusted. */
function cleanRow(v: unknown, today: string, market: string): Omit<calling.CleanRow, "cadence"> | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const name = text(r.name, 200);
  if (!name) return null;
  const t = (k: string, max = FIELD_MAX) => text(r[k], max);
  // stages past a touch belong to what happens in HQ, so a sheet can't claim a reply or a session
  const stage = isProspectStage(r.stage) && (PICK_STAGES.includes(r.stage) || /^t[1-6]$/.test(r.stage)) ? r.stage : "research";
  return {
    name, rank: whole(r.rank, 100000), area: t("area"), type: t("type"), score: whole(r.score, 1000), tier: t("tier", 60), deckPlan: t("deckPlan", 60), deckNote: t("deckNote"), why: t("why"), fix: t("fix"),
    decisionMaker: t("decisionMaker", 200), firstChannel: t("firstChannel", 100), contact: t("contact", 500), service: t("service", 300), opener: t("opener", 100), hook: t("hook"), slide: t("slide", 200),
    objection: t("objection"), answer: t("answer"), stage, nextAction: stage === "research" || stage === "hold" ? t("nextAction", 300) : "",
    nextDate: CLOSED.includes(stage) ? "" : importedDate(date(r.nextDate), today, market), firstTouch: date(r.firstTouch), lastTouch: date(r.lastTouch), touches: whole(r.touches, 50) ?? 0,
    deckSent: date(r.deckSent), notes: t("notes", 5000), outcome: t("outcome", 500), proposalValue: whole(r.proposalValue), followers: whole(r.followers),
    messages: (Array.isArray(r.messages) ? r.messages : []).slice(0, 12).flatMap((m) => cleanMessage(m) ?? []),
  };
}

export type ImportResult = ActionResult & { added?: number; updated?: number };

/** Adds up to 50 prospects to a list. The upload screen sends a long list in parts. */
export async function importRows(input: { name: string; market: string; cadence: string; rows: unknown[] }): Promise<ImportResult> {
  const user = await leading();
  if (!user) return fail(LEADS_ONLY);
  const name = text(input.name, 80);
  if (!name) return fail("Give the list a name.");
  if (!isMarket(input.market) || !isCadence(input.cadence)) return fail("Choose the market and the sequence.");
  if (!Array.isArray(input.rows) || input.rows.length > MAX_ROWS) return fail("Send the list in smaller parts.");
  const today = lagosToday();
  const list = await calling.saveList(name, input.market, input.cadence, user.id);
  const rows = input.rows.flatMap((r) => cleanRow(r, today, list.market) ?? []).map((r) => ({ ...r, cadence: list.cadence }));
  const { added, updated } = await calling.upsertProspects(list, rows, user.id);
  refresh();
  return { ok: true, added, updated, message: "Added." };
}

export async function importMessages(input: unknown[]): Promise<ActionResult & { matched?: number; missing?: string[] }> {
  const user = await leading();
  if (!user) return fail(LEADS_ONLY);
  if (!Array.isArray(input) || input.length > 200) return fail("Send the messages in smaller parts.");
  const items = input.flatMap((v) => {
    const r = (v ?? {}) as Record<string, unknown>;
    const messages = (Array.isArray(r.messages) ? r.messages : []).slice(0, 12).flatMap((m) => cleanMessage(m) ?? []);
    return text(r.name, 200) && messages.length ? [{ name: text(r.name, 200), messages }] : [];
  });
  const { matched, missing } = await calling.addMessages(items);
  refresh();
  return { ok: true, matched, missing, message: "Messages added." };
}
