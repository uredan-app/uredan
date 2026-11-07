# ADR 0053: Defer payments and remove billing

- Status: Accepted
- Date: 2026-11-07
- Supersedes: ADR 0004 and the billing-mode condition in ADR 0015
- Product decision: the owner requested removal of all Stripe, payment, and pricing details from the app and website, with charging to be reconsidered later.

## Decision

Uredan provides free alpha access with no time limit to authenticated owners.
Remove checkout, customer portal, webhooks, subscription reconciliation, payment
configuration, pricing and trial UI, and payment-specific legal pages. Account
deletion has no external payment dependency. Browser and MCP adapters retain the
same authenticated, owner-scoped application access boundary.

Historical migrations and dormant database columns/tables remain intact for
expand-only release compatibility. Existing versioned export fields remain
readable as legacy data; they do not grant or restrict access. The frozen v1
export retains its historical `trialing` / `trial` labels for free alpha, with
no expiry; it does not add new enum values to that contract. New profile
initialization does not start a trial. Offline session expiry, authorization,
scopes, validation, and read-only recovery remain enforced.

Reintroducing charging requires a new accepted product decision and reviewed
implementation; no retained environment variable can activate payments. Old
billing routes and payment-specific website routes return 404 after release.
The former Subscription settings URL redirects to Profile.

## Consequences

Remove billing-only backlog items as not planned. Preserve unrelated account,
privacy, distribution, and release work, updating mixed-scope issues as needed.
Rollback is a compatible application revert with no database reversal. Charging
must not be re-enabled through that rollback.
