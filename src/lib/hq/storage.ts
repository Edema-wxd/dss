import "server-only";
import { fileUrlFor, uploadFile, uploadsOn } from "@/lib/uploadthing";

// Files people share in HQ messages, kept on UploadThing (see lib/uploadthing.ts). It switches on
// when UPLOADTHING_TOKEN is set. Postgres keeps each file's UploadThing key; opening a file goes
// through /savvy-hq/chat/file, which checks access before handing out the link.

export const MAX_FILE = 4 * 1024 * 1024;

export const filesOn = uploadsOn;

/** Types people can share: pictures, video, PDFs, office documents and plain text. */
export const okType = (t: string) =>
  /^(image\/(png|jpe?g|gif|webp|heic)|video\/(mp4|quicktime|webm)|application\/pdf|text\/(plain|csv)|application\/(msword|vnd\.openxmlformats-officedocument\.[\w.]+|vnd\.ms-(excel|powerpoint)))$/.test(t);

/** Uploads one shared file and returns its UploadThing key. */
export async function putFile(body: Uint8Array, name: string, type: string) {
  return (await uploadFile(body, name, type)).key;
}

/** Keys from the S3 store this replaced looked like "chat/2026-11/<random>.ext"; none were kept. */
export const isOldKey = (key: string) => key.startsWith("chat/");

export const fileUrl = (key: string) => fileUrlFor(key);
