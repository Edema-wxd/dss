# Digital Savvy Studios

This repository holds three things, split across three branches (see [Where it runs](#where-it-runs)):

| Part | Address | Who uses it |
| --- | --- | --- |
| **The website** | `/` | The public. Landing page, Visibility Session application form, checklist pop-up. |
| **Session Desk** | `/session-desk` | Staff. Visibility Session applications, checklist leads, sent emails, and the settings the website reads (sessions left, waitlist, booking link). |
| **Calling Desk** | `/calling-desk` | Cold Callers, and the Owners, Admins and Sales people who run calling. Cold outreach prospects, what to send or say next, call results and session requests. |
| **DSS HQ** | `/savvy-hq`, or the root of `savvy-hq.digitalsavvystudios.com` | Staff. The studio's internal app: tasks, CRM, clients, talent, marketing, finance, invoices, reports, plans, attendance, leave, messages. |

The two desks and HQ share one set of accounts, one sign-in cookie and one set of roles. The old `/admin` addresses redirect to them.

The website lives on `main`. HQ and both desks live on `admin`. `dev` holds both together. **Read the [branch rules](#branch-rules) before changing anything.**

This README is the handover document. If you are taking the project over, read [Where it runs](#where-it-runs), [Settings and secrets](#settings-and-secrets) and [Unfinished work](#unfinished-work) first.

---

## Contents

1. [Where it runs](#where-it-runs)
2. [Running it on your machine](#running-it-on-your-machine)
3. [Settings and secrets](#settings-and-secrets)
4. [How the code is laid out](#how-the-code-is-laid-out)
5. [Accounts, roles and access](#accounts-roles-and-access)
6. [HQ areas](#hq-areas)
7. [The database](#the-database)
8. [Scheduled jobs](#scheduled-jobs)
9. [Files and PDFs](#files-and-pdfs)
10. [Email, push notifications, Google Sheets, Kit](#email-push-notifications-google-sheets-kit)
11. [The Cloudflare build](#the-cloudflare-build)
12. [Tests and CI](#tests-and-ci)
13. [How changes ship](#how-changes-ship)
14. [Unfinished work](#unfinished-work)
15. [Troubleshooting](#troubleshooting)

---

## Where it runs

Three branches, kept **separate**. Each one is hosted on its own, and none of them is merged into another as a whole.

| Branch | Holds | Host | Address | Database |
| --- | --- | --- | --- | --- |
| `main` | **Customer-facing only:** the landing page, the application form, the checklist, and anything else clients and the public see. | Vercel, project `dss`, production | www.digitalsavvystudios.com | Production Neon |
| `admin` | **Admin-facing only:** DSS HQ, the Session Desk and everything staff use, including the scheduled jobs. | Cloudflare Workers, **free plan**, Worker `dss-hq` | savvy-hq.digitalsavvystudios.com (also `dss-hq.<account>.workers.dev`) | Production Neon |
| `dev` | **Both** the website and HQ together. | Vercel, project `dss`, branch deployment | dev.digitalsavvystudios.com | Dev Neon (a separate database with test records) |

Why HQ is on Cloudflare: Vercel's Hobby plan allows one production branch per project and its function/CPU allowance was nearly used up. Cloudflare's free Workers plan costs nothing, but it has hard limits (see [The Cloudflare build](#the-cloudflare-build)).

On the HQ address (`savvy-hq.` host), `src/proxy.ts` rewrites every path into `/savvy-hq`, so HQ opens at `/`. The Session Desk and the API routes keep their own paths.

DNS for `digitalsavvystudios.com` is on Cloudflare.

### Branch rules

Pick the branch by **who the change is for**:

| The change is… | Branch from | Pull request into |
| --- | --- | --- |
| **Admin only:** HQ, the Session Desk, staff emails, scheduled jobs, the Cloudflare setup. | `admin` | `admin` |
| **Customer-facing only:** the landing page, copy, the application form, the checklist, anything the public sees. | `main` | `main` |
| **Both at once, and it can't be split:** for example, a new field on the application form that HQ must also show. | `dev` | `dev` |

**`dev` is the last resort.** Use it only when the admin and customer-facing halves are linked and can't each be done on their own branch. After testing on dev.digitalsavvystudios.com, carry each half to its own branch: open a matching pull request into `main` with the website half, and one into `admin` with the HQ half (`git cherry-pick` the commits, or copy the changed files).

- **Never merge whole branches into each other.** Don't merge `dev` into `main` or `admin`, and don't merge `main` and `admin` into each other. Each would bring the other side's code along.
- **Keep `dev` current.** After a change lands on `main` or `admin`, merge that branch into `dev`, so `dev` stays the sum of both.

**What the two sides share,** so a change on one side can affect the other:
- **The production database.** The website on `main` writes Visibility Session applications and checklist leads. HQ on `admin` reads them, and CRM turns applications into "New lead" cards when it's opened. Each branch creates its own tables (see [The database](#the-database)). Only *add* tables and columns. Renaming or dropping one breaks the branch that still uses it.
- **The `/api/visibility` contract.** The website form posts to it, and the website reads the public settings (sessions left, waitlist, booking link) from it. Those settings are edited in the Session Desk. Changing the shape of that data is a linked change.
- **Shared code** such as `src/components/ui`, `src/lib/mail.ts` and `src/lib/desk/model.ts` exists on both branches. A fix on one branch doesn't reach the other until it is made there too.

---

## Running it on your machine

You need Node 24 and npm. A local Postgres is only needed for the database tests.

```bash
npm install
```

Create `.env.local` (git ignores it) with at least:

```
DATABASE_URL=postgres://...     # a Neon connection string, or a local Postgres
```

Use the **dev** database, never production, for day-to-day work. Then:

```bash
npm run dev
```

On `admin` or `dev`, open http://localhost:3000/savvy-hq. On `main` there is only the website at http://localhost:3000. On an empty database HQ asks you to create the first account, which becomes the Owner. The Owner adds everyone else on HQ's Team page.

Tables are created automatically on first use (see [The database](#the-database)).

> **This is Next.js 16.** It differs from older Next.js versions. `AGENTS.md` asks anyone (or any AI agent) changing code to read the docs in `node_modules/next/dist/docs/` first. `next dev` rewrites that file, so leave it in place.

### Useful commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server. |
| `npm run build` / `npm start` | Production build for Vercel / Node. |
| `npm run lint` | ESLint. |
| `npm run typecheck` | Generates route types, then runs `tsc`. |
| `npm test` | Vitest unit tests, plus database tests when `TEST_DATABASE_URL` is set. |
| `npm run test:e2e` | Playwright browser tests (needs a local Postgres, see [Tests and CI](#tests-and-ci)). |
| `npm run hq:import -- <export.json> [--dry-run] [--yes]` | Loads an export from the old claude.ai HQ into the database in `DATABASE_URL`. |
| `npm run hq:adopt-sheet -- <copy.json> \| --live [--edits] [--yes]` | Adds rows from the "DSS HQ Records" Google Sheet that HQ doesn't have yet. |
| `npm run build:cloudflare` | Builds the Cloudflare Workers version into `.open-next/`. |
| `npm run preview:cloudflare` | Builds it and runs it locally in workerd. Local settings go in `.dev.vars`. |
| `npm run deploy:cloudflare` | Builds it and deploys it to the `dss-hq` Worker (needs `npx wrangler login`). |

---

## Settings and secrets

Never commit secret values. This repository is **public**: no client data, real figures, exports or names in commits either. Test fixtures are made up.

- **Vercel:** set variables in the `dss` project → Settings → Environment Variables. Use separate values for **Production** (`main`) and **Preview** (`dev`), especially `DATABASE_URL`. A changed value only takes effect after a redeploy.
- **Cloudflare:** set secrets on the Worker with `npx wrangler secret put NAME --name dss-hq`, or in the dashboard as type **Secret**. Plain-text dashboard variables are wiped by the next `wrangler deploy`. Non-secret values live in `wrangler.jsonc` under `vars` (today only `SITE_URL`).
- **Local:** `.env.local` for `next dev` and the scripts, `.dev.vars` for `preview:cloudflare`.

| Variable | Needed for | Without it |
| --- | --- | --- |
| `DATABASE_URL` | Everything. Neon connection string (the pooled one). | The desk and HQ show "The desk isn't connected yet". |
| `SITE_URL` | Links in emails, push notifications and one-tap links. Set it to the address that host serves. | Falls back to www.digitalsavvystudios.com. |
| `CRON_SECRET` | Scheduled jobs (at least 16 characters). The host sends it as `Authorization: Bearer …`. | Every job call is refused. |
| `HQ_LINK_SECRET` | Signs the one-tap Done / Carry / Drop links in the evening check-in email (at least 16 characters). | Falls back to `CRON_SECRET`. With neither, the links aren't sent. |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_PORT` | All email: application replies, checklist, HQ notifications, check-ins. Port defaults to 465. | Emails are skipped; the notifications job returns 503 and leaves the queue alone. |
| `MAIL_FROM`, `HQ_MAIL_FROM` | Optional sender names for the website emails and HQ emails. | Built-in defaults in `src/lib/mail.ts`. |
| `UPLOADTHING_TOKEN` | Chat attachments and stored copies of invoice and report PDFs. | File upload is switched off in Messages; PDFs still download but no copy is kept. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Phone and browser push notifications for Messages. Use a different key pair for each host. | The bell in Messages is hidden. |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY` | Google Sheets: the desk's read-only sheet copy, the Records sheet sync and the Marketing data feed. The Sheets API must be on in the Google Cloud project, and each sheet shared with the service account as Editor. | Sheet features are skipped. |
| `GOOGLE_SHEET_ID` | Optional: which sheet the Session Desk copies to. | A built-in default. |
| `HQ_RECORDS_SHEET_ID` | The "DSS HQ Records" sheet that HQ syncs both ways. **On dev, point it at a test copy, never the real sheet.** | Records sync is off. |
| `KIT_API_KEY`, `KIT_CHECKLIST_TAG_ID` | Adds checklist requesters to Kit with a tag. | Kit is skipped; the checklist still sends. |
| `DSS_TARGET` | Set to `cloudflare` only by the Cloudflare build. Never set it on Vercel. | Normal Vercel/Node build. |
| `TEST_DATABASE_URL`, `E2E_DATABASE_URL` | Tests only (see [Tests and CI](#tests-and-ci)). | Database tests are skipped. |
| `HQ_EXPORT`, `HQ_EXPECT_PROFIT`, `HQ_EXPECT_CASH` | Optional check that Finance reproduces the old HQ's books from a real export (`npx vitest run finance-export`). Real totals stay out of the repo. | That test is skipped. |

---

## How the code is laid out

```
src/
  app/
    page.tsx                     the public website
    api/visibility/              website form posts here; GET returns public settings
    api/cron/*                   scheduled jobs (see Scheduled jobs)
    session-desk/                Session Desk pages and sign-in
    calling-desk/                Calling Desk pages, sign-in and actions
    savvy-hq/login               HQ sign-in (also first-Owner setup)
    savvy-hq/act/[token]         one-tap links from emails
    savvy-hq/(hq)/<area>/        one folder per HQ area, plus PDF, upload and backup routes
    hq.webmanifest/              lets phones add HQ to the Home Screen
  components/
    landing/                     website sections
    desk/                        Session Desk screens
    calling/                     Calling Desk screens
    hq/                          HQ screens, one file per area (shell.tsx is the frame and sidebar)
    ui/                          shared shadcn/Base UI components
  lib/
    driver.ts                    database connection: Neon HTTP on hosts, pg locally
    schema.ts                    every table, and how the schema is applied
    routes.ts                    addresses and redirects (src/proxy.ts applies them, with the savvy-hq host rewrite)
    desk/                        sign-in, sessions, Session Desk logic, Google Sheets copy
    hq/                          HQ logic. *-model.ts files are pure rules with unit tests;
                                 the matching file without "-model" reads and writes the database.
    hq/access.ts                 roles, areas and who can open what
    mail.ts, kit.ts              email and Kit
    uploadthing.ts               UploadThing uploads and deletes, without their SDK
    cron-match.ts                decides which vercel.json jobs are due (used on Cloudflare)
    nodemailer-workers.ts        email on Cloudflare (stands in for nodemailer)
    react-pdf-server-stub.ts     keeps react-pdf out of the Cloudflare server bundle
cloudflare/worker.mjs            Cloudflare entry: the app plus the scheduled-job trigger
scripts/                         hq:import and hq:adopt-sheet
e2e/                             Playwright tests
public/savvy-hq-sw.js            service worker for push notifications
public/fonts/                    fonts used inside invoice and report PDFs
```

Server actions do the writing. Every page and action checks the signed-in person's roles on the server; hiding a button in the UI is never the only protection.

---

## Accounts, roles and access

- Sign-in is email and password (`src/lib/desk/auth.ts`). A sign-in lasts **1 day** from the moment of signing in, and each person can be signed in on at most **2 devices**.
- There are 14 roles (`ROLES` in `src/lib/hq/access.ts`): Owner, Admin, Finance, Operations (EA), Marketing, Operations, Project Manager, Sales, Strategist, Talent Manager, Assistant (VA), Contributor, Contractor, Cold Caller. A person can hold several; they get every area any of their roles allows (`HQ_ROLE_MODULES`).
- **Money:** only roles in `SEES_MONEY` see money. For everyone else, amounts are removed on the server before the page is sent (`src/lib/hq/money-filter.ts`).
- Talent Manager sees only the Publicity tab of Marketing.
- Every staff role can open the Session Desk; Contractors and Cold Callers can't.
- Cold Callers get the Calling Desk, Today, their own Tasks, Messages and Attendance. They see unclaimed prospects and their own, never someone else's, and never a proposal value.
- Activity (the audit log) is Owner only.
- **Relief cover:** when someone is on approved leave, their relief officer temporarily gets the absent person's roles for those dates (one level deep; the Owner role is never lent).
- Area permissions are tested for every role in `access.test.ts` and in the browser tests. Change them in `access.ts` only.

---

## HQ areas

Sidebar order, grouped as in the app:

- **Your day:**
  - **Today:** the day's tasks, role desk and who's available.
  - **End of day:** the end-of-day report.
  - **Command centre:** the overview.
  - **Tasks:** includes a focus timer.
  - **Messages:** channels only, polled every few seconds, with files and push notifications.
  - **Attendance:** clock-in stamped with server time, plus a timesheet CSV.
- **Sales and clients:**
  - **CRM:** a board. New Visibility Session applications arrive here as "New lead".
  - **Visibility Sessions:** opens the Session Desk.
  - **Cold calling:** opens the Calling Desk.
    - Rules (stages, touch timing, holidays, what each call result does) are in `src/lib/hq/calling-model.ts`.
    - Prospects stay out of the CRM until they reply or ask for a session. Then they become a CRM contact, and the CRM and Session Desk decide their later stages.
    - Lists are added from an `.xlsx` file, read in the browser (`xlsx-read.ts`, `prospect-sheet.ts`). Adding a list again refreshes research only. **Never commit a real prospect list: this repository is public.**
  - **Clients**
  - **Contracts**
- **Talent and marketing:**
  - **Talent:** profiles, rate cards, a brand tracker and goals.
  - **Marketing:** accounts, ads, planner, publicity, website and news.
  - **Blog:** The Visibility Brief. A block editor with five templates, search and AI-answer checks, links and suggested reads; the Posts list with refresh and orphan flags; AI-visibility tracking; and site settings (crawlers, topic hubs, who can publish). Open to every role but Contractor; the Blog's own Owner, Editor and Writer roles decide who publishes (`blog-model.ts`). Posts live in `hq_blog_posts`, settings in `hq_settings` under `blog`. The website doesn't show posts yet: its blog pages on `main` still have to read them. Search Console and analytics figures are samples until those are connected.
- **Money:**
  - **Finance:** three separate accounts (NGN, USD, GBP) that never convert into each other. Switch with `?cur=`. Budgets, the profit target and projections are NGN only.
  - **Invoices:** line and invoice discounts, and payment methods. Paystack is a payment link only; payments aren't marked paid automatically.
- **Plans and results:**
  - **12-week plan:** cycles, goals, tactics and reviews.
  - **KPIs:** includes proposals.
  - **Reports:** a monthly report archive with slide PDFs, filed automatically on the 1st.
- **Team and admin:**
  - **Team:** accounts and roles.
  - **Leave:** requests, relief cover, public holidays and allowances.
  - **Procedures**
  - **Settings:** invoice details, opening balances, sheet sync, and the Owner's JSON backup download.
  - **Activity:** Owner only.

---

## The database

- **Neon Postgres.** On hosts the app talks to Neon over HTTP (`@neondatabase/serverless`). Locally, with a non-Neon URL, it uses `pg`. All of this is in `src/lib/driver.ts`.
- **There are no migration files.** `src/lib/schema.ts` holds every `create table if not exists …` and `alter table … add column if not exists …` statement. The app fingerprints that list (`SCHEMA_VERSION`). On a request, if the database's `app_meta` row holds a different fingerprint, the whole list runs as one transaction. So:
  - To add a table or column, **append** a statement to the right list in `schema.ts`. Alters go after the `create table` they change.
  - Statements must be safe to run again (`if not exists`, `if exists`).
  - Never rename or drop a column that live data uses without a plan for the data.
- **Records:** typed tables per area. Unknown fields from the old HQ go in an `extra` jsonb column.
- **Backups:** the Owner downloads a full JSON backup from Settings (`/savvy-hq/settings/backup`), and is reminded on the 1st of each month. Neon also keeps its own point-in-time history; take a Neon backup branch before any bulk import.
- **Two databases:** production (shared by the website on `main` and HQ on `admin`) and dev (used by dev.digitalsavvystudios.com, with test records alongside real ones). They are separate. Nothing copies between them automatically.

### Keeping database calls down

On Cloudflare every query is one outgoing call, and a request may make at most 50. A server action and the page reload after it (`refresh()`) share one request. HQ pages make about 1–10 calls today; keep new code in that range:

- **Lists many parts of a page need** (`listPeople`, `listClients`, `getGeneral`, `currentUser` and others) are wrapped in React `cache()`, so a page reads each once. Don't mutate what they return.
- **Several reads at once:** build them with `read(...)` and run them with `readAll(await db(), [...])`. On Neon that's one call. Loaders such as `booksRead`, `generalRead` and `tasksRead` exist for this.
- **Reads a page starts together** are also sent as one call automatically (`coalescing` in `driver.ts`). That only works when they start together, so start independent reads in one `Promise.all` instead of awaiting them one by one.
- **Writes:** put a change, its Activity line (`activityStmt`) and its notifications (`notifyStmt`, `notifyMany`) in one `batch()`. Never query inside a loop; use `= any($1)`, `unnest(...)` or `jsonb_to_recordset(...)` instead.
- **To count a page's calls:** temporarily log each call in `connect()` in `driver.ts`, then load the page against a local copy of the database.

### Loading data

- `npm run hq:import -- <hq-database-export.json> --dry-run` shows what an export from the old claude.ai HQ would write. Run it again with `--yes` to write to a Neon database. It refuses to write while any document in the export has no table (`--allow-unmapped` overrides).
- `npm run hq:adopt-sheet -- --live` then adds rows that exist only in the live Records sheet. Leave `--edits` off when the export and sheet hold the same data.
- These are for an empty or new database. Production was loaded on 2026-12-10; re-running the import there overwrites later edits with the export's values.
- Keep exports and sheet copies **outside** the repository and delete them when done. They hold client revenue under NDA and the books.

---

## Scheduled jobs

Jobs are API routes under `src/app/api/cron/`, listed with their schedules (UTC) in `vercel.json`. Each one refuses calls without `CRON_SECRET`.

| Route | When (UTC) | What it does |
| --- | --- | --- |
| `/api/cron/notifications` | 06:03, then every 2 hours to 20:03 | Sends queued HQ notification emails (one email per person) and the morning summary. Also runs the Records sheet sync. |
| `/api/cron/evening-checkin` | 17:56 Mon–Fri | Emails the Owner the day's open tasks, with one-tap Done / Carry / Drop links. |
| `/api/cron/data-feed` | 05:17 daily | Copies the Marketing data feed sheet into Marketing. |
| `/api/cron/records-sheet` | 22:17 daily | Nightly two-way sync with the DSS HQ Records sheet. Also files retainers. |
| `/api/cron/monthly-reports` | 06:11 on the 1st | Files last month's report. |
| `/api/cron/backup-reminder` | 06:03 on the 1st | Reminds the Owner to download a backup. |

The notification job runs eight times a day because Vercel's Hobby plan refuses cron jobs that run more than once a day.

- **The jobs belong to `admin`** and run on the Cloudflare Worker. `main` carries no HQ code and no cron list. Vercel runs cron jobs only on production, so they never run on dev.
- **On Cloudflare:** `wrangler.jsonc` has one trigger (`3,11,17,56 * * * *`). On each run, `cloudflare/worker.mjs` checks `vercel.json` (through `src/lib/cron-match.ts`) and calls the jobs that are due. Change schedules in `vercel.json` only. A test fails if the Cloudflare trigger stops covering them.
- **Run jobs on one host only**, or emails go out twice. See [Unfinished work](#unfinished-work).

---

## Files and PDFs

- **All stored files go to UploadThing:** chat attachments, and the latest copy of each invoice and report PDF. `src/lib/uploadthing.ts` talks to UploadThing's API directly, because their SDK is too large for the Cloudflare bundle. Links are public but hard to guess.
- **Invoice and report PDFs are made in the browser** with `@react-pdf/renderer`:
  1. The button fetches the data from `/savvy-hq/invoices/[id]/pdf` or `/savvy-hq/reports/[id]/pdf`.
  2. The browser builds the PDF and downloads it.
  3. The browser posts a copy back to the same route, which stores it on UploadThing and records `pdf_key` and `pdf_url`.

  Fonts come from `public/fonts`. The naira sign prints as "NGN" because the PDF font's naira glyph is broken.
- Chat files shared in the old claude.ai HQ were not carried over; opening one says so.

---

## Email, push notifications, Google Sheets, Kit

- **Email:** SMTP from hello@digitalsavvystudios.com. Vercel uses nodemailer. Cloudflare uses `worker-mailer` through `src/lib/nodemailer-workers.ts`, so the same code sends on both.
- **Notifications:**
  - Changes in HQ add rows to the `hq_notify` queue. The wording is in `src/lib/hq/alerts-model.ts`.
  - The notifications job sends them. Items older than 48 hours are skipped.
  - Each person picks update emails plus the morning summary, the morning summary only, or no email.
- **Push:**
  - Uses web-push with VAPID keys. Each device's subscription is stored in `hq_push_subs`.
  - The service worker is `public/savvy-hq-sw.js`.
  - iPhones need HQ added to the Home Screen first.
- **Google Sheets:** one service account serves all of the following.
  - The Session Desk's read-only copy (one way, background).
  - The DSS HQ Records sheet, both ways:
    - HQ wins conflicts, and the overwritten sheet edit is logged in Activity.
    - Money columns are read-only in the sheet.
    - A tab whose rows are mostly unknown to HQ is left alone, so a sheet holding another HQ's data isn't overwritten.
  - The Marketing data feed.

  The key can be pasted with real or `\n` line breaks.
- **Kit:** people who request the checklist are added as subscribers with a tag.

---

## The Cloudflare build

The `admin` branch is deployed to Cloudflare with [OpenNext](https://opennext.js.org/cloudflare) (`@opennextjs/cloudflare`, `wrangler`). It's the same code, built with `DSS_TARGET=cloudflare`. `open-next.config.ts` sets this so any build command gets it.

**Free plan limits:**

| Limit | What it means here |
| --- | --- |
| 3 MB compressed script | Currently about 2.5 MB. Check with `npx wrangler deploy --dry-run --outdir /tmp/w` before adding big server-side libraries. |
| 10 ms CPU per request | HQ pages use far more. So far the free plan has allowed short bursts. If you see error **1102**, a page went over. |
| 50 subrequests per request | Each database query is one, and an action shares the limit with the page reload after it. See [Keeping database calls down](#keeping-database-calls-down). |
| 5 cron triggers | We use one. |

**What the Cloudflare flavour changes** (`next.config.ts`):
- **Cache Components are off.** With them on, a request on Workers hangs and every later request returns 500. `"use cache"` still works through `experimental.useCache`.
- **nodemailer is swapped for `worker-mailer`.**
- **`@react-pdf/renderer` is stubbed on the server.** PDFs are made in the browser instead.

On every build, Finance and Marketing charts load in the browser only (`src/components/hq/charts-lazy.tsx`), which keeps Recharts out of the server bundle.

**Deploying:**
- **From GitHub (the normal way):** merging or pushing to `admin` builds and deploys the Worker through Cloudflare Workers Builds. It takes about three minutes, with nothing to run by hand.
  - Build command: `npm run build:cloudflare`
  - Deploy command: `npx wrangler deploy`
- **From your machine (the fallback):** run `npx wrangler login` once, then `npm run deploy:cloudflare`. Move `.env.local` out of the folder first: OpenNext copies its values into the Worker. Don't run two builds in the same folder at the same time.
- **npm version:** Cloudflare's builder uses npm 10, which is stricter about the lock file than npm 11. If its `npm ci` fails with `EUSAGE`, regenerate the lock file with `npx npm@10 install`.
- **Logs:** Cloudflare dashboard → Workers → `dss-hq` → Logs, or `npx wrangler tail dss-hq`.

---

## Tests and CI

- **Unit tests** (`*.test.ts`) cover the pure rules in `*-model.ts` files and need nothing.
- **Database tests** (`*.db.test.ts`) need `TEST_DATABASE_URL` pointing at a disposable Postgres; they are skipped without it. Files run one at a time.
- **Browser tests** (`e2e/admin.spec.ts`) start `next start` against `E2E_DATABASE_URL`. This must be a *local* database with `e2e` in its name, because it is wiped before every run. Default: `postgres://localhost:5432/dss_e2e`. Run `npm run build` first, and `npx playwright install chromium` once.
- **CI** (`.github/workflows/ci.yml`) runs on every pull request and on pushes to `main`. It runs lint, type check, unit and database tests on a Postgres 17 service, build, and browser tests.
- **Known flaky tests:** the Messages test (picking a mention, then pressing Enter) and the push-notification test fail on CI now and then. A rerun passes.
- A pull request also shows the Vercel preview and the Cloudflare "Workers Builds: dss-hq" check. The Cloudflare check fails on every branch except `admin` for now (see [Unfinished work](#unfinished-work)), so it doesn't block a merge.

---

## How changes ship

Follow the [branch rules](#branch-rules). In short:

- **Admin only:**
  1. Branch from `admin` and open a pull request into `admin`. CI must pass.
  2. Merging deploys the Cloudflare Worker (savvy-hq).
  3. Then merge `admin` into `dev`.
- **Customer-facing only:**
  1. Branch from `main` and open a pull request into `main`. CI and the Vercel preview must pass.
  2. Merging deploys www.digitalsavvystudios.com.
  3. Then merge `main` into `dev`.
- **Both, linked:**
  1. Branch from `dev`, open a pull request into `dev`, and test it on dev.digitalsavvystudios.com.
  2. Open one pull request into `main` with the website half, and one into `admin` with the HQ half.
  3. Ship the half that adds things first. Usually that's the database column or API field on `admin`; then the website that uses it on `main`.

---

## Unfinished work

Status at handover (December 2026).

### Hosting and data

- [x] **Production data cutover** (done 2026-12-10). The claude.ai HQ export of 2026-11-19 was imported into production Neon, then the Records sheet rows were adopted and synced. Every row in the export, and in the Owner backup of 2026-12-07, is in production. Two people brought over by the import were then removed from the team on purpose.

  **Don't run the import against production again.** It overwrites existing rows with the export's values and brings back the removed people.
- [ ] **Remaining Cloudflare secrets.** Only `DATABASE_URL` is set on `dss-hq`. Add the rest from [Settings and secrets](#settings-and-secrets) as type Secret: `HQ_LINK_SECRET`, `UPLOADTHING_TOKEN`, the `SMTP_*` set, the VAPID pair, and the Google service account with `HQ_RECORDS_SHEET_ID`.
- [ ] **Set `CRON_SECRET` on the Worker.** The scheduled jobs belong to `admin`, but the Worker doesn't have the secret yet, so **no jobs run anywhere** today.
- [x] **Cloudflare Workers Builds on `admin`** (working since 2026-12-10). Merging into `admin` deploys HQ.
- [ ] **Cloudflare Workers Builds fails on every other branch**, so pull requests show a red "Workers Builds: dss-hq" check. It doesn't affect the live site. The cause isn't known: read the build log in the Cloudflare dashboard and fix it, or turn off builds for non-production branches in the Worker's build settings.
- [ ] **Remove the old `savvyhq.` custom domain** (no hyphen) from the Worker. The code now only recognises `savvy-hq.`.
- [ ] **`main` still carries the original staff desk** at www.digitalsavvystudios.com/admin (from before HQ). Under the branch rules staff tools belong to `admin`. Once the team uses savvy-hq, remove `/admin` from `main`, and add a redirect to savvy-hq.digitalsavvystudios.com/session-desk.
- [ ] **Bring website improvements made on `dev` to `main`.** `main` was last updated in early November. Website changes made on `dev` since then (if any are wanted) go to `main` as their own pull request, not by merging `dev`.
- [ ] **`admin` still contains the website code.** It's unreachable on the savvy-hq address, because every page there opens HQ. Removing it would shrink the Worker; leave it until the bundle size matters.

### Not yet checked on Cloudflare

- [ ] Sending real email from the Worker.
- [ ] A real UploadThing upload and delete.
- [ ] Google Sheets sign-in from the Worker.
- [ ] CPU time under real use. Watch for 1102 errors.

### Not built

- [ ] Dark mode.
- [ ] Private messages.
- [ ] Typing indicators, online presence and voice typing in Messages.
- [ ] Offboarding.
- [ ] Automatic "paid" from Paystack. Needs a Paystack secret key and a webhook.

### Old branches and pull requests to close

- PR #39 `claude/admin-cloudflare` → main: **don't merge it.** It would put HQ on `main`, against the branch rules. Its work is already on `admin`, so close it.
- PR #38 `claude/savvyhq-subdomain` → dev: superseded. Its work is in `admin` with the `savvy-hq` spelling.
- PR #6 `claude/next-16-4-6` → main: superseded by the Next 16.4.6 update in `dev` (PR #37).
- PR #3 `claude/friendly-dirac-k7awyj` → main: superseded by the Activity log in `dev`.
- Most `claude/*` branches (including `claude/db-queries` and `claude/sheet-sync-batched`), plus `desk-audit-log` and `kit-checklist-subscribers`, are already merged into `admin` and can be deleted. Once PR #39 is closed, `claude/admin-cloudflare` can go too.

---

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| "This page couldn't load", and the host logs show `password authentication failed for user 'neondb_owner'` | The database password was reset in Neon. Copy the new connection string into that host's `DATABASE_URL`, then redeploy (Vercel) or re-put the secret (Cloudflare). |
| "The desk isn't connected yet" | `DATABASE_URL` isn't set on that host. |
| Signed in, but HQ has no finance, talent or other records | That database was never loaded. Production was loaded on 2026-12-10, so this means a new or reset database (dev, or a local copy). See [Loading data](#loading-data). |
| Team page says the Google Sheet isn't set up | The `GOOGLE_*` variables or `HQ_RECORDS_SHEET_ID` are missing on that host, or the sheet isn't shared with the service account. |
| Every request on the Worker returns 500 after the first | The build ran without `DSS_TARGET=cloudflare`, so Cache Components were on. Build with `npm run build:cloudflare`. |
| Error 1102 on the Worker | A request went over the free plan's CPU limit. Find the page in the Worker logs and reduce its work. |
| Cloudflare build: `npm ci` fails with `EUSAGE` | The lock file was written by npm 11. Regenerate it with `npx npm@10 install` and commit it. |
| Deploy says the script is too large | The bundle is over 3 MB. See what was added server-side; keep big libraries in the browser or behind a dynamic import. |
| Scheduled job returns 401 | `CRON_SECRET` is missing, shorter than 16 characters, or different from what the caller sends. |
| Emails link to the wrong site | Set `SITE_URL` for that host. |
