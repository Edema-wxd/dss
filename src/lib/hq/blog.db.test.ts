import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connect, disconnect, isLocalUrl } from "../driver";
import { SAMPLE_POSTS, postUrl } from "./blog-model";

// The Blog against a real Postgres. Needs TEST_DATABASE_URL (local, "test" in the name);
// it is wiped first. Everyone here is made up.

const url = process.env.TEST_DATABASE_URL ?? "";
const usable = isLocalUrl(url) && /test/.test(new URL(url).pathname);

describe.skipIf(!usable)("the Blog in Postgres", () => {
  let blog: typeof import("./blog");
  let data: typeof import("./data");
  let ada: number, bo: number;

  beforeAll(async () => {
    const sql = connect(url);
    await sql.query(`drop schema public cascade`);
    await sql.query(`create schema public`);
    process.env.DATABASE_URL = url;
    blog = await import("./blog");
    data = await import("./data");
    const { createUser, listUsers } = await import("../desk/auth");
    await createUser({ name: "Ada Owner", email: "ada@example.test", password: "a-long-password", roles: ["Owner"] });
    await createUser({ name: "Bo Writer", email: "bo@example.test", password: "a-long-password", roles: ["Contributor"] });
    const users = await listUsers();
    [ada, bo] = ["ada", "bo"].map((n) => users.find((u) => u.email.startsWith(n))!.id);
  });

  afterAll(() => disconnect());

  const input = (over: Partial<import("./blog").PostInput> = {}): import("./blog").PostInput => ({
    slug: "first-post",
    template: "brief",
    category: "Growth",
    title: "First post",
    dek: "",
    tags: "",
    authorId: bo,
    blocks: [{ type: "p", v: { t: "Hello" } }],
    cover: {},
    seo: { kw: "hello" },
    cta: "Free Visibility Session",
    picks: [],
    links: [],
    ...over,
  });

  it("adds a post, changes it, and publishes it once", async () => {
    const { id, stmt } = blog.savePostStmt(null, input(), bo);
    await data.batch([stmt]);
    let p = await blog.getBlogPost(id);
    expect(p).toMatchObject({ title: "First post", status: "draft", authorId: bo, createdBy: bo, blocks: [{ type: "p", v: { t: "Hello" } }] });
    expect(await blog.slugTaken("first-post", null)).toBe(true);
    expect(await blog.slugTaken("first-post", id)).toBe(false);

    await data.batch([blog.savePostStmt(id, input({ title: "First post, changed" }), ada).stmt, blog.statusStmt(id, "published", null, ada)]);
    p = await blog.getBlogPost(id);
    expect(p).toMatchObject({ title: "First post, changed", status: "published", updatedBy: ada });
    const first = p!.publishedAt;
    expect(first).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    // back to draft and out again keeps the first publish date
    await data.batch([blog.statusStmt(id, "draft", null, ada), blog.statusStmt(id, "published", null, ada)]);
    expect((await blog.getBlogPost(id))!.publishedAt).toBe(first);
  });

  it("schedules a post for a set time", async () => {
    const { id, stmt } = blog.savePostStmt(null, input({ slug: "later", title: "Later" }), ada);
    await data.batch([stmt, blog.statusStmt(id, "scheduled", "2027-01-05T08:00:00.000Z", ada)]);
    expect(await blog.getBlogPost(id)).toMatchObject({ status: "scheduled", publishAt: "2027-01-05T08:00:00Z", publishedAt: "2027-01-05T08:00:00Z" });
  });

  it("merges roles and author profiles one person at a time", async () => {
    await data.batch([blog.mergeBlogSettingStmt("roles", { [bo]: "Editor" }, ada)]);
    await data.batch([blog.mergeBlogSettingStmt("authors", { [bo]: { bio: "Writes" } }, bo)]);
    await data.batch([blog.mergeBlogSettingStmt("roles", { 99: "Writer" }, ada), blog.setBlogSettingStmt("gtm", "GTM-ABC1234", ada)]);
    const { blogSettings } = await import("./blog");
    // blogSettings is cached per request in the app; outside one it reads fresh
    const s = await blogSettings();
    expect(s.roles).toEqual({ [bo]: "Editor", 99: "Writer" });
    expect(s.authors).toEqual({ [bo]: { bio: "Writes" } });
    expect(s.gtm).toBe("GTM-ABC1234");
  });

  it("adds the samples once, keeps hub intros already written, and takes them out again", async () => {
    await data.batch([blog.mergeBlogSettingStmt("hubs", { Growth: { intro: "Ours" } }, ada)]);
    await data.batch(blog.sampleStmts(ada, ada));
    await data.batch(blog.sampleStmts(ada, ada));
    const posts = (await blog.listBlogPosts()).filter((p) => p.sample);
    expect(posts).toHaveLength(SAMPLE_POSTS.length);
    const pricing = posts.find((p) => p.slug === "social-media-management-cost-lagos")!;
    expect(pricing.blocks.length).toBeGreaterThan(1);
    expect(pricing.picks).toHaveLength(3);
    expect(pricing.links).toContain(postUrl("why-referrals-stop-filling-calendar"));
    expect(pricing.stats.clicks).toBe(540);
    expect((await blog.listQuestions()).filter((q) => q.sample)).toHaveLength(6);

    const { connect: c } = await import("../driver");
    const [row] = await c(url).query(`select value from hq_settings where key = 'blog'`);
    expect(row.value.hubs.Growth.intro).toBe("Ours");
    expect(row.value.hubs.Pricing.intro).toBeTruthy();
    expect(row.value.insights.sample).toBe(true);
    expect(row.value.roles[bo]).toBe("Editor");

    await data.batch(blog.clearSampleStmts(ada));
    expect((await blog.listBlogPosts()).some((p) => p.sample)).toBe(false);
    expect(await blog.listQuestions()).toHaveLength(0);
    const [after] = await c(url).query(`select value from hq_settings where key = 'blog'`);
    expect(after.value.insights).toBeUndefined();
    expect(after.value.hubs.Growth.intro).toBe("Ours");
  });

  it("records what each assistant said for a tracked question", async () => {
    await data.batch([blog.addQuestionStmt("best brand strategist in Lagos", ada)]);
    const [q] = await blog.listQuestions();
    await data.batch([blog.setSeenStmt(q.id, "chatgpt", "l"), blog.setSeenStmt(q.id, "copilot", "m")]);
    const [after] = await blog.listQuestions();
    expect(after.results).toEqual({ chatgpt: "l", copilot: "m" });
    expect(after.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await data.batch([blog.deleteQuestionStmt(q.id)]);
    expect(await blog.listQuestions()).toHaveLength(0);
  });
});
