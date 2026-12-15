import "server-only";
import { cache } from "react";
import { db } from "../desk/db";
import { newId } from "./data";
import {
  type AiQuestion,
  type Assistant,
  type BlogPost,
  type BlogSettings,
  type PostStatus,
  SAMPLE_HUB_INTROS,
  SAMPLE_INSIGHTS,
  SAMPLE_POSTS,
  SAMPLE_QUERIES,
  SAMPLE_QUESTIONS,
  type Seen,
  googleTitle,
  postUrl,
  sampleBlocks,
  slugify,
  templateOf,
} from "./blog-model";

// Reading and writing the Blog. Callers check access and Blog roles first (see the actions).

type Stmt = [text: string, params: unknown[]];

const iso = (col: string) => `coalesce(to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '')`;

const POST_COLS = `id, slug, template, category, title, dek, tags, author_id::int as "authorId", status, ${iso("publish_at")} as "publishAt",
  ${iso("published_at")} as "publishedAt", blocks, cover, seo, cta, picks, links, stats, sample, ${iso("created_at")} as "createdAt",
  created_by::int as "createdBy", ${iso("updated_at")} as "updatedAt", updated_by::int as "updatedBy"`;

export const listBlogPosts = cache(async (): Promise<BlogPost[]> => (await (await db()).query(`select ${POST_COLS} from hq_blog_posts order by updated_at desc`)) as BlogPost[]);

export async function getBlogPost(id: string): Promise<BlogPost | null> {
  const rows = await (await db()).query(`select ${POST_COLS} from hq_blog_posts where id = $1`, [id]);
  return (rows[0] as BlogPost) ?? null;
}

/** Whether another post already uses this web address. */
export async function slugTaken(slug: string, exceptId: string | null) {
  const rows = await (await db()).query(`select 1 from hq_blog_posts where slug = $1 and id is distinct from $2`, [slug, exceptId]);
  return rows.length > 0;
}

export type PostInput = Pick<BlogPost, "slug" | "template" | "category" | "title" | "dek" | "tags" | "authorId" | "blocks" | "cover" | "seo" | "cta" | "picks" | "links">;

/** Adds a post (no id) or changes one's words and settings. Status changes go through statusStmt. */
export function savePostStmt(id: string | null, p: PostInput, by: number): { id: string; stmt: Stmt } {
  const params = [p.slug, p.template, p.category, p.title, p.dek, p.tags, p.authorId, JSON.stringify(p.blocks), JSON.stringify(p.cover), JSON.stringify(p.seo), p.cta, JSON.stringify(p.picks), JSON.stringify(p.links), by];
  if (id)
    return {
      id,
      stmt: [
        `update hq_blog_posts set slug = $1, template = $2, category = $3, title = $4, dek = $5, tags = $6, author_id = $7, blocks = $8::jsonb, cover = $9::jsonb,
           seo = $10::jsonb, cta = $11, picks = $12::jsonb, links = $13::jsonb, updated_by = $14, updated_at = now() where id = $15`,
        [...params, id],
      ],
    };
  const nid = newId();
  return {
    id: nid,
    stmt: [
      `insert into hq_blog_posts (slug, template, category, title, dek, tags, author_id, blocks, cover, seo, cta, picks, links, created_by, updated_by, id)
       values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb, $11, $12::jsonb, $13::jsonb, $14, $14, $15)`,
      [...params, nid],
    ],
  };
}

/** Moves a post to a status. Publishing stamps the first publish date; scheduling sets when. */
export function statusStmt(id: string, status: PostStatus, publishAt: string | null, by: number): Stmt {
  return [
    `update hq_blog_posts set status = $2, publish_at = $3::timestamptz,
       published_at = case when $2 = 'published' then coalesce(published_at, now()) when $2 = 'scheduled' then coalesce(published_at, $3::timestamptz) else published_at end,
       updated_by = $4, updated_at = now() where id = $1`,
    [id, status, publishAt, by],
  ];
}

export const deletePostStmt = (id: string): Stmt => [`delete from hq_blog_posts where id = $1`, [id]];

/* ── Settings ────────────────────────────────────────────────────────── */

export const blogSettings = cache(async (): Promise<BlogSettings> => {
  const rows = await (await db()).query(`select value from hq_settings where key = 'blog'`);
  return (rows[0]?.value as BlogSettings) ?? {};
});

/** Sets one top-level Blog setting. */
export function setBlogSettingStmt(key: keyof BlogSettings, value: unknown, by: number): Stmt {
  return [
    `insert into hq_settings (key, value, updated_by) values ('blog', jsonb_build_object($1::text, $2::jsonb), $3)
     on conflict (key) do update set value = hq_settings.value || jsonb_build_object($1::text, $2::jsonb), updated_by = $3, updated_at = now()`,
    [key, JSON.stringify(value), by],
  ];
}

/** Merges entries into one object-valued Blog setting (roles, authors, bots, hubs), one level deep. */
export function mergeBlogSettingStmt(key: keyof BlogSettings, patch: Record<string, unknown>, by: number): Stmt {
  return [
    `insert into hq_settings (key, value, updated_by) values ('blog', jsonb_build_object($1::text, $2::jsonb), $3)
     on conflict (key) do update set value = hq_settings.value || jsonb_build_object($1::text,
       (case when jsonb_typeof(hq_settings.value -> $1::text) = 'object' then hq_settings.value -> $1::text else '{}'::jsonb end) || $2::jsonb),
       updated_by = $3, updated_at = now()`,
    [key, JSON.stringify(patch), by],
  ];
}

/* ── AI visibility questions ─────────────────────────────────────────── */

export async function listQuestions(): Promise<AiQuestion[]> {
  return (await (await db()).query(
    `select id, question, results, coalesce(to_char(checked_at, 'YYYY-MM-DD'), '') as "checkedAt", sample from hq_blog_questions order by created_at, id`,
  )) as AiQuestion[];
}

export const addQuestionStmt = (question: string, by: number): Stmt => [`insert into hq_blog_questions (id, question, created_by) values ($1, $2, $3)`, [newId(), question, by]];

/** Records what one assistant said for a question, dated today (Lagos). */
export const setSeenStmt = (id: string, who: Assistant, seen: Seen): Stmt => [
  `update hq_blog_questions set results = results || jsonb_build_object($2::text, $3::text), checked_at = (now() at time zone 'Africa/Lagos')::date, updated_at = now() where id = $1`,
  [id, who, seen],
];

export const deleteQuestionStmt = (id: string): Stmt => [`delete from hq_blog_questions where id = $1`, [id]];

/* ── Sample content ──────────────────────────────────────────────────── */

/**
 * The prototype's posts, tracked questions, search figures and hub intros, each marked as a
 * sample. Safe to run again: posts already there (by address) and hub intros already written stay.
 */
export function sampleStmts(authorId: number, by: number): Stmt[] {
  const out: Stmt[] = [];
  const slugs = SAMPLE_POSTS.map((s) => s.slug ?? slugify(s.t));
  SAMPLE_POSTS.forEach((s, i) => {
    const tpl = templateOf(s.tp);
    const isFull = tpl.sample.title.startsWith(s.t.replace(/\?$/, "").slice(0, 30));
    const blocks = isFull ? sampleBlocks(tpl) : [{ type: "p", v: { t: `${s.t}. A sample post: the words are still to come.` } }];
    const live = s.st === "published";
    const stats = s.c === null ? {} : { clicks: s.c, change: s.ch, seen: Math.round(s.c * 13.5), position: 8.4, queries: SAMPLE_QUERIES[s.tp].map((q, j) => [q, [61, 34, 19][j]]) };
    const picks = slugs.filter((x, j) => j !== i).slice(0, 3);
    const at = `${s.up}T09:00:00Z`;
    out.push([
      `insert into hq_blog_posts (id, slug, template, category, title, dek, tags, author_id, status, publish_at, published_at, blocks, cover, seo, cta, picks, links, stats, sample, created_at, created_by, updated_at, updated_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz, $11::timestamptz, $12::jsonb, '{}', $13::jsonb, 'Free Visibility Session', $14::jsonb, $15::jsonb, $16::jsonb, true, $17::timestamptz, $18, $17::timestamptz, $18)
       on conflict do nothing`,
      [
        `sample-${slugs[i]}`,
        slugs[i],
        s.tp,
        s.cat,
        isFull ? tpl.sample.title : s.t,
        isFull ? tpl.sample.dek : "",
        "",
        authorId,
        s.st,
        s.st === "scheduled" ? at : null,
        live ? at : s.st === "scheduled" ? at : null,
        JSON.stringify(blocks),
        JSON.stringify({ kw: s.kw, title: googleTitle(isFull ? tpl.sample.title : s.t), desc: "" }),
        // suggested reads are filled in by id once every post is in
        JSON.stringify([]),
        JSON.stringify(s.links.map(postUrl)),
        JSON.stringify(stats),
        at,
        by,
      ],
    ]);
    out.push([`update hq_blog_posts set picks = $2::jsonb where id = $1 and picks = '[]'::jsonb`, [`sample-${slugs[i]}`, JSON.stringify(picks.map((x) => `sample-${x}`))]]);
  });
  SAMPLE_QUESTIONS.forEach(([q, seen], i) => {
    const results = { chatgpt: seen[0], perplexity: seen[1], google: seen[2], copilot: seen[3] };
    out.push([
      `insert into hq_blog_questions (id, question, results, checked_at, sample, created_by, created_at) values ($1, $2, $3::jsonb, current_date, true, $4, now() + ($5 || ' milliseconds')::interval) on conflict do nothing`,
      [`sample-q${i + 1}`, q, JSON.stringify(results), by, String(i)],
    ]);
  });
  const hubs = Object.fromEntries(Object.entries(SAMPLE_HUB_INTROS).map(([k, intro]) => [k, { intro }]));
  // hub intros already written win over the samples; typed-in search figures are never replaced
  out.push([
    `insert into hq_settings (key, value, updated_by) values ('blog', jsonb_build_object('hubs', $1::jsonb, 'insights', $2::jsonb), $3)
     on conflict (key) do update set value = hq_settings.value
       || jsonb_build_object('hubs', $1::jsonb || case when jsonb_typeof(hq_settings.value -> 'hubs') = 'object' then hq_settings.value -> 'hubs' else '{}'::jsonb end)
       || case when coalesce((hq_settings.value -> 'insights' ->> 'sample')::boolean, true) then jsonb_build_object('insights', $2::jsonb) else '{}'::jsonb end,
       updated_by = $3, updated_at = now()`,
    [JSON.stringify(hubs), JSON.stringify(SAMPLE_INSIGHTS), by],
  ]);
  return out;
}

/** Takes the samples out again: sample posts, sample questions and sample search figures. */
export const clearSampleStmts = (by: number): Stmt[] => [
  [`delete from hq_blog_posts where sample`, []],
  [`delete from hq_blog_questions where sample`, []],
  [
    `update hq_settings set value = value - 'insights', updated_by = $1, updated_at = now() where key = 'blog' and coalesce((value -> 'insights' ->> 'sample')::boolean, false)`,
    [by],
  ],
];
