import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Blocks } from "./blocks";
import { BLOCK_TYPES, type Block } from "@/lib/blog/model";

const render = (blocks: Block[]) => renderToStaticMarkup(<Blocks blocks={blocks} authorFirst="Ada" date="2026-12-01T09:00:00Z" />);

// One of every block HQ's editor offers, filled in with made-up words.
const EVERY: Block[] = [
  { type: "p", v: { t: "Opening paragraph.", drop: 1 } },
  { type: "h2", v: { t: "Where leads go missing" } },
  { type: "take", v: { t: "First point\n\nSecond point" } },
  { type: "img", v: { imgs: ["https://utfs.io/f/one.webp"], alt: "A shop front", cap: "The shop." } },
  { type: "pair", v: { imgs: ["https://utfs.io/f/a.webp", "https://utfs.io/f/b.webp"], alt: "Two feeds" } },
  { type: "quote", v: { t: "A line worth repeating." } },
  { type: "cta", v: { h: "Want this for your brand?", s: "Book a session.", b: "Apply now" } },
  { type: "short", v: { t: "About ₦500,000 a month." } },
  { type: "qa", v: { q: "What's included?", a: "Content and reporting." } },
  { type: "glance", v: { a: "Food", b: "6 weeks", c: "3", d: "Sold out" } },
  { type: "gallery", v: { imgs: ["https://utfs.io/f/1.webp", "https://utfs.io/f/2.webp", "https://utfs.io/f/3.webp"], cap: "Images: Example Bakery" } },
  { type: "ba", v: { imgs: ["https://utfs.io/f/before.webp", "https://utfs.io/f/after.webp"], alt: "The feed" } },
  { type: "chart", v: { h: "Sign-ups by week", vals: "12, 20, 28" } },
  { type: "video", v: { u: "https://youtu.be/abcdefghijk" } },
  { type: "steal", v: { t: "Name the moment." } },
  { type: "sources", v: { t: "Example Times, 2026, https://example.test/story" } },
  { type: "step", v: { h: "Write your promise", w: "Everything depends on it.", ck: "Says who\nSays what", tool: "Template: promise" } },
  { type: "memo", v: { n: "035" } },
  { type: "audio", v: {} },
  { type: "margin", v: { t: "The part people skip." } },
  { type: "qcard", v: { t: "Noise with good lighting." } },
  { type: "week", v: { t: "Write your promise." } },
  { type: "fact", v: { fig: "7 in 10", claim: "searched first.", src: "Example survey", date: "2026-12-01" } },
];

describe("a post's blocks", () => {
  it("covers every block type HQ offers", () => {
    expect(new Set(EVERY.map((b) => b.type))).toEqual(new Set(BLOCK_TYPES));
  });

  it("renders every block's words and pictures", () => {
    const html = render(EVERY);
    for (const words of [
      "Opening paragraph.",
      'id="where-leads-go-missing"',
      "Key takeaways",
      "Second point",
      'src="https://utfs.io/f/one.webp"',
      'alt="A shop front"',
      "The shop.",
      "A line worth repeating.",
      'href="/#apply"',
      "The short answer",
      "What&#x27;s included?",
      "Content and reporting.",
      "Sold out",
      "Sign-ups by week: 12, 20, 28",
      'src="https://www.youtube-nocookie.com/embed/abcdefghijk"',
      "What you can steal",
      'href="https://example.test/story"',
      "Step 1: ",
      "Template: promise",
      "A note from Ada",
      "Note No. <em",
      "1 December 2026",
      "The part people skip.",
      "Noise with good lighting.",
      "The one thing to do this week",
      "7 in 10",
      "Checked 1 December 2026",
      'alt="Before: The feed"',
    ])
      expect(html).toContain(words);
    expect(html.match(/<img /g)).toHaveLength(8); // 1 wide, 2 paired, 3 gallery, 2 before and after
  });

  it("shows typed text as text, never as markup", () => {
    const html = render([{ type: "p", v: { t: '<img src=x onerror="alert(1)">' } }]);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
  });

  it("leaves out empty blocks, the voice recording and unanswered questions", () => {
    const html = render([
      { type: "p", v: { t: "  " } },
      { type: "img", v: { alt: "No picture yet" } },
      { type: "audio", v: {} },
      { type: "qa", v: { q: "Asked but not answered", a: "" } },
      { type: "video", v: { u: "" } },
      { type: "chart", v: { h: "No numbers", vals: "" } },
    ]);
    expect(html).toBe('<div class="grid gap-6"></div>');
  });

  it("numbers playbook steps in order", () => {
    const html = render([
      { type: "step", v: { h: "First" } },
      { type: "p", v: { t: "Between" } },
      { type: "step", v: { h: "Second" } },
    ]);
    expect(html).toContain("Step 1: </span>First");
    expect(html).toContain("Step 2: </span>Second");
  });

  it("links to other video sites instead of embedding them", () => {
    const html = render([{ type: "video", v: { u: "https://vimeo.com/123456" } }]);
    expect(html).not.toContain("<iframe");
    expect(html).toContain('href="https://vimeo.com/123456"');
  });
});
