import "server-only";
import { db } from "../desk/db";
import { deleteFiles, uploadFile, uploadsOn } from "../uploadthing";

// Keeps the latest copy of an invoice or report PDF on UploadThing. The PDF is made in the
// browser and sent back here; the row remembers its link, and the copy it replaces is deleted.

export const MAX_PDF = 8 * 1024 * 1024;

const TABLE = { invoice: "hq_fin_invoices", report: "hq_reports" } as const;

/** Stores the PDF for one row. Returns its link, or null when UploadThing isn't set up. */
export async function storePdf(kind: keyof typeof TABLE, id: string, file: File) {
  if (!uploadsOn()) return null;
  const { key, url } = await uploadFile(file, file.name.slice(0, 200), "application/pdf");
  // one statement: the new link in, and the key it replaced back (the subquery sees the row as it was)
  const t = TABLE[kind];
  const old = await (await db()).query(
    `update ${t} set pdf_key = $2, pdf_url = $3 where id = $1 returning (select o.pdf_key from ${t} o where o.id = $1) as pdf_key`,
    [id, key, url],
  );
  if (!old.length) {
    await deleteFiles([key]);
    return null;
  }
  if (old[0].pdf_key && old[0].pdf_key !== key) await deleteFiles([old[0].pdf_key]);
  return url;
}

/** Reads the PDF a browser sent: one "file" field, a real PDF, not too big. */
export async function pdfFrom(req: Request) {
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size > MAX_PDF) return null;
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  return String.fromCharCode(...head) === "%PDF-" ? file : null;
}
