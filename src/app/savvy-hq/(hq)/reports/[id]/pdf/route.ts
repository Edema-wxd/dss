import { requireUser } from "@/lib/desk/auth";
import { canUse, seesMoney } from "@/lib/hq/access";
import { pdfFrom, storePdf } from "@/lib/hq/pdf-store";
import { buildReport, isRepType, repCan } from "@/lib/hq/report-model";
import { getReport, loadReportData } from "@/lib/hq/reports";

// A report's slides, made into a PDF in the browser (lib/hq/pdf-download.ts). Id is "<type>_<YYYY-MM>".
//   GET   the report: the filed snapshot when there is one, otherwise built from today's data
//         (for people who can see an area but have no archive). Roles that don't see money always
//         get it built fresh without amounts: the filed copy carries money (the monthly job files with it).
//   POST  the finished PDF, kept on UploadThing with the filed report

async function access(ctx: RouteContext<"/savvy-hq/reports/[id]/pdf">) {
  const user = await requireUser();
  const { id } = await ctx.params;
  const [type, m] = id.split("_");
  const ok = isRepType(type) && /^\d{4}-\d{2}$/.test(m ?? "") && repCan(user.roles, type);
  return { user, id, type, m, ok };
}

const denied = () => Response.json({ error: "You don't have access to that report." }, { status: 403 });

export async function GET(_req: Request, ctx: RouteContext<"/savvy-hq/reports/[id]/pdf">) {
  const { user, id, type, m, ok } = await access(ctx);
  if (!ok || !isRepType(type)) return denied();
  const money = seesMoney(user.roles);
  const filed = money ? await getReport(id) : null;
  const rep = filed ?? buildReport(type, m, await loadReportData(canUse(user.roles, "finance")), money);
  return Response.json({ rep, filed: Boolean(filed) }, { headers: { "cache-control": "private, no-store" } });
}

export async function POST(req: Request, ctx: RouteContext<"/savvy-hq/reports/[id]/pdf">) {
  const { user, id, ok } = await access(ctx);
  // only the filed copy is kept, and only roles that see money are given it
  if (!ok || !seesMoney(user.roles)) return denied();
  const file = await pdfFrom(req);
  if (!file) return Response.json({ error: "That isn't a PDF." }, { status: 400 });
  return Response.json({ url: await storePdf("report", id, file) });
}
