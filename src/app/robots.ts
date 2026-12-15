import type { MetadataRoute } from "next";
import { loadBlog } from "@/lib/blog/db";
import { robotsRules, siteUrl } from "@/lib/blog/model";

// robots.txt: open to everyone except the desk, and closed to any crawler the Blog's Owner
// switched off in HQ (Blog › Site › crawlers).

export default async function robots(): Promise<MetadataRoute.Robots> {
  const { settings } = await loadBlog();
  return { rules: robotsRules(settings), sitemap: `${siteUrl()}/sitemap.xml` };
}
