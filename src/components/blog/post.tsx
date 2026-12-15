/* eslint-disable @next/next/no-img-element -- cover pictures live on UploadThing at sizes HQ doesn't record */
import Link from "next/link";
import { Blocks } from "@/components/blog/blocks";
import { AuthorLink, BlogShell, CategoryChip, Initials, PostGrid } from "@/components/blog/ui";
import {
  type AuthorProfile,
  BLOG_NAME,
  BLOG_PATH,
  type Post,
  authorUrl,
  ctaOf,
  formatDate,
  headingIds,
  hubUrl,
  jsonLd,
  linkedPosts,
  liveDate,
  neighbours,
  postUrl,
  profileLinks,
  readMins,
  sameDay,
  scriptJson,
  suggestedReads,
} from "@/lib/blog/model";

/** One post's page: the post, its call to action, the author and what to read next. */
export function PostView({ post, live, profile }: { post: Post; live: Post[]; profile?: AuthorProfile }) {
  const cta = ctaOf(post.cta);
  const reads = suggestedReads(post, live);
  const further = linkedPosts(post, live).filter((p) => !reads.includes(p));
  const { newer, older } = neighbours(post, live);
  const ids = headingIds(post.blocks);
  const contents = post.blocks.flatMap((b, i) => (ids.has(i) ? [{ id: ids.get(i)!, text: String(b.v.t) }] : []));
  const published = liveDate(post);
  const links = profileLinks(profile);

  return (
    <BlogShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: scriptJson(jsonLd(post, profile)) }} />
      <main className="mx-auto max-w-[1240px] px-5 pt-10 pb-24 lg:px-10 lg:pt-16 lg:pb-32">
        <article className="mx-auto max-w-[740px]">
          <nav aria-label="Breadcrumb" className="text-[13px] font-semibold">
            <ol className="flex flex-wrap items-center gap-1.5 text-slate">
              <li>
                <Link href={BLOG_PATH} className="hover:text-pink">
                  {BLOG_NAME}
                </Link>
              </li>
              <li aria-hidden>›</li>
              <li>
                <Link href={hubUrl(post.category)} className="hover:text-pink">
                  {post.category}
                </Link>
              </li>
            </ol>
          </nav>

          <header className="mt-6">
            <CategoryChip category={post.category} />
            <h1 className="mt-4 text-[36px] leading-[1.02] font-black tracking-[-0.035em] lg:text-[58px]">{post.title}</h1>
            {post.dek && <p className="mt-4 text-[18px] leading-[1.55] text-slate lg:text-[21px]">{post.dek}</p>}
            <div className="mt-6 flex items-center gap-3">
              <Initials name={post.author.name} />
              <div className="text-[14px] leading-snug">
                <p>
                  By <AuthorLink post={post} />
                  {post.author.title && <span className="text-slate">, {post.author.title}</span>}
                </p>
                <p className="text-slate">
                  Published <time dateTime={published}>{formatDate(published)}</time>
                  {post.updatedAt && !sameDay(post.updatedAt, published) && (
                    <>
                      {" "}
                      · Updated <time dateTime={post.updatedAt}>{formatDate(post.updatedAt)}</time>
                    </>
                  )}{" "}
                  · {readMins(post)} min read
                </p>
              </div>
            </div>
          </header>

          {post.cover.url && (
            <img
              src={post.cover.url}
              alt={post.cover.alt ?? ""}
              fetchPriority="high"
              decoding="async"
              className="mt-8 aspect-[1200/630] w-full rounded-3xl border-2 border-ink object-cover shadow-hard lg:-mx-10 lg:w-[calc(100%+80px)] lg:max-w-none"
            />
          )}

          {contents.length >= 2 && (
            <nav aria-label="In this post" className="mt-8 rounded-2xl border-2 border-ink bg-white px-5 py-4">
              <p className="text-[11px] font-semibold tracking-[0.14em] uppercase">In this post</p>
              <ol className="mt-2 grid list-decimal gap-1 pl-5 text-[15px] marker:text-pink">
                {contents.map((c) => (
                  <li key={c.id}>
                    <a href={`#${c.id}`} className="underline-offset-2 hover:underline">
                      {c.text}
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
          )}

          <div className="mt-8">
            <Blocks blocks={post.blocks} authorFirst={post.author.name.split(/\s+/)[0] ?? ""} date={published} />
          </div>

          {further.length > 0 && (
            <aside className="mt-10 border-t-2 border-ink/10 pt-5">
              <p className="text-[11px] font-semibold tracking-[0.14em] uppercase">Mentioned in this post</p>
              <ul className="mt-2 grid gap-1.5">
                {further.map((p) => (
                  <li key={p.id}>
                    <Link href={postUrl(p.slug)} className="font-semibold text-pink underline underline-offset-2">
                      {p.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </aside>
          )}

          <aside className="mt-12 flex flex-wrap items-center justify-between gap-5 rounded-3xl border-2 border-ink bg-ink px-6 py-6 text-white shadow-hard lg:px-8">
            <div>
              <p className="font-display text-[24px] leading-tight font-bold lg:text-[28px]">{cta.heading}</p>
              <p className="mt-1 text-white/80">{cta.line}</p>
            </div>
            <a href={cta.href} className="rounded-full border-2 border-white bg-pink px-6 py-3 text-[15px] font-semibold text-white transition-transform hover:-translate-y-0.5">
              {cta.button}
            </a>
          </aside>

          <section aria-label="About the author" className="mt-10 flex gap-4 rounded-3xl border-2 border-ink bg-white p-5 lg:p-6">
            <Initials name={post.author.name} className="size-14 text-[20px]" />
            <div className="grid gap-1.5">
              <p className="text-[13px] text-slate">Written by</p>
              <p className="font-display text-[20px] leading-tight font-bold">
                <Link href={authorUrl(post.author.name)} className="hover:text-pink">
                  {post.author.name}
                </Link>
              </p>
              {(post.author.title || profile?.cred) && <p className="text-[14px] font-semibold">{[post.author.title, profile?.cred].filter(Boolean).join(" · ")}</p>}
              {profile?.bio && <p className="text-[15px] leading-[1.6] text-slate">{profile.bio}</p>}
              {links.length > 0 && (
                <p className="flex flex-wrap gap-x-4 gap-y-1 text-[14px]">
                  {links.map((u) => (
                    <a key={u} href={u} rel="me noopener noreferrer" target="_blank" className="font-semibold text-pink underline underline-offset-2">
                      {u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
                    </a>
                  ))}
                </p>
              )}
            </div>
          </section>
        </article>

        {reads.length > 0 && (
          <section aria-labelledby="read-next" className="mt-20">
            <h2 id="read-next" className="text-[30px] leading-tight font-black tracking-[-0.03em] lg:text-[40px]">
              Read next
            </h2>
            <div className="mt-6">
              <PostGrid posts={reads} headingLevel="h3" />
            </div>
          </section>
        )}

        {(older || newer) && (
          <nav aria-label="More posts" className="mt-14 flex flex-wrap justify-between gap-4 border-t-2 border-ink pt-5 text-[15px] font-semibold">
            {older ? (
              <Link href={postUrl(older.slug)} className="max-w-[45%] hover:text-pink">
                <span className="block text-[12px] tracking-[0.1em] text-slate uppercase">‹ Previous post</span>
                {older.title}
              </Link>
            ) : (
              <span />
            )}
            {newer && (
              <Link href={postUrl(newer.slug)} className="ml-auto max-w-[45%] text-right hover:text-pink">
                <span className="block text-[12px] tracking-[0.1em] text-slate uppercase">Next post ›</span>
                {newer.title}
              </Link>
            )}
          </nav>
        )}
      </main>
    </BlogShell>
  );
}
