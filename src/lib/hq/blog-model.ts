// The Blog's rules, shared by the server and the editor: the post templates and their blocks, the
// search and AI-answer checks, the structured data a post carries, and the refresh and orphan
// flags on the Posts list. Taken from the HQ blog editor prototype. No database or React here.

export const BLOG_BASE = "https://www.digitalsavvystudios.com";
export const BLOG_PATH = "/the-visibility-brief";

export const CATEGORIES = ["Growth", "Launches", "Pricing", "Brand breakdowns", "Founders", "Content"] as const;

export const BLOG_ROLES = ["Owner", "Editor", "Writer"] as const;
export type BlogRole = (typeof BLOG_ROLES)[number];

export const BLOG_ROLE_NOTES: Record<BlogRole, string> = {
  Owner: "sees everything, publishes, and changes who can do what.",
  Editor: "writes, edits anyone's post and publishes.",
  Writer: "writes and submits for review. An Owner or Editor publishes it.",
};

/**
 * Someone's Blog role: what the Blog's Owner set, or a default from their HQ roles. HQ Owners are
 * always Blog Owners; Admin and Marketing start as Editors; everyone else writes.
 */
export function blogRoleOf(hqRoles: readonly string[], set: string | undefined): BlogRole {
  if (hqRoles.includes("Owner")) return "Owner";
  if (set === "Owner" || set === "Editor" || set === "Writer") return set;
  return hqRoles.includes("Admin") || hqRoles.includes("Marketing") ? "Editor" : "Writer";
}

export const canPublish = (r: BlogRole) => r === "Owner" || r === "Editor";

/** Writers change only posts they wrote. Owners and Editors change any post. */
export const canEditPost = (r: BlogRole, me: number, authorId: number | null, createdBy: number | null) =>
  canPublish(r) || authorId === me || (authorId === null && createdBy === me);

/* ── Blocks ──────────────────────────────────────────────────────────── */

export type BlockType =
  | "p" | "h2" | "take" | "img" | "pair" | "quote" | "cta" | "short" | "qa" | "glance" | "gallery" | "ba" | "chart" | "video"
  | "steal" | "sources" | "step" | "memo" | "audio" | "margin" | "qcard" | "week" | "fact";

/** A block's fields. Images keep their links in `imgs`, one per picture the block shows. */
export type BlockValue = Record<string, string | number | string[] | undefined> & { imgs?: string[] };
export type Block = { type: BlockType; v: BlockValue };

export const LIB: Record<BlockType, { n: string; k: string; d: string; v: BlockValue; pics?: number }> = {
  p: { n: "Paragraph", k: "¶", d: "Plain text", v: { t: "" } },
  h2: { n: "Section heading", k: "H2", d: "Shows in the contents list", v: { t: "" } },
  take: { n: "Key takeaways", k: "✦", d: "Three points for skimmers", v: { t: "First takeaway\nSecond takeaway\nThird takeaway" } },
  img: { n: "Wide image", k: "▣", d: "With caption and alt text", v: { cap: "", alt: "" }, pics: 1 },
  pair: { n: "Image pair", k: "▥", d: "Two images side by side", v: { cap: "", alt: "" }, pics: 2 },
  quote: { n: "Pull quote", k: "❝", d: "One line worth repeating", v: { t: "" } },
  cta: { n: "Call to action", k: "→", d: "The Visibility Session card", v: { h: "Is your brand losing customers?", s: "Get a free Visibility Session.", b: "Apply now" } },
  short: { n: "The short answer", k: "!", d: "Under 50 words, right under the title", v: { t: "" } },
  qa: { n: "Question and answer", k: "?", d: "A question heading and its answer", v: { q: "", a: "" } },
  glance: { n: "At a glance", k: "▤", d: "Four quick facts", v: { a: "Food", b: "6 weeks", c: "3", d: "Sold out" } },
  gallery: { n: "Gallery", k: "▦", d: "Three images and a credit line", v: { cap: "Images: Brand name, used with permission", alt: "" }, pics: 3 },
  ba: { n: "Before and after", k: "⇆", d: "Two labelled images", v: { cap: "", alt: "" }, pics: 2 },
  chart: { n: "Chart", k: "▮", d: "Simple bars from numbers you type", v: { h: "Waitlist sign-ups by week", vals: "12, 20, 28, 40, 51, 67" } },
  video: { n: "Video", k: "▶", d: "YouTube or Instagram link", v: { u: "" } },
  steal: { n: "What you can steal", k: "✓", d: "Lessons readers can use", v: { t: "Name the moment before you show the product.\nGive the waitlist one promise, not five.\nTell the same story everywhere." } },
  sources: { n: "Sources", k: "§", d: "Publication, date, with links", v: { t: "Publication, date" } },
  step: { n: "Playbook step", k: "#", d: "Title, why, checklist and tool", v: { h: "", w: "", ck: "First thing to tick\nSecond thing to tick", tool: "" } },
  memo: { n: "Memo header", k: "№", d: "Note number and date", v: { n: "035" } },
  audio: { n: "Voice recording", k: "♪", d: "You reading the note", v: {} },
  margin: { n: "Margin note", k: "↳", d: "A pink aside", v: { t: "" } },
  qcard: { n: "Quote card", k: "❞", d: "Made to screenshot and share", v: { t: "" } },
  week: { n: "One thing this week", k: "★", d: "A single action", v: { t: "" } },
  fact: { n: "Fact with source", k: "%", d: "A number, its source and date checked", v: { fig: "", claim: "", src: "", date: "" } },
};

export const isBlockType = (t: unknown): t is BlockType => typeof t === "string" && Object.hasOwn(LIB, t);

export const newBlock = (type: BlockType): Block => ({ type, v: structuredClone(LIB[type].v) });

/* ── Templates ───────────────────────────────────────────────────────── */

export type TemplateId = "brief" | "showcase" | "answer" | "playbook" | "note";

export type Template = {
  id: TemplateId;
  n: string;
  d: string;
  c: string;
  k: string;
  lib: BlockType[];
  sample: { cat: string; title: string; dek: string; blocks: [BlockType, BlockValue][] };
};

export const TEMPLATES: Template[] = [
  {
    id: "brief", n: "The Brief", d: "Everyday article", c: "#CEEAEE", k: "B",
    lib: ["p", "h2", "take", "img", "pair", "quote", "fact", "cta", "qa", "video"],
    sample: {
      cat: "Growth", title: "Why referrals stop filling the calendar, and what to build next", dek: "Word of mouth gets people to look you up. Here's where the leads go missing.",
      blocks: [
        ["take", { t: "Referrals get people to look you up. Your brand decides if they reach out.\nMost leads are lost between hearing your name and searching it.\nFix the look-up first, then scale the reach." }],
        ["p", { t: "Word of mouth built most of the best businesses in Lagos. But there's a moment between a friend saying \"talk to them\" and the first message, and that's where you're losing people." }],
        ["img", { cap: "What a buyer sees when they search your name.", alt: "" }],
        ["fact", { fig: "7 in 10", claim: "founders we asked said most new clients searched their name before getting in touch. (Sample figure.)", src: "Digital Savvy Studios client survey, 2026", date: "2026-12-01" }],
        ["h2", { t: "Where leads go missing" }],
        ["p", { t: "Most referrals don't call first. They search. If what they find is an old feed and a website that says nothing, they move on quietly." }],
        ["quote", { t: "A referral opens the door. Your brand decides whether they walk through it." }],
        ["pair", { cap: "Before and after: one clear story.", alt: "" }],
        ["h2", { t: "Fix the look-up" }],
        ["p", { t: "" }],
      ],
    },
  },
  {
    id: "showcase", n: "The Showcase", d: "Visual case study", c: "#CDD629", k: "S",
    lib: ["p", "h2", "glance", "gallery", "ba", "chart", "fact", "quote", "video", "steal", "sources", "img"],
    sample: {
      cat: "Brand breakdowns", title: "The bakery that sold out its launch in four hours", dek: "No billboard, no celebrity. Just one story, told the same way everywhere.",
      blocks: [
        ["glance", LIB.glance.v],
        ["p", { t: "No billboard, no celebrity. Just one story, told the same way on every channel for six weeks. Here's exactly how it worked." }],
        ["h2", { t: "What they did" }],
        ["gallery", LIB.gallery.v],
        ["ba", { cap: "The feed before and after the launch.", alt: "" }],
        ["chart", LIB.chart.v],
        ["quote", { t: "They didn't sell a cake. They sold the countdown." }],
        ["steal", LIB.steal.v],
        ["sources", LIB.sources.v],
      ],
    },
  },
  {
    id: "answer", n: "The Answer", d: "Question-led, for search", c: "#FBD2BB", k: "A",
    lib: ["short", "qa", "fact", "p", "img", "h2"],
    sample: {
      cat: "Pricing", title: "How much does social media management cost in Lagos?", dek: "What you get at each price, and how to tell a good quote from a cheap one.",
      blocks: [
        ["short", { t: "Most professional social media management in Lagos costs from ₦500,000 to ₦1,000,000 a month, depending on channels, content and strategy." }],
        ["qa", { q: "What's included at each price level?", a: "At the lower end you're paying for posting. In the middle, you get content made for you and your comments answered. At the top, a senior strategist plans what you post and why, and reports on results every month." }],
        ["qa", { q: "Why do some quotes look so cheap?", a: "Because they leave out the thinking. A cheap quote usually covers posting from a template, with no strategy, no reporting and nobody accountable for results." }],
        ["qa", { q: "Should I hire in-house or outsource?", a: "" }],
      ],
    },
  },
  {
    id: "playbook", n: "The Playbook", d: "Steps, email and PDF", c: "#F9C5D8", k: "P",
    lib: ["step", "p", "h2", "fact", "img", "video"],
    sample: {
      cat: "Launches", title: "Seven things to fix before your product launch", dek: "Work through it in about 20 minutes. Your progress saves as you go.",
      blocks: [
        ["p", { t: "A launch only gets one first impression. Fix these seven things, in this order, before you spend a naira on attention." }],
        ["step", { h: "Write your one-line promise", w: "Everything else depends on it.", ck: "Says who you help\nSays what changes for them", tool: "Template: one-line promise formula" }],
        ["step", { h: "Search your name and fix page one", w: "Buyers search before they message.", ck: "Google Business Profile updated\nOld pages removed or fixed", tool: "" }],
        ["step", { h: "Update your founder's LinkedIn", w: "Buyers check the person before the product.", ck: "Headline says who you help\nBanner matches the brand\nThree recent posts about the launch", tool: "Template: founder headline formula" }],
      ],
    },
  },
  {
    id: "note", n: "The Founder's Note", d: "Your voice, one idea", c: "#DCE1F3", k: "N",
    lib: ["p", "margin", "qcard", "week", "fact", "img", "audio"],
    sample: {
      cat: "Founders", title: "Posting every day isn't a strategy. It's a habit.", dek: "",
      blocks: [
        ["memo", { n: "035" }],
        ["audio", {}],
        ["p", { t: "Every week a founder tells me they post daily and nothing changes. I believe them. Consistency matters, but only when it's pointed at something. A feed with no promise behind it is just noise with good lighting.", drop: 1 }],
        ["margin", { t: "This is the part most people skip." }],
        ["qcard", { t: "A feed with no promise behind it is just noise with good lighting." }],
        ["week", { t: "Write your brand's promise in one sentence. Then delete any post in your drafts that doesn't keep it." }],
      ],
    },
  },
];

export const templateOf = (id: string) => TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0];
export const isTemplate = (id: unknown): id is TemplateId => TEMPLATES.some((t) => t.id === id);

/** The blocks a template starts with, as fresh copies. */
export const sampleBlocks = (t: Template): Block[] => t.sample.blocks.map(([type, v]) => ({ type, v: structuredClone(v) }));

/* ── Calls to action ─────────────────────────────────────────────────── */

export const CTAS: Record<string, [heading: string, line: string, button: string]> = {
  "Free Visibility Session": ["Is your brand losing customers?", "Get a free Visibility Session.", "Apply now"],
  "Get The Visibility Brief by email": ["Enjoying this?", "Get new posts in your inbox.", "Subscribe"],
  "Visibility Sprint": ["Ready to be seen in 90 days?", "See how the Visibility Sprint works.", "See the Sprint"],
};

/* ── Posts ───────────────────────────────────────────────────────────── */

export type PostStatus = "draft" | "review" | "scheduled" | "published";

export type PostStats = { clicks?: number; change?: number; seen?: number; position?: number; queries?: [string, number][] };

export type BlogPost = {
  id: string;
  slug: string;
  template: TemplateId;
  category: string;
  title: string;
  dek: string;
  tags: string;
  authorId: number | null;
  status: PostStatus;
  publishAt: string; // ISO, for scheduled posts
  publishedAt: string; // ISO
  blocks: Block[];
  cover: { url?: string; alt?: string };
  seo: { kw?: string; title?: string; desc?: string };
  cta: string;
  picks: string[];
  links: string[];
  stats: PostStats;
  sample: boolean;
  createdAt: string;
  createdBy: number | null;
  updatedAt: string;
  updatedBy: number | null;
};

/** What a post's status is right now: a scheduled post whose time has come is live. */
export function liveStatus(p: Pick<BlogPost, "status" | "publishAt">, now: Date): PostStatus {
  if (p.status === "scheduled" && p.publishAt && new Date(p.publishAt) <= now) return "published";
  return p.status;
}

export const STATUS_LABEL: Record<PostStatus, string> = { draft: "Draft", review: "In review", scheduled: "Scheduled", published: "Published" };

export const postUrl = (slug: string) => `${BLOG_PATH}/${slug || "post"}`;

const STOP = ["a", "an", "the", "and", "to", "of", "in", "for", "your", "what", "how", "is", "it", "its"];

/** A short web address from a headline: up to seven words, small words left out. */
export function slugify(s: string) {
  return s
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((w) => w && !STOP.includes(w))
    .slice(0, 7)
    .join("-");
}

/** The title Google shows: the headline, cut at a word before 60 characters. */
export function googleTitle(t: string) {
  const s = t.trim();
  if (s.length <= 60) return s;
  const cut = s.lastIndexOf(" ", 57);
  return s.slice(0, cut > 0 ? cut : 57);
}

export const countWords = (s: unknown) => String(s ?? "").trim().split(/\s+/).filter(Boolean).length;
export const readMins = (words: number) => Math.max(1, Math.round(words / 220));

const strings = (v: BlockValue) => Object.values(v).filter((x): x is string => typeof x === "string");

/** Every word a reader sees: headline, standfirst and every block. */
export const allText = (p: Pick<BlogPost, "title" | "dek" | "blocks">) => [p.title, p.dek, ...p.blocks.map((b) => strings(b.v).join(" "))].join(" ");

/** The prose: what clarity is judged on. */
export const bodyText = (blocks: readonly Block[]) =>
  blocks.map((b) => ["t", "a", "s", "w", "claim", "h"].map((k) => (typeof b.v[k] === "string" ? b.v[k] : "")).join(" ")).join(" ");

const IMAGE_BLOCKS: BlockType[] = ["img", "pair", "gallery", "ba"];

/* ── Search checks ───────────────────────────────────────────────────── */

export type Check = { ok: boolean; label: string; note: string };

export function seoChecks(p: Pick<BlogPost, "title" | "dek" | "blocks" | "seo" | "cover" | "template" | "picks">): Check[] {
  const kw = (p.seo.kw ?? "").trim().toLowerCase();
  const tt = p.seo.title ?? "";
  const md = p.seo.desc ?? "";
  const txt = allText(p);
  const body = p.blocks.map((b) => strings(b.v).join(" ")).join(" ");
  const first = body.split(/\s+/).slice(0, 100).join(" ").toLowerCase();
  const heads = p.blocks.filter((b) => ["h2", "qa", "step"].includes(b.type)).length;
  const imgs = p.blocks.filter((b) => IMAGE_BLOCKS.includes(b.type));
  const altOk = imgs.every((b) => String(b.v.alt ?? "").trim()) && (p.template === "note" || !!(p.cover.alt ?? "").trim());
  const words = countWords(txt);
  return [
    { ok: tt.length > 0 && tt.length <= 60, label: "Title on Google is under 60 characters", note: `${tt.length} characters` },
    { ok: !!kw && tt.toLowerCase().includes(kw), label: "Search phrase is in the title on Google", note: "" },
    { ok: !!kw && first.includes(kw), label: "Search phrase appears in the first 100 words", note: "Answer-first openings get quoted by Google and AI assistants" },
    { ok: md.length >= 120 && md.length <= 160, label: "Description is 120 to 160 characters", note: `${md.length} characters` },
    { ok: heads >= 2, label: "At least two section headings", note: `${heads} so far` },
    { ok: altOk, label: "Every image has alt text", note: imgs.length ? "" : "Add the cover's alt text" },
    { ok: !/[–—]/.test(txt), label: "No long dashes", note: "House rule" },
    { ok: !/\bDSS\b/.test(txt), label: "Digital Savvy Studios is written in full", note: "House rule" },
    { ok: p.picks.length === 3, label: "Three suggested reads chosen", note: `${p.picks.length} of 3` },
    { ok: words >= 300, label: "Long enough to rank", note: `${words} words so far · ${readMins(words)} min read` },
  ];
}

export const scoreOf = (checks: readonly Check[]) => (checks.length ? Math.round((checks.filter((c) => c.ok).length / checks.length) * 100) : 0);

/* ── AI-answer checks ────────────────────────────────────────────────── */

export const JARGON = ["leverage", "synergy", "utilize", "utilise", "holistic", "robust", "seamless", "cutting-edge", "game-changer", "game changer", "innovative", "solutions", "best-in-class", "world-class", "paradigm", "streamline"];

export const firstSentence = (s: unknown) => (String(s ?? "").trim().match(/^[^.!?]*[.!?]?/) ?? [""])[0];

/** True when a question block is answered, and answered in its first sentence. */
export const answeredUpFront = (a: unknown) => !!String(a ?? "").trim() && countWords(firstSentence(a)) <= 50;

export type Clarity = { score: number; long: string[]; jargon: string[]; avg: number; sentences: number };

export function clarity(blocks: readonly Block[]): Clarity {
  const txt = bodyText(blocks).replace(/\s+/g, " ").trim();
  const sents = txt.split(/(?<=[.!?])\s+/).filter((s) => countWords(s) > 2);
  const long = sents.filter((s) => countWords(s) > 25);
  const low = txt.toLowerCase();
  const jargon = JARGON.filter((j) => low.includes(j));
  const avg = sents.length ? Math.round(countWords(txt) / sents.length) : 0;
  const score = Math.max(0, Math.min(100, 100 - long.length * 8 - jargon.length * 10 - Math.max(0, avg - 18) * 3));
  return { score, long, jargon, avg, sentences: sents.length };
}

export type AuthorProfile = { bio?: string; cred?: string; links?: string };

export const profileDone = (a: AuthorProfile | undefined) => [a?.bio, a?.cred, a?.links].filter((x) => String(x ?? "").trim()).length;

export function aeoChecks(p: Pick<BlogPost, "blocks" | "template" | "links">, author: { name: string; profile?: AuthorProfile }): Check[] {
  const qas = p.blocks.filter((b) => b.type === "qa");
  const qaOk = qas.filter((b) => answeredUpFront(b.v.a)).length;
  const short = p.blocks.find((b) => b.type === "short");
  const facts = p.blocks.filter((b) => b.type === "fact");
  const factOk = facts.every((b) => String(b.v.src ?? "").trim() && b.v.date);
  const qCount = qas.length + p.blocks.filter((b) => b.type === "h2" && /\?\s*$/.test(String(b.v.t ?? ""))).length;
  const cl = clarity(p.blocks);
  const pd = profileDone(author.profile);
  const shortWords = short ? countWords(short.v.t) : 0;
  return [
    { ok: qas.length ? qaOk === qas.length : true, label: "Every question is answered in its first sentence", note: qas.length ? `${qaOk} of ${qas.length}` : "No question blocks in this post" },
    { ok: short ? shortWords > 0 && shortWords <= 50 : true, label: "The short answer is under 50 words", note: short ? `${shortWords} words` : "Only for The Answer" },
    { ok: qCount >= 2 || p.template === "note", label: "Covers at least two questions people ask", note: `${qCount} so far · add some from the list below` },
    {
      ok: facts.length > 0 && factOk,
      label: "Specific facts, each with a source and date",
      note: facts.length ? `${facts.length} fact${facts.length > 1 ? "s" : ""}${factOk ? "" : " missing a source or date"}` : "Add a fact block",
    },
    { ok: cl.score >= 70, label: "Clear, plain writing", note: `Clarity ${cl.score} of 100` },
    { ok: pd === 3, label: "Author profile complete", note: `${author.name.split(" ")[0] || "The author"}: ${pd} of 3 filled in` },
    { ok: p.links.length >= 2, label: "Links to at least two of your own pages", note: `${p.links.length} so far · see the Links tab` },
    { ok: true, label: "Shows a last-updated date", note: "Added automatically" },
  ];
}

/** Questions people often ask, per template, to turn into question blocks. */
export const QUESTIONS: Record<TemplateId, string[]> = {
  brief: ["Why do referrals stop working?", "How do I get more referrals for my business?", "What do customers check before contacting a business?", "How do I make my business look credible online?", "Is word of mouth still enough in 2026?"],
  showcase: ["How do you build hype before a product launch?", "How long should a pre-launch campaign run?", "What is a waitlist launch?", "How do small brands sell out a launch?"],
  answer: ["How much does a social media manager cost in Nigeria?", "What should a social media management package include?", "Is it cheaper to hire a social media manager or an agency?", "How do I measure social media results?", "How many posts a week does a business need?"],
  playbook: ["What should I do before launching a product?", "How do I prepare my brand for a launch?", "What goes on a launch checklist?", "How early should you start marketing a launch?"],
  note: ["Is posting every day on Instagram good?", "How often should a business post on social media?", "What is a content strategy?", "Why is my social media not growing?"],
};

/* ── Links ───────────────────────────────────────────────────────────── */

export type LinkTarget = { p: string; t: string; u: string; k: "Service" | "Page" | "Post" };

/** The website's own pages a post can link to. Posts are added from the Blog itself. */
export const SITE_PAGES: LinkTarget[] = [
  { p: "social media", t: "Social Media Management", u: "/services/social-media-management", k: "Service" },
  { p: "content", t: "Social Media and Content Consultancy", u: "/services/social-media-and-content-consultancy", k: "Service" },
  { p: "brand", t: "Brand Strategy Consulting", u: "/services/brand-strategy-consulting", k: "Service" },
  { p: "launch", t: "Go-To-Market Strategy and Execution", u: "/services/go-to-market-strategy", k: "Service" },
  { p: "ads", t: "Meta Ads Management", u: "/services/meta-ads-management", k: "Service" },
  { p: "visibility", t: "The Visibility Session", u: "/visibility-session", k: "Page" },
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Pages worth linking to, from words already in the post. A post never suggests itself. */
export function linkSuggestions(text: string, targets: readonly LinkTarget[], selfUrl: string): LinkTarget[] {
  const low = text.toLowerCase();
  return targets.filter((x) => x.u !== selfUrl && x.p.trim() && new RegExp(`\\b${escapeRe(x.p.toLowerCase().trim())}`).test(low));
}

/** How many other posts link to each post, by post id. */
export function linksIn(posts: readonly Pick<BlogPost, "id" | "slug" | "links">[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of posts) {
    const url = postUrl(p.slug);
    out.set(p.id, posts.filter((o) => o.id !== p.id && o.links.includes(url)).length);
  }
  return out;
}

/** A published post needs a refresh when it's over six months old or its clicks fell by a fifth or more. */
export const refreshDue = (p: { status: PostStatus; updatedAt: string; stats: PostStats }, now: Date) =>
  p.status === "published" && ((now.getTime() - new Date(p.updatedAt).getTime()) / 864e5 > 180 || (p.stats.change ?? 0) <= -20);

/* ── Structured data ─────────────────────────────────────────────────── */

export const authorSlug = (name: string) => name.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-+|-+$/g, "");
export const hubSlug = (cat: string) => cat.toLowerCase().replace(/\s+/g, "-");

/** The search code (schema.org JSON-LD) the website adds to a post's page. */
export function jsonLd(
  p: Pick<BlogPost, "slug" | "seo" | "category" | "tags" | "blocks" | "publishedAt" | "updatedAt">,
  author: { name: string; title: string; profile?: AuthorProfile },
  today: string,
) {
  const url = BLOG_BASE + postUrl(p.slug);
  const org = { "@type": "Organization", "@id": `${BLOG_BASE}/#org`, name: "Digital Savvy Studios", url: BLOG_BASE };
  const published = p.publishedAt ? p.publishedAt.slice(0, 10) : today;
  const modified = p.updatedAt ? p.updatedAt.slice(0, 10) : today;
  const graph: Record<string, unknown>[] = [
    {
      "@type": "BlogPosting",
      headline: p.seo.title ?? "",
      description: p.seo.desc ?? "",
      url,
      datePublished: published,
      dateModified: modified,
      articleSection: p.category,
      keywords: p.tags,
      image: `${url}/cover.webp`,
      author: {
        "@type": "Person",
        name: author.name,
        jobTitle: author.title,
        url: `${BLOG_BASE}${BLOG_PATH}/authors/${authorSlug(author.name)}`,
        sameAs: String(author.profile?.links ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => (/^https?:\/\//.test(s) ? s : `https://${s}`)),
      },
      publisher: org,
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "The Visibility Brief", item: BLOG_BASE + BLOG_PATH },
        { "@type": "ListItem", position: 2, name: p.category, item: `${BLOG_BASE}${BLOG_PATH}/${hubSlug(p.category)}` },
        { "@type": "ListItem", position: 3, name: p.seo.title ?? "" },
      ],
    },
    org,
  ];
  const qas = p.blocks.filter((b) => b.type === "qa" && String(b.v.q ?? "").trim() && String(b.v.a ?? "").trim());
  if (qas.length) graph.push({ "@type": "FAQPage", mainEntity: qas.map((b) => ({ "@type": "Question", name: b.v.q, acceptedAnswer: { "@type": "Answer", text: b.v.a } })) });
  const vid = p.blocks.find((b) => b.type === "video");
  if (vid) graph.push({ "@type": "VideoObject", name: p.seo.title ?? "", contentUrl: String(vid.v.u ?? "") || "(video link)", uploadDate: today });
  return { "@context": "https://schema.org", "@graph": graph };
}

/* ── Insights and site settings ──────────────────────────────────────── */

export const ASSISTANTS = [
  ["chatgpt", "ChatGPT"],
  ["perplexity", "Perplexity"],
  ["google", "Google AI Overviews"],
  ["copilot", "Copilot"],
] as const;
export type Assistant = (typeof ASSISTANTS)[number][0];

/** l: links to the site, m: names it without a link, n: doesn't, w: not checked yet. */
export type Seen = "l" | "m" | "n" | "w";
export const SEEN_LABEL: Record<Seen, string> = { l: "Linked", m: "Mentioned", n: "Not there", w: "Not checked yet" };
export const SEEN_NEXT: Record<Seen, Seen> = { w: "l", l: "m", m: "n", n: "w" };
export const isSeen = (v: unknown): v is Seen => v === "l" || v === "m" || v === "n" || v === "w";

export type AiQuestion = { id: string; question: string; results: Partial<Record<Assistant, Seen>>; checkedAt: string; sample: boolean };

export const BOTS: [name: string, what: string, searchBot: boolean][] = [
  ["Googlebot", "Google Search and AI Overviews", true],
  ["Bingbot", "Bing and Microsoft Copilot", true],
  ["OAI-SearchBot", "ChatGPT search", true],
  ["PerplexityBot", "Perplexity", true],
  ["Claude-SearchBot", "Claude search", true],
  ["GPTBot", "Training only (OpenAI)", false],
  ["Google-Extended", "Training only (Gemini)", false],
  ["ClaudeBot", "Training only (Anthropic)", false],
];

export type BlogSettings = {
  roles?: Record<string, BlogRole>;
  authors?: Record<string, AuthorProfile>;
  gtm?: string;
  gscVerified?: boolean;
  bingVerified?: boolean;
  instantIndexing?: boolean;
  llmsTxt?: boolean;
  bots?: Record<string, boolean>;
  hubs?: Record<string, { intro?: string }>;
  /** Figures typed in or loaded as samples until Search Console and analytics are connected. */
  insights?: { searches?: [q: string, clicks: number, seen: number, position: number][]; aiVisits?: [name: string, visits: number][]; googleClicks?: number; googleChange?: number; sample?: boolean };
};

export const botOn = (s: BlogSettings, name: string) => s.bots?.[name] ?? true;

/** A topic hub's state: live once it has an intro and three posts. */
export function hubStatus(posts: number, intro: string | undefined): { live: boolean; label: string } {
  if (!String(intro ?? "").trim()) return { live: false, label: "Needs an intro" };
  if (posts < 3) return { live: false, label: `Needs ${3 - posts} more post${3 - posts === 1 ? "" : "s"}` };
  return { live: true, label: "Live" };
}

/* ── Sample content from the prototype ───────────────────────────────── */

/** The prototype's post list. Figures are samples, flagged as such wherever they show. */
export const SAMPLE_POSTS: { t: string; slug?: string; tp: TemplateId; st: PostStatus; up: string; c: number | null; ch: number; cat: string; kw: string; links: string[] }[] = [
  { t: "Why referrals stop filling the calendar", tp: "brief", st: "published", up: "2026-11-20", c: 312, ch: 18, cat: "Growth", kw: "referrals", links: ["social-media-management-cost-lagos", "seven-things-fix-before-product-launch"] },
  { t: "How much does social media management cost in Lagos?", slug: "social-media-management-cost-lagos", tp: "answer", st: "published", up: "2026-03-02", c: 540, ch: -31, cat: "Pricing", kw: "cost", links: ["why-referrals-stop-filling-calendar", "seven-things-fix-before-product-launch", "posting-every-day-isnt-strategy"] },
  { t: "Seven things to fix before your product launch", tp: "playbook", st: "published", up: "2026-09-14", c: 205, ch: 9, cat: "Launches", kw: "launch", links: ["why-referrals-stop-filling-calendar", "social-media-management-cost-lagos", "bakery-that-sold-out-launch-four-hours"] },
  { t: "The bakery that sold out its launch in four hours", tp: "showcase", st: "published", up: "2026-05-28", c: 98, ch: -6, cat: "Brand breakdowns", kw: "launch", links: ["social-media-management-cost-lagos", "why-referrals-stop-filling-calendar", "seven-things-fix-before-product-launch"] },
  { t: "Posting every day isn't a strategy", tp: "note", st: "published", up: "2026-10-30", c: 76, ch: 22, cat: "Founders", kw: "promise", links: ["social-media-management-cost-lagos", "seven-things-fix-before-product-launch"] },
  { t: "A content plan your team can run", tp: "playbook", st: "published", up: "2026-04-11", c: 41, ch: -27, cat: "Content", kw: "content plan", links: [] },
  { t: "Stop selling, start explaining", tp: "note", st: "published", up: "2026-08-03", c: 22, ch: -3, cat: "Founders", kw: "explaining", links: [] },
  { t: "What Meta ads really cost in Nigeria", tp: "answer", st: "scheduled", up: "2026-12-18", c: null, ch: 0, cat: "Pricing", kw: "meta ads", links: [] },
  { t: "The clinic patients trust first", tp: "showcase", st: "review", up: "2026-12-12", c: null, ch: 0, cat: "Brand breakdowns", kw: "clinic", links: [] },
];

/** Sample search phrases per template, for a published sample post's "How it's doing". */
export const SAMPLE_QUERIES: Record<TemplateId, string[]> = {
  brief: ["why referrals stop working", "word of mouth marketing lagos", "get more referrals"],
  showcase: ["how to sell out a product launch", "waitlist launch nigeria", "bakery launch marketing"],
  answer: ["social media management cost lagos", "social media manager price nigeria", "smm packages lagos"],
  playbook: ["product launch checklist", "what to do before launching a product", "launch marketing plan"],
  note: ["posting every day on instagram", "content strategy for small business", "why is my instagram not growing"],
};

export const SAMPLE_QUESTIONS: [string, [Seen, Seen, Seen, Seen]][] = [
  ["best brand strategist in Lagos", ["m", "l", "n", "m"]],
  ["social media management cost in Lagos", ["l", "l", "m", "n"]],
  ["who can help me launch a product in Nigeria", ["n", "m", "n", "n"]],
  ["how to get more referrals for a Lagos business", ["n", "l", "n", "n"]],
  ["marketing consultancy for clinics in Nigeria", ["n", "n", "n", "m"]],
  ["Digital Savvy Studios reviews", ["m", "l", "m", "l"]],
];

export const SAMPLE_INSIGHTS: NonNullable<BlogSettings["insights"]> = {
  searches: [
    ["social media management cost lagos", 212, 3904, 4.1],
    ["brand strategist lagos", 96, 2210, 7.8],
    ["why referrals stop working", 61, 880, 5.2],
    ["product launch checklist", 44, 1970, 11.6],
    ["digital savvy studios", 310, 512, 1.0],
  ],
  aiVisits: [["ChatGPT", 49], ["Perplexity", 21], ["Copilot", 9], ["Gemini", 4]],
  googleClicks: 1488,
  googleChange: 12,
  sample: true,
};

export const SAMPLE_HUB_INTROS: Record<string, string> = {
  Growth: "How Lagos businesses turn being known into being chosen.",
  Pricing: "What marketing services cost in Nigeria, and what you get for it.",
  Launches: "Getting a product or brand ready to be seen, before you spend on attention.",
  Founders: "Notes for founders on showing up without burning out.",
};
