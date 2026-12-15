import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ListingView } from "@/components/blog/hub";
import { loadBlog } from "@/lib/blog/db";
import { BLOG_NAME, authorProfile, authorSlug, authorUrl, profileLinks, resolveAuthor, siteUrl } from "@/lib/blog/model";

// The page a post's byline and its search code point to: who wrote it, and everything else they wrote.

// Wait for the whole page on a first visit to an address the build didn't list, so an address
// that isn't live answers with a real 404 rather than a streamed "not found".
export const ensureStatic = "navigation";

export async function generateStaticParams() {
  const { posts } = await loadBlog();
  const slugs = new Set(posts.map((p) => authorSlug(p.author.name)).filter(Boolean));
  // at least one is required; before the first post this one is simply not found
  return (slugs.size ? [...slugs] : ["digital-savvy-studios"]).map((author) => ({ author }));
}

export async function generateMetadata({ params }: PageProps<"/the-visibility-brief/authors/[author]">): Promise<Metadata> {
  const { author: slug } = await params;
  const { posts, settings } = await loadBlog();
  const found = resolveAuthor(posts, slug);
  if (!found) return { title: "Page not found · Digital Savvy Studios" };
  const bio = authorProfile(settings, found.author.id)?.bio;
  return {
    title: `${found.author.name} · ${BLOG_NAME}`,
    description: bio || `Posts by ${found.author.name} in ${BLOG_NAME}, from Digital Savvy Studios.`,
    alternates: { canonical: siteUrl() + authorUrl(found.author.name) },
  };
}

export default async function AuthorPage({ params }: PageProps<"/the-visibility-brief/authors/[author]">) {
  const { author: slug } = await params;
  const { posts, settings } = await loadBlog();
  const found = resolveAuthor(posts, slug);
  if (!found) notFound();
  const { author } = found;
  const profile = authorProfile(settings, author.id);
  const links = profileLinks(profile);
  const lede = [author.title, profile?.cred].filter(Boolean).join(" · ");

  return (
    <ListingView eyebrow={`${BLOG_NAME} · Author`} title={author.name} intro={profile?.bio ?? ""} posts={found.posts}>
      {lede && <p className="mt-4 text-[15px] font-semibold">{lede}</p>}
      {links.length > 0 && (
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[15px]">
          {links.map((u) => (
            <a key={u} href={u} rel="me noopener noreferrer" target="_blank" className="font-semibold text-pink underline underline-offset-2">
              {u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
            </a>
          ))}
        </p>
      )}
    </ListingView>
  );
}
