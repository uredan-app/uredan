import { describe, expect, it } from "vitest";

import { evaluateEntitlement, PAST_DUE_GRACE_MS } from "../src/entitlement";

const now = new Date("2026-07-27T12:00:00.000Z");

describe("entitlement evaluation", () => {
  it("grants and exactly expires the app-managed trial", () => {
    const trialEndsAt = new Date(now.getTime() + 1);
    expect(evaluateEntitlement({ trialEndsAt, subscription: null, now }).canWrite).toBe(true);
    expect(
      evaluateEntitlement({
        trialEndsAt,
        subscription: null,
        now: trialEndsAt
      })
    ).toMatchObject({ state: "read_only", canWrite: false });
  });

  it("keeps alpha access writable without a time limit while billing is unavailable", () => {
    expect(
      evaluateEntitlement({
        trialEndsAt: new Date(now.getTime() - 86_400_000),
        subscription: {
          plan: "weekly_eur",
          providerStatus: "canceled",
          cancelAtPeriodEnd: false,
          currentPeriodEnd: null,
          pastDueSince: null
        },
        unlimitedAlphaAccess: true,
        now
      })
    ).toMatchObject({
      state: "trialing",
      canWrite: true,
      plan: null,
      reason: "trial",
      expiresAt: null,
      millisecondsRemaining: null
    });
  });

  it("keeps cancel-at-period-end subscriptions writable", () => {
    expect(
      evaluateEntitlement({
        trialEndsAt: null,
        now,
        subscription: {
          plan: "annual_eur",
          providerStatus: "active",
          cancelAtPeriodEnd: true,
          currentPeriodEnd: new Date("2027-07-27T12:00:00.000Z"),
          pastDueSince: null
        }
      })
    ).toMatchObject({ state: "canceling", canWrite: true });
  });

  it("allows 72 hours of past-due grace and then becomes read-only", () => {
    const pastDueSince = new Date(now.getTime() - PAST_DUE_GRACE_MS + 1);
    const subscription = {
      plan: "weekly_eur" as const,
      providerStatus: "past_due",
      cancelAtPeriodEnd: false,
      currentPeriodEnd: null,
      pastDueSince
    };
    expect(evaluateEntitlement({ trialEndsAt: null, subscription, now }).canWrite).toBe(true);
    expect(
      evaluateEntitlement({
        trialEndsAt: null,
        subscription,
        now: new Date(pastDueSince.getTime() + PAST_DUE_GRACE_MS)
      }).canWrite
    ).toBe(false);
  });

  it("does not restore consumed trial time after cancellation", () => {
    expect(
      evaluateEntitlement({
        trialEndsAt: new Date(now.getTime() + 86_400_000),
        now,
        subscription: {
          plan: "weekly_eur",
          providerStatus: "canceled",
          cancelAtPeriodEnd: false,
          currentPeriodEnd: null,
          pastDueSince: null
        }
      })
    ).toMatchObject({ state: "read_only", canWrite: false });
  });
});
