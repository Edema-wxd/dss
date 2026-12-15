// The Visibility Brief on the website: what a post looks like when DSS HQ hands it over, which
// posts are live, and the search code, sitemap and robots rules built from them. HQ (the `admin`
// branch) writes the posts; the website only reads them. The block types, calls to action, bots and
// the jsonLd() logic are copied from HQ's src/lib/hq/blog-model.ts, so keep the two in step.
// No database or React here.

export const BLOG_PATH = "/the-visibility-brief";
export const BLOG_NAME = "The Visibility Brief";

/** The website's own address, without a trailing slash. */
export const siteUrl = () => (process.env.SITE_URL || "https://www.digitalsavvystudios.com").replace(/\/+$/, "");

export const CATEGORIES = ["Growth", "Launches", "Pricing", "Brand breakdowns", "Founders", "Content"] as const;

/* ── Blocks ──────────────────────────────────────────────────────────── */

export const BLOCK_TYPES = [
  "p", "h2", "take", "img", "pair", "quote", "cta", "short", "qa", "glance", "gallery", "ba", "chart", "video",
  "steal", "sources", "step", "memo", "audio", "margin", "qcard", "week", "fact",
] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

/** A block's fields. Images keep their links in `imgs`, one per picture the block shows. */
export type BlockValue = Record<string, string | number | string[] | undefined> & { imgs?: string[] };
export type Block = { type: BlockType; v: BlockValue };

export const isBlockType = (t: unknown): t is BlockType => typeof t === "string" && (BLOCK_TYPES as readonly string[]).includes(t);

/* ── Calls to action ─────────────────────────────────────────────────── */

export type Cta = { heading: string; line: string; button: string; href: string };

const SESSION_CTA: Cta = { heading: "Is your brand losing customers?", line: "Get a free Visibility Session.", button: "Apply now", href: "/#apply" };

/**
 * The calls to action HQ offers, as the website shows them. Only the Visibility Session has a page
 * on the website so far, so the email sign-up and the Sprint fall back to it until theirs exist.
 */
export const CTAS: Record<string, Cta> = {
  "Free Visibility Session": SESSION_CTA,
};

export const ctaOf = (name: string): Cta => CTAS[name] ?? SESSION_CTA;

/** Where a call-to-action block in a post's body points. */
export const BLOCK_CTA_HREF = SESSION_CTA.href;

/* ── Posts ───────────────────────────────────────────────────────────── */

export type PostStatus = "draft" | "review" | "scheduled" | "published";

export type Author = { id: number | null; name: string; title: string };
export type AuthorProfile = { bio?: string; cred?: string; links?: string };

export type Post = {
  id: string;
  slug: string;
  template: string;
  category: string;
  title: string;
  dek: string;
  tags: string;
  status: PostStatus;
  publishAt: string; // ISO, for scheduled posts
  publishedAt: string; // ISO
  updatedAt: string; // ISO
  blocks: Block[];
  cover: { url?: string; alt?: string };
  seo: { kw?: string; title?: string; desc?: string };
  cta: string;
  picks: string[];
  links: string[];
  sample: boolean;
  author: Author;
};

const str = (v: unknown) => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const strList = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const STATUSES: PostStatus[] = ["draft", "review", "scheduled", "published"];

function toBlock(raw: unknown): Block | null {
  const b = obj(raw);
  if (!isBlockType(b.type)) return null;
  const v: BlockValue = {};
  for (const [k, x] of Object.entries(obj(b.v))) {
    if (k === "imgs") v.imgs = strList(x).filter((u) => /^https:\/\//.test(u));
    else if (typeof x === "string" || typeof x === "number") v[k] = x;
  }
  return { type: b.type, v };
}

/** A row from hq_blog_posts (joined to its author) as the website uses it. Anything odd is dropped, not shown. */
export function toPost(row: Record<string, unknown>): Post {
  const cover = obj(row.cover);
  const seo = obj(row.seo);
  const status = str(row.status) as PostStatus;
  return {
    id: str(row.id),
    slug: str(row.slug),
    template: str(row.template) || "brief",
    category: str(row.category),
    title: str(row.title),
    dek: str(row.dek),
    tags: str(row.tags),
    status: STATUSES.includes(status) ? status : "draft",
    publishAt: str(row.publishAt),
    publishedAt: str(row.publishedAt),
    updatedAt: str(row.updatedAt),
    blocks: (Array.isArray(row.blocks) ? row.blocks : []).map(toBlock).filter((b): b is Block => !!b),
    cover: { url: /^https:\/\//.test(str(cover.url)) ? str(cover.url) : undefined, alt: str(cover.alt) },
    seo: { kw: str(seo.kw), title: str(seo.title), desc: str(seo.desc) },
    cta: str(row.cta),
    picks: strList(row.picks),
    links: strList(row.links),
    sample: row.sample === true,
    author: {
      id: row.authorId === null || row.authorId === undefined ? null : Number(row.authorId),
      name: str(row.authorName) || "Digital Savvy Studios",
      title: str(row.authorTitle),
    },
  };
}

/** Live on the website: published, or scheduled and its time has come. Samples never are. */
export function isLive(p: Pick<Post, "status" | "publishAt" | "sample" | "slug">, now: Date) {
  if (p.sample || !p.slug) return false;
  if (p.status === "published") return true;
  return p.status === "scheduled" && !!p.publishAt && new Date(p.publishAt) <= now;
}

/** When a post went live: its publish date, or the time it was scheduled for. */
export const liveDate = (p: Pick<Post, "publishedAt" | "publishAt">) => p.publishedAt || p.publishAt;

/** The live posts, newest first. */
export const livePosts = (posts: readonly Post[], now: Date) =>
  posts.filter((p) => isLive(p, now)).sort((a, b) => liveDate(b).localeCompare(liveDate(a)) || a.title.localeCompare(b.title));

export const postUrl = (slug: string) => `${BLOG_PATH}/${slug}`;

export const countWords = (s: unknown) => str(s).trim().split(/\s+/).filter(Boolean).length;

const strings = (v: BlockValue) => Object.values(v).filter((x): x is string => typeof x === "string");

/** Minutes to read: every word a reader sees, at 220 words a minute. */
export const readMins = (p: Pick<Post, "title" | "dek" | "blocks">) =>
  Math.max(1, Math.round(countWords([p.title, p.dek, ...p.blocks.map((b) => strings(b.v).join(" "))].join(" ")) / 220));

/** Lines of a list block (takeaways, lessons, checklist), blanks left out. */
export const lines = (t: unknown) => str(t).split("\n").map((s) => s.trim()).filter(Boolean);

/** A date as readers see it, in Lagos time: "3 December 2026". */
export function formatDate(iso: string) {
  if (!iso) return "";
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" }).format(d);
}

/** Same calendar day in Lagos, so a post edited the day it went out doesn't show two dates. */
export const sameDay = (a: string, b: string) => !!a && !!b && formatDate(a) === formatDate(b);

/* ── Reading around a post ───────────────────────────────────────────── */

/** Up to three posts to read next: the ones chosen in HQ, then the newest in the same category. */
export function suggestedReads(post: Post, live: readonly Post[], n = 3): Post[] {
  const others = live.filter((p) => p.id !== post.id);
  const out: Post[] = [];
  for (const id of post.picks) {
    const p = others.find((o) => o.id === id);
    if (p && !out.includes(p)) out.push(p);
  }
  for (const p of others) if (p.category === post.category && !out.includes(p)) out.push(p);
  return out.slice(0, n);
}

/** The live posts this post links to, in the order they were added. */
export function linkedPosts(post: Post, live: readonly Post[]): Post[] {
  return post.links.map((u) => live.find((p) => p.id !== post.id && postUrl(p.slug) === u)).filter((p, i, a): p is Post => !!p && a.indexOf(p) === i);
}

/** The posts either side by date: `older` went out before this one, `newer` after it. */
export function neighbours(post: Post, live: readonly Post[]) {
  const i = live.findIndex((p) => p.id === post.id);
  return { newer: i > 0 ? live[i - 1] : undefined, older: i >= 0 ? live[i + 1] : undefined };
}

/** An id for a heading, from its words, unique on the page. */
export function headingIds(blocks: readonly Block[]): Map<number, string> {
  const seen = new Set<string>();
  const out = new Map<number, string>();
  blocks.forEach((b, i) => {
    if (b.type !== "h2" || !str(b.v.t).trim()) return;
    const base = str(b.v.t).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "section";
    let id = base;
    for (let n = 2; seen.has(id); n++) id = `${base}-${n}`;
    seen.add(id);
    out.set(i, id);
  });
  return out;
}

/** The numbers a chart block draws, from "12, 20, 28". */
export const chartValues = (vals: unknown) =>
  str(vals)
    .split(",")
    .map((x) => parseFloat(x))
    .filter((x) => Number.isFinite(x) && x >= 0);

/** A YouTube or Instagram link as an address the page can embed, or null for anything else. */
export function videoEmbed(link: unknown): string | null {
  let u: URL;
  try {
    u = new URL(str(link).trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.replace(/^(www|m)\./, "");
  const id = (s: string | null | undefined) => (s && /^[\w-]{6,20}$/.test(s) ? s : null);
  if (host === "youtu.be") {
    const v = id(u.pathname.split("/")[1]);
    return v ? `https://www.youtube-nocookie.com/embed/${v}` : null;
  }
  if (host === "youtube.com") {
    const [, kind, rest] = u.pathname.split("/");
    const v = id(kind === "watch" ? u.searchParams.get("v") : kind === "shorts" || kind === "embed" || kind === "live" ? rest : null);
    return v ? `https://www.youtube-nocookie.com/embed/${v}` : null;
  }
  if (host === "instagram.com") {
    const [, kind, code] = u.pathname.split("/");
    return ["p", "reel", "tv"].includes(kind) && id(code) ? `https://www.instagram.com/${kind}/${code}/embed` : null;
  }
  return null;
}

/* ── Categories and authors ──────────────────────────────────────────── */

export const hubSlug = (cat: string) => cat.toLowerCase().replace(/\s+/g, "-");
export const hubUrl = (cat: string) => `${BLOG_PATH}/${hubSlug(cat)}`;

/** The category a hub address belongs to, if any: HQ's categories, then any a live post uses. */
export function categoryOfHub(slug: string, live: readonly Post[]): string | null {
  const all = [...CATEGORIES, ...live.map((p) => p.category)].filter(Boolean);
  return all.find((c) => hubSlug(c) === slug) ?? null;
}

/** Categories that have live posts, HQ's order first. */
export function liveCategories(live: readonly Post[]): string[] {
  const used = new Set(live.map((p) => p.category).filter(Boolean));
  return [...CATEGORIES.filter((c) => used.has(c)), ...[...used].filter((c) => !(CATEGORIES as readonly string[]).includes(c)).sort()];
}

/** A topic hub is ready for search once it has an intro and three posts (HQ's rule). */
export const hubReady = (posts: number, intro: string | undefined) => !!str(intro).trim() && posts >= 3;

export const authorSlug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-+|-+$/g, "");
export const authorUrl = (name: string) => `${BLOG_PATH}/authors/${authorSlug(name)}`;

/** The author's profile links as full addresses. */
export const profileLinks = (profile: AuthorProfile | undefined) =>
  str(profile?.links)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (/^https?:\/\//.test(s) ? s : `https://${s}`));

/* ── Settings HQ keeps under hq_settings 'blog' ──────────────────────── */

export type BlogSettings = {
  authors?: Record<string, AuthorProfile>;
  bots?: Record<string, boolean>;
  hubs?: Record<string, { intro?: string }>;
};

export const hubIntro = (s: BlogSettings, cat: string) => str(s.hubs?.[cat]?.intro).trim();
export const authorProfile = (s: BlogSettings, id: number | null) => (id === null ? undefined : s.authors?.[String(id)]);

/* ── Search code ─────────────────────────────────────────────────────── */

/**
 * The schema.org JSON-LD for a post's page, as HQ's jsonLd() builds it, with three changes: the
 * headline and description fall back to the title and standfirst, the image is the cover itself
 * (only when there is one), and a video is described only when it has a link.
 */
export function jsonLd(p: Post, profile: AuthorProfile | undefined, base = siteUrl()) {
  const url = base + postUrl(p.slug);
  const org = { "@type": "Organization", "@id": `${base}/#org`, name: "Digital Savvy Studios", url: base };
  const published = liveDate(p).slice(0, 10);
  const modified = (p.updatedAt || liveDate(p)).slice(0, 10);
  const headline = p.seo.title || p.title;
  const graph: Record<string, unknown>[] = [
    {
      "@type": "BlogPosting",
      headline,
      description: p.seo.desc || p.dek,
      url,
      datePublished: published,
      dateModified: modified,
      articleSection: p.category,
      keywords: p.tags,
      ...(p.cover.url ? { image: p.cover.url } : {}),
      author: {
        "@type": "Person",
        name: p.author.name,
        jobTitle: p.author.title,
        url: base + authorUrl(p.author.name),
        sameAs: profileLinks(profile),
      },
      publisher: org,
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: BLOG_NAME, item: base + BLOG_PATH },
        { "@type": "ListItem", position: 2, name: p.category, item: base + hubUrl(p.category) },
        { "@type": "ListItem", position: 3, name: headline },
      ],
    },
    org,
  ];
  const qas = p.blocks.filter((b) => b.type === "qa" && str(b.v.q).trim() && str(b.v.a).trim());
  if (qas.length) graph.push({ "@type": "FAQPage", mainEntity: qas.map((b) => ({ "@type": "Question", name: b.v.q, acceptedAnswer: { "@type": "Answer", text: b.v.a } })) });
  const vid = p.blocks.find((b) => b.type === "video" && str(b.v.u).trim());
  if (vid) graph.push({ "@type": "VideoObject", name: headline, contentUrl: str(vid.v.u).trim(), uploadDate: published });
  return { "@context": "https://schema.org", "@graph": graph };
}

/** JSON for a <script> tag: nothing in a post can close the tag early. */
export const scriptJson = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");

/* ── Robots and sitemap ──────────────────────────────────────────────── */

/** The crawlers HQ lets the Owner switch on and off (Blog › Site). */
export const BOTS = ["Googlebot", "Bingbot", "OAI-SearchBot", "PerplexityBot", "Claude-SearchBot", "GPTBot", "Google-Extended", "ClaudeBot"] as const;

export type RobotsRule = { userAgent: string; allow?: string; disallow: string | string[] };

/** Everyone may read the site except the desk; a bot HQ switched off may read nothing. */
export function robotsRules(s: BlogSettings): RobotsRule[] {
  const off = Object.entries(s.bots ?? {})
    .filter(([name, on]) => on === false && /^[\w.-]+$/.test(name))
    .map(([name]) => name);
  return [{ userAgent: "*", allow: "/", disallow: ["/admin"] }, ...off.map((userAgent) => ({ userAgent, disallow: "/" }))];
}

export type SitemapEntry = { url: string; lastModified?: string };

/** The homepage, the blog, every live post, the hubs ready for search and the authors' pages. */
export function sitemapEntries(live: readonly Post[], s: BlogSettings, base = siteUrl()): SitemapEntry[] {
  const newest = (ps: readonly Post[]) => ps.map((p) => p.updatedAt || liveDate(p)).sort().at(-1);
  const out: SitemapEntry[] = [{ url: `${base}/` }, { url: base + BLOG_PATH, lastModified: newest(live) }];
  for (const p of live) out.push({ url: base + postUrl(p.slug), lastModified: p.updatedAt || liveDate(p) });
  for (const c of liveCategories(live)) {
    const inCat = live.filter((p) => p.category === c);
    if (hubReady(inCat.length, hubIntro(s, c))) out.push({ url: base + hubUrl(c), lastModified: newest(inCat) });
  }
  const authors = new Map<string, Post[]>();
  for (const p of live) authors.set(authorSlug(p.author.name), [...(authors.get(authorSlug(p.author.name)) ?? []), p]);
  for (const [slug, ps] of authors) if (slug) out.push({ url: `${base}${BLOG_PATH}/authors/${slug}`, lastModified: newest(ps) });
  return out;
}

/* ── Addresses ───────────────────────────────────────────────────────── */

export type Resolved = { kind: "hub"; category: string; posts: Post[] } | { kind: "post"; post: Post };

/**
 * What /the-visibility-brief/<slug> shows: a category's hub, when the category has live posts,
 * or the live post with that address. Hubs come first, so a post can't hide the hub its
 * breadcrumb points to.
 */
export function resolveSlug(live: readonly Post[], slug: string): Resolved | null {
  const category = categoryOfHub(slug, live);
  if (category) {
    const posts = live.filter((p) => p.category === category);
    if (posts.length) return { kind: "hub", category, posts };
  }
  const post = live.find((p) => p.slug === slug);
  return post ? { kind: "post", post } : null;
}

/** The author behind /the-visibility-brief/authors/<slug> and their live posts, newest first. */
export function resolveAuthor(live: readonly Post[], slug: string): { author: Author; posts: Post[] } | null {
  const posts = live.filter((p) => authorSlug(p.author.name) === slug);
  return slug && posts.length ? { author: posts[0].author, posts } : null;
}
