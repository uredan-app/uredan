import type { BillingPlanKey } from "./plans";

export const PAST_DUE_GRACE_MS = 72 * 60 * 60 * 1000;

export type EntitlementState = "trialing" | "active" | "canceling" | "past_due_grace" | "read_only";

export interface SubscriptionSnapshot {
  plan: BillingPlanKey | null;
  providerStatus: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  pastDueSince: Date | null;
}

export interface EntitlementInput {
  trialEndsAt: Date | null;
  subscription: SubscriptionSnapshot | null;
  unlimitedAlphaAccess?: boolean;
  now?: Date;
}

export interface Entitlement {
  state: EntitlementState;
  canRead: true;
  canWrite: boolean;
  plan: BillingPlanKey | null;
  reason:
    "trial" | "paid" | "canceling" | "payment_grace" | "trial_expired" | "subscription_inactive";
  expiresAt: Date | null;
  millisecondsRemaining: number | null;
}

function remaining(until: Date | null, now: Date): number | null {
  return until ? Math.max(0, until.getTime() - now.getTime()) : null;
}

export function evaluateEntitlement(input: EntitlementInput): Entitlement {
  const now = input.now ?? new Date();
  const subscription = input.subscription;

  if (input.unlimitedAlphaAccess) {
    return {
      state: "trialing",
      canRead: true,
      canWrite: true,
      plan: null,
      reason: "trial",
      expiresAt: null,
      millisecondsRemaining: null
    };
  }

  if (subscription && ["active", "trialing"].includes(subscription.providerStatus)) {
    const state = subscription.cancelAtPeriodEnd ? "canceling" : "active";
    return {
      state,
      canRead: true,
      canWrite: true,
      plan: subscription.plan,
      reason: subscription.cancelAtPeriodEnd ? "canceling" : "paid",
      expiresAt: subscription.currentPeriodEnd,
      millisecondsRemaining: remaining(subscription.currentPeriodEnd, now)
    };
  }

  if (subscription?.providerStatus === "past_due") {
    const graceEndsAt = subscription.pastDueSince
      ? new Date(subscription.pastDueSince.getTime() + PAST_DUE_GRACE_MS)
      : null;
    const graceActive = graceEndsAt !== null && graceEndsAt > now;

    if (graceActive) {
      return {
        state: "past_due_grace",
        canRead: true,
        canWrite: true,
        plan: subscription.plan,
        reason: "payment_grace",
        expiresAt: graceEndsAt,
        millisecondsRemaining: remaining(graceEndsAt, now)
      };
    }

    return {
      state: "read_only",
      canRead: true,
      canWrite: false,
      plan: subscription.plan,
      reason: "subscription_inactive",
      expiresAt: graceEndsAt,
      millisecondsRemaining: 0
    };
  }

  const hasInactiveSubscription = subscription !== null && subscription.providerStatus !== "none";
  if (!hasInactiveSubscription && input.trialEndsAt && input.trialEndsAt > now) {
    return {
      state: "trialing",
      canRead: true,
      canWrite: true,
      plan: null,
      reason: "trial",
      expiresAt: input.trialEndsAt,
      millisecondsRemaining: remaining(input.trialEndsAt, now)
    };
  }

  return {
    state: "read_only",
    canRead: true,
    canWrite: false,
    plan: subscription?.plan ?? null,
    reason: hasInactiveSubscription ? "subscription_inactive" : "trial_expired",
    expiresAt: input.trialEndsAt,
    millisecondsRemaining: 0
  };
}
