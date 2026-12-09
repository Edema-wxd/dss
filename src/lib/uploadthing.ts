import Sqids, { defaultOptions } from "sqids";

// Files on UploadThing (chat files, invoice and report PDFs), uploaded from the server with plain
// fetch and Web Crypto. The official SDK pulls in a large runtime, too big for the free Cloudflare
// Workers plan, so this follows its server-upload steps directly:
//   1. make a file key: the app ID encoded with Sqids, then a per-file seed
//   2. sign the ingest URL for that key with the API key (HMAC-SHA256, hex)
//   3. PUT the file to it as multipart form data
// Server uploads need no registration call. Files are served at https://<appId>.ufs.sh/f/<key>,
// public to anyone with the link; HQ only shows links to signed-in people.
//
// Switches on when UPLOADTHING_TOKEN is set: base64 JSON { apiKey, appId, regions, ingestHost? }.

type Token = { apiKey: string; appId: string; regions: string[]; ingestHost: string };

const SDK_VERSION = "7.7.4"; // the uploadthing release these steps were copied from

export const uploadsOn = () => Boolean(process.env.UPLOADTHING_TOKEN);

function token(): Token {
  const raw = process.env.UPLOADTHING_TOKEN;
  if (!raw) throw new Error("UPLOADTHING_TOKEN isn't set.");
  const t = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(raw), (c) => c.charCodeAt(0))));
  if (typeof t.apiKey !== "string" || !t.apiKey.startsWith("sk_") || typeof t.appId !== "string" || !t.regions?.length) {
    throw new Error("UPLOADTHING_TOKEN isn't a valid UploadThing token.");
  }
  return { apiKey: t.apiKey, appId: t.appId, regions: t.regions, ingestHost: t.ingestHost || "ingest.uploadthing.com" };
}

/** The string hash UploadThing uses (effect's Hash.string). */
export function hashString(str: string) {
  let h = 5381;
  let i = str.length;
  while (i) h = (h * 33) ^ str.charCodeAt(--i);
  return (h & 0xbfffffff) | ((h >>> 1) & 0x40000000);
}

function shuffle(str: string, seed: string) {
  const chars = str.split("");
  const seedNum = hashString(seed);
  for (let i = 0; i < chars.length; i++) {
    const j = ((seedNum % (i + 1)) + i) % chars.length;
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

/** A new file key for this app, in the format UploadThing checks. */
export function fileKey(appId: string, seed: string) {
  const alphabet = shuffle(defaultOptions.alphabet, appId);
  const encodedAppId = new Sqids({ alphabet, minLength: 12 }).encode([Math.abs(hashString(appId))]);
  const encodedSeed = new Sqids({ alphabet, minLength: 36 }).encode([Math.abs(hashString(seed))]);
  return encodedAppId + encodedSeed;
}

async function hmacHex(payload: string, secret: string) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(payload)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The signed URL to PUT one file to, valid for an hour. Same parameters and encoding as the SDK. */
export async function signedIngestUrl(t: Token, key: string, file: { name: string; size: number; type: string }, now = Date.now()) {
  const url = new URL(`https://${t.regions[0]}.${t.ingestHost}/${key}`);
  url.searchParams.append("expires", String(now + 3600 * 1000));
  const data: Record<string, string | number> = {
    "x-ut-identifier": t.appId,
    "x-ut-file-name": file.name,
    "x-ut-file-size": file.size,
    "x-ut-file-type": file.type,
    "x-ut-content-disposition": "inline",
  };
  for (const [k, v] of Object.entries(data)) url.searchParams.append(k, encodeURIComponent(v));
  url.searchParams.append("signature", `hmac-sha256=${await hmacHex(url.toString(), t.apiKey)}`);
  return url.href;
}

export const fileUrlFor = (key: string) => `https://${token().appId}.ufs.sh/f/${key}`;

/** Uploads one file and returns its key and public link. */
export async function uploadFile(body: Blob | Uint8Array, name: string, type: string): Promise<{ key: string; url: string }> {
  const t = token();
  const blob = body instanceof Blob ? body : new Blob([body as Uint8Array<ArrayBuffer>], { type });
  const file = { name, size: blob.size, type };
  const key = fileKey(t.appId, JSON.stringify([name, blob.size, type, Date.now(), crypto.randomUUID()]));
  const form = new FormData();
  form.append("file", new File([blob], name, { type }));
  const res = await fetch(await signedIngestUrl(t, key, file), {
    method: "PUT",
    body: form,
    headers: { Range: "bytes=0-", "x-uploadthing-version": SDK_VERSION },
  });
  if (!res.ok) throw new Error(`UploadThing refused the upload (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json().catch(() => ({}))) as { ufsUrl?: string };
  return { key, url: json.ufsUrl || `https://${t.appId}.ufs.sh/f/${key}` };
}

/** Deletes files by key. Never throws: a leftover file only costs storage. */
export async function deleteFiles(keys: string[]) {
  const fileKeys = keys.filter(Boolean);
  if (!fileKeys.length || !uploadsOn()) return;
  try {
    await fetch("https://api.uploadthing.com/v6/deleteFiles", {
      method: "POST",
      headers: { "content-type": "application/json", "x-uploadthing-api-key": token().apiKey, "x-uploadthing-version": SDK_VERSION, "x-uploadthing-be-adapter": "server-sdk" },
      body: JSON.stringify({ fileKeys }),
    });
  } catch (e) {
    console.error("Couldn't delete files from UploadThing", e);
  }
}
