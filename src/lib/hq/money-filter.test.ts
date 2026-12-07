import { describe, expect, it } from "vitest";
import { adNoMoney, adRatios, clientNoMoney, contactNoMoney, contractNoMoney, dealNoMoney, talentNoMoney, totalRoas } from "./money-filter";

// Everyone and everything here is made up.

describe("money out of the data for roles that don't see it", () => {
  it("clears every amount and keeps everything else", () => {
    expect(clientNoMoney({ id: "c1", name: "Acme Test", fee: 500000, currency: "NGN", billing: "monthly" })).toEqual({ id: "c1", name: "Acme Test", fee: null, currency: "NGN", billing: "monthly" });
    expect(contactNoMoney({ id: "k1", name: "Kemi Test", value: 250000, currency: "USD" })).toEqual({ id: "k1", name: "Kemi Test", value: null, currency: "USD" });
    expect(contractNoMoney({ id: "x", value: 9, history: [{ start: "2026-01-01", end: "2026-06-30", value: 8, at: "" }] })).toEqual({
      id: "x",
      value: null,
      history: [{ start: "2026-01-01", end: "2026-06-30", value: null, at: "" }],
    });
    expect(talentNoMoney({ id: "t", name: "Tola Test", commission: 20, payFlow: "via_dss" })).toEqual({ id: "t", name: "Tola Test", commission: null, payFlow: "via_dss" });
    expect(dealNoMoney({ id: "d", brand: "Brand A", proposed: 1, fee: 2, received: 3, commissionPct: 20, currency: "NGN" })).toEqual({
      id: "d",
      brand: "Brand A",
      proposed: null,
      fee: null,
      received: null,
      commissionPct: null,
      currency: "NGN",
    });
  });

  it("sends an ad's return and budget used as ratios instead of the amounts", () => {
    const ad = { id: "a", name: "Launch", spend: 120000, budget: 100000, revenue: 300000, loggedSpend: 120000, clicks: 50 };
    expect(adRatios(ad)).toEqual({ roas: 2.5, budgetUsed: 120 });
    expect(adNoMoney(ad)).toEqual({ id: "a", name: "Launch", spend: null, budget: null, revenue: null, loggedSpend: null, clicks: 50, roas: 2.5, budgetUsed: 120 });
    expect(adRatios({ spend: null, budget: null, revenue: null })).toEqual({ roas: null, budgetUsed: null });
    expect(
      totalRoas([
        { spend: 100, revenue: 300 },
        { spend: 100, revenue: 100 },
      ]),
    ).toBe(2);
    expect(totalRoas([])).toBeNull();
  });
});
