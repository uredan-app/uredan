import Stripe from "stripe";

import {
  billingPlanKeySchema,
  readStripePriceIds,
  resolvePlanFromPriceId,
  type BillingPlanKey,
  type StripePriceIds
} from "./plans";
import { getStripe } from "./stripe-client";

export type NormalizedBillingEventKind =
  | "checkout_completed"
  | "subscription_updated"
  | "subscription_deleted"
  | "payment_succeeded"
  | "payment_failed"
  | "ignored";

export interface NormalizedBillingEvent {
  eventId: string;
  eventType: string;
  kind: NormalizedBillingEventKind;
  occurredAt: Date;
  ownerId: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  plan: BillingPlanKey | null;
  providerStatus: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean | null;
  pastDueSince: Date | null;
}

type StripeObject = {
  id?: string;
  customer?: string | { id?: string } | null;
  subscription?: string | { id?: string } | null;
  client_reference_id?: string | null;
  status?: string | null;
  cancel_at_period_end?: boolean;
  current_period_end?: number;
  metadata?: Record<string, string>;
  items?: {
    data?: Array<{
      current_period_end?: number;
      price?: { id?: string };
    }>;
  };
  lines?: {
    data?: Array<{
      period?: { end?: number };
      price?: { id?: string };
    }>;
  };
  parent?: {
    subscription_details?: {
      subscription?: string | { id?: string } | null;
      metadata?: Record<string, string>;
    };
  };
};

function idOf(value: StripeObject["customer"]): string | null {
  if (typeof value === "string") {
    return value;
  }

  return value?.id ?? null;
}

function dateFromUnix(value: number | null | undefined): Date | null {
  return typeof value === "number" ? new Date(value * 1000) : null;
}

function planFromMetadata(metadata: Record<string, string> | undefined) {
  const result = billingPlanKeySchema.safeParse(metadata?.uredan_plan ?? metadata?.nunc_plan);
  return result.success ? result.data : null;
}

function firstPriceId(object: StripeObject): string | null {
  return object.items?.data?.[0]?.price?.id ?? object.lines?.data?.[0]?.price?.id ?? null;
}

function periodEnd(object: StripeObject): Date | null {
  return dateFromUnix(
    object.current_period_end ??
      object.items?.data?.[0]?.current_period_end ??
      object.lines?.data?.[0]?.period?.end
  );
}

/**
 * A rejected Stripe signature. Unlike the provider error it replaces, it
 * carries neither the raw body nor the signature header, so nothing that
 * reports it can leak either.
 */
export class InvalidWebhookSignatureError extends Error {
  constructor() {
    super("The Stripe webhook signature is not valid.");
    this.name = "InvalidWebhookSignatureError";
  }
}

export function constructStripeEvent(
  rawBody: string | Buffer,
  signature: string,
  stripe: Stripe = getStripe()
): Stripe.Event {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    throw new Error("STRIPE_WEBHOOK_SECRET is required for webhook handling.");
  }

  try {
    return stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (error) {
    if (error instanceof Stripe.errors.StripeSignatureVerificationError) {
      throw new InvalidWebhookSignatureError();
    }
    throw error;
  }
}

export function normalizeStripeEvent(
  event: Stripe.Event,
  priceIds: StripePriceIds = readStripePriceIds()
): NormalizedBillingEvent {
  const object = event.data.object as unknown as StripeObject;
  const parentMetadata = object.parent?.subscription_details?.metadata;
  const ownerId =
    object.metadata?.uredan_user_id ??
    parentMetadata?.uredan_user_id ??
    object.metadata?.nunc_user_id ??
    parentMetadata?.nunc_user_id ??
    object.client_reference_id ??
    null;
  const plan =
    planFromMetadata(object.metadata) ??
    planFromMetadata(parentMetadata) ??
    resolvePlanFromPriceId(firstPriceId(object), priceIds);
  const subscriptionId =
    idOf(object.subscription) ??
    idOf(object.parent?.subscription_details?.subscription) ??
    (event.type.startsWith("customer.subscription.") ? (object.id ?? null) : null);

  let kind: NormalizedBillingEventKind = "ignored";
  let providerStatus: string | null = object.status ?? null;
  let pastDueSince: Date | null = null;

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      kind = "checkout_completed";
      break;
    case "customer.subscription.created":
    case "customer.subscription.updated":
      kind = "subscription_updated";
      break;
    case "customer.subscription.deleted":
      kind = "subscription_deleted";
      providerStatus = "canceled";
      break;
    case "invoice.payment_succeeded":
      kind = "payment_succeeded";
      providerStatus = "active";
      break;
    case "invoice.payment_failed":
      kind = "payment_failed";
      providerStatus = "past_due";
      pastDueSince = new Date(event.created * 1000);
      break;
  }

  return {
    eventId: event.id,
    eventType: event.type,
    kind,
    occurredAt: new Date(event.created * 1000),
    ownerId,
    stripeCustomerId: idOf(object.customer),
    stripeSubscriptionId: subscriptionId,
    plan,
    providerStatus,
    currentPeriodEnd: periodEnd(object),
    cancelAtPeriodEnd:
      typeof object.cancel_at_period_end === "boolean" ? object.cancel_at_period_end : null,
    pastDueSince
  };
}

export interface WebhookEventStore {
  claim(event: { eventId: string; eventType: string; occurredAt: Date }): Promise<boolean>;
  markProcessed(eventId: string, now?: Date): Promise<void>;
  markFailed(eventId: string, error: unknown, now?: Date): Promise<void>;
}

export async function processWebhookEventOnce(
  event: NormalizedBillingEvent,
  store: WebhookEventStore,
  handler: (event: NormalizedBillingEvent) => Promise<void>
): Promise<"processed" | "duplicate"> {
  const claimed = await store.claim(event);
  if (!claimed) {
    return "duplicate";
  }

  try {
    await handler(event);
    await store.markProcessed(event.eventId);
    return "processed";
  } catch (error) {
    await store.markFailed(event.eventId, error);
    throw error;
  }
}
