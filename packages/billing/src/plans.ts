import { z } from "zod";

export const billingPlanKeySchema = z.enum(["weekly_eur", "annual_eur"]);
export type BillingPlanKey = z.infer<typeof billingPlanKeySchema>;

export interface BillingPlan {
  key: BillingPlanKey;
  currency: "eur";
  amountCents: number;
  interval: "week" | "year";
  intervalCount: 1;
  headlineAmount: string;
  chargeDisclosure: string;
  equivalentWeeklyCents: number;
  badge: string | null;
}

export const BILLING_PLANS = {
  weekly_eur: {
    key: "weekly_eur",
    currency: "eur",
    amountCents: 999,
    interval: "week",
    intervalCount: 1,
    headlineAmount: "€9.99/week",
    chargeDisclosure: "€9.99 charged every week",
    equivalentWeeklyCents: 999,
    badge: null
  },
  annual_eur: {
    key: "annual_eur",
    currency: "eur",
    amountCents: 40_749,
    interval: "year",
    intervalCount: 1,
    headlineAmount: "€7.99/week",
    chargeDisclosure: "€407.49 charged once per year",
    equivalentWeeklyCents: 799,
    badge: "Best value"
  }
} as const satisfies Record<BillingPlanKey, BillingPlan>;

export interface StripePriceIds {
  weekly_eur: string;
  annual_eur: string;
}

export function getBillingPlan(key: BillingPlanKey): BillingPlan {
  return BILLING_PLANS[key];
}

export function readStripePriceIds(environment: NodeJS.ProcessEnv = process.env): StripePriceIds {
  const weekly = environment.STRIPE_WEEKLY_PRICE_ID?.trim();
  const annual = environment.STRIPE_ANNUAL_PRICE_ID?.trim();

  if (!weekly || !annual) {
    throw new Error("STRIPE_WEEKLY_PRICE_ID and STRIPE_ANNUAL_PRICE_ID are required for billing.");
  }

  return { weekly_eur: weekly, annual_eur: annual };
}

export function getStripePriceId(
  plan: BillingPlanKey,
  priceIds: StripePriceIds = readStripePriceIds()
): string {
  return priceIds[plan];
}

export function resolvePlanFromPriceId(
  priceId: string | null | undefined,
  priceIds: StripePriceIds
): BillingPlanKey | null {
  if (priceId === priceIds.weekly_eur) {
    return "weekly_eur";
  }
  if (priceId === priceIds.annual_eur) {
    return "annual_eur";
  }
  return null;
}
