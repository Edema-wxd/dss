import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cronDue, dueJobs, triggerMinutes } from "./cron-match";

const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: { path: string; schedule: string }[] };
const at = (iso: string) => new Date(`${iso}Z`);

describe("cron schedules for the Cloudflare Worker", () => {
  it("reads numbers, lists, ranges, steps and weekdays", () => {
    expect(cronDue("56 17 * * 1-5", at("2026-12-09T17:56"))).toBe(true); // a Wednesday
    expect(cronDue("56 17 * * 1-5", at("2026-12-12T17:56"))).toBe(false); // a Saturday
    expect(cronDue("3 6 1 * *", at("2026-12-01T06:03"))).toBe(true);
    expect(cronDue("3 6 1 * *", at("2026-12-02T06:03"))).toBe(false);
    expect(cronDue("*/15 * * * *", at("2026-12-09T10:45"))).toBe(true);
    expect(cronDue("3 8-20/2 * * *", at("2026-12-09T14:03"))).toBe(true);
    expect(cronDue("3 8-20/2 * * *", at("2026-12-09T15:03"))).toBe(false);
    expect(cronDue("0 9 * * 7", at("2026-12-13T09:00"))).toBe(true); // 7 is Sunday too
    expect(cronDue("not a cron", at("2026-12-09T09:00"))).toBe(false);
  });

  it("runs the same jobs vercel.json lists, at the same times", () => {
    expect(dueJobs(vercel.crons, at("2026-12-01T06:03"))).toEqual(["/api/cron/backup-reminder", "/api/cron/notifications"]);
    expect(dueJobs(vercel.crons, at("2026-12-09T17:56"))).toEqual(["/api/cron/evening-checkin"]);
    expect(dueJobs(vercel.crons, at("2026-12-09T12:00"))).toEqual([]);
  });

  it("the one Cloudflare trigger fires at every minute a job needs", () => {
    const wrangler = readFileSync("wrangler.jsonc", "utf8");
    const trigger = `${triggerMinutes(vercel.crons).join(",")} * * * *`;
    expect(wrangler).toContain(`"crons": ["${trigger}"]`);
  });
});
