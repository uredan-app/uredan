# ADR 0015: Unlimited alpha access until subscriptions launch

- Status: Superseded
- Superseded by: [ADR 0053](./0053-defer-payments-and-remove-billing.md)
- Date: 2026-07-31
- Amended: 2026-08-01
- Partially supersedes:
  [ADR 0004](./0004-stripe-managed-payments-and-entitlements.md)

## Context

ADR 0004 created a cardless 72-hour trial and made both live and disabled
billing modes read-only at the stored trial end. Uredan is currently an alpha
product and cannot accept payments or create subscriptions. Expiring write
access before subscription checkout exists would block testers without giving
them a supported way to restore access.

The website and authenticated app also need to identify the product as alpha
and explain the temporary access policy without adding a modal, confirmation,
or task-flow step.

## Decision

While `UREDAN_BILLING_MODE=disabled`, every authenticated account receives
full alpha access with no time limit. The server ignores the persisted trial
end for entitlement decisions in this mode and grants task mutations through
the same application access port used by browser and MCP adapters. Disabled
mode continues to ignore stale subscription rows and cannot initialize Stripe,
create Checkout or portal sessions, process webhooks, or grant a paid
entitlement.

The existing trial timestamps remain stored and unchanged. No migration or
backfill is required. When payment and subscription capability is released and
`UREDAN_BILLING_MODE` changes to `live`, ADR 0004's 72-hour trial and
subscription matrix becomes authoritative again. An alpha account whose stored
trial has ended then becomes read-only until a verified paid entitlement is
present. The launch change must remove the alpha disclaimer and verify this
transition before promotion.

During alpha, the public website and authenticated product initially show a
compact notice: **Uredan is in alpha. Access is free with no time limit until
subscriptions launch.** A labelled Close action dismisses that notice for the
current browser origin and persists the choice in device-local browser storage.
Dismissal changes presentation only and does not change alpha entitlement.

A compact neutral **Alpha** status flag remains adjacent to the primary Uredan
identity in website and authenticated app headers after dismissal. The flag is
separate from the logo component and assets; it is not added to favicons,
installable icons, social artwork, or the time-adaptive mark.

## Consequences

- Alpha testers keep browser and MCP task mutation access while billing is
  unavailable.
- Authentication, owner predicates, application capability scopes, and server
  authority remain unchanged; this is only an entitlement-policy override.
- Paid state and checkout remain unavailable in disabled mode.
- Switching billing live is a release boundary that ends unlimited alpha
  access and requires explicit entitlement-transition and copy verification.
- The stored 72-hour trial model remains available for the paid release without
  a destructive data change.
- The notice adds one temporary keyboard focus stop while visible. Dismissal
  returns focus to the local header identity and the adjacent Alpha flag keeps
  product maturity visible without restoring the full notice.
