// How money reads on screen, as HQ showed it. Pure, for the server and the browser.
//
// DSS keeps three accounts, one per currency, and they never mix: nothing is converted, and a
// total across currencies is always shown as one figure per currency.

export const CURRENCIES = ["NGN", "USD", "GBP"] as const;
export type Cur = (typeof CURRENCIES)[number];
export const isCur = (c: unknown): c is Cur => (CURRENCIES as readonly unknown[]).includes(c);
/** The currency, or naira (the default account) when it's missing or not one of the three. */
export const asCur = (c: unknown): Cur => (isCur(c) ? c : "NGN");
export const CUR_NAMES: Record<Cur, string> = { NGN: "Naira", USD: "Dollar", GBP: "Pound" };
const SYMBOL: Record<Cur, string> = { NGN: "₦", USD: "$", GBP: "£" };
export const curSymbol = (c?: string | null) => SYMBOL[asCur(c)];

/** ₦250,000 (no kobo for naira), $1,200.50; `compact` gives ₦1.2M. */
export function money(n: number | null | undefined, cur = "NGN", compact = false) {
  if (n === null || n === undefined || !Number.isFinite(n)) return "-";
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: cur || "NGN",
    notation: compact ? "compact" : "standard",
    maximumFractionDigits: compact ? 1 : cur === "NGN" || !cur ? 0 : 2,
  }).format(n);
}

/** Profit and loss cells: ₦1.2M, $45K, £3.4K, with negatives in brackets. */
export function shortN(n: number, cur = "NGN") {
  const a = Math.abs(n);
  const s = a >= 1e9 ? `${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e4 ? `${Math.round(a / 1e3)}K` : a >= 1e3 ? `${(a / 1e3).toFixed(1)}K` : String(Math.round(a));
  const sym = curSymbol(cur);
  return n < -0.5 ? `(${sym}${s})` : `${sym}${s}`;
}

/** A figure, or "-" when it rounds to nothing. */
export const cell = (n: number, cur = "NGN") => (Math.abs(n) < 0.5 ? "-" : shortN(n, cur));

/** Per-currency totals, NGN then USD then GBP. */
export type CurTotals = [Cur, number][];

/**
 * Adds amounts up separately for each currency, in NGN, USD, GBP order. Currencies with nothing
 * are left out; anything not in one of the three accounts is ignored rather than mixed in.
 */
export function byCur<T>(items: readonly T[], cur: (t: T) => string | null | undefined, amt: (t: T) => number | null | undefined): CurTotals {
  const sums = new Map<Cur, number>();
  for (const t of items) {
    const c = cur(t) || "NGN";
    if (!isCur(c)) continue;
    const v = Number(amt(t));
    if (!Number.isFinite(v) || v === 0) continue;
    sums.set(c, (sums.get(c) ?? 0) + v);
  }
  return CURRENCIES.filter((c) => sums.has(c)).map((c) => [c, sums.get(c)!]);
}

/** "₦4.2M · $3,500": one figure per currency, or ₦0 when there's nothing at all. */
export function moneyEach(totals: CurTotals, compact = false, empty = money(0, "NGN", compact)) {
  return totals.length ? totals.map(([c, v]) => money(v, c, compact)).join(" · ") : empty;
}
