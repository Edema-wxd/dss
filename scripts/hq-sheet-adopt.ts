// Seeds HQ from a downloaded copy of the "DSS HQ Records" sheet, on top of what HQ already holds
// (run `npm run hq:import` with the HQ export first): rows HQ doesn't have are added under their HQ
// ids. With --edits, other differences in the copy go in too, by the sheet sync's rules (money stays
// read-only, HQ's own save functions, each change logged in Activity). Leave --edits off when the
// export and the sheet are the same data: the old HQ wrote some cells differently, and those would
// read as edits. Nothing is written to Google.
//
//   npm run hq:adopt-sheet -- <path to the sheet copy as JSON> [--edits] [--yes]
//   npm run hq:adopt-sheet -- --live [--edits] [--yes]
//
// The copy is a {tab: rows} JSON file, each row as the Sheets API returns it unformatted (numbers
// as numbers, dates as YYYY-MM-DD). It holds client revenue under NDA and the books: keep it
// outside this repository and delete it when done.
//
// --live   read the live sheet (HQ_RECORDS_SHEET_ID, with the GOOGLE_* service account) instead of
//          a copy. Run this before a database's first sync: a sync only creates rows with a blank
//          id and rewrites the area tabs from HQ, so rows HQ is missing would leave the sheet.
// --edits  also bring in cells that differ, not just missing rows
// --yes    needed to write to a database that isn't on this machine (Neon)
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describeUrl, disconnect, isLocalUrl } from "../src/lib/driver.ts";
import { adoptSheetCopy, readRecordsSheet } from "../src/lib/hq/records-sheet.ts";

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith("--"));
const live = args.includes("--live");

async function main() {
  const url = process.env.DATABASE_URL;
  if ((!file && !live) || !url) {
    console.error("Usage: DATABASE_URL=... npm run hq:adopt-sheet -- (<sheet copy .json> | --live) [--edits] [--yes]");
    process.exit(2);
  }
  const resolved = file ? path.resolve(file) : "";
  if (file && resolved.startsWith(path.resolve(process.cwd()) + path.sep)) {
    console.error("The sheet copy is inside this repository. Move it somewhere outside (it must never be committed), then run again.");
    process.exit(2);
  }
  if (!isLocalUrl(url) && !args.includes("--yes")) {
    console.error(`This would write to ${describeUrl(url)}. Add --yes when you're sure that's the right database.`);
    process.exit(2);
  }
  const copy = live ? await readRecordsSheet() : JSON.parse(await readFile(resolved, "utf8"));
  const rows = (Object.values(copy) as unknown[][]).reduce((n: number, t) => n + Math.max(0, t.length - 1), 0);
  console.log(`Bringing ${live ? "the live" : "a copy of the"} Records sheet (${rows} rows) into ${describeUrl(url)}`);
  const r = await adoptSheetCopy(copy, { edits: args.includes("--edits") });
  console.log(`Added ${r.added} rows HQ didn't have; changed ${r.updated} rows; ${r.conflicts} clashes kept as in HQ; ${r.putBack} read-only cells (money, totals) left as in HQ.`);
  for (const p of r.problems) console.log(`  ${p}`);
  console.log(r.ok ? "Done. The sync's memory is cleared, so the first real sync starts fresh." : "It didn't finish.");
  await disconnect();
  if (!r.ok) process.exit(1);
}

main().catch(async (e) => {
  console.error(e);
  await disconnect();
  process.exit(1);
});
