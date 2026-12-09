// Stands in for nodemailer in the Cloudflare Workers build (next.config.ts aliases "nodemailer" to
// this file there). nodemailer needs Node's network stack and is large; worker-mailer speaks SMTP
// over Cloudflare's sockets. Only what lib/mail.ts uses is covered: createTransport(...).sendMail(...).
// worker-mailer loads on first send: it needs "cloudflare:sockets", which `next build` (in Node)
// can't load while it collects page data.

type TransportOptions = { host?: string; port: number; secure?: boolean; auth?: { user?: string; pass?: string } };
type Attachment = { filename: string; content: Uint8Array | string; contentType?: string };
type Message = { from: string; to: string | string[]; subject: string; text?: string; html?: string; attachments?: Attachment[] };

/** "Name <a@b.c>" → { name, email }; a bare address stays as it is. */
export function parseAddress(s: string) {
  const m = s.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return m ? { name: m[1].trim() || undefined, email: m[2].trim() } : { email: s.trim() };
}

function base64(content: Uint8Array | string) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function createTransport(o: TransportOptions) {
  return {
    async sendMail(m: Message) {
      const from = parseAddress(m.from);
      const messageId = `<${crypto.randomUUID()}@${from.email.split("@").pop()}>`;
      const { WorkerMailer } = await import("worker-mailer");
      await WorkerMailer.send(
        {
          host: o.host ?? "",
          port: o.port,
          // 465 speaks TLS from the start; 587 upgrades with STARTTLS
          secure: Boolean(o.secure),
          startTls: !o.secure,
          credentials: { username: o.auth?.user ?? "", password: o.auth?.pass ?? "" },
          authType: ["plain", "login"],
        },
        {
          from,
          to: m.to,
          subject: m.subject,
          text: m.text,
          html: m.html,
          headers: { "Message-ID": messageId },
          attachments: m.attachments?.map((a) => ({ filename: a.filename, content: base64(a.content), mimeType: a.contentType })),
        },
      );
      return { messageId };
    },
  };
}

const nodemailer = { createTransport };
export default nodemailer;
