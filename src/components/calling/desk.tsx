"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { Phone, PhoneCall, Search } from "lucide-react";
import { takeNext } from "@/app/calling-desk/actions";
import { Panel, btn, useToast } from "@/components/desk/ui";
import { Avatar, Dialog, DueChip, EmptyNote, Pill, type Tone, useRun } from "@/components/hq/kit";
import { PageHeader } from "@/components/hq/shell";
import type { CallerWeek } from "@/lib/hq/calling";
import { CLOSED, PROSPECT_STAGES, POOL, type ProspectList, type ProspectRow, byPriority, callable, dueDate, isDue, localTime, marketOf, nextStep, pipeline, stageLabel } from "@/lib/hq/calling-model";
import { cn } from "@/lib/utils";
import { ProspectPanel } from "./panel";

// only leads add lists, so the spreadsheet reader loads when they open that tab
const Lists = dynamic(() => import("./lists").then((m) => m.Lists), { ssr: false, loading: () => <p className="p-6 text-center text-slate">Loading…</p> });

export type Me = { id: number; name: string; lead: boolean; crm: boolean };
export type Person = { id: number; name: string };
export type DeskProps = { rows: ProspectRow[]; lists: ProspectList[]; week: CallerWeek[]; today: string; now: number; me: Me; people: Person[]; tab: string };

const TABS = [
  ["day", "My day"],
  ["prospects", "Prospects"],
  ["sessions", "Session requests"],
  ["results", "Results"],
  ["lists", "Add a list"],
] as const;
type Tab = (typeof TABS)[number][0];

export const stageTone = (s: string): Tone =>
  s === "dnc" || s === "lost" ? "bad" : s === "hold" ? "warn" : s === "won" ? "ink" : ["replied", "requested", "booked", "held", "proposal"].includes(s) ? "ok" : /^t\d$/.test(s) ? "sky" : s === "ready" ? "lime" : "plain";

/** The clock, for local times: starts at the server's reading so the first paint matches, then ticks. */
function useNow(start: number) {
  const [now, setNow] = useState(start);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  return new Date(now);
}

export function CallingDesk({ rows, lists, week, today, now: startNow, me, people, tab: first }: DeskProps) {
  const now = useNow(startNow);
  const [tab, setTab] = useState<Tab>(TABS.some(([k]) => k === first) && (first !== "lists" || me.lead) ? (first as Tab) : "day");
  const [openId, setOpenId] = useState<string | null>(null);
  const waiting = rows.filter((r) => r.stage === "requested").length;
  const due = rows.filter((r) => r.ownerId === me.id && isDue(r, today)).length;
  const badge: Partial<Record<Tab, number>> = { day: due, sessions: waiting };
  const open = rows.find((r) => r.id === openId);
  const shared = { rows, lists, today, now, me, people, open: setOpenId };

  return (
    <>
      <div className="mx-auto max-w-[1280px] px-4 pt-6 lg:px-8 lg:pt-8">
        <PageHeader title="Cold calling" lead="Who to contact today, what to say, and what happened. Anyone who replies moves into the CRM." />
        <nav aria-label="Calling Desk views" className="-mx-1 mb-1 flex gap-1 overflow-x-auto px-1 pb-1">
          {TABS.filter(([k]) => k !== "lists" || me.lead).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              aria-current={tab === k ? "page" : undefined}
              className={cn("rounded-full border-2 border-transparent px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap text-slate hover:text-ink", tab === k && "border-ink bg-ink text-white hover:text-white")}
            >
              {label}
              {!!badge[k] && <span className="ml-1.5 rounded-full bg-pink px-1.5 font-mono text-[11px] text-white">{badge[k]}</span>}
            </button>
          ))}
        </nav>
      </div>
      <main className="mx-auto max-w-[1280px] px-4 pt-4 pb-20 lg:px-8">
        {tab === "day" && <MyDay {...shared} week={week} toLists={() => setTab("lists")} />}
        {tab === "prospects" && <Prospects {...shared} />}
        {tab === "sessions" && <Sessions {...shared} />}
        {tab === "results" && <Results rows={rows} lists={lists} week={week} me={me} />}
        {tab === "lists" && me.lead && <Lists lists={lists} rows={rows} />}
      </main>
      <Dialog open={openId !== null} onClose={() => setOpenId(null)} title={open?.name ?? "Prospect"} side>
        {openId && <ProspectPanel key={openId} id={openId} row={open} today={today} now={now} me={me} people={people} onClose={() => setOpenId(null)} />}
      </Dialog>
    </>
  );
}

type Shared = { rows: ProspectRow[]; lists: ProspectList[]; today: string; now: Date; me: Me; people: Person[]; open: (id: string) => void };

/* ── One prospect in a list ──────────────────────────────────────────── */

function Row({ r, lists, today, now, me, people, open }: Omit<Shared, "rows"> & { r: ProspectRow }) {
  const list = lists.find((l) => l.id === r.listId);
  const time = localTime(marketOf(list?.market ?? "").tz, now);
  const owner = people.find((p) => p.id === r.ownerId);
  const calling = Boolean(r.callDate) && r.callDate <= today && callable(r);
  return (
    <li>
      <button type="button" onClick={() => open(r.id)} className="grid w-full gap-x-4 gap-y-1.5 px-1 py-3 text-left hover:bg-paper/50 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_250px] sm:items-center sm:px-3">
        <span className="min-w-0">
          <b className="block truncate font-semibold">{r.name}</b>
          <span className="block truncate text-xs text-slate">{[r.decisionMaker, r.area].filter(Boolean).join(" · ") || r.type}</span>
        </span>
        <span className="min-w-0 text-sm">
          <span className="flex items-center gap-1.5 truncate">
            {calling && <Phone className="size-3.5 flex-none text-pink" aria-hidden />}
            <span className="truncate">{calling ? "Ring them again" : nextStep(r) || stageLabel(r.stage)}</span>
          </span>
          <span className="block truncate text-xs text-slate">
            {list?.name}, {time.text} there
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-2 sm:justify-end">
          <DueChip due={dueDate(r)} today={today} />
          <Pill tone={stageTone(r.stage)}>{stageLabel(r.stage)}</Pill>
          {r.tier && <Pill title={r.tier}>{r.tier.charAt(0)}</Pill>}
          {me.lead && owner && <Avatar name={owner.name} />}
        </span>
      </button>
    </li>
  );
}

const sorted = (rows: ProspectRow[]) =>
  rows
    .map((r) => ({ r, due: dueDate(r), tier: r.tier, rank: r.rank }))
    .sort(byPriority)
    .map((x) => x.r);

function RowList({ items, empty, limit = 50, ...p }: Omit<Shared, "rows"> & { items: ProspectRow[]; empty: React.ReactNode; limit?: number }) {
  const [shown, setShown] = useState(limit);
  if (!items.length) return <>{empty}</>;
  return (
    <>
      <ul className="divide-y divide-ink/10">
        {items.slice(0, shown).map((r) => (
          <Row key={r.id} r={r} {...p} />
        ))}
      </ul>
      {items.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + 50)} className={cn(btn.base, btn.plain, btn.sm, "mt-3")}>
          Show {Math.min(50, items.length - shown)} more
        </button>
      )}
    </>
  );
}

/* ── My day ──────────────────────────────────────────────────────────── */

function MyDay({ week, toLists, ...p }: Shared & { week: CallerWeek[]; toLists: () => void }) {
  const { rows, lists, today, me, open } = p;
  const { pending, run } = useRun();
  const toast = useToast();
  const [list, setList] = useState("");
  const mine = sorted(rows.filter((r) => r.ownerId === me.id));
  const due = mine.filter((r) => isDue(r, today));
  const next = mine.filter((r) => dueDate(r) > today);
  const pool = rows.filter((r) => r.ownerId === null && POOL.includes(r.stage) && !["research", "nurture"].includes(r.stage) && (!list || r.listId === list));
  const my = week.find((w) => w.userId === me.id);

  const take = () =>
    run(async () => {
      const r = await takeNext(list);
      if (r.ok && r.id) open(r.id);
      return r;
    }).catch(() => toast("Couldn't reach HQ. Try again."));

  if (!rows.length)
    return (
      <EmptyNote title="No prospects yet.">
        {me.lead ? "Add your first list from a spreadsheet." : "An Owner, Admin or Sales person adds the lists. They'll show up here."}
        {me.lead && (
          <button type="button" onClick={toLists} className={cn(btn.base, btn.primary, "mt-3")}>
            Add a list
          </button>
        )}
      </EmptyNote>
    );

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="grid gap-5">
        <Panel title="Due now" aside={due.length ? `${due.length} to do` : undefined}>
          <RowList {...p} items={due} empty={<EmptyNote title="Nothing due.">{pool.length ? "Take the next prospect to get going." : "You're up to date."}</EmptyNote>} />
        </Panel>
        {next.length > 0 && (
          <Panel title="Coming up">
            <RowList {...p} items={next} empty={null} limit={10} />
          </Panel>
        )}
      </div>
      <aside className="grid gap-5 max-lg:order-first">
        <section className="rounded-[20px] border-2 border-ink bg-lime p-4 lg:p-5">
          <h2 className="text-lg font-bold tracking-[-0.02em]">{pool.length} ready in the pool</h2>
          <p className="mt-1 text-sm">You get the one due first, best fit on top. Once you take them, nobody else will contact them.</p>
          {lists.length > 1 && (
            <select aria-label="From which list" value={list} onChange={(e) => setList(e.target.value)} className="mt-3 w-full rounded-full border-2 border-ink bg-white px-3 py-1.5 text-sm font-semibold max-sm:text-base">
              <option value="">Any list</option>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          )}
          <button type="button" disabled={pending || !pool.length} onClick={take} className={cn(btn.base, btn.primary, "mt-3 min-h-11 w-full")}>
            <PhoneCall className="size-4" aria-hidden /> Take the next prospect
          </button>
        </section>
        <Panel title="Your week">
          <dl className="grid grid-cols-2 gap-3">
            {(
              [
                ["Calls", my?.calls],
                ["Messages sent", my?.touches],
                ["Replies", my?.replies],
                ["Sessions asked for", my?.requests],
              ] as const
            ).map(([l, n]) => (
              <div key={l}>
                <dd className="text-2xl font-bold tabular-nums">{n ?? 0}</dd>
                <dt className="text-xs text-slate">{l}</dt>
              </div>
            ))}
          </dl>
        </Panel>
      </aside>
    </div>
  );
}

/* ── Prospects ───────────────────────────────────────────────────────── */

const select = "rounded-full border-2 border-ink bg-white px-3 py-1.5 text-sm font-semibold max-sm:text-base";

function Prospects(p: Shared) {
  const { rows, lists, me, people } = p;
  const [who, setWho] = useState(me.lead ? "" : "mine");
  const [list, setList] = useState("");
  const [stage, setStage] = useState("open");
  const [tier, setTier] = useState("");
  const [q, setQ] = useState("");
  const tiers = [...new Set(rows.map((r) => r.tier.charAt(0)).filter(Boolean))].sort();
  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    return sorted(
      rows.filter(
        (r) =>
          (!who || (who === "mine" ? r.ownerId === me.id : who === "pool" ? r.ownerId === null : r.ownerId === Number(who))) &&
          (!list || r.listId === list) &&
          (!stage || (stage === "open" ? !CLOSED.includes(r.stage) : r.stage === stage)) &&
          (!tier || r.tier.startsWith(tier)) &&
          (!s || [r.name, r.decisionMaker, r.area, r.type, r.email, r.phone, r.instagram].join(" ").toLowerCase().includes(s)),
      ),
    );
  }, [rows, who, list, stage, tier, q, me.id]);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <select aria-label="Whose" value={who} onChange={(e) => setWho(e.target.value)} className={select}>
          <option value="">{me.lead ? "Everyone's" : "Mine and the pool"}</option>
          <option value="mine">Mine</option>
          <option value="pool">In the pool</option>
          {me.lead &&
            people
              .filter((x) => x.id !== me.id)
              .map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
        </select>
        <select aria-label="List" value={list} onChange={(e) => setList(e.target.value)} className={cn(select, "max-w-full")}>
          <option value="">All lists</option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <select aria-label="Stage" value={stage} onChange={(e) => setStage(e.target.value)} className={select}>
          <option value="open">Still open</option>
          <option value="">All stages</option>
          {PROSPECT_STAGES.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        {tiers.length > 1 && (
          <select aria-label="Tier" value={tier} onChange={(e) => setTier(e.target.value)} className={select}>
            <option value="">All tiers</option>
            {tiers.map((t) => (
              <option key={t} value={t}>
                Tier {t}
              </option>
            ))}
          </select>
        )}
        <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-full border-2 border-ink bg-white px-3">
          <Search className="size-4 text-slate" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, area or number" aria-label="Search prospects" className="min-w-0 flex-1 bg-transparent py-1.5 outline-none max-sm:text-base" />
        </label>
      </div>
      <Panel aside={`${items.length} prospect${items.length === 1 ? "" : "s"}`}>
        {/* a new filter starts from the top again */}
        <RowList key={[who, list, stage, tier, q].join("|")} {...p} items={items} empty={<EmptyNote title="Nobody matches.">Clear a filter or the search.</EmptyNote>} />
      </Panel>
    </>
  );
}

/* ── Session requests ────────────────────────────────────────────────── */

function Sessions(p: Shared) {
  const { rows, me } = p;
  const waiting = rows.filter((r) => r.stage === "requested");
  const answered = rows.filter((r) => r.request && r.request.status !== "waiting").sort((a, b) => (b.request!.at ?? "").localeCompare(a.request!.at ?? ""));
  return (
    <div className="grid gap-5">
      <Panel title="Waiting for a time" aside={me.lead ? "Open one to confirm the date" : "The team confirms the date"}>
        {waiting.length ? (
          <ul className="divide-y divide-ink/10">
            {waiting.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => p.open(r.id)} className="grid w-full gap-1 px-1 py-3 text-left hover:bg-paper/50 sm:px-3">
                  <b className="font-semibold">{r.name}</b>
                  <span className="text-sm">{r.request?.times}</span>
                  <span className="text-xs text-slate">Asked by {r.request?.by}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyNote title="No requests waiting.">When a prospect agrees to a Visibility Session, the request shows here.</EmptyNote>
        )}
      </Panel>
      {answered.length > 0 && (
        <Panel title="Answered">
          <RowList {...p} items={answered} empty={null} limit={20} />
        </Panel>
      )}
    </div>
  );
}

/* ── Results ─────────────────────────────────────────────────────────── */

function Results({ rows, lists, week, me }: { rows: ProspectRow[]; lists: ProspectList[]; week: CallerWeek[]; me: Me }) {
  const r = pipeline(rows, lists);
  const th = "border-b-2 border-ink px-3 py-2.5 font-bold";
  const num = "px-3 py-2 text-right tabular-nums";
  return (
    <div className="grid gap-5">
      <section aria-label="Totals" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            [me.lead ? "Prospects" : "Yours and the pool", r.total],
            ["Contacted", r.contacted],
            ["Replied", r.replied],
            ["Reply rate", `${r.rate}%`],
          ] as const
        ).map(([l, n]) => (
          <div key={l} className="rounded-[20px] border-2 border-ink bg-white p-4">
            <b className="block text-3xl font-bold tracking-[-0.03em] tabular-nums">{n}</b>
            <span className="text-sm text-slate">{l}</span>
          </div>
        ))}
      </section>
      <Panel title={me.lead ? "The team this week" : "Your week"}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="text-left text-xs text-slate">
                <th className={th}>Person</th>
                {["Calls", "Messages", "Replies", "Sessions asked for", "Holding"].map((h) => (
                  <th key={h} className={cn(th, "text-right")}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {week.map((w) => (
                <tr key={w.userId} className="border-b border-ink/10">
                  <td className="px-3 py-2 font-medium">{w.name}</td>
                  {[w.calls, w.touches, w.replies, w.requests, w.holding].map((n, i) => (
                    <td key={i} className={num}>
                      {n}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      {lists.length > 0 && (
        <Panel title="Where everyone is">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="text-left text-xs text-slate">
                  <th className={th}>Stage</th>
                  {lists.map((l) => (
                    <th key={l.id} className={cn(th, "text-right")}>
                      {l.name}
                    </th>
                  ))}
                  <th className={cn(th, "text-right")}>All</th>
                </tr>
              </thead>
              <tbody>
                {r.stages
                  .filter((s) => s.all > 0)
                  .map((s) => (
                    <tr key={s.key} className="border-b border-ink/10">
                      <td className="px-3 py-2">
                        <Pill tone={stageTone(s.key)}>{s.label}</Pill>
                      </td>
                      {s.by.map((n, i) => (
                        <td key={lists[i].id} className={cn(num, !n && "text-slate/50")}>
                          {n}
                        </td>
                      ))}
                      <td className={cn(num, "font-semibold")}>{s.all}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
