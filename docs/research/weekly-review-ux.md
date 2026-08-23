# Weekly review step one UX impact

Status: accepted implementation brief

Reviewed: 2026-08-03

## User outcome and frequency

At the start of a new Monday-Sunday week, the authenticated Uredan user can
pause once to see what they completed in the previous week before returning to
the Planner. The outcome is a factual, nonjudgmental recap that makes finished
work visible without claiming that Uredan tracked actual time.

This is a weekly, first-visit interaction synchronized to the authenticated
account rather than one browser. Step one is summary only. A later
step may plan work from the weekly Backlog, but no backlog selection, task
mutation, objective, journal, calendar, actual-time field, or timeboxing flow is
introduced by this change.

Success means the user can scan the previous Monday-Sunday period, see the
count of currently completed tasks and the sum of their current planned-time
estimates, review the matching task titles, and continue into the unchanged
Planner in one action.

## Existing journey and regression surface

The current authenticated journey opens `/planner` directly. Desktop shows the
pinned Braindump and continuous day rail; mobile shows one selected day with
the fixed Planner, Braindump, Tasks navigation. There is no guided ritual or
required step before task capture, planning, opening details, completion, or
movement. The open Planner itself is the planning surface.

The relevant implementation is `apps/app/src/app/planner/page.tsx`,
`apps/app/src/components/planner-client.tsx`, the canonical `tasks.query`
application capability, and
`apps/app/e2e/planner/review-and-shell.spec.ts`. The existing rendered reference
matrix covers 375 px mobile and 1280 px desktop, keyboard focus, the mobile
destinations, task details, Planner recovery, read-only access, and mutation
rollback. The supplied authenticated Sunsama screenshot was available for
direct workflow inspection. Uredan's current authenticated product could be
traced through the mock product, code, and Playwright fixture; production
customer data was neither needed nor accessed.

The adjacent regression surface is the initial Planner entry, full application
geometry, modal focus and inertness, global Quick Add shortcut, mobile add
action and bottom navigation, alpha and entitlement notices, offline restore,
task-dialog history, and the focus target used after dismissing header notices.

Before this change, an ordinary entry is:

1. Open Planner.
2. Act on the visible planning surface.

On the first normal Planner entry on Monday after this change, it is:

1. Open Planner and review last week.
2. Activate **Continue to planner**.
3. Act on the unchanged planning surface.

The standard-flow delta is one step on that first Monday entry and zero steps
on other days or after acknowledgement. An explicit Braindump entry is not
intercepted. **Skip for now** opens Planner without acknowledgement, so a later
normal Monday entry can offer the review again.

## Current pattern evidence

The user-supplied Sunsama authenticated UI was reviewed on 2026-08-03. Its
review screen separates a compact period summary from a `Worked on` list and
uses a single forward action. Uredan adopts the calm hierarchy, not Sunsama's
navigation, branding, project taxonomy, actual-time tracking, charts, or
calendar integrations.

[Sunsama's current Weekly Planning documentation](https://help.sunsama.com/docs/usage-guides/weekly-objectives/weekly-planning/)
was reviewed on 2026-08-03. It documents an optional automatic start-of-week
prompt, previous-week context in its first step, and later planning steps. Its
settings documentation separately exposes configurable ritual timing and the
ability to combine review and planning. Uredan has no ritual settings in this
iteration, so a single Monday prompt is narrower and more predictable.

[Akiflow's current Rituals documentation](https://product.akiflow.com/articles/0805246-rituals)
was reviewed on 2026-08-03. Its weekly planning begins with a recap of completed
and overdue work, then continues through goals, notes, task selection, and
timeboxing. This supports putting factual recap first while also showing why
Uredan must stop after the summary instead of importing a larger workflow.

Both products make review a bounded ritual before forward planning. Uredan
keeps only the shared low-cost pattern: previous-period context first, one
clear continuation, and no mutation in the recap.

## Options and rejected alternatives

1. Show a compact Monday banner that expands into the summary. Rejected because
   it makes the explicitly requested first step easy to miss and competes with
   alpha, entitlement, sync, and error notices.
2. Open an opaque full-screen modal over the complete application. Selected by
   explicit product direction after the initial in-route implementation proved
   to push the application content and made the ritual feel structurally part
   of the Planner instead of a temporary layer. The modal preserves the fully
   laid-out Planner underneath, provides one bounded focus context, and closes
   directly into the ready application.
3. Add Weekly review to primary navigation. Rejected because it adds permanent
   chrome for a weekly action and conflicts with the accepted Planner,
   Braindump, Tasks mobile order.
4. Replace the Planner body temporarily with one in-route review step.
   Implemented first, then rejected after use because it displaced and pushed
   the authenticated application instead of appearing above it.

## Recommended integration and before/after steps

On a normal `/planner` entry, use the server-authoritative saved timezone to
decide whether Today is Monday. If it is Monday and the authenticated account
has not completed the current review week, render **Weekly review · Step 1**
inside an opaque full-screen modal. Keep the entire normal Planner mounted and
unchanged underneath the inert layer; do not alter its header, week paging,
notices, navigation, controls, or layout to make room for the review.

The page shows **Last week in review**, the exact previous Monday-Sunday date
range, completed-task count, planned estimates on those completed tasks, and a
read-only `Worked on` list. **Continue to planner** sends the displayed week to
the authenticated application capability. The server compares it with the
current saved-timezone week, writes the latest completed Monday to the owned
profile idempotently, and only then closes the modal and moves focus to the
authenticated header identity. **Skip for now**, Escape, and cancellation
close without writing. A second device reads the same account value and does
not present an already completed review.

Step two is deliberately absent. The current continuation closes into Planner,
not to an empty placeholder or disabled backlog screen. When backlog planning
is later accepted, it may become the second step in the same full-screen flow
without changing the meaning or data contract of step one.

## State, responsive, accessibility, and data contract

- **Desktop:** the modal fills the viewport with an opaque semantic surface and
  centers a bounded two-column summary-and-list layout. The complete Planner
  retains its original measurements underneath.
- **Mobile and touch:** fill the visual viewport, stack summary before the list
  at 375 px, retain safe-area spacing, and keep 44 px actions. The underlying
  fixed three-item navigation remains mounted but inert and visually covered.
- **Keyboard and focus:** the modal focuses the review heading, traps focus,
  and exposes only review controls. Continue, Skip, or Escape returns focus to
  the header identity. Escape has the same non-acknowledging meaning as Skip.
- **Reduced motion:** the review and Planner replace one another immediately;
  no celebratory, chart, or step-transition animation is added.
- **Loading:** the existing route loading skeleton remains authoritative while
  Planner and summary data load. The review never replaces loaded content with
  a spinner.
- **Empty:** state plainly that there are no completed tasks to review, retain
  the period and zero count, and keep the same continuation.
- **Error:** retain the period, explain that the summary could not load, and
  offer Retry plus **Skip for now**. A completion-write error keeps the review
  open, states that it was not saved, and permits retry or Skip. Failure to read
  account completion state suppresses the modal rather than risking a repeat.
- **Disabled:** while completion is pending, prevent duplicate Continue or Skip
  actions and label the primary action **Saving…**. The underlying application
  is inert rather than conditionally altered.
- **Read-only:** recap remains readable and continuation opens the existing
  read-only Planner. No subscription action is inserted into the review.
- **Offline:** the cached offline Planner opens directly. The review is offered
  on the next eligible online Monday entry because its bounded historical
  query is not added to the offline replica.
- **Rollback and destructive behavior:** the recap performs no task mutation
  and completion is an idempotent, monotonic account write. There is no
  optimistic dismissal: failure leaves the modal open, so rollback and
  destructive confirmation do not apply.
- **Long content and truncation:** task titles wrap; the list scrolls with the
  page. The server reads completed tasks newest first through bounded canonical
  pagination. If the safety bound is reached, the UI says the summary is
  partial instead of implying completeness.

The summary reuses the existing provider-neutral `tasks.query` capability with
the completed view and `completed_desc` ordering. Each completion instant is
classified into the previous week in the saved IANA timezone. The summary
includes currently active completed tasks; reopened, trashed, and permanently
deleted tasks are not historical events and are not reconstructed. Titles and
planned minutes reflect the current canonical task record. Planned estimates
are never labelled actual or tracked time.

Browser and MCP both retain the same canonical query semantics through
`tasks.query` / `tasks_query`. Weekly-review status and completion pass through
`@uredan/application` and store one date-only Monday on the owned profile. They
are presentation capabilities exempted from MCP by ADR 0021 because they only
control whether the browser ritual appears; they do not mutate tasks or add an
external planning workflow.

The brand guide was revalidated for this surface. It requires no new token,
logo, gradient, illustration, chart color, or type treatment; the review uses
the existing Figtree, Stone, semantic card, focus, and motion system.

## Verification plan

- Unit-test previous-week boundaries in a saved timezone, current-week
  exclusion, older-page termination, planned-minute totals, empty results, and
  the bounded partial flag.
- Unit-test acknowledgement parsing so only the exact current Monday suppresses
  the prompt.
- End-to-end at 375 px and 1280 px: clear acknowledgement, open Monday Planner,
  assert the full-viewport modal, heading, range, metrics, task list, inert
  application, unchanged underlying Planner geometry, no document overflow,
  and no accessibility violations.
- Keyboard end to end: verify heading focus, focus containment, Escape/Skip,
  Continue focus order, and focus return to the header identity.
- Continue through the server route, reload, and verify the ordinary Planner
  opens with no review. Verify the same owner read from another session/device
  sees the completed week.
- Skip, reload, and verify the review is offered again.
- Re-run existing Planner, Braindump, mobile navigation, Quick Add, read-only,
  offline, task-details, and rollback coverage with the review acknowledged.
