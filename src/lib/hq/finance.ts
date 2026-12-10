import "server-only";
import { cache } from "react";
import { db } from "../desk/db";
import { type Read, read, combine, readAll, readOne } from "../driver";
import { newId } from "./data";
import { type Asset, type Booked, type BookedLine, type Books, type Budget, catGroup, type Expense, type FinClient, type FinSettings, type Income, addMonth, finance, monthKey } from "./finance-model";
import { type Invoice, type InvoiceSettings, type InvPayment, blankInvoice, invCalc, invMoney, nextInvNo, payoutFor } from "./invoice-model";
import { type FieldMap, activityStmt, patchStmt } from "./sales";
import { CURRENCIES, asCur } from "./money";
import { addDays, lagosToday } from "./work";

// Finance and Invoices data. Callers check access first: the ledger (expenses, income, budgets,
// assets, booked months) is for the finance module; invoices, payouts and talent bank details
// for the invoices module.

const day = (col: string) => `coalesce(to_char(${col}, 'YYYY-MM-DD'), '')`;
const iso = (col: string) => `coalesce(to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '')`;
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
type Actor = { id: number; name: string; email: string };
type Stmt = [text: string, params: unknown[]];

/* ── Settings (fin/settings) ─────────────────────────────────────────── */

export type FinanceSettings = FinSettings & InvoiceSettings & { updatedAt?: string };

/** Cached for the request: the frame, the page and its parts share one read. */
export const getFinSettings = cache(readGetFinSettings);

export const finSettingsRead: Read<FinanceSettings> = read(`select value from hq_settings where key = 'finance'`, [], (rows) => (rows[0]?.value as FinanceSettings) ?? {});

async function readGetFinSettings(): Promise<FinanceSettings> {
  return readOne(await db(), finSettingsRead);
}

const NESTED = ["company", "paystack", "targets", "tax", "statements", "accounts"] as const;

/**
 * Merges into the finance settings, one level deep for the grouped ones. The merge happens in the
 * database, so it's one statement: `{ ...cur, ...patch }`, then `{ ...cur[k], ...patch[k] }` for
 * each grouped key in the patch. A key set to undefined is removed, as it was when the merged
 * object went through JSON.stringify.
 */
export async function patchFinSettings(patch: FinanceSettings, by: number) {
  const p = patch as Record<string, unknown>;
  const gone = (o: Record<string, unknown>) => Object.keys(o).filter((k) => o[k] === undefined);
  const params: unknown[] = [JSON.stringify(patch), by, gone(p)];
  const obj = (v: string) => `case when jsonb_typeof(${v}) = 'object' then ${v} else '{}'::jsonb end`;
  const groups = NESTED.filter((k) => p[k]).map((k) => {
    params.push(k, gone(p[k] as Record<string, unknown>));
    const key = `$${params.length - 1}::text`;
    return `${key}, (${obj(`hq_settings.value -> ${key}`)} - $${params.length}::text[]) || ($1::jsonb -> ${key})`;
  });
  const rows = await (await db()).query(
    `insert into hq_settings (key, value, updated_by) values ('finance', $1::jsonb, $2)
     on conflict (key) do update set
       value = (${obj("hq_settings.value")} - $3::text[]) || $1::jsonb || jsonb_build_object(${groups.join(", ")}),
       updated_at = now(), updated_by = excluded.updated_by
     returning value`,
    params,
  );
  return rows[0].value as FinanceSettings;
}

/* ── Reading everything the engine needs ─────────────────────────────── */

const EXP_COLS = `id, ${day("date")} as date, amount, currency, cat, acct, description, vendor, method, client_id as "clientId",
  asset_id as "assetId", recurring, receipt, source`;
const INC_COLS = `id, ${day("date")} as date, amount, currency, type, acct, description, from_name as "from", client_id as "clientId", period, source`;
const INV_COLS = `id, no, kind, status, currency, ${day("issue_date")} as "issueDate", ${day("due_date")} as "dueDate", items, vat, vat_rate as "vatRate",
  wht, disc_type as "discType", disc_value as "discValue", disc_label as "discLabel", notes, bill_to as "billTo", client_id as "clientId", period,
  talent_id as "talentId", deal_id as "dealId", commission_pct as "commissionPct", talent_line as "talentLine", pay_bank as "payBank",
  pay_paystack as "payPaystack", bank_id as "bankId", pay_link as "payLink", payments, ${iso("sent_at")} as "sentAt", ${iso("created_at")} as "createdAt"`;

const toExpense = (r: Record<string, unknown>) => ({ ...r, amount: Number(r.amount) }) as Expense;
const toIncome = (r: Record<string, unknown>) => ({ ...r, amount: Number(r.amount) }) as Income;
const toInvoice = (r: Record<string, unknown>) =>
  ({
    ...r,
    vatRate: num(r.vatRate),
    discValue: num(r.discValue),
    commissionPct: num(r.commissionPct),
    items: (r.items as Invoice["items"]).map((it) => ({ ...it, q: Number(it.q) || 0, p: Number(it.p) || 0 })),
    payments: (r.payments as InvPayment[]).map((p) => ({ ...p, amt: Number(p.amt) || 0, wht: Number(p.wht) || 0 })),
  }) as Invoice;

export const invoicesRead: Read<Invoice[]> = read(`select ${INV_COLS} from hq_fin_invoices order by issue_date desc nulls last, no desc`, [], (rows) => rows.map(toInvoice));

export async function listInvoices(): Promise<Invoice[]> {
  return readOne(await db(), invoicesRead);
}

export const invoiceRead = (id: string): Read<Invoice | null> =>
  read(`select ${INV_COLS} from hq_fin_invoices where id = $1`, [id], (rows) => (rows[0] ? toInvoice(rows[0]) : null));

export async function getInvoice(id: string) {
  return readOne(await db(), invoiceRead(id));
}

const expensesRead = read(`select ${EXP_COLS} from hq_fin_expenses order by date desc, created_at desc`, [], (rows) => rows.map(toExpense));
const incomeRead = read(`select ${INC_COLS} from hq_fin_income order by date desc, created_at desc`, [], (rows) => rows.map(toIncome));
const assetsRead = read(
  `select id, name, cost, currency, ${day("date")} as date, first_month as "firstMonth", life_months as life, notes from hq_fin_assets order by date`,
  [],
  (rows) => rows.map((r) => ({ ...r, cost: Number(r.cost), life: num(r.life) }) as Asset),
);

export async function listExpenses(): Promise<Expense[]> {
  return readOne(await db(), expensesRead);
}

export async function listIncome(): Promise<Income[]> {
  return readOne(await db(), incomeRead);
}

export async function listAssets(): Promise<Asset[]> {
  return readOne(await db(), assetsRead);
}

const bookedRead = read(`select month, locked, source, lines, seen from hq_fin_booked order by month`, [], (rows) => rows as Booked[]);
const budgetsRead = read(`select month, revenue, cats from hq_fin_budgets order by month`, [], (rows) =>
  rows.map((r) => ({ month: r.month, revenue: num(r.revenue), cats: r.cats ?? {} }) as Budget),
);
const FIN_CLIENT_COLS = `id, name, status, health, billing, fee, currency, ${day("start_date")} as "startDate", ${day("end_date")} as "endDate",
  coalesce(extra->'offb'->>'lastDay', '') as "leavingOn", pay_mode as "payMode", pay_day as "payDay"`;
const toFinClient = (r: Record<string, unknown>) => ({ ...r, fee: num(r.fee), status: r.status || "active", billing: r.billing || "monthly" }) as FinClient;
const finClientsRead = read(`select ${FIN_CLIENT_COLS} from hq_clients order by name`, [], (rows) => rows.map(toFinClient));
const finClientRead = (id: string): Read<FinClient | null> =>
  read(`select ${FIN_CLIENT_COLS} from hq_clients where id = $1`, [id], (rows) => (rows[0] ? toFinClient(rows[0]) : null));

/** One client as the Finance engine sees it, or null. */
export async function getFinClient(id: string) {
  return readOne(await db(), finClientRead(id));
}

/**
 * Everything the Finance engine reads. Without the ledger (someone with invoices access but not
 * finance) only invoices count, as in HQ.
 */
export type LoadedBooks = Books & { invoices: Invoice[]; settings: FinanceSettings };

export async function loadBooks(opts: { ledger: boolean }, today = lagosToday()): Promise<LoadedBooks> {
  return readOne(await db(), booksRead(opts.ledger, today));
}

/** loadBooks as a read, so a page can fetch the books together with its other reads in one round trip. */
export function booksRead(ledger: boolean, today = lagosToday()): Read<LoadedBooks> {
  if (!ledger)
    return combine([finSettingsRead, invoicesRead, finClientsRead], ([settings, invoices, clients]) => ({
      today, settings, invoices, clients, expenses: [], income: [], booked: [], assets: [], budgets: [],
    }));
  return combine(
    [finSettingsRead, invoicesRead, finClientsRead, expensesRead, incomeRead, bookedRead, assetsRead, budgetsRead],
    ([settings, invoices, clients, expenses, income, booked, assets, budgets]) => ({ today, settings, invoices, clients, expenses, income, booked, assets, budgets }),
  );
}

/**
 * The books cut down to one client: its invoices, money in and out, its own client row and this
 * month's booked retainers. Enough for finance(...).clientMoney(clientId) and
 * bookedFor(thisMonth) for that client, which give the same figures as with the full books.
 * Nothing else in the engine should be read from these.
 */
export function clientBooksRead(clientId: string, ledger: boolean, today = lagosToday()): Read<LoadedBooks> {
  const invoices = read(`select ${INV_COLS} from hq_fin_invoices where client_id = $1 order by issue_date desc nulls last, no desc`, [clientId], (rows) => rows.map(toInvoice));
  const client = read(`select ${FIN_CLIENT_COLS} from hq_clients where id = $1`, [clientId], (rows) => rows.map(toFinClient));
  const base = { today, assets: [], budgets: [] };
  if (!ledger)
    return combine([finSettingsRead, invoices, client], ([settings, inv, clients]) => ({ ...base, settings, invoices: inv, clients, expenses: [], income: [], booked: [] }));
  return combine(
    [
      finSettingsRead,
      invoices,
      client,
      read(`select ${EXP_COLS} from hq_fin_expenses where client_id = $1 order by date desc, created_at desc`, [clientId], (rows) => rows.map(toExpense)),
      read(`select ${INC_COLS} from hq_fin_income where client_id = $1 order by date desc, created_at desc`, [clientId], (rows) => rows.map(toIncome)),
      read(`select month, locked, source, lines, seen from hq_fin_booked where month = $1`, [monthKey(today)], (rows) => rows as Booked[]),
    ],
    ([settings, inv, clients, expenses, income, booked]) => ({ ...base, settings, invoices: inv, clients, expenses, income, booked }),
  );
}

/* ── Booked months ───────────────────────────────────────────────────── */

const lineSig = (lines: readonly BookedLine[], seen: readonly string[]) => JSON.stringify([lines.map((l) => [l.clientId, l.fee, l.currency, !!l.skip]), seen]);

/**
 * Keeps the current month's retainers on file so they stay counted once the month is over, and
 * adds clients that started in earlier months to those months (unless closed from the books).
 * HQ did this on every load; here it runs when Finance opens and nightly. Returns the months changed.
 * Pass books already loaded to skip reading them again; they are updated to match what was written.
 * All the writes go in one batch.
 */
export async function syncBooked(today = lagosToday(), loaded?: Books) {
  const books = loaded ?? (await loadBooks({ ledger: true }, today));
  const f = finance(books);
  const m = monthKey(today);
  const byMonth = new Map(books.booked.map((b) => [b.month, b]));
  const writes = new Map<string, Booked>();
  const write = (month: string, lines: BookedLine[], seen: string[]) =>
    writes.set(month, { month, locked: false, source: byMonth.get(month)?.source ?? "", lines, seen });

  const cur = byMonth.get(m);
  if (!cur?.locked) {
    const lines = f.bookedFor(m);
    const seen = books.clients.map((c) => c.id).sort();
    if (lineSig(lines, seen) !== lineSig(cur?.lines ?? [], cur?.seen ?? [])) write(m, lines, seen);
  }

  const adds = new Map<string, BookedLine[]>();
  for (const c of books.clients) {
    if (!(Number(c.fee) > 0) || !c.startDate) continue;
    const startM = c.startDate.slice(0, 7);
    const floor = addMonth(m, -24);
    for (let mm = startM > floor ? startM : floor; mm < m; mm = addMonth(mm, 1)) {
      const d = byMonth.get(mm);
      if (d?.locked) continue;
      if (d?.lines.some((l) => l.clientId === c.id) || d?.seen.includes(c.id)) continue;
      if (!f.retainerQualifies(c, mm)) continue;
      const list = adds.get(mm) ?? [];
      list.push({ clientId: c.id, name: c.name, fee: Number(c.fee), currency: c.currency || "NGN", backfilled: true });
      adds.set(mm, list);
    }
  }
  for (const [mm, list] of adds) {
    const d = byMonth.get(mm);
    const seen = [...new Set([...(d?.seen ?? []), ...list.map((l) => l.clientId)])].sort();
    write(mm, [...(d?.lines ?? []), ...list], seen);
  }

  if (!writes.size) return [];
  await (await db()).batch(
    [...writes.values()].map((b): [string, unknown[]] => [
      `insert into hq_fin_booked (month, lines, seen, updated_at) values ($1, $2::jsonb, $3, now())
       on conflict (month) do update set lines = excluded.lines, seen = excluded.seen, updated_at = now() where not hq_fin_booked.locked`,
      [b.month, JSON.stringify(b.lines), b.seen],
    ]),
  );
  for (const b of writes.values()) byMonth.set(b.month, b);
  books.booked = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  return [...writes.keys()];
}

/** Counts a client's retainer for a month, or stops counting it. Closed months can't change. */
export async function setRetainerSkip(month: string, clientId: string, skip: boolean) {
  const q = await db();
  const [rows, client] = await readAll(q, [read(`select locked, lines, seen from hq_fin_booked where month = $1`, [month], (r) => r), finClientRead(clientId)]);
  if (rows[0]?.locked) throw new Error("That month is closed from your books, so its retainers can't change.");
  // The whole books only when the month has nothing on file yet, to work out its lines.
  const lines: BookedLine[] = rows[0] ? (rows[0].lines as BookedLine[]) : finance(await loadBooks({ ledger: true })).bookedFor(month);
  let found = false;
  const next = lines.map((l) => {
    if (l.clientId !== clientId) return l;
    found = true;
    const rest = { ...l };
    delete rest.skip;
    return skip ? { ...rest, skip: true } : rest;
  });
  if (!found) {
    if (!client) throw new Error("That client isn't here any more.");
    next.push({ clientId, name: client.name, fee: Number(client.fee) || 0, currency: client.currency || "NGN", ...(skip ? { skip: true } : {}) });
  }
  const seen = [...new Set([...((rows[0]?.seen as string[]) ?? []), clientId])].sort();
  // a month closed in the meantime stays as it was
  await q.query(
    `insert into hq_fin_booked (month, lines, seen, updated_at) values ($1, $2::jsonb, $3, now())
     on conflict (month) do update set lines = excluded.lines, seen = excluded.seen, updated_at = now() where not hq_fin_booked.locked`,
    [month, JSON.stringify(next), seen],
  );
}

/* ── Expenses and income ─────────────────────────────────────────────── */

const EXP_FIELDS: FieldMap = {
  date: ["date", "date"],
  amount: ["amount", "numeric"],
  currency: ["currency", "text"],
  cat: ["cat", "text"],
  acct: ["acct", "text"],
  description: ["description", "text"],
  vendor: ["vendor", "text"],
  method: ["method", "text"],
  clientId: ["client_id", "text"],
  receipt: ["receipt", "text"],
  recurring: ["recurring", "boolean"],
};

/** Puts a capital expense written earlier in the same batch on the asset register, from its row (the currency as asCur reads it). */
const assetFromExpense = (aid: string, eid: string, life: number): Stmt => [
  `insert into hq_fin_assets (id, name, cost, currency, date, first_month, life_months, exp_ids)
   select $1, description, amount, case when currency = any($4::text[]) then currency else 'NGN' end, date, to_char(date, 'YYYY-MM'), $2, array[id]
   from hq_fin_expenses where id = $3`,
  [aid, life, eid, CURRENCIES],
];
const linkAsset = (eid: string, aid: string): Stmt => [`update hq_fin_expenses set asset_id = $2 where id = $1`, [eid, aid]];

/**
 * Saves an expense. A capital purchase also goes on the asset register (or updates its entry),
 * since capital only reaches profit through depreciation. Returns whether an asset was added.
 * A new expense is one round trip; an edit is one, or two when it's capital.
 */
export async function saveExpense(id: string | null, e: Partial<Expense> & { life?: number | null }, by: number) {
  const q = await db();
  if (!id) {
    const eid = newId();
    const write: Stmt[] = [[`insert into hq_fin_expenses (id, date, amount, cat, created_by) values ($1, $2::date, $3, $4, $5)`, [eid, e.date, e.amount, e.cat ?? "ops", by]]];
    const patch = patchStmt("hq_fin_expenses", eid, e, EXP_FIELDS);
    if (patch) write.push(patch);
    // the category it ends up with: the patch's when it has one
    const cat = "cat" in e ? e.cat : "ops";
    const capex = typeof cat === "string" && catGroup(cat) === "capex";
    // a new expense has no asset yet, so a capital one gets a new entry
    if (capex) {
      const aid = newId();
      write.push(assetFromExpense(aid, eid, Number(e.life) || 36), linkAsset(eid, aid));
    }
    await q.batch(write);
    return { id: eid, addedAsset: capex };
  }

  // An edit: save it and read the row back in the same statement, with its asset's life.
  const assetCols = `(select life_months from hq_fin_assets a where a.id = hq_fin_expenses.asset_id) as "assetLife",
    exists (select 1 from hq_fin_assets a where a.id = hq_fin_expenses.asset_id) as "hasAsset"`;
  const patch = patchStmt("hq_fin_expenses", id, e, EXP_FIELDS);
  const rows = patch
    ? await q.query(`${patch[0]} returning ${EXP_COLS}, ${assetCols}`, patch[1])
    : await q.query(`select ${EXP_COLS}, ${assetCols} from hq_fin_expenses where id = $1`, [id]);
  let addedAsset = false;
  const saved = rows.map(toExpense)[0] as (Expense & { assetLife: unknown; hasAsset: boolean }) | undefined;
  if (saved && catGroup(saved.cat) === "capex") {
    // The asset stays in the currency it was paid in, on that account's register.
    const cost = saved.amount;
    const currency = asCur(saved.currency);
    const life = Number(e.life) || Number(saved.assetLife) || 36;
    if (saved.hasAsset) {
      await q.query(`update hq_fin_assets set name = $2, date = $3::date, cost = $4, life_months = $5, first_month = $6, currency = $7 where id = $1`, [
        saved.assetId,
        saved.description,
        saved.date,
        cost,
        life,
        saved.date.slice(0, 7),
        currency,
      ]);
    } else {
      const aid = newId();
      await q.batch([
        [
          `insert into hq_fin_assets (id, name, cost, currency, date, first_month, life_months, exp_ids) values ($1, $2, $3, $4, $5::date, $6, $7, $8)`,
          [aid, saved.description, cost, currency, saved.date, saved.date.slice(0, 7), life, [id]],
        ],
        linkAsset(id, aid),
      ]);
      addedAsset = true;
    }
  }
  return { id, addedAsset };
}

export async function deleteExpense(id: string) {
  await (await db()).query(`delete from hq_fin_expenses where id = $1`, [id]);
}

/** Copies each regular monthly cost from earlier months into `month`, on the same day (28th at most). */
export async function copyRecurring(month: string, by: number) {
  const q = await db();
  const [all, here] = await readAll(q, [
    read(`select ${EXP_COLS} from hq_fin_expenses where recurring and date < $1::date order by date`, [`${month}-01`], (rows) => rows.map(toExpense)),
    read(`select ${EXP_COLS} from hq_fin_expenses where to_char(date, 'YYYY-MM') = $1`, [month], (rows) => rows.map(toExpense)),
  ]);
  const latest = new Map<string, Expense>();
  for (const e of all) latest.set(`${e.description.trim().toLowerCase()}|${e.cat}`, e);
  const write: Stmt[] = [];
  for (const [k, e] of latest) {
    if (here.some((h) => `${h.description.trim().toLowerCase()}|${h.cat}` === k)) continue;
    const d = `${month}-${String(Math.min(28, Number(e.date.slice(8)))).padStart(2, "0")}`;
    write.push([
      `insert into hq_fin_expenses (id, date, amount, currency, cat, acct, description, vendor, method, client_id, recurring, created_by)
       values ($1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10, true, $11)`,
      [newId(), d, e.amount, e.currency, e.cat, e.acct, e.description, e.vendor, e.method, e.clientId, by],
    ]);
  }
  if (write.length) await q.batch(write);
  return write.length;
}

const INC_FIELDS: FieldMap = {
  date: ["date", "date"],
  amount: ["amount", "numeric"],
  currency: ["currency", "text"],
  type: ["type", "text"],
  acct: ["acct", "text"],
  description: ["description", "text"],
  from: ["from_name", "text"],
  clientId: ["client_id", "text"],
  period: ["period", "text"],
};

/** Saves income in one round trip. `also` goes in the same transaction (an activity line, say). */
export async function saveIncome(id: string | null, x: Partial<Income>, by: number, also: Stmt[] = []) {
  const iid = id ?? newId();
  const write: Stmt[] = [];
  if (!id) write.push([`insert into hq_fin_income (id, date, amount, type, created_by) values ($1, $2::date, $3, $4, $5)`, [iid, x.date, x.amount, x.type ?? "services", by]]);
  const patch = patchStmt("hq_fin_income", iid, x, INC_FIELDS);
  if (patch) write.push(patch);
  if (write.length || also.length) await (await db()).batch([...write, ...also]);
  return iid;
}

export async function deleteIncome(id: string) {
  await (await db()).query(`delete from hq_fin_income where id = $1`, [id]);
}

/* ── Budgets and assets ──────────────────────────────────────────────── */

/** Replaces a month's budget, as HQ did. Empty categories are left out. */
export async function saveBudget(month: string, cats: Record<string, number>, revenue: number | null, by: number) {
  await (await db()).query(
    `insert into hq_fin_budgets (month, revenue, cats, by_id, updated_at) values ($1, $2, $3::jsonb, $4, now())
     on conflict (month) do update set revenue = excluded.revenue, cats = excluded.cats, by_id = excluded.by_id, updated_at = now()`,
    [month, revenue, JSON.stringify(cats), by],
  );
}

export async function saveAsset(id: string | null, a: Partial<Asset>) {
  const aid = id ?? newId();
  const first = a.firstMonth || (a.date ? a.date.slice(0, 7) : "");
  const write: Stmt[] = [];
  if (!id) write.push([`insert into hq_fin_assets (id, name, cost) values ($1, $2, $3)`, [aid, a.name ?? "", a.cost ?? 0]]);
  write.push([
    `update hq_fin_assets set name = coalesce($2, name), cost = coalesce($3, cost), date = coalesce($4::date, date),
       first_month = coalesce(nullif($5, ''), first_month), life_months = coalesce($6, life_months), notes = coalesce($7, notes),
       currency = coalesce($8, currency) where id = $1`,
    [aid, a.name ?? null, a.cost ?? null, a.date || null, first, a.life ?? null, a.notes ?? null, a.currency ? asCur(a.currency) : null],
  ]);
  await (await db()).batch(write);
  return aid;
}

export async function deleteAsset(id: string) {
  await (await db()).batch([
    [`update hq_fin_expenses set asset_id = null where asset_id = $1`, [id]],
    [`delete from hq_fin_assets where id = $1`, [id]],
  ]);
}

/* ── Invoices ────────────────────────────────────────────────────────── */

export const usedNumbersRead: Read<string[]> = read(`select no from hq_fin_invoices`, [], (rows) => rows.map((r) => String(r.no)));

export async function usedInvoiceNumbers() {
  return readOne(await db(), usedNumbersRead);
}

export async function suggestInvoiceNo(kind: string, today = lagosToday()) {
  return nextInvNo(kind, today.slice(0, 4), await usedInvoiceNumbers());
}

const INV_FIELDS: FieldMap = {
  no: ["no", "text"],
  kind: ["kind", "text"],
  status: ["status", "text"],
  currency: ["currency", "text"],
  issueDate: ["issue_date", "date"],
  dueDate: ["due_date", "date"],
  items: ["items", "jsonb"],
  vat: ["vat", "boolean"],
  vatRate: ["vat_rate", "numeric"],
  wht: ["wht", "boolean"],
  discType: ["disc_type", "text"],
  discValue: ["disc_value", "numeric"],
  discLabel: ["disc_label", "text"],
  notes: ["notes", "text"],
  billTo: ["bill_to", "jsonb"],
  clientId: ["client_id", "text"],
  period: ["period", "text"],
  talentId: ["talent_id", "text"],
  dealId: ["deal_id", "text"],
  commissionPct: ["commission_pct", "numeric"],
  talentLine: ["talent_line", "text"],
  payBank: ["pay_bank", "boolean"],
  payPaystack: ["pay_paystack", "boolean"],
  bankId: ["bank_id", "text"],
  payLink: ["pay_link", "text"],
  payments: ["payments", "jsonb"],
};

export type InvoiceDraft = Omit<Invoice, "id" | "createdAt" | "sentAt">;

/** Tidies an invoice from the editor: drops empty lines and makes numbers numbers. */
export function cleanInvoice(i: InvoiceDraft): InvoiceDraft {
  const items = i.items
    .filter((it) => (it.d ?? "").trim() || Number(it.p))
    .map((it) => {
      const off = Math.min(100, Math.max(0, Number(it.off) || 0));
      return { d: (it.d ?? "").trim(), q: Number(it.q) || 0, p: Number(it.p) || 0, ...(off > 0 ? { off } : {}) };
    });
  return { ...i, no: i.no.trim(), items, billTo: Object.fromEntries(Object.entries(i.billTo ?? {}).map(([k, v]) => [k, String(v ?? "").trim()])) };
}

const GONE = "That invoice isn't here any more.";
const DUP_NO = "That invoice number is already used.";

/**
 * Why an invoice can't be saved, or null. A number another invoice already has is caught when
 * saving, by the unique index on the number (hq_fin_invoices_no), with DUP_NO.
 */
export function invoiceProblem(i: InvoiceDraft) {
  if (!i.billTo.name?.trim()) return "Add who the invoice is for.";
  if (!i.items.some((it) => Number(it.p) > 0)) return "Add at least one line with a price.";
  if (!i.no.trim()) return "Give the invoice a number.";
  return null;
}

/** True when a write failed because another invoice has that number. */
const isDupNo = (e: unknown) => {
  const x = (e ?? {}) as { code?: unknown; constraint?: unknown; message?: unknown };
  return x.code === "23505" && (x.constraint === "hq_fin_invoices_no" || String(x.message ?? "").includes("hq_fin_invoices_no"));
};

/** The "col = $n::cast" pairs patchStmt makes (blank dates and numbers become null), adding their values to params. */
function assignments(patch: Record<string, unknown>, fields: FieldMap, params: unknown[]) {
  const sets: string[] = [];
  for (const [k, v] of Object.entries(patch)) {
    const f = fields[k];
    if (!f) continue;
    const [col, cast] = f;
    params.push(cast === "jsonb" ? JSON.stringify(v ?? null) : v === "" && cast !== "text" ? null : v);
    sets.push(`${col} = $${params.length}::${cast}`);
  }
  return sets;
}

/** A new invoice's writes, for one batch: the row, its fields, when it was sent, and the client's timeline. */
function newInvoiceStmts(iid: string, i: InvoiceDraft, actor: Actor, send: boolean): Stmt[] {
  const sending = send && i.status === "draft";
  const out: Stmt[] = [[`insert into hq_fin_invoices (id, no, created_by) values ($1, $2, $3)`, [iid, i.no, actor.id]]];
  const patch = patchStmt("hq_fin_invoices", iid, { ...i, status: sending ? "sent" : i.status }, INV_FIELDS);
  if (patch) out.push(patch);
  if (sending) out.push([`update hq_fin_invoices set sent_at = now() where id = $1`, [iid]]);
  if (i.clientId) out.push(activityStmt(actor, "client", i.clientId, "invoice", `Invoice ${i.no} created for ${invMoney(invCalc(i).total, i.currency)}`));
  return out;
}

/**
 * Saves an invoice in one round trip. With `keepPayments` (an edit from the editor), payments
 * stay as stored, less the ones at those positions, and an invoice that's gone is an error;
 * otherwise the draft's payments are written.
 */
export async function saveInvoice(id: string | null, draft: InvoiceDraft, actor: Actor, opts: { send?: boolean; keepPayments?: readonly number[] } = {}) {
  const i = cleanInvoice(draft);
  const q = await db();
  const problem = invoiceProblem(i);
  if (problem) {
    // an edit of an invoice that's gone says so first
    if (id && opts.keepPayments && !(await q.query(`select 1 from hq_fin_invoices where id = $1`, [id])).length) throw new Error(GONE);
    throw new Error(problem);
  }
  try {
    if (!id) {
      const iid = newId();
      await q.batch(newInvoiceStmts(iid, i, actor, !!opts.send));
      return iid;
    }
    const sending = opts.send && i.status === "draft";
    const patch: Record<string, unknown> = { ...i, status: sending ? "sent" : i.status };
    if (opts.keepPayments) delete patch.payments;
    const params: unknown[] = [id];
    const sets = assignments(patch, INV_FIELDS, params);
    if (opts.keepPayments) {
      params.push(opts.keepPayments.filter((n) => Number.isInteger(n)));
      sets.push(
        `payments = (select coalesce(jsonb_agg(p.e order by p.n), '[]'::jsonb) from jsonb_array_elements(payments) with ordinality as p(e, n)
          where p.n - 1 <> all($${params.length}::int[]))`,
      );
    }
    if (sending) sets.push(`sent_at = now()`);
    const rows = await q.query(`update hq_fin_invoices set ${[...sets, "updated_at = now()"].join(", ")} where id = $1 returning id`, params);
    if (!rows.length && opts.keepPayments) throw new Error(GONE);
    return id;
  } catch (e) {
    if (isDupNo(e)) throw new Error(DUP_NO);
    throw e;
  }
}

/** Voids or restores an invoice. Returns its number, or null when it's gone. */
export async function setInvoiceStatus(id: string, status: "draft" | "sent" | "void"): Promise<string | null> {
  const rows = await (await db()).query(
    `update hq_fin_invoices set status = $2, sent_at = case when $2 = 'sent' and sent_at is null then now() else sent_at end, updated_at = now() where id = $1 returning no`,
    [id, status],
  );
  return rows[0] ? String(rows[0].no) : null;
}

export async function deleteInvoice(id: string) {
  await (await db()).query(`delete from hq_fin_invoices where id = $1`, [id]);
}

/** Deletes an invoice if it's an unpaid draft: its number, or why not. */
export async function deleteUnpaidDraft(id: string): Promise<{ no: string } | "gone" | "notDraft"> {
  const q = await db();
  const rows = await q.query(`delete from hq_fin_invoices where id = $1 and status = 'draft' and jsonb_array_length(payments) = 0 returning no`, [id]);
  if (rows[0]) return { no: String(rows[0].no) };
  return (await q.query(`select 1 from hq_fin_invoices where id = $1`, [id])).length ? "notDraft" : "gone";
}

/**
 * Records money received against an invoice. A talent invoice paid in full makes the talent's
 * payout; a deal's invoice marks the deal paid. Returns what to tell the person.
 * One read (the invoice, its talent's name and whether a payout exists) and one batch of writes.
 */
export async function recordPayment(id: string, p: InvPayment, actor: Actor) {
  const q = await db();
  const rows = await q.query(
    `select ${INV_COLS}, (select t.name from hq_talents t where t.id = i.talent_id) as "talentName",
       exists (select 1 from hq_fin_payouts po where po.invoice_id = i.id) as "hasPayout"
     from hq_fin_invoices i where i.id = $1`,
    [id],
  );
  if (!rows[0]) throw new Error(GONE);
  const { talentName, hasPayout, ...row } = rows[0];
  const inv = toInvoice(row);
  if (!(Number(p.amt) > 0) && !(Number(p.wht) > 0)) throw new Error("Enter the amount received.");
  const pay = { amt: Number(p.amt) || 0, wht: Number(p.wht) || 0, date: p.date, method: p.method || "Bank transfer", note: p.note ?? "" };
  const payments = [...inv.payments, pay];
  const status = inv.status === "draft" ? "sent" : inv.status;
  // appended in the database, so a payment recorded at the same moment isn't lost
  const write: Stmt[] = [
    [
      `update hq_fin_invoices set payments = payments || $2::jsonb, status = case when status = 'draft' then 'sent' else status end, updated_at = now() where id = $1`,
      [id, JSON.stringify([pay])],
    ],
  ];
  const next = { ...inv, payments, status };
  const c = invCalc(next);
  let message = c.balance <= 0.005 ? `${inv.no} is paid in full.` : `Payment recorded. ${invMoney(c.balance, inv.currency)} left.`;

  if (inv.kind === "talent" && c.balance <= 0.005 && !hasPayout) {
    const po = payoutFor(next);
    write.push([
      `insert into hq_fin_payouts (id, invoice_id, invoice_no, talent_id, deal_id, currency, gross, commission_pct, commission, net, status, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'due', $11) on conflict (invoice_id) do nothing`,
      [newId(), id, inv.no, inv.talentId, inv.dealId, inv.currency, po.gross, po.commissionPct, po.commission, po.net, actor.id],
    ]);
    message = `Paid in full. ${talentName ?? "The talent"}'s payout is ready in Talent payouts.`;
  }
  if (inv.clientId) write.push(activityStmt(actor, "client", inv.clientId, "payment", `Payment of ${invMoney(Number(p.amt) + Number(p.wht || 0), inv.currency)} received for ${inv.no}`));
  if (inv.dealId) {
    write.push([`update hq_deals set extra = jsonb_set(extra, '{paid}', to_jsonb($2::boolean)), updated_at = now() where id = $1`, [inv.dealId, c.balance <= 0.005]]);
  }
  await q.batch(write);
  return message;
}

export async function removePayment(id: string, index: number) {
  const inv = await getInvoice(id);
  if (!inv) throw new Error(GONE);
  const payments = inv.payments.filter((_, n) => n !== index);
  await (await db()).query(`update hq_fin_invoices set payments = $2::jsonb, updated_at = now() where id = $1`, [id, JSON.stringify(payments)]);
}

type RetainerCandidate = { id: string; name: string; service: string; fee: number; currency: string; contactName: string; email: string; phone: string };

const retainerCandidatesRead = (today: string): Read<RetainerCandidate[]> =>
  read(
    `select id, name, service, fee, currency, contact_name as "contactName", email, phone from hq_clients
     where coalesce(nullif(status, ''), 'active') in ('active', 'onboarding', 'offboarding') and coalesce(nullif(billing, ''), 'monthly') = 'monthly'
       and fee > 0 and coalesce(pay_mode, 'invoice') <> 'auto'
       and not exists (select 1 from hq_fin_invoices i where i.client_id = hq_clients.id and i.status <> 'void'
         and (i.period = $1 or to_char(i.issue_date, 'YYYY-MM') = $1))
     order by name`,
    [monthKey(today)],
    (rows) => rows.map((c) => ({ ...c, fee: Number(c.fee) })) as RetainerCandidate[],
  );

/** Draft invoices for every monthly client not yet invoiced this month (auto payers excluded). */
export async function retainerCandidates(today = lagosToday()) {
  return readOne(await db(), retainerCandidatesRead(today));
}

/**
 * Makes those drafts: one read and one batch. Without `settings` the stored invoice settings are
 * used (read in the same round trip).
 */
export async function createRetainerDrafts(settings: InvoiceSettings | null, actor: Actor, monthLabel: string, today = lagosToday()) {
  const q = await db();
  const [list, used, stored] = await readAll(q, [retainerCandidatesRead(today), usedNumbersRead, finSettingsRead]);
  const write: Stmt[] = [];
  const save = async () => {
    try {
      if (write.length) await q.batch(write);
    } catch (e) {
      if (isDupNo(e)) throw new Error(DUP_NO);
      throw e;
    }
  };
  for (const c of list) {
    const no = nextInvNo("client", today.slice(0, 4), used);
    used.push(no);
    const base = blankInvoice("client", today, settings ?? stored, addDays);
    const draft: InvoiceDraft = {
      ...base,
      no,
      currency: c.currency || "NGN",
      clientId: c.id,
      period: monthKey(today),
      billTo: { name: c.name, contact: c.contactName, email: c.email, phone: c.phone },
      items: [{ d: `${c.service || "Retainer"}: ${monthLabel}`, q: 1, p: c.fee }],
    };
    const i = cleanInvoice(draft);
    const problem = invoiceProblem(i);
    if (problem) {
      // the drafts before this one are kept, as when each was saved on its own
      await save();
      throw new Error(problem);
    }
    write.push(...newInvoiceStmts(newId(), i, actor, false));
  }
  await save();
  return list.length;
}

/** What "Invoice from a deal" needs, in one round trip: the deal with its talent, the invoice settings and the numbers in use. */
export async function dealInvoiceInputs(dealId: string) {
  const deal = read(
    `select d.id, d.talent_id as "talentId", d.brand, d.title, d.contact_person as "contactPerson", d.fee, d.currency,
       d.commission_pct as "commissionPct", d.pay_flow as "payFlow", d.usage,
       t.id as "tId", t.name as "tName", t.email as "tEmail", t.phone as "tPhone", t.commission as "tCommission"
     from hq_deals d left join hq_talents t on t.id = d.talent_id where d.id = $1`,
    [dealId],
    (rows) => {
      // as getDeal and getTalent map them, for the fields used
      const r = rows[0];
      if (!r) return null;
      const { tId, tName, tEmail, tPhone, tCommission, ...d } = r;
      return {
        deal: { ...d, fee: num(d.fee), commissionPct: num(d.commissionPct) } as {
          id: string; talentId: string | null; brand: string; title: string; contactPerson: string; fee: number | null; currency: string;
          commissionPct: number | null; payFlow: string; usage: string;
        },
        talent: tId ? { name: tName as string, email: tEmail as string, phone: tPhone as string, commission: num(tCommission) } : null,
      };
    },
  );
  const [found, settings, used] = await readAll(await db(), [deal, finSettingsRead, usedNumbersRead]);
  return { found, settings, used };
}

/* ── Payouts and talent bank details ─────────────────────────────────── */

export type Payout = {
  id: string;
  invoiceId: string | null;
  invoiceNo: string;
  talentId: string | null;
  dealId: string | null;
  currency: string;
  gross: number;
  commissionPct: number | null;
  commission: number;
  net: number;
  status: string;
  paidAt: string;
  ref: string;
  createdAt: string;
};

export const payoutsRead: Read<Payout[]> = read(
  `select id, invoice_id as "invoiceId", invoice_no as "invoiceNo", talent_id as "talentId", deal_id as "dealId", currency, gross,
     commission_pct as "commissionPct", commission, net, status, ${day("paid_at")} as "paidAt", ref, ${iso("created_at")} as "createdAt"
   from hq_fin_payouts order by (status = 'paid'), created_at desc`,
  [],
  (rows) => rows.map((r) => ({ ...r, gross: Number(r.gross), commission: Number(r.commission), net: Number(r.net), commissionPct: num(r.commissionPct) }) as Payout),
);

export async function listPayouts(): Promise<Payout[]> {
  return readOne(await db(), payoutsRead);
}

/** Marks a payout sent. Nothing goes into Finance: commission already counts only DSS's share. */
export async function markPayoutPaid(id: string, paidAt: string, ref: string) {
  await (await db()).query(`update hq_fin_payouts set status = 'paid', paid_at = $2::date, ref = $3, updated_at = now() where id = $1`, [id, paidAt, ref]);
}

export type TalentBank = { bank: string; name: string; number: string };

export async function getTalentBank(talentId: string): Promise<TalentBank | null> {
  const rows = await (await db()).query(`select bank, name, number from hq_fin_talentbank where talent_id = $1`, [talentId]);
  return (rows[0] as TalentBank) ?? null;
}

export const talentBanksRead: Read<Record<string, TalentBank>> = read(`select talent_id, bank, name, number from hq_fin_talentbank`, [], (rows) =>
  Object.fromEntries(rows.map((r) => [r.talent_id, { bank: r.bank, name: r.name, number: r.number }])),
);

export async function listTalentBanks(): Promise<Record<string, TalentBank>> {
  return readOne(await db(), talentBanksRead);
}

export async function saveTalentBank(talentId: string, b: Partial<TalentBank>) {
  await (await db()).query(
    `insert into hq_fin_talentbank (talent_id, bank, name, number, updated_at) values ($1, coalesce($2, ''), coalesce($3, ''), coalesce($4, ''), now())
     on conflict (talent_id) do update set bank = coalesce($2, hq_fin_talentbank.bank), name = coalesce($3, hq_fin_talentbank.name),
       number = coalesce($4, hq_fin_talentbank.number), updated_at = now()`,
    [talentId, b.bank ?? null, b.name ?? null, b.number ?? null],
  );
}
