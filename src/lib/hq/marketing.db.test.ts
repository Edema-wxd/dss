import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, disconnect, isLocalUrl } from "../driver";

// The Marketing writes that check and change in one statement, against a real Postgres.
// Needs TEST_DATABASE_URL (local, "test" in the name); it is wiped first. Everything here is made up.

const url = process.env.TEST_DATABASE_URL ?? "";
const usable = isLocalUrl(url) && /test/.test(new URL(url).pathname);

describe.skipIf(!usable)("marketing in Postgres", () => {
  let mkt: typeof import("./marketing");
  let by: number;

  beforeAll(async () => {
    const sql = connect(url);
    await sql.query(`drop schema public cascade`);
    await sql.query(`create schema public`);
    process.env.DATABASE_URL = url;
    mkt = await import("./marketing");
    const { createUser } = await import("../desk/auth");
    by = await createUser({ name: "Ada Owner", email: "ada@example.test", password: "a-long-password", roles: ["Owner"] });
  });

  afterAll(() => disconnect());

  const nums = { followers: 1200, reach: 5000, impressions: null, engagements: 300, posts: 8, profileVisits: null, linkClicks: 40, leads: 2 };

  it("saves a month's numbers only for an account that's there", async () => {
    const id = await mkt.saveAccount(null, { platform: "instagram", handle: "@example", goal: 5000 }, by);
    expect(await mkt.accountExists(id)).toBe(true);
    expect(await mkt.saveMonthStats(id, "2026-11", nums, by)).toBe(true);
    expect(await mkt.saveMonthStats(id, "2026-11", { ...nums, followers: 1300 }, by)).toBe(true);
    expect(await mkt.saveMonthStats("no-such-account", "2026-11", nums, by)).toBe(false);
    expect((await mkt.listMonthStats()).map((s) => [s.accountId, s.month, s.followers, s.impressions])).toEqual([[id, "2026-11", 1300, null]]);
    expect(await mkt.listAccounts()).toEqual([{ id, platform: "instagram", handle: "@example", url: "", goal: 5000, ownerId: null }]);
  });

  it("removes a story for whoever added it or a manager, however old it is", async () => {
    const old = await mkt.addNews({ date: "2020-01-01", title: "An old story", url: "", source: "", summary: "", soWhat: "", tag: "", addedBy: "7" });
    expect(await mkt.removeNews(old, "8", false)).toEqual({ found: true, removed: false });
    expect(await mkt.removeNews(old, "7", false)).toEqual({ found: true, removed: true });
    expect(await mkt.removeNews(old, "7", false)).toEqual({ found: false, removed: false });
    const other = await mkt.addNews({ date: "2026-12-01", title: "New story", url: "", source: "", summary: "", soWhat: "", tag: "", addedBy: "7" });
    expect(await mkt.removeNews(other, "8", true)).toEqual({ found: true, removed: true });
  });

  it("reads one campaign as the list does", async () => {
    const id = await mkt.saveAd(null, { name: "Launch", budget: 100000, spend: 2500, loggedSpend: 2500 }, by);
    expect(await mkt.getAd(id)).toEqual((await mkt.listAds()).find((a) => a.id === id));
    expect(await mkt.getAd("no-such-ad")).toBeNull();
  });
});
