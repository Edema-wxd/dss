import { Suspense } from "react";
import { connection } from "next/server";
import { DeskSetupNotice } from "@/components/desk/setup-notice";
import { BlogSiteView } from "@/components/hq/blog";
import { NotConfiguredError } from "@/lib/desk/db";
import { requireModule } from "@/lib/desk/auth";
import { CATEGORIES, liveStatus } from "@/lib/hq/blog-model";
import { loadBlog } from "../load";
import { BlogTabs } from "../tabs";

export default function SitePage() {
  return (
    <main className="mx-auto max-w-[1280px] px-4 pt-6 pb-20 lg:px-8 lg:pt-8">
      <BlogTabs current="site" lead="Set once by the Owner or your developer. These apply to every post." />
      <Suspense fallback={<p className="p-10 text-center text-slate">Loading settings…</p>}>
        <Site />
      </Suspense>
    </main>
  );
}

async function Site() {
  let props;
  try {
    await connection();
    const user = await requireModule("blog");
    const { posts, settings, team, role, me } = await loadBlog(user);
    const now = new Date();
    props = {
      settings,
      role,
      me,
      team,
      hubs: CATEGORIES.map((c) => ({ name: c, posts: posts.filter((p) => p.category === c && liveStatus(p, now) === "published").length, intro: settings.hubs?.[c]?.intro ?? "" })),
      hasSamples: posts.some((p) => p.sample) || Boolean(settings.insights?.sample),
    };
  } catch (e) {
    if (e instanceof NotConfiguredError) return <DeskSetupNotice />;
    throw e;
  }
  return <BlogSiteView {...props} />;
}
