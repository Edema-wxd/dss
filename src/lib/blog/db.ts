import "server-only";
import { neon } from "@neondatabase/serverless";
import { cacheLife, cacheTag } from "next/cache";
import { type BlogSettings, type Post, livePosts, toPost } from "./model";

// Reads The Visibility Brief from the database DSS HQ writes to. Read only: no writes, and unlike
// the desk's db() it never creates or changes tables. HQ owns hq_blog_posts and hq_settings.

export type Rows = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

const iso = (col: string) => `coalesce(to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '')`;

/**
 * Posts that may be live: published, or scheduled for now or earlier, and never samples. The
 * author's job title is read through to_jsonb so a database without that column still answers.
 */
export const LIVE_POSTS_SQL = `select p.id, p.slug, p.template, p.category, p.title, p.dek, p.tags, p.status,
  ${iso("p.publish_at")} as "publishAt", ${iso("p.published_at")} as "publishedAt", ${iso("p.updated_at")} as "updatedAt",
  p.blocks, p.cover, p.seo, p.cta, p.picks, p.links, p.sample,
  p.author_id::int as "authorId", u.name as "authorName", coalesce(to_jsonb(u) ->> 'title', '') as "authorTitle"
from hq_blog_posts p left join desk_users u on u.id = p.author_id
where not p.sample and p.slug <> ''
  and (p.status = 'published' or (p.status = 'scheduled' and p.publish_at <= now()))
order by coalesce(p.published_at, p.publish_at) desc nulls last, p.title`;

export const SETTINGS_SQL = `select value from hq_settings where key = 'blog'`;

/** Postgres "no such table": HQ hasn't made the Blog's tables yet, so there is nothing to show. */
const missingTable = (e: unknown) => !!e && typeof e === "object" && (e as { code?: unknown }).code === "42P01";

async function orEmpty<T>(read: () => Promise<T>, empty: T): Promise<T> {
  try {
    return await read();
  } catch (e) {
    if (missingTable(e)) return empty;
    throw e;
  }
}

export type Blog = { posts: Post[]; settings: BlogSettings };

/** The live posts, newest first, and the Blog's settings. */
export async function readBlog(rows: Rows, now = new Date()): Promise<Blog> {
  const [postRows, settingRows] = await Promise.all([orEmpty(() => rows(LIVE_POSTS_SQL), []), orEmpty(() => rows(SETTINGS_SQL), [])]);
  const value = settingRows[0]?.value;
  const settings = value && typeof value === "object" && !Array.isArray(value) ? (value as BlogSettings) : {};
  // the query already filters; this repeats the rule so a sample or an early post can never slip through
  return { posts: livePosts(postRows.map(toPost), now), settings };
}

/**
 * The Blog as every page, the sitemap and robots.txt see it. Cached for a minute, so a post
 * published or scheduled in HQ shows up within a minute or two without a redeploy.
 */
export async function loadBlog(): Promise<Blog> {
  "use cache";
  cacheLife("minutes");
  cacheTag("blog");

  const url = process.env.DATABASE_URL;
  if (!url) {
    console.warn("The Visibility Brief: DATABASE_URL is not set, so the blog shows no posts.");
    return { posts: [], settings: {} };
  }
  const sql = neon(url);
  return readBlog((text, params) => sql.query(text, params ?? []) as Promise<Record<string, unknown>[]>);
}
