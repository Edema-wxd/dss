"use server";

import { refresh } from "next/cache";
import type { ActionResult } from "@/app/savvy-hq/actions";
import { type DeskUser, requireModule } from "@/lib/desk/auth";
import { canUse } from "@/lib/hq/access";
import {
  ASSISTANTS,
  BLOG_ROLES,
  BOTS,
  type Block,
  type BlogRole,
  CATEGORIES,
  CTAS,
  type PostStatus,
  STATUS_LABEL,
  blogRoleOf,
  canEditPost,
  canPublish,
  isBlockType,
  isSeen,
  isTemplate,
  liveStatus,
  slugify,
} from "@/lib/hq/blog-model";
import * as blog from "@/lib/hq/blog";
import * as data from "@/lib/hq/data";
import { notifyStmt } from "@/lib/hq/notify";

const fail = (error: string): ActionResult => ({ ok: false, error });
const text = (v: unknown, max = 500) => String(v ?? "").slice(0, max).trim();
const audit = (u: DeskUser, action: string, target: string, summary: string) => data.auditStmt({ actor: u.name, actorEmail: u.email, action, target, summary });
const httpsUrl = (v: unknown) => {
  const s = String(v ?? "").trim().slice(0, 1000);
  return /^https:\/\//.test(s) ? s : "";
};

/** You, your Blog role and the Blog's settings. */
async function me() {
  const user = await requireModule("blog");
  const settings = await blog.blogSettings();
  return { user, settings, role: blogRoleOf(user.roles, settings.roles?.[user.id]) };
}

/** Keeps the fields each block type has, as text, with image links only over https. */
function cleanBlocks(v: unknown): Block[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 200).flatMap((b): Block[] => {
    if (!b || typeof b !== "object" || !isBlockType((b as Block).type)) return [];
    const raw = (b as Block).v && typeof (b as Block).v === "object" ? (b as Block).v : {};
    const out: Block["v"] = {};
    for (const [k, val] of Object.entries(raw).slice(0, 20)) {
      if (!/^[a-z]{1,8}$/.test(k)) continue;
      if (k === "imgs") out.imgs = (Array.isArray(val) ? val : []).slice(0, 3).map(httpsUrl);
      else if (k === "drop") out.drop = val ? 1 : 0;
      else if (typeof val === "string") out[k] = val.slice(0, 10000);
    }
    return [{ type: (b as Block).type, v: out }];
  });
}

/** A datetime-local value, read as Lagos time (UTC+1 all year). */
const lagosInstant = (v: unknown) => {
  const s = String(v ?? "");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s)) return null;
  const d = new Date(`${s}:00+01:00`);
  return Number.isNaN(d.getTime()) ? null : d;
};

export type SaveIntent = "save" | "submit" | "publish" | "schedule" | "unpublish";

/**
 * Saves a post, and with an intent other than "save" moves it on: Writers submit for review,
 * Owners and Editors publish, schedule or take a post back to draft. One round trip.
 */
export async function savePost(id: string | null, input: Record<string, unknown>, intent: SaveIntent = "save", at?: string): Promise<ActionResult & { id?: string }> {
  const { user, settings, role } = await me();
  const existing = id ? await blog.getBlogPost(String(id)) : null;
  if (id && !existing) return fail("That post isn't there any more.");
  if (existing && !canEditPost(role, user.id, existing.authorId, existing.createdBy)) return fail("Only the post's author, an Editor or the Owner can change it.");
  const now = new Date();
  const was = existing ? liveStatus(existing, now) : "draft";
  if (existing && !canPublish(role) && (was === "published" || was === "scheduled")) return fail("This post is live or scheduled. Ask an Editor to change it.");
  if (["publish", "schedule", "unpublish"].includes(intent) && !canPublish(role)) return fail("Only an Owner or Editor can publish. Submit it for review instead.");

  const title = text(input.title, 200);
  const slug = slugify(text(input.slug, 120).replace(/-/g, " ")) || slugify(title);
  const team = await data.listPeople();
  const author = Number(input.authorId) || null;
  // Writers write as themselves; Owners and Editors can credit anyone on the Blog
  const authorId = !canPublish(role) ? (existing?.authorId ?? user.id) : author && team.some((p) => p.id === author && p.active && canUse(p.roles, "blog")) ? author : user.id;
  const seo = (input.seo ?? {}) as Record<string, unknown>;
  const cover = (input.cover ?? {}) as Record<string, unknown>;
  const post: blog.PostInput = {
    slug,
    template: isTemplate(input.template) ? input.template : "brief",
    category: (CATEGORIES as readonly string[]).includes(String(input.category)) ? String(input.category) : "Growth",
    title,
    dek: text(input.dek, 400),
    tags: text(input.tags, 300),
    authorId,
    blocks: cleanBlocks(input.blocks),
    cover: { url: httpsUrl(cover.url), alt: text(cover.alt, 300) },
    seo: { kw: text(seo.kw, 100), title: text(seo.title, 120), desc: text(seo.desc, 400) },
    cta: Object.hasOwn(CTAS, String(input.cta)) ? String(input.cta) : "Free Visibility Session",
    picks: (Array.isArray(input.picks) ? input.picks : []).map(String).filter((x) => x !== id).slice(0, 3),
    links: (Array.isArray(input.links) ? input.links : []).map(String).filter((x) => x.startsWith("/")).slice(0, 40),
  };
  if (!title && intent !== "save") return fail("Give the post a headline first.");
  if (slug && (await blog.slugTaken(slug, existing?.id ?? null))) return fail(`Another post already uses the web address "${slug}". Change it in the Search tab.`);

  let next: PostStatus | null = null;
  let publishAt: string | null = null;
  if (intent === "submit") next = "review";
  if (intent === "publish") next = "published";
  if (intent === "unpublish") next = "draft";
  if (intent === "schedule") {
    const when = lagosInstant(at);
    if (!when) return fail("Pick a date and time first.");
    if (when <= now) return fail("Pick a time in the future, or publish it now.");
    next = "scheduled";
    publishAt = when.toISOString();
  }

  const saved = blog.savePostStmt(existing?.id ?? null, post, user.id);
  const label = title || "Untitled post";
  const editors = team.filter((p) => p.active && canUse(p.roles, "blog") && canPublish(blogRoleOf(p.roles, settings.roles?.[p.id]))).map((p) => p.id);
  await data.batch([
    saved.stmt,
    next && blog.statusStmt(saved.id, next, publishAt, user.id),
    !existing && audit(user, "blog.create", label, `Started the post "${label}"`),
    existing && intent === "save" && audit(user, "blog.update", label, `Changed the post "${label}"`),
    next && audit(user, `blog.${intent}`, label, `${intent === "submit" ? "Submitted" : intent === "unpublish" ? "Took back to draft" : intent === "schedule" ? `Scheduled for ${at?.replace("T", " at ")}` : "Published"} the post "${label}"`),
    intent === "submit" && notifyStmt(editors, `Blog post to review: ${label}`, `${user.name} submitted "${label}" for review. Open it, check it and publish it when it's ready.`, `blog/write?id=${saved.id}`, user.id),
  ]);
  refresh();
  const message = {
    save: "Draft saved.",
    submit: "Submitted. The Owner and Editors have been told to review it.",
    publish: "Published. The website shows it once its blog pages read from HQ.",
    schedule: "Scheduled. It goes live at that time.",
    unpublish: `Moved back to ${STATUS_LABEL.draft.toLowerCase()}.`,
  }[intent];
  return { ok: true, message, id: saved.id };
}

export async function deletePost(id: string): Promise<ActionResult> {
  const { user, role } = await me();
  const post = await blog.getBlogPost(String(id));
  if (!post) return fail("That post isn't there any more.");
  if (!canEditPost(role, user.id, post.authorId, post.createdBy)) return fail("Only the post's author, an Editor or the Owner can delete it.");
  if (!canPublish(role) && ["published", "scheduled"].includes(liveStatus(post, new Date()))) return fail("This post is live. Ask an Editor to take it down.");
  const label = post.title || "Untitled post";
  await data.batch([blog.deletePostStmt(post.id), audit(user, "blog.delete", label, `Deleted the post "${label}"`)]);
  refresh();
  return { ok: true, message: "Post deleted." };
}

/** Bio, credentials and profile links on someone's author page. Yours, or anyone's for Owners and Editors. */
export async function saveAuthorProfile(personId: number, input: Record<string, unknown>): Promise<ActionResult> {
  const { user, role } = await me();
  if (Number(personId) !== user.id && !canPublish(role)) return fail("You can change your own author profile. An Editor can change anyone's.");
  const person = await data.getPerson(Number(personId));
  if (!person) return fail("That person isn't on the team.");
  await data.batch([
    blog.mergeBlogSettingStmt("authors", { [person.id]: { bio: text(input.bio, 600), cred: text(input.cred, 300), links: text(input.links, 500) } }, user.id),
  ]);
  return { ok: true, message: "Author profile saved." };
}

/** Owner only: who on the team is a Blog Owner, Editor or Writer. HQ Owners always own the Blog. */
export async function setBlogRole(personId: number, next: string): Promise<ActionResult> {
  const { user, role } = await me();
  if (role !== "Owner") return fail("Only the Blog's Owner can change who can publish.");
  if (!(BLOG_ROLES as readonly string[]).includes(next)) return fail("Pick Owner, Editor or Writer.");
  const person = await data.getPerson(Number(personId));
  if (!person?.active || !canUse(person.roles, "blog")) return fail("That person can't open the Blog.");
  if (person.roles.includes("Owner")) return fail(`${person.name} owns HQ, so they always own the Blog.`);
  await data.batch([
    blog.mergeBlogSettingStmt("roles", { [person.id]: next as BlogRole }, user.id),
    audit(user, "blog.role", person.name, `Made ${person.name} a Blog ${next}`),
  ]);
  refresh();
  return { ok: true, message: next === "Editor" ? `${person.name} is now an Editor and can publish.` : next === "Writer" ? `${person.name} is now a Writer and will submit posts for review.` : `${person.name} now owns the Blog too.` };
}

/** Owner only: tracking, crawler and llms.txt choices for the whole site. */
export async function saveSiteSettings(input: Record<string, unknown>): Promise<ActionResult> {
  const { user, role } = await me();
  if (role !== "Owner") return fail("Only the Blog's Owner can change site settings.");
  const stmts = [];
  if ("gtm" in input) {
    const gtm = text(input.gtm, 40).toUpperCase();
    if (gtm && !/^GTM-[A-Z0-9]{4,12}$/.test(gtm)) return fail("A Tag Manager ID looks like GTM-ABC1234.");
    stmts.push(blog.setBlogSettingStmt("gtm", gtm, user.id));
  }
  for (const k of ["gscVerified", "bingVerified", "instantIndexing", "llmsTxt"] as const) if (k in input) stmts.push(blog.setBlogSettingStmt(k, input[k] === true, user.id));
  if (input.bots && typeof input.bots === "object") {
    const known = new Set(BOTS.map((b) => b[0]));
    const bots = Object.fromEntries(Object.entries(input.bots as Record<string, unknown>).filter(([n]) => known.has(n)).map(([n, on]) => [n, on === true]));
    stmts.push(blog.mergeBlogSettingStmt("bots", bots, user.id));
  }
  if (!stmts.length) return { ok: true };
  await data.batch([...stmts, audit(user, "blog.settings", "Blog", "Changed the Blog's site settings")]);
  refresh();
  return { ok: true, message: "Site settings saved." };
}

/** Owners and Editors: the introduction on a topic hub page. */
export async function saveHubIntro(category: string, intro: string): Promise<ActionResult> {
  const { user, role } = await me();
  if (!canPublish(role)) return fail("Only an Owner or Editor can change topic hubs.");
  if (!(CATEGORIES as readonly string[]).includes(category)) return fail("That isn't one of the Blog's categories.");
  await data.batch([blog.mergeBlogSettingStmt("hubs", { [category]: { intro: text(intro, 600) } }, user.id)]);
  refresh();
  return { ok: true, message: `${category} hub saved.` };
}

/* ── AI visibility ───────────────────────────────────────────────────── */

export async function addQuestion(question: string): Promise<ActionResult> {
  const { user, role } = await me();
  if (!canPublish(role)) return fail("Only an Owner or Editor can change the questions HQ tracks.");
  const q = text(question, 200);
  if (!q) return fail("Type the question people ask.");
  await data.batch([blog.addQuestionStmt(q, user.id)]);
  refresh();
  return { ok: true, message: "Tracking it. Record what each assistant says when you check." };
}

export async function setSeen(id: string, who: string, seen: string): Promise<ActionResult> {
  const { role } = await me();
  if (!canPublish(role)) return fail("Only an Owner or Editor can record what assistants said.");
  if (!ASSISTANTS.some(([k]) => k === who) || !isSeen(seen)) return fail("That isn't an answer HQ knows.");
  await data.batch([blog.setSeenStmt(String(id), who as (typeof ASSISTANTS)[number][0], seen)]);
  refresh();
  return { ok: true, message: "Saved" };
}

export async function deleteQuestion(id: string): Promise<ActionResult> {
  const { user, role } = await me();
  if (!canPublish(role)) return fail("Only an Owner or Editor can change the questions HQ tracks.");
  await data.batch([blog.deleteQuestionStmt(String(id)), audit(user, "blog.question", "Blog", "Stopped tracking a question in AI assistants")]);
  refresh();
  return { ok: true, message: "Stopped tracking it." };
}

/* ── Sample content ──────────────────────────────────────────────────── */

export async function loadSamples(): Promise<ActionResult> {
  const { user, role } = await me();
  if (role !== "Owner") return fail("Only the Blog's Owner can add the sample posts.");
  await data.batch([...blog.sampleStmts(user.id, user.id), audit(user, "blog.samples", "Blog", "Added the Blog's sample posts and figures")]);
  refresh();
  return { ok: true, message: "Sample posts and figures added. Each is marked Sample." };
}

export async function clearSamples(): Promise<ActionResult> {
  const { user, role } = await me();
  if (role !== "Owner") return fail("Only the Blog's Owner can remove the sample posts.");
  await data.batch([...blog.clearSampleStmts(user.id), audit(user, "blog.samples", "Blog", "Removed the Blog's sample posts and figures")]);
  refresh();
  return { ok: true, message: "Sample posts and figures removed." };
}

