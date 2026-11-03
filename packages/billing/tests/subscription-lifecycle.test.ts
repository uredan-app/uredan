import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { evaluateEntitlement, PAST_DUE_GRACE_MS } from "../src/entitlement";
import type { BillingPlanKey } from "../src/plans";
import {
  type PersistedSubscriptionState,
  projectSubscriptionEvent,
  UnrecognizedSubscriptionPlanError
} from "../src/subscription-projection";
import {
  checkoutSessionCompleted,
  invoiceEvent,
  signedStripeEvent,
  type StripeFixtureEvent,
  subscriptionEvent,
  TEST_STRIPE_PRICE_IDS,
  TEST_STRIPE_SECRET_KEY,
  TEST_STRIPE_WEBHOOK_SECRET,
  unixSeconds
} from "../src/testing";
import { constructStripeEvent, normalizeStripeEvent } from "../src/webhook";

const stripe = new Stripe(TEST_STRIPE_SECRET_KEY);
const start = new Date("2026-11-03T12:00:00.000Z");
const ownerId = "a0000000-0000-4000-8000-000000000001";
const customerId = "cus_lifecycle";
const subscriptionId = "sub_lifecycle";
const week = 7 * 24 * 60 * 60;

type StoredSubscription = PersistedSubscriptionState & { updatedAt: Date };

/**
 * Mirrors the repository contract: an event older than the stored record is
 * stale, and otherwise the projection decides the next record.
 */
function deliver(
  record: StoredSubscription | null,
  fixture: StripeFixtureEvent
): StoredSubscription | null {
  const { body, signature } = signedStripeEvent(fixture);
  const event = normalizeStripeEvent(
    constructStripeEvent(body, signature, stripe),
    TEST_STRIPE_PRICE_IDS
  );
  if (record && record.updatedAt > event.occurredAt) return record;
  const projection = projectSubscriptionEvent(event, record);
  if (!projection) return record;
  const { occurredAt, ...state } = projection;
  return { ...state, updatedAt: occurredAt };
}

function replay(fixtures: StripeFixtureEvent[]): StoredSubscription | null {
  return fixtures.reduce<StoredSubscription | null>(deliver, null);
}

function at(offsetSeconds: number): number {
  return unixSeconds(start) + offsetSeconds;
}

function canWrite(record: StoredSubscription | null, now: Date): boolean {
  return evaluateEntitlement({
    // The app trial has already expired in every scenario below.
    trialEndsAt: new Date(start.getTime() - 1),
    subscription: record,
    now
  }).canWrite;
}

const references = (offset: number, id: string, subscription = subscriptionId) => ({
  id,
  created: at(offset),
  customerId,
  subscriptionId: subscription,
  ownerId,
  plan: "weekly_eur" as BillingPlanKey
});

function checkout(offset: number, id = `evt_checkout_${offset}`, subscription = subscriptionId) {
  return checkoutSessionCompleted(references(offset, id, subscription));
}

function subscription(
  type: Parameters<typeof subscriptionEvent>[0],
  offset: number,
  status: string,
  options: { cancelAtPeriodEnd?: boolean; subscription?: string; priceId?: string } = {}
) {
  return subscriptionEvent(type, {
    ...references(offset, `evt_${type}_${status}_${offset}`, options.subscription),
    status,
    cancelAtPeriodEnd: options.cancelAtPeriodEnd,
    priceId: options.priceId ?? TEST_STRIPE_PRICE_IDS.weekly_eur,
    currentPeriodEnd: at(offset + week)
  });
}

function invoice(
  type: Parameters<typeof invoiceEvent>[0],
  offset: number,
  subscription = subscriptionId
) {
  return invoiceEvent(type, {
    ...references(offset, `evt_${type}_${offset}`, subscription),
    priceId: TEST_STRIPE_PRICE_IDS.weekly_eur,
    periodEnd: at(offset + week)
  });
}

const seconds = (value: number) => new Date(start.getTime() + value * 1000);

describe("signed subscription lifecycle", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: start });
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", TEST_STRIPE_WEBHOOK_SECRET);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("never grants access from a completed Checkout alone", () => {
    const record = replay([checkout(0)]);

    expect(record).toMatchObject({
      providerStatus: "none",
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscriptionId,
      plan: "weekly_eur"
    });
    expect(canWrite(record, seconds(1))).toBe(false);
  });

  it("grants access only after the signed subscription becomes active, in either order", () => {
    const checkoutFirst = replay([
      checkout(0),
      subscription("customer.subscription.created", 0, "active")
    ]);
    const subscriptionFirst = replay([
      subscription("customer.subscription.created", 0, "active"),
      checkout(0)
    ]);

    for (const record of [checkoutFirst, subscriptionFirst]) {
      expect(record).toMatchObject({ providerStatus: "active", plan: "weekly_eur" });
      expect(canWrite(record, seconds(1))).toBe(true);
    }
  });

  it("keeps cancel-at-period-end writable, then makes deletion read-only", () => {
    const canceling = replay([
      subscription("customer.subscription.created", 0, "active"),
      subscription("customer.subscription.updated", 60, "active", { cancelAtPeriodEnd: true })
    ]);
    expect(canceling).toMatchObject({ providerStatus: "active", cancelAtPeriodEnd: true });
    expect(
      evaluateEntitlement({ trialEndsAt: null, subscription: canceling, now: seconds(61) })
    ).toMatchObject({ state: "canceling", canWrite: true });

    const canceled = deliver(
      canceling,
      subscription("customer.subscription.deleted", week, "canceled")
    );
    expect(canceled).toMatchObject({ providerStatus: "canceled" });
    expect(canWrite(canceled, seconds(week + 1))).toBe(false);
  });

  it("restores an active renewal when cancellation is withdrawn", () => {
    const record = replay([
      subscription("customer.subscription.created", 0, "active"),
      subscription("customer.subscription.updated", 60, "active", { cancelAtPeriodEnd: true }),
      subscription("customer.subscription.updated", 120, "active", { cancelAtPeriodEnd: false })
    ]);

    expect(record).toMatchObject({ providerStatus: "active", cancelAtPeriodEnd: false });
    expect(
      evaluateEntitlement({ trialEndsAt: null, subscription: record, now: seconds(121) })
    ).toMatchObject({ state: "active", canWrite: true });
  });

  it("enforces the exact 72-hour past-due grace from the first failure", () => {
    const failedAt = 3_600;
    const record = replay([
      subscription("customer.subscription.created", 0, "active"),
      invoice("invoice.payment_failed", failedAt),
      subscription("customer.subscription.updated", failedAt, "past_due")
    ]);
    const graceEnd = seconds(failedAt).getTime() + PAST_DUE_GRACE_MS;

    expect(record).toMatchObject({ providerStatus: "past_due", pastDueSince: seconds(failedAt) });
    expect(canWrite(record, new Date(graceEnd - 1))).toBe(true);
    expect(canWrite(record, new Date(graceEnd))).toBe(false);
    expect(canWrite(record, new Date(graceEnd + 1))).toBe(false);
  });

  it("does not extend the grace when Stripe retries and fails the payment again", () => {
    const record = replay([
      subscription("customer.subscription.created", 0, "active"),
      invoice("invoice.payment_failed", 60),
      invoice("invoice.payment_failed", 60 + 24 * 3_600),
      invoice("invoice.payment_failed", 60 + 60 * 3_600)
    ]);

    expect(record?.pastDueSince).toEqual(seconds(60));
    expect(canWrite(record, new Date(seconds(60).getTime() + PAST_DUE_GRACE_MS))).toBe(false);
  });

  it("starts the grace when the past-due subscription update arrives before the invoice", () => {
    const record = replay([
      subscription("customer.subscription.created", 0, "active"),
      subscription("customer.subscription.updated", 120, "past_due"),
      invoice("invoice.payment_failed", 120)
    ]);

    expect(record).toMatchObject({ providerStatus: "past_due", pastDueSince: seconds(120) });
    expect(canWrite(record, seconds(121))).toBe(true);
  });

  it("does not open a grace window for a subscription that was never paid", () => {
    const record = replay([
      checkout(0),
      subscription("customer.subscription.created", 0, "incomplete"),
      invoice("invoice.payment_failed", 1)
    ]);

    expect(record).toMatchObject({ providerStatus: "incomplete", pastDueSince: null });
    expect(canWrite(record, seconds(2))).toBe(false);
  });

  it("makes unpaid read-only and restores access after a successful payment", () => {
    const unpaid = replay([
      subscription("customer.subscription.created", 0, "active"),
      invoice("invoice.payment_failed", 60),
      subscription("customer.subscription.updated", 4 * 24 * 3_600, "unpaid")
    ]);
    expect(unpaid).toMatchObject({ providerStatus: "unpaid", pastDueSince: null });
    expect(canWrite(unpaid, seconds(4 * 24 * 3_600 + 1))).toBe(false);

    const restored = deliver(unpaid, invoice("invoice.payment_succeeded", 5 * 24 * 3_600));
    expect(restored).toMatchObject({ providerStatus: "active", pastDueSince: null });
    expect(canWrite(restored, seconds(5 * 24 * 3_600 + 1))).toBe(true);
  });

  it("does not revive a canceled subscription from a later paid invoice", () => {
    const record = replay([
      subscription("customer.subscription.created", 0, "active"),
      subscription("customer.subscription.deleted", 60, "canceled"),
      invoice("invoice.payment_succeeded", 120),
      subscription("customer.subscription.updated", 180, "active")
    ]);

    expect(record).toMatchObject({ providerStatus: "canceled" });
    expect(canWrite(record, seconds(181))).toBe(false);
  });

  it("ignores an event older than the stored record", () => {
    const record = replay([
      subscription("customer.subscription.created", 0, "active"),
      subscription("customer.subscription.deleted", 120, "canceled"),
      subscription("customer.subscription.updated", 60, "active")
    ]);

    expect(record).toMatchObject({ providerStatus: "canceled" });
  });

  it("does not let a late event for an abandoned subscription revoke a newer one", () => {
    const record = replay([
      subscription("customer.subscription.created", 0, "active", { subscription: "sub_old" }),
      subscription("customer.subscription.updated", 60, "unpaid", { subscription: "sub_old" }),
      checkout(120, "evt_new_checkout", "sub_new"),
      subscription("customer.subscription.created", 120, "active", { subscription: "sub_new" }),
      subscription("customer.subscription.deleted", 180, "canceled", { subscription: "sub_old" }),
      invoice("invoice.payment_failed", 240, "sub_old")
    ]);

    expect(record).toMatchObject({ stripeSubscriptionId: "sub_new", providerStatus: "active" });
    expect(canWrite(record, seconds(241))).toBe(true);
  });

  it("resubscribes after a canceled subscription without inheriting its terminal state", () => {
    const record = replay([
      subscription("customer.subscription.created", 0, "active", { subscription: "sub_old" }),
      subscription("customer.subscription.deleted", 60, "canceled", { subscription: "sub_old" }),
      checkout(120, "evt_resubscribe", "sub_new"),
      subscription("customer.subscription.created", 120, "active", { subscription: "sub_new" })
    ]);

    expect(record).toMatchObject({ stripeSubscriptionId: "sub_new", providerStatus: "active" });
    expect(canWrite(record, seconds(121))).toBe(true);
  });

  it("fails closed when a paid state resolves to no Uredan plan", () => {
    const { body, signature } = signedStripeEvent(
      subscriptionEvent("customer.subscription.created", {
        id: "evt_unknown_plan",
        created: at(0),
        customerId,
        subscriptionId,
        ownerId,
        status: "active",
        priceId: "price_not_in_catalog",
        currentPeriodEnd: at(week)
      })
    );
    const event = normalizeStripeEvent(
      constructStripeEvent(body, signature, stripe),
      TEST_STRIPE_PRICE_IDS
    );

    expect(() => projectSubscriptionEvent(event, null)).toThrow(UnrecognizedSubscriptionPlanError);
    // A previously verified plan still identifies the subscription after a
    // provider-side price change.
    expect(
      projectSubscriptionEvent(event, {
        stripeCustomerId: customerId,
        stripeSubscriptionId: subscriptionId,
        plan: "annual_eur",
        providerStatus: "none",
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        pastDueSince: null
      })
    ).toMatchObject({ plan: "annual_eur", providerStatus: "active" });
  });

  it("does not project ignored events", () => {
    const { body, signature } = signedStripeEvent({
      id: "evt_ignored",
      type: "customer.updated",
      created: at(0),
      object: { id: customerId }
    });
    const event = normalizeStripeEvent(
      constructStripeEvent(body, signature, stripe),
      TEST_STRIPE_PRICE_IDS
    );

    expect(projectSubscriptionEvent(event, null)).toBeNull();
  });
});
