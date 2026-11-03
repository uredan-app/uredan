import type { BillingPlanKey } from "./plans";
import type { NormalizedBillingEvent } from "./webhook";

/** The persisted entitlement record a verified provider event is projected onto. */
export interface PersistedSubscriptionState {
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  plan: BillingPlanKey | null;
  providerStatus: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  pastDueSince: Date | null;
}

export interface SubscriptionProjection {
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  plan: BillingPlanKey | null;
  providerStatus: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  pastDueSince: Date | null;
  occurredAt: Date;
}

/** Provider states that can keep write access under ADR 0004. */
const LIVE_STATUSES = new Set(["active", "trialing", "past_due"]);
/** Stripe never moves a subscription out of these states. */
const TERMINAL_STATUSES = new Set(["canceled", "incomplete_expired"]);

export class UnrecognizedSubscriptionPlanError extends Error {
  constructor(eventId: string) {
    super(`Stripe event ${eventId} does not resolve to a Uredan plan.`);
    this.name = "UnrecognizedSubscriptionPlanError";
  }
}

function earliest(left: Date, right: Date): Date {
  return left.getTime() <= right.getTime() ? left : right;
}

/**
 * Projects one verified, normalized Stripe event onto the owner's persisted
 * subscription. Returns `null` when the event must not change the record.
 *
 * - Checkout completion records identifiers only; it never grants access.
 * - An event about a different subscription replaces a live record only when
 *   it reports a paid state, so a late event for an abandoned subscription
 *   cannot revoke a newer one.
 * - A terminal subscription is never revived by a later invoice.
 * - The past-due grace starts at the first failure and is never extended by
 *   repeated failures.
 * - A paid state that resolves to no known plan fails closed.
 */
export function projectSubscriptionEvent(
  event: NormalizedBillingEvent,
  existing: PersistedSubscriptionState | null
): SubscriptionProjection | null {
  if (event.kind === "ignored") return null;

  const existingStatus = existing?.providerStatus ?? "none";
  const existingLive = LIVE_STATUSES.has(existingStatus);
  const replacesSubscription =
    existing?.stripeSubscriptionId != null &&
    event.stripeSubscriptionId !== null &&
    existing.stripeSubscriptionId !== event.stripeSubscriptionId;
  const current = replacesSubscription ? null : existing;

  let providerStatus: string;
  switch (event.kind) {
    case "checkout_completed":
      // A new subscription's state is unknown until its own event arrives.
      providerStatus = replacesSubscription ? "none" : existingStatus;
      break;
    case "payment_failed":
      providerStatus = LIVE_STATUSES.has(current?.providerStatus ?? "none")
        ? "past_due"
        : (current?.providerStatus ?? "none");
      break;
    default:
      providerStatus = event.providerStatus ?? existingStatus;
  }

  if (replacesSubscription && existingLive) {
    if (event.kind === "checkout_completed") return null;
    if (providerStatus !== "active" && providerStatus !== "trialing") return null;
  }
  if (!replacesSubscription && TERMINAL_STATUSES.has(existingStatus)) {
    if (event.kind === "checkout_completed") return null;
    if (providerStatus !== existingStatus) return null;
  }

  const plan = event.plan ?? existing?.plan ?? null;
  if (LIVE_STATUSES.has(providerStatus) && plan === null) {
    throw new UnrecognizedSubscriptionPlanError(event.eventId);
  }

  let pastDueSince: Date | null = null;
  if (providerStatus === "past_due") {
    const startedAt = event.pastDueSince ?? event.occurredAt;
    pastDueSince =
      current?.providerStatus === "past_due" && current.pastDueSince
        ? earliest(current.pastDueSince, startedAt)
        : startedAt;
  }

  return {
    stripeCustomerId: event.stripeCustomerId ?? existing?.stripeCustomerId ?? null,
    stripeSubscriptionId: event.stripeSubscriptionId ?? existing?.stripeSubscriptionId ?? null,
    plan,
    providerStatus,
    currentPeriodEnd: event.currentPeriodEnd ?? current?.currentPeriodEnd ?? null,
    cancelAtPeriodEnd: event.cancelAtPeriodEnd ?? current?.cancelAtPeriodEnd ?? false,
    pastDueSince,
    occurredAt: event.occurredAt
  };
}
