/* eslint-disable @next/next/no-img-element -- cover pictures live on UploadThing at sizes HQ doesn't record */
import Link from "next/link";
import { AnnouncementBar, SiteHeader } from "@/components/landing/site-header";
import { SiteFooter } from "@/components/landing/site-footer";
import { type Post, authorUrl, formatDate, hubUrl, liveDate, postUrl, readMins } from "@/lib/blog/model";
import { cn } from "@/lib/utils";

/** The site's header and footer around a blog page. */
export function BlogShell({ children }: { children: React.ReactNode }) {
  return (
    <>
      <div id="top" className="relative overflow-hidden bg-[linear-gradient(180deg,rgba(206,234,238,0.95)_0%,rgba(206,234,238,0.5)_40%,rgba(255,248,242,0)_100%)] bg-[length:100%_520px] bg-no-repeat">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-[520px] bg-[linear-gradient(rgba(33,33,33,0.06)_1px,transparent_1px),linear-gradient(90deg,rgba(33,33,33,0.06)_1px,transparent_1px)] bg-[size:28px_28px] [mask-image:linear-gradient(180deg,#000_40%,transparent)]"
        />
        <AnnouncementBar />
        <SiteHeader />
        <div className="relative">{children}</div>
      </div>
      <SiteFooter />
    </>
  );
}

/** The colour each HQ template is known by. */
const TEMPLATE_TONE: Record<string, string> = {
  brief: "bg-aqua",
  showcase: "bg-lime",
  answer: "bg-peach",
  playbook: "bg-pink-tint",
  note: "bg-[#dce1f3]",
};

export function CategoryChip({ category, link = true, className }: { category: string; link?: boolean; className?: string }) {
  const cls = cn("inline-block rounded-full border-2 border-ink bg-white px-3 py-0.5 text-[11px] font-semibold tracking-[0.12em] uppercase", className);
  return link ? (
    <Link href={hubUrl(category)} className={cn(cls, "hover:bg-lime")}>
      {category}
    </Link>
  ) : (
    <span className={cls}>{category}</span>
  );
}

/** "3 December 2026 · 4 min read" */
export function PostMeta({ post, className }: { post: Post; className?: string }) {
  return (
    <p className={cn("text-[13px] text-slate", className)}>
      <time dateTime={liveDate(post)}>{formatDate(liveDate(post))}</time> · {readMins(post)} min read
    </p>
  );
}

export function Initials({ name, className }: { name: string; className?: string }) {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  return (
    <span aria-hidden className={cn("grid size-10 shrink-0 place-items-center rounded-full border-2 border-ink bg-[linear-gradient(160deg,#ec1763,#f37826)] font-display text-[15px] font-bold text-white", className)}>
      {letters || "D"}
    </span>
  );
}

export function AuthorLink({ post, className }: { post: Post; className?: string }) {
  return (
    <Link href={authorUrl(post.author.name)} className={cn("font-semibold underline-offset-2 hover:underline", className)}>
      {post.author.name}
    </Link>
  );
}

/** A post in a list: cover, category, headline, standfirst and when it went out. */
export function PostCard({ post, featured = false, headingLevel = "h2" }: { post: Post; featured?: boolean; headingLevel?: "h2" | "h3" }) {
  const H = headingLevel;
  return (
    <article className={cn("group relative grid overflow-hidden rounded-3xl border-2 border-ink bg-white shadow-hard transition-transform hover:-translate-y-0.5", featured && "lg:grid-cols-[1.15fr_1fr]")}>
      {post.cover.url ? (
        <img src={post.cover.url} alt={post.cover.alt ?? ""} loading={featured ? "eager" : "lazy"} decoding="async" className={cn("w-full border-b-2 border-ink object-cover", featured ? "aspect-[16/9] lg:h-full lg:border-r-2 lg:border-b-0" : "aspect-[16/9]")} />
      ) : (
        <div aria-hidden className={cn("relative grid aspect-[16/9] place-items-center overflow-hidden border-b-2 border-ink", TEMPLATE_TONE[post.template] ?? "bg-aqua", featured && "lg:aspect-auto lg:h-full lg:border-r-2 lg:border-b-0")}>
          <span className="px-6 text-center font-display text-[22px] leading-tight font-bold opacity-80 lg:text-[28px]">{post.category}</span>
        </div>
      )}
      <div className={cn("grid content-start gap-2.5 p-5", featured && "lg:p-8")}>
        <CategoryChip category={post.category} link={false} className="justify-self-start" />
        <H className={cn("leading-[1.15] font-bold tracking-[-0.02em]", featured ? "text-[26px] lg:text-[38px]" : "text-[21px]")}>
          <Link href={postUrl(post.slug)} className="after:absolute after:inset-0 hover:text-pink">
            {post.title}
          </Link>
        </H>
        {post.dek && <p className={cn("leading-[1.55] text-slate", featured ? "text-[16px] lg:text-[18px]" : "text-[15px]")}>{post.dek}</p>}
        <p className="mt-1 text-[13px] text-slate">
          <span className="font-semibold text-ink">{post.author.name}</span> · <time dateTime={liveDate(post)}>{formatDate(liveDate(post))}</time> · {readMins(post)} min read
        </p>
      </div>
    </article>
  );
}

export function PostGrid({ posts, headingLevel }: { posts: Post[]; headingLevel?: "h2" | "h3" }) {
  return (
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {posts.map((p) => (
        <PostCard key={p.id} post={p} headingLevel={headingLevel} />
      ))}
    </div>
  );
}
