import { Suspense } from "react";
import { connection } from "next/server";
import { DeskSetupNotice } from "@/components/desk/setup-notice";
import { BlogInsightsView } from "@/components/hq/blog";
import { NotConfiguredError } from "@/lib/desk/db";
import { requireModule } from "@/lib/desk/auth";
import { canPublish } from "@/lib/hq/blog-model";
import { listQuestions } from "@/lib/hq/blog";
import { loadBlog } from "../load";
import { BlogTabs } from "../tabs";

export default function InsightsPage() {
  return (
    <main className="mx-auto max-w-[1280px] px-4 pt-6 pb-20 lg:px-8 lg:pt-8">
      <BlogTabs current="insights" lead="Is Digital Savvy Studios showing up in AI answers and on Google? Track the questions buyers ask and record what each assistant says." />
      <Suspense fallback={<p className="p-10 text-center text-slate">Loading insights…</p>}>
        <Insights />
      </Suspense>
    </main>
  );
}

async function Insights() {
  let props;
  try {
    await connection();
    const user = await requireModule("blog");
    const [{ settings, role }, questions] = await Promise.all([loadBlog(user), listQuestions()]);
    props = { questions, insights: settings.insights ?? {}, canEdit: canPublish(role) };
  } catch (e) {
    if (e instanceof NotConfiguredError) return <DeskSetupNotice />;
    throw e;
  }
  return <BlogInsightsView {...props} />;
}
