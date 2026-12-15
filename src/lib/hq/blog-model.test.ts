import { describe, expect, it } from "vitest";
import {
  type Block,
  CATEGORIES,
  LIB,
  SAMPLE_POSTS,
  TEMPLATES,
  aeoChecks,
  answeredUpFront,
  blogRoleOf,
  canEditPost,
  canPublish,
  clarity,
  googleTitle,
  hubStatus,
  jsonLd,
  linkSuggestions,
  linksIn,
  liveStatus,
  postUrl,
  refreshDue,
  sampleBlocks,
  scoreOf,
  seoChecks,
  slugify,
} from "./blog-model";

const post = (over: Partial<Parameters<typeof seoChecks>[0]> = {}) => ({
  title: "Why referrals stop filling the calendar",
  dek: "",
  blocks: [] as Block[],
  seo: { kw: "referrals", title: "Why referrals stop filling the calendar", desc: "" },
  cover: { alt: "A phone showing a search for the business" },
  template: "brief" as const,
  picks: [] as string[],
  ...over,
});

describe("blog roles", () => {
  it("makes HQ Owners Blog Owners whatever was set, and defaults Admin and Marketing to Editor", () => {
    expect(blogRoleOf(["Owner"], "Writer")).toBe("Owner");
    expect(blogRoleOf(["Admin"], undefined)).toBe("Editor");
    expect(blogRoleOf(["Marketing"], undefined)).toBe("Editor");
    expect(blogRoleOf(["Operations (EA)"], undefined)).toBe("Writer");
    expect(blogRoleOf(["Operations (EA)"], "Editor")).toBe("Editor");
    expect(blogRoleOf(["Marketing"], "Writer")).toBe("Writer");
    expect(blogRoleOf(["Sales"], "Superuser")).toBe("Writer");
  });

  it("lets Writers change only their own posts, and only Owners and Editors publish", () => {
    expect(canPublish("Writer")).toBe(false);
    expect(canPublish("Editor")).toBe(true);
    expect(canEditPost("Writer", 5, 5, 9)).toBe(true);
    expect(canEditPost("Writer", 5, 7, 5)).toBe(false);
    expect(canEditPost("Writer", 5, null, 5)).toBe(true);
    expect(canEditPost("Editor", 5, 7, 7)).toBe(true);
  });
});

describe("posts", () => {
  it("makes short web addresses without small words", () => {
    expect(slugify("Why referrals stop filling the calendar")).toBe("why-referrals-stop-filling-calendar");
    expect(slugify("Posting every day isn't a strategy")).toBe("posting-every-day-isnt-strategy");
    expect(slugify("The bakery that sold out its launch in four hours, and what came next")).toBe("bakery-that-sold-out-launch-four-hours");
  });

  it("cuts the Google title at a word before 60 characters", () => {
    const t = googleTitle("Why referrals stop filling the calendar, and what to build next for your brand");
    expect(t.length).toBeLessThanOrEqual(57);
    expect(t.endsWith(" ")).toBe(false);
    expect(googleTitle("Short")).toBe("Short");
  });

  it("treats a scheduled post as live once its time has come", () => {
    const now = new Date("2026-12-15T10:00:00Z");
    expect(liveStatus({ status: "scheduled", publishAt: "2026-12-15T09:00:00Z" }, now)).toBe("published");
    expect(liveStatus({ status: "scheduled", publishAt: "2026-12-18T09:00:00Z" }, now)).toBe("scheduled");
    expect(liveStatus({ status: "draft", publishAt: "" }, now)).toBe("draft");
  });

  it("flags a published post for refresh after six months or a fifth fewer clicks", () => {
    const now = new Date("2026-12-14");
    expect(refreshDue({ status: "published", updatedAt: "2026-03-02T09:00:00Z", stats: { change: 5 } }, now)).toBe(true);
    expect(refreshDue({ status: "published", updatedAt: "2026-11-20T09:00:00Z", stats: { change: -20 } }, now)).toBe(true);
    expect(refreshDue({ status: "published", updatedAt: "2026-11-20T09:00:00Z", stats: { change: -6 } }, now)).toBe(false);
    expect(refreshDue({ status: "draft", updatedAt: "2025-01-01T09:00:00Z", stats: {} }, now)).toBe(false);
  });

  it("counts links in from other posts only", () => {
    const posts = [
      { id: "a", slug: "a", links: [postUrl("b"), postUrl("a")] },
      { id: "b", slug: "b", links: [postUrl("a")] },
      { id: "c", slug: "c", links: [postUrl("b")] },
    ];
    const m = linksIn(posts);
    expect(m.get("a")).toBe(1);
    expect(m.get("b")).toBe(2);
    expect(m.get("c")).toBe(0);
  });
});

describe("templates", () => {
  it("only offers blocks the library knows, and every sample uses them", () => {
    for (const t of TEMPLATES) {
      for (const k of t.lib) expect(LIB[k], `${t.id}: ${k}`).toBeDefined();
      for (const b of sampleBlocks(t)) expect(LIB[b.type], `${t.id}: ${b.type}`).toBeDefined();
      expect(CATEGORIES as readonly string[]).toContain(t.sample.cat);
    }
  });

  it("hands out fresh copies, so editing one post's sample doesn't change the next", () => {
    const a = sampleBlocks(TEMPLATES[0]);
    a[0].v.t = "changed";
    expect(sampleBlocks(TEMPLATES[0])[0].v.t).not.toBe("changed");
  });

  it("keeps the sample posts in known categories with unique addresses", () => {
    const slugs = SAMPLE_POSTS.map((s) => s.slug ?? slugify(s.t));
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const s of SAMPLE_POSTS) {
      expect(CATEGORIES as readonly string[]).toContain(s.cat);
      // every sample link points at another sample post
      for (const l of s.links) expect(slugs).toContain(l);
    }
  });
});

describe("search checks", () => {
  it("passes the phrase checks when the phrase is in the title and the opening", () => {
    const c = seoChecks(post({ blocks: [{ type: "p", v: { t: "Most referrals don't call first." } }] }));
    expect(c.find((x) => x.label.startsWith("Search phrase is in the title"))?.ok).toBe(true);
    expect(c.find((x) => x.label.startsWith("Search phrase appears"))?.ok).toBe(true);
  });

  it("enforces the house rules on dashes and the company name", () => {
    const c = seoChecks(post({ blocks: [{ type: "p", v: { t: "DSS helps — fast." } }] }));
    expect(c.find((x) => x.label === "No long dashes")?.ok).toBe(false);
    expect(c.find((x) => x.label === "Digital Savvy Studios is written in full")?.ok).toBe(false);
  });

  it("wants alt text on every picture, and on the cover except for a Founder's Note", () => {
    const img: Block = { type: "img", v: { cap: "", alt: "" } };
    expect(seoChecks(post({ blocks: [img] })).find((x) => x.label === "Every image has alt text")?.ok).toBe(false);
    expect(seoChecks(post({ cover: {} })).find((x) => x.label === "Every image has alt text")?.ok).toBe(false);
    expect(seoChecks(post({ cover: {}, template: "note" })).find((x) => x.label === "Every image has alt text")?.ok).toBe(true);
  });

  it("scores the share of checks passed", () => {
    expect(scoreOf([{ ok: true, label: "", note: "" }, { ok: false, label: "", note: "" }])).toBe(50);
    expect(scoreOf([])).toBe(0);
  });
});

describe("AI-answer checks", () => {
  it("wants every question answered in its first sentence, under 50 words", () => {
    expect(answeredUpFront("")).toBe(false);
    expect(answeredUpFront("Because they leave out the thinking. More follows.")).toBe(true);
    expect(answeredUpFront(`${"word ".repeat(60)}.`)).toBe(false);
  });

  it("flags long sentences and jargon", () => {
    const long = `This sentence ${"goes on ".repeat(15)}for far too long to quote.`;
    const c = clarity([{ type: "p", v: { t: `${long} We leverage holistic synergy.` } }]);
    expect(c.long).toHaveLength(1);
    expect(c.jargon).toEqual(expect.arrayContaining(["leverage", "holistic", "synergy"]));
    expect(c.score).toBeLessThan(70);
  });

  it("checks the author profile and own-page links", () => {
    const c = aeoChecks({ blocks: [], template: "brief", links: ["/a", "/b"] }, { name: "Ada Obi", profile: { bio: "x", cred: "y", links: "z" } });
    expect(c.find((x) => x.label === "Author profile complete")?.ok).toBe(true);
    expect(c.find((x) => x.label.startsWith("Links to at least two"))?.ok).toBe(true);
  });
});

describe("links and search code", () => {
  it("suggests pages from words in the post, never the post itself", () => {
    const targets = [
      { p: "launch", t: "Go-To-Market", u: "/services/go-to-market-strategy", k: "Service" as const },
      { p: "referrals", t: "This post", u: postUrl("self"), k: "Post" as const },
    ];
    const s = linkSuggestions("We launched after the referrals dried up", targets, postUrl("self"));
    expect(s.map((x) => x.u)).toEqual(["/services/go-to-market-strategy"]);
  });

  it("adds FAQ search code only for answered questions", () => {
    const base = { slug: "x", seo: { title: "T", desc: "D" }, category: "Growth", tags: "", publishedAt: "", updatedAt: "" };
    const author = { name: "Ada Obi", title: "Writer", profile: { links: "linkedin.com/in/ada" } };
    const without = jsonLd({ ...base, blocks: [{ type: "qa", v: { q: "Why?", a: "" } }] }, author, "2026-12-15");
    expect(without["@graph"].some((g) => g["@type"] === "FAQPage")).toBe(false);
    const withQa = jsonLd({ ...base, blocks: [{ type: "qa", v: { q: "Why?", a: "Because." } }] }, author, "2026-12-15");
    expect(withQa["@graph"].some((g) => g["@type"] === "FAQPage")).toBe(true);
    const person = (withQa["@graph"][0] as { author: { sameAs: string[] } }).author;
    expect(person.sameAs).toEqual(["https://linkedin.com/in/ada"]);
  });

  it("calls a hub live once it has an intro and three posts", () => {
    expect(hubStatus(5, "")).toEqual({ live: false, label: "Needs an intro" });
    expect(hubStatus(1, "Intro")).toEqual({ live: false, label: "Needs 2 more posts" });
    expect(hubStatus(2, "Intro").label).toBe("Needs 1 more post");
    expect(hubStatus(3, "Intro")).toEqual({ live: true, label: "Live" });
  });
});
