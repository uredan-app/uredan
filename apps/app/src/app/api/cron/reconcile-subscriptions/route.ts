import { billingPlanKeySchema, retrieveSubscription, type BillingPlanKey } from "@uredan/billing";
import { createSubscriptionRepository } from "@uredan/db";
import type Stripe from "stripe";

import { routeError } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getBillingMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  try {
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.subscriptionCron
    });

    if (!isAuthorizedCron(request)) {
      return Response.json({ error: "Unauthorized." }, { status: 401 });
    }
    const billingMode = getBillingMode();
    if (billingMode !== "live") {
      return Response.json({ reconciled: 0, mode: billingMode });
    }

    const repository = createSubscriptionRepository();
    const records = await repository.listWithStripeSubscriptionIds(100);
    let reconciled = 0;

    for (const record of records) {
      if (!record.stripeSubscriptionId) continue;
      const stripeSubscription = await retrieveSubscription(record.stripeSubscriptionId);
      const customerId =
        typeof stripeSubscription.customer === "string"
          ? stripeSubscription.customer
          : stripeSubscription.customer.id;
      const periodEnd = subscriptionPeriodEnd(stripeSubscription);
      const plan =
        readPlan(
          stripeSubscription.metadata.uredan_plan ?? stripeSubscription.metadata.nunc_plan
        ) ?? record.plan;

      await repository.upsertForOwner(record.ownerId, {
        stripeCustomerId: customerId,
        stripeSubscriptionId: stripeSubscription.id,
        plan,
        providerStatus: stripeSubscription.status,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: stripeSubscription.cancel_at_period_end,
        pastDueSince:
          stripeSubscription.status === "past_due" ? (record.pastDueSince ?? new Date()) : null
      });
      reconciled += 1;
    }

    return Response.json({ reconciled });
  } catch (error) {
    return routeError(error);
  }
}

function isAuthorizedCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

function readPlan(value: string | undefined): BillingPlanKey | null {
  const result = billingPlanKeySchema.safeParse(value);
  return result.success ? result.data : null;
}

function subscriptionPeriodEnd(subscription: Stripe.Subscription): Date | null {
  const periodEnd = subscription.items.data
    .map((item) => item.current_period_end)
    .filter((value): value is number => typeof value === "number")
    .sort((left, right) => right - left)[0];

  return periodEnd ? new Date(periodEnd * 1000) : null;
}
