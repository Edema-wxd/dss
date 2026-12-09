// What the server sees instead of @react-pdf/renderer in the Cloudflare build (next.config.ts).
// PDFs are only ever made in the browser (lib/hq/pdf-download.ts); this keeps the PDF engine out
// of the Worker, which must stay under the free plan's size limit.

const browserOnly = () => {
  throw new Error("PDFs are made in the browser.");
};
const Nothing = () => null;

export const Document = Nothing;
export const Page = Nothing;
export const View = Nothing;
export const Text = Nothing;
export const Image = Nothing;
export const Font = { register: browserOnly, registerHyphenationCallback: browserOnly };
export const StyleSheet = { create: <T,>(styles: T) => styles };
export const pdf = browserOnly;
