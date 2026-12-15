import { PageHeader } from "@/components/hq/shell";
import { SubTabs } from "@/components/hq/subtabs";

export const BLOG_TABS = [
  ["posts", "Posts", "/savvy-hq/blog"],
  ["write", "Write", "/savvy-hq/blog/write"],
  ["insights", "Insights", "/savvy-hq/blog/insights"],
  ["site", "Site settings", "/savvy-hq/blog/site"],
] as const;

/** The Blog's heading and tabs. */
export function BlogTabs({ current, lead }: { current: (typeof BLOG_TABS)[number][0]; lead?: string }) {
  return (
    <>
      <PageHeader title="The Visibility Brief." lead={lead ?? "Write, check and publish posts for the website's blog, then see whether they show up on Google and in AI answers."} />
      <SubTabs label="Blog" tabs={BLOG_TABS} current={current} />
    </>
  );
}
