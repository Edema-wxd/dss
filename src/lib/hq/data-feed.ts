import "server-only";
import { db } from "../desk/db";
import { readSheetRanges } from "../desk/sheets";
import { captionTitle, sheetNum, sheetRows } from "./marketing-model";

// The daily social and website sync (HQ's scheduled task 02): copies the "DSS HQ Data Feed"
// Google Sheet into the Marketing tables. Never deletes anything. Typed-in numbers stay unless
// the feed sends that account and month.

const RANGES = ["accounts_monthly!A1:M", "accounts_daily!A1:M", "posts!A1:O", "website_monthly!A1:J", "website_pages!A1:F", "website_sources!A1:F", "sync_status!A1:E"];
const METRICS = ["followers", "reach", "impressions", "engagements", "posts", "profile_visits", "link_clicks", "leads"] as const;

type Row = Record<string, string>;
const metricsOf = (r: Row) => [r.followers, r.reach, r.views, r.engagements, r.posts, r.profile_visits, r.link_clicks, r.leads].map(sheetNum);

export async function runDataFeed(spreadsheetId: string) {
  const tabs = await readSheetRanges(spreadsheetId, RANGES);
  const rows = Object.fromEntries(Object.entries(tabs).map(([k, v]) => [k, sheetRows(v)])) as Record<string, Row[]>;
  const read = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v.length]));
  if (!Object.values(rows).some((v) => v.length)) return { ok: true, read, written: {}, note: "Nothing to sync yet" };
  const q = await db();
  const written: Record<string, number> = {};
  const count = (k: string) => (written[k] = (written[k] ?? 0) + 1);
  // One read, then every table's rows in one batch: one upsert per table rather than one per
  // sheet row. Rows that land on the same key are folded in JS first, the way one upsert after
  // another would have left them.

  // the account a row belongs to: same platform (and handle when there are several), else a new "<platform>-main"
  const accounts = (await q.query(`select id, platform, handle from hq_mkt_accounts`)) as { id: string; platform: string; handle: string }[];
  const newAccounts: { id: string; platform: string; handle: string }[] = [];
  const accountFor = (r: Row) => {
    const platform = (r.platform || "").toLowerCase();
    if (!platform) return null;
    const same = accounts.filter((a) => a.platform === platform);
    const hit = same.length > 1 ? same.find((a) => a.handle === r.handle) ?? same[0] : same[0];
    if (hit) return hit.id;
    const id = `${platform}-main`;
    newAccounts.push({ id, platform, handle: r.handle ?? "" });
    accounts.push({ id, platform, handle: r.handle ?? "" });
    count("accounts");
    return id;
  };
  const metricCols = (r: Row) => Object.fromEntries(metricsOf(r).map((v, i) => [METRICS[i], v]));

  // an empty leads cell keeps leads someone typed in (or an earlier row for the same month gave)
  const stats = new Map<string, Record<string, unknown>>();
  for (const r of rows.accounts_monthly ?? []) {
    const acc = accountFor(r);
    if (!acc || !/^\d{4}-\d{2}$/.test(r.month ?? "")) continue;
    const key = `${acc}\n${r.month}`;
    const row: Record<string, unknown> = { account_id: acc, month: r.month, ...metricCols(r), at: r.synced_at || null };
    stats.set(key, { ...row, leads: row.leads ?? stats.get(key)?.leads ?? null });
    count("stats");
  }

  const since = new Date(Date.now() - 200 * 864e5).toISOString().slice(0, 10);
  const daily = new Map<string, Record<string, unknown>>();
  for (const r of rows.accounts_daily ?? []) {
    const acc = accountFor(r);
    if (!acc || !/^\d{4}-\d{2}-\d{2}$/.test(r.date ?? "") || r.date < since) continue;
    daily.set(`${acc}\n${r.date}`, { account_id: acc, date: r.date, ...metricCols(r), at: r.synced_at || null });
    count("daily");
  }

  // a post seen twice keeps what it was first added with, and the latest numbers
  const posts = new Map<string, Record<string, unknown>>();
  for (const r of rows.posts ?? []) {
    const platform = (r.platform || "").toLowerCase();
    if (!platform || !r.post_id) continue;
    const at = r.published_at || "";
    const [reach, engagements, saves, leads, views, likes, comments, shares] = [r.reach, r.engagements, r.saves, r.leads, r.views, r.likes, r.comments, r.shares].map(sheetNum);
    const id = `ext_${platform}_${r.post_id}`;
    const first = posts.get(id) ?? {
      id,
      title: captionTitle(r.caption || ""),
      platform,
      format: r.format || "",
      date: /^\d{4}-\d{2}-\d{2}/.test(at) ? at.slice(0, 10) : null,
      time: at.slice(11, 16),
      external_id: r.post_id,
    };
    posts.set(id, { ...first, link: r.permalink || "", reach, engagements, saves, leads, views, likes, comments, shares });
    count("posts");
  }

  const web = new Map<string, unknown>();
  for (const r of rows.website_monthly ?? []) {
    if (!/^\d{4}-\d{2}$/.test(r.month ?? "")) continue;
    const pages = (rows.website_pages ?? [])
      .filter((p) => p.month === r.month)
      .map((p) => ({ path: p.path, title: p.title, views: sheetNum(p.views) ?? 0, users: sheetNum(p.users) ?? 0 }))
      .sort((a, b) => b.views - a.views)
      .slice(0, 20);
    const sources = (rows.website_sources ?? [])
      .filter((p) => p.month === r.month)
      .map((p) => ({ source: p.source, sessions: sheetNum(p.sessions) ?? 0, users: sheetNum(p.users) ?? 0, keyEvents: sheetNum(p.key_events) ?? 0 }))
      .sort((a, b) => b.sessions - a.sessions)
      .slice(0, 20);
    const data = {
      month: r.month,
      sessions: sheetNum(r.sessions),
      users: sheetNum(r.users),
      newUsers: sheetNum(r.new_users),
      engagedSessions: sheetNum(r.engaged_sessions),
      engagementRate: sheetNum(r.engagement_rate),
      avgEngagementSeconds: sheetNum(r.avg_engagement_seconds),
      keyEvents: sheetNum(r.key_events),
      topKeyEvent: r.top_key_event || "",
      pages,
      sources,
    };
    // the same round trip through JSON the column would give it
    web.set(r.month, { month: r.month, data: JSON.parse(JSON.stringify(data)) });
    count("web");
  }

  const sync = new Map<string, unknown>();
  for (const r of rows.sync_status ?? []) {
    if (!r.platform) continue;
    const platform = r.platform.toLowerCase();
    sync.set(platform, { platform, status: r.status || "", last_success_at: r.last_success_at || null, message: r.message || "", rows: sheetNum(r.rows_written) });
    count("sync");
  }

  const metricTypes = METRICS.map((m) => `${m} numeric`).join(", ");
  const statements: [string, unknown[]][] = [];
  const add = (list: unknown[], text: string) => list.length && statements.push([text, [JSON.stringify(list)]]);
  add(
    newAccounts,
    `insert into hq_mkt_accounts (id, platform, handle) select id, platform, handle from jsonb_to_recordset($1::jsonb) as t(id text, platform text, handle text)
     on conflict (id) do nothing`,
  );
  add(
    [...stats.values()],
    `insert into hq_mkt_stats (account_id, month, ${METRICS.join(", ")}, source, at)
     select account_id, month, ${METRICS.join(", ")}, 'api', coalesce(at, now()) from jsonb_to_recordset($1::jsonb) as t(account_id text, month text, ${metricTypes}, at timestamptz)
     on conflict (account_id, month) do update set followers = excluded.followers, reach = excluded.reach, impressions = excluded.impressions,
       engagements = excluded.engagements, posts = excluded.posts, profile_visits = excluded.profile_visits, link_clicks = excluded.link_clicks,
       leads = coalesce(excluded.leads, hq_mkt_stats.leads), source = 'api', at = excluded.at`,
  );
  add(
    [...daily.values()],
    `insert into hq_mkt_daily (account_id, date, ${METRICS.join(", ")}, source, at)
     select account_id, date, ${METRICS.join(", ")}, 'api', coalesce(at, now()) from jsonb_to_recordset($1::jsonb) as t(account_id text, date date, ${metricTypes}, at timestamptz)
     on conflict (account_id, date) do update set followers = excluded.followers, reach = excluded.reach, impressions = excluded.impressions,
       engagements = excluded.engagements, posts = excluded.posts, profile_visits = excluded.profile_visits, link_clicks = excluded.link_clicks,
       leads = excluded.leads, at = excluded.at`,
  );
  // the team may have edited the title, pillar or owner, so an update only touches the numbers, link and status
  add(
    [...posts.values()],
    `insert into hq_mkt_posts (id, title, platform, format, date, time, status, link, reach, engagements, saves, leads, views, likes, comments, shares, external_id, source)
     select id, title, platform, format, date, time, 'published', link, reach, engagements, saves, leads, views, likes, comments, shares, external_id, 'api'
     from jsonb_to_recordset($1::jsonb) as t(id text, title text, platform text, format text, date date, time text, link text, reach numeric, engagements numeric,
       saves numeric, leads numeric, views numeric, likes numeric, comments numeric, shares numeric, external_id text)
     on conflict (id) do update set status = 'published', link = excluded.link, reach = excluded.reach, engagements = excluded.engagements,
       saves = excluded.saves, leads = excluded.leads, views = excluded.views, likes = excluded.likes, comments = excluded.comments,
       shares = excluded.shares, updated_at = now()`,
  );
  add(
    [...web.values()],
    `insert into hq_mkt_web (month, data, source, synced_at) select month, data, 'api', now() from jsonb_to_recordset($1::jsonb) as t(month text, data jsonb)
     on conflict (month) do update set data = excluded.data, synced_at = now()`,
  );
  add(
    [...sync.values()],
    `insert into hq_mkt_sync (platform, status, last_success_at, message, rows, at)
     select platform, status, last_success_at, message, rows, now() from jsonb_to_recordset($1::jsonb) as t(platform text, status text, last_success_at timestamptz, message text, rows integer)
     on conflict (platform) do update set status = excluded.status, last_success_at = excluded.last_success_at, message = excluded.message, rows = excluded.rows, at = now()`,
  );
  await q.batch(statements);
  return { ok: true, read, written };
}
