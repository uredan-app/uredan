import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  checkoutSessionCompleted,
  invoiceEvent,
  SENSITIVE_STRIPE_FIXTURE_VALUES,
  signedStripeEvent,
  signStripePayload,
  subscriptionEvent,
  TEST_STRIPE_PRICE_IDS,
  TEST_STRIPE_SECRET_KEY,
  TEST_STRIPE_WEBHOOK_SECRET,
  unixSeconds
} from "../src/testing";
import {
  constructStripeEvent,
  InvalidWebhookSignatureError,
  normalizeStripeEvent,
  type NormalizedBillingEvent
} from "../src/webhook";

const stripe = new Stripe(TEST_STRIPE_SECRET_KEY);
const now = new Date("2026-11-03T12:00:00.000Z");
const created = unixSeconds(now);
const periodEnd = created + 7 * 24 * 60 * 60;
const reference = {
  customerId: "cus_signed",
  subscriptionId: "sub_signed",
  ownerId: "a0000000-0000-4000-8000-000000000001"
};

function verify(body: string, signature: string): NormalizedBillingEvent {
  return normalizeStripeEvent(constructStripeEvent(body, signature, stripe), TEST_STRIPE_PRICE_IDS);
}

describe("signed Stripe webhook fixtures", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now });
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", TEST_STRIPE_WEBHOOK_SECRET);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("verifies and normalizes a signed checkout completion without a provider status", () => {
    const { body, signature } = signedStripeEvent(
      checkoutSessionCompleted({ id: "evt_checkout", created, ...reference, plan: "weekly_eur" })
    );

    expect(verify(body, signature)).toEqual({
      eventId: "evt_checkout",
      eventType: "checkout.session.completed",
      kind: "checkout_completed",
      occurredAt: now,
      ownerId: reference.ownerId,
      stripeCustomerId: reference.customerId,
      stripeSubscriptionId: reference.subscriptionId,
      plan: "weekly_eur",
      providerStatus: "complete",
      currentPeriodEnd: null,
      cancelAtPeriodEnd: null,
      pastDueSince: null
    });
  });

  it.each([
    ["customer.subscription.created", "active", false, "subscription_updated", "active"],
    ["customer.subscription.updated", "active", true, "subscription_updated", "active"],
    ["customer.subscription.updated", "unpaid", false, "subscription_updated", "unpaid"],
    ["customer.subscription.deleted", "canceled", false, "subscription_deleted", "canceled"]
  ] as const)(
    "verifies a signed %s (%s, cancel at period end %s)",
    (type, status, cancelAtPeriodEnd, kind, providerStatus) => {
      const { body, signature } = signedStripeEvent(
        subscriptionEvent(type, {
          id: `evt_${type}_${status}`,
          created,
          ...reference,
          status,
          cancelAtPeriodEnd,
          priceId: TEST_STRIPE_PRICE_IDS.annual_eur,
          currentPeriodEnd: periodEnd
        })
      );

      expect(verify(body, signature)).toMatchObject({
        kind,
        ownerId: reference.ownerId,
        stripeCustomerId: reference.customerId,
        stripeSubscriptionId: reference.subscriptionId,
        plan: "annual_eur",
        providerStatus,
        cancelAtPeriodEnd,
        currentPeriodEnd: new Date(periodEnd * 1000),
        pastDueSince: null
      });
    }
  );

  it("verifies signed invoice success and failure through the subscription parent", () => {
    const succeeded = signedStripeEvent(
      invoiceEvent("invoice.payment_succeeded", {
        id: "evt_paid",
        created,
        ...reference,
        priceId: TEST_STRIPE_PRICE_IDS.weekly_eur,
        periodEnd
      })
    );
    const failed = signedStripeEvent(
      invoiceEvent("invoice.payment_failed", {
        id: "evt_failed",
        created,
        ...reference,
        priceId: TEST_STRIPE_PRICE_IDS.weekly_eur,
        periodEnd
      })
    );

    expect(verify(succeeded.body, succeeded.signature)).toMatchObject({
      kind: "payment_succeeded",
      stripeSubscriptionId: reference.subscriptionId,
      plan: "weekly_eur",
      providerStatus: "active",
      pastDueSince: null
    });
    expect(verify(failed.body, failed.signature)).toMatchObject({
      kind: "payment_failed",
      stripeSubscriptionId: reference.subscriptionId,
      plan: "weekly_eur",
      providerStatus: "past_due",
      pastDueSince: now
    });
  });

  it("resolves an unknown price to no plan rather than guessing", () => {
    const { body, signature } = signedStripeEvent(
      subscriptionEvent("customer.subscription.updated", {
        id: "evt_unknown_price",
        created,
        customerId: reference.customerId,
        subscriptionId: reference.subscriptionId,
        status: "active",
        priceId: "price_not_in_catalog",
        currentPeriodEnd: periodEnd
      })
    );

    expect(verify(body, signature)).toMatchObject({ plan: null, ownerId: null });
  });

  it("ignores unsupported signed event types", () => {
    const { body, signature } = signedStripeEvent({
      id: "evt_other",
      type: "customer.updated",
      created,
      object: { id: reference.customerId, object: "customer" }
    });

    expect(verify(body, signature).kind).toBe("ignored");
  });

  it.each([
    [
      "a tampered body",
      (fixture: { body: string; signature: string }) => ({
        body: fixture.body.replace("weekly_eur", "annual_eur"),
        signature: fixture.signature
      })
    ],
    [
      "another endpoint's secret",
      (fixture: { body: string; signature: string }) => ({
        body: fixture.body,
        signature: signStripePayload(fixture.body, { secret: "whsec_another_endpoint" })
      })
    ],
    [
      "a replayed signature outside the tolerance window",
      (fixture: { body: string; signature: string }) => ({
        body: fixture.body,
        signature: signStripePayload(fixture.body, { timestamp: created - 301 })
      })
    ],
    [
      "a malformed header",
      (fixture: { body: string; signature: string }) => ({
        body: fixture.body,
        signature: "t=1,v1=not-a-signature"
      })
    ]
  ])("rejects %s with a content-free error", (_label, mutate) => {
    const fixture = signedStripeEvent(
      checkoutSessionCompleted({ id: "evt_reject", created, ...reference, plan: "weekly_eur" })
    );
    const { body, signature } = mutate(fixture);

    let thrown: unknown;
    try {
      constructStripeEvent(body, signature, stripe);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(InvalidWebhookSignatureError);
    const serialized = JSON.stringify(thrown, Object.getOwnPropertyNames(thrown));
    expect(serialized).not.toContain(signature);
    expect(serialized).not.toContain(TEST_STRIPE_WEBHOOK_SECRET);
    for (const value of Object.values(SENSITIVE_STRIPE_FIXTURE_VALUES)) {
      expect(serialized).not.toContain(value);
    }
    expect(thrown).not.toHaveProperty("payload");
    expect(thrown).not.toHaveProperty("header");
  });

  it("refuses to verify when the endpoint secret is not configured", () => {
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
    const { body, signature } = signedStripeEvent(
      checkoutSessionCompleted({ id: "evt_secret", created, ...reference, plan: "weekly_eur" })
    );

    expect(() => constructStripeEvent(body, signature, stripe)).toThrow(
      "STRIPE_WEBHOOK_SECRET is required"
    );
  });
});
