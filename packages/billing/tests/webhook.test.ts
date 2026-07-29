import type Stripe from "stripe";
import { describe, expect, it } from "vitest";

import {
  normalizeStripeEvent,
  processWebhookEventOnce,
  type WebhookEventStore
} from "../src/webhook";

const priceIds = {
  weekly_eur: "price_weekly",
  annual_eur: "price_annual"
};

describe("Stripe webhook normalization", () => {
  it("normalizes an owner-scoped subscription update", () => {
    const event = {
      id: "evt_123",
      type: "customer.subscription.updated",
      created: 1_785_168_000,
      data: {
        object: {
          id: "sub_123",
          customer: "cus_123",
          status: "active",
          cancel_at_period_end: true,
          current_period_end: 1_816_704_000,
          metadata: { uredan_user_id: "user_123" },
          items: { data: [{ price: { id: "price_annual" } }] }
        }
      }
    } as unknown as Stripe.Event;

    expect(normalizeStripeEvent(event, priceIds)).toMatchObject({
      eventId: "evt_123",
      kind: "subscription_updated",
      ownerId: "user_123",
      stripeCustomerId: "cus_123",
      stripeSubscriptionId: "sub_123",
      plan: "annual_eur",
      providerStatus: "active",
      cancelAtPeriodEnd: true
    });
  });

  it("accepts legacy metadata written before the rebrand", () => {
    const event = {
      id: "evt_legacy",
      type: "customer.subscription.updated",
      created: 1_785_168_000,
      data: {
        object: {
          id: "sub_legacy",
          customer: "cus_legacy",
          status: "active",
          metadata: {
            nunc_user_id: "user_legacy",
            nunc_plan: "weekly_eur"
          }
        }
      }
    } as unknown as Stripe.Event;

    expect(normalizeStripeEvent(event, priceIds)).toMatchObject({
      ownerId: "user_legacy",
      plan: "weekly_eur"
    });
  });
});

describe("webhook idempotency", () => {
  it("handles a claimed event once and reports replays", async () => {
    const claimed = new Set<string>();
    const store: WebhookEventStore = {
      async claim(event) {
        if (claimed.has(event.eventId)) return false;
        claimed.add(event.eventId);
        return true;
      },
      async markProcessed() {},
      async markFailed() {}
    };
    const event = normalizeStripeEvent(
      {
        id: "evt_once",
        type: "invoice.payment_succeeded",
        created: 1_785_168_000,
        data: { object: { customer: "cus_123" } }
      } as unknown as Stripe.Event,
      priceIds
    );
    let handled = 0;

    expect(
      await processWebhookEventOnce(event, store, async () => {
        handled += 1;
      })
    ).toBe("processed");
    expect(
      await processWebhookEventOnce(event, store, async () => {
        handled += 1;
      })
    ).toBe("duplicate");
    expect(handled).toBe(1);
  });
});
