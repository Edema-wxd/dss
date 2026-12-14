// Fields a request can never set. The server decides them: who a record is, who made it, and
// what an account may do. Every action reads the fields it accepts one by one, so anything else
// a request sends is ignored; this list is the second lock behind that.
//
// Roles are given only by an owner on the Team page (setTeamRoles, addTeamMember), and the very
// first account is the only one that starts as an Owner. HQ has no plans or billing tiers, but
// "plan" is listed so one can never slip in later.

/** Keys stripped from any request body that reaches an account or settings write. */
export const PROTECTED_FIELDS = [
  "id",
  "role",
  "roles",
  "isAdmin",
  "admin",
  "isOwner",
  "plan",
  "active",
  "password",
  "passwordHash",
  "password_hash",
  "userId",
  "user_id",
  "createdBy",
  "created_by",
  "createdAt",
  "created_at",
  "updatedBy",
  "updated_by",
  "by",
] as const;

/**
 * Columns no generic update may write. A record's `role` column is someone's job title, not
 * access, so it isn't here; desk_users is only ever written by the fixed queries in auth.ts.
 */
export const PROTECTED_COLUMNS: ReadonlySet<string> = new Set([
  "id",
  "roles",
  "active",
  "password_hash",
  "user_id",
  "created_by",
  "created_at",
  "updated_by",
]);

const PROTECTED: ReadonlySet<string> = new Set(PROTECTED_FIELDS);

export const isProtectedField = (key: string) => PROTECTED.has(key);

/** A copy of a request body without the protected keys. */
export function withoutProtected<T extends Record<string, unknown>>(input: T): T {
  const out: Record<string, unknown> = {};
  if (!input || typeof input !== "object") return out as T;
  for (const [k, v] of Object.entries(input)) if (!PROTECTED.has(k)) out[k] = v;
  return out as T;
}

/** Throws if an update would write a protected column. A bug in our own field maps, never user input. */
export function assertWritableColumns(table: string, columns: Iterable<string>) {
  for (const c of columns) if (PROTECTED_COLUMNS.has(c)) throw new Error(`${table}.${c} can't be set by an update`);
}
