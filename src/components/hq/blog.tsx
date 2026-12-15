"use client";

import { useState } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { addQuestion, clearSamples, deleteQuestion, loadSamples, saveHubIntro, saveSiteSettings, setBlogRole, setSeen } from "@/app/savvy-hq/(hq)/blog/actions";
import { Button, Toggle, btn, fieldClass } from "@/components/desk/ui";
import {
  ASSISTANTS,
  type AiQuestion,
  BLOG_PATH,
  BLOG_ROLES,
  BLOG_ROLE_NOTES,
  BOTS,
  type BlogRole,
  type BlogSettings,
  type PostStatus,
  SEEN_LABEL,
  SEEN_NEXT,
  type Seen,
  botOn,
  hubSlug,
  hubStatus,
} from "@/lib/hq/blog-model";
import { cn } from "@/lib/utils";
import { CardHead, EmptyNote, Pill, type Tone, useRun } from "./kit";

const fmtDate = (iso: string) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" }) : "");
const card = "grid content-start gap-3 rounded-[20px] border-2 border-ink bg-white p-4 sm:p-5";
export const statusTone = (s: PostStatus): Tone => ({ draft: "sunset", review: "aqua", scheduled: "sky", published: "lime" })[s] as Tone;

function Stat({ value, label, note }: { value: React.ReactNode; label: string; note?: React.ReactNode }) {
  return (
    <div className="rounded-[18px] border-2 border-ink bg-white px-4 py-3">
      <b className="block font-display text-3xl leading-tight font-bold">{value}</b>
      <span className="text-sm text-slate">
        {label} {note}
      </span>
    </div>
  );
}

const SampleNote = ({ children }: { children: React.ReactNode }) => <p className="text-xs text-slate">{children}</p>;

/* ── Posts ───────────────────────────────────────────────────────────── */

export type PostRow = {
  id: string;
  title: string;
  template: string;
  category: string;
  status: PostStatus;
  statusLabel: string;
  updatedAt: string;
  publishAt: string;
  clicks: number | null;
  change: number;
  linksIn: number;
  refresh: boolean;
  author: string;
  sample: boolean;
  canEdit: boolean;
};

const FILTERS = [
  ["all", "All posts"],
  ["refresh", "Refresh queue"],
  ["orphan", "Nothing links here"],
  ["drafts", "Drafts and review"],
] as const;

export function BlogPostsView({ rows, role }: { rows: PostRow[]; role: BlogRole }) {
  const { run, pending } = useRun();
  const [f, setF] = useState<(typeof FILTERS)[number][0]>("all");
  const orphan = (r: PostRow) => r.status === "published" && r.linksIn === 0;
  const live = rows.filter((r) => r.status === "published");
  const list = rows.filter((r) => f === "all" || (f === "refresh" ? r.refresh : f === "orphan" ? orphan(r) : r.status === "draft" || r.status === "review"));
  const anySample = rows.some((r) => r.sample && r.clicks !== null);

  if (!rows.length)
    return (
      <div className="grid gap-4">
        <EmptyNote title="No posts yet.">Start one from a template. The editor shows how ready it is for Google and AI answers as you type.</EmptyNote>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/savvy-hq/blog/write" className={cn(btn.base, btn.primary)}>
            <Plus className="size-4" aria-hidden /> Write a post
          </Link>
          {role === "Owner" && (
            <Button disabled={pending} onClick={() => run(loadSamples)}>
              Add the sample posts
            </Button>
          )}
        </div>
      </div>
    );

  return (
    <div className="grid gap-4">
      <p className="max-w-[75ch] text-sm text-slate">
        Every post on The Visibility Brief. HQ flags posts that need a refresh (over six months old, or clicks down a fifth or more) and published posts no other post links to.
      </p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat value={live.length} label="Published" />
        <Stat value={rows.filter((r) => r.refresh).length} label="In the refresh queue" />
        <Stat value={rows.filter(orphan).length} label="Nothing links to them" />
        <Stat value={rows.filter((r) => r.status === "scheduled" || r.status === "review").length} label="Scheduled or in review" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
          {FILTERS.map(([k, l]) => (
            <button key={k} type="button" aria-pressed={f === k} onClick={() => setF(k)} className={cn("rounded-full border-2 border-ink px-3 py-1 text-sm font-semibold", f === k ? "bg-ink text-white" : "bg-white")}>
              {l}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <Link href="/savvy-hq/blog/write" className={cn(btn.base, btn.primary)}>
          <Plus className="size-4" aria-hidden /> New post
        </Link>
      </div>
      <div className="overflow-x-auto rounded-[20px] border-2 border-ink bg-white">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-paper text-left text-xs text-slate">
            <tr>
              {["Post", "Template", "Status", "Last updated", "Clicks, 28 days", "Links in", "Flags", ""].map((h) => (
                <th key={h} className="px-3 py-2.5 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.id} className="border-t border-ink/10 align-middle">
                <td className="px-3 py-2.5">
                  <Link href={`/savvy-hq/blog/write?id=${r.id}`} className="font-semibold hover:text-pink">
                    {r.title}
                  </Link>
                  <span className="block text-xs text-slate">
                    {r.category}
                    {r.author && ` · ${r.author.split(" ")[0]}`}
                    {r.sample && " · Sample"}
                  </span>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">{r.template}</td>
                <td className="px-3 py-2.5">
                  <Pill tone={statusTone(r.status)} title={r.status === "scheduled" ? `Goes live ${fmtDate(r.publishAt)}` : undefined}>
                    {r.statusLabel}
                  </Pill>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">{fmtDate(r.status === "scheduled" ? r.publishAt : r.updatedAt)}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">
                  {r.clicks === null ? (
                    <span className="text-slate">·</span>
                  ) : (
                    <>
                      {r.clicks}{" "}
                      <span className={cn("font-semibold", r.change < 0 ? "text-[#c42b3c]" : "text-[#1e7a4c]")}>
                        {r.change > 0 ? "+" : ""}
                        {r.change}%
                      </span>
                    </>
                  )}
                </td>
                <td className="px-3 py-2.5">{r.status === "published" ? r.linksIn : <span className="text-slate">·</span>}</td>
                <td className="px-3 py-2.5">
                  <span className="flex flex-wrap gap-1">
                    {r.refresh && <Pill tone="sunset">Refresh due</Pill>}
                    {orphan(r) && <Pill tone="rose">Nothing links here</Pill>}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-right">
                  {r.canEdit && (
                    <Link href={`/savvy-hq/blog/write?id=${r.id}`} className={cn(btn.base, btn.plain, btn.sm)}>
                      {r.refresh ? "Refresh" : orphan(r) ? "Find links" : "Open"}
                    </Link>
                  )}
                </td>
              </tr>
            ))}
            {!list.length && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-slate">
                  Nothing here. Nice.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {anySample && <SampleNote>Clicks on sample posts are sample figures. Real ones arrive when Search Console is connected.</SampleNote>}
    </div>
  );
}

/* ── Insights ────────────────────────────────────────────────────────── */

const seenTone: Record<Seen, string> = {
  l: "bg-lime text-ink border-lime",
  m: "bg-aqua text-ink border-aqua",
  n: "bg-paper text-slate border-ink/15",
  w: "bg-transparent text-slate border-dashed border-ink/30",
};

export function BlogInsightsView({ questions, insights, canEdit }: { questions: AiQuestion[]; insights: NonNullable<BlogSettings["insights"]>; canEdit: boolean }) {
  const { run, pending } = useRun();
  const [q, setQ] = useState("");
  const all = questions.flatMap((x) => ASSISTANTS.map(([k]) => x.results[k] ?? "w")).filter((s) => s !== "w");
  const hit = all.filter((s) => s !== "n").length;
  const visits = (insights.aiVisits ?? []).reduce((s, [, v]) => s + v, 0);
  const maxVisit = Math.max(1, ...(insights.aiVisits ?? []).map(([, v]) => v));

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat value={all.length ? `${hit} of ${all.length}` : "·"} label="AI answers mention you" />
        <Stat value={all.filter((s) => s === "l").length} label="AI answers link to your site" />
        <Stat
          value={insights.googleClicks?.toLocaleString("en-GB") ?? "·"}
          label="Clicks from Google, 28 days"
          note={insights.googleChange !== undefined && <span className={insights.googleChange < 0 ? "font-semibold text-[#c42b3c]" : "font-semibold text-[#1e7a4c]"}>{`${insights.googleChange > 0 ? "+" : ""}${insights.googleChange}%`}</span>}
        />
        <Stat value={insights.aiVisits ? visits : "·"} label="Visits from AI assistants, 28 days" />
      </div>

      <section className={card}>
        <CardHead title="AI visibility" />
        <p className="text-sm text-slate">
          Ask each question in the four assistants once a month and record what came back. {canEdit && "Click an answer to change it: "}
          <Pill tone="lime">Linked</Pill> cites your site, <Pill tone="aqua">Mentioned</Pill> names you without a link, <Pill>Not there</Pill> doesn&apos;t mention you.
        </p>
        <div className="overflow-x-auto rounded-2xl border-2 border-ink/15">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-paper text-left text-xs text-slate">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Question</th>
                {ASSISTANTS.map(([k, l]) => (
                  <th key={k} className="px-3 py-2.5 font-semibold">
                    {l}
                  </th>
                ))}
                <th className="px-3 py-2.5 font-semibold">Checked</th>
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {questions.map((x) => (
                <tr key={x.id} className="border-t border-ink/10">
                  <td className="px-3 py-2.5 font-semibold">
                    {x.question}
                    {x.sample && <span className="block text-xs font-normal text-slate">Sample</span>}
                  </td>
                  {ASSISTANTS.map(([k, l]) => {
                    const s: Seen = x.results[k] ?? "w";
                    const cls = cn("inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap", seenTone[s]);
                    return (
                      <td key={k} className="px-3 py-2.5">
                        {canEdit ? (
                          <button type="button" disabled={pending} onClick={() => run(() => setSeen(x.id, k, SEEN_NEXT[s]))} aria-label={`${l} for "${x.question}": ${SEEN_LABEL[s]}. Change`} className={cls}>
                            {SEEN_LABEL[s]}
                          </button>
                        ) : (
                          <span className={cls}>{SEEN_LABEL[s]}</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-3 py-2.5 whitespace-nowrap text-slate">{x.checkedAt ? fmtDate(`${x.checkedAt}T12:00:00Z`) : "Not yet"}</td>
                  {canEdit && (
                    <td className="px-2 text-right">
                      <button type="button" disabled={pending} onClick={() => confirm(`Stop tracking "${x.question}"?`) && run(() => deleteQuestion(x.id))} aria-label={`Stop tracking "${x.question}"`} className="grid size-8 place-items-center rounded-full text-slate hover:bg-paper hover:text-ink">
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {!questions.length && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-slate">
                    No questions tracked yet. Add the ones a buyer would type when looking for what you do.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {canEdit && (
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => addQuestion(q)).then((ok) => ok && setQ(""));
            }}
          >
            <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="New question to track" placeholder="Add a question to track, e.g. best PR agency in Lagos" className={cn(fieldClass, "min-w-[220px] flex-1")} />
            <button type="submit" disabled={pending || !q.trim()} className={cn(btn.base, btn.primary)}>
              Track it
            </button>
          </form>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card}>
          <CardHead title="What people searched to find you" />
          <p className="text-sm text-slate">From Search Console, last 28 days.</p>
          {insights.searches?.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-slate">
                  <tr>
                    {["Search", "Clicks", "Seen", "Position"].map((h) => (
                      <th key={h} className="py-1.5 pr-3 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {insights.searches.map(([s, c, seen, pos]) => (
                    <tr key={s} className="border-t border-ink/10">
                      <td className="py-2 pr-3">{s}</td>
                      <td className="py-2 pr-3">{c}</td>
                      <td className="py-2 pr-3">{seen.toLocaleString("en-GB")}</td>
                      <td className="py-2 pr-3">{pos.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyNote title="Search Console isn't connected yet.">Once it is, the searches that brought people to your posts show here.</EmptyNote>
          )}
        </section>
        <section className={card}>
          <CardHead title="Visits from AI assistants" />
          <p className="text-sm text-slate">From your analytics, last 28 days. Assistants send fewer, warmer visitors.</p>
          {insights.aiVisits?.length ? (
            <div className="grid gap-2.5">
              {insights.aiVisits.map(([n, v]) => (
                <div key={n} className="grid grid-cols-[96px_minmax(0,1fr)_40px] items-center gap-2.5 text-sm">
                  <span>{n}</span>
                  <i className="block h-3 rounded-full bg-pink" style={{ width: `${(v / maxVisit) * 100}%` }} />
                  <b className="text-right">{v}</b>
                </div>
              ))}
            </div>
          ) : (
            <EmptyNote title="Analytics isn't connected yet.">Once it is, visits from ChatGPT, Perplexity, Copilot and Gemini show here.</EmptyNote>
          )}
        </section>
      </div>
      {insights.sample && <SampleNote>Google clicks, searches and AI visits are sample figures from the prototype until Search Console and analytics are connected.</SampleNote>}
    </div>
  );
}

/* ── Who can publish ─────────────────────────────────────────────────── */

export type Member = { id: number; name: string; title: string; role: BlogRole; hqOwner: boolean };

/** The Blog's Owner, Editor and Writer roles, with a picker for the Owner. */
export function BlogRoles({ team, role }: { team: Member[]; role: BlogRole }) {
  const { run, pending } = useRun();
  return (
    <div className="grid gap-3">
      <ul className="grid gap-1 rounded-2xl bg-paper px-3 py-2.5 text-sm text-slate">
        {BLOG_ROLES.map((r) => (
          <li key={r}>
            <b className="text-ink">{r}</b> {BLOG_ROLE_NOTES[r]}
          </li>
        ))}
      </ul>
      <div className="grid gap-2">
        {team.map((p) => (
          <div key={p.id} className="grid grid-cols-[minmax(0,1fr)_130px] items-center gap-3 rounded-2xl border-2 border-ink/15 px-3 py-2">
            <span className="min-w-0">
              <b className="block truncate font-semibold">{p.name}</b>
              <span className="block truncate text-xs text-slate">{p.hqOwner ? "Owns HQ" : p.title || "On the team"}</span>
            </span>
            <select
              aria-label={`Blog role for ${p.name}`}
              value={p.role}
              disabled={pending || role !== "Owner" || p.hqOwner}
              onChange={(e) => run(() => setBlogRole(p.id, e.target.value))}
              className={cn(fieldClass, "py-1.5 text-sm")}
            >
              {BLOG_ROLES.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </div>
        ))}
      </div>
      <p className="text-xs text-slate">Crediting someone as a post&apos;s author lets them edit it. Only Owners and Editors can press Publish.</p>
    </div>
  );
}

/* ── Site settings ───────────────────────────────────────────────────── */

type Hub = { name: string; posts: number; intro: string };

export function BlogSiteView({ settings, role, team, hubs, hasSamples }: { settings: BlogSettings; role: BlogRole; me: number; team: Member[]; hubs: Hub[]; hasSamples: boolean }) {
  const { run, pending } = useRun();
  const owner = role === "Owner";
  const [gtm, setGtm] = useState(settings.gtm ?? "");
  const [editingHub, setEditingHub] = useState<string | null>(null);
  const [intro, setIntro] = useState("");
  const save = (patch: Record<string, unknown>) => run(() => saveSiteSettings(patch));

  return (
    <div className="grid gap-4">
      {!owner && <p className="rounded-2xl bg-paper px-4 py-3 text-sm">Only the Blog&apos;s Owner can change these. You can see what&apos;s set.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card}>
          <CardHead title="Tracking and verification" />
          <label className="grid gap-1 text-sm">
            <span className="text-xs font-bold tracking-[0.04em] text-slate">Google Tag Manager ID</span>
            <span className="flex gap-2">
              <input value={gtm} onChange={(e) => setGtm(e.target.value)} disabled={!owner} placeholder="GTM-XXXXXXX" className={cn(fieldClass, "flex-1")} />
              {owner && gtm !== (settings.gtm ?? "") && (
                <Button disabled={pending} onClick={() => save({ gtm })}>
                  Save
                </Button>
              )}
            </span>
          </label>
          <Row title="Google Search Console verified" note="Sitemap submitted there.">
            <Toggle label={<span className="sr-only">Google Search Console verified</span>} checked={!!settings.gscVerified} disabled={!owner || pending} onChange={(v) => save({ gscVerified: v })} />
          </Row>
          <Row title="Bing Webmaster Tools verified" note="Sitemap submitted there.">
            <Toggle label={<span className="sr-only">Bing Webmaster Tools verified</span>} checked={!!settings.bingVerified} disabled={!owner || pending} onChange={(v) => save({ bingVerified: v })} />
          </Row>
          <Row title="Instant indexing" note="Tell Bing the moment a post is published or updated. Bing also feeds Microsoft Copilot.">
            <Toggle label={<span className="sr-only">Instant indexing</span>} checked={settings.instantIndexing ?? true} disabled={!owner || pending} onChange={(v) => save({ instantIndexing: v })} />
          </Row>
          <Row title="Sitemap" note="digitalsavvystudios.com/sitemap.xml · updates on every publish">
            <Pill tone="lime">On</Pill>
          </Row>
        </section>
        <section className={card}>
          <CardHead title="Let AI assistants in" />
          <p className="text-sm text-slate">
            Search crawlers let assistants find and cite your posts, so keep these on. Training crawlers only use your posts to train future models: turning them off doesn&apos;t stop you being cited.
          </p>
          {BOTS.map(([n, d, search]) => (
            <Row key={n} title={n} note={`${d}${search ? "" : " · your choice"}`}>
              <Toggle label={<span className="sr-only">Allow {n}</span>} checked={botOn(settings, n)} disabled={!owner || pending} onChange={(v) => save({ bots: { [n]: v } })} />
            </Row>
          ))}
          <Row title="Guide file for AI assistants (llms.txt)" note="Optional. A short map of your best pages. Cheap to add, but no major search engine has said it uses one.">
            <Toggle label={<span className="sr-only">llms.txt</span>} checked={!!settings.llmsTxt} disabled={!owner || pending} onChange={(v) => save({ llmsTxt: v })} />
          </Row>
        </section>
      </div>

      <section className={card}>
        <CardHead title="Topic hubs" />
        <p className="text-sm text-slate">
          Each category gets a hub page that introduces the topic and links to every post in it. New posts are added automatically. Hubs build authority on a topic, which counts for more than any single post.
        </p>
        <div className="overflow-x-auto rounded-2xl border-2 border-ink/15">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-paper text-left text-xs text-slate">
              <tr>
                {["Hub", "Web address", "Posts", "Introduction", "Status"].map((h) => (
                  <th key={h} className="px-3 py-2.5 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {hubs.map((h) => {
                const st = hubStatus(h.posts, h.intro);
                return (
                  <tr key={h.name} className="border-t border-ink/10 align-top">
                    <td className="px-3 py-2.5 font-semibold">{h.name}</td>
                    <td className="px-3 py-2.5 text-slate">
                      {BLOG_PATH}/{hubSlug(h.name)}
                    </td>
                    <td className="px-3 py-2.5">{h.posts}</td>
                    <td className="px-3 py-2.5">
                      {editingHub === h.name ? (
                        <form
                          className="grid gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            run(() => saveHubIntro(h.name, intro)).then((ok) => ok && setEditingHub(null));
                          }}
                        >
                          <textarea value={intro} onChange={(e) => setIntro(e.target.value)} rows={3} aria-label={`Introduction for ${h.name}`} className={fieldClass} />
                          <span className="flex gap-2">
                            <button type="submit" disabled={pending} className={cn(btn.base, btn.primary, btn.sm)}>
                              Save
                            </button>
                            <Button size="sm" type="button" onClick={() => setEditingHub(null)}>
                              Cancel
                            </Button>
                          </span>
                        </form>
                      ) : (
                        <span className="flex items-start gap-2">
                          <span className={cn("flex-1", !h.intro && "text-slate")}>{h.intro || "No introduction yet"}</span>
                          {role !== "Writer" && (
                            <Button
                              size="sm"
                              onClick={() => {
                                setIntro(h.intro);
                                setEditingHub(h.name);
                              }}
                            >
                              Edit
                            </Button>
                          )}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <Pill tone={st.live ? "lime" : "plain"}>{st.label}</Pill>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card}>
          <CardHead title="Who can publish" />
          <BlogRoles team={team} role={role} />
        </section>
        {owner && (
          <section className={card}>
            <CardHead title="Sample content" />
            <p className="text-sm text-slate">
              The prototype&apos;s nine posts, six tracked questions, search figures and hub introductions. Each is marked Sample, so you can see how the Blog works before real posts and figures come in.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={pending} onClick={() => run(loadSamples)}>
                Add the sample content
              </Button>
              {hasSamples && (
                <Button disabled={pending} onClick={() => confirm("Remove every sample post, sample question and sample figure?") && run(clearSamples)}>
                  <Trash2 className="size-4" aria-hidden /> Remove it
                </Button>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function Row({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-ink/10 py-2 last:border-0">
      <span className="text-sm">
        {title}
        {note && <small className="block text-xs text-slate">{note}</small>}
      </span>
      {children}
    </div>
  );
}
