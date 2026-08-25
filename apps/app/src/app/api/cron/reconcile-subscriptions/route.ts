import {
  migrateSubscriptionMetadata,
  retrieveSubscription,
  type StripeSubscription,
  subscriptionPlanFromMetadata
} from "@uredan/billing";
import { createSubscriptionRepository } from "@uredan/db";

import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";
import { getBillingMode } from "@/lib/runtime";

export const GET = withRouteTelemetry(
  { route: "/api/cron/reconcile-subscriptions", job: "reconcile-subscriptions", noStore: true },
  async (request: Request): Promise<Response> => {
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
      const plan = subscriptionPlanFromMetadata(stripeSubscription.metadata) ?? record.plan;

      if (plan) {
        await migrateSubscriptionMetadata({
          subscription: stripeSubscription,
          ownerId: record.ownerId,
          plan
        });
      }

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
  }
);

function isAuthorizedCron(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return request.headers.get("authorization") === `Bearer ${secret}`;
}

function subscriptionPeriodEnd(subscription: StripeSubscription): Date | null {
  const periodEnd = subscription.items.data
    .map((item) => item.current_period_end)
    .filter((value): value is number => typeof value === "number")
    .sort((left, right) => right - left)[0];

  return periodEnd ? new Date(periodEnd * 1000) : null;
}
