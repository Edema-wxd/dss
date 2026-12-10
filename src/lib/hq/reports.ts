import "server-only";
import { db } from "../desk/db";
import { type Read, combine, read, readAll } from "../driver";
import { generalRead, kpisRead, tasksRead } from "./data";
import { type LoadedBooks, booksRead } from "./finance";
import { addMonth, finance } from "./finance-model";
import { listAccounts, listAds, listMonthStats, listPosts, listWeb } from "./marketing";
import { PLATFORMS } from "./marketing-model";
import { REP_TYPES, type RepType, type Report, type ReportData, buildReport } from "./report-model";
import { label } from "./sales-model";
import { lagosToday } from "./work";

// The report archive (hq_reports). One report per type and month, kept as it was when filed.
// Callers check access first (repCan).

const day = (col: string) => `coalesce(to_char(${col} at time zone 'Africa/Lagos', 'YYYY-MM-DD'), '')`;
const iso = (col: string) => `coalesce(to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '')`;

const plainDay = (col: string) => `coalesce(to_char(${col}, 'YYYY-MM-DD'), '')`;
const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

// The lists a report needs, cut to the fields it uses and mapped as listPeople, listContactsFull,
// listClientsFull and listTalents map them, so they go in the same round trip as the rest.
const peopleRead = read(`select id::int, name, active from desk_users order by name`, [], (rows) =>
  rows.filter((p) => p.active).map((p) => ({ id: p.id as number, name: p.name as string })),
);
const contactsRead = read(
  `select id, kind, name, company, stage, ${iso("created_at")} as "createdAt", ${iso("won_at")} as "wonAt", source, value, currency,
     ${plainDay("next_date")} as "nextDate", owner_id::int as "ownerId" from hq_contacts order by next_date nulls last, name`,
  [],
  (rows) => rows.map((c) => ({ ...c, value: num(c.value), kind: c.kind || "sales" }) as ReportData["contacts"][number]),
);
const clientsRead = read(
  `select id, name, service, status, health, ${plainDay("end_date")} as "endDate", fee, currency, billing from hq_clients order by name`,
  [],
  (rows) => rows.map((c) => ({ ...c, fee: num(c.fee), status: c.status || "active", billing: c.billing || "monthly" }) as ReportData["clients"][number]),
);
const talentsRead = read(`select id, name from hq_talents order by name`, [], (rows) => rows as ReportData["talents"]);
const kpiLogsRead = read(`select kpi_id as "kpiId", period_key as "periodKey", value from hq_kpi_logs`, [], (rows) =>
  rows.map((l) => ({ kpiId: l.kpiId as string, periodKey: l.periodKey as string, value: Number(l.value) })),
);
const touchesRead = read(
  `select actor_id::int as "userId", ref_id as "refId", substr(action, 10) as type, ${day("at")} as day from desk_audit where ref_type = 'contact' and action like 'activity.%'`,
  [],
  (rows) => rows.map((t) => ({ userId: t.userId as number | null, refId: t.refId as string, type: t.type as string, day: t.day as string })),
);
const dealsRead = read(
  `select talent_id as "talentId", brand, stage, fee, currency, commission_pct as "commissionPct", ${day("updated_at")} as "updatedAt" from hq_deals`,
  [],
  (rows) => rows.map((x) => ({ ...x, fee: x.fee === null ? null : Number(x.fee), commissionPct: x.commissionPct === null ? null : Number(x.commissionPct) })) as ReportData["deals"],
);
const noBooks: Read<LoadedBooks | null> = combine([], () => null);

/**
 * Everything a report reads. `withMoney` adds Finance; without it money lines are left out (and
 * the books aren't read). The database reads go in one round trip; Marketing's lists alongside.
 */
export async function loadReportData(withMoney: boolean, today = lagosToday()): Promise<ReportData> {
  const [[general, books, people, tasks, contacts, clients, talents, kpis, kpiLogs, touches, deals], accounts, stats, posts, ads, web] = await Promise.all([
    db().then((q) =>
      readAll(q, [
        generalRead,
        withMoney ? booksRead(true, today) : noBooks,
        peopleRead,
        tasksRead({ doneSince: addMonth(today.slice(0, 7), -14) + "-01" }),
        contactsRead,
        clientsRead,
        talentsRead,
        kpisRead,
        kpiLogsRead,
        touchesRead,
        dealsRead,
      ]),
    ),
    listAccounts(),
    listMonthStats(),
    listPosts(),
    listAds(),
    listWeb(),
  ]);
  // Each account on its own: naira first, then dollars and pounds. Nothing is converted.
  const f = books ? finance(books, "NGN") : null;
  const others = books ? (["USD", "GBP"] as const).map((c) => finance(books, c)) : [];
  return {
    today,
    monthlyGoal: Number(general.monthlyGoal) || 20000000,
    f,
    others,
    people,
    tasks: tasks.map((t) => ({ assigneeId: t.assigneeId, status: t.status, doneDay: t.doneDay, due: t.due, clientId: t.clientId })),
    contacts: contacts.map((c) => ({ id: c.id, kind: c.kind, name: c.name, company: c.company, stage: c.stage, createdAt: c.createdAt, wonAt: c.wonAt, source: c.source, value: c.value, currency: c.currency, nextDate: c.nextDate, ownerId: c.ownerId })),
    touches,
    clients: clients.map((c) => ({ id: c.id, name: c.name, service: c.service, status: c.status, health: c.health, endDate: c.endDate, fee: c.fee, currency: c.currency, billing: c.billing })),
    deals,
    talents: talents.map((t) => ({ id: t.id, name: t.name })),
    kpis,
    kpiLogs,
    mkt: {
      accounts,
      stats,
      posts,
      ads,
      web,
      platformName: (k: string) => label(PLATFORMS, k, k),
    },
  };
}

export type ReportRow = { id: string; type: RepType; month: string; title: string; slideCount: number; auto: boolean; byName: string; createdAt: string };

export async function listReports(types: readonly string[]): Promise<ReportRow[]> {
  if (!types.length) return [];
  const rows = await (await db()).query(
    `select r.id, r.area as type, r.month, r.title, jsonb_array_length(r.slides)::int as "slideCount", r.auto, coalesce(u.name, '') as "byName", ${iso("r.created_at")} as "createdAt"
     from hq_reports r left join desk_users u on u.id = r.by_id where r.area = any($1::text[]) order by r.month desc, r.area`,
    [types],
  );
  return rows as ReportRow[];
}

export async function getReport(id: string): Promise<(Report & { id: string }) | null> {
  const rows = await (await db()).query(`select id, area as type, month, title, slides from hq_reports where id = $1`, [id]);
  return (rows[0] as (Report & { id: string }) | undefined) ?? null;
}

/** A report built, and the statement that files it (replacing any earlier one for the same type and month). */
function reportStmt(type: RepType, m: string, data: ReportData, by: number | null, auto: boolean) {
  const rep = buildReport(type, m, data);
  const id = `${type}_${m}`;
  const stmt: [string, unknown[]] = [
    `insert into hq_reports (id, area, month, title, slides, auto, by_id, created_at) values ($1, $2, $3, $4, $5::jsonb, $6, $7, now())
     on conflict (id) do update set title = excluded.title, slides = excluded.slides, auto = excluded.auto, by_id = excluded.by_id, created_at = now()`,
    [id, type, m, rep.title, JSON.stringify(rep.slides), auto, by],
  ];
  return { rep: { ...rep, id }, stmt };
}

/** Builds and files a report, replacing any earlier one for the same type and month. */
export async function saveReport(type: RepType, m: string, data: ReportData, by: number | null, auto = false) {
  const { rep, stmt } = reportStmt(type, m, data, by, auto);
  await (await db()).query(...stmt);
  return rep;
}

/**
 * Files last month's reports that aren't in the archive yet (HQ's autoArchive). Runs from the
 * monthly job, and when someone who can file opens Reports. Returns the types considered.
 * `listed` is the archive as the caller already has it (listReports for at least `types`), to
 * save reading it again. All of the month's reports are filed in one batch.
 */
export async function fileLastMonth(
  types: readonly RepType[] = REP_TYPES.map(([k]) => k),
  withMoney = true,
  today = lagosToday(),
  listed?: readonly Pick<ReportRow, "type" | "month">[],
) {
  const m = addMonth(today.slice(0, 7), -1);
  const have = new Set(
    listed
      ? listed.filter((r) => r.month === m).map((r) => String(r.type))
      : (await (await db()).query(`select area from hq_reports where month = $1`, [m])).map((r) => String(r.area)),
  );
  const todo = types.filter((t) => !have.has(t));
  if (!todo.length) return [];
  // money only when whoever triggers it has Finance (the monthly job does)
  const data = await loadReportData(withMoney && (todo.includes("finance") || todo.includes("overview")), today);
  const write: [string, unknown[]][] = [];
  let failed: unknown = null;
  for (const t of todo) {
    if (t === "finance" && !data.f) continue;
    try {
      write.push(reportStmt(t, m, data, null, true).stmt);
    } catch (e) {
      // the ones built before it are still filed, as when each was saved on its own
      failed = e;
      break;
    }
  }
  if (write.length) await (await db()).batch(write);
  if (failed) throw failed;
  return todo;
}
