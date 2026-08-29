# Day task sorting UX impact

Reviewed: 2026-08-30

## User outcome and frequency

A user can quickly turn the flexible tasks in one planned day into a useful
working order by priority, duration, age, or List without disturbing tasks that
already have a deliberate scheduled time. This is an occasional daily-planning
action for a single-user Planner. Success means the chosen order is saved as the
day's canonical manual order, scheduled tasks stay in their existing slots, and
the user can continue to drag tasks into a different order afterward. The
frequent desktop Planner scan also stays compact: each day header shows the
sort glyph without repeating the visible **Sort** label, while the complete
day-specific action name remains available to assistive technology and on
hover.

## Existing journey and regression surface

The ordinary journey is open Planner, scan a day, optionally drag its tasks into
working order, and complete or edit them in place. Each loaded desktop day has a
quiet **Plan** action in its header; the selected mobile day has the same action
beside the floating Add control. Planner reordering already performs an
optimistic, owner-scoped, exact-list mutation through the shared application
capability used by browser and MCP adapters.

Sorting extends this journey by one optional menu selection. Opening and
cancelling the menu do not change task data. The adjacent regression surface is
day-header geometry and planned-time visibility, mobile floating actions,
pointer and keyboard drag order, scheduled-time chronology, active/completed
groups, List order loaded from Tasks, incomplete range loading, read-only and
offline restore, optimistic rollback, focus return, and the 375 px layout.

## Current pattern evidence

- [Sunsama's current Auto-sort guide](https://help.sunsama.com/docs/usage-guides/tasks/auto-sort/)
  was reviewed on 2026-08-15. It keeps fixed-time tasks in chronological
  position, places higher-priority flexible work first, and still recognizes
  manual ordering as intentional.
- [Todoist's current sorting guide](https://www.todoist.com/help/articles/sort-or-group-tasks-in-todoist-WFWD0hrb)
  was reviewed on 2026-08-15. It places sorting in a view-level menu, keeps the
  effect within the current section, and provides the same entry on desktop and
  mobile.
- Accepted Uredan ADR 0022 already makes **Plan** a contextual day-header action
  and requires scheduled tasks to remain chronological. ADR 0029 already makes
  the complete affected Planner list the atomic reorder boundary and restores
  it on conflict. The running authenticated product was not available in this
  worktree, so the current shared component stories, mock Planner, end-to-end
  tests, and primary help material are the inspection surfaces.

## Options and rejected alternatives

1. Add a persistent sort mode that continually reorders tasks after later
   edits. Rejected because the request has no Manual/reset state, it would
   compete with the accepted drag order, and changing a task property could
   unexpectedly move it.
2. Add six visible buttons or a settings preference. Rejected because the
   action is occasional, day-scoped, and would crowd every header or create a
   detached configuration surface.
3. Sort only the rendered projection. Rejected because reload, another device,
   Plan, and MCP would retain a different canonical order.
4. Add one anchored **Sort** menu that performs the existing canonical reorder
   once. Render its day-header trigger as an icon-only action with the complete
   accessible name and hover title. Chosen because it stays at the point of use,
   adds no destination or modal, reduces repeated header copy, persists across
   projections, and leaves later manual drag available.

## Recommended integration and before/after steps

The standard flow remains open Planner -> scan or manipulate tasks; its step
delta is zero. The optional flow is reveal or focus **Sort** -> choose one of
**Priority**, **Shortest**, **Longest**, **Newest**, **Oldest**, or **List**.
Selection closes the menu, returns focus to its trigger, optimistically applies
the new order, and announces success. Escape or an outside interaction closes
the menu with no write and returns focus.

Only tasks without `plannedStartMinutes` participate. Scheduled tasks retain
their exact slots and existing chronological normalization. Active and completed
tasks sort within their own visible group. Higher priority is always first.
Unknown duration sorts after known durations for both duration directions.
Tasks with missing or invalid creation metadata sort after known timestamps.
List order follows the active List order returned to Planner by the same
server-ordered List query used by Tasks; unassigned or unavailable Lists follow
active Lists. Equal values preserve the prior day order.

## State, responsive, accessibility, and data contract

- On fine-pointer desktop, icon-only Sort and labelled Plan share the existing
  hidden-at-rest header action region and reveal together on header hover or
  focus-within. Planned time stays visible and does not shift. Coarse pointers
  keep the actions visible without restoring the Sort label. Sort keeps its
  complete accessible name and hover title in every state.
- On mobile, a 40 px circular Sort trigger sits immediately left of the 40 px
  Plan trigger, with Add remaining the final and strongest action. Sort is
  absent for Backlog, Braindump, and Plan mode because those are not day-list
  headers.
- The Base UI menu provides labelled trigger semantics, roving keyboard focus,
  Enter/Space selection, Escape dismissal, collision-aware placement, and focus
  return. Touch uses the same compact 40 px target as the adjacent accepted Plan
  control, with an 8 px gap between actions. Reduced motion removes menu and
  loading-icon animation.
- Empty or single-sortable-task days keep the trigger disabled. While a day or
  the complete Planner range is loading, or another placement mutation is
  pending, sorting is disabled. The List option alone stays disabled until the
  canonical Tasks List order is available. Read-only and offline-restore users
  can still read the day but cannot sort it.
- The reorder is optimistic and non-destructive. A conflict or network failure
  restores the complete prior day order, keeps scheduled tasks and unrelated
  edits intact, announces that tasks were not sorted, and leaves the trigger
  available for retry.
- No schema, route shape, new capability, ownership rule, entitlement rule, or
  MCP contract is added. Creation time is carried into the existing Planner
  projection so the browser can calculate the requested deterministic order;
  the existing authenticated reorder capability remains authoritative.

## Verification plan

- Unit-test all six comparators, stable ties, missing duration and creation
  metadata, List order, active/completed separation, and scheduled-slot
  preservation.
- Add shared Storybook interaction coverage for header, mobile, disabled,
  keyboard, and reduced-motion states.
- End-to-end test that desktop day headers omit visible **Sort** text while
  retaining the day-specific accessible name and hover title, plus hover/focus
  disclosure, keyboard menu selection, actual saved order, scheduled-task
  preservation, failure rollback, and mobile Sort -> Plan -> Add placement at
  375 px.
- Re-run the existing Plan focus-return, drag/reorder, day swipe, scheduled-time,
  read-only, offline, and range-loading coverage plus formatting, architecture,
  MCP parity, lint, typecheck, unit, Storybook, app build, and focused desktop
  and mobile browser checks.
