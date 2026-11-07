# ADR 0004: Stripe Managed Payments and entitlements

- Status: Superseded
- Superseded by: [ADR 0053](./0053-defer-payments-and-remove-billing.md)
- Date: 2026-07-27
- Amended: 2026-08-29, 2026-11-03
- Superseded in part by:
  [ADR 0015](./0015-unlimited-alpha-access.md)

## Context

Uredan needs merchant-of-record subscriptions, a three-day trial without a card,
and durable access decisions even when browser redirects or webhook delivery
fail.

## Decision

Use Stripe Managed Payments and hosted Checkout. Offer:

- `weekly_eur`: EUR 9.99 charged weekly;
- `annual_eur`: EUR 407.49 charged annually and displayed as EUR 7.99/week.

The server maps these public plan keys to Stripe price IDs. Prices are presented
tax-inclusive where supported, and Checkout always discloses the actual charge
and cadence.

Uredan does not send the Google-authenticated session email to Stripe for
Checkout prefill. When no Stripe customer already exists, hosted Checkout
collects purchase contact and payment details directly from the customer. When
one exists, Uredan sends only the persisted Stripe customer identifier. The
internal Uredan owner reference and plan metadata remain necessary for signed
webhook reconciliation and do not contain a Google account identifier.

The app creates a full-access 72-hour trial at the first authenticated product
request without Checkout or a payment method. After expiry, data stays readable
but writes are rejected.

Signed, idempotently processed Stripe webhook events are the authority for paid
entitlements. Checkout redirects do not grant access. Past-due subscriptions
have a 72-hour write grace period, and a daily reconciliation job repairs missed
events.

The following matrix is the executable contract for server tests and product
copy. “Write” covers create, edit, completion, movement, reorder, and deletion.
All rows retain read access.

| Billing mode | Persisted subscription state         | App trial state          | Write access |
| ------------ | ------------------------------------ | ------------------------ | ------------ |
| `live`       | none or `none`                       | before expiry            | yes          |
| `live`       | none or `none`                       | at or after expiry       | no           |
| `live`       | `active` or provider `trialing`      | any                      | yes          |
| `live`       | `active`, cancel at period end       | any                      | yes          |
| `live`       | `past_due`, before grace expiry      | any                      | yes          |
| `live`       | `past_due`, at or after grace expiry | any                      | no           |
| `live`       | `canceled` or `unpaid`               | any                      | no           |
| `disabled`   | any                                  | before app trial expiry  | yes          |
| `disabled`   | any, including stale `active`        | at or after trial expiry | no           |

The trial and past-due grace intervals use an exclusive end instant: access is
available one millisecond before the recorded end, and unavailable exactly at
the end. Checkout success/cancel query parameters, cookies, and client state do
not alter any row in this matrix. Only persisted state produced by a verified
provider event can grant paid access.

Each verified event is projected onto the owner's subscription record under an
owner lock, so concurrent deliveries read the record they replace. The
projection is deliberately conservative:

- Checkout completion records the customer, subscription, and plan but keeps
  the existing provider state, so it can never grant access by itself.
- An event older than the stored record is acknowledged and not applied.
- The past-due grace starts at the first failed payment or past-due update and
  is never extended by Stripe's later payment retries. A failed payment for a
  subscription that was never paid does not open a grace window.
- A `canceled` or `incomplete_expired` subscription is terminal and is not
  revived by a later invoice.
- An event for a different subscription replaces a live record only when it
  reports `active` or `trialing`, so a late event for an abandoned subscription
  cannot revoke a newer paid one.
- A paid state that resolves to no Uredan plan, and an event that resolves to
  no owner, fail and remain retryable rather than granting access.
- An invalid signature is rejected with 400 before the event ledger is touched.

Production can temporarily use `UREDAN_BILLING_MODE=disabled` while Managed
Payments is being provisioned. Disabled mode does not initialize Stripe,
visibly disables subscription actions, returns an unavailable response from
public billing endpoints, and grants no paid entitlement. `mock` remains
prohibited in production. Moving from `disabled` to `live` requires the Stripe
keys, price IDs, webhook, and cancellation path to be configured and verified.

Subscription reconciliation also owns the provider-metadata namespace
migration. After deriving the owner from the owner-scoped subscription record
and resolving the plan through validated canonical metadata, transitional
metadata, or the persisted plan, it writes `uredan_user_id` and `uredan_plan`
to the Stripe subscription and deletes the former mutable metadata keys. The
repository entitlement record is updated from the same retrieved subscription;
metadata cleanup never grants access or changes plan choice. Webhook
normalization retains a narrow transitional reader until reconciliation proves
the provider records canonical, after which that reader is removed in a
follow-up release.

## Consequences

- Users experience the product before choosing a plan.
- Billing state is recoverable and testable independently of browser state.
- Production requires Stripe Managed Payments eligibility and live keys.
- A staged production deployment can run without Stripe only in explicit
  `disabled` mode; this is an unavailable state, not a billing simulation.
- Account deletion must cancel renewable billing before identity deletion.
- If Managed Payments cannot be enabled, billing implementation stops for an
  explicit product decision rather than silently changing provider.
