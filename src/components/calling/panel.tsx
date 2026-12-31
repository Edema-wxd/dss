"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, Mail, MessageCircle, Phone } from "lucide-react";
import { addNote, answerRequest, assign, logCall, markDeckSent, markReplied, openProspect, putBack, requestSession, saveDetails, saveMessage, sendTouch, setStage, take } from "@/app/calling-desk/actions";
import type { ActionResult } from "@/app/savvy-hq/actions";
import { Button, Field, btn, copyText, fieldClass, useToast } from "@/components/desk/ui";
import { Pill, useRun } from "@/components/hq/kit";
import type { LoadedProspect } from "@/lib/hq/calling";
import {
  ANSWERED,
  CALL_OUTCOMES,
  CHANNELS,
  CLOSED,
  type CallOutcome,
  type Channel,
  DECK_PLANS,
  type Message,
  POOL,
  type ProspectRow,
  TOUCH_NAMES,
  callable,
  clearHolidays,
  deckWith,
  guessChannel,
  localTime,
  marketOf,
  messageFor,
  movesFrom,
  nextStep,
  nextTouch,
  sequenceDone,
  stageLabel,
  stageNote,
  touchesIn,
} from "@/lib/hq/calling-model";
import type { TimelineEntry } from "@/lib/hq/sales";
import { relDay } from "@/lib/hq/work";
import { cn } from "@/lib/utils";
import { type Me, type Person, stageTone } from "./desk";

// One prospect: who they are, the message or call to make now, and everything that's happened.
// The research and messages load when it opens, so the lists stay light.

type Props = { id: string; row: ProspectRow | undefined; today: string; now: Date; me: Me; people: Person[]; onClose: () => void };
type Act = (action: () => Promise<ActionResult>) => Promise<boolean>;
type Part = { p: LoadedProspect; today: string; act: Act; pending: boolean };

const box = "grid gap-3 rounded-[18px] border-2 border-ink p-4";
const Head = ({ children }: { children: React.ReactNode }) => <h3 className="text-base font-bold tracking-[-0.01em]">{children}</h3>;

export function ProspectPanel({ id, today, now, me, people, onClose }: Props) {
  const { run, pending } = useRun();
  const [data, setData] = useState<Awaited<ReturnType<typeof openProspect>> | "loading" | "failed">("loading");
  const load = useCallback(() => openProspect(id).then(setData, () => setData((d) => (d === "loading" ? "failed" : d))), [id]);
  useEffect(() => {
    void load();
  }, [load]);
  const act: Act = async (action) => {
    const ok = await run(action);
    await load();
    return ok;
  };

  if (data === "loading") return <p className="py-8 text-center text-slate">Loading…</p>;
  if (data === "failed")
    return (
      <div className="grid justify-items-center gap-3 py-8 text-center text-slate">
        <p>Couldn&apos;t load this prospect.</p>
        <Button onClick={() => (setData("loading"), void load())}>Try again</Button>
      </div>
    );
  if (!data)
    return (
      <div className="grid justify-items-center gap-3 py-8 text-center text-slate">
        <p>This prospect isn&apos;t available any more. Someone else may have taken them.</p>
        <Button onClick={onClose}>Close</Button>
      </div>
    );

  const { p, history } = data;
  const time = localTime(marketOf(p.market).tz, now);
  const owner = people.find((x) => x.id === p.ownerId);
  const mine = p.ownerId === me.id;
  const can = mine || me.lead;
  const part: Part = { p, today, act, pending };
  const step = nextStep(p);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={stageTone(p.stage)}>{stageLabel(p.stage)}</Pill>
          {p.tier && <Pill>{p.tier}</Pill>}
          {p.score !== null && <Pill>{p.score} of 25</Pill>}
          {p.phoneBad && <Pill tone="bad">Wrong number</Pill>}
        </div>
        <p className="text-sm text-slate">{[p.decisionMaker, p.type, p.area].filter(Boolean).join(" · ")}</p>
        <p className="text-sm">
          {p.listName}. It&apos;s <b className={cn("font-semibold", time.open ? "text-[#1e7a4c]" : "text-[#a35c0a]")}>{time.text}</b> there{time.open ? ", a good time to ring." : ", outside working hours."}
        </p>
        <Reach p={p} />
      </div>

      {p.stage !== "dnc" && p.ownerId === null && POOL.includes(p.stage) && (
        <div className={cn(box, "bg-lime")}>
          <p className="text-sm">Nobody has this one yet. Take them so nobody else contacts them.</p>
          <button type="button" disabled={pending} onClick={() => act(() => take(p.id))} className={cn(btn.base, btn.primary, "justify-self-start")}>
            Take this prospect
          </button>
        </div>
      )}
      {!mine && owner && <p className="rounded-xl bg-paper px-3 py-2 text-sm">{owner.name} has this prospect.</p>}

      {p.fix && !/^none\.?/i.test(p.fix) && !CLOSED.includes(p.stage) && (
        <p className="rounded-xl bg-[#fcedd9] px-3 py-2 text-sm">
          <b className="font-semibold">Before you contact them:</b> {p.fix}
        </p>
      )}
      {(CLOSED.includes(p.stage) || ["nurture", "hold"].includes(p.stage)) && (
        <p className="text-sm text-slate">
          {stageNote(p.stage)}
          {p.outcome && ` ${p.outcome}`}
          {p.stage === "hold" && p.nextAction && ` ${p.nextAction}`}
        </p>
      )}

      {p.stage === "requested" && p.request && <Request {...part} lead={me.lead} />}
      {p.sessionDate && ["booked", "held"].includes(p.stage) && <p className="rounded-xl bg-[#e0f1e7] px-3 py-2 text-sm font-medium">Visibility Session {relDay(p.sessionDate, today).toLowerCase()}.</p>}
      {p.stage === "replied" && p.request?.status === "declined" && <p className="rounded-xl bg-[#fcedd9] px-3 py-2 text-sm">The team couldn&apos;t confirm the last request: {p.request.reply}</p>}

      {can && (
        <>
          {nextTouch(p.stage, p.cadence) ? <Touch key={p.stage} {...part} lead={me.lead} /> : null}
          {sequenceDone(p.stage, p.cadence) && (
            <div className={box}>
              <Head>That was the last message</Head>
              <p className="text-sm text-slate">
                {p.nextDate > today ? `If there's no reply by ${relDay(p.nextDate, today)}, move them to Nurture.` : "No reply, so move them to Nurture and stop the sequence."}
              </p>
              <Button disabled={pending} className="justify-self-start" onClick={() => act(() => setStage(p.id, "nurture", ""))}>
                Move to Nurture
              </Button>
            </div>
          )}
          {p.stage === "research" && (
            <div className={box}>
              <Head>{step}</Head>
              <p className="text-sm text-slate">{stageNote("research")} Add what you find under Details.</p>
              <Button tone="primary" disabled={pending} className="justify-self-start" onClick={() => act(() => setStage(p.id, "ready", ""))}>
                Contact confirmed
              </Button>
            </div>
          )}
          {p.stage === "hold" && (
            <Button disabled={pending} className="justify-self-start" onClick={() => act(() => setStage(p.id, "ready", ""))}>
              Fixed, ready to send
            </Button>
          )}
          {p.stage === "replied" && <p className="text-sm">{stageNote("replied")}</p>}
          {!CLOSED.includes(p.stage) && <Call key={`${p.calls}-${p.phone}`} {...part} />}
          <Answered {...part} me={me} />
        </>
      )}

      <Research p={p} />
      {can && <Details key={`${p.email}${p.phone}${p.nextDate}${p.callDate}${p.cadence}`} {...part} lead={me.lead} />}
      <Messages {...part} lead={me.lead} />

      <section className="grid gap-3">
        <Head>History</Head>
        {can && <Note {...part} />}
        <History entries={history} />
      </section>

      {can && <Move key={p.stage} {...part} lead={me.lead} mine={mine} people={people} />}
    </div>
  );
}

/* ── Getting in touch ────────────────────────────────────────────────── */

function Reach({ p }: { p: LoadedProspect }) {
  const toast = useToast();
  const link = cn(btn.base, btn.plain, btn.sm);
  if (p.stage === "dnc") return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {callable(p) && (
        <a href={`tel:${p.phone}`} className={cn(btn.base, btn.primary, btn.sm)}>
          <Phone className="size-3.5" aria-hidden /> Call {p.phone}
        </a>
      )}
      {p.whatsapp && (
        <a href={`https://wa.me/${p.whatsapp.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer" className={link}>
          <MessageCircle className="size-3.5" aria-hidden /> WhatsApp
        </a>
      )}
      {p.instagram && (
        <a href={`https://www.instagram.com/${encodeURIComponent(p.instagram)}/`} target="_blank" rel="noopener noreferrer" className={link}>
          @{p.instagram}
        </a>
      )}
      {p.email && (
        <button type="button" onClick={() => copyText(p.email, toast, "Email address copied")} className={cn(link, "max-w-full")}>
          <Mail className="size-3.5 flex-none" aria-hidden /> <span className="truncate">{p.email}</span>
        </button>
      )}
      {!p.phone && !p.email && !p.instagram && !p.whatsapp && <p className="text-sm text-slate">{p.contact || "No contact details yet."}</p>}
    </div>
  );
}

function Touch({ p, today, act, pending, lead }: Part & { lead: boolean }) {
  const toast = useToast();
  const n = nextTouch(p.stage, p.cadence)!;
  const message = messageFor(p.messages, n, p.cadence);
  const [channel, setChannel] = useState<Channel>(() => guessChannel(p, message));
  const [deck, setDeck] = useState(() => deckWith(n, p.deckPlan));
  const early = p.nextDate > today;
  const holiday = clearHolidays(today, p.market) !== today;
  return (
    <section className={box}>
      <div>
        <Head>
          Touch {n}
          {p.cadence === "six" && ` of ${touchesIn(p.cadence)}`}
        </Head>
        <p className="text-sm text-slate">
          {TOUCH_NAMES[n]}.{p.nextDate && ` ${early ? "Send on" : "Due"} ${relDay(p.nextDate, today)}.`}
        </p>
      </div>
      {holiday ? (
        <p className="rounded-xl bg-[#fcedd9] px-3 py-2 text-sm">Nothing goes out over the holidays. The next sending day is {relDay(clearHolidays(today, p.market), today)}.</p>
      ) : (
        early && <p className="rounded-xl bg-[#fcedd9] px-3 py-2 text-sm">{n === 1 ? `Wait until ${relDay(p.nextDate, today)} to send this one.` : "It's too soon for this one. Give them time to reply."}</p>
      )}
      {message ? (
        <div className="grid gap-2">
          {message.channel && <p className="text-xs text-slate">{message.channel}</p>}
          {message.subject && channel === "email" && (
            <div className="flex items-center gap-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="text-slate">Subject:</span> {message.subject}
              </span>
              <Button size="sm" onClick={() => copyText(message.subject, toast, "Subject copied")} aria-label="Copy the subject">
                <Copy className="size-3.5" aria-hidden /> Copy
              </Button>
            </div>
          )}
          <p className="max-h-72 overflow-y-auto rounded-xl bg-paper px-3 py-2.5 text-sm whitespace-pre-wrap">{message.body}</p>
          <Button className="justify-self-start" onClick={() => copyText(message.body, toast, "Message copied")}>
            <Copy className="size-4" aria-hidden /> Copy message
          </Button>
        </div>
      ) : (
        <p className="text-sm text-slate">No message is written for this touch yet.{lead ? " Add one under Messages." : " Ask the team for the wording before you send."}</p>
      )}
      <div className="flex flex-wrap items-end gap-3 border-t border-ink/10 pt-3">
        <label className="grid gap-1 text-xs font-bold text-slate">
          Sent by
          <select value={channel} onChange={(e) => setChannel(e.target.value as Channel)} className={cn(fieldClass, "w-auto py-1.5 text-sm font-normal text-ink")}>
            {CHANNELS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        {n > 1 && p.deckPlan === "Send deck" && !p.deckSent && (
          <label className="flex items-center gap-2 py-2 text-sm">
            <input type="checkbox" checked={deck} onChange={(e) => setDeck(e.target.checked)} className="size-4 accent-ink" /> With the deck
          </label>
        )}
        <Button tone="primary" disabled={pending} onClick={() => act(() => sendTouch(p.id, { touch: n, channel, deck }))}>
          I&apos;ve sent it
        </Button>
      </div>
      {n === 1 && <p className="text-xs text-slate">The first message never carries links or the deck.</p>}
    </section>
  );
}

const NEEDS: Partial<Record<CallOutcome, string>> = { notinterested: "Why not? Timing and budget mean we try again in six months.", dnc: "Anything we should know" };

function Call({ p, today, act, pending }: Part) {
  const [outcome, setOutcome] = useState<CallOutcome | "">("");
  const [note, setNote] = useState("");
  const [when, setWhen] = useState("");
  const canCall = callable(p);
  if (!canCall && !p.phoneBad && !p.phone) return null;
  return (
    <section className={box}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Head>On the phone</Head>
        <span className="text-xs text-slate">
          {p.calls ? `${p.calls} call${p.calls === 1 ? "" : "s"} so far` : "Not called yet"}
          {p.callDate && `, ring again ${relDay(p.callDate, today).toLowerCase()}`}
        </span>
      </div>
      <dl className="grid gap-2.5 text-sm">
        {(
          [
            ["Open with", p.hook],
            ["They may say", p.objection],
            ["You can answer", p.answer],
            ["Price to start from", p.opener],
          ] as const
        )
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs font-bold text-slate">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {canCall ? (
        <form
          className="grid gap-3 border-t border-ink/10 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (outcome) void act(() => logCall(p.id, { outcome, note, when }));
          }}
        >
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-xs font-bold text-slate">How did the call go?</legend>
            <div className="flex flex-wrap gap-1.5">
              {CALL_OUTCOMES.map(([k, l]) => (
                <button key={k} type="button" aria-pressed={outcome === k} onClick={() => setOutcome(outcome === k ? "" : k)} className={cn("rounded-full border-2 border-ink px-3 py-1 text-sm font-semibold", outcome === k ? "bg-ink text-white" : "bg-white")}>
                  {l}
                </button>
              ))}
            </div>
          </fieldset>
          {outcome && (
            <>
              {(outcome === "callback" || outcome === "spoke") && (
                <Field label={outcome === "callback" ? "Call back on" : "Call again on (optional)"}>
                  <input type="date" min={today} required={outcome === "callback"} value={when} onChange={(e) => setWhen(e.target.value)} className={cn(fieldClass, "w-auto justify-self-start")} />
                </Field>
              )}
              <Field label={outcome === "notinterested" ? "Why they said no" : "Notes (optional)"}>
                <textarea rows={2} required={outcome === "notinterested"} value={note} onChange={(e) => setNote(e.target.value)} placeholder={NEEDS[outcome] ?? "What was said"} className={fieldClass} />
              </Field>
              {outcome === "dnc" && <p className="text-sm text-[#c42b3c]">They&apos;ll be marked Do not contact, and nobody will call or write again.</p>}
              <button type="submit" disabled={pending} className={cn(btn.base, btn.primary, "justify-self-start")}>
                Log the call
              </button>
            </>
          )}
        </form>
      ) : (
        <p className="text-sm text-slate">The number on file is wrong. Add the right one under Details.</p>
      )}
    </section>
  );
}

/* ── They answered ───────────────────────────────────────────────────── */

function Answered({ p, act, pending, me }: Part & { me: Me }) {
  const [form, setForm] = useState<"" | "reply" | "session">("");
  const [note, setNote] = useState("");
  const [s, setS] = useState({ name: p.decisionMaker.replace(/\s*\(.*$/, ""), email: p.email, times: "", note: "" });
  const bind = (k: keyof typeof s) => ({ value: s[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setS((x) => ({ ...x, [k]: e.target.value })) });
  const before = !ANSWERED.includes(p.stage) && !CLOSED.includes(p.stage);
  const canAsk = !CLOSED.includes(p.stage) && !["requested", "booked", "held", "proposal"].includes(p.stage);
  if (!before && !canAsk) return p.contactId && me.crm ? <CrmNote /> : null;
  return (
    <section className={cn(box, "bg-paper/60")}>
      <div className="flex flex-wrap gap-2">
        {before && (
          <Button aria-expanded={form === "reply"} onClick={() => setForm(form === "reply" ? "" : "reply")}>
            They replied
          </Button>
        )}
        {canAsk && (
          <Button aria-expanded={form === "session"} onClick={() => setForm(form === "session" ? "" : "session")}>
            Ask for a Visibility Session
          </Button>
        )}
        {p.stage === "replied" && !p.deckSent && ["Send deck", "Send on reply only"].includes(p.deckPlan) && (
          <Button disabled={pending} onClick={() => act(() => markDeckSent(p.id))}>
            I&apos;ve sent the deck
          </Button>
        )}
      </div>
      {form === "reply" && before && (
        <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), void act(() => markReplied(p.id, note)).then((ok) => ok && setForm("")))}>
          <Field label="What they said">
            <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} className={fieldClass} />
          </Field>
          <p className="text-sm text-slate">This stops the messages and adds them to the CRM.</p>
          <button type="submit" disabled={pending} className={cn(btn.base, btn.primary, "justify-self-start")}>
            Mark as replied
          </button>
        </form>
      )}
      {form === "session" && canAsk && (
        <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), void act(() => requestSession(p.id, s)).then((ok) => ok && setForm("")))}>
          <Field label="Who's coming">
            <input className={fieldClass} {...bind("name")} />
          </Field>
          <Field label="Their email">
            <input type="email" className={fieldClass} {...bind("email")} />
          </Field>
          <Field label="Times that suit them" hint="Say whose time it is, such as 3pm Dubai time.">
            <textarea rows={2} required className={fieldClass} {...bind("times")} />
          </Field>
          <Field label="Notes for the team (optional)">
            <textarea rows={2} className={fieldClass} {...bind("note")} />
          </Field>
          <button type="submit" disabled={pending} className={cn(btn.base, btn.primary, "justify-self-start")}>
            Send to the team
          </button>
        </form>
      )}
      {p.contactId && me.crm && <CrmNote />}
    </section>
  );
}

const CrmNote = () => (
  <p className="text-sm">
    They&apos;re in the CRM now.{" "}
    <a href="/savvy-hq/crm" className="font-semibold underline">
      Open the CRM
    </a>
  </p>
);

function Request({ p, today, act, pending, lead }: Part & { lead: boolean }) {
  const r = p.request!;
  const [f, setF] = useState({ date: "", time: "", reply: "" });
  return (
    <section className={cn(box, "bg-aqua/40")}>
      <Head>Visibility Session to confirm</Head>
      <p className="text-sm whitespace-pre-wrap">{r.times}</p>
      <p className="text-sm text-slate">{[r.name, r.email, r.note, `Asked by ${r.by}`].filter(Boolean).join(" · ")}</p>
      {lead ? (
        <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), void act(() => answerRequest(p.id, { ok: true, ...f })))}>
          <div className="flex flex-wrap gap-3">
            <Field label="Date">
              <input type="date" required min={today} value={f.date} onChange={(e) => setF((x) => ({ ...x, date: e.target.value }))} className={cn(fieldClass, "w-auto")} />
            </Field>
            <Field label="Time in Lagos">
              <input type="time" required value={f.time} onChange={(e) => setF((x) => ({ ...x, time: e.target.value }))} className={cn(fieldClass, "w-auto")} />
            </Field>
          </div>
          <Field label="Note to the caller">
            <textarea rows={2} value={f.reply} onChange={(e) => setF((x) => ({ ...x, reply: e.target.value }))} placeholder="Needed if you send it back" className={fieldClass} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={pending} className={cn(btn.base, btn.primary)}>
              Confirm session
            </button>
            <Button disabled={pending || !f.reply.trim()} onClick={() => act(() => answerRequest(p.id, { ok: false, reply: f.reply }))}>
              Send back
            </Button>
          </div>
        </form>
      ) : (
        <p className="text-sm">The team will confirm a time, and you&apos;ll hear as soon as they do.</p>
      )}
    </section>
  );
}

/* ── Research, details and messages ──────────────────────────────────── */

function Fold({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-[18px] border-2 border-ink/15 open:border-ink">
      <summary className="cursor-pointer rounded-[16px] px-4 py-3 font-bold">{title}</summary>
      <div className="grid gap-3 px-4 pb-4">{children}</div>
    </details>
  );
}

function Research({ p }: { p: LoadedProspect }) {
  const facts = (
    [
      ["Why them", p.why],
      ["What to offer", p.service],
      ["Deck plan", [p.deckPlan, p.deckSent && "Sent"].filter(Boolean).join(". ")],
      ["Deck notes", p.deckNote],
      ["Slide to point to", p.slide],
      ["First channel", p.firstChannel],
      ["Contact details found", p.contact],
      ["Instagram followers", p.followers === null ? "" : p.followers.toLocaleString("en-GB")],
      ["Notes", p.notes],
    ] as const
  ).filter(([, v]) => v);
  if (!facts.length) return null;
  return (
    <Fold title="Research">
      <dl className="grid gap-2.5 text-sm">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs font-bold text-slate">{k}</dt>
            <dd className="break-words whitespace-pre-wrap">{v}</dd>
          </div>
        ))}
      </dl>
    </Fold>
  );
}

function Details({ p, act, pending, lead }: Part & { lead: boolean }) {
  const [d, setD] = useState({
    decisionMaker: p.decisionMaker,
    email: p.email,
    phone: p.phone,
    whatsapp: p.whatsapp,
    instagram: p.instagram,
    firstChannel: p.firstChannel,
    followers: p.followers === null ? "" : String(p.followers),
    nextDate: p.nextDate,
    callDate: p.callDate,
    notes: p.notes,
    deckPlan: p.deckPlan,
    fix: p.fix,
    hook: p.hook,
    objection: p.objection,
    answer: p.answer,
  });
  type K = keyof typeof d;
  const bind = (k: K) => ({ value: d[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setD((x) => ({ ...x, [k]: e.target.value })) });
  const input = (k: K, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label}>
      <input className={fieldClass} {...props} {...bind(k)} />
    </Field>
  );
  const area = (k: K, label: string) => (
    <Field label={label} full>
      <textarea rows={2} className={fieldClass} {...bind(k)} />
    </Field>
  );
  return (
    <Fold title="Details">
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          // only what was changed here, so an open panel can't put back something someone else just saved
          const was = p as unknown as Record<string, unknown>;
          void act(() => saveDetails(p.id, Object.fromEntries(Object.entries(d).filter(([k, v]) => v !== String(was[k] ?? "")))));
        }}
      >
        {input("decisionMaker", "Decision maker")}
        {input("firstChannel", "First channel")}
        {input("phone", "Phone", { inputMode: "tel" })}
        {input("whatsapp", "WhatsApp", { inputMode: "tel" })}
        {input("email", "Email", { type: "email" })}
        {input("instagram", "Instagram")}
        {input("nextDate", "Next message on", { type: "date" })}
        {input("callDate", "Next call on", { type: "date" })}
        {input("followers", "Instagram followers", { inputMode: "numeric" })}
        {lead && (
          <Field label="Deck plan">
            <select className={fieldClass} {...bind("deckPlan")}>
              <option value="">Not set</option>
              {DECK_PLANS.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </Field>
        )}
        {lead && area("fix", "Fix before contact")}
        {lead && area("hook", "Open with")}
        {lead && area("objection", "Likely objection")}
        {lead && area("answer", "How to answer it")}
        {area("notes", "Notes")}
        <button type="submit" disabled={pending} className={cn(btn.base, btn.primary, "justify-self-start")}>
          Save details
        </button>
      </form>
    </Fold>
  );
}

function Messages({ p, act, pending, lead }: Part & { lead: boolean }) {
  const [edit, setEdit] = useState<Message | null>(null);
  const toast = useToast();
  if (!p.messages.length && !lead) return null;
  const title = (m: Message) => `Touch ${m.touch}${m.dm ? ", DM version" : ""}`;
  return (
    <Fold title={`Messages (${p.messages.length})`}>
      {p.messages.map((m) => (
        <article key={`${m.touch}${m.dm ?? ""}`} className="grid gap-1.5 border-b border-ink/10 pb-3 last:border-0">
          <div className="flex flex-wrap items-center gap-2">
            <b className="flex-1 text-sm font-semibold">{title(m)}</b>
            <Button size="sm" onClick={() => copyText(m.body, toast, "Message copied")}>
              Copy
            </Button>
            {lead && (
              <Button size="sm" onClick={() => setEdit(m)}>
                Edit
              </Button>
            )}
          </div>
          {m.subject && <p className="text-sm text-slate">Subject: {m.subject}</p>}
          <p className="text-sm whitespace-pre-wrap">{m.body}</p>
        </article>
      ))}
      {lead && !edit && (
        <Button className="justify-self-start" onClick={() => setEdit({ touch: [1, 2, 3, 4, 5, 6].find((n) => !p.messages.some((m) => m.touch === n)) ?? 1, subject: "", body: "", channel: "" })}>
          Write a message
        </Button>
      )}
      {lead && edit && (
        <form className="grid gap-3 rounded-xl bg-paper/60 p-3" onSubmit={(e) => (e.preventDefault(), void act(() => saveMessage(p.id, edit)).then((ok) => ok && setEdit(null)))}>
          <Field label="For">
            <select value={edit.touch} onChange={(e) => setEdit({ ...edit, touch: Number(e.target.value) })} className={fieldClass}>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  Touch {n}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Subject, for an email">
            <input value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} className={fieldClass} />
          </Field>
          <Field label="Message">
            <textarea required rows={6} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} className={fieldClass} />
          </Field>
          <div className="flex gap-2">
            <button type="submit" disabled={pending} className={cn(btn.base, btn.primary)}>
              Save message
            </button>
            <Button onClick={() => setEdit(null)}>Cancel</Button>
          </div>
        </form>
      )}
    </Fold>
  );
}

/* ── History and moving on ───────────────────────────────────────────── */

function Note({ p, act, pending }: Part) {
  const [t, setT] = useState("");
  return (
    <form className="flex items-end gap-2" onSubmit={(e) => (e.preventDefault(), void act(() => addNote(p.id, t)).then((ok) => ok && setT("")))}>
      <textarea rows={1} value={t} onChange={(e) => setT(e.target.value)} placeholder="Add a note" aria-label="Note" className={fieldClass} />
      <button type="submit" disabled={pending || !t.trim()} className={cn(btn.base, btn.plain)}>
        Add
      </button>
    </form>
  );
}

function History({ entries }: { entries: TimelineEntry[] }) {
  if (!entries.length) return <p className="text-sm text-slate">Nothing has happened yet.</p>;
  return (
    <ol className="grid gap-2.5">
      {entries.map((e) => (
        <li key={e.id} className="text-sm">
          <p className="break-words">{e.text}</p>
          <p className="text-xs text-slate">
            {e.actor.split(" ")[0] || "HQ"}, {new Date(e.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" })}
          </p>
        </li>
      ))}
    </ol>
  );
}

function Move({ p, act, pending, lead, mine, people }: Part & { lead: boolean; mine: boolean; people: Person[] }) {
  const [stage, setTo] = useState("");
  const [reason, setReason] = useState("");
  const options = movesFrom(p.stage);
  const reasoned = ["lost", "dnc", "hold"].includes(stage);
  const locked = (p.stage === "dnc" && !lead) || p.stage === "won";
  return (
    <section className="grid gap-3 border-t-2 border-ink pt-4">
      {!locked && (
        <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), void act(() => setStage(p.id, stage, reason)))}>
          <Field label="Move them to">
            <select value={stage} onChange={(e) => setTo(e.target.value)} className={fieldClass}>
              <option value="">Choose a stage</option>
              {options.map((s) => (
                <option key={s} value={s}>
                  {stageLabel(s)}
                </option>
              ))}
            </select>
          </Field>
          {reasoned && (
            <Field label={stage === "hold" ? "What has to be fixed" : "Reason"}>
              <input required value={reason} onChange={(e) => setReason(e.target.value)} className={fieldClass} />
            </Field>
          )}
          {stage && (
            <button type="submit" disabled={pending} className={cn(btn.base, btn.plain, "justify-self-start")}>
              Move to {stageLabel(stage)}
            </button>
          )}
        </form>
      )}
      {lead ? (
        <Field label="Who has this prospect">
          <select value={p.ownerId ?? ""} disabled={pending} onChange={(e) => act(() => assign(p.id, e.target.value))} className={fieldClass}>
            <option value="">Nobody, in the pool</option>
            {people.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Field>
      ) : (
        mine &&
        POOL.includes(p.stage) && (
          <Button disabled={pending} className="justify-self-start" onClick={() => act(() => putBack(p.id))}>
            Put back in the pool
          </Button>
        )
      )}
    </section>
  );
}
