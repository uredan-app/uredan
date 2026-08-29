import type Stripe from "stripe";
import { describe, expect, it, vi } from "vitest";

import {
  createCheckoutSession,
  migrateSubscriptionMetadata,
  subscriptionPlanFromMetadata
} from "../src/server";

describe("Stripe checkout data minimization", () => {
  it("does not transfer the Uredan account email when Stripe has no existing customer", async () => {
    const create = vi.fn(async (_params: Stripe.Checkout.SessionCreateParams) => ({
      id: "cs_123",
      url: "https://checkout.stripe.test"
    }));
    const stripe = { checkout: { sessions: { create } } } as unknown as Stripe;

    await createCheckoutSession(
      {
        ownerId: "owner-1",
        plan: "weekly_eur",
        successUrl: "https://app.uredan.test/planner?checkout=success",
        cancelUrl: "https://app.uredan.test/planner?checkout=canceled",
        priceIds: { weekly_eur: "price_weekly", annual_eur: "price_annual" }
      },
      stripe
    );

    expect(create).toHaveBeenCalledOnce();
    const params = create.mock.calls[0]?.[0];
    expect(params).not.toHaveProperty("customer_email");
    expect(params).not.toHaveProperty("customer");
  });
});

describe("Stripe subscription metadata migration", () => {
  it("reads the transitional plan and canonicalizes provider metadata", async () => {
    const update = vi.fn(async () => ({}));
    const stripe = { subscriptions: { update } } as unknown as Stripe;
    const subscription = {
      id: "sub_123",
      metadata: { nunc_user_id: "owner-1", nunc_plan: "weekly_eur" }
    };

    expect(subscriptionPlanFromMetadata(subscription.metadata)).toBe("weekly_eur");
    await expect(
      migrateSubscriptionMetadata({ subscription, ownerId: "owner-1", plan: "weekly_eur" }, stripe)
    ).resolves.toBe(true);
    expect(update).toHaveBeenCalledWith("sub_123", {
      metadata: {
        uredan_user_id: "owner-1",
        uredan_plan: "weekly_eur",
        nunc_user_id: "",
        nunc_plan: ""
      }
    });
  });

  it("does not write metadata that is already canonical", async () => {
    const update = vi.fn(async () => ({}));
    const stripe = { subscriptions: { update } } as unknown as Stripe;

    await expect(
      migrateSubscriptionMetadata(
        {
          subscription: {
            id: "sub_123",
            metadata: { uredan_user_id: "owner-1", uredan_plan: "annual_eur" }
          },
          ownerId: "owner-1",
          plan: "annual_eur"
        },
        stripe
      )
    ).resolves.toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
});
