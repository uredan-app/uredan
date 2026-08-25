import {
  constructStripeEvent,
  normalizeStripeEvent,
  processWebhookEventOnce
} from "@uredan/billing";
import {
  createBillingEventRepository,
  createSubscriptionRepository,
  type Subscription
} from "@uredan/db";

import { BillingUnavailableError } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";
import { getBillingMode } from "@/lib/runtime";

export const POST = withRouteTelemetry(
  { route: "/api/billing/webhook", noStore: true },
  async (request: Request): Promise<Response> => {
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.billingWebhook
    });

    if (getBillingMode() === "disabled") {
      throw new BillingUnavailableError();
    }

    const signature = request.headers.get("stripe-signature");
    if (!signature) {
      return Response.json({ error: "Missing Stripe signature." }, { status: 400 });
    }

    const event = constructStripeEvent(await request.text(), signature);
    const normalized = normalizeStripeEvent(event);
    const eventStore = createBillingEventRepository();
    const subscriptions = createSubscriptionRepository();

    const outcome = await processWebhookEventOnce(normalized, eventStore, async (billingEvent) => {
      if (billingEvent.kind === "ignored") return;

      const existing = await findSubscription(
        subscriptions,
        billingEvent.stripeCustomerId,
        billingEvent.stripeSubscriptionId
      );
      const ownerId = billingEvent.ownerId ?? existing?.ownerId;
      if (!ownerId) {
        throw new Error(`Unable to resolve the owner for Stripe event ${billingEvent.eventId}.`);
      }

      const providerStatus =
        billingEvent.kind === "checkout_completed"
          ? (existing?.providerStatus ?? "none")
          : (billingEvent.providerStatus ?? existing?.providerStatus ?? "none");

      await subscriptions.upsertForOwner(ownerId, {
        stripeCustomerId: billingEvent.stripeCustomerId ?? existing?.stripeCustomerId,
        stripeSubscriptionId: billingEvent.stripeSubscriptionId ?? existing?.stripeSubscriptionId,
        plan: billingEvent.plan ?? existing?.plan,
        providerStatus,
        currentPeriodEnd: billingEvent.currentPeriodEnd ?? existing?.currentPeriodEnd,
        cancelAtPeriodEnd: billingEvent.cancelAtPeriodEnd ?? existing?.cancelAtPeriodEnd ?? false,
        pastDueSince:
          providerStatus === "past_due"
            ? (billingEvent.pastDueSince ?? existing?.pastDueSince)
            : null,
        occurredAt: billingEvent.occurredAt
      });
    });

    annotateRouteTelemetry({ provider: "stripe", reason: outcome });
    return Response.json({ received: true, outcome });
  }
);

async function findSubscription(
  repository: ReturnType<typeof createSubscriptionRepository>,
  customerId: string | null,
  subscriptionId: string | null
): Promise<Subscription | null> {
  if (subscriptionId) {
    const subscription = await repository.getByStripeSubscriptionId(subscriptionId);
    if (subscription) return subscription;
  }
  return customerId ? repository.getByStripeCustomerId(customerId) : null;
}
