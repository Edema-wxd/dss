import { Suspense } from "react";
import { connection } from "next/server";
import { DeskSetupNotice } from "@/components/desk/setup-notice";
import { BlogEditor } from "@/components/hq/blog-editor";
import { EmptyNote } from "@/components/hq/kit";
import { NotConfiguredError } from "@/lib/desk/db";
import { requireModule } from "@/lib/desk/auth";
import { canEditPost, linksIn, liveStatus, postUrl } from "@/lib/hq/blog-model";
import { filesOn } from "@/lib/hq/storage";
import { lagosToday } from "@/lib/hq/work";
import { loadBlog } from "../load";
import { BlogTabs } from "../tabs";

export default function WritePage({ searchParams }: PageProps<"/savvy-hq/blog/write">) {
  return (
    <main className="mx-auto max-w-[1440px] px-4 pt-6 pb-20 lg:px-8 lg:pt-8">
      <Suspense fallback={<p className="p-10 text-center text-slate">Opening the editor…</p>}>
        <Write searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Write({ searchParams }: Pick<PageProps<"/savvy-hq/blog/write">, "searchParams">) {
  const sp = await searchParams;
  const id = typeof sp.id === "string" ? sp.id : null;
  let props;
  let missing = false;
  try {
    await connection();
    const user = await requireModule("blog");
    const { posts, settings, team, role, me } = await loadBlog(user);
    const post = id ? (posts.find((p) => p.id === id) ?? null) : null;
    if (id && !post) missing = true;
    const now = new Date();
    const inbound = linksIn(posts);
    props = {
      post: post ? { ...post, status: liveStatus(post, now) } : null,
      role,
      me,
      canEdit: post ? canEditPost(role, me, post.authorId, post.createdBy) && (role !== "Writer" || !["published", "scheduled"].includes(liveStatus(post, now))) : true,
      team,
      authors: settings.authors ?? {},
      hubs: settings.hubs ?? {},
      others: posts
        .filter((p) => p.id !== id)
        .map((p) => ({ id: p.id, title: p.title || "Untitled post", category: p.category, url: postUrl(p.slug), kw: p.seo.kw ?? "", live: liveStatus(p, now) === "published", linksIn: inbound.get(p.id) ?? 0 })),
      today: lagosToday(),
      uploads: filesOn(),
    };
  } catch (e) {
    if (e instanceof NotConfiguredError) return <DeskSetupNotice />;
    throw e;
  }
  if (missing || !props)
    return (
      <>
        <BlogTabs current="write" />
        <EmptyNote title="That post isn't there any more.">It may have been deleted. Pick another from Posts.</EmptyNote>
      </>
    );
  return (
    <>
      <BlogTabs current="write" lead="Pick a template, type straight onto the page and add blocks. The side panel checks search and AI-answer readiness as you go." />
      <BlogEditor key={id ?? "new"} {...props} />
    </>
  );
}
