/* eslint-disable @next/next/no-img-element -- post pictures live on UploadThing at sizes HQ doesn't record */
import { Fragment } from "react";
import {
  BLOCK_CTA_HREF,
  type Block,
  type BlockValue,
  chartValues,
  formatDate,
  headingIds,
  lines,
  videoEmbed,
} from "@/lib/blog/model";
import { cn } from "@/lib/utils";

// A post's body, block by block, as HQ's editor previews it. Text is plain: nothing a writer types
// becomes markup, and only full https addresses in sources become links.

const s = (v: BlockValue, k: string) => {
  const x = v[k];
  return typeof x === "string" ? x.trim() : typeof x === "number" ? String(x) : "";
};

const box = "rounded-2xl border-2 border-ink px-5 py-4 lg:px-6 lg:py-5";

const URL_RE = /(https:\/\/[^\s,;)]+)/g;

/** Text with any https addresses made into links. */
export function Linkified({ text }: { text: string }) {
  return (
    <>
      {text.split(URL_RE).map((part, i) =>
        i % 2 ? (
          <a key={i} href={part} rel="nofollow noopener noreferrer" target="_blank" className="break-all text-pink underline underline-offset-2">
            {part.replace(/^https:\/\/(www\.)?/, "").replace(/\/$/, "")}
          </a>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

function Pictures({ v, labels, cap, wide }: { v: BlockValue; labels?: string[]; cap?: string; wide?: boolean }) {
  const urls = v.imgs ?? [];
  if (!urls.length) return null;
  const alt = s(v, "alt");
  return (
    <figure className={cn("grid gap-2.5", wide && "lg:-mx-10")}>
      <div className={cn("grid gap-2.5", urls.length === 2 && "grid-cols-2", urls.length >= 3 && "grid-cols-1 sm:grid-cols-3")}>
        {urls.map((u, j) => (
          <div key={u + j} className="relative">
            <img
              src={u}
              alt={labels?.[j] ? `${labels[j]}: ${alt}`.replace(/: $/, "") : alt}
              loading="lazy"
              decoding="async"
              className={cn("w-full rounded-2xl border-2 border-ink object-cover", urls.length === 1 ? "aspect-[16/9]" : "aspect-[4/5] sm:aspect-square")}
            />
            {labels?.[j] && (
              <span className="absolute top-2.5 left-2.5 rounded-full border-2 border-ink bg-white px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.08em] uppercase">
                {labels[j]}
              </span>
            )}
          </div>
        ))}
      </div>
      {cap && <figcaption className="text-[13px] leading-snug text-slate">{cap}</figcaption>}
    </figure>
  );
}

function ListBox({ title, items, tone }: { title: string; items: string[]; tone: string }) {
  if (!items.length) return null;
  return (
    <aside className={cn(box, tone)}>
      <p className="font-display text-[18px] font-bold">{title}</p>
      <ul className="mt-2.5 grid gap-2">
        {items.map((t, j) => (
          <li key={j} className="grid grid-cols-[18px_minmax(0,1fr)] gap-2 leading-[1.6]">
            <span aria-hidden className="mt-[0.55em] size-2 rounded-full bg-ink" />
            {t}
          </li>
        ))}
      </ul>
    </aside>
  );
}

const GLANCE = [
  ["a", "Industry"],
  ["b", "Timeline"],
  ["c", "Channels"],
  ["d", "Result"],
] as const;

function BlockView({ b, n, id, authorFirst, date }: { b: Block; n: number; id?: string; authorFirst: string; date: string }) {
  const v = b.v;
  const t = s(v, "t");
  switch (b.type) {
    case "p":
      return t ? (
        <p
          className={cn(
            "text-[17px] leading-[1.75] whitespace-pre-line lg:text-[18px]",
            v.drop && "first-letter:float-left first-letter:pt-1.5 first-letter:pr-2 first-letter:font-display first-letter:text-[3.4rem] first-letter:leading-[.8] first-letter:font-bold first-letter:text-pink",
          )}
        >
          {t}
        </p>
      ) : null;
    case "h2":
      return t ? (
        <h2 id={id} className="mt-4 scroll-mt-6 text-[26px] leading-[1.15] font-bold tracking-[-0.02em] lg:text-[32px]">
          {t}
        </h2>
      ) : null;
    case "take":
      return <ListBox title="Key takeaways" items={lines(t)} tone="bg-aqua" />;
    case "steal":
      return <ListBox title="What you can steal" items={lines(t)} tone="bg-lime" />;
    case "img":
      return <Pictures v={v} cap={s(v, "cap")} wide />;
    case "pair":
      return <Pictures v={v} cap={s(v, "cap")} />;
    case "ba":
      return <Pictures v={v} cap={s(v, "cap")} labels={["Before", "After"]} />;
    case "gallery":
      return <Pictures v={v} cap={s(v, "cap")} />;
    case "quote":
      return t ? (
        <blockquote className="border-l-4 border-pink py-1 pl-5 font-display text-[24px] leading-[1.3] font-semibold italic lg:text-[28px]">{t}</blockquote>
      ) : null;
    case "cta": {
      const h = s(v, "h");
      const button = s(v, "b") || "Apply now";
      return h || s(v, "s") ? (
        <aside className={cn(box, "flex flex-wrap items-center justify-between gap-4 bg-ink text-white")}>
          <div>
            {h && <p className="font-display text-[20px] font-bold">{h}</p>}
            {s(v, "s") && <p className="mt-1 text-white/80">{s(v, "s")}</p>}
          </div>
          <a href={BLOCK_CTA_HREF} className="rounded-full border-2 border-white bg-pink px-5 py-2.5 text-[15px] font-semibold text-white">
            {button}
          </a>
        </aside>
      ) : null;
    }
    case "short":
      return t ? (
        <aside className={cn(box, "bg-ink text-white")}>
          <p className="text-[11px] font-semibold tracking-[0.14em] text-lime uppercase">The short answer</p>
          <p className="mt-1.5 font-display text-[21px] leading-[1.35] font-semibold">{t}</p>
        </aside>
      ) : null;
    case "qa": {
      const q = s(v, "q");
      const a = s(v, "a");
      return q && a ? (
        <section className="grid gap-2.5 border-t-2 border-ink/10 pt-5">
          <h2 id={id} className="scroll-mt-6 text-[24px] leading-[1.2] font-bold tracking-[-0.02em] lg:text-[28px]">
            {q}
          </h2>
          <p className="border-l-[3px] border-aqua pl-4 text-[17px] leading-[1.75] whitespace-pre-line lg:text-[18px]">{a}</p>
        </section>
      ) : null;
    }
    case "glance": {
      const facts = GLANCE.filter(([k]) => s(v, k));
      return facts.length ? (
        <dl className={cn("grid grid-cols-2 gap-px overflow-hidden rounded-2xl border-2 border-ink bg-ink/15", facts.length === 3 && "sm:grid-cols-3", facts.length === 4 && "sm:grid-cols-4", facts.length === 1 && "grid-cols-1")}>
          {facts.map(([k, label]) => (
            <div key={k} className="bg-white px-3 py-3.5 text-center">
              <dt className="text-[11px] font-semibold tracking-[0.1em] text-slate uppercase">{label}</dt>
              <dd className="mt-1 font-display text-[20px] font-bold">{s(v, k)}</dd>
            </div>
          ))}
        </dl>
      ) : null;
    }
    case "chart": {
      const nums = chartValues(v.vals);
      if (!nums.length) return null;
      const max = Math.max(1, ...nums);
      const h = s(v, "h");
      return (
        <figure className="rounded-2xl border-2 border-ink bg-white p-4 lg:p-5">
          {h && <figcaption className="font-display text-[18px] font-bold">{h}</figcaption>}
          <div role="img" aria-label={`${h ? `${h}: ` : ""}${nums.join(", ")}`} className="mt-3 flex h-40 items-end gap-2">
            {nums.map((x, j) => (
              <div key={j} className="flex h-full flex-1 flex-col justify-end gap-1 text-center">
                <span aria-hidden className="text-[12px] font-semibold">
                  {x}
                </span>
                <span
                  aria-hidden
                  className={cn("block rounded-t-lg border-2 border-ink", j === nums.length - 1 ? "bg-pink" : "bg-aqua")}
                  style={{ height: `${Math.max(2, (x / max) * 100)}%` }}
                />
              </div>
            ))}
          </div>
        </figure>
      );
    }
    case "video": {
      const link = s(v, "u");
      if (!link) return null;
      const src = videoEmbed(link);
      return src ? (
        <div className="overflow-hidden rounded-2xl border-2 border-ink bg-ink">
          <iframe
            src={src}
            title="Video"
            loading="lazy"
            allow="accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className={cn("block w-full", src.includes("instagram.com") ? "aspect-[4/5]" : "aspect-video")}
          />
        </div>
      ) : /^https:\/\//.test(link) ? (
        <p>
          <a href={link} rel="nofollow noopener noreferrer" target="_blank" className="font-semibold text-pink underline underline-offset-2">
            Watch the video ↗
          </a>
        </p>
      ) : null;
    }
    case "sources":
      return t ? (
        <p className="border-t-2 border-ink/10 pt-3 text-[14px] leading-[1.6] whitespace-pre-line text-slate">
          Sources: <Linkified text={t} />
        </p>
      ) : null;
    case "step": {
      const h = s(v, "h");
      const ck = lines(v.ck);
      if (!h && !ck.length) return null;
      return (
        <section className="grid grid-cols-[40px_minmax(0,1fr)] gap-4 rounded-2xl border-2 border-ink bg-white p-4 shadow-hard-sm lg:p-5">
          <span aria-hidden className="grid size-10 place-items-center rounded-full border-2 border-ink bg-pink font-display text-[18px] font-bold text-white">
            {n}
          </span>
          <div>
            {h && (
              <h2 id={id} className="text-[21px] leading-tight font-bold">
                <span className="sr-only">Step {n}: </span>
                {h}
              </h2>
            )}
            {s(v, "w") && <p className="mt-1 text-slate">{s(v, "w")}</p>}
            {!!ck.length && (
              <ul className="mt-3 grid gap-1.5">
                {ck.map((c, j) => (
                  <li key={j} className="grid grid-cols-[22px_minmax(0,1fr)] gap-1.5">
                    <span aria-hidden className="mt-[3px] grid size-[18px] place-items-center rounded-[5px] border-2 border-ink text-[11px] leading-none">
                      ✓
                    </span>
                    {c}
                  </li>
                ))}
              </ul>
            )}
            {s(v, "tool") && <p className="mt-3 rounded-lg bg-peach px-3 py-2 text-[14px]">{s(v, "tool")}</p>}
          </div>
        </section>
      );
    }
    case "memo":
      return (
        <div className="flex items-end justify-between gap-4 border-b-2 border-ink pb-2.5 text-[14px]">
          <p className="font-display text-[19px] font-bold italic">A note from {authorFirst}</p>
          <p className="text-right">
            {s(v, "n") && (
              <>
                Note No. <em className="font-display font-bold">{s(v, "n")}</em>
                <br />
              </>
            )}
            {formatDate(date)}
          </p>
        </div>
      );
    case "audio":
      // HQ can't record notes yet, so there is nothing to play
      return null;
    case "margin":
      return t ? <aside className="border-l-2 border-pink pl-4 font-display text-[19px] leading-snug text-pink italic">{t}</aside> : null;
    case "qcard":
      return t ? (
        <blockquote className="max-w-[440px] rotate-[-1deg] rounded-2xl border-2 border-ink bg-pink p-6 font-display text-[24px] leading-[1.2] font-bold text-white italic shadow-hard">
          {t}
        </blockquote>
      ) : null;
    case "week":
      return t ? (
        <aside className={cn(box, "bg-lime")}>
          <p className="font-display text-[18px] font-bold">The one thing to do this week</p>
          <p className="mt-1.5 leading-[1.6]">{t}</p>
        </aside>
      ) : null;
    case "fact": {
      const fig = s(v, "fig");
      const claim = s(v, "claim");
      if (!fig && !claim) return null;
      const src = s(v, "src");
      const date = s(v, "date");
      return (
        <aside className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 rounded-2xl border-2 border-ink bg-white px-4 py-3.5 shadow-hard-sm">
          {fig && <p className="min-w-[64px] font-display text-[32px] leading-none font-bold text-pink">{fig}</p>}
          <div className={cn(!fig && "col-span-2")}>
            {claim && <p className="leading-[1.55]">{claim}</p>}
            {(src || date) && (
              <p className="mt-1 text-[13px] text-slate">
                {src && (
                  <>
                    Source: <Linkified text={src} />
                  </>
                )}
                {src && date && " · "}
                {date && <>Checked {formatDate(date)}</>}
              </p>
            )}
          </div>
        </aside>
      );
    }
  }
}

/** A post's blocks, in order. */
export function Blocks({ blocks, authorFirst, date }: { blocks: Block[]; authorFirst: string; date: string }) {
  const ids = headingIds(blocks);
  let step = 0;
  return (
    <div className="grid gap-6">
      {blocks.map((b, i) => {
        if (b.type === "step") step++;
        return <BlockView key={i} b={b} n={step} id={ids.get(i)} authorFirst={authorFirst} date={date} />;
      })}
    </div>
  );
}
