import type Stripe from "stripe";
import { z } from "zod";

import {
  billingPlanKeySchema,
  getStripePriceId,
  type BillingPlanKey,
  type StripePriceIds
} from "./plans";
import { getStripe } from "./stripe-client";

const checkoutInputSchema = z.object({
  ownerId: z.string().min(1),
  email: z.email().optional(),
  stripeCustomerId: z.string().min(1).optional(),
  plan: billingPlanKeySchema,
  successUrl: z.url(),
  cancelUrl: z.url()
});

export interface CreateCheckoutSessionInput extends z.input<typeof checkoutInputSchema> {
  priceIds?: StripePriceIds;
}

type ManagedCheckoutSessionCreateParams = Stripe.Checkout.SessionCreateParams & {
  managed_payments: { enabled: true };
};

export async function createCheckoutSession(
  input: CreateCheckoutSessionInput,
  stripe: Stripe = getStripe()
): Promise<Stripe.Checkout.Session> {
  const parsed = checkoutInputSchema.parse(input);
  const priceId = getStripePriceId(parsed.plan, input.priceIds);
  const customer =
    parsed.stripeCustomerId !== undefined
      ? { customer: parsed.stripeCustomerId }
      : { customer_email: parsed.email };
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

export { billingPlanKeySchema };
export type { BillingPlanKey };
