# Alpha access UX impact

Reviewed: 2026-07-31

## User outcome and frequency

Website visitors and authenticated alpha testers understand that Uredan is an
unfinished alpha and that access stays free without a day limit until
subscriptions launch. The notice is seen on normal visits, while the
entitlement rule is evaluated on every authenticated access check. Success
means no tester becomes read-only merely because a stored 72-hour trial ended
while payment is unavailable.

## Existing journey and regression surface

The website currently routes visitors from the homepage and comparison pages
to Google sign-in using copy that promises a three-day trial. After sign-in,
the planner shows a trial countdown and task mutations become read-only exactly
at the persisted trial end. Browser routes and MCP tools obtain that decision
from the shared application access port, while reminder reconciliation uses the
same billing entitlement evaluator.

The standard planning journey is sign in, land in Planner, create or change a
task, and continue planning. The change must preserve those steps, the sticky
website and app headers, planner context, Tasks and Settings navigation,
offline recovery, paid-state authority, live-mode trial expiry, and the
read-only safety of stored tasks. No new focus transition or recovery action is
introduced.

## Current pattern evidence

- [ADR 0004](../adr/0004-stripe-managed-payments-and-entitlements.md) records
  the current 72-hour boundary, disabled-billing behavior, and server-authority
  rules.
- `packages/ui/src/components/trial-banner.tsx` establishes Uredan's quiet,
  inline entitlement-message pattern.
- The website and authenticated headers already use neutral Stone surfaces,
  safe-area gutters, and non-modal hierarchy from
  [the product UI guidelines](../design/product-ui-guidelines.md).

External product research is not needed because this change adds no new
workflow or control. It is a narrow status disclosure and temporary
entitlement-policy correction, and the exact Uredan disclosure and access
patterns are already implemented and accepted. The brand guide, logo assets,
token family, typeface, icons, and radius policy remain applicable without
change.

## Options and rejected alternatives

1. Show a modal at sign-in or first planner load. Rejected because it adds an
   interruption, dismissal, and focus-return path to the primary journey.
2. Use a dismissible toast. Rejected because the durable product and access
   state could disappear before the user understands it.
3. Use a quiet inline notice and a server-side disabled-mode override. Chosen
   because it is always available in context, introduces no action, and keeps
   browser and MCP authorization consistent.

## Recommended integration and before/after steps

Add a shared `AlphaBanner` primitive to the website and authenticated Planner,
Tasks, and Settings surfaces. It carries the same sentence everywhere and
sits in normal layout flow. Replace public and sign-in trial-duration copy with
alpha-access wording. Hide the planner trial countdown while billing is not
live.

Before: sign in -> open Planner -> plan, until the 72-hour boundary blocks
writes. After: sign in -> open Planner -> plan, with a passive alpha notice and
no time boundary while billing is disabled. Standard-flow step delta: zero.

## State, responsive, accessibility, and data contract

- Desktop and mobile: the one-line notice may wrap and stays within the same
  safe-area gutters as its host surface; it never causes page overflow.
- Keyboard, touch, and focus: the notice has no controls and adds no focus
  stop. Existing skip links, headers, and task controls keep their order.
- Screen readers: an `aside` with an `Alpha notice` accessible name exposes
  the disclosure without alert or live-region interruption.
- Reduced motion: no motion is introduced.
- Loading, empty, error, disabled, rollback, destructive, and read-only: the
  notice has no dependent state. `disabled` billing grants authenticated alpha
  task writes even after the stored trial end. `live` billing retains ADR
  0004's trial, subscription, grace, and read-only rules. Reverting the change
  restores the previous server behavior and copy; no data rollback is needed.
- Data and authority: trial timestamps and subscriptions remain unchanged.
  Authenticated owner identity, MCP scopes, mutation validation, and server
  responses remain authoritative.

## Verification plan

- Add Storybook coverage for default and 375 px `AlphaBanner` layouts and run
  accessibility checks.
- Assert the notice on website, Planner, Tasks, and Settings journeys and keep
  page-level overflow and axe coverage green.
- Unit-test the billing evaluator and planner/application access paths so an
  expired stored trial stays writable only when billing is disabled.
- Verify live-mode trial expiry, inactive-subscription behavior, read access,
  and stale-subscription isolation remain unchanged.
- Run `pnpm mcp:check` to confirm browser and MCP capability parity, plus the
  relevant formatting, lint, type, unit, Storybook, build, and end-to-end gates.
