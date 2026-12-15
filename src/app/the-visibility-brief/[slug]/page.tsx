import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ListingView } from "@/components/blog/hub";
import { PostView } from "@/components/blog/post";
import { loadBlog } from "@/lib/blog/db";
import {
  BLOG_NAME,
  CATEGORIES,
  authorProfile,
  hubIntro,
  hubReady,
  hubSlug,
  hubUrl,
  liveDate,
  postUrl,
  resolveSlug,
  siteUrl,
} from "@/lib/blog/model";

// Wait for the whole page on a first visit to an address the build didn't list, so an address
// that isn't live answers with a real 404 rather than a streamed "not found".
export const ensureStatic = "navigation";

export async function generateStaticParams() {
  const { posts } = await loadBlog();
  // HQ's categories are always listed, so there is at least one, even before the first post
  const slugs = new Set([...CATEGORIES.map(hubSlug), ...posts.map((p) => p.slug)]);
  return [...slugs].map((slug) => ({ slug }));
}

export async function generateMetadata({ params }: PageProps<"/the-visibility-brief/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const blog = await loadBlog();
  const found = resolveSlug(blog.posts, slug);
  if (!found) return { title: "Page not found · Digital Savvy Studios" };
  const base = siteUrl();

  if (found.kind === "hub") {
    const intro = hubIntro(blog.settings, found.category);
    const url = base + hubUrl(found.category);
    return {
      title: `${found.category} · ${BLOG_NAME}`,
      description: intro || `Every ${BLOG_NAME} post on ${found.category.toLowerCase()}, from Digital Savvy Studios.`,
      alternates: { canonical: url },
      // a hub waits for an intro and three posts before search engines are asked to list it
      robots: hubReady(found.posts.length, intro) ? undefined : { index: false, follow: true },
      openGraph: { type: "website", url, title: `${found.category} · ${BLOG_NAME}`, siteName: "Digital Savvy Studios" },
    };
  }

  const p = found.post;
  const url = base + postUrl(p.slug);
  const title = p.seo.title || p.title;
  const description = p.seo.desc || p.dek || undefined;
  const images = p.cover.url ? [{ url: p.cover.url, alt: p.cover.alt || p.title }] : undefined;
  return {
    title: { absolute: title },
    description,
    keywords: p.tags || undefined,
    authors: [{ name: p.author.name }],
    alternates: { canonical: url },
    openGraph: {
      type: "article",
      url,
      title,
      description,
      siteName: "Digital Savvy Studios",
      publishedTime: liveDate(p),
      modifiedTime: p.updatedAt || liveDate(p),
      section: p.category,
      authors: [p.author.name],
      images,
    },
    twitter: { card: images ? "summary_large_image" : "summary", title, description, images: images?.map((i) => i.url) },
  };
}

export default async function BlogSlugPage({ params }: PageProps<"/the-visibility-brief/[slug]">) {
  const { slug } = await params;
  const blog = await loadBlog();
  const found = resolveSlug(blog.posts, slug);
  if (!found) notFound();

  if (found.kind === "hub")
    return (
      <ListingView
        eyebrow={`${BLOG_NAME} · Topic`}
        title={found.category}
        intro={hubIntro(blog.settings, found.category)}
        posts={found.posts}
      />
    );

  return <PostView post={found.post} live={blog.posts} profile={authorProfile(blog.settings, found.post.author.id)} />;
}
