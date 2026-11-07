# UIER feedback UX impact

Reviewed: 2026-11-08.

## User outcome and frequency

An app user can occasionally report a problem or suggest an improvement from
the page they are using. Both the app and public website load their own UIER
project's review script after hydration. The app's existing profile dropdown
owns **Give feedback**; ordinary planning gains zero steps.

## Existing journey and regression surface

`AuthenticatedProductShell` shares the account trigger across Planner, Tasks,
and Settings. The current menu is identity, Settings, Sign out.
Baseline Chromium checks at 1280 px and 375 px confirmed Settings receives
keyboard focus, Escape returns focus to the account trigger, and neither menu
overflows. Settings remains the first action. Feedback becomes a second,
optional action, before the separated Sign out action. Existing navigation,
Quick Add, task capture, unsaved task text, and sign-out must retain their
behavior and context.

## Current pattern evidence

- [Linear's mobile documentation](https://linear.app/docs/get-the-app) places
  sending feedback under Settings alongside account preferences.
- [Microsoft To Do's feedback guidance](https://support.microsoft.com/en-us/todo/give-feedback-on-microsoft-to-do)
  describes profile-picture -> Settings -> feedback on Windows and separate
  entry points on other platforms. This supports an occasional account-level
  action without adding it to everyday task controls.
- [UIER's toolbar integration](https://github.com/signalco-io/uier/blob/main/packages/toolbar/README.md)
  documents a custom feedback button: dispatch `uier:open-feedback` to an
  existing toolbar, otherwise load the same script in `feedback` mode with
  the project code. Its package is unpublished; use that small documented
  script/event adapter without a dependency. The deployed `toolbar.js` was
  inspected to confirm this contract. UIER owns its form, project permissions,
  sign-in, submission, and close controls.

Official documentation and UIER source/runtime were inspected; external
authenticated product accounts were not used.

## Options and rejected alternatives

Use the existing Base UI dropdown item and UIER's in-page feedback entry.
A permanent header button or new destination would add competing navigation;
a Uredan confirmation dialog adds an unnecessary step. A review-link reload
would discard transient page context. Private toolbar globals and simulated
clicks would couple Uredan to unsupported internals. None is needed.

## Recommended integration and before/after steps

Before: open profile -> Settings or Sign out. After: those paths keep the same
two actions; open profile -> Give feedback opens UIER on the current page.
Close the dropdown before opening the form so menu focus restoration cannot
steal focus from UIER. UIER's close/cancel controls dismiss its UI; choosing
Give feedback again reopens it without another script insertion. No automatic
feedback form appears on Planner entry. UIER may show review UI for a review
link or an independently signed-in authorized UIER member, per the supplied
default review-mode script.

## State, responsive, accessibility, and data contract

- Reuse the existing neutral dropdown, Lucide icon, 44 px touch rows, keyboard
  arrow/Enter activation, Escape handling, and reduced-motion styles. Brand
  guide, logo assets, Figtree, and design tokens remain applicable. No shared
  primitive or new public UI export is needed; existing dropdown stories cover
  the primitive. Check desktop and 375 px touch layout and menu accessibility.
- Wait for the menu's close transition before opening UIER. Cancelling the
  menu restores its existing trigger focus. UIER owns form focus, cancellation,
  and toolbar close/reopen; verify its rendered behavior separately from the
  deterministic adapter tests.
- Loading inserts at most one on-demand feedback script, including repeated
  activations. A failed script load removes that insertion and announces a
  retryable notification. UIER handles downstream API/permission failures.
  Offline feedback may fail without blocking planner work. No empty state,
  task optimism, rollback, destructive action, or entitlement gate applies:
  feedback does not mutate canonical Uredan data and remains available in
  read-only task views.
- Each layout uses exactly the supplied project ID. No Uredan identity, task
  record, note, or credential is explicitly passed to the toolbar. Feedback
  content and page capture are handled by UIER's user-invoked flow. This adds
  no authenticated Uredan data/workflow capability or MCP contract; ADR 0012's
  presentation boundary applies.
- Permit only UIER's exact HTTPS origin for scripts, styles, fonts, frames,
  images, and API requests, plus its WSS origin for realtime. Keep existing
  CSP protections. Screenshots use the exact deployed Azure Blob origin
  `https://uierimages95586b273e.blob.core.windows.net`, verified from UIER's
  production response headers; both products also permit local `blob:` image
  previews. No environment variables, schema, migration, or server
  capability changes are required. Rollback reverts the scripts, menu action,
  and associated CSP sources.

## Verification plan

Check correct project scripts and CSP on both origins; exercise profile menu
keyboard, touch, focus return, loading deduplication, script failure/retry,
toolbar close/reopen, route persistence, and unchanged Settings entry. Use
deterministic browser coverage for the integration and a read-only check with
the deployed UIER runtime for actual toolbar rendering, without posting
feedback. Run repository format, architecture, environment, MCP, recovery,
lint, typecheck, relevant tests, and both product builds.

## Verification evidence

The six adapter checks passed in Chromium desktop and 375 px touch contexts,
covering menu accessibility, keyboard focus, no page navigation on feedback,
correct project scripts, repeated open/close, script failure/retry, and pending
request deduplication. Existing account-menu keyboard and persistent-shell
checks passed too (the persistent-shell case intentionally runs on desktop).
These UIER cases are included in the regular browser smoke command.

The live UIER loader/runtime was also exercised read-only in browser fixtures
at `https://app.uredan.com` and `https://uredan.com`, using the local products'
actual CSP headers. Both projects rendered **Sign in to see and leave comments**
without console errors. This proves runtime and origin/CSP compatibility, not
production deployment or authenticated submission. Both projects currently
require invited reviewers. Localhost is not a configured UIER project origin
and is rejected by UIER CORS; local regression tests therefore stub the
provider boundary. No feedback was submitted and no UIER permissions changed.
