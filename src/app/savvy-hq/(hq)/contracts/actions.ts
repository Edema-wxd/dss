"use server";

import { refresh } from "next/cache";
import type { ActionResult } from "@/app/savvy-hq/actions";
import { requireModule, type DeskUser } from "@/lib/desk/auth";
import { seesMoney } from "@/lib/hq/access";
import * as A from "@/lib/hq/alerts-model";
import { db } from "@/lib/desk/db";
import { type Read, read, readAll } from "@/lib/driver";
import { notifyStmt } from "@/lib/hq/notify";
import * as sales from "@/lib/hq/sales";
import { CT_KINDS, CT_RENEW, CT_STATUS, CURRENCIES, renewalTaskDue, renewedEnd } from "@/lib/hq/sales-model";
import { addDays, lagosToday } from "@/lib/hq/work";

const fail = (error: string): ActionResult => ({ ok: false, error });
const text = (v: unknown, max = 300) => String(v ?? "").slice(0, max).trim();
const date = (v: unknown) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? String(v) : "");
const oneOf = (list: readonly (readonly [string, string])[], v: unknown, fallback: string) => (list.some(([k]) => k === v) ? String(v) : fallback);
/** Who a contract is with: its party, else its client's name. `clientName` is the client's (contractClientRead). */
const party = (c: sales.Contract, clientName: string | null) => c.party || clientName || "Unnamed";
/** A line on the contract's timeline, for `batch()` with the change it records. */
const auditStmt = (u: DeskUser, id: string, t: string) => sales.activityStmt(u, "contract", id, "update", t);
const only = (s: sales.Stmt | null) => (s ? [s] : []);
const none = <T>(v: T): Read<T> => ({ stmts: [], map: () => v });
/** The name of a contract's client, if it has one. */
const contractClientRead = (id: string) =>
  read(`select c.name from hq_contracts k join hq_clients c on c.id = k.client_id where k.id = $1`, [id], (rows) => (rows[0]?.name as string | undefined) ?? null);

/** Cleans the contract form. `active` checks the owner (activePeopleRead). */
function readContract(user: DeskUser, input: Record<string, unknown>, active: Set<number>) {
  const out: Partial<sales.Contract> = {
    kind: oneOf(CT_KINDS, input.kind, "client"),
    status: oneOf(CT_STATUS, input.status, "active"),
    clientId: text(input.clientId, 40) || null,
    talentId: text(input.talentId, 40) || null,
    party: text(input.party, 200),
    title: text(input.title, 300),
    start: date(input.start),
    end: date(input.end),
    renewal: oneOf(CT_RENEW, input.renewal, "manual"),
    noticeDays: Math.min(365, Math.max(0, Number(input.noticeDays ?? 30) || 0)),
    period: input.period === "total" ? "total" : "month",
    ownerId: input.ownerId ? sales.activePerson(input.ownerId, active) : null,
    link: /^https?:\/\//.test(text(input.link, 1000)) ? text(input.link, 1000) : "",
    notes: text(input.notes, 5000),
  };
  if (seesMoney(user.roles)) {
    out.value = input.value === "" || input.value === null || input.value === undefined ? null : Math.max(0, Number(input.value) || 0);
    out.currency = (CURRENCIES as readonly string[]).includes(String(input.currency)) ? String(input.currency) : "NGN";
  }
  return out;
}

export async function saveContractAction(id: string | null, input: Record<string, unknown>): Promise<ActionResult> {
  const user = await requireModule("contracts");
  // the owner check and, for a change, whether the contract is still there, in one round trip
  const [active, exists] = await readAll(await db(), [
    sales.activePeopleRead(input.ownerId ? [input.ownerId] : []),
    id ? read(`select 1 from hq_contracts where id = $1`, [String(id)], (rows) => rows.length > 0) : none(true),
  ]);
  const c = readContract(user, input, active);
  if (!c.party && !c.clientId && !c.talentId) return fail("Add the client, talent or other party.");
  if (!exists) return fail("That contract isn't there any more.");
  // saved and logged in one round trip
  await sales.saveContract(id ? String(id) : null, c, user.id, (cid) => [auditStmt(user, cid, `${id ? "Updated" : "Added"} a contract${c.title ? `: ${c.title}` : ""}`)]);
  refresh();
  return { ok: true, message: "Contract saved." };
}

export async function removeContract(id: string): Promise<ActionResult> {
  const user = await requireModule("contracts");
  // deleted and logged in one statement
  if (!(await sales.deleteWithActivity("hq_contracts", String(id), user, "contract", "update", `'Deleted a contract'`))) return fail("That contract isn't there any more.");
  refresh();
  return { ok: true, message: "Contract deleted." };
}

/** Renewed: the new term starts the day after the old end, and the old term goes into history. */
export async function renewContract(id: string, input: { end: unknown; value: unknown; link: unknown }): Promise<ActionResult> {
  const user = await requireModule("contracts");
  const c = await sales.getContract(String(id));
  if (!c) return fail("That contract isn't there any more.");
  const end = date(input.end) || renewedEnd(c.start, c.end);
  if (c.end && end <= c.end) return fail("The new end date must be after the current one.");
  const patch: Partial<sales.Contract> = {
    start: c.end ? addDays(c.end, 1) : lagosToday(),
    end,
    status: "active",
    history: [...c.history, { start: c.start, end: c.end, value: c.value, at: new Date().toISOString() }],
  };
  if (/^https?:\/\//.test(text(input.link, 1000))) patch.link = text(input.link, 1000);
  if (seesMoney(user.roles) && input.value !== "" && input.value !== undefined && input.value !== null) patch.value = Math.max(0, Number(input.value) || 0);
  await sales.saveContract(c.id, patch, user.id, () => [
    ...(c.clientId ? only(sales.updateClientStmt(c.clientId, { endDate: end })) : []),
    auditStmt(user, c.id, `Renewed to ${end}`),
  ]);
  refresh();
  return { ok: true, message: "Renewed. The new term is on file." };
}

/** A "Renewal decision" task, due three days before the notice date. */
export async function renewalTask(id: string): Promise<ActionResult> {
  const user = await requireModule("contracts");
  const [c, clientName] = await readAll(await db(), [sales.contractRead(String(id)), contractClientRead(String(id))]);
  if (!c) return fail("That contract isn't there any more.");
  const who = party(c, clientName);
  const due = c.end ? renewalTaskDue(c.end, c.noticeDays, lagosToday()) : lagosToday();
  const task = sales.newTasksStmt(
    [
      {
        title: `Renewal decision: ${who}`,
        assigneeId: c.ownerId ?? user.id,
        clientId: c.clientId,
        due,
        priority: "top",
        estimate: 30,
        notes: `Contract ends ${c.end || "with no end date"}. Notice period: ${c.noticeDays} days.`,
        checklist: ["Review results and the relationship", "Decide: renew, change scope or end", "Send the renewal or notice in writing"].map((t) => ({ t, done: false })),
      },
    ],
    user.id,
  );
  // the task and the owner's email, in one round trip
  const a = A.taskGiven(user.name, { title: `Renewal decision: ${who}`, due });
  await (await db()).batch([task.stmt, notifyStmt([c.ownerId], a.title, a.body, a.path, user.id)]);
  refresh();
  return { ok: true, message: "Renewal task added." };
}

/** One client agreement for each live client that has none, from the client's own dates and fee. */
export async function addMissingClientContracts(): Promise<ActionResult> {
  const user = await requireModule("contracts");
  const added = await sales.addMissingClientContracts(user.id);
  if (!added) return fail("Every client already has a contract on file.");
  refresh();
  return { ok: true, message: `${added} client contract${added === 1 ? "" : "s"} added. Add each signed copy's link.` };
}
