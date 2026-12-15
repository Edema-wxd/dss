import { type Post, toPost } from "./model";

// Made-up posts for the tests. Nobody here is real.

let n = 0;

/** A row as the live-posts query returns it, with anything overridden. */
export function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  n++;
  return {
    id: `post-${n}`,
    slug: `post-${n}`,
    template: "brief",
    category: "Growth",
    title: `Post number ${n}`,
    dek: "A standfirst.",
    tags: "visibility, referrals",
    status: "published",
    publishAt: "",
    publishedAt: `2026-11-${String(10 + (n % 15)).padStart(2, "0")}T09:00:00Z`,
    updatedAt: `2026-11-${String(10 + (n % 15)).padStart(2, "0")}T09:00:00Z`,
    blocks: [{ type: "p", v: { t: "Hello there." } }],
    cover: {},
    seo: {},
    cta: "Free Visibility Session",
    picks: [],
    links: [],
    sample: false,
    authorId: 7,
    authorName: "Ada Example",
    authorTitle: "Brand strategist",
    ...over,
  };
}

export const post = (over: Record<string, unknown> = {}): Post => toPost(row(over));
