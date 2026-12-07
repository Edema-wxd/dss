// The Google service account's private key, however it was pasted into the host's settings. People
// paste it in many shapes: the PEM with real line breaks, with literal "\n" (as it sits in the JSON
// key file), wrapped in quotes, the whole JSON key file, or only the encoded body without its
// BEGIN and END lines. All of those become a PEM Node can read.

export function googleKeyPem(raw: string) {
  let v = raw.trim();
  // the whole service account JSON file
  if (/^["']?\s*\{/.test(v)) {
    try {
      const parsed = JSON.parse(v.replace(/^["']|["']$/g, "")) as { private_key?: string };
      if (parsed.private_key) v = parsed.private_key;
    } catch {
      // not JSON after all: carry on with it as text
    }
  }
  v = v
    .replace(/^["']+|["']+$/g, "")
    .replace(/\\r/g, "")
    .replace(/\\n/g, "\n")
    .replace(/\r\n?/g, "\n")
    .trim();
  const head = /-----BEGIN ([A-Z ]*PRIVATE KEY)-----/.exec(v);
  const kind = head?.[1] ?? "PRIVATE KEY";
  const body = v.replace(/-----(BEGIN|END) [A-Z ]*PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  if (!body || !/^[A-Za-z0-9+/=]+$/.test(body)) return null;
  return `-----BEGIN ${kind}-----\n${body.match(/.{1,64}/g)!.join("\n")}\n-----END ${kind}-----\n`;
}
