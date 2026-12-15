import "server-only";
import type { DeskUser } from "@/lib/desk/auth";
import { canUse } from "@/lib/hq/access";
import { type BlogRole, blogRoleOf } from "@/lib/hq/blog-model";
import { blogSettings, listBlogPosts } from "@/lib/hq/blog";
import { listPeople } from "@/lib/hq/data";

export type BlogMember = { id: number; name: string; title: string; role: BlogRole; hqOwner: boolean };

/** What every Blog page starts from: the posts, the settings, who's on the team and your Blog role. */
export async function loadBlog(user: DeskUser) {
  const [posts, settings, people] = await Promise.all([listBlogPosts(), blogSettings(), listPeople()]);
  const team: BlogMember[] = people
    .filter((p) => p.active && canUse(p.roles, "blog"))
    .map((p) => ({ id: p.id, name: p.name, title: p.title, role: blogRoleOf(p.roles, settings.roles?.[p.id]), hqOwner: p.roles.includes("Owner") }));
  const role = blogRoleOf(user.roles, settings.roles?.[user.id]);
  return { posts, settings, team, role, me: user.id };
}
