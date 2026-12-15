import { Suspense } from "react";
import { connection } from "next/server";
import { DeskSetupNotice } from "@/components/desk/setup-notice";
import { BlogPostsView } from "@/components/hq/blog";
import { NotConfiguredError } from "@/lib/desk/db";
import { requireModule } from "@/lib/desk/auth";
import { STATUS_LABEL, TEMPLATES, canEditPost, linksIn, liveStatus, refreshDue } from "@/lib/hq/blog-model";
import { loadBlog } from "./load";
import { BlogTabs } from "./tabs";

export default function BlogPage() {
  return (
    <main className="mx-auto max-w-[1280px] px-4 pt-6 pb-20 lg:px-8 lg:pt-8">
      <BlogTabs current="posts" />
      <Suspense fallback={<p className="p-10 text-center text-slate">Loading posts…</p>}>
        <Posts />
      </Suspense>
    </main>
  );
}

async function Posts() {
  let props;
  try {
    await connection();
    const user = await requireModule("blog");
    const { posts, team, role, me } = await loadBlog(user);
    const now = new Date();
    const inbound = linksIn(posts);
    props = {
      role,
      rows: posts.map((p) => {
        const status = liveStatus(p, now);
        return {
          id: p.id,
          title: p.title || "Untitled post",
          template: TEMPLATES.find((t) => t.id === p.template)?.n ?? "",
          category: p.category,
          status,
          statusLabel: STATUS_LABEL[status],
          updatedAt: p.updatedAt,
          publishAt: p.publishAt,
          clicks: status === "published" ? (p.stats.clicks ?? null) : null,
          change: p.stats.change ?? 0,
          linksIn: inbound.get(p.id) ?? 0,
          refresh: refreshDue({ ...p, status }, now),
          author: team.find((m) => m.id === p.authorId)?.name ?? "",
          sample: p.sample,
          canEdit: canEditPost(role, me, p.authorId, p.createdBy),
        };
      }),
    };
  } catch (e) {
    if (e instanceof NotConfiguredError) return <DeskSetupNotice />;
    throw e;
  }
  return <BlogPostsView {...props} />;
}
