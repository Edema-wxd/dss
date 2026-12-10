import "server-only";
import { APP_COLS, db, getApplication } from "../desk/db";
import type { Application } from "../desk/model";
import { newId } from "./data";

// Visibility Session applications feed the CRM. Each application creates a sales contact at
// "New lead", linked back to it, or links to the contact that already has that email. After
// that the CRM owns the stage, except that a won session marks the contact won and a
// "Not a fit" marks it lost. Never throws: a CRM hiccup mustn't lose a website application.

const STAGE_FOR_STATUS: Record<string, string> = { Won: "won", "Not a fit": "lost" };

/** What the CRM copies from an application. */
export type AppForCrm = Pick<Application, "id" | "name" | "company" | "role" | "site" | "email" | "whatsapp" | "owner" | "moment" | "worth" | "when" | "status">;

/**
 * The statements that bring one application into the CRM, in order: link the oldest unlinked
 * contact with its email, else add a New lead (owned by the person the desk names, when there's a
 * match), then move the stage for a won or lost session. Each one does nothing when an earlier
 * one, or an earlier sync, already did the job, so they can run in one batch.
 */
function syncStatements(a: AppForCrm): [string, unknown[]][] {
  const out: [string, unknown[]][] = [];
  if (a.email)
    out.push([
      `update hq_contacts set application_id = $2::text, updated_at = now()
       where id = (select id from hq_contacts where application_id is null and lower(email) = lower($1::text) order by created_at limit 1)
         and not exists (select 1 from hq_contacts where application_id = $2::text)`,
      [a.email, a.id],
    ]);
  const notes = [a.moment && `Moment: ${a.moment}`, a.worth && `Why it's worth it: ${a.worth}`, a.when && `Timing: ${a.when}`].filter(Boolean).join("\n");
  out.push([
    // the desk records the owner as a first name; match it to a person if we can
    `insert into hq_contacts (id, name, company, kind, stage, owner_id, role, website, email, whatsapp, source, service, notes, application_id)
     select $1::text, $2::text, $3::text, 'sales', 'new',
       (select id from desk_users where active and lower(split_part(name, ' ', 1)) = lower($4::text) limit 1),
       $5::text, $6::text, $7::text, $8::text, 'Visibility Session', 'Visibility Session', $9::text, $10::text
     where not exists (select 1 from hq_contacts where application_id = $10::text)
     on conflict (application_id) where application_id is not null do nothing`,
    [newId(), a.name, a.company, a.owner ? a.owner.split(" ")[0] : null, a.role, a.site, a.email, a.whatsapp, notes, a.id],
  ]);
  const stage = STAGE_FOR_STATUS[a.status];
  if (stage)
    out.push([
      `update hq_contacts set stage = $2::text, won_at = case when $2::text = 'won' then coalesce(won_at, now()) else won_at end, updated_at = now()
       where application_id = $1::text and stage <> $2::text`,
      [a.id, stage],
    ]);
  return out;
}

/** Brings one application into the CRM in one round trip. Give it the application when you have it. */
export async function syncApplicationToCrm(app: string | AppForCrm) {
  const appId = typeof app === "string" ? app : app.id;
  try {
    const a = typeof app === "string" ? await getApplication(app) : app;
    if (!a) return;
    await (await db()).batch(syncStatements(a));
  } catch (e) {
    console.error("Couldn't copy the application to the CRM", appId, e);
  }
}

const BACKFILL_KEY = "crm_applications_backfill";
/** Set once this server has seen the backfill done, so later CRM loads skip the check. */
let backfilled = false;

/**
 * Brings every existing application into the CRM once, the first time the CRM opens after
 * this update. Later applications sync as they arrive. All of them go in one batch, oldest first,
 * so it takes the same few round trips however many there are.
 */
export async function backfillApplications() {
  if (backfilled) return;
  const q = await db();
  const [done, apps] = (await q.many([
    [`select 1 from app_meta where key = $1`, [BACKFILL_KEY]],
    [`select ${APP_COLS} from vs_applications where id not in (select application_id from hq_contacts where application_id is not null) order by vs_applications.submitted`],
  ])) as [unknown[], Application[]];
  if (done.length) {
    backfilled = true;
    return;
  }
  const mark: [string, unknown[]] = [`insert into app_meta (key, value) values ($1, $2) on conflict (key) do nothing`, [BACKFILL_KEY, new Date().toISOString()]];
  try {
    await q.batch([...apps.flatMap(syncStatements), mark]);
  } catch (e) {
    // as before, a failed copy doesn't make every CRM load try again
    console.error("Couldn't copy the older applications to the CRM", e);
    await q.query(...mark);
  }
  backfilled = true;
}
