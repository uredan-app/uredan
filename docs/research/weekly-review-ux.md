# Weekly review step one UX impact

Status: accepted implementation brief

Reviewed: 2026-08-03

## User outcome and frequency

At the start of a new Monday-Sunday week, the authenticated Uredan user can
pause once to see what they completed in the previous week before returning to
the Planner. The outcome is a factual, nonjudgmental recap that makes finished
work visible without claiming that Uredan tracked actual time.

This is a weekly, first-visit interaction. Step one is summary only. A later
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
application capability, and `apps/app/e2e/planner.spec.ts`. The existing
rendered reference matrix covers 375 px mobile and 1280 px desktop, keyboard
focus, the mobile destinations, task details, Planner recovery, read-only
access, and mutation rollback. The supplied authenticated Sunsama screenshot
was available for direct workflow inspection. Uredan's current authenticated
product could be traced through the mock product, code, and Playwright fixture;
production customer data was neither needed nor accessed.

The adjacent regression surface is the initial Planner entry, centered week
controls, global Quick Add shortcut, mobile add action and bottom navigation,
alpha and entitlement notices, offline restore, task-dialog history, and the
focus target used after dismissing header notices.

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
2. Open a modal over the Planner. Rejected because review is neither
   irreversible nor externally interruptive, and a modal would obscure the
   planning context while adding a focus trap.
3. Add Weekly review to primary navigation. Rejected because it adds permanent
   chrome for a weekly action and conflicts with the accepted Planner,
   Braindump, Tasks mobile order.
4. Replace the Planner body temporarily with one in-route review step.
   Selected. It supplies the explicit weekly step without a modal or new
   destination, preserves authenticated header and navigation escape paths,
   and removes itself after one local acknowledgement.

## Recommended integration and before/after steps

On a normal `/planner` entry, use the server-authoritative saved timezone to
decide whether Today is Monday. If it is Monday and this device has not
acknowledged the current week, render **Weekly review · Step 1** inside the
Planner route. Keep the normal authenticated header, replace week paging with
a quiet **Weekly review** label, and hide new-task controls while the recap is
active.

The page shows **Last week in review**, the exact previous Monday-Sunday date
range, completed-task count, planned estimates on those completed tasks, and a
read-only `Worked on` list. **Continue to planner** writes a short-lived,
content-free device cookie for the current week, replaces the recap with the
existing Planner, and moves focus to the authenticated header identity. **Skip
for now** opens the Planner without writing the cookie. Navigation away does
not acknowledge the review.

Step two is deliberately absent. The current continuation goes to Planner,
not to an empty placeholder or disabled backlog screen. When backlog planning
is later accepted, it may become the second in-route step without changing the
meaning or data contract of step one.

## State, responsive, accessibility, and data contract

- **Desktop:** use a bounded two-column summary-and-list layout within the
  existing Planner body. It does not introduce a second planner rail or nested
  horizontal scrolling.
- **Mobile and touch:** stack summary before the list at 375 px, retain safe
  area spacing, keep 44 px actions, hide the floating add action, and preserve
  the fixed three-item mobile navigation as an escape path.
- **Keyboard and focus:** focus the review heading after entry without a trap.
  Tab reaches the task-free controls in document order. Continue or Skip
  returns focus to the header identity. Escape has no special behavior because
  this is not an overlay.
- **Reduced motion:** the review and Planner replace one another immediately;
  no celebratory, chart, or step-transition animation is added.
- **Loading:** the existing route loading skeleton remains authoritative while
  Planner and summary data load. The review never replaces loaded content with
  a spinner.
- **Empty:** state plainly that there are no completed tasks to review, retain
  the period and zero count, and keep the same continuation.
- **Error:** retain the period, explain that the summary could not load, and
  offer Retry plus **Skip for now**. Summary failure must not block Planner.
- **Disabled:** no review control is disabled. New-task actions are absent
  while reviewing rather than disabled without context.
- **Read-only:** recap remains readable and continuation opens the existing
  read-only Planner. No subscription action is inserted into the review.
- **Offline:** the cached offline Planner opens directly. The review is offered
  on the next eligible online Monday entry because its bounded historical
  query is not added to the offline replica.
- **Rollback and destructive behavior:** the recap performs no task mutation,
  so optimistic rollback and destructive confirmation do not apply. A cookie
  write failure merely allows the review to appear again.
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
`tasks.query` / `tasks_query`. The weekly screen and its content-free
acknowledgement cookie are presentation behavior accepted by ADR 0021, not a
new user-data mutation or browser-only task capability.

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
  assert the step-one heading, range, metrics, task list, absent add controls,
  no document overflow, and no accessibility violations.
- Keyboard end to end: verify heading focus, Continue focus order, and focus
  return to the header identity.
- Continue, reload, and verify the ordinary Planner opens with no review.
- Skip, reload, and verify the review is offered again.
- Re-run existing Planner, Braindump, mobile navigation, Quick Add, read-only,
  offline, task-details, and rollback coverage with the review acknowledged.
