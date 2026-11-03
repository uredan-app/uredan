import Stripe from "stripe";

import type { BillingPlanKey, StripePriceIds } from "./plans";

/**
 * Signed Stripe webhook fixtures for tests. Nothing here talks to Stripe: the
 * secret below exists only in test processes, and fixtures are signed locally
 * with Stripe's own test-header helper so they exercise real verification.
 */

export const TEST_STRIPE_WEBHOOK_SECRET = "whsec_uredan_test_only_fixture_secret";

/** Not a Stripe key; constructing a client never contacts Stripe. */
export const TEST_STRIPE_SECRET_KEY = "sk_test_uredan_fixture_not_a_provider_key";

export const TEST_STRIPE_PRICE_IDS: StripePriceIds = {
  weekly_eur: "price_test_uredan_weekly",
  annual_eur: "price_test_uredan_annual"
};

/**
 * Customer and payment details Stripe includes in real payloads. Tests assert
 * that none of these values reaches a log line, telemetry, or a stored row.
 */
export const SENSITIVE_STRIPE_FIXTURE_VALUES = {
  email: "payer-fixture@example.test",
  name: "Fixture Payer",
  addressLine: "17 Fixture Payment Street",
  postalCode: "10999",
  cardLast4: "4242",
  cardFingerprint: "fpr_fixture_card_fingerprint",
  paymentMethodId: "pm_fixture_payment_method",
  taxId: "DE999999999"
} as const;

const sensitive = SENSITIVE_STRIPE_FIXTURE_VALUES;

const customerDetails = {
  email: sensitive.email,
  name: sensitive.name,
  phone: null,
  address: {
    line1: sensitive.addressLine,
    line2: null,
    city: "Berlin",
    postal_code: sensitive.postalCode,
    state: null,
    country: "DE"
  },
  tax_ids: [{ type: "eu_vat", value: sensitive.taxId }]
};

const paymentDetails = {
  id: sensitive.paymentMethodId,
  type: "card",
  card: {
    brand: "visa",
    last4: sensitive.cardLast4,
    fingerprint: sensitive.cardFingerprint,
    exp_month: 12,
    exp_year: 2030
  }
};

function assertTestProcess(): void {
  if (process.env.NODE_ENV !== "test" || process.env.VERCEL_ENV) {
    throw new Error("Signed Stripe fixtures can only be created in a local test process.");
  }
}

export interface StripeFixtureEvent {
  id: string;
  type: string;
  /** Unix seconds, as Stripe sends it. */
  created: number;
  object: Record<string, unknown>;
}

export interface SignedStripeFixture {
  body: string;
  signature: string;
  event: Stripe.Event;
}

export function unixSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

export function signStripePayload(
  body: string,
  options: { secret?: string; timestamp?: number } = {}
): string {
  assertTestProcess();
  const stripe = new Stripe(TEST_STRIPE_SECRET_KEY);
  return stripe.webhooks.generateTestHeaderString({
    payload: body,
    secret: options.secret ?? TEST_STRIPE_WEBHOOK_SECRET,
    timestamp: options.timestamp
  });
}

export function signedStripeEvent(
  fixture: StripeFixtureEvent,
  options: { secret?: string; timestamp?: number } = {}
): SignedStripeFixture {
  const event = {
    id: fixture.id,
    object: "event",
    api_version: "2026-08-27.basil",
    created: fixture.created,
    livemode: false,
    pending_webhooks: 1,
    request: { id: null, idempotency_key: null },
    type: fixture.type,
    data: { object: fixture.object }
  };
  const body = JSON.stringify(event);
  return {
    body,
    signature: signStripePayload(body, options),
    event: event as unknown as Stripe.Event
  };
}

interface SubscriptionReference {
  id: string;
  /** Unix seconds. */
  created: number;
  customerId: string;
  subscriptionId: string;
  ownerId?: string;
  plan?: BillingPlanKey;
}

function ownerMetadata(input: SubscriptionReference): Record<string, string> {
  return {
    ...(input.ownerId ? { uredan_user_id: input.ownerId } : {}),
    ...(input.plan ? { uredan_plan: input.plan } : {})
  };
}

export function checkoutSessionCompleted(
  input: SubscriptionReference & { ownerId: string; plan: BillingPlanKey }
): StripeFixtureEvent {
  return {
    id: input.id,
    type: "checkout.session.completed",
    created: input.created,
    object: {
      id: `cs_test_${input.id}`,
      object: "checkout.session",
      mode: "subscription",
      status: "complete",
      payment_status: "paid",
      client_reference_id: input.ownerId,
      customer: input.customerId,
      subscription: input.subscriptionId,
      customer_details: customerDetails,
      metadata: ownerMetadata(input),
      success_url: "https://app.uredan.test/planner?checkout=success"
    }
  };
}

export function subscriptionEvent(
  type:
    | "customer.subscription.created"
    | "customer.subscription.updated"
    | "customer.subscription.deleted",
  input: SubscriptionReference & {
    status: string;
    priceId: string;
    currentPeriodEnd: number;
    cancelAtPeriodEnd?: boolean;
  }
): StripeFixtureEvent {
  return {
    id: input.id,
    type,
    created: input.created,
    object: {
      id: input.subscriptionId,
      object: "subscription",
      customer: input.customerId,
      status: input.status,
      cancel_at_period_end: input.cancelAtPeriodEnd ?? false,
      default_payment_method: paymentDetails,
      metadata: ownerMetadata(input),
      items: {
        object: "list",
        data: [
          {
            id: `si_${input.subscriptionId}`,
            current_period_end: input.currentPeriodEnd,
            price: { id: input.priceId, currency: "eur" }
          }
        ]
      }
    }
  };
}

export function invoiceEvent(
  type: "invoice.payment_succeeded" | "invoice.payment_failed",
  input: SubscriptionReference & { priceId: string; periodEnd: number }
): StripeFixtureEvent {
  return {
    id: input.id,
    type,
    created: input.created,
    object: {
      id: `in_${input.id}`,
      object: "invoice",
      customer: input.customerId,
      customer_email: customerDetails.email,
      customer_name: customerDetails.name,
      customer_address: customerDetails.address,
      customer_tax_ids: customerDetails.tax_ids,
      status: type === "invoice.payment_succeeded" ? "paid" : "open",
      payment_settings: { default_mandate: null },
      last_finalization_error: null,
      charge: { payment_method_details: paymentDetails },
      parent: {
        type: "subscription_details",
        subscription_details: {
          subscription: input.subscriptionId,
          metadata: ownerMetadata(input)
        }
      },
      lines: {
        object: "list",
        data: [
          {
            id: `il_${input.id}`,
            period: { start: input.created, end: input.periodEnd },
            price: { id: input.priceId, currency: "eur" }
          }
        ]
      }
    }
  };
}
