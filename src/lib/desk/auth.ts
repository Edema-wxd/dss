import "server-only";
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "./db";
import { type Read, read, readOne } from "../driver";
import { type ModuleKey, type Role, areaHref, canUse, cleanRoles, isOwner, withBorrowed } from "../hq/access";
import { loginFor } from "../routes";

// Team logins for the desk. Accounts live in desk_users; a session is a random token in an
// httpOnly cookie, stored hashed in desk_sessions so a database leak can't be replayed.

export const SESSION_COOKIE = "dss_desk";
/** A sign-in lasts a day from when it started, used or not: everyone signs in again each day. */
export const SESSION_HOURS = 24;
/** Signed in on at most this many devices; a new sign-in ends the oldest beyond it. */
export const MAX_SESSIONS = 2;

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

async function checkPassword(password: string, stored: string) {
  const [scheme, salt, key] = stored.split("$");
  // accounts brought over from HQ have no password until the owner sets one
  if (scheme !== "scrypt" || !salt || !key) return false;
  const expected = Buffer.from(key, "hex");
  const actual = await scrypt(password, Buffer.from(salt, "hex"), expected.length);
  return timingSafeEqual(actual, expected);
}

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

/** A signed-in person. `roles` are HQ roles (see src/lib/hq/access.ts). */
export type DeskUser = { id: number; name: string; email: string; roles: Role[]; ownRoles?: Role[] };

/** A person as the Team page lists them. */
export type TeamMember = DeskUser & { active: boolean; hasPassword: boolean; title: string };

const USER_COLS = `id::int, name, email, roles`;

/** The legacy desk level kept in step with roles, so an older deploy still reads it. */
const legacyRole = (roles: readonly string[]) => (isOwner(roles) ? "admin" : "team");

export async function countUsers() {
  const rows = await (await db()).query(`select count(*)::int as n from desk_users`);
  return (rows[0] as { n: number }).n;
}

/** Cached for the request: the frame, the page and its parts share one read. */
export const listUsers = cache(readListUsers);

/** Everyone with an account, as the Team page lists them: listUsers as a read to share a round trip. */
export const usersRead: Read<TeamMember[]> = read(
  `select ${USER_COLS}, active, title, password_hash like 'scrypt$%' as "hasPassword" from desk_users where removed_at is null order by active desc, id`,
  undefined,
  (rows) => rows.map((r) => ({ ...r, roles: cleanRoles(r.roles) })) as TeamMember[],
);

async function readListUsers() {
  return readOne(await db(), usersRead);
}

/** What a new account gets when no role is chosen for it: a normal team member, never an owner. */
export const DEFAULT_ROLES: readonly Role[] = ["Contributor"];

/**
 * Adds an account. Roles are decided by the server: the caller is an owner on the Team page, or
 * nobody picks and the account is a normal team member. Never pass roles from a request body.
 */
export async function createUser(u: { name: string; email: string; password: string; roles?: readonly Role[] }) {
  const picked = cleanRoles(u.roles ?? []);
  const roles = picked.length ? picked : [...DEFAULT_ROLES];
  // an email that belongs to a removed account brings that account back, with its history;
  // one that belongs to someone still on the team returns no row, which is an error
  const rows = await (await db()).query(
    `insert into desk_users (name, email, role, roles, password_hash) values ($1, lower($2), $3, $4, $5)
     on conflict (email) do update set name = excluded.name, role = excluded.role, roles = excluded.roles,
       password_hash = excluded.password_hash, active = true, removed_at = null
       where desk_users.removed_at is not null
     returning id::int`,
    [u.name.trim(), u.email.trim(), legacyRole(roles), roles, await hashPassword(u.password)],
  );
  if (!rows[0]) throw new Error("That email already has an account.");
  return Number(rows[0].id);
}

/**
 * The very first account, made an Owner so someone can run HQ. Null once there is an account.
 *
 * Checking for an empty table isn't enough: two people setting up at once would both see it empty.
 * So the same statement first claims a row in app_meta, whose key is unique. Postgres makes a second
 * claim wait for the first to finish, then gives it nothing, and no claim means no account.
 */
export async function createFirstOwner(u: { name: string; email: string; password: string }) {
  const hash = await hashPassword(u.password);
  const q = await db();
  // a claim left from before the accounts were cleared out would block setup for good
  await q.query(`delete from app_meta where key = 'first_owner' and not exists (select 1 from desk_users)`);
  const rows = await q.query(
    `with claim as (
       insert into app_meta (key, value) select 'first_owner', now()::text where not exists (select 1 from desk_users)
       on conflict (key) do nothing returning key
     )
     insert into desk_users (name, email, role, roles, password_hash)
     select $1, lower($2), 'admin', array['Owner'], $3 from claim
     returning id::int`,
    [u.name.trim(), u.email.trim(), hash],
  );
  return rows[0] ? Number(rows[0].id) : null;
}

export async function setUserRoles(id: number, roles: Role[]) {
  const clean = cleanRoles(roles);
  await (await db()).query(`update desk_users set roles = $2, role = $3 where id = $1`, [id, clean, legacyRole(clean)]);
}

export async function setUserActive(id: number, active: boolean) {
  const statements: [string, unknown[]][] = [[`update desk_users set active = $2 where id = $1`, [id, active]]];
  // switching someone off signs them out everywhere
  if (!active) statements.push([`delete from desk_sessions where user_id = $1`, [id]]);
  await (await db()).batch(statements);
}

export async function setUserPassword(id: number, password: string) {
  const hash = await hashPassword(password);
  await (await db()).batch([
    [`update desk_users set password_hash = $2 where id = $1`, [id, hash]],
    [`delete from desk_sessions where user_id = $1`, [id]],
  ]);
}

/**
 * Takes someone off the team without deleting their row. Deleting it would wipe their attendance
 * and turn their leave into public holidays (leave with no person attached means a holiday), so
 * the row stays for history: switched off, password cleared, signed out everywhere, and left out
 * of the Team list. Adding the same email later brings the account back (see createUser).
 */
export async function removeUser(id: number) {
  await (await db()).batch([
    [`update desk_users set active = false, removed_at = now(), password_hash = '' where id = $1`, [id]],
    [`delete from desk_sessions where user_id = $1`, [id]],
    [`delete from hq_push_subs where user_id = $1`, [id]],
  ]);
}

export async function signIn(email: string, password: string) {
  const rows = (await (await db()).query(
    `select ${USER_COLS}, active, password_hash from desk_users where email = lower($1)`,
    [email.trim()],
  )) as (DeskUser & { active: boolean; password_hash: string })[];
  const user = rows[0];
  // still hash when the account doesn't exist, so timing doesn't reveal which emails are real
  const ok = user ? await checkPassword(password, user.password_hash) : (await hashPassword(password), false);
  if (!user || !ok || !user.active) return null;
  await startSession(user.id);
  return { id: user.id, name: user.name, email: user.email, roles: cleanRoles(user.roles) } satisfies DeskUser;
}

export async function startSession(userId: number) {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_HOURS * 36e5);
  // one round trip; separate statements, so the last one sees the new session
  await (await db()).batch([
    [`delete from desk_sessions where expires < now()`],
    [`insert into desk_sessions (token_hash, user_id, expires) values ($1, $2, $3)`, [sha256(token), userId, expires]],
    // a third device signs out the oldest (every session lasts the same time, so the latest to expire are the newest)
    [
      `delete from desk_sessions where user_id = $1 and token_hash not in
         (select token_hash from desk_sessions where user_id = $1 order by expires desc limit $2)`,
      [userId, MAX_SESSIONS],
    ],
  ]);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export async function signOut() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await (await db()).query(`delete from desk_sessions where token_hash = $1`, [sha256(token)]);
  jar.delete(SESSION_COOKIE);
}

/**
 * The signed-in team member, or null. `roles` are what they can use today: their own, plus the
 * roles of anyone they are the relief for on approved leave (HQ's effRoles), checked on every
 * request so cover ends the day the leave does. `ownRoles` are their own.
 */
export const currentUser = cache(readCurrentUser);

// The frame, the clock and the page each ask who's signed in; cache() makes that one query per request.
async function readCurrentUser(): Promise<DeskUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const rows = (await (await db()).query(
    `select u.id::int, u.name, u.email, u.roles,
       coalesce((select array_agg(distinct r) from hq_leave l join desk_users a on a.id = l.user_id cross join unnest(a.roles) r
         where l.relief_id = u.id and l.user_id <> u.id and l.status = 'approved' and l.type <> 'shift'
           and (now() at time zone 'Africa/Lagos')::date between l.start_date and coalesce(l.end_date, l.start_date)), '{}') as borrowed
     from desk_sessions s join desk_users u on u.id = s.user_id
     where s.token_hash = $1 and s.expires > now() and u.active`,
    [sha256(token)],
  )) as (DeskUser & { borrowed: string[] })[];
  const user = rows[0];
  if (!user) return null;
  const own = cleanRoles(user.roles);
  return { id: user.id, name: user.name, email: user.email, roles: withBorrowed(own, user.borrowed ?? []), ownRoles: own };
}

/** For pages and actions: the signed-in team member, or a redirect to a sign-in page (HQ's unless given). */
export async function requireUser(login = "/savvy-hq/login") {
  const user = await currentUser();
  if (!user) redirect(login);
  return user;
}

/**
 * For a page or action in one area: the signed-in person, sent to HQ's home if their roles don't
 * cover it. The Session Desk and the Calling Desk have sign-in pages of their own.
 */
export async function requireModule(mod: ModuleKey) {
  const user = await requireUser(loginFor(areaHref(mod)));
  if (!canUse(user.roles, mod)) redirect("/savvy-hq");
  return user;
}

/** For owner-only actions. Returns null instead of redirecting, so an action can say why it refused. */
export async function ownerOrNull() {
  const user = await requireUser();
  return isOwner(user.roles) ? user : null;
}
