import type { Metadata } from "next";
import Link from "next/link";
import { BlogShell, PostCard, PostGrid } from "@/components/blog/ui";
import { Eyebrow } from "@/components/landing/primitives";
import { SectionLink } from "@/components/landing/section-link";
import { loadBlog } from "@/lib/blog/db";
import { BLOG_NAME, BLOG_PATH, hubUrl, liveCategories, siteUrl } from "@/lib/blog/model";

const DESCRIPTION = "How Lagos brands get looked up, trusted and chosen. Plain-spoken notes on visibility, launches and pricing from Digital Savvy Studios.";

export async function generateMetadata(): Promise<Metadata> {
  "use cache";
  const url = siteUrl() + BLOG_PATH;
  return {
    title: `${BLOG_NAME} · Digital Savvy Studios`,
    description: DESCRIPTION,
    alternates: { canonical: url },
    openGraph: { type: "website", url, title: BLOG_NAME, description: DESCRIPTION, siteName: "Digital Savvy Studios" },
  };
}

export default async function BlogIndex() {
  const { posts } = await loadBlog();
  const [first, ...rest] = posts;
  const categories = liveCategories(posts);

  return (
    <BlogShell>
      <main className="mx-auto max-w-[1240px] px-5 pt-12 pb-24 lg:px-10 lg:pt-20 lg:pb-32">
        <header className="max-w-3xl">
          <Eyebrow>From Digital Savvy Studios</Eyebrow>
          <h1 className="mt-5 text-[44px] leading-[0.95] font-black tracking-[-0.04em] lg:text-[84px]">
            The Visibility <span className="text-pink">Brief</span>
          </h1>
          <p className="mt-5 max-w-[560px] text-[17px] leading-[1.65] text-slate lg:text-[19px]">{DESCRIPTION}</p>
        </header>

        {categories.length > 1 && (
          <nav aria-label="Topics" className="mt-8 flex flex-wrap gap-2.5">
            {categories.map((c) => (
              <Link key={c} href={hubUrl(c)} className="rounded-full border-2 border-ink bg-white px-4 py-1.5 text-[14px] font-semibold shadow-hard-sm hover:bg-lime">
                {c}
              </Link>
            ))}
          </nav>
        )}

        {first ? (
          <div className="mt-10 grid gap-10 lg:mt-14 lg:gap-14">
            <PostCard post={first} featured />
            {rest.length > 0 && <PostGrid posts={rest} />}
          </div>
        ) : (
          <div className="mt-12 max-w-xl rounded-3xl border-2 border-dashed border-ink bg-white p-8">
            <p className="font-display text-[24px] font-bold">The first posts are on their way.</p>
            <p className="mt-2 text-slate">
              In the meantime, see how buyers find you today.{" "}
              <SectionLink href="/#apply" className="font-semibold text-pink underline underline-offset-2">
                Apply for a free Visibility Session
              </SectionLink>
              .
            </p>
          </div>
        )}
      </main>
    </BlogShell>
  );
}
