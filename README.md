This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Session Desk and DSS HQ

Two signed-in areas share one set of accounts, passwords and roles:

- `/session-desk`: the Session Desk, for Visibility Session applications, checklist leads, sent
  emails and the settings the website reads. Anyone whose roles include Visibility Sessions.
- `/savvy-hq`: DSS HQ, the studio's internal app. Each person sees only the areas their roles allow.

The old `/admin` addresses redirect to these.

- **Data**: Neon Postgres. Set `DATABASE_URL` to the Neon connection string in `.env.local`
  (git ignores it) and in the host's environment settings. Tables are created on first use.
- **First login**: open `/savvy-hq`. If no account exists yet, the page asks you to create the
  first one, which becomes the Owner. The Owner adds the rest of the team on HQ's Team page.
- **Website connection**: the application form and the checklist pop-up post to
  `/api/visibility`. A GET to the same address returns the public settings (sessions left,
  waitlist, booking link, client places line).
- **Google Sheet copy**: every change is also copied to the "DSS Visibility Session Backend"
  sheet in the background, as a read-only view for the team. Set `GOOGLE_SERVICE_ACCOUNT_EMAIL`
  and `GOOGLE_PRIVATE_KEY` (from a service account JSON key with the Sheets API on), share the
  Sheet with that email as an Editor, and optionally set `GOOGLE_SHEET_ID`. Without them the
  desk works as normal and skips the copy.
- **Kit subscribers**: everyone who asks for the checklist is also added to Kit and tagged
  "Launch Visibility Checklist". Set `KIT_API_KEY` (a Kit v4 API key) and optionally
  `KIT_CHECKLIST_TAG_ID`. Without the key the checklist still sends and Kit is skipped.

## Where each branch runs

- `main`: Vercel production, www.digitalsavvystudios.com.
- `dev`: Vercel, dev.digitalsavvystudios.com, for testing.
- `admin`: Cloudflare Workers (free plan), savvy-hq.digitalsavvystudios.com, where HQ opens at `/`.

The Cloudflare build comes from the same code with `DSS_TARGET=cloudflare` (see `next.config.ts`). It has to stay under the free plan's 3 MB compressed limit, so on that build:
- PDFs are made in the browser.
- nodemailer is swapped for `worker-mailer`.
- Cache Components are off.

Commands:
- `npm run preview:cloudflare` builds it and runs it locally. Put local settings in `.dev.vars`.
- `npm run deploy:cloudflare` deploys it.
- `npx wrangler deploy --dry-run --outdir /tmp/w` checks the size.

Scheduled jobs come from `vercel.json` on both hosts. On Cloudflare, one trigger in `wrangler.jsonc` runs whichever jobs are due (`cloudflare/worker.mjs`). Set secrets with `npx wrangler secret put NAME`.

Files (chat attachments, and the latest copy of each invoice and report PDF) are kept on UploadThing when `UPLOADTHING_TOKEN` is set.
