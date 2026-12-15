import { describe, expect, it } from "vitest";
import { post, row } from "./fixtures";
import {
  ctaOf,
  formatDate,
  headingIds,
  isLive,
  jsonLd,
  linkedPosts,
  livePosts,
  neighbours,
  readMins,
  resolveAuthor,
  resolveSlug,
  robotsRules,
  scriptJson,
  sitemapEntries,
  suggestedReads,
  toPost,
  videoEmbed,
  chartValues,
} from "./model";

const NOW = new Date("2026-12-15T12:00:00Z");
const BASE = "https://www.example.test";

describe("toPost", () => {
  it("keeps known blocks and drops anything odd", () => {
    const p = toPost(
      row({
        blocks: [
          { type: "p", v: { t: "Kept", drop: 1, junk: { a: 1 } } },
          { type: "script", v: { t: "<b>no</b>" } },
          "not a block",
          { type: "img", v: { imgs: ["https://utfs.io/f/a.webp", "javascript:alert(1)", 5], alt: "A shop front" } },
        ],
        cover: { url: "http://insecure.test/c.jpg", alt: "x" },
        picks: ["a", 3, "b"],
      }),
    );
    expect(p.blocks).toEqual([
      { type: "p", v: { t: "Kept", drop: 1 } },
      { type: "img", v: { imgs: ["https://utfs.io/f/a.webp"], alt: "A shop front" } },
    ]);
    expect(p.cover.url).toBeUndefined();
    expect(p.picks).toEqual(["a", "b"]);
  });

  it("names the studio when a post has no author", () => {
    expect(toPost(row({ authorId: null, authorName: null, authorTitle: null })).author).toEqual({ id: null, name: "Digital Savvy Studios", title: "" });
  });
});

describe("which posts are live", () => {
  it("shows published posts and scheduled posts whose time has come", () => {
    expect(isLive(post({ status: "published" }), NOW)).toBe(true);
    expect(isLive(post({ status: "scheduled", publishAt: "2026-12-15T11:59:00Z" }), NOW)).toBe(true);
    expect(isLive(post({ status: "scheduled", publishAt: "2026-12-15T12:01:00Z" }), NOW)).toBe(false);
    expect(isLive(post({ status: "scheduled", publishAt: "" }), NOW)).toBe(false);
    expect(isLive(post({ status: "draft" }), NOW)).toBe(false);
    expect(isLive(post({ status: "review" }), NOW)).toBe(false);
  });

  it("never shows a sample, or a post without an address", () => {
    expect(isLive(post({ sample: true }), NOW)).toBe(false);
    expect(isLive(post({ slug: "" }), NOW)).toBe(false);
  });

  it("lists them newest first", () => {
    const a = post({ publishedAt: "2026-10-01T09:00:00Z" });
    const b = post({ publishedAt: "2026-12-01T09:00:00Z" });
    const c = post({ status: "scheduled", publishedAt: "", publishAt: "2026-12-14T09:00:00Z" });
    const d = post({ status: "draft", publishedAt: "2026-12-10T09:00:00Z" });
    expect(livePosts([a, b, c, d], NOW).map((p) => p.id)).toEqual([c.id, b.id, a.id]);
  });
});

describe("reading around a post", () => {
  const self = post({ category: "Pricing" });
  const picked = post({ category: "Growth" });
  const sameCat1 = post({ category: "Pricing", publishedAt: "2026-12-02T09:00:00Z" });
  const sameCat2 = post({ category: "Pricing", publishedAt: "2026-12-01T09:00:00Z" });
  const sameCat3 = post({ category: "Pricing", publishedAt: "2026-11-01T09:00:00Z" });
  const other = post({ category: "Launches" });

  it("takes the picks first, then the newest in the same category, up to three", () => {
    const me = { ...self, picks: [picked.id, "not-live", self.id] };
    const live = livePosts([me, picked, sameCat1, sameCat2, sameCat3, other], NOW);
    expect(suggestedReads(me, live).map((p) => p.id)).toEqual([picked.id, sameCat1.id, sameCat2.id]);
  });

  it("never fills from another category", () => {
    expect(suggestedReads(self, [self, other])).toEqual([]);
  });

  it("links only to live posts, once each", () => {
    const me = { ...self, links: ["/the-visibility-brief/" + other.slug, "/services/branding", "/the-visibility-brief/" + other.slug, "/the-visibility-brief/" + self.slug] };
    expect(linkedPosts(me, [me, other]).map((p) => p.id)).toEqual([other.id]);
  });

  it("finds the posts either side", () => {
    const live = [sameCat1, sameCat2, sameCat3];
    expect(neighbours(sameCat2, live)).toEqual({ newer: sameCat1, older: sameCat3 });
    expect(neighbours(sameCat1, live)).toEqual({ newer: undefined, older: sameCat2 });
  });

  it("gives headings unique ids for the contents list", () => {
    const ids = headingIds([
      { type: "h2", v: { t: "Why it’s hard" } },
      { type: "p", v: { t: "x" } },
      { type: "h2", v: { t: "Why its hard" } },
      { type: "h2", v: { t: "" } },
    ]);
    expect([...ids]).toEqual([
      [0, "why-its-hard"],
      [2, "why-its-hard-2"],
    ]);
  });

  it("counts reading time from every word", () => {
    expect(readMins(post({ blocks: [{ type: "p", v: { t: "word ".repeat(660) } }] }))).toBe(3);
  });
});

describe("addresses", () => {
  const growth = post({ category: "Growth", slug: "why-referrals-stop" });
  const breakdown = post({ category: "Brand breakdowns", slug: "bakery-sold-out" });
  const sneaky = post({ category: "Founders", slug: "growth" });

  it("serves a category's hub before a post with the same address", () => {
    const r = resolveSlug([growth, breakdown, sneaky], "growth");
    expect(r).toEqual({ kind: "hub", category: "Growth", posts: [growth] });
    expect(resolveSlug([breakdown], "brand-breakdowns")).toMatchObject({ kind: "hub", category: "Brand breakdowns" });
  });

  it("serves the post when its category has no posts to fill a hub", () => {
    expect(resolveSlug([sneaky], "growth")).toEqual({ kind: "post", post: sneaky });
    expect(resolveSlug([growth], "why-referrals-stop")).toEqual({ kind: "post", post: growth });
  });

  it("finds nothing for an empty hub or an unknown address", () => {
    expect(resolveSlug([growth], "pricing")).toBeNull();
    expect(resolveSlug([growth], "nope")).toBeNull();
  });

  it("finds an author by their name's address", () => {
    expect(resolveAuthor([growth, breakdown], "ada-example")?.posts).toEqual([growth, breakdown]);
    expect(resolveAuthor([growth], "someone-else")).toBeNull();
  });
});

describe("search code", () => {
  const p = post({
    slug: "cost-of-social-media",
    title: "What social media management costs",
    dek: "Prices, and what you get.",
    category: "Pricing",
    tags: "pricing, lagos",
    publishedAt: "2026-12-01T09:00:00Z",
    updatedAt: "2026-12-10T15:00:00Z",
    seo: { title: "Social media management cost", desc: "What it costs and why." },
    cover: { url: "https://utfs.io/f/cover.webp", alt: "A price list" },
    blocks: [
      { type: "qa", v: { q: "What's included?", a: "Posting, content and reporting." } },
      { type: "qa", v: { q: "Unanswered?", a: "" } },
      { type: "video", v: { u: "https://youtu.be/abcdefghijk" } },
    ],
  });
  const ld = jsonLd(p, { links: "linkedin.com/in/ada-example, https://instagram.com/ada.example" }, BASE);
  const graph = ld["@graph"] as Record<string, unknown>[];
  const of = (t: string) => graph.find((g) => g["@type"] === t) as Record<string, unknown>;

  it("describes the post, its place on the site and the studio", () => {
    expect(ld["@context"]).toBe("https://schema.org");
    expect(of("BlogPosting")).toMatchObject({
      headline: "Social media management cost",
      description: "What it costs and why.",
      url: `${BASE}/the-visibility-brief/cost-of-social-media`,
      datePublished: "2026-12-01",
      dateModified: "2026-12-10",
      articleSection: "Pricing",
      keywords: "pricing, lagos",
      image: "https://utfs.io/f/cover.webp",
      author: {
        "@type": "Person",
        name: "Ada Example",
        jobTitle: "Brand strategist",
        url: `${BASE}/the-visibility-brief/authors/ada-example`,
        sameAs: ["https://linkedin.com/in/ada-example", "https://instagram.com/ada.example"],
      },
      publisher: { "@id": `${BASE}/#org` },
    });
    expect(of("BreadcrumbList").itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "The Visibility Brief", item: `${BASE}/the-visibility-brief` },
      { "@type": "ListItem", position: 2, name: "Pricing", item: `${BASE}/the-visibility-brief/pricing` },
      { "@type": "ListItem", position: 3, name: "Social media management cost" },
    ]);
    expect(of("Organization")).toEqual({ "@type": "Organization", "@id": `${BASE}/#org`, name: "Digital Savvy Studios", url: BASE });
  });

  it("adds a FAQ for answered questions only", () => {
    expect(of("FAQPage").mainEntity).toEqual([{ "@type": "Question", name: "What's included?", acceptedAnswer: { "@type": "Answer", text: "Posting, content and reporting." } }]);
    const none = jsonLd(post({ blocks: [{ type: "qa", v: { q: "Only a question", a: " " } }] }), undefined, BASE)["@graph"] as Record<string, unknown>[];
    expect(none.some((g) => g["@type"] === "FAQPage")).toBe(false);
  });

  it("falls back to the headline and standfirst, and leaves out a missing cover", () => {
    const plain = (jsonLd(post({ title: "Plain post", dek: "Plain dek" }), undefined, BASE)["@graph"] as Record<string, unknown>[])[0];
    expect(plain).toMatchObject({ headline: "Plain post", description: "Plain dek" });
    expect(plain).not.toHaveProperty("image");
  });

  it("describes a linked video", () => {
    expect(of("VideoObject")).toEqual({ "@type": "VideoObject", name: "Social media management cost", contentUrl: "https://youtu.be/abcdefghijk", uploadDate: "2026-12-01" });
  });

  it("can't close its script tag early", () => {
    expect(scriptJson({ t: "</script><script>alert(1)</script>" })).not.toContain("</script>");
  });
});

describe("robots", () => {
  it("lets everyone in except the desk when no bot is switched off", () => {
    expect(robotsRules({})).toEqual([{ userAgent: "*", allow: "/", disallow: ["/admin"] }]);
  });

  it("closes the site to each bot switched off in HQ", () => {
    expect(robotsRules({ bots: { GPTBot: false, Googlebot: true, ClaudeBot: false, "Bad\nAgent": false } })).toEqual([
      { userAgent: "*", allow: "/", disallow: ["/admin"] },
      { userAgent: "GPTBot", disallow: "/" },
      { userAgent: "ClaudeBot", disallow: "/" },
    ]);
  });
});

describe("sitemap", () => {
  it("lists the blog, every live post, ready hubs and authors", () => {
    const g = [1, 2, 3].map((i) => post({ category: "Growth", slug: `g-${i}`, updatedAt: `2026-12-0${i}T09:00:00Z` }));
    const pricing = post({ category: "Pricing", slug: "p-1", updatedAt: "2026-12-05T09:00:00Z", authorName: "Bo Sample" });
    const urls = sitemapEntries([...g, pricing], { hubs: { Growth: { intro: "How brands grow." }, Pricing: { intro: "Prices." } } }, BASE);
    expect(urls).toEqual([
      { url: `${BASE}/` },
      { url: `${BASE}/the-visibility-brief`, lastModified: "2026-12-05T09:00:00Z" },
      { url: `${BASE}/the-visibility-brief/g-1`, lastModified: "2026-12-01T09:00:00Z" },
      { url: `${BASE}/the-visibility-brief/g-2`, lastModified: "2026-12-02T09:00:00Z" },
      { url: `${BASE}/the-visibility-brief/g-3`, lastModified: "2026-12-03T09:00:00Z" },
      { url: `${BASE}/the-visibility-brief/p-1`, lastModified: "2026-12-05T09:00:00Z" },
      // Growth has an intro and three posts; Pricing has only one post
      { url: `${BASE}/the-visibility-brief/growth`, lastModified: "2026-12-03T09:00:00Z" },
      { url: `${BASE}/the-visibility-brief/authors/ada-example`, lastModified: "2026-12-03T09:00:00Z" },
      { url: `${BASE}/the-visibility-brief/authors/bo-sample`, lastModified: "2026-12-05T09:00:00Z" },
    ]);
  });

  it("leaves out a hub without an intro", () => {
    const g = [1, 2, 3].map(() => post({ category: "Growth" }));
    expect(sitemapEntries(g, {}, BASE).some((e) => e.url.endsWith("/growth"))).toBe(false);
  });
});

describe("small helpers", () => {
  it("embeds YouTube and Instagram links only", () => {
    expect(videoEmbed("https://www.youtube.com/watch?v=abcdefghijk")).toBe("https://www.youtube-nocookie.com/embed/abcdefghijk");
    expect(videoEmbed("https://youtu.be/abcdefghijk?t=3")).toBe("https://www.youtube-nocookie.com/embed/abcdefghijk");
    expect(videoEmbed("https://youtube.com/shorts/abcdefghijk")).toBe("https://www.youtube-nocookie.com/embed/abcdefghijk");
    expect(videoEmbed("https://www.instagram.com/reel/Cabc123xyz/")).toBe("https://www.instagram.com/reel/Cabc123xyz/embed");
    expect(videoEmbed("https://vimeo.com/123456")).toBeNull();
    expect(videoEmbed("javascript:alert(1)")).toBeNull();
    expect(videoEmbed("http://youtu.be/abcdefghijk")).toBeNull();
  });

  it("reads chart numbers", () => {
    expect(chartValues("12, 20, x, 28.5, -3")).toEqual([12, 20, 28.5]);
  });

  it("falls back to the Visibility Session for calls to action without a page yet", () => {
    expect(ctaOf("Free Visibility Session").href).toBe("/#apply");
    expect(ctaOf("Visibility Sprint")).toEqual(ctaOf("Free Visibility Session"));
    expect(ctaOf("")).toEqual(ctaOf("Free Visibility Session"));
  });

  it("shows dates in Lagos time", () => {
    expect(formatDate("2026-12-31T23:30:00Z")).toBe("1 January 2027");
    expect(formatDate("2026-12-03")).toBe("3 December 2026");
    expect(formatDate("")).toBe("");
  });
});
