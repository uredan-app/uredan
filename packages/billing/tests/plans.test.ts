import { describe, expect, it } from "vitest";

import {
  BILLING_PLANS,
  getStripePriceId,
  readStripePriceIds,
  resolvePlanFromPriceId
} from "../src/plans";

describe("billing plans", () => {
  const priceIds = {
    weekly_eur: "price_weekly",
    annual_eur: "price_annual"
  };

  it("locks the customer-visible and charged amounts", () => {
    expect(BILLING_PLANS.weekly_eur).toMatchObject({
      amountCents: 999,
      headlineAmount: "€9.99/week"
    });
    expect(BILLING_PLANS.annual_eur).toMatchObject({
      amountCents: 40_749,
      headlineAmount: "€7.99/week",
      chargeDisclosure: "€407.49 charged once per year"
    });
  });

  it("maps only server-owned price IDs", () => {
    expect(getStripePriceId("annual_eur", priceIds)).toBe("price_annual");
    expect(resolvePlanFromPriceId("price_weekly", priceIds)).toBe("weekly_eur");
    expect(resolvePlanFromPriceId("price_attacker", priceIds)).toBeNull();
  });

  it("uses the documented Vercel environment names", () => {
    expect(
      readStripePriceIds({
        STRIPE_WEEKLY_PRICE_ID: "price_weekly",
        STRIPE_ANNUAL_PRICE_ID: "price_annual"
      })
    ).toEqual(priceIds);
  });
});
