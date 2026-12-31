import "server-only";
import { cache } from "react";
import { db } from "../desk/db";
import { newId } from "./data";

// HQ's notify(): an email waiting to go out. The notifications job sends the queue. As in HQ,
// nothing is queued for yourself, or for anyone who turned emails off or wants only the
// morning summary. Never put money or private messages in a notification.

export const siteUrl = () => (process.env.SITE_URL || "https://www.digitalsavvystudios.com").replace(/\/$/, "");

/**
 * The statement that queues one email for each of `toIds` who wants update emails, skipping the
 * sender. `path` is an HQ page, or a full /calling-desk address. For `batch()` alongside the change it reports. `"owner"` means every active Owner.
 */
export function notifyStmt(toIds: readonly (number | null | undefined)[] | "owner", title: string, body: string, path: string, fromId: number | null = null): [string, unknown[]] {
  const to = toIds === "owner" ? null : [...new Set(toIds.filter((id): id is number => !!id))];
  return [
    `insert into hq_notify (id, to_id, from_id, title, body, link)
     select $1::text || '-' || u.id, u.id, $3::int, $4::text, $5::text, $6::text from desk_users u
     where u.id = any(coalesce($2::int[], array(select id from desk_users where 'Owner' = any(roles) and active)))
       and u.active and u.notify_mode not in ('off', 'digest') and u.id is distinct from $3::int
     returning to_id`,
    [newId(), to, fromId, title.slice(0, 300), body.slice(0, 4000), `${siteUrl()}${path.startsWith("/calling-desk") ? path : `/savvy-hq/${path.replace(/^\//, "")}`}`],
  ];
}

/** Queues one email for each person in `toIds` (or each Owner). One query; returns how many were queued. */
export async function notifyMany(toIds: readonly (number | null | undefined)[] | "owner", title: string, body: string, path: string, fromId: number | null = null) {
  if (toIds !== "owner" && !toIds.some((id) => id && id !== fromId)) return 0;
  const [text, params] = notifyStmt(toIds, title, body, path, fromId);
  return (await (await db()).query(text, params)).length;
}

/** Queues one email. `path` is the HQ page it links to, such as "team/leave". */
export async function notify(toId: number | null | undefined, title: string, body: string, path: string, fromId: number | null = null) {
  return (await notifyMany([toId], title, body, path, fromId)) > 0;
}

/** Cached for the request: the frame, the page and its parts share one read. */
export const ownerId = cache(readOwnerId);

/** The first Owner, for things that need one author, such as the starting chat channels. */
async function readOwnerId() {
  const rows = await (await db()).query(`select id::int from desk_users where 'Owner' = any(roles) and active order by id limit 1`);
  return rows[0] ? Number(rows[0].id) : null;
}

/** Queues one of the change alerts from alerts-model.ts. */
export const alert = (toId: number | null | undefined, a: { title: string; body: string; path: string }, fromId: number | null) =>
  notify(toId, a.title, a.body, a.path, fromId);
