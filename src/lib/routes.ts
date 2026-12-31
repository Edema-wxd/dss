// The signed-in areas, which share one account and one session:
//   /savvy-hq      DSS HQ
//   /session-desk  the Visibility Sessions desk
//   /calling-desk  the cold calling desk

export const HQ = "/savvy-hq";
export const DESK = "/session-desk";
export const CALLING = "/calling-desk";

/** Where an old /admin path lives now: Visibility Sessions moved to the Session Desk, the rest to HQ. */
export function movedFrom(path: string) {
  if (path === "/admin/sessions" || path.startsWith("/admin/sessions/")) return DESK + path.slice("/admin/sessions".length);
  return HQ + path.slice("/admin".length);
}

/** The area a path belongs to, and so which sign-in page it uses. */
export const isDeskPath = (path: string) => path === DESK || path.startsWith(`${DESK}/`);
export const isCallingPath = (path: string) => path === CALLING || path.startsWith(`${CALLING}/`);
export const loginFor = (path: string) => `${isDeskPath(path) ? DESK : isCallingPath(path) ? CALLING : HQ}/login`;
export const isHqPath = (path: string) => path === HQ || path.startsWith(`${HQ}/`);
export const isAreaPath = (path: string) => isHqPath(path) || isDeskPath(path) || isCallingPath(path);

/** HQ's own address, savvy-hq.digitalsavvystudios.com (savvy-hq.localhost to try it locally). */
export const isHqHost = (host: string | null | undefined) => /^savvy-hq\./i.test(host ?? "");

/**
 * On HQ's own address every page belongs to HQ: "/" is HQ's home and "/crm" is HQ's CRM. Full
 * /savvy-hq, /session-desk and /calling-desk paths, API routes, Next's own files and files with an extension
 * (icons, the service worker) are left as they are, so every existing link keeps working.
 */
export function onHqHost(path: string) {
  const last = path.slice(path.lastIndexOf("/") + 1);
  if (isAreaPath(path) || path === "/api" || path.startsWith("/api/") || path.startsWith("/_next/") || /\.\w+$/.test(last)) return path;
  return path === "/" ? HQ : HQ + path;
}

/** Where to go after signing in: one of the areas only, never another site. */
export function safeNext(next: unknown) {
  const s = String(next ?? "");
  if (!/^\/(savvy-hq|session-desk|calling-desk)(\/[\w\-/?=&%.]*)?$/.test(s) || s.includes("//")) return HQ;
  return s.endsWith("/login") ? s.slice(0, -"/login".length) : s;
}
