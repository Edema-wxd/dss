import Link from "next/link";
import { BlogShell, PostGrid } from "@/components/blog/ui";
import { Eyebrow } from "@/components/landing/primitives";
import { BLOG_NAME, BLOG_PATH, type Post } from "@/lib/blog/model";

/** A list of posts under a heading: a topic hub or an author's page. */
export function ListingView({ eyebrow, title, intro, posts, children }: { eyebrow: string; title: string; intro: string; posts: Post[]; children?: React.ReactNode }) {
  return (
    <BlogShell>
      <main className="mx-auto max-w-[1240px] px-5 pt-10 pb-24 lg:px-10 lg:pt-16 lg:pb-32">
        <nav aria-label="Breadcrumb" className="text-[13px] font-semibold text-slate">
          <Link href={BLOG_PATH} className="hover:text-pink">
            ‹ {BLOG_NAME}
          </Link>
        </nav>
        <header className="mt-6 max-w-3xl">
          <Eyebrow>{eyebrow}</Eyebrow>
          <h1 className="mt-5 text-[44px] leading-[0.95] font-black tracking-[-0.04em] lg:text-[76px]">{title}</h1>
          {intro && <p className="mt-5 max-w-[600px] text-[17px] leading-[1.65] whitespace-pre-line text-slate lg:text-[19px]">{intro}</p>}
          {children}
        </header>
        <div className="mt-10 lg:mt-14">
          <PostGrid posts={posts} />
        </div>
      </main>
    </BlogShell>
  );
}
