import { requireModule } from "@/lib/desk/auth";
import { getFinSettings, getInvoice } from "@/lib/hq/finance";
import { pdfFrom, storePdf } from "@/lib/hq/pdf-store";
import { lagosToday } from "@/lib/hq/work";

// The invoice PDF is made in the browser (lib/hq/pdf-download.ts). Same access as the Invoices page.
//   GET   what the PDF needs: the invoice, the invoice settings and today's date
//   POST  the finished PDF, kept on UploadThing as the invoice's latest copy

export async function GET(_req: Request, ctx: RouteContext<"/savvy-hq/invoices/[id]/pdf">) {
  await requireModule("invoices");
  const { id } = await ctx.params;
  const inv = await getInvoice(id);
  if (!inv) return Response.json({ error: "That invoice isn't here any more." }, { status: 404 });
  return Response.json({ inv, settings: await getFinSettings(), today: lagosToday() }, { headers: { "cache-control": "private, no-store" } });
}

export async function POST(req: Request, ctx: RouteContext<"/savvy-hq/invoices/[id]/pdf">) {
  await requireModule("invoices");
  const { id } = await ctx.params;
  const file = await pdfFrom(req);
  if (!file) return Response.json({ error: "That isn't a PDF." }, { status: 400 });
  return Response.json({ url: await storePdf("invoice", id, file) });
}
