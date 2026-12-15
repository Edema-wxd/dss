import type { MetadataRoute } from "next";
import { loadBlog } from "@/lib/blog/db";
import { sitemapEntries } from "@/lib/blog/model";

// digitalsavvystudios.com/sitemap.xml: the homepage and every live page of The Visibility Brief.
// It follows HQ within a minute or two, the same as the blog pages.

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const { posts, settings } = await loadBlog();
  return sitemapEntries(posts, settings).map(({ url, lastModified }) => (lastModified ? { url, lastModified } : { url }));
}
