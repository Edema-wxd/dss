import { EXP_CATS, INC_TYPES } from "./finance-model";
import { CLIENT_STATUS, HEALTH, label, stagesFor } from "./sales-model";

type Pairs = readonly (readonly [string, string])[];
import { COSTS, DEAL_STAGES, MEDIA_STATUS, MEDIA_TYPES, PACKAGES, PITCH_STATUS, REGIONS, TALENT_STATUS } from "./talent-model";
import { PRIORITIES, TASK_STATUS } from "./work";

// The two-way sync with the "DSS HQ Records" Google Sheet. Pure, so it can be tested; sheet-sync.ts
// does the reading and writing.
//
// Every sync remembers each row as it was last written to the sheet (the baseline). Comparing a
// cell in the sheet and in HQ with the baseline says who changed it:
//   - changed in the sheet only: the sheet's value goes into HQ
//   - changed in both, differently: HQ wins, and the sheet edit is logged so nothing vanishes
//   - changed in HQ only, or nowhere: HQ's value is written to the sheet
// Money columns (fees, deal amounts, commission, rates, ledger amounts) and worked-out columns
// (totals, counts, latest status) are read-only: edits there are put back and logged.
// A row with a blank id and a name is new: it's created in HQ, on tabs that allow it.

export type Cell = string | number | boolean | null | undefined;

/** How a column reads, and where it goes in HQ. `field` is the HQ field; no field means read-only. */
type Col = { field?: string; kind: Kind; list?: Pairs; money?: boolean };
type Kind = "id" | "text" | "date" | "number" | "list" | "label" | "key" | "person" | "client" | "talent" | "media" | "forKey" | "goals" | "contact" | "crmKind" | "stage" | "payFlow" | "ro";

const ro: Col = { kind: "ro" };
const money: Col = { kind: "ro", money: true };

export const TABS = {
  Tasks: {
    create: true,
    cols: [
      { kind: "id" },
      { field: "title", kind: "text" },
      { field: "assigneeId", kind: "person" },
      { field: "due", kind: "date" },
      { field: "status", kind: "label", list: TASK_STATUS },
      { field: "priority", kind: "label", list: PRIORITIES },
      { field: "clientId", kind: "client" },
      { field: "notes", kind: "text" },
      ro, // done date
    ],
  },
  Clients: {
    create: true,
    cols: [
      { kind: "id" },
      { field: "name", kind: "text" },
      { field: "service", kind: "text" },
      { field: "status", kind: "key", list: CLIENT_STATUS },
      { field: "health", kind: "label", list: HEALTH },
      money, // fee
      money, // currency of the fee
      { field: "billing", kind: "text" },
      { field: "startDate", kind: "date" },
      { field: "endDate", kind: "date" },
      { kind: "contact" }, // "Name (Role)"
      { field: "nextDeliverable", kind: "text" },
      { field: "nextDate", kind: "date" },
    ],
  },
  CRM: {
    create: true,
    cols: [
      { kind: "id" },
      { field: "name", kind: "text" },
      { field: "company", kind: "text" },
      { field: "kind", kind: "crmKind" },
      { field: "stage", kind: "stage" },
      { field: "industry", kind: "text" },
      { field: "location", kind: "text" },
      { field: "service", kind: "text" }, // relType for talent relationships
      { field: "source", kind: "text" },
      { field: "ownerId", kind: "person" },
      { field: "nextDate", kind: "date" },
      { field: "notes", kind: "text" },
    ],
  },
  Talent: {
    create: true,
    cols: [
      { kind: "id" },
      { field: "name", kind: "text" },
      { field: "category", kind: "text" },
      { field: "status", kind: "label", list: TALENT_STATUS },
      { field: "package", kind: "label", list: PACKAGES },
      money, // commission
      { field: "payFlow", kind: "payFlow" },
      { field: "coManager", kind: "text" },
      { field: "goals", kind: "goals" },
      { field: "interests", kind: "list" },
      { field: "industries", kind: "list" },
      { field: "avoid", kind: "list" },
      { field: "partners", kind: "list" },
      ro, // total followers
      ro, // socials
      { field: "audience.female", kind: "number" },
      { field: "audience.male", kind: "number" },
      ro, // age bands
      { field: "audience.locations", kind: "text" },
    ],
  },
  "Brand tracker": {
    create: true,
    cols: [
      { kind: "id" },
      { field: "talentId", kind: "talent" },
      { field: "brand", kind: "text" },
      { field: "title", kind: "text" },
      { field: "stage", kind: "label", list: DEAL_STAGES },
      { field: "health", kind: "label", list: HEALTH },
      { field: "contactPerson", kind: "text" },
      { field: "contactRole", kind: "text" },
      money, // proposed
      money, // fee
      money, // received
      money, // currency
      money, // commission %
      ro, // deliverables done
      ro, // deliverables in all
      { field: "nextStep", kind: "text" },
      { field: "nextDate", kind: "date" },
      ro, // latest status
    ],
  },
  "Rate cards": {
    create: false,
    cols: [{ kind: "id" }, ro, { field: "platform", kind: "text" }, { field: "item", kind: "text" }, money, money, { field: "notes", kind: "text" }],
  },
  "Media list": {
    create: true,
    cols: [
      { kind: "id" },
      { field: "name", kind: "text" },
      { field: "type", kind: "label", list: MEDIA_TYPES },
      { field: "show", kind: "text" },
      { field: "host", kind: "text" },
      { field: "industries", kind: "list" },
      { field: "city", kind: "text" },
      { field: "region", kind: "label", list: REGIONS },
      { field: "reach", kind: "text" },
      { field: "cost", kind: "label", list: COSTS },
      { field: "contactName", kind: "text" },
      { field: "contactRole", kind: "text" },
      { field: "email", kind: "text" },
      { field: "phone", kind: "text" },
      { field: "link", kind: "text" },
      { field: "status", kind: "label", list: MEDIA_STATUS },
      { field: "nextDate", kind: "date" },
      { field: "howToPitch", kind: "text" },
      { field: "notes", kind: "text" },
    ],
  },
  Pitches: {
    create: true,
    cols: [
      { kind: "id" },
      { field: "forKey", kind: "forKey" },
      { field: "outletId", kind: "media" },
      { field: "angle", kind: "text" },
      { field: "status", kind: "label", list: PITCH_STATUS },
      { field: "pitchedOn", kind: "date" },
      { field: "runDate", kind: "date" },
      { field: "link", kind: "text" },
      { field: "ownerId", kind: "person" },
      { field: "nextDate", kind: "date" },
      ro, // latest status
    ],
  },
  Income: {
    create: false,
    cols: [
      { kind: "id" },
      { field: "date", kind: "date" },
      { field: "description", kind: "text" },
      { field: "from", kind: "text" },
      { field: "type", kind: "key", list: INC_TYPES.map(([k, l]) => [k, l] as const) },
      { field: "acct", kind: "text" },
      money, // amount
      money, // currency
    ],
  },
  Expenses: {
    create: false,
    cols: [
      { kind: "id" },
      { field: "date", kind: "date" },
      { field: "description", kind: "text" },
      { field: "vendor", kind: "text" },
      { field: "cat", kind: "key", list: EXP_CATS.map(([k, l]) => [k, l] as const) },
      { field: "acct", kind: "text" },
      money, // amount
      money, // currency
      { field: "method", kind: "text" },
    ],
  },
} satisfies Record<string, { create: boolean; cols: Col[] }>;

export type TabName = keyof typeof TABS;
export const TAB_NAMES = Object.keys(TABS) as TabName[];
/** Tabs rewritten in full from HQ on each sync; the ledgers are updated in place instead. */
export const FULL_TABS: TabName[] = ["Tasks", "Clients", "CRM", "Talent", "Brand tracker", "Rate cards", "Media list", "Pitches"];
export const LEDGER_TABS: TabName[] = ["Income", "Expenses"];

/* ── Reading cells ───────────────────────────────────────────────────── */

const isoOfSerial = (n: number) => new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 864e5).toISOString().slice(0, 10);

/** A date as YYYY-MM-DD, from what HQ wrote or what someone typed (2026-12-07, 7/12/2026, or a Sheets date). */
export function readDate(v: Cell): string | null {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v === "number") return isoOfSerial(v);
  const s = String(v).trim();
  if (!s) return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  return null;
}

const text = (v: Cell) =>
  String(v ?? "")
    .replace(/\r\n/g, "\n")
    .trim();

/** A cell as one comparable string, so "2026-12-07" and the same date typed into Sheets match. */
export function norm(col: Col, v: Cell): string {
  if (col.kind === "date") return readDate(v) ?? text(v);
  if (col.kind === "number" || col.money) {
    const s = text(v).replace(/,/g, "");
    return s !== "" && Number.isFinite(Number(s)) ? String(Number(s)) : s;
  }
  return text(v);
}

/* ── Names and labels back to HQ's ids and keys ──────────────────────── */

type Named = { id: string | number; name: string };
export type Lookups = { people: Named[]; clients: Named[]; talents: Named[]; media: Named[] };

/** By full name, or by first name when only one person has it. Case doesn't matter. */
export function byName<T extends Named>(list: readonly T[], s: string): T | undefined {
  const n = s.trim().toLowerCase();
  if (!n) return undefined;
  const full = list.filter((x) => x.name.trim().toLowerCase() === n);
  if (full.length === 1) return full[0];
  const first = list.filter((x) => x.name.trim().split(/\s+/)[0].toLowerCase() === n);
  return first.length === 1 ? first[0] : undefined;
}

/** A label as shown in the sheet, or the key itself, back to the key. */
export const keyOf = (list: Pairs, s: string) => {
  const n = s.trim().toLowerCase();
  return list.find(([k, l]) => k.toLowerCase() === n || String(l).toLowerCase() === n)?.[0];
};

const list = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

export type Patch = Record<string, unknown>;
type Built = { patch: Patch; errors: string[] };

/**
 * The HQ change for some of a row's cells. `current` is the record in HQ (for the CRM stage,
 * which depends on the kind, and the goals' done dates). Cells that can't be read are reported,
 * not applied.
 */
export function buildPatch(tab: TabName, cells: Record<number, Cell>, lk: Lookups, current: Record<string, unknown> | null): Built {
  const cols = TABS[tab].cols as Col[];
  const patch: Patch = {};
  const errors: string[] = [];
  const crmKind = (): string => String(patch.kind ?? current?.kind ?? "sales");
  // the CRM kind first, so a stage label is read for the right kind
  const order = Object.keys(cells)
    .map(Number)
    .sort((a, b) => (cols[a]?.kind === "crmKind" ? -1 : cols[b]?.kind === "crmKind" ? 1 : a - b));
  for (const i of order) {
    const c = cols[i];
    if (!c || c.kind === "id" || c.kind === "ro") continue;
    const raw = text(cells[i]);
    const name = `${tab} column ${i + 1}`;
    const bad = (why: string) => errors.push(`${name}: ${why}`);
    switch (c.kind) {
      case "text":
        patch[c.field!] = raw;
        break;
      case "date": {
        const d = readDate(cells[i]);
        if (d === null) bad(`"${raw}" isn't a date (use 2026-12-07)`);
        else patch[c.field!] = d;
        break;
      }
      case "number": {
        const s = raw.replace(/[,%]/g, "");
        if (s === "") patch[c.field!] = null;
        else if (Number.isFinite(Number(s))) patch[c.field!] = Number(s);
        else bad(`"${raw}" isn't a number`);
        break;
      }
      case "list":
        patch[c.field!] = list(raw);
        break;
      case "label":
      case "key": {
        if (!raw && c.kind === "label") {
          patch[c.field!] = "";
          break;
        }
        const k = keyOf(c.list!, raw);
        if (k === undefined) bad(`"${raw}" isn't one of: ${c.list!.map(([, l]) => l).join(", ")}`);
        else patch[c.field!] = k;
        break;
      }
      case "person":
      case "client":
      case "talent":
      case "media": {
        if (!raw) {
          patch[c.field!] = null;
          break;
        }
        const pool = c.kind === "person" ? lk.people : c.kind === "client" ? lk.clients : c.kind === "talent" ? lk.talents : lk.media;
        const hit = byName(pool, raw);
        if (!hit) bad(`no ${c.kind === "person" ? "team member" : c.kind} called "${raw}"`);
        else patch[c.field!] = hit.id;
        break;
      }
      case "forKey": {
        const n = raw.toLowerCase();
        if (n === "digital savvy studios" || n === "dss") patch.forKey = "dss";
        else if (n.startsWith("janefrances")) patch.forKey = "jane";
        else {
          const cl = byName(lk.clients, raw);
          const tl = byName(lk.talents, raw);
          if (cl) patch.forKey = `client:${cl.id}`;
          else if (tl) patch.forKey = `talent:${tl.id}`;
          else bad(`no client or talent called "${raw}"`);
        }
        break;
      }
      case "goals": {
        const before = (Array.isArray(current?.goals) ? current.goals : []) as { t: string; done: boolean; at?: string; doneAt?: string | null }[];
        patch.goals = raw
          .split("|")
          .map((g) => g.trim())
          .filter(Boolean)
          .map((g) => {
            const done = /^\[done\]\s*/i.test(g);
            const t = g.replace(/^\[done\]\s*/i, "");
            const was = before.find((x) => x.t === t);
            return { ...(was ?? {}), t, done };
          });
        break;
      }
      case "contact": {
        const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(raw);
        patch.contactName = m ? m[1].trim() : raw;
        patch.contactRole = m ? m[2].trim() : "";
        break;
      }
      case "crmKind":
        patch.kind = /talent/i.test(raw) ? "talent" : "sales";
        break;
      case "stage": {
        const k = keyOf(stagesFor(crmKind()), raw);
        if (k === undefined) bad(`"${raw}" isn't a stage for ${crmKind() === "talent" ? "talent relationships" : "DSS sales"}`);
        else patch.stage = k;
        break;
      }
      case "payFlow":
        patch.payFlow = /talent/i.test(raw) ? "direct" : "via_dss";
        break;
    }
  }
  // the CRM's service column holds the relationship type for talent relationships
  if (tab === "CRM" && "service" in patch && crmKind() === "talent") {
    patch.relType = patch.service;
    delete patch.service;
  }
  return { patch, errors };
}

/* ── Who changed what ────────────────────────────────────────────────── */

export type CellChange = { col: number; sheet: string; hq: string };
export type RowDiff = {
  /** cells to copy from the sheet into HQ */
  apply: Record<number, Cell>;
  /** changed in both: HQ's value stays */
  conflicts: CellChange[];
  /** changed in the sheet but read-only (money or worked out): put back */
  readOnly: CellChange[];
};

/** Compares one row's sheet, HQ and baseline cells. */
export function diffRow(tab: TabName, base: readonly Cell[], sheet: readonly Cell[], hq: readonly Cell[]): RowDiff {
  const cols = TABS[tab].cols as Col[];
  const out: RowDiff = { apply: {}, conflicts: [], readOnly: [] };
  cols.forEach((c, i) => {
    if (c.kind === "id") return;
    const b = norm(c, base[i]);
    const s = norm(c, sheet[i]);
    const h = norm(c, hq[i]);
    if (s === b) return;
    if (c.kind === "ro") {
      if (s !== h) out.readOnly.push({ col: i, sheet: s, hq: h });
      return;
    }
    if (h !== b && s !== h) out.conflicts.push({ col: i, sheet: s, hq: h });
    else if (h === b) out.apply[i] = sheet[i];
  });
  return out;
}

/** A row the sheet added: no id, but a name (or a title, or a brand). */
export function isNewRow(tab: TabName, row: readonly Cell[]) {
  if (!TABS[tab].create || text(row[0])) return false;
  return row.slice(1).some((c) => text(c) !== "");
}

/** The cells of a new row worth reading: every one that isn't blank. */
export const filledCells = (row: readonly Cell[]) => Object.fromEntries(row.map((c, i) => [i, c] as const).filter(([i, c]) => i > 0 && text(c) !== "")) as Record<number, Cell>;

/** What a new row needs before HQ can create it. */
export function missingForNew(tab: TabName, p: Patch): string | null {
  if (tab === "Tasks") return p.title ? null : "a title";
  if (tab === "Brand tracker") return !p.talentId ? "a talent" : !p.brand ? "a brand" : null;
  if (tab === "Pitches") return p.forKey ? null : "who it's for";
  return p.name ? null : "a name";
}

/** The column's heading for a log line, from the sheet's own header row. */
export const colName = (headers: readonly Cell[], col: number) => text(headers[col]) || `column ${col + 1}`;

/** A short "Title: was, now" line for the Activity log. No money ever reaches it: read-only cells only say they were put back. */
export const changeLine = (headers: readonly Cell[], c: CellChange, kind: "conflict" | "readOnly") =>
  kind === "readOnly" ? `${colName(headers, c.col)} is read-only in the sheet, so it was put back` : `${colName(headers, c.col)}: sheet "${c.sheet}", HQ "${c.hq}" (HQ kept)`;

export { label };
