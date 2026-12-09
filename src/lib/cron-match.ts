// Reads the five-field cron schedules in vercel.json, so the Cloudflare Worker (worker.ts) can run
// the same jobs from a single trigger: on each run it asks which jobs are due at that minute.
// Fields: minute hour day-of-month month day-of-week, in UTC. Each takes *, numbers, lists (1,3),
// ranges (1-5) and steps (*/2, 8-20/2).

const RANGES = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 6],
] as const;

function fieldMatches(field: string, value: number, [lo, hi]: readonly [number, number]) {
  return field.split(",").some((part) => {
    const [range, stepText] = part.split("/");
    const step = stepText ? Number(stepText) : 1;
    const [from, upTo] = range === "*" ? [lo, hi] : range.split("-").map(Number);
    const to = upTo ?? (stepText ? hi : from);
    if (!Number.isInteger(from) || !Number.isInteger(to) || !Number.isInteger(step) || step < 1) return false;
    return value >= from && value <= to && (value - from) % step === 0;
  });
}

/** True when the schedule fires at this minute (UTC). Day-of-week 7 counts as Sunday. */
export function cronDue(schedule: string, at: Date) {
  const fields = schedule.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const values = [at.getUTCMinutes(), at.getUTCHours(), at.getUTCDate(), at.getUTCMonth() + 1, at.getUTCDay()];
  const dow = fields[4].replace(/\b7\b/g, "0");
  const [m, h, dom, mon] = fields;
  return [m, h, dom, mon, dow].every((f, i) => fieldMatches(f, values[i], RANGES[i]));
}

/** The paths due at this minute, each once. */
export function dueJobs(crons: { path: string; schedule: string }[], at: Date) {
  return [...new Set(crons.filter((c) => cronDue(c.schedule, at)).map((c) => c.path))];
}

/** The minutes past the hour any job can fire at: the single Cloudflare trigger runs at these. */
export function triggerMinutes(crons: { schedule: string }[]) {
  const mins = new Set<number>();
  for (const { schedule } of crons) {
    const f = schedule.trim().split(/\s+/)[0];
    for (let m = 0; m < 60; m++) if (fieldMatches(f, m, RANGES[0])) mins.add(m);
  }
  return [...mins].sort((a, b) => a - b);
}
