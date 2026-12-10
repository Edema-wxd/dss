import "server-only";
import { cache } from "react";
import { db } from "../desk/db";
import { type Read, read, readOne } from "../driver";
import { type Channel, type ChatFile, DEFAULT_CHANNELS, type Look, type Message, WELCOME, lastLine } from "./chat-model";
import { newId } from "./data";

// Channels and messages (hq_chat_channels, hq_chat_messages) and each person's read state
// (hq_chat_reads). Callers check who may do what first; the rules live in chat-model.ts.

// microseconds, so polling for "changed since" never misses or repeats a change
const iso = (col: string) => `coalesce(to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), '')`;

const MSG_COLS = `channel_id as "channelId", id, by_id::int as by, ${iso("at")} as at, text, files, mentions::int[] as mentions, everyone,
  reactions, reply, ${iso("edited")} as edited, acks::int[] as acks, deleted, sys, ${iso("updated_at")} as "updatedAt"`;

const toMsg = (m: Message): Message => ({ ...m, files: Array.isArray(m.files) ? m.files : [], reactions: m.reactions ?? {}, mentions: m.mentions ?? [], acks: m.acks ?? [] });

/* ── Channels ────────────────────────────────────────────────────────── */

/** Cached for the request: the frame, the page and its parts share one read. */
export const listChannels = cache(readListChannels);

type ChannelRow = Channel & { last: { at: string; by: number | null; text: string } | null };

/**
 * Every channel, with whether it's unread or mentions this person since they last read it. One
 * pass over each channel's unread messages answers both.
 */
export const channelsRead = (userId: number): Read<Channel[]> =>
  read(
    `select c.id, c.name, c.description, c.emoji, c.color, c.announce, c.archived, c.sort, c.pins, c.last, c.created_by::int as "createdBy",
       ${iso("r.read_at")} as "readAt", coalesce(r.muted, false) as muted, n.unread, n.mentioned
     from hq_chat_channels c left join hq_chat_reads r on r.channel_id = c.id and r.user_id = $1
     cross join lateral (
       select count(*) > 0 as unread, coalesce(bool_or($1 = any(m.mentions) or m.everyone), false) as mentioned
       from hq_chat_messages m where m.channel_id = c.id and not m.deleted and m.by_id is distinct from $1
         and m.at > coalesce(r.read_at, '-infinity')
     ) n
     order by c.sort, c.name`,
    [userId],
    (rows) =>
      (rows as ChannelRow[]).map((c) => ({ ...c, pins: c.pins ?? [], last: c.last ? { ...c.last, by: c.last.by === null ? null : Number(c.last.by) } : null })),
  );

/** listChannels without the per-request cache, for reading again after a change. */
export async function readListChannels(userId: number): Promise<Channel[]> {
  return readOne(await db(), channelsRead(userId));
}

/** How many channels have something new for this person (muted ones don't count). */
export async function unreadCount(userId: number) {
  return (await listChannels(userId)).filter((c) => !c.archived && !c.muted && c.unread).length;
}

type ChannelInfo = Pick<Channel, "id" | "name" | "description" | "emoji" | "color" | "announce" | "archived" | "sort" | "pins" | "createdBy">;

export const channelRead = (id: string): Read<ChannelInfo | null> =>
  read(
    `select id, name, description, emoji, color, announce, archived, sort, pins, created_by::int as "createdBy" from hq_chat_channels where id = $1`,
    [id],
    (rows) => (rows[0] ? { ...(rows[0] as ChannelInfo), pins: rows[0].pins ?? [] } : null),
  );

export async function getChannel(id: string) {
  return readOne(await db(), channelRead(id));
}

/** HQ's five channels and a welcome message from `by` in General, once, when there are none. One statement. */
export async function seedChannels(by: number | null) {
  const col = (i: number) => DEFAULT_CHANNELS.map((c) => c[i]);
  const [ids, names, emojis, colors, descs, sorts, announces] = [0, 1, 2, 3, 4, 5, 6].map(col);
  const rows = await (await db()).query(
    `with ch as (
       insert into hq_chat_channels (id, name, emoji, color, description, sort, announce, created_by, last)
       select t.id, t.name, t.emoji, t.color, t.description, t.sort, t.announce, $8::bigint,
         case when t.id = 'general' then jsonb_build_object('at', ${iso("now()")}, 'by', $8::bigint, 'text', $11::text) end
       from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::int[], $7::boolean[]) as t(id, name, emoji, color, description, sort, announce)
       where not exists (select 1 from hq_chat_channels)
       on conflict (id) do nothing
       returning id
     ), welcome as (
       insert into hq_chat_messages (channel_id, id, by_id, text)
       select 'general', $9::text, $8::bigint, $10::text where exists (select 1 from ch where id = 'general')
     )
     select id from ch`,
    [ids, names, emojis, colors, descs, sorts, announces, by, newId(), WELCOME, lastLine(WELCOME, [])],
  );
  return rows.length > 0;
}

export type ChannelInput = Pick<Channel, "name" | "description" | "emoji" | "color" | "announce" | "archived">;

export async function createChannel(id: string, c: ChannelInput, by: number) {
  const q = await db();
  let cid = id;
  for (let n = 2; ((await q.query(`select 1 from hq_chat_channels where id = $1`, [cid])) as unknown[]).length; n++) cid = `${id}-${n}`;
  await q.query(`insert into hq_chat_channels (id, name, description, emoji, color, announce, sort, created_by) values ($1, $2, $3, $4, $5, $6, 50, $7)`, [
    cid,
    c.name,
    c.description,
    c.emoji,
    c.color,
    c.announce,
    by,
  ]);
  return cid;
}

export async function updateChannel(id: string, c: ChannelInput) {
  await (await db()).query(
    `update hq_chat_channels set name = $2, description = $3, emoji = $4, color = $5, announce = $6, archived = $7, updated_at = now() where id = $1`,
    [id, c.name, c.description, c.emoji, c.color, c.announce, c.archived],
  );
}

export async function setPins(id: string, pins: string[]) {
  await (await db()).query(`update hq_chat_channels set pins = $2::text[], updated_at = now() where id = $1`, [id, pins.slice(-12)]);
}

/* ── Messages ────────────────────────────────────────────────────────── */

const toMsgs = (rows: unknown[]) => (rows as Message[]).map(toMsg);

/** The latest messages in a channel, oldest first. */
export const messagesRead = (channelId: string, limit = 300): Read<Message[]> =>
  read(`select * from (select ${MSG_COLS} from hq_chat_messages where channel_id = $1 order by at desc, id desc limit $2) x order by at, id`, [channelId, limit], toMsgs);

export async function listMessages(channelId: string, limit = 300): Promise<Message[]> {
  return readOne(await db(), messagesRead(channelId, limit));
}

/** Messages sent, edited, reacted to or deleted since a moment, for polling. */
export const changedSinceRead = (channelId: string, since: string): Read<Message[]> =>
  read(`select ${MSG_COLS} from hq_chat_messages where channel_id = $1 and updated_at > $2::timestamptz order by at, id`, [channelId, since], toMsgs);

export async function changedSince(channelId: string, since: string): Promise<Message[]> {
  return readOne(await db(), changedSinceRead(channelId, since));
}

export const messageRead = (channelId: string, id: string): Read<Message | null> =>
  read(`select ${MSG_COLS} from hq_chat_messages where channel_id = $1 and id = $2`, [channelId, id], (rows) => (rows[0] ? toMsg(rows[0] as Message) : null));

export async function getMessage(channelId: string, id: string) {
  return readOne(await db(), messageRead(channelId, id));
}

export type NewMessage = { by: number | null; text: string; files: ChatFile[]; mentions: number[]; everyone: boolean; reply: string | null };

/**
 * Posts a message, moves the channel's "last message" on, and marks the channel read for its author
 * up to it. One statement. Times are the server's.
 */
export async function addMessage(channelId: string, m: NewMessage) {
  const rows = await (await db()).query(
    `with m as (
       insert into hq_chat_messages (channel_id, id, by_id, text, files, mentions, everyone, reply) values ($1, $2, $3, $4, $5::jsonb, $6::bigint[], $7, $8)
       returning *
     ), last as (
       update hq_chat_channels c set last = jsonb_build_object('at', ${iso("m.at")}, 'by', m.by_id, 'text', $9::text) from m where c.id = $1
     ), seen as (
       insert into hq_chat_reads (user_id, channel_id, read_at) select m.by_id, m.channel_id, m.at from m where m.by_id is not null
       on conflict (user_id, channel_id) do update set read_at = greatest(hq_chat_reads.read_at, excluded.read_at)
     )
     select ${MSG_COLS} from m`,
    [channelId, newId(), m.by, m.text, JSON.stringify(m.files), m.mentions, m.everyone, m.reply, lastLine(m.text, m.files)],
  );
  return toMsg(rows[0] as Message);
}

export async function editMessage(channelId: string, id: string, text: string, mentions: number[], everyone: boolean) {
  await (await db()).query(
    `update hq_chat_messages set text = $3, mentions = $4::bigint[], everyone = $5, edited = now(), updated_at = now() where channel_id = $1 and id = $2 and not deleted`,
    [channelId, id, text, mentions, everyone],
  );
}

/** Who is changing a message: its author may, and so may a chat admin where `admin` is set. */
export type Changer = { id: number; admin: boolean };

/**
 * Replaced with "Message deleted" for everyone (the row stays so replies still make sense), and
 * unpinned. Only a live message `who` may change; returns whether it was deleted.
 */
export async function deleteMessage(channelId: string, id: string, who: Changer) {
  const rows = await (await db()).query(
    `with d as (
       update hq_chat_messages set deleted = true, text = '', files = '[]', reactions = '{}', updated_at = now()
       where channel_id = $1 and id = $2 and not deleted and (by_id = $3::bigint or $4::boolean) returning id
     ), unpin as (
       update hq_chat_channels set pins = array_remove(pins, $2::text), updated_at = now() where id = $1 and $2::text = any(pins) and exists (select 1 from d)
     )
     select id from d`,
    [channelId, id, who.id, who.admin],
  );
  return rows.length > 0;
}

/**
 * Pins a live message `who` may change, or unpins it if it was pinned. A channel keeps its last 12
 * pins. Returns whether it had been pinned, or null when it couldn't be changed.
 */
export async function togglePin(channelId: string, id: string, who: Changer): Promise<boolean | null> {
  const rows = await (await db()).query(
    `with m as (
       select 1 from hq_chat_messages where channel_id = $1 and id = $2 and not deleted and (by_id = $3::bigint or $4::boolean)
     ), old as (
       select pins from hq_chat_channels where id = $1
     ), u as (
       update hq_chat_channels c set updated_at = now(), pins = case when $2::text = any(c.pins) then array_remove(c.pins, $2::text)
         else (c.pins || $2::text)[greatest(cardinality(c.pins) - 10, 1):] end
       where c.id = $1 and exists (select 1 from m)
     )
     select $2::text = any(old.pins) as had from old where exists (select 1 from m)`,
    [channelId, id, who.id, who.admin],
  );
  return rows[0] ? Boolean(rows[0].had) : null;
}

/** Adds this person's reaction to a live message, or takes it away if it's there. Returns false when the message is gone. */
export async function react(channelId: string, id: string, emoji: string, userId: number) {
  const rows = await (await db()).query(
    `with cur as (
       select reactions, coalesce(reactions->$3::text, '[]'::jsonb) as list from hq_chat_messages where channel_id = $1 and id = $2 and not deleted
     )
     update hq_chat_messages m set updated_at = now(), reactions = case
         when cur.list @> to_jsonb($4::bigint) then
           (select case when count(*) = 0 then cur.reactions - $3::text else jsonb_set(cur.reactions, array[$3::text], jsonb_agg(e)) end
            from jsonb_array_elements(cur.list) e where e <> to_jsonb($4::bigint))
         else jsonb_set(cur.reactions, array[$3::text], cur.list || to_jsonb($4::bigint)) end
     from cur where m.channel_id = $1 and m.id = $2
     returning m.id`,
    [channelId, id, emoji, userId],
  );
  return rows.length > 0;
}

/** "Got it" on a message in a live announcement channel. Returns false when the channel isn't one. */
export async function ack(channelId: string, id: string, userId: number) {
  const rows = await (await db()).query(
    `with c as (
       select 1 from hq_chat_channels where id = $1 and announce and not archived
     ), u as (
       update hq_chat_messages set acks = array_append(acks, $3::bigint), updated_at = now()
       where channel_id = $1 and id = $2 and not ($3::bigint = any(acks)) and exists (select 1 from c)
     )
     select exists (select 1 from c) as ok`,
    [channelId, id, userId],
  );
  return Boolean(rows[0]?.ok);
}

/* ── Read state and looks ────────────────────────────────────────────── */

/** Marks a channel read up to a moment (never backwards). Nothing happens if the channel is gone. */
export async function markRead(userId: number, channelId: string, at: string) {
  await (await db()).query(
    `insert into hq_chat_reads (user_id, channel_id, read_at) select $1::bigint, $2::text, $3::timestamptz where exists (select 1 from hq_chat_channels where id = $2::text)
     on conflict (user_id, channel_id) do update set read_at = greatest(hq_chat_reads.read_at, excluded.read_at)`,
    [userId, channelId, at],
  );
}

/** Mutes or unmutes a channel for this person. Returns false if the channel is gone. */
export async function setMuted(userId: number, channelId: string, muted: boolean) {
  const rows = await (await db()).query(
    `insert into hq_chat_reads (user_id, channel_id, muted) select $1::bigint, $2::text, $3::boolean where exists (select 1 from hq_chat_channels where id = $2::text)
     on conflict (user_id, channel_id) do update set muted = excluded.muted returning 1`,
    [userId, channelId, muted],
  );
  return rows.length > 0;
}

export type Member = { id: number; name: string; roles: string[]; title: string; look: Look; day: string };

/** Everyone on the team, with their chat look and whether they're clocked in today. */
export const membersRead: Read<Member[]> = read(
  `select u.id::int, u.name, u.roles, u.title, u.chat as look, coalesce(t.status, '') as day
   from desk_users u left join hq_time t on t.user_id = u.id and t.day = (now() at time zone 'Africa/Lagos')::date
   where u.active order by u.name`,
  undefined,
  (rows) => rows as Member[],
);

export async function listMembers(): Promise<Member[]> {
  return readOne(await db(), membersRead);
}

export async function setLook(userId: number, look: Look) {
  await (await db()).query(`update desk_users set chat = $2::jsonb where id = $1`, [userId, JSON.stringify(look)]);
}
