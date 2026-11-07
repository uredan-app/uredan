# Alpha access UX impact

Reviewed: 2026-07-31

Amended: 2026-08-05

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

## Narrow follow-up: dismissible notice and persistent Alpha flag

### User outcome and frequency

Website visitors and authenticated users should be able to reclaim the vertical
space occupied by the repeated alpha-access notice after reading it. Product
maturity must remain visible through a compact Alpha flag beside the primary
header identity. The notice is encountered on first use; dismissal is an
occasional one-action preference.

### Existing journey and regression surface

The current notice was revalidated in `AlphaBanner`, its Storybook stories,
the website root layout, Planner, Tasks, Settings, and their accessibility and
layout end-to-end coverage. It is currently passive and repeated on every page
and reload. Header logos do not carry product-maturity text.

Before this follow-up, the standard journey is open a page -> read the notice
-> continue. Afterward it is open a page -> optionally dismiss once -> continue,
while the Alpha flag remains. Users who do not dismiss gain no standard-flow
step. Adjacent regression surfaces are sticky-header height, safe areas,
375 px wrapping, website/app navigation, cross-route persistence, keyboard
focus, local-storage failure, reduced motion, and alpha entitlement copy.

### Current pattern evidence

This is a narrow amendment to the accepted inline notice pattern above. The
existing quiet Stone surface, shared Button focus treatment, device-local
appearance boot pattern, and header identity hierarchy already provide the
required interaction and persistence primitives. The user supplied the product
decision to make this exact notice dismissible and retain a logo-adjacent flag;
additional external product research would not change the integration choice.

### Options and rejected alternatives

1. **Remove the notice and put the full sentence beside the logo.** Rejected
   because it overloads the identity and does not let first-time visitors read
   the access policy in context.
2. **Dismiss only until navigation or refresh.** Rejected because the notice
   would immediately return and the action would not behave like a meaningful
   preference.
3. **Persist dismissal in the account database.** Rejected because the website
   also needs the behavior and product-status presentation does not justify a
   user-data capability or MCP contract.
4. **Persist per browser origin and retain a neutral header flag.** Chosen. It
   avoids a server round trip, works before and after sign-in, and leaves the
   explanatory notice and compact status with distinct jobs.
5. **Modify the logo masters or app icons.** Rejected because alpha is temporary
   product status, not permanent identity geometry.

### Recommended integration and before/after steps

- Before: open any covered page -> read the full notice -> continue.
- After, first visit: open -> read the full notice -> optionally activate
  **Dismiss alpha notice** -> focus returns to the header identity -> continue.
- After dismissal: the pre-hydration boot state suppresses the notice without a
  layout flash; the Alpha flag remains beside the identity.
- Clearing site data restores the notice. Ending alpha removes the notice,
  local key, and flag in the same release-boundary verification.

### State, responsive, accessibility, and data contract

- Desktop, tablet, and mobile retain the existing safe-area-aware wrapping.
  The Close action remains at least 44 px on touch layouts and does not create
  horizontal overflow.
- Keyboard and assistive technology receive a labelled button. Dismissal is
  immediate, announces no live alert, and returns focus to the local header
  identity. Pointer dismissal does not force a visible focus ring.
- Reduced motion: the notice disappears without animation.
- Storage available: dismissal persists for that origin. Storage unavailable:
  the current notice still dismisses for the mounted page, and a later page may
  show it again rather than claiming persistence.
- Loading, empty, error, read-only, rollback, destructive, billing, ownership,
  task data, capability, and MCP states are unchanged. The Alpha flag remains
  visible text in all themes and never changes access.

### Verification plan

- Shared UI: cover notice, flag, dismiss button, storage fallback, focus return,
  default and narrow layouts, and accessibility in unit/Storybook tests.
- End to end: dismiss and reload on website and app origins; verify the notice
  stays absent, the Alpha flag remains, keyboard focus returns correctly, and
  Planner, Tasks, Settings, safe-area, overflow, and axe checks remain green.
- Builds and policy: run formatting, lint, typecheck, shared and app tests,
  Storybook interactions/accessibility, architecture, MCP parity, app/web
  builds, and responsive Chromium/WebKit coverage.

## Narrow follow-up: Alpha flag over the identity

### User outcome and frequency

The logo remains the compact, immediate product identity on every visit while
the temporary Alpha state stays visible without claiming permanent horizontal
space. This is passive header chrome seen on every website, sign-in, Planner,
and Tasks visit; it introduces no user action.

### Existing journey and regression surface

The accepted follow-up above places a shared `AlphaFlag` after each primary
identity with an 8 px flex gap. Current code and layout coverage confirm that
arrangement in the website lockup, sign-in mark, and responsive Planner and
Tasks header identities. The badge is already non-interactive and the full
notice remains available before dismissal.

Before: open a covered page -> see the logo -> see an adjacent Alpha flag ->
continue. After: open a covered page -> see the logo with a compact upper-right
Alpha overlay -> continue. Standard-flow step delta: zero. Adjacent regression
surfaces are logo recognition, header density, narrow-width overflow, sticky
header height, Braindump toggle semantics, link and toggle hit targets, focus
rings, notice-dismissal focus return, and light/dark theme contrast.

This is an exact visual-density amendment to Uredan's accepted identity and
status pattern. The product decision is supplied directly for the established
surfaces, so additional external workflow research would not change the
integration choice.

### Options and decision

1. Keep the separate flex item. Rejected because it continues to reserve
   horizontal header space and visually competes with the identity.
2. Edit the logo SVGs or master lockup. Rejected because Alpha is temporary
   product status, not permanent identity geometry.
3. Put the flag inside each identity link or button. Rejected because it could
   enlarge the hit target or change the accessible name of the existing Home or
   Braindump control.
4. Wrap each identity in one shared positioned presenter and overlay a compact,
   pointer-transparent flag at the upper-right edge. Chosen because it preserves
   intrinsic width, control semantics, focus order, and a single implementation
   across mark and lockup variants.

### State, responsive, accessibility, and rollback

- Desktop and mobile use the same overlay geometry. The flag may extend beyond
  the identity wrapper visually but never contributes to document width or
  creates page overflow.
- Keyboard, touch, and focus behavior are unchanged. The flag has no pointer
  handling or focus stop, remains outside the nested link or button, and the
  existing identity continues to receive notice-dismissal focus.
- Screen readers retain the separate `Alpha version` status text without
  changing the logo, Home link, or Braindump toggle accessible name.
- Loading, empty, error, disabled, read-only, reduced-motion, destructive,
  billing, task-data, ownership, capability, and MCP behavior do not apply or
  remain unchanged because the presenter is static and client-state-free.
- Rollback restores the adjacent flag layout; no persisted data or migration is
  involved.

### Verification plan

- Add shared unit and Storybook coverage for the mark overlay, intrinsic-width
  wrapper, visible text, pointer transparency, and narrow viewport.
- Assert in end-to-end layout coverage that website, sign-in, Planner, and Tasks
  use the shared identity wrapper, that the flag overlaps the identity's
  upper-right edge, and that the wrapper width still matches its interactive
  child.
- Re-run responsive overflow, accessibility, notice-dismissal focus, app/web
  builds, Storybook, architecture, MCP, formatting, lint, and type gates.

## Remove deferred payment surfaces (2026-11-07)

### User outcome and frequency

Visitors and owners can enter the free alpha and plan without encountering
future prices, trials, subscriptions, or unavailable payment actions. This
simplifies every website visit and the occasional account-settings journey.
The explicit product decision is recorded in ADR 0053.

### Existing journey and regression surface

Revalidated the homepage pricing cards and FAQ, header/footer pricing and legal
links, comparison CTAs, sign-in copy, Planner pricing dialog/trial banner,
account menus, Settings Subscription route, deletion copy, and browser/MCP
access and reminder delivery code. The existing alpha research above and
Settings navigation research cover these exact patterns; no new workflow or
external product pattern is introduced. Brand guidance, assets, Stone tokens,
Figtree, Base UI primitives, and radius policy remain applicable.

### Options and rejected alternatives

Hiding cards behind another feature flag would retain payment endpoints,
configuration, and accidental activation paths. Leaving disabled actions would
continue to promise an unavailable capability. Remove those surfaces and their
runtime implementation, using the existing alpha notice and sign-in actions.

### Integration and before/after steps

Before: visit -> review future prices -> sign in -> plan; Settings includes an
unavailable Subscription page and account menus offer billing. After: visit ->
sign in -> plan; account menus and Settings contain supported actions only.
Standard planner flow delta is zero; no modal, destination, focus transition,
or recurring step is added. Removed website and API links return 404; the former Subscription settings URL redirects to Profile. Existing links to
Profile, Account, privacy, support, and sign-out retain their behavior.

### States, responsive, accessibility, and data contract

Desktop and 375 px layouts lose the pricing section/menu items without new
controls. Keyboard order follows remaining links; touch targets, notice-dismiss
focus return, themes, and reduced motion remain unchanged. Removed payment
loading/error/disabled states disappear. Task loading, empty/error recovery,
offline read-only session expiry, optimism and rollback, and destructive
account confirmation remain. Authenticated access no longer depends on stored
trial or paid state. Owner predicates, scopes, validation, session expiry, and
browser/MCP parity remain authoritative. Preserve historical migrations and
versioned export fields for compatibility. No destructive migration or remote
provider mutation is required.

### Whole-journey verification

Check homepage, comparison, support/privacy/terms, sign-in, Planner account menu,
Settings navigation, task capture/editing, and account deletion. Cover desktop
and 375 px, keyboard focus, overflow, missing old routes, browser/MCP free access
past old trial dates, and reminders. Run root policy, formatting, lint, type,
unit/integration tests, relevant builds, and responsive browser checks. Local
mock auth provides synthetic UI coverage; real provider identities are not
needed for this removal.

Verification also corrected existing account-initial and Settings-selector accessible
names on the changed navigation surfaces: initials are decorative and the selector
name includes its visible section. This adds no action or focus stop.
