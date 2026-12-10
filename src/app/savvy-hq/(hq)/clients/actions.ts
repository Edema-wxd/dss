"use server";

import { refresh } from "next/cache";
import type { ActionResult } from "@/app/savvy-hq/actions";
import { requireModule, type DeskUser } from "@/lib/desk/auth";
import { isOwner, seesMoney } from "@/lib/hq/access";
import * as A from "@/lib/hq/alerts-model";
import { db } from "@/lib/desk/db";
import { type Read, readAll } from "@/lib/driver";
import { notifyStmt } from "@/lib/hq/notify";
import * as sales from "@/lib/hq/sales";
import { CLIENT_STATUS, CURRENCIES, HEALTH, ONB_DEFAULT, SERVICES, type Onboarding, type OnbStep, parseOnbTemplate } from "@/lib/hq/sales-model";
import { addDays, lagosToday } from "@/lib/hq/work";

const fail = (error: string): ActionResult => ({ ok: false, error });
const text = (v: unknown, max = 500) => String(v ?? "").slice(0, max).trim();
const date = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? String(v) : "");
const url = (v: unknown) => {
  const s = text(v, 1000);
  return /^https?:\/\//.test(s) ? s : "";
};
const oneOf = (list: readonly (readonly [string, string])[] | readonly string[], v: unknown, fallback: string) =>
  list.some((x) => (Array.isArray(x) ? x[0] : x) === v) ? String(v) : fallback;
/** A line on the client's timeline, for `batch()` with the change it records. */
const logStmt = (u: DeskUser, id: string, type: string, t: string) => sales.activityStmt(u, "client", id, type, t);
const alertStmt = (to: number | null | "owner", a: { title: string; body: string; path: string }, from: number) =>
  notifyStmt(to === "owner" ? "owner" : [to], a.title, a.body, a.path, from);
const only = (s: sales.Stmt | null) => (s ? [s] : []);
const none = <T>(v: T): Read<T> => ({ stmts: [], map: () => v });

/** Whether the lead and point guard the form names are active people (for readClient). */
const peopleIn = (input: Record<string, unknown>) => sales.activePeopleRead(["leadId", "pointId"].filter((k) => k in input).map((k) => input[k]));

/** Cleans the client form. Fee and currency only change for roles that see money. `active` checks the people (peopleIn). */
function readClient(user: DeskUser, input: Record<string, unknown>, active: Set<number>) {
  const out: Partial<sales.Client> = {};
  const has = (k: string) => k in input;
  if (has("name")) out.name = text(input.name, 160);
  if (has("service")) out.service = oneOf(SERVICES, input.service, "Other");
  if (has("status")) out.status = oneOf(CLIENT_STATUS, input.status, "active");
  if (has("health")) out.health = oneOf(HEALTH, input.health, "good");
  if (seesMoney(user.roles)) {
    if (has("fee")) out.fee = input.fee === "" || input.fee === null ? null : Math.max(0, Number(input.fee) || 0);
    if (has("currency")) out.currency = oneOf(CURRENCIES, input.currency, "NGN");
  }
  if (has("billing")) out.billing = input.billing === "project" ? "project" : "monthly";
  if (has("payMode")) out.payMode = input.payMode === "auto" ? "auto" : "invoice";
  if (has("payDay")) out.payDay = input.payDay === "" || input.payDay === null ? null : Math.min(28, Math.max(1, Number(input.payDay) || 1));
  if (has("startDate")) out.startDate = date(input.startDate);
  if (has("endDate")) out.endDate = date(input.endDate);
  if (has("leadId")) out.leadId = sales.activePerson(input.leadId, active);
  if (has("pointId")) out.pointId = sales.activePerson(input.pointId, active);
  for (const k of ["nextDeliverable", "contactName", "contactRole", "phone"] as const) if (has(k)) out[k] = text(input[k], 200);
  if (has("email")) out.email = text(input.email, 200);
  if (has("nextDate")) out.nextDate = date(input.nextDate);
  if (has("notes")) out.notes = text(input.notes, 5000);
  if (has("links")) {
    const l = (input.links ?? {}) as Record<string, unknown>;
    out.links = { drive: url(l.drive), portal: url(l.portal), contract: url(l.contract) };
  }
  return out;
}

/**
 * The onboarding checklist from the template (`template` is getOnbTemplate's), each step a task for
 * the lead or point guard when asked, and the statements that save the checklist, add the tasks and
 * tell each person how many they were given, for one `batch()`.
 */
function buildOnboarding(
  user: DeskUser,
  c: Pick<sales.Client, "id" | "name"> & Partial<Pick<sales.Client, "leadId" | "pointId">>,
  start: string,
  withTasks: boolean,
  template: Awaited<ReturnType<typeof sales.getOnbTemplate>>,
): sales.Stmt[] {
  const steps = template ?? ONB_DEFAULT;
  const given = new Map<number, number>();
  const tasks = withTasks
    ? steps.map((s) => {
        const who = s.who === "point" ? (c.pointId ?? c.leadId) : c.leadId;
        if (who) given.set(who, (given.get(who) ?? 0) + 1);
        return { title: `${s.t}: ${c.name}`, clientId: c.id, assigneeId: who ?? user.id, due: addDays(start || lagosToday(), s.day), estimate: 30 };
      })
    : [];
  const made = tasks.length ? sales.newTasksStmt(tasks, user.id) : null;
  const onb: Onboarding = {
    steps: steps.map((s, i): OnbStep => ({ t: s.t, day: s.day, who: s.who === "point" ? "point" : "lead", taskId: made?.ids[i] ?? null, done: false })),
    status: "in_progress",
    startedAt: new Date().toISOString(),
  };
  return [
    ...(made ? [made.stmt] : []),
    ...[...given].map(([to, n]) => alertStmt(to, A.tasksGiven(user.name, n, `${c.name} onboarding`), user.id)),
    ...only(sales.updateClientStmt(c.id, { onb })),
  ];
}

export async function addClient(input: Record<string, unknown>): Promise<ActionResult & { id?: string }> {
  const user = await requireModule("clients");
  const onboard = input.startOnboarding === true;
  const fromContact = text(input.fromContact, 40);
  // the people the form names, the onboarding template and the contact it came from, in one round trip
  const [active, template, contact] = await readAll(await db(), [
    peopleIn(input),
    onboard ? sales.onbTemplateRead : none(null),
    fromContact ? sales.contactRead(fromContact) : none(null),
  ]);
  const c = readClient(user, input, active);
  if (!c.name) return fail("Add the client or company name.");
  const today = lagosToday();
  const client = { status: "onboarding", startDate: today, endDate: addDays(today, 90), leadId: user.id, currency: "NGN", billing: "monthly", payMode: "invoice", ...c, name: c.name };
  // the client, its onboarding and tasks, the timeline lines and the contact's win, in one round trip
  const id = await sales.createClient(client, user.id, (cid) => [
    ...(onboard ? buildOnboarding(user, { ...client, id: cid }, client.startDate, true, template) : []),
    logStmt(user, cid, "update", `Client added: ${client.service || "service not set"}`),
    ...(contact
      ? [
          ...only(sales.updateContactStmt(fromContact, { clientId: cid, stage: "won", wonAt: new Date().toISOString() })),
          sales.activityStmt(user, "contact", fromContact, "stage", `Won: became the client ${client.name}`),
        ]
      : []),
  ]);
  refresh();
  return { ok: true, message: "Client added.", id };
}

export async function saveClient(id: string, input: Record<string, unknown>): Promise<ActionResult> {
  const user = await requireModule("clients");
  const [before, active] = await readAll(await db(), [sales.clientRead(String(id)), peopleIn(input)]);
  if (!before) return fail("That client isn't there any more.");
  const c = readClient(user, input, active);
  if ("name" in c && !c.name) return fail("The client needs a name.");
  await (await db()).batch([
    ...only(sales.updateClientStmt(before.id, c)),
    ...(c.status && c.status !== before.status ? [logStmt(user, before.id, "update", `Status: ${CLIENT_STATUS.find(([k]) => k === c.status)?.[1]}`)] : []),
    ...(c.status === "ended" && before.status !== "ended" ? [sales.endClientContractsStmt(before.id)] : []),
  ]);
  refresh();
  return { ok: true, message: "Saved" };
}

export async function removeClient(id: string): Promise<ActionResult> {
  const user = await requireModule("clients");
  // deleted and logged in one statement
  if (!(await sales.deleteWithActivity("hq_clients", String(id), user, "client", "update", `'Deleted the client ' || d.name`)))
    return fail("That client isn't there any more.");
  refresh();
  return { ok: true, message: "Client deleted." };
}

/** "Log it" on a client's Updates tab. */
export async function logClientUpdate(id: string, type: string, note: string): Promise<ActionResult> {
  const user = await requireModule("clients");
  const c = await sales.getClient(String(id));
  if (!c) return fail("That client isn't there any more.");
  const t = text(note, 2000);
  if (!t) return fail("Say what happened.");
  await sales.logActivity(user, "client", c.id, ["update", "meeting", "call", "email", "whatsapp"].includes(type) ? type : "update", t);
  refresh();
  return { ok: true, message: "Logged." };
}

/* ── Onboarding ──────────────────────────────────────────────────────── */

export async function startOnboarding(id: string, withTasks: boolean): Promise<ActionResult> {
  const user = await requireModule("clients");
  const [c, template] = await readAll(await db(), [sales.clientRead(String(id)), sales.onbTemplateRead]);
  if (!c) return fail("That client isn't there any more.");
  if (c.onb) return fail("This client already has an onboarding checklist.");
  await (await db()).batch(buildOnboarding(user, c, c.startDate, Boolean(withTasks), template));
  refresh();
  return { ok: true, message: "Onboarding checklist started." };
}

export async function tickStep(id: string, index: number, done: boolean): Promise<ActionResult> {
  const user = await requireModule("clients");
  // only that step changes, in the one statement that checks it's there
  if (!(await sales.tickOnbStep(String(id), Number(index), Boolean(done), user.id))) return fail("That step isn't there any more.");
  refresh();
  return { ok: true, message: done ? "Ticked." : "Unticked." };
}

/** Every step done: off to the owner for sign-off. Steps done through their tasks count. */
export async function submitOnboarding(id: string): Promise<ActionResult> {
  const user = await requireModule("clients");
  // the client and which of its steps' tasks are done, in one round trip
  const [c, done] = await readAll(await db(), [sales.clientRead(String(id)), sales.doneOnbTasksRead(String(id))]);
  if (!c?.onb) return fail("There's no onboarding checklist to send.");
  const open = c.onb.steps.filter((s) => !s.done && !(s.taskId && done.has(s.taskId)));
  if (open.length) return fail(`${open.length} step${open.length === 1 ? " is" : "s are"} still open.`);
  await (await db()).batch([
    ...only(sales.updateClientStmt(c.id, { onb: { ...c.onb, status: "submitted", submittedAt: new Date().toISOString(), submittedBy: user.id } })),
    logStmt(user, c.id, "update", "Onboarding sent to Jane for sign-off"),
    alertStmt("owner", A.onboardingSubmitted(c.name, c.id), user.id),
  ]);
  refresh();
  return { ok: true, message: "Sent to Jane for sign-off." };
}

export async function approveOnboarding(id: string): Promise<ActionResult> {
  const user = await requireModule("clients");
  if (!isOwner(user.roles)) return fail("Only an owner signs off onboarding.");
  const c = await sales.getClient(String(id));
  if (!c?.onb) return fail("There's no onboarding checklist to sign off.");
  await (await db()).batch([
    ...only(sales.updateClientStmt(c.id, { status: "active", onb: { ...c.onb, status: "approved", approvedAt: new Date().toISOString(), approvedBy: user.id, note: "" } })),
    logStmt(user, c.id, "update", "Onboarding signed off. Client is now active."),
    alertStmt(c.leadId, A.onboardingApproved(c.name, c.id), user.id),
  ]);
  refresh();
  return { ok: true, message: `${c.name} is signed off and active.` };
}

export async function sendBackOnboarding(id: string, note: string): Promise<ActionResult> {
  const user = await requireModule("clients");
  if (!isOwner(user.roles)) return fail("Only an owner sends onboarding back.");
  const c = await sales.getClient(String(id));
  const why = text(note, 1000);
  if (!c?.onb) return fail("There's no onboarding checklist.");
  if (!why) return fail("Say what still needs doing.");
  await (await db()).batch([
    ...only(sales.updateClientStmt(c.id, { onb: { ...c.onb, status: "changes", note: why } })),
    logStmt(user, c.id, "update", `Onboarding sent back: ${why}`),
    alertStmt(c.leadId, A.onboardingSentBack(c.name, c.id, why), user.id),
  ]);
  refresh();
  return { ok: true, message: "Sent back." };
}

export async function saveOnbTemplate(raw: string): Promise<ActionResult> {
  const user = await requireModule("clients");
  if (!isOwner(user.roles)) return fail("Only an owner changes the onboarding template.");
  const steps = parseOnbTemplate(String(raw ?? ""));
  if (!steps.length) return fail("Add at least one step.");
  await sales.saveOnbTemplate(steps, user.id);
  refresh();
  return { ok: true, message: "Template saved. New clients get these steps." };
}
