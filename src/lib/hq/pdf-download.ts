// Makes an invoice or report PDF in the browser, downloads it, then sends a copy back to be kept
// on UploadThing. The PDF code loads only when someone asks for a PDF.

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  const json = await res.json().catch(() => ({ error: "Something went wrong." }));
  if (!res.ok) throw new Error(json.error || "Something went wrong.");
  return json as T;
}

function save(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** Keeping the copy is a bonus: the download already happened, so failures stay quiet. */
function keepCopy(url: string, blob: Blob, name: string) {
  const form = new FormData();
  form.append("file", new File([blob], name, { type: "application/pdf" }));
  fetch(url, { method: "POST", body: form }).catch(() => {});
}

export async function downloadInvoicePdf(id: string) {
  const url = `/savvy-hq/invoices/${id}/pdf`;
  const { inv, settings, today } = await getJson<{ inv: import("./invoice-model").Invoice; settings: import("./invoice-model").InvoiceSettings; today: string }>(url);
  const { invoicePdf, invoiceFileName } = await import("./invoice-pdf");
  const blob = await invoicePdf(inv, settings, today);
  const name = invoiceFileName(inv);
  save(blob, name);
  keepCopy(url, blob, name);
}

export async function downloadReportPdf(type: string, month: string) {
  const url = `/savvy-hq/reports/${type}_${month}/pdf`;
  const { rep, filed } = await getJson<{ rep: import("./report-model").Report; filed: boolean }>(url);
  const { reportPdf, reportFileName } = await import("./report-pdf");
  const blob = await reportPdf(rep);
  const name = reportFileName(rep);
  save(blob, name);
  if (filed) keepCopy(url, blob, name);
}
