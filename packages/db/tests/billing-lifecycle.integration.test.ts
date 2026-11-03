import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createBillingEventRepository,
  createProfileRepository,
  createSubscriptionRepository,
  SubscriptionOwnerUnresolvedError,
  type Subscription,
  type UpsertSubscriptionInput
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "b2000000-0000-4000-8000-000000000001";
const otherOwnerId = "b2000000-0000-4000-8000-000000000002";
const now = new Date("2026-11-03T12:00:00.000Z");

let harness: PostgresTestHarness;

function later(seconds: number): Date {
  return new Date(now.getTime() + seconds * 1000);
}

function active(occurredAt: Date): UpsertSubscriptionInput {
  return {
    stripeCustomerId: "cus_db",
    stripeSubscriptionId: "sub_db",
    plan: "weekly_eur",
    providerStatus: "active",
    currentPeriodEnd: later(7 * 24 * 3600),
    cancelAtPeriodEnd: false,
    pastDueSince: null,
    occurredAt
  };
}

function locator(occurredAt: Date, owner: string | null = ownerId) {
  return {
    ownerId: owner,
    stripeCustomerId: "cus_db",
    stripeSubscriptionId: "sub_db",
    occurredAt
  };
}

describePostgres("billing persistence lifecycle", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensureWithTrial({ userId, now });
    }
  });

  afterAll(async () => {
    if (harness) {
      try {
        await harness.reset();
      } finally {
        await harness.close();
      }
    }
  });

  describe("webhook event ledger", () => {
    it("claims an event once and rejects duplicates while pending or processed", async () => {
      const events = createBillingEventRepository(harness.database);
      const claim = {
        eventId: "evt_ledger",
        eventType: "invoice.payment_succeeded",
        occurredAt: now
      };

      expect(await events.claim(claim)).toBe(true);
      expect(await events.claim(claim)).toBe(false);
      await events.markProcessed("evt_ledger", later(1));
      expect(await events.claim(claim)).toBe(false);

      const [row] = await harness.queryRows<{ state: string; processed_at: Date | null }>(
        "select state, processed_at from billing_events where event_id = $1",
        ["evt_ledger"]
      );
      expect(row).toMatchObject({ state: "processed", processed_at: later(1) });
    });

    it("lets a failed event be claimed again by the provider retry and then completes it", async () => {
      const events = createBillingEventRepository(harness.database);
      const claim = { eventId: "evt_retry", eventType: "invoice.payment_failed", occurredAt: now };

      expect(await events.claim(claim)).toBe(true);
      await events.markFailed("evt_retry", new Error("x".repeat(5_000)), later(1));
      const [failed] = await harness.queryRows<{ state: string; last_error: string }>(
        "select state, last_error from billing_events where event_id = $1",
        ["evt_retry"]
      );
      expect(failed?.state).toBe("failed");
      expect(failed?.last_error).toHaveLength(1_000);

      const concurrentRetries = await Promise.all([events.claim(claim), events.claim(claim)]);
      expect(concurrentRetries.filter(Boolean)).toHaveLength(1);
      await events.markProcessed("evt_retry", later(2));

      const [processed] = await harness.queryRows<{ state: string; last_error: string | null }>(
        "select state, last_error from billing_events where event_id = $1",
        ["evt_retry"]
      );
      expect(processed).toEqual({ state: "processed", last_error: null });
    });

    it("records a non-Error failure without its value", async () => {
      const events = createBillingEventRepository(harness.database);
      await events.claim({ eventId: "evt_unknown", eventType: "x", occurredAt: now });
      await events.markFailed("evt_unknown", { raw: "whsec_should_not_persist" });

      const [row] = await harness.queryRows<{ last_error: string }>(
        "select last_error from billing_events where event_id = $1",
        ["evt_unknown"]
      );
      expect(row?.last_error).toBe("Unknown error");
    });
  });

  describe("provider event application", () => {
    it("creates the owner record from a provider owner reference", async () => {
      const subscriptions = createSubscriptionRepository(harness.database);
      const outcome = await subscriptions.applyProviderEvent(locator(now), () => active(now));

      expect(outcome).toMatchObject({
        status: "applied",
        ownerId,
        subscription: { providerStatus: "active", updatedAt: now }
      });
    });

    it("resolves the owner by subscription, then customer, and fails without one", async () => {
      const subscriptions = createSubscriptionRepository(harness.database);
      await subscriptions.applyProviderEvent(locator(now), () => active(now));

      const bySubscription = await subscriptions.applyProviderEvent(
        {
          ownerId: null,
          stripeCustomerId: null,
          stripeSubscriptionId: "sub_db",
          occurredAt: later(1)
        },
        (existing) => ({ ...active(later(1)), providerStatus: existing ? "past_due" : "none" })
      );
      expect(bySubscription).toMatchObject({ status: "applied", ownerId });

      const byCustomer = await subscriptions.applyProviderEvent(
        {
          ownerId: null,
          stripeCustomerId: "cus_db",
          stripeSubscriptionId: "sub_other",
          occurredAt: later(2)
        },
        () => ({ ...active(later(2)), providerStatus: "unpaid" })
      );
      expect(byCustomer).toMatchObject({ status: "applied", ownerId });

      await expect(
        subscriptions.applyProviderEvent(
          {
            ownerId: null,
            stripeCustomerId: "cus_unknown",
            stripeSubscriptionId: "sub_unknown",
            occurredAt: later(3)
          },
          () => active(later(3))
        )
      ).rejects.toBeInstanceOf(SubscriptionOwnerUnresolvedError);
      expect(await subscriptions.getForOwner(otherOwnerId)).toBeNull();
    });

    it("never applies an event older than the stored record, even before projecting it", async () => {
      const subscriptions = createSubscriptionRepository(harness.database);
      await subscriptions.applyProviderEvent(locator(later(60)), () => ({
        ...active(later(60)),
        providerStatus: "canceled"
      }));
      let projected = false;

      const outcome = await subscriptions.applyProviderEvent(locator(later(30)), () => {
        projected = true;
        return active(later(30));
      });

      expect(projected).toBe(false);
      expect(outcome).toMatchObject({
        status: "unchanged",
        subscription: { providerStatus: "canceled", updatedAt: later(60) }
      });
    });

    it("leaves the record unchanged when the projection declines the event", async () => {
      const subscriptions = createSubscriptionRepository(harness.database);
      await subscriptions.applyProviderEvent(locator(now), () => active(now));

      const outcome = await subscriptions.applyProviderEvent(locator(later(1)), () => null);

      expect(outcome).toMatchObject({
        status: "unchanged",
        subscription: { providerStatus: "active", updatedAt: now }
      });
    });

    it("rolls back when the projection throws", async () => {
      const subscriptions = createSubscriptionRepository(harness.database);
      await subscriptions.applyProviderEvent(locator(now), () => active(now));

      await expect(
        subscriptions.applyProviderEvent(locator(later(1)), () => {
          throw new Error("projection failed");
        })
      ).rejects.toThrow("projection failed");
      expect(await subscriptions.getForOwner(ownerId)).toMatchObject({
        providerStatus: "active",
        updatedAt: now
      });
    });

    it("serializes concurrent deliveries so each projection reads the latest record", async () => {
      const subscriptions = createSubscriptionRepository(harness.database);

      for (let round = 0; round < 10; round += 1) {
        await harness.queryRows("delete from subscriptions where owner_id = $1", [ownerId]);
        const occurredAt = later(round);
        // Checkout keeps whatever state it finds; the subscription event
        // activates. Without a lock, a checkout that read no record could
        // overwrite the activation with `none`.
        const keepState = (existing: Subscription | null): UpsertSubscriptionInput => ({
          ...active(occurredAt),
          providerStatus: existing?.providerStatus ?? "none"
        });

        await Promise.all([
          subscriptions.applyProviderEvent(locator(occurredAt), keepState),
          subscriptions.applyProviderEvent(locator(occurredAt), () => active(occurredAt)),
          subscriptions.applyProviderEvent(locator(occurredAt), keepState)
        ]);

        expect((await subscriptions.getForOwner(ownerId))?.providerStatus).toBe("active");
      }
    });

    it("keeps owners isolated", async () => {
      const subscriptions = createSubscriptionRepository(harness.database);
      await subscriptions.applyProviderEvent(locator(now), () => active(now));
      await subscriptions.applyProviderEvent(
        {
          ownerId: otherOwnerId,
          stripeCustomerId: "cus_other",
          stripeSubscriptionId: "sub_other",
          occurredAt: now
        },
        () => ({
          ...active(now),
          stripeCustomerId: "cus_other",
          stripeSubscriptionId: "sub_other",
          providerStatus: "canceled"
        })
      );

      expect(await subscriptions.getForOwner(ownerId)).toMatchObject({ providerStatus: "active" });
      expect(await subscriptions.getForOwner(otherOwnerId)).toMatchObject({
        providerStatus: "canceled"
      });
    });
  });
});
