import Stripe from "stripe";

let stripe: Stripe | undefined;

export function getStripe(): Stripe {
  if (stripe) {
    return stripe;
  }

  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    throw new Error("STRIPE_SECRET_KEY is required when Stripe is accessed.");
  }

  stripe = new Stripe(secretKey, {
    appInfo: { name: "uredan" },
    typescript: true
  });

  return stripe;
}

export function resetStripeForTests(): void {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("resetStripeForTests can only be called in a test process.");
  }

  stripe = undefined;
}
