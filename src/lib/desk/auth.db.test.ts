import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { connect, disconnect, isLocalUrl } from "../driver";

// Sign-in sessions against a real Postgres, with the cookie jar faked (there's no request here).
// Needs TEST_DATABASE_URL (local, "test" in the name); it is wiped first. Everyone is made up.

vi.mock("next/headers", () => ({ cookies: async () => ({ set: () => {}, get: () => undefined, delete: () => {} }) }));

const url = process.env.TEST_DATABASE_URL ?? "";
const usable = isLocalUrl(url) && /test/.test(new URL(url).pathname);

describe.skipIf(!usable)("sign-in sessions", () => {
  let auth: typeof import("./auth");
  let sql: ReturnType<typeof connect>;
  let ada: number, bo: number;
  const sessions = async (id: number) =>
    (await sql.query(`select extract(epoch from expires - now())::int as secs from desk_sessions where user_id = $1 order by expires`, [id])) as { secs: number }[];

  beforeAll(async () => {
    sql = connect(url);
    await sql.query(`drop schema public cascade`);
    await sql.query(`create schema public`);
    process.env.DATABASE_URL = url;
    auth = await import("./auth");
    await auth.createUser({ name: "Ada Owner", email: "ada@example.test", password: "a-long-password", roles: ["Owner"] });
    await auth.createUser({ name: "Bo Staff", email: "bo@example.test", password: "a-long-password", roles: ["Sales"] });
    const users = await auth.listUsers();
    [ada, bo] = ["ada", "bo"].map((n) => users.find((u) => u.email.startsWith(n))!.id);
  });

  afterAll(() => disconnect());

  it("lasts a day from signing in", async () => {
    expect(await auth.signIn("ada@example.test", "a-long-password")).not.toBeNull();
    const [s] = await sessions(ada);
    expect(s.secs).toBeGreaterThan(24 * 3600 - 60);
    expect(s.secs).toBeLessThanOrEqual(24 * 3600);
  });

  it("keeps someone on two devices at most, signing out the oldest", async () => {
    await auth.startSession(bo);
    await auth.startSession(bo);
    const [oldest] = (await sql.query(`select token_hash from desk_sessions where user_id = $1 order by expires limit 1`, [bo])) as { token_hash: string }[];
    await new Promise((r) => setTimeout(r, 20));
    await auth.startSession(bo);
    expect(await sessions(bo)).toHaveLength(2);
    expect(await sql.query(`select 1 from desk_sessions where token_hash = $1`, [oldest.token_hash])).toEqual([]);
    // someone else's sessions aren't touched
    expect(await sessions(ada)).toHaveLength(1);
  });

  it("shortens longer sign-ins made before, and trims extra devices, when the schema updates", async () => {
    await sql.query(`delete from desk_sessions`);
    for (const [tok, days] of [
      ["a", 14],
      ["b", 10],
      ["c", 3],
    ] as const)
      await sql.query(`insert into desk_sessions (token_hash, user_id, expires) values ($1, $2, now() + ($3 || ' days')::interval)`, [tok, bo, String(days)]);
    const { applySchema } = await import("../schema");
    await applySchema(sql);
    const left = await sessions(bo);
    expect(left).toHaveLength(2);
    for (const s of left) expect(s.secs).toBeLessThanOrEqual(24 * 3600);
  });

  it("makes one owner however many people set up an empty HQ at once", async () => {
    // several rounds, as a race doesn't show every time; each also starts over from an emptied table
    for (let round = 0; round < 10; round++) {
      await sql.query(`delete from desk_users`);
      const ids = await Promise.all(
        [1, 2, 3, 4, 5].map((n) => auth.createFirstOwner({ name: `Person ${n}`, email: `p${n}@example.test`, password: "a-long-password" })),
      );
      const made = ids.filter((id) => id !== null);
      expect(made).toHaveLength(1);
      expect(await sql.query(`select id::int, roles from desk_users`)).toEqual([{ id: made[0], roles: ["Owner"] }]);
    }
    expect(await auth.createFirstOwner({ name: "Late", email: "late@example.test", password: "a-long-password" })).toBeNull();
  });
});
