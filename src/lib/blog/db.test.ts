import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LIVE_POSTS_SQL, type Rows, SETTINGS_SQL, readBlog } from "./db";
import { row } from "./fixtures";

const NOW = new Date("2026-12-15T12:00:00Z");

describe("reading the blog", () => {
  it("only ever reads", async () => {
    const seen: string[] = [];
    await readBlog(async (text) => {
      seen.push(text);
      return [];
    }, NOW);
    expect(seen).toEqual(expect.arrayContaining([LIVE_POSTS_SQL, SETTINGS_SQL]));
    for (const text of seen) expect(text.trim()).toMatch(/^select\b/i);
    expect(seen.join(" ")).not.toMatch(/\b(insert|update|delete|create|alter|drop)\b/i);
  });

  it("shows nothing, without failing, before HQ has made its tables", async () => {
    const missing: Rows = async () => {
      throw Object.assign(new Error('relation "hq_blog_posts" does not exist'), { code: "42P01" });
    };
    expect(await readBlog(missing, NOW)).toEqual({ posts: [], settings: {} });
  });

  it("passes any other database error on", async () => {
    await expect(readBlog(async () => Promise.reject(new Error("connection refused")), NOW)).rejects.toThrow("connection refused");
  });

  it("drops samples and early posts even if the query let them through", async () => {
    const rows = [
      row({ id: "live" }),
      row({ id: "sample", sample: true }),
      row({ id: "early", status: "scheduled", publishAt: "2026-12-16T09:00:00Z" }),
      row({ id: "draft", status: "draft" }),
    ];
    const blog = await readBlog(async (text) => (text === LIVE_POSTS_SQL ? rows : [{ value: { hubs: { Growth: { intro: "Hi" } } } }]), NOW);
    expect(blog.posts.map((p) => p.id)).toEqual(["live"]);
    expect(blog.settings).toEqual({ hubs: { Growth: { intro: "Hi" } } });
  });
});

// The live-posts query against a real Postgres. Needs TEST_DATABASE_URL pointing at a local
// database with "test" in its name; the tables are made here the way HQ makes them, then dropped.

const url = process.env.TEST_DATABASE_URL ?? "";
const usable = (() => {
  try {
    const u = new URL(url);
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(u.hostname) && /test/.test(u.pathname);
  } catch {
    return false;
  }
})();

describe.skipIf(!usable)("the live-posts query in Postgres", () => {
  const client = new Client({ connectionString: url });
  const rows: Rows = async (text, params) => (await client.query(text, params as unknown[])).rows;

  beforeAll(async () => {
    await client.connect();
    await client.query(`drop table if exists hq_blog_posts, hq_settings, desk_users cascade`);
    // desk_users as the website first made it, plus the title column HQ adds
    await client.query(`create table desk_users (id bigserial primary key, email text not null unique, name text not null, role text not null default 'team',
      password_hash text not null, created timestamptz not null default now(), title text not null default '')`);
    await client.query(`create table hq_blog_posts (id text primary key, slug text not null default '', template text not null default 'brief',
      category text not null default '', title text not null default '', dek text not null default '', tags text not null default '',
      author_id bigint references desk_users(id) on delete set null, status text not null default 'draft', publish_at timestamptz, published_at timestamptz,
      blocks jsonb not null default '[]', cover jsonb not null default '{}', seo jsonb not null default '{}', cta text not null default '',
      picks jsonb not null default '[]', links jsonb not null default '[]', stats jsonb not null default '{}', sample boolean not null default false,
      created_at timestamptz not null default now(), created_by bigint, updated_at timestamptz not null default now(), updated_by bigint)`);
    await client.query(`create table hq_settings (key text primary key, value jsonb not null default '{}', updated_by bigint, updated_at timestamptz not null default now())`);
    await client.query(`insert into desk_users (id, email, name, password_hash, title) values (1, 'ada@example.test', 'Ada Example', 'x', 'Brand strategist')`);
    const add = (id: string, status: string, publishAt: string | null, publishedAt: string | null, extra = "") =>
      client.query(
        `insert into hq_blog_posts (id, slug, title, category, status, publish_at, published_at, author_id, blocks, sample)
         values ($1, $1, $1, 'Growth', $2, $3::timestamptz, $4::timestamptz, 1, '[{"type":"p","v":{"t":"Hi"}}]', ${extra === "sample" ? "true" : "false"})`,
        [id, status, publishAt, publishedAt],
      );
    await add("published-old", "published", null, "2026-11-01T09:00:00Z");
    await add("published-new", "published", null, "2026-12-01T09:00:00Z");
    await add("scheduled-due", "scheduled", "2026-12-10T09:00:00Z", "2026-12-10T09:00:00Z");
    await add("scheduled-later", "scheduled", "2099-01-01T09:00:00Z", "2099-01-01T09:00:00Z");
    await add("draft", "draft", null, null);
    await add("review", "review", null, null);
    await add("sample", "published", null, "2026-12-05T09:00:00Z", "sample");
    await client.query(`insert into hq_blog_posts (id, slug, status, published_at) values ('no-slug', '', 'published', now())`);
    await client.query(`insert into hq_settings (key, value) values ('blog', '{"bots":{"GPTBot":false}}'), ('other', '{"x":1}')`);
  });

  afterAll(async () => {
    await client.query(`drop table if exists hq_blog_posts, hq_settings, desk_users cascade`);
    await client.end();
  });

  it("returns live posts only, newest first, with their author", async () => {
    const blog = await readBlog(rows);
    expect(blog.posts.map((p) => p.id)).toEqual(["scheduled-due", "published-new", "published-old"]);
    expect(blog.posts[0]).toMatchObject({
      author: { id: 1, name: "Ada Example", title: "Brand strategist" },
      publishedAt: "2026-12-10T09:00:00Z",
      blocks: [{ type: "p", v: { t: "Hi" } }],
    });
    expect(blog.settings).toEqual({ bots: { GPTBot: false } });
  });

  it("still answers when desk_users has no title column", async () => {
    await client.query(`alter table desk_users drop column title`);
    const blog = await readBlog(rows);
    expect(blog.posts[0].author).toEqual({ id: 1, name: "Ada Example", title: "" });
  });
});
