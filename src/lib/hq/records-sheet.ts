import "server-only";
import * as store from "../desk/db";
import { db } from "../desk/db";
import { readSheetRanges, sheetWriter } from "../desk/sheets";
import * as data from "./data";
import { saveExpense, saveIncome } from "./finance";
import { ownerId } from "./notify";
import { type LedgerRow, buildRecords, lagosStamp } from "./records-model";
import * as sales from "./sales";
import {
  type Cell,
  FULL_TABS,
  LEDGER_TABS,
  type Lookups,
  type Patch,
  TABS,
  TAB_NAMES,
  type TabName,
  buildPatch,
  changeLine,
  colName,
  diffRow,
  filledCells,
  isNewRow,
  missingForNew,
  norm,
} from "./sheet-sync-model";
import * as talent from "./talent";
import type { Rate } from "./talent-model";
import { completeTask } from "./task-ops";

// The "DSS HQ Records" Google Sheet, kept in step with HQ both ways (replacing HQ's scheduled
// task 04, which only copied HQ into it). HQ_RECORDS_SHEET_ID names the sheet, shared with the
// Google service account as an Editor. The rules for who wins live in sheet-sync-model.ts.
//
// A sync: read every tab, put the sheet's edits into HQ, then write HQ back to the sheet and
// remember what was written (hq_sheet_rows) for next time. The area tabs are rewritten in full;
// Income and Expenses are updated in place, row by row, and never lose a row.

const SYSTEM = { name: "Google Sheet", email: "" };
const q = (tab: string) => `'${tab}'`;
const HEADERS = "#headers";

/** The sheet calls, swappable in tests so nothing leaves the machine. */
export type SheetIO = {
  read: (ranges: string[]) => Promise<Record<string, Cell[][]>>;
  clear: (ranges: string[]) => Promise<unknown>;
  /** Writes every range in one call. */
  writeAll: (data: { range: string; values: Cell[][] }[]) => Promise<unknown>;
};

export const sheetIO = (spreadsheetId: string): SheetIO => {
  const w = sheetWriter(spreadsheetId);
  return {
    read: (ranges) => readSheetRanges(spreadsheetId, ranges, { raw: true }),
    clear: (ranges) => w.clear(ranges),
    writeAll: (data) => w.writeAll(data as { range: string; values: (string | number)[][] }[]),
  };
};

/* ── HQ's side ───────────────────────────────────────────────────────── */

async function loadHq() {
  const sql = await db();
  const [people, tasks, clients, contacts, talents, deals, media, pitches, income, expenses] = await Promise.all([
    data.listPeople(),
    data.listTasks(),
    sales.listClientsFull(),
    sales.listContactsFull(),
    talent.listTalents(),
    talent.listDeals(),
    talent.listMedia(),
    talent.listPitches(),
    sql.query(
      `select id, to_char(date, 'YYYY-MM-DD') as date, description, coalesce(nullif(from_name, ''), deal) as party, type as kind, acct, amount::float as amount, currency from hq_fin_income`,
    ) as Promise<LedgerRow[]>,
    sql.query(`select id, to_char(date, 'YYYY-MM-DD') as date, description, vendor as party, cat as kind, acct, amount::float as amount, currency, method from hq_fin_expenses`) as Promise<
      LedgerRow[]
    >,
  ]);
  const rows: Record<TabName, Cell[][]> = {
    ...(buildRecords({ people, tasks, clients, contacts, talents, deals, media, pitches }) as Record<string, Cell[][]>),
    Income: [...income].sort((a, b) => a.date.localeCompare(b.date)).map((r) => [r.id, r.date, r.description, r.party, r.kind, r.acct, r.amount, r.currency]),
    Expenses: [...expenses].sort((a, b) => a.date.localeCompare(b.date)).map((r) => [r.id, r.date, r.description, r.party, r.kind, r.acct, r.amount, r.currency, r.method ?? ""]),
  } as Record<TabName, Cell[][]>;
  const records: Record<TabName, Map<string, Record<string, unknown>>> = {
    Tasks: new Map(tasks.map((x) => [x.id, x])),
    Clients: new Map(clients.map((x) => [x.id, x])),
    CRM: new Map(contacts.map((x) => [x.id, x])),
    Talent: new Map(talents.map((x) => [x.id, x])),
    "Brand tracker": new Map(deals.map((x) => [x.id, x])),
    "Rate cards": new Map(talents.flatMap((t) => t.rates.map((r) => [`${t.id}:${r.id}`, { ...r, talent: t }] as const))),
    "Media list": new Map(media.map((x) => [x.id, x])),
    Pitches: new Map(pitches.map((x) => [x.id, x])),
    Income: new Map(income.map((x) => [x.id, x])),
    Expenses: new Map(expenses.map((x) => [x.id, x])),
  } as Record<TabName, Map<string, Record<string, unknown>>>;
  const lookups: Lookups = {
    people: people.map((p) => ({ id: p.id, name: p.name })),
    clients: clients.map((c) => ({ id: c.id, name: c.name })),
    talents: talents.map((t) => ({ id: t.id, name: t.name })),
    media: media.map((m) => ({ id: m.id, name: m.name })),
  };
  return { rows, records, lookups };
}

/** Puts one row's change into HQ, or creates the row, through HQ's own save functions. */
async function applyToHq(tab: TabName, id: string | null, patch: Patch, current: Record<string, unknown> | null, by: number): Promise<string> {
  const actor = { id: by, ...SYSTEM };
  switch (tab) {
    case "Tasks": {
      const { status, ...rest } = patch as data.TaskInput;
      if (!id) return data.createTask({ ...(patch as data.TaskInput), title: String(patch.title) }, by);
      if (Object.keys(rest).length) await data.updateTask(id, rest);
      // done from the sheet counts as done in HQ: repeats roll on and 12-week tactics tick
      if (status === "done" && current?.status !== "done") await completeTask((await data.getTask(id))!, actor);
      else if (status) await data.updateTask(id, { status });
      return id;
    }
    case "Clients":
      if (!id) return sales.createClient({ status: "onboarding", ...(patch as Partial<sales.Client>), name: String(patch.name) }, by);
      await sales.updateClient(id, patch as Partial<sales.Client>);
      return id;
    case "CRM":
      if (!id) return sales.createContact({ kind: "sales", stage: "new", ...(patch as Partial<sales.Contact>), name: String(patch.name) }, by);
      await sales.updateContact(id, patch as Partial<sales.Contact>);
      return id;
    case "Talent": {
      const out: Patch = {};
      const audience = { ...((current?.audience as object) ?? {}) } as Record<string, unknown>;
      let aud = false;
      for (const [k, v] of Object.entries(patch))
        if (k.startsWith("audience.")) {
          audience[k.slice(9)] = v;
          aud = true;
        } else out[k] = v;
      if (aud) out.audience = audience;
      if (!id) return talent.createTalent({ ...(out as Partial<talent.Talent>), name: String(out.name) }, by);
      await talent.updateTalent(id, out as Partial<talent.Talent>);
      return id;
    }
    case "Brand tracker":
      if (!id) return talent.createDeal({ stage: "prospect", health: "good", currency: "NGN", ...(patch as Partial<talent.Deal>) }, by);
      await talent.updateDeal(id, patch as Partial<talent.Deal>);
      return id;
    case "Rate cards": {
      const t = current!.talent as talent.Talent;
      const rid = id!.split(":")[1];
      await talent.updateTalent(t.id, { rates: t.rates.map((r) => (r.id === rid ? { ...r, ...(patch as Partial<Rate>) } : r)) });
      return id!;
    }
    case "Media list":
      return talent.saveMedia(id, patch as Partial<talent.Media>, by);
    case "Pitches":
      return talent.savePitch(id, { status: "idea", ...(patch as Partial<talent.Pitch>) }, by);
    case "Income":
      await saveIncome(id!, patch, by);
      return id!;
    case "Expenses":
      await saveExpense(id!, patch, by);
      return id!;
  }
}

/* ── One sync ────────────────────────────────────────────────────────── */

export type SyncReport = {
  ok: boolean;
  /** rows changed in HQ from the sheet */
  updated: number;
  /** rows the sheet added */
  created: number;
  /** cells changed on both sides, where HQ was kept */
  conflicts: number;
  /** read-only cells (money, totals) put back */
  putBack: number;
  /** cells or rows that couldn't be read, and tabs skipped */
  problems: string[];
  /** rows now on each tab */
  rows: Record<string, number>;
  /** a tab synced for the first time: its earlier sheet edits weren't read */
  firstTime: string[];
};

/** Claims the sync for 10 minutes, so a scheduled run and "Sync now" never overlap. */
async function claim() {
  const rows = await (await db()).query(
    `insert into hq_settings (key, value) values ('sheet_sync_lock', jsonb_build_object('until', now() + interval '10 minutes'))
     on conflict (key) do update set value = excluded.value, updated_at = now()
     where (hq_settings.value->>'until')::timestamptz < now()
     returning key`,
  );
  return rows.length > 0;
}
const release = async () => (await db()).query(`delete from hq_settings where key = 'sheet_sync_lock'`);

export async function syncRecordsSheet(io: SheetIO): Promise<SyncReport> {
  const report: SyncReport = { ok: true, updated: 0, created: 0, conflicts: 0, putBack: 0, problems: [], rows: {}, firstTime: [] };
  if (!(await claim())) return { ...report, ok: false, problems: ["Another sync is running. Try again in a few minutes."] };
  try {
    const sql = await db();
    const by = (await ownerId()) ?? 0;
    const sheet = await io.read(TAB_NAMES.map((t) => `${q(t)}!A1:Z`));
    const baseRows = (await sql.query(`select tab, row_id as id, cells from hq_sheet_rows`)) as { tab: string; id: string; cells: Cell[] }[];
    const base = new Map(baseRows.map((r) => [`${r.tab}\u0000${r.id}`, r.cells]));
    let hq = await loadHq();
    const skipped = new Set<TabName>();

    /* 1. the sheet's edits into HQ */
    for (const tab of TAB_NAMES) {
      const all = (sheet[tab] ?? []) as Cell[][];
      const headers = all[0] ?? [];
      const known = base.get(`${tab}\u0000${HEADERS}`);
      if (known && known.join("\u0001") !== headers.map((h) => String(h ?? "").trim()).join("\u0001")) {
        skipped.add(tab);
        report.problems.push(`${tab}: the columns changed since the last sync, so this tab was left alone. Put the columns back in their old order.`);
        continue;
      }
      if (!known) {
        // A first sync rewrites the tab, so make sure the sheet is this HQ's: rows it already holds
        // should mostly be records this HQ has. If not (another HQ's data, or the wrong sheet), leave
        // the tab alone rather than overwrite it.
        const ids = all
          .slice(1)
          .map((r) => String(r[0] ?? "").trim())
          .filter(Boolean);
        const mine = ids.filter((id) => hq.records[tab].has(id)).length;
        if (ids.length >= 3 && mine / ids.length < 0.5) {
          skipped.add(tab);
          report.problems.push(
            `${tab}: the sheet already holds ${ids.length} rows and only ${mine} are records this HQ knows, so it was left alone. Check HQ_RECORDS_SHEET_ID points at this HQ's sheet, or clear the tab's rows (keep the header) to start fresh.`,
          );
          continue;
        }
        report.firstTime.push(tab);
        continue;
      }
      const cols = TABS[tab].cols.length;
      for (const raw of all.slice(1)) {
        const row = Array.from({ length: cols }, (_, i) => raw[i] ?? "");
        const id = String(row[0] ?? "").trim();
        if (isNewRow(tab, row)) {
          const { patch, errors } = buildPatch(tab, filledCells(row), hq.lookups, null);
          const missing = missingForNew(tab, patch);
          if (missing || errors.length) {
            report.problems.push(`${tab}: a new row (${String(row[1] ?? row[2] ?? "").slice(0, 60)}) wasn't added: ${missing ? `it needs ${missing}` : errors.join("; ")}`);
            continue;
          }
          const nid = await applyToHq(tab, null, patch, null, by);
          report.created++;
          await store.audit({ actor: SYSTEM.name, actorEmail: "", action: "sheet.create", target: `${tab}: ${nid}`, summary: `Added from the Google Sheet: ${tab}, "${String(patch.title ?? patch.name ?? patch.brand ?? patch.angle ?? "").slice(0, 80)}"`, changes: null });
          continue;
        }
        if (!id) {
          if (row.some((c) => String(c ?? "").trim())) report.problems.push(`${tab}: rows can't be added here from the sheet (${String(row[2] ?? row[1] ?? "").slice(0, 60)}). Add them in HQ.`);
          continue;
        }
        const was = base.get(`${tab}\u0000${id}`);
        const now = hq.rows[tab].find((r) => String(r[0]) === id);
        const current = hq.records[tab].get(id) ?? null;
        if (!was || !now || !current) continue;
        const d = diffRow(tab, was, row, now);
        for (const c of d.conflicts) {
          report.conflicts++;
          await store.audit({ actor: SYSTEM.name, actorEmail: "", action: "sheet.conflict", target: `${tab}: ${String(now[1] ?? id)}`, summary: changeLine(headers, c, "conflict"), changes: null });
        }
        for (const c of d.readOnly) {
          report.putBack++;
          await store.audit({ actor: SYSTEM.name, actorEmail: "", action: "sheet.readonly", target: `${tab}: ${String(now[1] ?? id)}`, summary: changeLine(headers, c, "readOnly"), changes: null });
        }
        if (!Object.keys(d.apply).length) continue;
        const { patch, errors } = buildPatch(tab, d.apply, hq.lookups, current);
        for (const e of errors) report.problems.push(`${String(now[1] ?? id)}: ${e}`);
        if (!Object.keys(patch).length) continue;
        await applyToHq(tab, id, patch, current, by);
        report.updated++;
        const changed = Object.keys(d.apply)
          .map(Number)
          .map((i) => `${colName(headers, i)}: "${norm(TABS[tab].cols[i], now[i])}" to "${norm(TABS[tab].cols[i], row[i])}"`);
        await store.audit({ actor: SYSTEM.name, actorEmail: "", action: "sheet.update", target: `${tab}: ${String(now[1] ?? id)}`, summary: `Changed in the Google Sheet. ${changed.join("; ")}`.slice(0, 1000), changes: null });
      }
    }

    /* 2. HQ back into the sheet. Every tab is cleared in one call and written in one more, because
       the Cloudflare free plan allows 50 outside calls per request, database queries included. */
    if (report.created || report.updated) hq = await loadHq();
    const written: Record<string, Cell[][]> = {};
    for (const tab of FULL_TABS) {
      if (skipped.has(tab)) continue;
      written[tab] = hq.rows[tab];
    }
    for (const tab of LEDGER_TABS) {
      if (skipped.has(tab)) continue;
      // in place: the sheet's order is kept, rows HQ no longer has stay, and new ones go at the end
      const byId = new Map(hq.rows[tab].map((r) => [String(r[0]), r]));
      const kept = ((sheet[tab] ?? []) as Cell[][]).slice(1).filter((r) => String(r[0] ?? "").trim());
      const seen = new Set(kept.map((r) => String(r[0]).trim()));
      const rows = [...kept.map((r) => byId.get(String(r[0]).trim()) ?? r), ...hq.rows[tab].filter((r) => !seen.has(String(r[0])))];
      written[tab] = rows;
    }
    const tabs = Object.keys(written) as TabName[];
    if (tabs.length) await io.clear(tabs.map((tab) => `${q(tab)}!A2:Z`));
    await io.writeAll([...tabs.map((tab) => ({ range: `${q(tab)}!A2`, values: written[tab] })), { range: `${q("Read me")}!B4`, values: [[lagosStamp()]] }]);

    /* 3. remember what the sheet now holds, in one transaction */
    const remember: [string, unknown[]][] = [];
    for (const tab of tabs) {
      const headers = ((sheet[tab] ?? [])[0] ?? []).map((h) => String(h ?? "").trim());
      remember.push([`delete from hq_sheet_rows where tab = $1`, [tab]]);
      const rows = [[HEADERS, headers] as const, ...written[tab].map((r) => [String(r[0]), r] as const)];
      for (let i = 0; i < rows.length; i += 500) {
        const chunk = rows.slice(i, i + 500);
        remember.push([
          `insert into hq_sheet_rows (tab, row_id, cells) select $1, x.id, x.cells from jsonb_to_recordset($2::jsonb) as x(id text, cells jsonb) on conflict do nothing`,
          [tab, JSON.stringify(chunk.map(([id, cells]) => ({ id, cells })))],
        ]);
      }
      report.rows[tab] = written[tab].length;
    }
    if (remember.length) await sql.batch(remember);
    await saveStatus(report);
    return report;
  } catch (e) {
    const failed = { ...report, ok: false, problems: [...report.problems, e instanceof Error ? e.message : String(e)] };
    await saveStatus(failed);
    return failed;
  } finally {
    await release();
  }
}

/* ── How the last sync went, for Settings ────────────────────────────── */

export type SyncStatus = SyncReport & { at: string };

async function saveStatus(r: SyncReport) {
  await (await db()).query(
    `insert into hq_settings (key, value) values ('sheet_sync', $1::jsonb) on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [JSON.stringify({ ...r, problems: r.problems.slice(0, 20), at: new Date().toISOString() })],
  );
}

export async function lastSheetSync(): Promise<SyncStatus | null> {
  const rows = (await (await db()).query(`select value from hq_settings where key = 'sheet_sync'`)) as { value: SyncStatus }[];
  return rows[0]?.value ?? null;
}

export const recordsSheetId = () => process.env.HQ_RECORDS_SHEET_ID ?? "";
/** The sheet and the service account are both set up. */
export const recordsSheetOn = () => Boolean(recordsSheetId() && process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_PRIVATE_KEY);

/** Syncs now, if it's set up. */
export const syncRecordsSheetNow = () => syncRecordsSheet(sheetIO(recordsSheetId()));
export const recordsSheetUrl = () => (recordsSheetId() ? `https://docs.google.com/spreadsheets/d/${recordsSheetId()}/edit` : "");

/* ── Bringing in a copy of the sheet ─────────────────────────────────── */

const TABLES: Partial<Record<TabName, string>> = {
  Tasks: "hq_tasks",
  Clients: "hq_clients",
  CRM: "hq_contacts",
  Talent: "hq_talents",
  "Brand tracker": "hq_deals",
  "Media list": "hq_media",
  Pitches: "hq_pitches",
};

/**
 * Seeds HQ from a downloaded copy of the Records sheet, on top of what HQ already holds (usually
 * just imported from the HQ export). Rows the copy has that HQ doesn't are added under their HQ
 * ids. With `edits`, every other difference also counts as a sheet edit and goes in by the sync's
 * usual rules (money read-only, HQ's own save functions, logged in Activity); leave it off when HQ
 * came from an export of the same data, since the old HQ wrote some cells differently (stage
 * wording, blanks where Savvy HQ keeps a default) and those would read as edits. Nothing is written
 * to Google, and the sync's memory is cleared afterwards, so the first real sync starts fresh.
 */
/** Every tab of the live Records sheet, read exactly as a sync reads it. Writes nothing to Google. */
export async function readRecordsSheet(): Promise<Record<string, Cell[][]>> {
  const id = process.env.HQ_RECORDS_SHEET_ID;
  if (!id) throw new Error("HQ_RECORDS_SHEET_ID isn't set.");
  return sheetIO(id).read(TAB_NAMES.map((t) => `${q(t)}!A1:Z`));
}

export async function adoptSheetCopy(copy: Record<string, Cell[][]>, opts: { edits?: boolean } = {}): Promise<SyncReport & { added: number }> {
  const sql = await db();
  const by = (await ownerId()) ?? 0;
  let hq = await loadHq();
  let added = 0;
  const problems: string[] = [];

  // rows HQ has never seen, kept under the id the sheet gives them
  for (const tab of TAB_NAMES) {
    const table = TABLES[tab];
    if (!table) continue;
    const cols = TABS[tab].cols.length;
    for (const raw of (copy[tab] ?? []).slice(1)) {
      const row = Array.from({ length: cols }, (_, i) => raw[i] ?? "");
      const id = String(row[0] ?? "").trim();
      if (!id || hq.records[tab].has(id)) continue;
      const { patch, errors } = buildPatch(tab, filledCells(row), hq.lookups, null);
      const missing = missingForNew(tab, patch);
      if (missing || errors.length) {
        problems.push(`${tab} ${id}: not added: ${missing ? `it needs ${missing}` : errors.join("; ")}`);
        continue;
      }
      const nid = await applyToHq(tab, null, patch, null, by);
      await sql.query(`update ${table} set id = $1 where id = $2`, [id, nid]);
      await store.audit({ actor: SYSTEM.name, actorEmail: "", action: "sheet.create", target: `${tab}: ${id}`, summary: `Added from a copy of the Records sheet: ${tab}, "${String(patch.title ?? patch.name ?? patch.brand ?? "").slice(0, 80)}"`, changes: null });
      added++;
    }
  }

  const none: SyncReport = { ok: true, updated: 0, created: 0, conflicts: 0, putBack: 0, problems: [], rows: {}, firstTime: [] };
  if (!opts.edits) return { ...none, added, problems };

  // HQ as it stands is the baseline, so every difference in the copy reads as a sheet edit
  hq = await loadHq();
  await sql.query(`delete from hq_sheet_rows`);
  for (const tab of TAB_NAMES) {
    const headers = ((copy[tab] ?? [])[0] ?? []).map((h) => String(h ?? "").trim());
    const rows = [[HEADERS, headers] as const, ...hq.rows[tab].map((r) => [String(r[0]), r] as const)];
    for (let i = 0; i < rows.length; i += 500)
      await sql.query(`insert into hq_sheet_rows (tab, row_id, cells) select $1, x.id, x.cells from jsonb_to_recordset($2::jsonb) as x(id text, cells jsonb) on conflict do nothing`, [
        tab,
        JSON.stringify(rows.slice(i, i + 500).map(([id, cells]) => ({ id, cells }))),
      ]);
  }
  const quiet: SheetIO = { read: async () => structuredClone(copy), clear: async () => ({}), writeAll: async () => ({}) };
  const report = await syncRecordsSheet(quiet);
  await sql.query(`delete from hq_sheet_rows`);
  await sql.query(`delete from hq_settings where key = 'sheet_sync'`);
  return { ...report, added, problems: [...problems, ...report.problems] };
}
