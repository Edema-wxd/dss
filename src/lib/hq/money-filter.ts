// Money out of the data for people whose roles don't see it (anyone outside SEES_MONEY). Pages
// already hide amounts on screen for them; these take the amounts out of what the server sends,
// so they can't be read in the browser's developer tools either. Rate cards stay: they're the
// prices DSS shares with brands, and HQ showed them to everyone on Talent.
//
// Pure, so it can be tested. Each takes the full record and returns the same shape with the
// amounts set to null; anything that isn't an amount (currency, billing, pay flow) is kept.

import { CURRENCIES, type Cur } from "./money";

type Amount = number | null;

export const clientNoMoney = <T extends { fee: Amount }>(c: T): T => ({ ...c, fee: null });

export const contactNoMoney = <T extends { value: Amount }>(c: T): T => ({ ...c, value: null });

export const contractNoMoney = <T extends { value: Amount; history: { value: Amount }[] }>(c: T): T => ({
  ...c,
  value: null,
  history: c.history.map((h) => ({ ...h, value: null })),
});

export const talentNoMoney = <T extends { commission: Amount }>(t: T): T => ({ ...t, commission: null });

export const dealNoMoney = <T extends { proposed: Amount; fee: Amount; received: Amount; commissionPct: Amount }>(d: T): T => ({
  ...d,
  proposed: null,
  fee: null,
  received: null,
  commissionPct: null,
});

/** How an ad is doing as ratios, which say nothing about the amounts behind them. */
export type AdRatios = { roas: number | null; budgetUsed: number | null };

export const adRatios = (a: { spend: Amount; budget: Amount; revenue: Amount }): AdRatios => ({
  roas: a.spend ? Math.round(((a.revenue ?? 0) / a.spend) * 10) / 10 : null,
  budgetUsed: a.budget && a.spend !== null ? Math.round((a.spend / a.budget) * 100) : null,
});

/** An ad without its budget, spend or revenue, but still with its return and how much budget is used. */
export const adNoMoney = <T extends { spend: Amount; budget: Amount; revenue: Amount; loggedSpend: Amount }>(a: T): T & AdRatios => ({
  ...a,
  ...adRatios(a),
  budget: null,
  spend: null,
  revenue: null,
  loggedSpend: null,
});

/** Return on ad spend across several ads in one currency, as one ratio. */
export function totalRoas(ads: readonly { spend: Amount; revenue: Amount }[]) {
  const spend = ads.reduce((s, a) => s + (a.spend ?? 0), 0);
  const revenue = ads.reduce((s, a) => s + (a.revenue ?? 0), 0);
  return spend ? Math.round((revenue / spend) * 10) / 10 : null;
}

/** Return on ad spend for each currency the ads are in, NGN then USD then GBP; never across currencies. */
export function roasByCur(ads: readonly { currency: string | null; spend: Amount; revenue: Amount }[]): [Cur, number][] {
  return CURRENCIES.flatMap((c): [Cur, number][] => {
    const r = totalRoas(ads.filter((a) => (a.currency || "NGN") === c));
    return r === null ? [] : [[c, r]];
  });
}
