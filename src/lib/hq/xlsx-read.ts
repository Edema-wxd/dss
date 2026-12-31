// Reads the cells of an .xlsx file: a zip of XML, so it needs only the platform's own inflate.
// It runs in the browser when someone uploads a prospect list, which keeps a spreadsheet library
// out of the Cloudflare Worker (the free plan's size limit) and the file itself off the server.
// Values only: no formulas, styles or dates (a date arrives as its serial number; see serialDate).

export type Cell = string | number | null;
export type Sheet = { name: string; rows: Cell[][] };

/** Unpacked, no part of a real prospect list is near this; a crafted file could be. */
const MAX_PART = 40_000_000;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e: string) => {
    if (e[0] !== "#") return ENTITIES[e] ?? all;
    const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
  });

const attr = (tag: string, name: string) => decode(new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1] ?? "");
/** All the text runs inside a piece of XML, joined. Phonetic hints (rPh) aren't part of the text. */
const textOf = (xml: string) => [...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1])).join("");

async function inflate(data: Uint8Array<ArrayBuffer>) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_PART) {
      await reader.cancel();
      throw new Error("That spreadsheet is too big to read.");
    }
    chunks.push(value as Uint8Array<ArrayBuffer>);
  }
  return new Blob(chunks).text();
}

/** The zip's files, from its central directory. Each is unpacked only when asked for. */
function unzip(buf: ArrayBuffer) {
  const view = new DataView(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("That isn't an Excel file. Save it as .xlsx and try again.");
  const files = new Map<string, () => Promise<string>>();
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i--) {
    if (view.getUint32(at, true) !== 0x02014b50) break;
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, at + 46, nameLen));
    files.set(name, async () => {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = new Uint8Array(buf, start, size);
      return method === 0 ? new TextDecoder().decode(data) : inflate(data);
    });
    at += 46 + nameLen + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}

/** "AB12" is column 27. */
function columnOf(ref: string) {
  let n = 0;
  for (const ch of ref) {
    const c = ch.charCodeAt(0) - 64;
    if (c < 1 || c > 26) break;
    n = n * 26 + c;
  }
  return n - 1;
}

function readRows(xml: string, shared: readonly string[]): Cell[][] {
  const rows: Cell[][] = [];
  for (const row of xml.matchAll(/<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g)) {
    const cells: Cell[] = [];
    for (const c of row[1].matchAll(/<c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(c[1] ?? "", "r");
      const col = ref ? columnOf(ref) : cells.length;
      if (col < 0 || col > 500) continue;
      const type = attr(c[1] ?? "", "t");
      const inner = c[2] ?? "";
      const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let value: Cell = null;
      if (type === "inlineStr") value = textOf(inner);
      else if (v !== undefined && type === "s") value = shared[Number(v)] ?? "";
      else if (v !== undefined && type === "e") value = null;
      else if (v !== undefined) value = type === "str" ? decode(v) : Number(v);
      while (cells.length < col) cells.push(null);
      cells[col] = value === "" ? null : value;
    }
    rows.push(cells);
  }
  return rows;
}

/** Every worksheet, hidden ones included, in workbook order. */
export async function readXlsx(buf: ArrayBuffer): Promise<Sheet[]> {
  const files = unzip(buf);
  const part = async (name: string) => (await files.get(name)?.()) ?? "";
  const [book, rels, strings] = await Promise.all([part("xl/workbook.xml"), part("xl/_rels/workbook.xml.rels"), part("xl/sharedStrings.xml")]);
  if (!book) throw new Error("That isn't an Excel file. Save it as .xlsx and try again.");
  const shared = [...strings.matchAll(/<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const targets = new Map([...rels.matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attr(m[0], "Id"), attr(m[0], "Target")]));
  const out: Sheet[] = [];
  for (const m of book.matchAll(/<sheet\s[^>]*>/g)) {
    const target = targets.get(attr(m[0], "r:id")) ?? "";
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
    out.push({ name: attr(m[0], "name"), rows: readRows(await part(path), shared) });
  }
  return out;
}

/** A spreadsheet date serial (or a typed YYYY-MM-DD) as YYYY-MM-DD, or "". */
export function serialDate(v: Cell | undefined) {
  if (typeof v === "string") return /^\d{4}-\d{2}-\d{2}/.exec(v.trim())?.[0] ?? "";
  if (typeof v !== "number" || v < 36526 || v > 73050) return ""; // 2000 to 2099
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 864e5).toISOString().slice(0, 10);
}
