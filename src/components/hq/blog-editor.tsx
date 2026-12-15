"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Trash2, X } from "lucide-react";
import { type SaveIntent, deletePost, saveAuthorProfile, savePost } from "@/app/savvy-hq/(hq)/blog/actions";
import { btn, fieldClass, useToast } from "@/components/desk/ui";
import {
  type AuthorProfile,
  BLOG_BASE,
  BLOG_PATH,
  type Block,
  type BlockType,
  type BlockValue,
  type BlogPost,
  type BlogRole,
  CATEGORIES,
  CTAS,
  type Check,
  LIB,
  type LinkTarget,
  type PostStatus,
  QUESTIONS,
  SITE_PAGES,
  STATUS_LABEL,
  TEMPLATES,
  type TemplateId,
  aeoChecks,
  allText,
  answeredUpFront,
  authorSlug,
  bodyText,
  canPublish,
  clarity,
  countWords,
  googleTitle,
  jsonLd,
  linkSuggestions,
  newBlock,
  postUrl,
  profileDone,
  readMins,
  sampleBlocks,
  scoreOf,
  seoChecks,
  slugify,
  templateOf,
} from "@/lib/hq/blog-model";
import { cn } from "@/lib/utils";
import { BlogRoles, type Member, statusTone } from "./blog";
import { Pill } from "./kit";

type Other = { id: string; title: string; category: string; url: string; kw: string; live: boolean; linksIn: number };

type Props = {
  post: BlogPost | null;
  role: BlogRole;
  me: number;
  canEdit: boolean;
  team: Member[];
  authors: Record<string, AuthorProfile>;
  hubs: Record<string, { intro?: string }>;
  others: Other[];
  today: string;
  uploads: boolean;
};

type EBlock = Block & { k: string };

let uid = 0;
const withKey = (b: Block): EBlock => ({ ...b, k: `b${++uid}` });

/** A Lagos datetime-local value ("2026-12-18T09:00") for an ISO instant. */
const lagosLocal = (iso: string) => (iso ? new Date(new Date(iso).getTime() + 3600e3).toISOString().slice(0, 16) : "");
const longDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" });
const clock = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" });

const PAPER = "font-sans text-[#1B1C33]";
/** Action bar buttons: smaller on phones so the bar stays one row. */
const bar = "max-sm:min-h-8 max-sm:px-3 max-sm:text-[13px]";

export function BlogEditor({ post, role, me, canEdit, team, authors: authorsIn, others, today, uploads }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const publisher = canPublish(role);

  const firstTpl = templateOf(post?.template ?? "brief");
  const [id, setId] = useState<string | null>(post?.id ?? null);
  const [status, setStatus] = useState<PostStatus>(post?.status ?? "draft");
  const [template, setTemplate] = useState<TemplateId>(firstTpl.id);
  const [title, setTitle] = useState(post ? post.title : firstTpl.sample.title);
  const [dek, setDek] = useState(post ? post.dek : firstTpl.sample.dek);
  const [category, setCategory] = useState(post?.category || firstTpl.sample.cat);
  const [tags, setTags] = useState(post?.tags ?? "");
  const [authorId, setAuthorId] = useState<number>(post?.authorId ?? me);
  const [blocks, setBlocks] = useState<EBlock[]>(() => (post ? post.blocks : sampleBlocks(firstTpl)).map(withKey));
  const [cover, setCover] = useState<{ url?: string; alt?: string }>(post?.cover ?? {});
  const [kw, setKw] = useState(post?.seo.kw ?? "");
  const [tt, setTt] = useState(post?.seo.title || googleTitle(post?.title ?? firstTpl.sample.title));
  const [ttTouched, setTtTouched] = useState(!!post?.seo.title && post.seo.title !== googleTitle(post.title));
  const [md, setMd] = useState(post?.seo.desc ?? "");
  const [slug, setSlug] = useState(post?.slug || slugify(post?.title ?? firstTpl.sample.title));
  const [slugTouched, setSlugTouched] = useState(!!post?.slug && post.slug !== slugify(post.title));
  const [cta, setCta] = useState(post?.cta || "Free Visibility Session");
  const [picks, setPicks] = useState<string[]>(post?.picks ?? []);
  const [links, setLinks] = useState<string[]>(post?.links ?? []);
  const [when, setWhen] = useState<"now" | "later">(post?.status === "scheduled" ? "later" : "now");
  const [at, setAt] = useState(lagosLocal(post?.publishAt ?? ""));
  const [authors, setAuthors] = useState(authorsIn);
  const [dirty, setDirty] = useState(false);
  const [sampleOnPage, setSampleOnPage] = useState(!post);
  const [savedAt, setSavedAt] = useState("");
  const [tab, setTab] = useState<"post" | "seo" | "ans" | "links" | "team">("post");
  const [preview, setPreview] = useState<null | "desktop" | "phone">(canEdit ? null : "desktop");
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [slash, setSlash] = useState<string | null>(null);

  const tpl = templateOf(template);
  const touch = () => setDirty(true);
  const author = team.find((m) => m.id === authorId) ?? { id: authorId, name: "Unknown author", title: "", role: "Writer" as BlogRole, hqOwner: false };
  const profile = authors[String(author.id)];
  const plain = blocks.map(({ type, v }) => ({ type, v }));
  const shape = { title, dek, blocks: plain, seo: { kw, title: tt, desc: md }, cover, template, picks, links };
  const seo = seoChecks(shape);
  const aeo = aeoChecks(shape, { name: author.name, profile });
  const words = countWords(allText(shape));
  const selfUrl = postUrl(slug);

  // leaving with unsaved changes asks first
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);

  /* ── changing the page ─────────────────────────────────────────────── */

  const onTitle = (t: string) => {
    setTitle(t);
    if (!ttTouched) setTt(googleTitle(t));
    if (!slugTouched) setSlug(slugify(t));
    touch();
  };
  const setBlock = (k: string, field: string, value: BlockValue[string]) => {
    setBlocks((bs) => bs.map((b) => (b.k === k ? { ...b, v: { ...b.v, [field]: value } } : b)));
    touch();
  };
  const addBlock = (type: BlockType, at: number, init?: BlockValue) => {
    const b = withKey(newBlock(type));
    if (init) b.v = { ...b.v, ...init };
    setBlocks((bs) => [...bs.slice(0, at), b, ...bs.slice(at)]);
    setFocusKey(b.k);
    touch();
  };
  const move = (i: number, d: -1 | 1) => {
    setBlocks((bs) => {
      const j = i + d;
      if (j < 0 || j >= bs.length) return bs;
      const out = [...bs];
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });
    touch();
  };
  const remove = (k: string) => {
    setBlocks((bs) => bs.filter((b) => b.k !== k));
    touch();
  };
  const swapTemplate = (next: TemplateId) => {
    if (next === template) return;
    const t = templateOf(next);
    setTemplate(next);
    touch();
    if (sampleOnPage) {
      setTitle(t.sample.title);
      setDek(t.sample.dek);
      setCategory(t.sample.cat);
      setBlocks(sampleBlocks(t).map(withKey));
      if (!ttTouched) setTt(googleTitle(t.sample.title));
      if (!slugTouched) setSlug(slugify(t.sample.title));
      toast(`Switched to ${t.n}. Sample content loaded so you can see how it works.`);
    } else toast(`Switched to ${t.n}. Your words stay; the blocks on offer changed.`);
  };
  const clearPage = () => {
    setTitle("");
    setDek("");
    setBlocks([withKey(newBlock("p"))]);
    if (!ttTouched) setTt("");
    if (!slugTouched) setSlug("");
    setSampleOnPage(false);
    touch();
  };

  async function upload(file: File): Promise<string | null> {
    if (!uploads) {
      toast("Picture uploads aren't set up yet. Ask your developer to add the UploadThing token.");
      return null;
    }
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/savvy-hq/blog/upload", { method: "POST", body: fd }).catch(() => null);
    const out = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok || !out.url) {
      toast(out.error ?? "That picture didn't upload. Try again.");
      return null;
    }
    return out.url as string;
  }

  /* ── saving ────────────────────────────────────────────────────────── */

  function save(intent: SaveIntent) {
    if (intent === "schedule" && !at) {
      toast("Pick a date and time first.");
      setTab("post");
      return;
    }
    const payload = { title, dek, template, category, tags, authorId, slug, cover, seo: { kw, title: tt, desc: md }, cta, picks, links, blocks: plain };
    start(async () => {
      try {
        const r = await savePost(id, payload, intent, at);
        if (!r.ok) return toast(r.error);
        toast(r.message ?? "Saved");
        setDirty(false);
        setSampleOnPage(false);
        setSavedAt(clock());
        const next: Partial<Record<SaveIntent, PostStatus>> = { submit: "review", publish: "published", schedule: "scheduled", unpublish: "draft" };
        if (next[intent]) setStatus(next[intent]!);
        if (!id && r.id) {
          setId(r.id);
          router.replace(`/savvy-hq/blog/write?id=${r.id}`, { scroll: false });
        }
      } catch {
        toast("Something went wrong saving that. Check your connection and try again.");
      }
    });
  }

  function remove_() {
    if (!id) {
      router.push("/savvy-hq/blog");
      return;
    }
    if (!confirm(`Delete "${title || "this post"}"? This can't be undone.`)) return;
    start(async () => {
      const r = await deletePost(id);
      toast(r.ok ? (r.message ?? "Deleted") : r.error);
      if (r.ok) {
        setDirty(false);
        router.push("/savvy-hq/blog");
      }
    });
  }

  const live = status === "published" || status === "scheduled";
  const mainLabel = !publisher ? "Submit for review" : when === "later" ? "Schedule" : live ? "Update" : "Publish";
  const mainIntent: SaveIntent = !publisher ? "submit" : when === "later" ? "schedule" : "publish";

  return (
    <div className="grid gap-4">
      {/* action bar */}
      <div className="z-20 -mx-4 flex flex-wrap items-center gap-2 bg-ink px-4 py-2.5 text-white lg:sticky lg:top-[62px] lg:-mx-8 lg:px-8">
        <span className="hidden min-w-0 truncate text-sm opacity-80 sm:block">
          Blog › <b className="font-display font-semibold">{title.trim() ? (title.length > 40 ? `${title.slice(0, 40)}…` : title) : "New post"}</b>
        </span>
        <Pill tone={statusTone(status)}>
          {STATUS_LABEL[status]}
          {savedAt && status === "draft" && ` · saved ${savedAt}`}
        </Pill>
        {dirty && <span className="text-xs text-white/70 max-sm:hidden">Unsaved changes</span>}
        <span className="flex-1" />
        {canEdit && (
          <>
            <button type="button" onClick={() => setPreview(preview ? null : "desktop")} className={cn(btn.base, bar, "border-white/40 bg-transparent text-white")}>
              {preview ? "Edit" : "Preview"}
            </button>
            <button type="button" disabled={pending} onClick={() => save("save")} className={cn(btn.base, bar, "bg-white text-ink")}>
              {live ? "Save" : "Save draft"}
            </button>
            <button type="button" disabled={pending || (status === "review" && !publisher)} onClick={() => save(mainIntent)} className={cn(btn.base, bar, btn.primary, "border-pink")}>
              {status === "review" && !publisher ? "In review" : mainLabel}
            </button>
          </>
        )}
      </div>

      {!canEdit && (
        <p className="rounded-2xl bg-paper px-4 py-3 text-sm">
          You can read this post. {post?.authorId === me && live ? "It's live, so an Editor or the Owner makes any changes." : "Only its author, an Editor or the Owner can change it."}
        </p>
      )}

      {/* template strip */}
      {canEdit && !preview && (
        <nav aria-label="Choose a template" className="-mx-1 flex snap-x gap-2.5 overflow-x-auto px-1 pb-1">
          {TEMPLATES.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={template === t.id}
              onClick={() => swapTemplate(t.id)}
              className={cn("flex flex-none snap-start items-center gap-2.5 rounded-2xl border-2 bg-white py-2 pr-4 pl-2 text-left", template === t.id ? "border-pink ring-3 ring-pink/20" : "border-ink/15")}
            >
              <i className="grid size-9 place-items-center rounded-[10px] font-display font-semibold not-italic text-[#1B1C33]" style={{ background: t.c }}>
                {t.k}
              </i>
              <span>
                <b className="block text-sm font-semibold">{t.n}</b>
                <small className="block text-xs text-slate">{t.d}</small>
              </span>
            </button>
          ))}
        </nav>
      )}
      {canEdit && !preview && sampleOnPage && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-slate">
          Sample content is on the page so you can see how {tpl.n} works.
          <button type="button" onClick={clearPage} className={cn(btn.base, btn.plain, btn.sm)}>
            Clear the page
          </button>
        </p>
      )}

      <div className={cn("grid items-start gap-4", !preview && "xl:grid-cols-[minmax(0,1fr)_360px]")}>
        <div className="grid justify-items-center gap-2.5">
          {preview && canEdit && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              <b>Preview</b>
              {(["desktop", "phone"] as const).map((p) => (
                <button key={p} type="button" aria-pressed={preview === p} onClick={() => setPreview(p)} className={cn(btn.base, btn.sm, preview === p ? "bg-ink text-white" : "bg-white")}>
                  {p === "desktop" ? "Desktop" : "Phone"}
                </button>
              ))}
              <button type="button" onClick={() => setPreview(null)} className={cn(btn.base, btn.primary, btn.sm)}>
                Back to editing
              </button>
            </div>
          )}
          <Paper
            view={!!preview || !canEdit}
            phone={preview === "phone"}
            template={template}
            category={category}
            title={title}
            onTitle={onTitle}
            dek={dek}
            onDek={(t) => {
              setDek(t);
              touch();
            }}
            byline={`${author.name} · ${longDate(post?.publishedAt && live ? new Date(post.publishedAt) : new Date())} · ${readMins(words)} min read`}
            authorFirst={author.name.split(" ")[0]}
            cover={cover}
            onCover={(c) => {
              setCover(c);
              touch();
            }}
            blocks={blocks}
            setBlock={setBlock}
            addBlock={addBlock}
            move={move}
            remove={remove}
            focusKey={focusKey}
            slash={slash}
            setSlash={setSlash}
            lib={tpl.lib}
            upload={upload}
            cta={cta}
            picks={picks.map((p) => others.find((o) => o.id === p)).filter((x): x is Other => !!x)}
            today={today}
          />
        </div>

        {!preview && (
          <aside aria-label="Post settings" className="overflow-hidden rounded-[20px] border-2 border-ink bg-white xl:sticky xl:top-[128px]">
            <div role="tablist" className="flex overflow-x-auto border-b-2 border-ink/10">
              {(
                [
                  ["post", "Post", ""],
                  ["seo", "Search", `${scoreOf(seo)}%`],
                  ["ans", "Answers", `${scoreOf(aeo)}%`],
                  ["links", "Links", ""],
                  ["team", "Team", ""],
                ] as const
              ).map(([k, l, badge]) => (
                <button
                  key={k}
                  role="tab"
                  type="button"
                  aria-selected={tab === k}
                  onClick={() => setTab(k)}
                  className={cn("min-h-11 flex-[1_0_auto] border-b-[3px] px-2 text-xs font-semibold whitespace-nowrap", tab === k ? "border-pink text-[#b8114a]" : "border-transparent")}
                >
                  {l} {badge && <span className="font-normal text-slate">{badge}</span>}
                </button>
              ))}
            </div>
            <div className="grid gap-3.5 p-4 xl:max-h-[calc(100dvh-196px)] xl:overflow-y-auto">
              {tab === "post" && (
                <>
                  <Fld label="Template">
                    <select value={template} onChange={(e) => swapTemplate(e.target.value as TemplateId)} className={fieldClass}>
                      {TEMPLATES.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.n}
                        </option>
                      ))}
                    </select>
                  </Fld>
                  <Fld label="Category">
                    <select
                      value={category}
                      onChange={(e) => {
                        setCategory(e.target.value);
                        touch();
                      }}
                      className={fieldClass}
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </Fld>
                  <Fld label="Tags">
                    <input
                      value={tags}
                      onChange={(e) => {
                        setTags(e.target.value);
                        touch();
                      }}
                      placeholder="referrals, word of mouth, Lagos"
                      className={fieldClass}
                    />
                  </Fld>
                  <Fld label="Author">
                    {publisher ? (
                      <select
                        value={authorId}
                        onChange={(e) => {
                          setAuthorId(Number(e.target.value));
                          touch();
                        }}
                        className={fieldClass}
                      >
                        {team.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-sm">{author.name}</span>
                    )}
                  </Fld>
                  <AuthorCard
                    key={author.id}
                    person={author}
                    profile={profile}
                    canEdit={author.id === me || publisher}
                    onSaved={(p) => setAuthors((a) => ({ ...a, [String(author.id)]: p }))}
                  />
                  {publisher && (
                    <>
                      <Fld label="Publish">
                        <select value={when} onChange={(e) => setWhen(e.target.value as "now" | "later")} className={fieldClass}>
                          <option value="now">As soon as it&apos;s approved</option>
                          <option value="later">Schedule for a date and time</option>
                        </select>
                      </Fld>
                      {when === "later" && (
                        <Fld label="Date and time (Lagos)">
                          <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={fieldClass} />
                        </Fld>
                      )}
                    </>
                  )}
                  <Fld label="Call to action in this post">
                    <select
                      value={cta}
                      onChange={(e) => {
                        setCta(e.target.value);
                        touch();
                      }}
                      className={fieldClass}
                    >
                      {Object.keys(CTAS).map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </Fld>
                  <Sec title="When the website shows it">
                    <ul className="grid list-disc gap-0.5 pl-5 text-sm">
                      <li>It joins the sitemap Google reads</li>
                      <li>Bing is told straight away, which also feeds Microsoft Copilot</li>
                      <li>The page carries the search code for this template (see the Search tab)</li>
                      <li>It&apos;s added to the {category} topic hub</li>
                      <li>The last-updated date shows on the post</li>
                    </ul>
                    <p className="text-xs text-slate">The website does these once its blog pages read from HQ.</p>
                  </Sec>
                  <Sec title="History">
                    <p className="text-xs text-slate">
                      {post ? `Started ${longDate(new Date(post.createdAt))}${post.createdBy ? ` by ${team.find((m) => m.id === post.createdBy)?.name.split(" ")[0] ?? "someone"}` : ""}.` : "Not saved yet."}
                      {post?.publishedAt && ` First published ${longDate(new Date(post.publishedAt))}.`}
                      {savedAt && ` Saved at ${savedAt}.`}
                    </p>
                  </Sec>
                  {canEdit && (publisher || !live) && (
                    <div className="flex flex-wrap gap-2 border-t border-ink/10 pt-3">
                      {publisher && live && (
                        <button type="button" disabled={pending} onClick={() => save("unpublish")} className={cn(btn.base, btn.plain, btn.sm)}>
                          Take it back to draft
                        </button>
                      )}
                      <button type="button" disabled={pending} onClick={remove_} className={cn(btn.base, btn.plain, btn.sm, "text-[#c42b3c]")}>
                        <Trash2 className="size-3.5" aria-hidden /> {id ? "Delete post" : "Discard"}
                      </button>
                    </div>
                  )}
                </>
              )}

              {tab === "seo" && (
                <>
                  <Score value={scoreOf(seo)} title="Ready for search" lead="Updates as you type." />
                  <Fld label="Main search phrase">
                    <input
                      value={kw}
                      onChange={(e) => {
                        setKw(e.target.value);
                        touch();
                      }}
                      placeholder="referrals"
                      className={fieldClass}
                    />
                  </Fld>
                  <Fld label="Title on Google" count={`${tt.length} / 60`} bad={tt.length > 60}>
                    <input
                      value={tt}
                      onChange={(e) => {
                        setTt(e.target.value);
                        setTtTouched(true);
                        touch();
                      }}
                      className={fieldClass}
                    />
                  </Fld>
                  <Fld label="Description on Google" count={`${md.length} / 160`} bad={md.length > 160}>
                    <textarea
                      value={md}
                      rows={3}
                      onChange={(e) => {
                        setMd(e.target.value);
                        touch();
                      }}
                      placeholder="What a searcher gets from this post, in 120 to 160 characters."
                      className={fieldClass}
                    />
                  </Fld>
                  <Fld label="Web address">
                    <input
                      value={slug}
                      onChange={(e) => {
                        setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-"));
                        setSlugTouched(true);
                        touch();
                      }}
                      className={fieldClass}
                    />
                  </Fld>
                  <div className="rounded-xl border border-ink/15 bg-cream px-3 py-2.5 text-xs">
                    <div className="text-[#1e7a4c]">digitalsavvystudios.com › the-visibility-brief › {slug || "post"}</div>
                    <div className="text-[15px] break-words text-[#1a0dab]">{tt || "Title on Google"}</div>
                    <div>{md.slice(0, 160)}</div>
                  </div>
                  <Checks list={seo} />
                  {status === "published" && post?.stats.clicks !== undefined && (
                    <Sec title="How it's doing">
                      <p className="text-xs text-slate">From Search Console, last 28 days.{post.sample && " Sample figures."}</p>
                      <div className="grid grid-cols-3 gap-1.5 text-center text-[11px] text-slate">
                        {(
                          [
                            [post.stats.clicks, "Clicks"],
                            [post.stats.seen?.toLocaleString("en-GB"), "Seen on Google"],
                            [post.stats.position, "Average position"],
                          ] as const
                        ).map(([v, l]) => (
                          <div key={l} className="rounded-xl bg-paper px-1 py-2">
                            <b className="block font-display text-lg text-ink">{v ?? "·"}</b>
                            {l}
                          </div>
                        ))}
                      </div>
                      {post.stats.queries?.map(([q, c]) => (
                        <div key={q} className="flex justify-between gap-2 border-b border-dashed border-ink/15 pb-1 text-xs">
                          <span>{q}</span>
                          <b>{c} clicks</b>
                        </div>
                      ))}
                    </Sec>
                  )}
                  <details className="grid gap-2 border-t border-ink/10 pt-3">
                    <summary className="cursor-pointer">
                      <b className="font-display">Search code added automatically</b>
                      <span className="block text-xs text-slate">Nobody needs to touch this. The website adds it to the post&apos;s page.</span>
                    </summary>
                    <pre className="mt-2 max-h-64 overflow-auto rounded-xl bg-[#1B1C33] p-2.5 text-[11px] text-aqua">
                      {JSON.stringify(
                        jsonLd(
                          { slug, seo: { kw, title: tt, desc: md }, category, tags, blocks: plain, publishedAt: post?.publishedAt ?? "", updatedAt: post?.updatedAt ?? "" },
                          { name: author.name, title: author.title, profile },
                          today,
                        ),
                        null,
                        2,
                      )}
                    </pre>
                  </details>
                </>
              )}

              {tab === "ans" && (
                <AnswersTab
                  checks={aeo}
                  template={template}
                  blocks={blocks}
                  onAddQuestion={(q) => {
                    addBlock("qa", blocks.length, { q, a: "" });
                    toast("Added as a question block at the end of the post. Answer it in the first sentence.");
                  }}
                  onAddFact={() => {
                    addBlock("fact", blocks.length);
                    toast("Fact block added at the end of the post.");
                  }}
                  canEdit={canEdit}
                />
              )}

              {tab === "links" && (
                <LinksTab
                  text={`${bodyText(plain)} ${title}`}
                  title={title}
                  selfUrl={selfUrl}
                  others={others}
                  links={links}
                  toggleLink={(u) => {
                    setLinks((l) => (l.includes(u) ? l.filter((x) => x !== u) : [...l, u]));
                    touch();
                  }}
                  picks={picks}
                  togglePick={(pid) => {
                    if (picks.includes(pid)) setPicks(picks.filter((x) => x !== pid));
                    else if (picks.length >= 3) return toast("Three is the limit. Untick one first.");
                    else setPicks([...picks, pid]);
                    touch();
                  }}
                />
              )}

              {tab === "team" && <BlogRoles team={team} role={role} />}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

/* ── The page ────────────────────────────────────────────────────────── */

type PaperProps = {
  view: boolean;
  phone: boolean;
  template: TemplateId;
  category: string;
  title: string;
  onTitle: (t: string) => void;
  dek: string;
  onDek: (t: string) => void;
  byline: string;
  authorFirst: string;
  cover: { url?: string; alt?: string };
  onCover: (c: { url?: string; alt?: string }) => void;
  blocks: EBlock[];
  setBlock: (k: string, field: string, value: BlockValue[string]) => void;
  addBlock: (type: BlockType, at: number, init?: BlockValue) => void;
  move: (i: number, d: -1 | 1) => void;
  remove: (k: string) => void;
  focusKey: string | null;
  slash: string | null;
  setSlash: (k: string | null) => void;
  lib: BlockType[];
  upload: (f: File) => Promise<string | null>;
  cta: string;
  picks: Other[];
  today: string;
};

function Paper(p: PaperProps) {
  const [h, line, button] = CTAS[p.cta] ?? CTAS["Free Visibility Session"];
  return (
    <article
      aria-label="Post editor"
      className={cn(
        PAPER,
        "w-full rounded-[18px] border border-[#E3DDD2] bg-[#FAF7F2] shadow-[0_30px_60px_-45px_rgba(27,28,51,.7)]",
        p.phone ? "max-w-[390px] px-4 pt-5 pb-7" : "max-w-[860px] px-[clamp(16px,5vw,64px)] pt-[clamp(18px,4vw,48px)] pb-10",
      )}
    >
      <span className="inline-block rounded-full bg-[#E1E5F4] px-3 py-0.5 text-xs font-semibold text-[#3E4F96]">{p.category}</span>
      <Editable as="h1" value={p.title} onChange={p.onTitle} readOnly={p.view} single ph="Write a headline that answers or promises something" className={cn("mt-2.5 mb-2 font-display leading-[1.1] font-semibold tracking-[-0.02em]", p.phone ? "text-[1.6rem]" : "text-[clamp(1.7rem,3.4vw,2.5rem)]")} />
      {p.template !== "note" && <Editable as="p" value={p.dek} onChange={p.onDek} readOnly={p.view} ph="One sentence under the headline: what will the reader get?" className="text-[1.02rem] text-[#585A72]" />}
      <div className="my-4 flex items-center gap-2.5 text-[13px] text-[#585A72]">
        <i className="size-8 rounded-full bg-[linear-gradient(160deg,#EC1763,#F37826)]" />
        <span>{p.byline}</span>
      </div>
      {p.template !== "note" && (
        <>
          <Pics view={p.view} urls={[p.cover.url ?? ""]} labels={["+ Add a cover image (1200 × 630, WebP)"]} upload={p.upload} onChange={([u]) => p.onCover({ ...p.cover, url: u })} tall />
          {!p.view && <AltRow value={p.cover.alt ?? ""} onChange={(alt) => p.onCover({ ...p.cover, alt })} />}
        </>
      )}

      <div className="mt-5 grid gap-3.5">
        {p.blocks.map((b, i) => (
          <div key={b.k} className="group relative">
            {!p.view && (
              <>
                <span className="absolute -top-4 -left-0.5 hidden text-[10px] font-semibold tracking-[0.02em] text-[#9a9cad] group-focus-within:block group-hover:block">{LIB[b.type].n}</span>
                <div className="absolute -top-3 -right-1.5 z-[3] hidden gap-1 rounded-lg bg-[#1B1C33] p-0.5 group-focus-within:flex group-hover:flex">
                  {(
                    [
                      [ArrowUp, "Move up", () => p.move(i, -1)],
                      [ArrowDown, "Move down", () => p.move(i, 1)],
                      [X, "Delete block", () => p.remove(b.k)],
                    ] as const
                  ).map(([Icon, label, fn]) => (
                    <button key={label} type="button" aria-label={label} onClick={fn} className="grid h-6 w-7 place-items-center rounded-md text-white hover:bg-white/15">
                      <Icon className="size-3.5" aria-hidden />
                    </button>
                  ))}
                </div>
              </>
            )}
            <BlockView b={b} i={i} {...p} />
            {p.slash === b.k && !p.view && (
              <SlashMenu
                lib={p.lib}
                onPick={(type) => {
                  p.setSlash(null);
                  p.remove(b.k);
                  p.addBlock(type, i);
                }}
                onClose={() => p.setSlash(null)}
              />
            )}
          </div>
        ))}
      </div>

      {!p.view && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-[#585A72]">
            <span>Add a block:</span>
            {p.lib.map((k) => (
              <button key={k} type="button" onClick={() => p.addBlock(k, p.blocks.length)} className="min-h-9 rounded-full border-[1.5px] border-dashed border-[#CFC8BB] px-3.5 font-medium text-[#1B1C33]">
                + {LIB[k].n}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-[#9a9cad]">Tip: type &quot;/&quot; in an empty paragraph to see every block.</p>
        </>
      )}

      <div className="mt-6 grid gap-2.5 border-t border-[#E3DDD2] pt-4">
        {!p.view && <span className="text-xs text-[#9a9cad]">Added automatically to every post</span>}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#1B1C33] px-4 py-3.5 text-white">
          <div>
            <b className="font-display text-[1.05rem] font-semibold">{h}</b>
            <div>{line}</div>
          </div>
          <span className="rounded-full bg-pink px-3.5 py-1.5 text-sm font-semibold">{button}</span>
        </div>
        <b className="font-display font-semibold">Suggested reads</b>
        <div className={cn("grid gap-2", p.phone ? "grid-cols-1" : "grid-cols-3")}>
          {[0, 1, 2].map((j) =>
            p.picks[j] ? (
              <div key={j} className="overflow-hidden rounded-[10px] border border-[#E3DDD2] bg-white text-[13px] font-semibold">
                <i className="block h-9 bg-aqua" />
                <p className="px-2 py-1.5">{p.picks[j].title}</p>
              </div>
            ) : (
              <div key={j} className="grid min-h-20 place-items-center rounded-[10px] border border-dashed border-[#E3DDD2] text-[13px] text-[#9a9cad]">
                Filled from the same category
              </div>
            ),
          )}
        </div>
        <div className="flex justify-between text-sm font-semibold">
          <span>‹ Previous post</span>
          <span>Next post ›</span>
        </div>
      </div>
    </article>
  );
}

const box = "rounded-xl px-4 py-3.5";

function BlockView({ b, view, setBlock, addBlock, setSlash, upload, authorFirst, today, phone, blocks, focusKey }: PaperProps & { b: EBlock; i: number }) {
  const v = b.v;
  const s = (k: string) => String(v[k] ?? "");
  const ed = (k: string, ph: string, className = "", as: string = "div", extra: Partial<EditableProps> = {}) => (
    <Editable as={as} value={s(k)} onChange={(t) => setBlock(b.k, k, t)} readOnly={view} ph={ph} className={className} focus={focusKey === b.k && extra.first} {...extra} />
  );
  const i = blocks.findIndex((x) => x.k === b.k);
  const pics = (n: number, labels?: string[], small = false) => (
    <Pics view={view} urls={Array.from({ length: n }, (_, j) => (v.imgs ?? [])[j] ?? "")} labels={labels} upload={upload} onChange={(urls) => setBlock(b.k, "imgs", urls)} small={small} phone={phone} />
  );
  const imgFoot = (capPh = "Caption") => (
    <>
      {ed("cap", capPh, "px-1 text-[13px] text-[#585A72]")}
      {!view && <AltRow value={s("alt")} onChange={(t) => setBlock(b.k, "alt", t)} />}
    </>
  );
  switch (b.type) {
    case "p":
      return ed("t", "Start writing, or type / for a block", cn("px-1 py-0.5 text-base leading-[1.7]", v.drop && "first-letter:float-left first-letter:pt-1.5 first-letter:pr-2 first-letter:font-display first-letter:text-[3.2rem] first-letter:leading-[.8] first-letter:font-semibold first-letter:text-pink"), "p", {
        first: true,
        onKeyDown: (e) => {
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            addBlock("p", i + 1);
          }
        },
        onText: (t) => setSlash(t.trim() === "/" ? b.k : null),
      });
    case "h2":
      return ed("t", "Section heading", "px-1 py-0.5 font-display text-[1.35rem] leading-tight font-semibold", "h2", { first: true, single: true });
    case "take":
      return (
        <div className={cn(box, "bg-aqua")}>
          <b className="mb-1.5 block font-display font-semibold">Key takeaways</b>
          {ed("t", "One takeaway per line", "whitespace-pre-line", "div", { first: true })}
        </div>
      );
    case "img":
      return (
        <div className="grid gap-1.5">
          {pics(1)}
          {imgFoot()}
        </div>
      );
    case "pair":
      return (
        <div className="grid gap-1.5">
          {pics(2, undefined, true)}
          {imgFoot()}
        </div>
      );
    case "ba":
      return (
        <div className="grid gap-1.5">
          {pics(2, ["Before\n+ Image", "After\n+ Image"], true)}
          {imgFoot()}
        </div>
      );
    case "gallery":
      return (
        <div className="grid gap-1.5">
          {pics(3, undefined, true)}
          {imgFoot("Credit line")}
        </div>
      );
    case "quote":
      return ed("t", "A line worth repeating", "border-l-4 border-pink px-3 py-0.5 font-display text-[1.25rem] leading-snug font-medium italic", "div", { first: true });
    case "cta":
      return (
        <div className={cn(box, "flex flex-wrap items-center justify-between gap-3 bg-[#1B1C33] text-white")}>
          <div>
            {ed("h", "Heading", "font-display text-[1.05rem] font-semibold", "b", { first: true })}
            {ed("s", "One line")}
          </div>
          {ed("b", "Button", "rounded-full bg-pink px-3.5 py-1.5 text-sm font-semibold", "span")}
        </div>
      );
    case "short":
      return (
        <div className={cn(box, "bg-[#1B1C33] text-white")}>
          <small className="block text-xs font-semibold text-lime">The short answer</small>
          {ed("t", "Answer the question in under 50 words", "font-display text-[1.15rem] leading-snug font-medium", "div", { first: true })}
        </div>
      );
    case "qa": {
      const ok = answeredUpFront(v.a);
      return (
        <div className="grid gap-1.5 border-t border-[#E3DDD2] pt-3">
          {ed("q", "Type the question readers ask", "font-display text-[1.2rem] leading-snug font-semibold", "h2", { first: true, single: true })}
          {ed("a", "Answer it plainly, as if talking to a founder", "border-l-[3px] border-aqua px-3 py-0.5 leading-[1.7]")}
          {!view && (
            <span className={cn("justify-self-start rounded-full px-2.5 py-0.5 text-[11px] font-semibold", ok ? "bg-[#D7F0DF] text-[#1F5C36]" : "bg-[#FBD2BB]")}>
              {!s("a").trim() ? "Answer this question" : ok ? "✓ Answered in the first sentence" : "Answer it in the first sentence (under 50 words)"}
            </span>
          )}
        </div>
      );
    }
    case "glance":
      return (
        <div className={cn("grid rounded-[10px] border border-[#E3DDD2] bg-white text-center text-xs text-[#585A72]", phone ? "grid-cols-2" : "grid-cols-4")}>
          {(
            [
              ["a", "Industry"],
              ["b", "Timeline"],
              ["c", "Channels"],
              ["d", "Result"],
            ] as const
          ).map(([k, l], j) => (
            <div key={k} className={cn("px-1 py-2", j && "border-l border-[#E3DDD2]")}>
              {ed(k, l, "font-display text-[.98rem] font-semibold text-[#1B1C33]", "b", { first: j === 0 })}
              {l}
            </div>
          ))}
        </div>
      );
    case "chart": {
      const nums = s("vals")
        .split(",")
        .map((x) => parseFloat(x))
        .filter((x) => !Number.isNaN(x));
      const mx = Math.max(1, ...nums);
      return (
        <div className="rounded-xl border border-[#E3DDD2] bg-white p-3">
          {ed("h", "Chart title", "font-semibold", "b", { first: true })}
          <div className="mt-2 flex h-[90px] items-end gap-2">
            {nums.map((n, j) => (
              <i key={j} className={cn("flex-1 rounded-t-md", j === nums.length - 1 ? "bg-pink" : "bg-aqua")} style={{ height: `${(n / mx) * 100}%` }} />
            ))}
          </div>
          {!view && <input value={s("vals")} onChange={(e) => setBlock(b.k, "vals", e.target.value)} aria-label="Chart numbers, separated by commas" className="mt-2 w-full rounded-md border border-[#E3DDD2] bg-white px-2 py-1 text-[13px]" />}
        </div>
      );
    }
    case "video":
      return (
        <div className="grid gap-1.5">
          <div className="grid h-36 place-items-center rounded-xl bg-[#1B1C33] px-3 text-center text-sm break-all text-white">{s("u") ? `▶ ${s("u")}` : "▶ Paste a YouTube or Instagram link below"}</div>
          {!view && (
            <label className="flex items-center gap-1.5 text-xs text-[#585A72]">
              <span>Link</span>
              <input value={s("u")} onChange={(e) => setBlock(b.k, "u", e.target.value)} placeholder="https://" className="min-h-8 flex-1 rounded-md border border-[#E3DDD2] bg-white px-2 text-[13px] text-[#1B1C33]" />
            </label>
          )}
        </div>
      );
    case "steal":
      return (
        <div className={cn(box, "bg-lime")}>
          <b className="mb-1.5 block font-display font-semibold">What you can steal</b>
          {ed("t", "One lesson per line", "whitespace-pre-line", "div", { first: true })}
        </div>
      );
    case "sources":
      return (
        <div className="border-t border-[#E3DDD2] pt-2 text-sm text-[#585A72]">
          Sources: {ed("t", "Publication, date", "inline", "span", { first: true })}
        </div>
      );
    case "step": {
      const n = blocks.slice(0, i + 1).filter((x) => x.type === "step").length;
      return (
        <div className="grid grid-cols-[38px_minmax(0,1fr)] gap-3 rounded-xl border border-[#E3DDD2] bg-white p-3.5">
          <span className="grid size-[34px] place-items-center rounded-full bg-pink font-display font-semibold text-white">{n}</span>
          <div>
            {ed("h", "Step title", "font-display text-[1.05rem] font-semibold", "div", { first: true })}
            {ed("w", "Why this step matters", "text-sm text-[#585A72]")}
            {ed("ck", "Checklist, one item per line", "text-[15px] whitespace-pre-line")}
            {(!view || s("tool")) && ed("tool", "Tool or template (optional)", "mt-1.5 rounded-lg bg-[#FBD2BB] px-2.5 py-1.5 text-[13px]")}
          </div>
        </div>
      );
    }
    case "memo":
      return (
        <div className="flex items-end justify-between border-b-[1.5px] border-[#1B1C33] pb-2 text-[13px]">
          <b className="font-display text-[1.05rem] font-semibold italic">A note from {authorFirst}</b>
          <span className="text-right">
            Note No. {ed("n", "000", "inline font-display font-semibold", "em", { first: true })}
            <br />
            {new Date(`${today}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC" })}
          </span>
        </div>
      );
    case "audio":
      return (
        <div className="flex items-center gap-2.5 rounded-full border border-dashed border-[#CFC8BB] bg-white px-3.5 py-2 text-[13px] text-[#585A72]">
          <i className="size-7 flex-none rounded-full bg-pink" />
          Voice recording of this note (coming later)
        </div>
      );
    case "margin":
      return ed("t", "A short aside in your voice", "px-1 py-0.5 font-display text-[1.05rem] text-pink italic", "div", { first: true });
    case "qcard":
      return (
        <div className="max-w-[420px] rounded-[14px] bg-pink p-4.5 font-display text-[1.25rem] leading-tight font-semibold text-white italic">
          {ed("t", "The line people will share", "", "div", { first: true })}
        </div>
      );
    case "week":
      return (
        <div className={cn(box, "bg-lime")}>
          <b className="mb-1.5 block font-display font-semibold">The one thing to do this week</b>
          {ed("t", "One action", "", "div", { first: true })}
        </div>
      );
    case "fact":
      return (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3.5 rounded-xl border border-l-[5px] border-[#E3DDD2] border-l-sky bg-white px-3.5 py-3">
          {ed("fig", "0%", "min-w-[60px] font-display text-[1.8rem] leading-none font-semibold text-[#3E4F96]", "div", { first: true })}
          <div>
            {ed("claim", "What the number shows, in one sentence")}
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#585A72]">
              Source: {ed("src", "Publication, date", "inline", "span")} · Checked
              {view ? (
                <span>{s("date") || "·"}</span>
              ) : (
                <input type="date" value={s("date")} onChange={(e) => setBlock(b.k, "date", e.target.value)} aria-label="Date checked" className="rounded-md border border-[#E3DDD2] bg-white px-1.5 py-0.5 text-xs" />
              )}
            </div>
          </div>
        </div>
      );
  }
}

/* ── Editable text ───────────────────────────────────────────────────── */

type EditableProps = {
  as?: string;
  value: string;
  onChange: (t: string) => void;
  ph: string;
  className?: string;
  readOnly?: boolean;
  single?: boolean;
  focus?: boolean;
  first?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLElement>) => void;
  onText?: (t: string) => void;
};

/** Text typed straight onto the page. The DOM owns the caret; React only writes when the value changes from outside. */
function Editable({ as = "div", value, onChange, ph, className, readOnly, single, focus, onKeyDown, onText }: EditableProps) {
  const ref = useRef<HTMLElement>(null);
  // the first value is rendered (so it's there before the page wakes up); later ones are written in
  const [initial] = useState(value);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.innerText !== value) el.innerText = value;
  }, [value]);
  useEffect(() => {
    const el = ref.current;
    if (!focus || !el) return;
    el.focus();
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(r);
  }, [focus]);
  const Tag = as as "div";
  return (
    <Tag
      ref={ref as React.RefObject<HTMLDivElement>}
      contentEditable={!readOnly}
      suppressContentEditableWarning
      data-ph={readOnly ? "" : ph}
      aria-label={readOnly ? undefined : ph}
      role={readOnly ? undefined : "textbox"}
      aria-multiline={readOnly || single ? undefined : true}
      className={cn("rounded-md outline-none transition-colors empty:before:text-[#9a9cad] empty:before:content-[attr(data-ph)]", !readOnly && "hover:bg-aqua/35 focus:bg-aqua/55", className)}
      onInput={(e) => {
        const el = e.currentTarget;
        let t = el.innerText;
        if (t === "\n" || t === "") {
          el.innerHTML = "";
          t = "";
        }
        onChange(t);
        onText?.(t);
      }}
      onKeyDown={(e) => {
        if (single && e.key === "Enter") e.preventDefault();
        onKeyDown?.(e);
      }}
      // paste as plain text, so nothing brings its own fonts or links onto the page
      onPaste={(e) => {
        e.preventDefault();
        const t = e.clipboardData.getData("text/plain");
        document.execCommand("insertText", false, single ? t.replace(/\s*\n\s*/g, " ") : t);
      }}
    >
      {initial}
    </Tag>
  );
}

/* ── Pictures ────────────────────────────────────────────────────────── */

function Pics({ view, urls, labels, upload, onChange, small, tall, phone }: { view: boolean; urls: string[]; labels?: string[]; upload: (f: File) => Promise<string | null>; onChange: (urls: string[]) => void; small?: boolean; tall?: boolean; phone?: boolean }) {
  const [busy, setBusy] = useState(-1);
  const pick = (j: number) => {
    if (view) return;
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = "image/png,image/jpeg,image/webp,image/gif";
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      setBusy(j);
      const url = await upload(f);
      setBusy(-1);
      if (url) onChange(urls.map((u, x) => (x === j ? url : u)));
    };
    inp.click();
  };
  return (
    <div className={cn("grid gap-2.5", urls.length === 2 && "grid-cols-2", urls.length === 3 && (phone ? "grid-cols-1" : "grid-cols-3"))}>
      {urls.map((u, j) =>
        u ? (
          <div key={j} className="group/pic relative">
            {/* eslint-disable-next-line @next/next/no-img-element -- pictures live on UploadThing */}
            <img src={u} alt="" className={cn("w-full rounded-xl object-cover", tall ? "h-[clamp(140px,22vw,220px)]" : small ? "h-28" : "h-40")} />
            {!view && (
              <button type="button" onClick={() => pick(j)} className="absolute right-2 bottom-2 hidden rounded-full bg-white/90 px-2.5 py-1 text-xs font-semibold group-hover/pic:block">
                Replace
              </button>
            )}
          </div>
        ) : (
          <button
            key={j}
            type="button"
            disabled={view}
            onClick={() => pick(j)}
            className={cn(
              "grid place-items-center rounded-xl px-2 text-center text-[13px] whitespace-pre-line text-[#585A72]",
              view ? "bg-[linear-gradient(135deg,#F9C5D8,#CEEAEE)] text-transparent" : "border-2 border-dashed border-[#CFC8BB] bg-[repeating-linear-gradient(135deg,#F3EEE5_0_12px,#FAF7F2_12px_24px)]",
              tall ? "h-[clamp(140px,22vw,220px)]" : small ? "h-28" : "h-40",
            )}
          >
            {busy === j ? "Uploading…" : (labels?.[j] ?? "+ Add image")}
          </button>
        ),
      )}
    </div>
  );
}

function AltRow({ value, onChange }: { value: string; onChange: (t: string) => void }) {
  return (
    <label className="mt-1 flex items-center gap-1.5 text-xs text-[#585A72]">
      <span>Alt text</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Describe the image for someone who can't see it"
        className={cn("min-h-8 flex-1 rounded-md border bg-white px-2 text-[13px] text-[#1B1C33]", value.trim() ? "border-[#E3DDD2]" : "border-pink")}
      />
    </label>
  );
}

/* ── Slash menu ──────────────────────────────────────────────────────── */

function SlashMenu({ lib, onPick, onClose }: { lib: BlockType[]; onPick: (t: BlockType) => void; onClose: () => void }) {
  const keys = useMemo(() => [...new Set([...lib, ...(Object.keys(LIB) as BlockType[]).filter((k) => !["memo", "audio"].includes(k))])], [lib]);
  const [on, setOn] = useState(0);
  const onRef = useRef(0);
  useEffect(() => {
    onRef.current = on;
  }, [on]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setOn((x) => (x + (e.key === "ArrowDown" ? 1 : -1) + keys.length) % keys.length);
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        onPick(keys[onRef.current]);
      } else if (e.key === "Escape") onClose();
    };
    const click = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    addEventListener("keydown", key, true);
    addEventListener("mousedown", click);
    return () => {
      removeEventListener("keydown", key, true);
      removeEventListener("mousedown", click);
    };
  }, [keys, onPick, onClose]);
  useEffect(() => {
    ref.current?.querySelector(`[data-i="${on}"]`)?.scrollIntoView({ block: "nearest" });
  }, [on]);
  return (
    <div ref={ref} role="listbox" aria-label="Blocks" className="absolute top-full left-0 z-30 mt-1 max-h-[300px] w-[260px] overflow-auto rounded-xl border border-[#E3DDD2] bg-white p-1.5 shadow-[0_20px_40px_-20px_rgba(27,28,51,.5)]">
      {keys.map((k, j) => (
        <button
          key={k}
          type="button"
          role="option"
          aria-selected={on === j}
          data-i={j}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(k)}
          className={cn("flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm", on === j ? "bg-aqua" : "hover:bg-aqua")}
        >
          <i className="grid size-[26px] flex-none place-items-center rounded-[7px] bg-[#F3EEE5] text-xs font-semibold not-italic">{LIB[k].k}</i>
          <span>
            {LIB[k].n}
            <small className="block text-xs text-[#585A72]">
              {LIB[k].d}
              {lib.includes(k) ? "" : " · from another template"}
            </small>
          </span>
        </button>
      ))}
    </div>
  );
}

/* ── Side panel parts ────────────────────────────────────────────────── */

function Fld({ label, count, bad, children }: { label: string; count?: string; bad?: boolean; children: React.ReactNode }) {
  return (
    <label className="grid gap-1">
      <span className="flex justify-between text-xs font-bold tracking-[0.04em] text-slate">
        {label}
        {count && <em className={cn("not-italic", bad && "text-[#c42b3c]")}>{count}</em>}
      </span>
      {children}
    </label>
  );
}

function Sec({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-2 border-t border-ink/10 pt-3">
      <b className="font-display text-[15px] font-semibold">{title}</b>
      {children}
    </div>
  );
}

function Score({ value, title, lead }: { value: number; title: string; lead: string }) {
  return (
    <div className="flex items-center gap-3.5">
      <div className="grid size-16 flex-none place-items-center rounded-full" style={{ background: `conic-gradient(#1F7A45 ${value}%, #E3DDD2 0)` }}>
        <span className="grid size-[52px] place-items-center rounded-full bg-white font-display text-lg font-semibold">{value}</span>
      </div>
      <div>
        <b className="font-display">{title}</b>
        <p className="text-xs text-slate">{lead}</p>
      </div>
    </div>
  );
}

function Checks({ list }: { list: Check[] }) {
  return (
    <ul className="grid gap-1.5 text-sm">
      {list.map((c) => (
        <li key={c.label} className="grid grid-cols-[20px_minmax(0,1fr)] gap-1.5">
          <span aria-hidden className={cn("font-bold", c.ok ? "text-[#1e7a4c]" : "text-[#c42b3c]")}>
            {c.ok ? "✓" : "✕"}
          </span>
          <span>
            <span className="sr-only">{c.ok ? "Done: " : "To do: "}</span>
            {c.label}
            {c.note && <small className="block text-xs text-slate">{c.note}</small>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function AuthorCard({ person, profile, canEdit, onSaved }: { person: { id: number; name: string }; profile?: AuthorProfile; canEdit: boolean; onSaved: (p: AuthorProfile) => void }) {
  const toast = useToast();
  const [pending, start] = useTransition();
  const [p, setP] = useState<AuthorProfile>(profile ?? {});
  const done = profileDone(p);
  const first = person.name.split(" ")[0];
  return (
    <div className="grid gap-1.5 rounded-xl border border-ink/15 px-3 py-2.5 text-sm">
      <span className="flex items-center justify-between gap-2">
        <b>Author page</b>
        <span className="text-xs text-slate">{done} of 3</span>
      </span>
      <span className="block h-1.5 overflow-hidden rounded-full bg-paper">
        <i className="block h-full bg-[#1F7A45]" style={{ width: `${(done / 3) * 100}%` }} />
      </span>
      <span className="text-xs break-all text-slate">
        {BLOG_BASE.replace("https://", "")}
        {BLOG_PATH}/authors/{authorSlug(person.name)}
      </span>
      {canEdit && (
        <details open={done < 3}>
          <summary className="cursor-pointer text-xs text-slate">Edit {first}&apos;s profile</summary>
          <form
            className="mt-1.5 grid gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const r = await saveAuthorProfile(person.id, p);
                toast(r.ok ? (r.message ?? "Saved") : r.error);
                if (r.ok) onSaved(p);
              });
            }}
          >
            <textarea value={p.bio ?? ""} onChange={(e) => setP({ ...p, bio: e.target.value })} rows={2} placeholder="Short bio: who they are and what they write about" aria-label="Short bio" className={fieldClass} />
            <input value={p.cred ?? ""} onChange={(e) => setP({ ...p, cred: e.target.value })} placeholder="Credentials: qualifications, years of experience" aria-label="Credentials" className={fieldClass} />
            <input value={p.links ?? ""} onChange={(e) => setP({ ...p, links: e.target.value })} placeholder="Profile links: LinkedIn, Instagram" aria-label="Profile links" className={fieldClass} />
            <button type="submit" disabled={pending} className={cn(btn.base, btn.plain, btn.sm, "justify-self-start")}>
              Save profile
            </button>
          </form>
        </details>
      )}
    </div>
  );
}

function AnswersTab({ checks, template, blocks, onAddQuestion, onAddFact, canEdit }: { checks: Check[]; template: TemplateId; blocks: EBlock[]; onAddQuestion: (q: string) => void; onAddFact: () => void; canEdit: boolean }) {
  const cl = clarity(blocks);
  const asked = new Set(blocks.filter((b) => b.type === "qa").map((b) => String(b.v.q ?? "").trim()));
  const facts = blocks.filter((b) => b.type === "fact");
  return (
    <>
      <Score value={scoreOf(checks)} title="Ready for AI answers" lead="How easily ChatGPT, Perplexity, Copilot and Google's AI Overviews can quote this post." />
      <Checks list={checks} />
      <Sec title="Questions people ask">
        <p className="text-xs text-slate">Common questions for this kind of post. Add one and it becomes a question block.</p>
        {QUESTIONS[template].map((q) => (
          <div key={q} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-ink/15 px-2.5 py-2 text-sm">
            <span>{q}</span>
            <button type="button" disabled={!canEdit || asked.has(q)} onClick={() => onAddQuestion(q)} className={cn("min-h-8 rounded-full border-[1.5px] px-3 text-xs font-semibold", asked.has(q) ? "border-lime bg-lime" : "border-ink/15 bg-paper")}>
              {asked.has(q) ? "Added" : "+ Add"}
            </button>
          </div>
        ))}
      </Sec>
      <Sec title="Clarity">
        <p className="text-xs text-slate">Plain, short sentences get quoted more.</p>
        <div className="grid gap-1 text-sm">
          <span>
            <b>{cl.score}</b> of 100 · average sentence {cl.avg} words · {cl.long.length} long sentence{cl.long.length === 1 ? "" : "s"}
          </span>
          {cl.long.slice(0, 2).map((s) => (
            <q key={s} className="block border-l-[3px] border-peach pl-2 text-xs text-slate [quotes:none]">
              {s.slice(0, 90)}
              {s.length > 90 ? "…" : ""}
            </q>
          ))}
          {cl.long.length > 0 && <span className="text-xs text-slate">Split anything over 25 words.</span>}
          <span>
            {cl.jargon.length ? (
              <>
                Words to swap for plain ones:{" "}
                {cl.jargon.map((j) => (
                  <span key={j} className="mr-0.5 inline-block rounded-md bg-peach px-1.5 text-xs">
                    {j}
                  </span>
                ))}
              </>
            ) : (
              "No jargon found."
            )}
          </span>
        </div>
      </Sec>
      <Sec title="Facts in this post">
        <p className="text-xs text-slate">Every number needs a source and the date it was checked.</p>
        {facts.length ? (
          facts.map((b) => {
            const ok = String(b.v.src ?? "").trim() && b.v.date;
            return (
              <div key={b.k} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-ink/15 px-2.5 py-2 text-sm">
                <span>
                  <b>{String(b.v.fig ?? "") || "No figure yet"}</b>
                  <small className="block text-xs text-slate">
                    {String(b.v.src ?? "").trim() || "Needs a source"} · {b.v.date ? `checked ${b.v.date}` : "needs a checked date"}
                  </small>
                </span>
                <Pill tone={ok ? "lime" : "plain"}>{ok ? "Ready" : "Fix"}</Pill>
              </div>
            );
          })
        ) : (
          <p className="text-xs text-slate">No facts yet.</p>
        )}
        {canEdit && (
          <button type="button" onClick={onAddFact} className="min-h-8 justify-self-start rounded-full border-[1.5px] border-ink/15 bg-paper px-3 text-xs font-semibold">
            + Add a fact block
          </button>
        )}
      </Sec>
    </>
  );
}

function LinksTab({ text, title, selfUrl, others, links, toggleLink, picks, togglePick }: { text: string; title: string; selfUrl: string; others: Other[]; links: string[]; toggleLink: (u: string) => void; picks: string[]; togglePick: (id: string) => void }) {
  const targets: LinkTarget[] = [...SITE_PAGES, ...others.filter((o) => o.live && o.kw.trim()).map((o) => ({ p: o.kw, t: o.title, u: o.url, k: "Post" as const }))];
  const own = title.trim().toLowerCase();
  const sug = linkSuggestions(text, targets, selfUrl).filter((x) => !own.startsWith(x.t.toLowerCase().replace(/\?$/, "")));
  const orphans = others.filter((o) => o.live && o.linksIn === 0 && o.url !== selfUrl);
  const linkBtn = (u: string) => (
    <button type="button" onClick={() => toggleLink(u)} className={cn("min-h-8 rounded-full border-[1.5px] px-3 text-xs font-semibold whitespace-nowrap", links.includes(u) ? "border-lime bg-lime" : "border-ink/15 bg-paper")}>
      {links.includes(u) ? "Linked" : "Link"}
    </button>
  );
  return (
    <>
      <Sec title="Link to your own pages">
        <p className="text-xs text-slate">Suggested from words already in this post. Aim for at least two.</p>
        {sug.length ? (
          sug.map((x) => (
            <div key={x.u} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-ink/15 px-2.5 py-2 text-sm">
              <span>
                &quot;{x.p}&quot; → {x.t}
                <small className="block text-xs break-all text-slate">
                  {x.k} · {x.u}
                </small>
              </span>
              {linkBtn(x.u)}
            </div>
          ))
        ) : (
          <p className="text-xs text-slate">Keep writing: suggestions appear as you mention your services and topics.</p>
        )}
      </Sec>
      <Sec title="Pages nothing links to yet">
        <p className="text-xs text-slate">If one fits this post, link to it so readers and Google can find it.</p>
        {orphans.length ? (
          orphans.map((o) => (
            <div key={o.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl border border-ink/15 px-2.5 py-2 text-sm">
              <span>
                {o.title}
                <small className="block text-xs text-slate">Post · 0 links in</small>
              </span>
              {linkBtn(o.url)}
            </div>
          ))
        ) : (
          <p className="text-xs text-slate">Every published post has at least one link in.</p>
        )}
      </Sec>
      <Sec title="Suggested reads">
        <p className="text-xs text-slate">Pick three to show at the end. Leave it empty and the website fills it from the same category.</p>
        <div className="grid gap-2">
          {others.map((o) => (
            <label key={o.id} className="grid min-h-12 cursor-pointer grid-cols-[20px_minmax(0,1fr)] items-center gap-2 rounded-xl border border-ink/15 px-2.5 py-2 text-sm">
              <input type="checkbox" checked={picks.includes(o.id)} onChange={() => togglePick(o.id)} className="size-[18px] accent-pink" />
              <span>
                {o.title}
                <small className="block text-xs text-slate">
                  {o.category}
                  {!o.live && " · not live yet"}
                </small>
              </span>
            </label>
          ))}
          {!others.length && <p className="text-xs text-slate">No other posts yet.</p>}
        </div>
      </Sec>
    </>
  );
}
