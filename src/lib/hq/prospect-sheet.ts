import { type Cadence, type MarketKey, type Message, PROSPECT_STAGES, guessMarket, marketOf } from "./calling-model";
import { type Cell, type Sheet, serialDate } from "./xlsx-read";

// Turns an uploaded outreach workbook into prospect lists and written messages. Columns are found
// by their headings, so their order doesn't matter and extra ones are ignored. A tab with a
// business name and a stage or contact column is a list of prospects; a tab with "Touch 1", "Touch 2"
// columns holds messages, matched to prospects by business name.

/** One prospect as the browser sends it. The server cleans every field again. */
export type UploadRow = {
  name: string;
  rank: number | null;
  area: string;
  type: string;
  score: number | null;
  tier: string;
  deckPlan: string;
  deckNote: string;
  why: string;
  fix: string;
  decisionMaker: string;
  firstChannel: string;
  contact: string;
  service: string;
  opener: string;
  hook: string;
  slide: string;
  objection: string;
  answer: string;
  stage: string;
  nextAction: string;
  nextDate: string;
  firstTouch: string;
  lastTouch: string;
  touches: number;
  deckSent: string;
  notes: string;
  outcome: string;
  proposalValue: number | null;
  followers: number | null;
  messages: Message[];
};

export type UploadList = { name: string; market: MarketKey; cadence: Cadence; rows: UploadRow[] };
export type UploadMessages = { name: string; messages: Message[] };
export type Workbook = { lists: UploadList[]; messages: UploadMessages[]; skipped: string[] };

type Kind = "text" | "number" | "date" | "stage";
const COLUMNS: readonly [keyof UploadRow, RegExp, Kind][] = [
  ["rank", /^(rank|no\.?|#)$/, "number"],
  ["name", /^(salon|studio|business|business name|company|company name|brand|name|prospect)$/, "text"],
  ["area", /^(area|location|city|address)$/, "text"],
  ["type", /^(type|industry|category)$/, "text"],
  ["score", /^score/, "number"],
  ["tier", /^tier$/, "text"],
  ["deckPlan", /^deck plan$/, "text"],
  ["deckNote", /^deck decision/, "text"],
  ["why", /^why this call$/, "text"],
  ["fix", /^fix before contact$/, "text"],
  ["decisionMaker", /^(decision maker|contact name|founder|owner)$/, "text"],
  ["firstChannel", /^first channel$/, "text"],
  ["contact", /^(verified contact|contact|contact details|phone|email|phone or whatsapp)$/, "text"],
  ["service", /^lead service/, "text"],
  ["opener", /^suggested opener/, "text"],
  ["hook", /^opening hook$/, "text"],
  ["slide", /^deck slide/, "text"],
  ["objection", /^likely objection$/, "text"],
  ["answer", /^how to answer/, "text"],
  ["stage", /^(stage|status)$/, "stage"],
  ["nextAction", /^next action$/, "text"],
  ["nextDate", /^next action date$/, "date"],
  ["firstTouch", /^first touch date$/, "date"],
  ["lastTouch", /^last touch date$/, "date"],
  ["touches", /^touches$/, "number"],
  ["deckSent", /^deck sent date$/, "date"],
  ["notes", /^(reply and call notes|notes)$/, "text"],
  ["outcome", /^outcome/, "text"],
  ["proposalValue", /^proposal value/, "number"],
  ["followers", /^instagram followers$/, "number"],
];

const str = (v: Cell | undefined) => (v === null || v === undefined || /^\s*n\/a\s*$/i.test(String(v)) ? "" : String(v).trim());
const num = (v: Cell | undefined) => {
  const n = typeof v === "number" ? v : str(v) ? Number(str(v).replace(/[,\s]/g, "")) : NaN;
  return Number.isFinite(n) ? n : null;
};
export const stageKey = (v: string) => PROSPECT_STAGES.find(([k, label]) => label.toLowerCase() === v.toLowerCase() || k === v)?.[0] ?? "";
/** Business names match whatever their case, accents, spacing and punctuation. */
export const nameKey = (v: string) =>
  v
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

const heading = (v: Cell | undefined) => str(v).toLowerCase().replace(/\s+/g, " ");

function readList(sheet: Sheet): UploadList | null {
  const at = sheet.rows.slice(0, 12).findIndex((r) => {
    const hs = r.map(heading);
    return hs.some((h) => COLUMNS[1][1].test(h)) && hs.some((h) => /^(stage|verified contact|contact|phone|email)$/.test(h));
  });
  if (at < 0) return null;
  const heads = sheet.rows[at].map(heading);
  // several columns can feed one text field: separate Phone and Email columns both describe the contact
  const cols = COLUMNS.map(([key, re, kind]) => ({ key, kind, idx: heads.flatMap((h, i) => (re.test(h) ? [i] : [])) })).filter((c) => c.idx.length);
  const rows: UploadRow[] = [];
  for (const r of sheet.rows.slice(at + 1)) {
    const row: Record<string, unknown> = {};
    for (const [key, , kind] of COLUMNS) row[key] = kind === "number" ? null : "";
    for (const { key, kind, idx } of cols) {
      const first = r[idx[0]];
      row[key] =
        kind === "number" ? num(first) : kind === "date" ? serialDate(first) : kind === "stage" ? stageKey(str(first)) : idx.slice(0, key === "contact" ? undefined : 1).map((i) => str(r[i])).filter(Boolean).join("; ");
    }
    if (!row.name) continue;
    rows.push({ ...(row as UploadRow), touches: (row.touches as number | null) ?? 0, stage: (row.stage as string) || "research", messages: [] });
  }
  if (!rows.length) return null;
  const market = guessMarket(sheet.name);
  return { name: sheet.name, market, cadence: marketOf(market).cadence, rows };
}

function readMessages(sheet: Sheet): UploadMessages[] | null {
  const at = sheet.rows.slice(0, 12).findIndex((r) => r.some((c) => /^touch [1-6]\b.*:/.test(heading(c))) && r.some((c) => COLUMNS[1][1].test(heading(c))));
  if (at < 0) return null;
  const heads = sheet.rows[at].map(heading);
  const nameAt = heads.findIndex((h) => COLUMNS[1][1].test(h));
  const find = (re: RegExp) => heads.findIndex((h) => re.test(h));
  const channelAt = find(/^channel/);
  const dmAt = find(/^round 3 dm/);
  const touches = [1, 2, 3, 4, 5, 6].map((n) => ({
    n,
    body: find(new RegExp(`^touch ${n}\\b(?! (subject|channel)).*:`)),
    subject: n === 1 ? find(/^(subject|touch 1 subject)/) : find(new RegExp(`^touch ${n} subject`)),
    channel: n === 1 ? channelAt : find(new RegExp(`^touch ${n} channel`)),
  }));
  const out: UploadMessages[] = [];
  for (const r of sheet.rows.slice(at + 1)) {
    const name = str(r[nameAt]);
    if (!name) continue;
    const messages: Message[] = touches
      .filter((t) => t.body >= 0 && str(r[t.body]))
      .map((t) => ({ touch: t.n, subject: t.subject >= 0 ? str(r[t.subject]) : "", body: str(r[t.body]), channel: t.channel >= 0 ? str(r[t.channel]) : "" }));
    if (dmAt >= 0 && str(r[dmAt])) messages.push({ touch: 5, subject: "", body: str(r[dmAt]), channel: "Instagram DM", dm: true });
    if (messages.length) out.push({ name, messages });
  }
  return out.length ? out : null;
}

/** Everything useful in a workbook. Messages for businesses in its own lists are put on them; the rest are returned apart. */
export function readWorkbook(sheets: readonly Sheet[]): Workbook {
  const lists: UploadList[] = [];
  const loose: UploadMessages[] = [];
  const skipped: string[] = [];
  for (const s of sheets) {
    const messages = readMessages(s);
    if (messages) {
      loose.push(...messages);
      continue;
    }
    const list = readList(s);
    if (list) lists.push(list);
    else skipped.push(s.name);
  }
  const rest: UploadMessages[] = [];
  for (const m of loose) {
    const row = lists.flatMap((l) => l.rows).find((r) => nameKey(r.name) === nameKey(m.name));
    if (row) row.messages.push(...m.messages);
    else rest.push(m);
  }
  return { lists, messages: rest, skipped };
}
