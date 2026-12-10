import "server-only";
import { createSign } from "node:crypto";
import { after } from "next/server";
import { googleKeyPem } from "./google-key";
import { SETTING_KEYS } from "./model";
import { db, loadDesk } from "./db";

// A read-only copy of the desk in the "DSS Visibility Session Backend" Google Sheet, so the
// team can browse or export there. Neon stays the source of truth: every change on the desk
// or the website rewrites the Sheet's tabs in the background, and edits made in the Sheet
// are overwritten on the next sync.
//
// Needs a Google service account with edit access to the Sheet:
//   GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY, and optionally GOOGLE_SHEET_ID.

const DEFAULT_SHEET_ID = "19C-LOCIyU2UJg0Nfd3Rmb3VEwc1eOsE9QYRVTxpHGV8";
const SYNC_KEY = "sheet_last_sync";

export const sheetId = () => process.env.GOOGLE_SHEET_ID || DEFAULT_SHEET_ID;
export const sheetUrl = () => `https://docs.google.com/spreadsheets/d/${sheetId()}/edit`;
export const mirrorConfigured = () => Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL && process.env.GOOGLE_PRIVATE_KEY);

/* ── Google auth: a signed JWT exchanged for an access token ──────────── */

let token: { value: string; expires: number } | null = null;

async function accessToken() {
  if (token && token.expires > Date.now() + 60_000) return token.value;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iss: process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  // however it was pasted: literal "\n", quotes, the whole JSON file, or without its BEGIN and END lines
  const key = googleKeyPem(String(process.env.GOOGLE_PRIVATE_KEY ?? ""));
  let signature: string;
  try {
    if (!key) throw new Error("empty");
    signature = createSign("RSA-SHA256").update(unsigned).sign(key, "base64url");
  } catch {
    throw new Error("GOOGLE_PRIVATE_KEY can't be read as a private key. Paste the private_key value from the service account's JSON key file, including its BEGIN and END lines.");
  }
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${signature}` }),
  });
  if (!res.ok) throw new Error(`Google sign-in failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { access_token: string; expires_in: number };
  token = { value: json.access_token, expires: Date.now() + json.expires_in * 1000 };
  return token.value;
}

/** A refused call's message: says so when the Sheets API is off, else what to share, else Google's own words. */
async function refusal(res: Response, share: string, what: string) {
  const detail = (await res.text()).slice(0, 300);
  if (res.status === 403 && /has not been used|SERVICE_DISABLED|is disabled/i.test(detail)) {
    return new Error("The Google Sheets API isn't turned on for the service account's Google Cloud project. Turn it on in Google Cloud console (APIs & Services, Library, Google Sheets API), then try again.");
  }
  if (res.status === 403 || res.status === 404) return new Error(share);
  return new Error(`Google Sheets refused the ${what} (${res.status}): ${detail.slice(0, 200)}`);
}

async function sheets(path: string, init: { method: string; body?: unknown }) {
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId()}${path}`, {
    method: init.method,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) throw await refusal(res, `The service account can't edit the Sheet. Share it with ${process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL} as an Editor.`, "update");
  return res.json() as Promise<Record<string, unknown>>;
}

/**
 * Reads several ranges from any sheet shared with the service account (at least as a Viewer).
 * `raw` reads numbers as numbers and dates as Sheets date numbers, not as they're formatted.
 */
export async function readSheetRanges(spreadsheetId: string, ranges: string[], opts: { raw?: boolean } = {}): Promise<Record<string, string[][]>> {
  const q = ranges.map((r) => `ranges=${encodeURIComponent(r)}`).join("&") + (opts.raw ? "&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER" : "");
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${q}`, {
    headers: { Authorization: `Bearer ${await accessToken()}` },
  });
  if (!res.ok) throw await refusal(res, `The service account can't read that sheet. Share it with ${process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL} as a Viewer.`, "read");
  const json = (await res.json()) as { valueRanges?: { values?: string[][] }[] };
  return Object.fromEntries(ranges.map((r, i) => [r.split("!")[0].replace(/^'|'$/g, ""), json.valueRanges?.[i]?.values ?? []]));
}

async function sheetCall(spreadsheetId: string, path: string, method: string, body?: unknown) {
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}${path}`, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw await refusal(res, `The service account can't edit that sheet. Share it with ${process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL} as an Editor.`, "update");
  return res.json() as Promise<Record<string, unknown>>;
}

/** Writing to any sheet shared with the service account as an Editor. */
export const sheetWriter = (spreadsheetId: string) => ({
  clear: (ranges: string[]) => sheetCall(spreadsheetId, "/values:batchClear", "POST", { ranges }),
  write: (range: string, values: (string | number)[][]) =>
    values.length ? sheetCall(spreadsheetId, `/values/${encodeURIComponent(range)}?valueInputOption=RAW`, "PUT", { range, values }) : Promise.resolve({}),
  /** Several ranges in one call, so a big sync stays inside Cloudflare's per-request call limit. */
  writeAll: (data: { range: string; values: (string | number)[][] }[]) => {
    const some = data.filter((d) => d.values.length);
    return some.length ? sheetCall(spreadsheetId, "/values:batchUpdate", "POST", { valueInputOption: "RAW", data: some }) : Promise.resolve({});
  },
  append: (range: string, values: (string | number)[][]) =>
    values.length ? sheetCall(spreadsheetId, `/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, "POST", { values }) : Promise.resolve({}),
});

/* ── The copy ────────────────────────────────────────────────────────── */

const APPS = "Applications";
const LEADS = "'Checklist Leads'";

/** Rewrites the Applications, Checklist Leads and Settings tabs from the database. */
export async function mirrorToSheet() {
  const { apps, leads, settings } = await loadDesk();

  const appRows = [...apps]
    .sort((x, y) => x.submitted.localeCompare(y.submitted))
    .map((a) => [
      a.id, a.submitted, a.name, a.role, a.company, a.site, a.email, a.whatsapp, a.moment, a.when, a.budget, a.decider,
      a.worth, a.route, a.source, a.score, a.consent, a.status, a.owner, a.sessionDate, a.sessionTime, a.firstReply,
      a.reviewLink, a.outcome, a.dealValue, a.followUp, a.notes, a.updated,
    ]);
  const leadRows = [...leads]
    .sort((x, y) => x.at.localeCompare(y.at))
    .map((l) => [l.at, l.name, l.email, l.moment, l.source, l.email1, l.email2, l.applied, l.notes]);

  // settings are matched by the keys in column A, so a reordered tab still lines up
  const keyCells = (await sheets(`/values/Settings!A4:A22`, { method: "GET" })).values as string[][] | undefined;
  const keys = keyCells?.length ? keyCells.map((r) => r[0] ?? "") : [...SETTING_KEYS];
  const cell = (v: string) => (v === "TRUE" ? true : v === "FALSE" ? false : /^\d+$/.test(v) && !v.startsWith("0") ? Number(v) : v);
  const settingRows = keys.map((k) => [k === "whatsapp_number" ? (settings.whatsapp_number ?? "") : k in settings ? cell(settings[k as keyof typeof settings] ?? "") : null]);

  await sheets(`/values:batchUpdate`, {
    method: "POST",
    body: {
      // RAW stores text as typed, so nothing a founder types can run as a formula
      valueInputOption: "RAW",
      data: [
        ...(appRows.length ? [{ range: `${APPS}!A2`, values: appRows }] : []),
        ...(leadRows.length ? [{ range: `${LEADS}!A2`, values: leadRows }] : []),
        { range: "Settings!B4", values: settingRows },
      ],
    },
  });
  // then clear anything below the copy, such as rows deleted on the desk
  await sheets(`/values:batchClear`, {
    method: "POST",
    body: { ranges: [`${APPS}!A${appRows.length + 2}:AB`, `${LEADS}!A${leadRows.length + 2}:I`] },
  });
  return { applications: appRows.length, leads: leadRows.length };
}

export type SyncStatus = { at: string; ok: boolean; detail: string } | null;

async function recordSync(ok: boolean, detail: string) {
  const value = JSON.stringify({ at: new Date().toISOString(), ok, detail: detail.slice(0, 300) });
  await (await db()).query(
    `insert into vs_settings (key, value, updated) values ($1, $2, now()) on conflict (key) do update set value = excluded.value, updated = now()`,
    [SYNC_KEY, value],
  );
}

export async function lastSync(): Promise<SyncStatus> {
  const rows = (await (await db()).query(`select value from vs_settings where key = $1`, [SYNC_KEY])) as { value: string }[];
  try {
    return rows[0] ? JSON.parse(rows[0].value) : null;
  } catch {
    return null;
  }
}

/** Runs the copy now and records how it went. */
export async function syncSheetNow() {
  try {
    const r = await mirrorToSheet();
    await recordSync(true, `${r.applications} applications and ${r.leads} leads copied`);
    return { ok: true as const, detail: `${r.applications} applications and ${r.leads} leads copied to the Sheet` };
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    console.error("Sheet mirror failed:", detail);
    await recordSync(false, detail).catch(() => {});
    return { ok: false as const, detail };
  }
}

/** Queues a copy to run after the response is sent. Does nothing until Google is set up. */
export function scheduleMirror() {
  if (!mirrorConfigured()) return;
  after(() => syncSheetNow());
}
