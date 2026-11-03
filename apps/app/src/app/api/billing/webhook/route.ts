import {
  constructStripeEvent,
  InvalidWebhookSignatureError,
  normalizeStripeEvent,
  processWebhookEventOnce,
  projectSubscriptionEvent,
  UnrecognizedSubscriptionPlanError
} from "@uredan/billing";
import {
  createBillingEventRepository,
  createSubscriptionRepository,
  SubscriptionOwnerUnresolvedError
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

    let event: ReturnType<typeof constructStripeEvent>;
    try {
      event = constructStripeEvent(await request.text(), signature);
    } catch (error) {
      if (!(error instanceof InvalidWebhookSignatureError)) throw error;
      annotateRouteTelemetry({ provider: "stripe", reason: "invalid_signature" });
      return Response.json({ error: "Invalid Stripe signature." }, { status: 400 });
    }
    const normalized = normalizeStripeEvent(event);
    const eventStore = createBillingEventRepository();
    const subscriptions = createSubscriptionRepository();

    let outcome: "processed" | "duplicate";
    try {
      outcome = await processWebhookEventOnce(normalized, eventStore, async (billingEvent) => {
        if (billingEvent.kind === "ignored") return;

        // Only this verified event, projected onto the owner's locked record,
        // can change a paid entitlement.
        await subscriptions.applyProviderEvent(billingEvent, (existing) =>
          projectSubscriptionEvent(billingEvent, existing)
        );
      });
    } catch (error) {
      if (error instanceof SubscriptionOwnerUnresolvedError) {
        annotateRouteTelemetry({ provider: "stripe", reason: "owner_unresolved" });
      } else if (error instanceof UnrecognizedSubscriptionPlanError) {
        annotateRouteTelemetry({ provider: "stripe", reason: "plan_unresolved" });
      }
      throw error;
    }

    annotateRouteTelemetry({ provider: "stripe", reason: outcome });
    return Response.json({ received: true, outcome });
  }
);
