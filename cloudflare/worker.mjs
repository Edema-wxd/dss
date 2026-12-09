// The Cloudflare Worker for HQ (the admin branch, savvy-hq.digitalsavvystudios.com).
// Requests go to the OpenNext build of the app. Scheduled runs replace Vercel Cron: one trigger
// (wrangler.jsonc) fires at every minute a job in vercel.json can run, and each run calls the
// jobs due at that minute, inside the Worker, with the same "Bearer CRON_SECRET" Vercel sends.

import app from "../.open-next/worker.js";
import vercel from "../vercel.json";
import { dueJobs } from "../src/lib/cron-match";

export { BucketCachePurge, DOQueueHandler, DOShardedTagCache } from "../.open-next/worker.js";

const SITE = "https://savvy-hq.digitalsavvystudios.com";

const worker = {
  fetch: app.fetch,

  async scheduled(event, env, ctx) {
    const at = new Date(event.scheduledTime);
    at.setUTCSeconds(0, 0);
    for (const path of dueJobs(vercel.crons, at)) {
      const req = new Request(new URL(path, env.SITE_URL || SITE), { headers: { authorization: `Bearer ${env.CRON_SECRET ?? ""}` } });
      const res = await app.fetch(req, env, ctx);
      console.log(`cron ${path}: ${res.status}`);
    }
  },
};

export default worker;
