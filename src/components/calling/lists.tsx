"use client";

import { useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import { importMessages, importRows } from "@/app/calling-desk/actions";
import { Panel, btn, fieldClass, useToast } from "@/components/desk/ui";
import { CADENCES, type Cadence, MARKETS, type MarketKey, type ProspectList, type ProspectRow, marketOf } from "@/lib/hq/calling-model";
import { type Workbook, nameKey, readWorkbook } from "@/lib/hq/prospect-sheet";
import { readXlsx } from "@/lib/hq/xlsx-read";
import { cn } from "@/lib/utils";

// Adding prospects from a spreadsheet. The file is read here in the browser; only the rows go to
// the server, in parts, after a look at what was found.

const PART = 40;
type Pick = { on: boolean; name: string; market: MarketKey; cadence: Cadence };

export function Lists({ lists, rows }: { lists: ProspectList[]; rows: ProspectRow[] }) {
  const toast = useToast();
  const [book, setBook] = useState<{ file: string; data: Workbook } | null>(null);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState("");

  const read = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    setResult("");
    setBook(null);
    setBusy("Reading the file…");
    try {
      if (file.size > 10_000_000) throw new Error("That file is over 10 MB. Remove the pictures or split it, and try again.");
      const data = readWorkbook(await readXlsx(await file.arrayBuffer()));
      if (!data.lists.length && !data.messages.length) throw new Error("No prospects found. A list needs a column for the business name, and one for the stage or contact details.");
      setBook({ file: file.name, data });
      setPicks(
        data.lists.map((l) => {
          const known = lists.find((x) => x.name.toLowerCase() === l.name.toLowerCase());
          return { on: true, name: l.name, market: known?.market ?? l.market, cadence: known?.cadence ?? l.cadence };
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that file.");
    } finally {
      setBusy("");
    }
  };

  const add = async () => {
    if (!book) return;
    setError("");
    let added = 0;
    let updated = 0;
    const notes: string[] = [];
    try {
      for (const [i, l] of book.data.lists.entries()) {
        const pick = picks[i];
        if (!pick.on) continue;
        for (let at = 0; at < l.rows.length; at += PART) {
          setBusy(`Adding ${pick.name}: ${Math.min(at + PART, l.rows.length)} of ${l.rows.length}`);
          const r = await importRows({ name: pick.name, market: pick.market, cadence: pick.cadence, rows: l.rows.slice(at, at + PART) });
          if (!r.ok) throw new Error(r.error);
          added += r.added ?? 0;
          updated += r.updated ?? 0;
        }
      }
      for (let at = 0; at < book.data.messages.length; at += PART) {
        setBusy("Adding the messages");
        const r = await importMessages(book.data.messages.slice(at, at + PART));
        if (!r.ok) throw new Error(r.error);
        if (r.matched) notes.push(`Messages added for ${r.matched}.`);
        if (r.missing?.length) notes.push(`No prospect found for: ${r.missing.join(", ")}.`);
      }
      setResult([`${added} prospect${added === 1 ? "" : "s"} added`, updated ? `, ${updated} already here had their research refreshed` : "", ". ", notes.join(" ")].join("").trim());
      setBook(null);
      toast("List added");
    } catch (e) {
      setError(`${e instanceof Error && e.message ? e.message : "The connection dropped."} ${added + updated ? `${added + updated} went in before that. ` : ""}It's safe to add the file again: nobody is added twice.`);
    } finally {
      setBusy("");
    }
  };

  const set = (i: number, p: Partial<Pick>) => setPicks((all) => all.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const chosen = picks.some((p) => p.on) || Boolean(book?.data.messages.length);

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Panel title="Add prospects from a spreadsheet">
        <label className={cn("grid cursor-pointer justify-items-center gap-2 rounded-2xl border-2 border-dashed border-ink/30 px-4 py-8 text-center hover:border-ink focus-within:border-ink", busy && "pointer-events-none opacity-60")}>
          <FileSpreadsheet className="size-7 text-pink" aria-hidden />
          <b className="font-semibold">{book ? book.file : "Choose an Excel file"}</b>
          <span className="max-w-[44ch] text-sm text-slate">Use your outreach tracker&apos;s headings: Salon, Studio or Business, then Stage, Verified contact, Next action date and the rest. From Google Sheets, download it as .xlsx.</span>
          <input type="file" accept=".xlsx" disabled={Boolean(busy)} className="sr-only" onChange={(e) => (void read(e.target.files?.[0]), (e.target.value = ""))} />
        </label>
        <div aria-live="polite" className="mt-3 text-sm empty:hidden">
          {busy && <p className="font-medium">{busy}</p>}
          {error && <p className="rounded-xl bg-[#fbe3e5] px-3 py-2 text-[#a11f2f]">{error}</p>}
          {result && <p className="rounded-xl bg-[#e0f1e7] px-3 py-2">{result}</p>}
        </div>
        {book && (
          <div className="mt-4 grid gap-4">
            {book.data.lists.map((l, i) => {
              const here = new Set(rows.filter((r) => lists.find((x) => x.id === r.listId)?.name.toLowerCase() === picks[i].name.trim().toLowerCase()).map((r) => nameKey(r.name)));
              const old = l.rows.filter((r) => here.has(nameKey(r.name))).length;
              const written = l.rows.filter((r) => r.messages.length).length;
              return (
                <fieldset key={i} className="grid gap-3 rounded-2xl border-2 border-ink/15 p-4">
                  <label className="flex items-start gap-3">
                    <input type="checkbox" checked={picks[i].on} onChange={(e) => set(i, { on: e.target.checked })} className="mt-1 size-4 accent-ink" />
                    <span>
                      <b className="block font-semibold">{l.name}</b>
                      <span className="text-sm text-slate">
                        {l.rows.length - old} new{old ? `, ${old} already here` : ""}. {written ? `${written} have messages written.` : "No messages written."}
                      </span>
                    </span>
                  </label>
                  {picks[i].on && (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <label className="grid gap-1 text-xs font-bold text-slate">
                        List name
                        <input value={picks[i].name} maxLength={80} onChange={(e) => set(i, { name: e.target.value })} className={cn(fieldClass, "font-normal text-ink")} />
                      </label>
                      <label className="grid gap-1 text-xs font-bold text-slate">
                        Market
                        <select value={picks[i].market} onChange={(e) => set(i, { market: e.target.value as MarketKey, cadence: marketOf(e.target.value).cadence })} className={cn(fieldClass, "font-normal text-ink")}>
                          {MARKETS.map((m) => (
                            <option key={m.key} value={m.key}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="grid gap-1 text-xs font-bold text-slate">
                        Sequence
                        <select value={picks[i].cadence} onChange={(e) => set(i, { cadence: e.target.value as Cadence })} className={cn(fieldClass, "font-normal text-ink")}>
                          {CADENCES.map(([k, label]) => (
                            <option key={k} value={k}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                </fieldset>
              );
            })}
            {book.data.messages.length > 0 && <p className="text-sm">Messages for {book.data.messages.length} businesses will go on the prospects already here.</p>}
            <button type="button" disabled={Boolean(busy) || !chosen} onClick={add} className={cn(btn.base, btn.primary, "justify-self-start")}>
              Add to the desk
            </button>
          </div>
        )}
      </Panel>
      <div className="grid gap-5">
        <Panel title="Lists here">
          {lists.length ? (
            <ul className="grid gap-2 text-sm">
              {lists.map((l) => (
                <li key={l.id} className="flex justify-between gap-3">
                  <span>{l.name}</span>
                  <b className="tabular-nums">{rows.filter((r) => r.listId === l.id).length}</b>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate">None yet.</p>
          )}
        </Panel>
        <Panel title="Good to know">
          <ul className="grid gap-2 text-sm">
            <li>Dates already past move to the next sending day, Tuesday to Thursday, and skip 21 December to 2 January.</li>
            <li>Adding a list again refreshes the research. Stages, notes and dates stay as they are here.</li>
            <li>A New York or San Francisco lead with no email gets the shorter DM sequence.</li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}
