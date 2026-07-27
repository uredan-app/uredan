# ADR 0004: Stripe Managed Payments and entitlements

- Status: Accepted
- Date: 2026-07-27

## Context

Nunc needs merchant-of-record subscriptions, a three-day trial without a card,
and durable access decisions even when browser redirects or webhook delivery
fail.

## Decision

Use Stripe Managed Payments and hosted Checkout. Offer:

- `weekly_eur`: EUR 9.99 charged weekly;
- `annual_eur`: EUR 407.49 charged annually and displayed as EUR 7.99/week.

The server maps these public plan keys to Stripe price IDs. Prices are presented
tax-inclusive where supported, and Checkout always discloses the actual charge
and cadence.

The app creates a full-access 72-hour trial at the first authenticated product
request without Checkout or a payment method. After expiry, data stays readable
but writes are rejected.

Signed, idempotently processed Stripe webhook events are the authority for paid
entitlements. Checkout redirects do not grant access. Past-due subscriptions
have a 72-hour write grace period, and a daily reconciliation job repairs missed
events.

Production can temporarily use `NUNC_BILLING_MODE=disabled` while Managed
Payments is being provisioned. Disabled mode does not initialize Stripe,
visibly disables subscription actions, returns an unavailable response from
public billing endpoints, and grants no paid entitlement. `mock` remains
prohibited in production. Moving from `disabled` to `live` requires the Stripe
keys, price IDs, webhook, and cancellation path to be configured and verified.

## Consequences

- Users experience the product before choosing a plan.
- Billing state is recoverable and testable independently of browser state.
- Production requires Stripe Managed Payments eligibility and live keys.
- A staged production deployment can run without Stripe only in explicit
  `disabled` mode; this is an unavailable state, not a billing simulation.
- Account deletion must cancel renewable billing before identity deletion.
- If Managed Payments cannot be enabled, billing implementation stops for an
  explicit product decision rather than silently changing provider.
