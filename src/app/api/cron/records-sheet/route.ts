import { cronAllowed } from "@/lib/hq/cron";
import { syncBooked } from "@/lib/hq/finance";
import { recordsSheetOn, syncRecordsSheetNow } from "@/lib/hq/records-sheet";

// Nightly at 23:17 Lagos (vercel.json). Two jobs:
// 1. Files the month's retainers in Finance, so a month nobody opened Finance in still counts them.
// 2. Syncs the "DSS HQ Records" Google Sheet both ways (it also syncs every two hours with the
//    notifications job, and from Settings). HQ_RECORDS_SHEET_ID names the sheet, shared with the
//    service account as an Editor.

// the Records sheet sync reads and rewrites every tab: give it a minute
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!cronAllowed(req)) return new Response("Not allowed", { status: 401 });
  const booked = await syncBooked();
  if (!recordsSheetOn()) return Response.json({ ok: false, booked, reason: "The Records sheet or the Google service account isn't set up." });
  const sheet = await syncRecordsSheetNow();
  return Response.json({ ...sheet, booked }, { status: sheet.ok ? 200 : 502 });
}
