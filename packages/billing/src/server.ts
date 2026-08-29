import type Stripe from "stripe";
import { z } from "zod";

import {
  billingPlanKeySchema,
  getStripePriceId,
  type BillingPlanKey,
  type StripePriceIds
} from "./plans";
import { getStripe } from "./stripe-client";

export type StripeSubscription = Stripe.Subscription;

const checkoutInputSchema = z.object({
  ownerId: z.string().min(1),
  stripeCustomerId: z.string().min(1).optional(),
  plan: billingPlanKeySchema,
  successUrl: z.url(),
  cancelUrl: z.url()
});

export interface CreateCheckoutSessionInput extends z.input<typeof checkoutInputSchema> {
  priceIds?: StripePriceIds;
}

const TRANSITIONAL_SUBSCRIPTION_METADATA = {
  ownerId: "nunc_user_id",
  plan: "nunc_plan"
} as const;

type ManagedCheckoutSessionCreateParams = Stripe.Checkout.SessionCreateParams & {
  managed_payments: { enabled: true };
};

export async function createCheckoutSession(
  input: CreateCheckoutSessionInput,
  stripe: Stripe = getStripe()
): Promise<Stripe.Checkout.Session> {
  const parsed = checkoutInputSchema.parse(input);
  const priceId = getStripePriceId(parsed.plan, input.priceIds);
  // Checkout collects its own payment contact details. Do not transfer the
  // Uredan session email, which may be Google-authenticated, for prefill.
  const customer =
    parsed.stripeCustomerId !== undefined ? { customer: parsed.stripeCustomerId } : {};
  const params: ManagedCheckoutSessionCreateParams = {
    ...customer,
    mode: "subscription",
    ui_mode: "hosted",
    managed_payments: { enabled: true },
    line_items: [{ price: priceId, quantity: 1 }],
    client_reference_id: parsed.ownerId,
    success_url: parsed.successUrl,
    cancel_url: parsed.cancelUrl,
    submit_type: "subscribe",
    billing_address_collection: "auto",
    tax_id_collection: { enabled: true },
    metadata: {
      uredan_user_id: parsed.ownerId,
      uredan_plan: parsed.plan
    },
    subscription_data: {
      metadata: {
        uredan_user_id: parsed.ownerId,
        uredan_plan: parsed.plan
      }
    }
  };

  return stripe.checkout.sessions.create(params);
}

const portalInputSchema = z.object({
  stripeCustomerId: z.string().min(1),
  returnUrl: z.url()
});

export async function createPortalSession(
  input: z.input<typeof portalInputSchema>,
  stripe: Stripe = getStripe()
): Promise<Stripe.BillingPortal.Session> {
  const parsed = portalInputSchema.parse(input);

  return stripe.billingPortal.sessions.create({
    customer: parsed.stripeCustomerId,
    return_url: parsed.returnUrl
  });
}

export async function cancelSubscriptionAtPeriodEnd(
  stripeSubscriptionId: string,
  stripe: Stripe = getStripe()
): Promise<Stripe.Subscription> {
  const subscriptionId = z.string().min(1).parse(stripeSubscriptionId);
  return stripe.subscriptions.update(subscriptionId, {
    cancel_at_period_end: true
  });
}

export async function cancelSubscriptionImmediately(
  stripeSubscriptionId: string,
  stripe: Stripe = getStripe()
): Promise<Stripe.Subscription> {
  const subscriptionId = z.string().min(1).parse(stripeSubscriptionId);
  return stripe.subscriptions.cancel(subscriptionId);
}

export async function retrieveSubscription(
  stripeSubscriptionId: string,
  stripe: Stripe = getStripe()
): Promise<Stripe.Subscription> {
  const subscriptionId = z.string().min(1).parse(stripeSubscriptionId);
  return stripe.subscriptions.retrieve(subscriptionId);
}

export function subscriptionPlanFromMetadata(
  metadata: Record<string, string> | undefined
): BillingPlanKey | null {
  const result = billingPlanKeySchema.safeParse(
    metadata?.uredan_plan ?? metadata?.[TRANSITIONAL_SUBSCRIPTION_METADATA.plan]
  );
  return result.success ? result.data : null;
}

export async function migrateSubscriptionMetadata(
  input: {
    subscription: Pick<Stripe.Subscription, "id" | "metadata">;
    ownerId: string;
    plan: BillingPlanKey;
  },
  stripe: Stripe = getStripe()
): Promise<boolean> {
  const ownerId = z.string().min(1).parse(input.ownerId);
  const plan = billingPlanKeySchema.parse(input.plan);
  const subscriptionId = z.string().min(1).parse(input.subscription.id);
  const metadata = input.subscription.metadata;
  const needsMigration =
    metadata.uredan_user_id !== ownerId ||
    metadata.uredan_plan !== plan ||
    TRANSITIONAL_SUBSCRIPTION_METADATA.ownerId in metadata ||
    TRANSITIONAL_SUBSCRIPTION_METADATA.plan in metadata;
  if (!needsMigration) return false;

  await stripe.subscriptions.update(subscriptionId, {
    metadata: {
      uredan_user_id: ownerId,
      uredan_plan: plan,
      [TRANSITIONAL_SUBSCRIPTION_METADATA.ownerId]: "",
      [TRANSITIONAL_SUBSCRIPTION_METADATA.plan]: ""
    }
  });
  return true;
}

export { billingPlanKeySchema };
export type { BillingPlanKey };
