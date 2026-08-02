# Compact task-card controls UX impact

Status: implementation gate

Reviewed: 2026-08-01

Decision:
[ADR 0017](../adr/0017-expanded-completion-and-inline-task-properties.md)

## User outcome and frequency

A user can scan completed context immediately and adjust planned time,
priority, or due date from the task row without opening details. These are
frequent planning refinements. Success means each value is compact, directly
editable, understandable by keyboard and assistive technology, and saved as an
independent task property. Execution placement remains a drag action on
desktop and is available through an ellipsis control on mobile.

## Existing journey and regression surface

Planner days and weekly Backlog currently hide completed rows behind a closed
disclosure. List views do the same for their completed group. Task cards show
planned time as passive clock metadata, priority and due state as badges, and a
permanent execution-placement calendar action. Changing time, priority, or due
otherwise requires opening the inspector. The supplied production screenshots,
shared TaskCard and DayColumn stories, planner and Tasks code, and desktop,
mobile, keyboard, touch, read-only, and rollback tests were inspected. A live
authenticated local session was not required to establish the current
contract; the resulting layout will be rechecked in the deterministic planner
and Storybook browser surfaces.

Adjacent regressions are title width, action-row wrapping, completion/reopen,
remaining-minute totals, exclusive Planner/Braindump placement, inspector
editing, mobile placement, drag handles, day swipe exclusion, keyboard focus,
read-only entitlement, pending saves, isolated rollback, and long or dense
task metadata.

## Current pattern evidence

The accepted [Sunsama task workflow study](./sunsama-task-workflows.md) was
revalidated on 2026-08-01. It already records that planned time and priority
are card-level planning properties, that routine properties use direct
controls or anchored popovers, and that richer editing remains in the
non-modal inspector. It also requires a menu/editor alternative to drag and
keeps completed work legible but quieter. The independent due-date model and
shared Calendar are established in [Due date UX](./due-date-ux.md). This is a
narrow refinement of those exact patterns, so additional competitor research
would not change the integration choice.

## Options and rejected alternatives

1. Keep badges and require the inspector for editing. Rejected because it
   spends row space on decoration while preserving a slower frequent path.
2. Make the whole metadata region open task details. Rejected because it does
   not expose which property will change and adds an unnecessary inspector
   step.
3. Add labelled buttons for every property. Rejected because repeated labels
   crowd 288 px planner columns and 375 px mobile rows.
4. Use compact icon/value triggers with anchored editors, and move mobile
   placement under ellipsis. Chosen because the value remains at the point of
   use, the row stays compact, and keyboard/touch behavior reuses existing
   popover and Calendar primitives.

## Recommended integration and before/after steps

- Completed scan: disclosure → review becomes review, a one-step reduction;
  the disclosure remains for an optional local collapse.
- Priority: open details → open Priority → choose becomes priority circle →
  choose, a one-step reduction.
- Planned time: open details → edit minutes → blur becomes clock → edit →
  Save, without changing the page or opening details.
- Due date: open details → open Due → choose becomes calendar/date → choose, a
  one-step reduction.
- Desktop placement: the permanent card calendar action is removed; pointer,
  touch-hold, and keyboard drag retain the direct flow, while the inspector is
  the labelled non-drag alternative.
- Mobile placement: ellipsis → destination replaces the standalone card
  calendar trigger with the same two-step count and the same shared Calendar.

Priority options always show circle plus text. No priority uses a clearly
visible two-pixel neutral ring. The clock is always present on writable rows
and adds `45m`-style text only when set. The due trigger is calendar-only when
unset and calendar plus a short absolute date when set. Overdue and due-today
dates use semantic color; their accessible names continue to say the complete
state.

## State, responsive, accessibility, and data contract

- **Entry, completion, cancellation, and focus:** each trigger opens one
  anchored popover. Selecting a discrete value or submitting minutes saves and
  closes; Escape cancels and returns focus to the trigger. A failed save keeps
  the editor open with its attempted value and inline error.
- **Desktop and mobile:** controls fit the compact second row without title
  truncation changes. Mobile uses ellipsis for placement; desktop omits it.
  Every visible compact trigger retains a 44 px effective touch target.
- **Keyboard and touch:** triggers are normal buttons with textual accessible
  names. Priority options and date choices expose visible labels; the minutes
  field is labelled, bounded, and submits with Enter.
- **Reduced motion:** popovers use the shared reduced-motion treatment and
  value changes do not animate.
- **Loading, pending, disabled, and read-only:** an active editor disables only
  its own submission. Selected, pending, offline, or read-only rows expose
  current values as non-interactive metadata and never imply a save.
- **Empty:** an unset writable time, priority, or due value still exposes its
  icon trigger. Read-only unset properties add no empty controls.
- **Error and rollback:** client optimism remains property-scoped. Failure
  restores only that field, leaves newer edits intact, retains the popover, and
  associates its error with the control.
- **Completed and destructive:** completed rows expose the same Reopen action
  and property values. No delete, confirmation, overwrite, or irreversible
  state is introduced.
- **Data and parity:** `planned_minutes`, `priority`, and `due_date` keep their
  existing validated, owner-scoped, versioned browser and MCP semantics.
  Execution placement and due date remain independent.

## Verification plan

- Add shared component tests and Storybook interactions for unset and set
  duration, all four priority values, unset/future/today/overdue due values,
  keyboard focus return, pending/error, read-only, long title, 375 px, and
  reduced motion.
- Verify completed tasks render expanded initially and can still be collapsed
  in DayColumn and List sections; remaining-minute totals stay incomplete-only.
- End-to-end test priority, duration, and due changes from a row, visible and
  accessible due states, mobile ellipsis placement, exclusive placement
  updates, and failed property rollback.
- Re-run completion/reopen, inspector editing, desktop and keyboard drag,
  mobile touch/day swipe, read-only, focus, layout, accessibility, Tasks views,
  formatting, architecture, MCP parity, lint, typecheck, tests, Storybook, and
  application builds.

## Narrow follow-up: visible no-priority ring

Reviewed: 2026-08-02

The user-provided 375 px task-details capture and the shared
`TaskPriorityPicker` were rechecked. The unset state is a 10 px circle with a
one-pixel muted outline on a transparent field, which becomes difficult to see
at mobile density. Priority is a frequent property, but this refinement adds no
step, control, focus transition, or task mutation.

The accepted circle-plus-text pattern above remains applicable. Removing the
circle was rejected because it would make the field option visually unlike the
set priorities. Filling it like a semantic priority was rejected because that
would imply a value. Enlarging every priority mark was rejected because the set
states are already legible. The chosen option keeps the same size and neutral
meaning while strengthening only the unset mark to a two-pixel semantic-neutral
ring with the field background inside it.

The change applies to compact rows, task details, Quick Add, and every shared
picker option on desktop and mobile. Visible text and accessible names remain
the source of meaning; color is supplemental. Hover, keyboard focus, touch
targets, loading, pending, disabled, read-only, error, rollback, reduced motion,
and destructive behavior do not change. Priority persistence and browser/MCP
parity are unaffected.

Verification covers the shared no-priority Storybook state and static component
contract, task details at 375 px in light and dark modes, picker accessibility,
and the existing priority save/rollback journeys.

## Narrow follow-up: denser task-card vertical rhythm

Reviewed: 2026-08-02

### User outcome and frequency

The user-provided 375 px Planner capture shows frequent task rows with more
visible space than needed between a one-line title and its action controls, and
again below those controls. Success means active and completed rows scan more
densely without making any title, property, placement, completion, or drag
target smaller. The entry point, completion path, and standard-flow step count
remain unchanged.

### Existing journey and regression surface

`TaskCard` reserves a 44 px mobile target for its details body and a second
44 px row for actions. The title content currently sits at the default button
alignment inside the first target, while the surface adds another 4 px after
the action row. The attached production capture, approved mobile and desktop
Planner baselines, shared TaskCard story, static component test, and compact
card guidance above were rechecked. The affected surface is the shared active,
completed, notes, long-title, read-only, selected, planner, Braindump, and Tasks
card presentation; task behavior and data are not affected.

### Current pattern evidence

The accepted compact-card decision above already requires a two-row anatomy,
an 8 px compact inset, 44 px effective mobile targets, and minimal empty
padding. That exact pattern remains applicable, so another external-product
comparison would not alter this narrow spacing decision.

### Options and rejected alternatives

Reducing the title or action target below 44 px was rejected because it would
trade density for worse touch access. Pulling the rows together with negative
margins was rejected because their hit areas could overlap. Removing the title
target or moving actions into another surface was rejected because it changes
the established details and property journeys. The chosen option preserves
both target boxes, aligns title and optional notes toward the action row within
the first box, and removes only the redundant surface padding after the second
box.

### State, responsive, accessibility, and data contract

The refinement applies to desktop and mobile TaskCard consumers in Planner,
Braindump, and Tasks. Keyboard order, focus rings, 44 px touch targets, title
truncation, note truncation, completed emphasis, read-only and disabled states,
selected state, hover, loading, pending, error, rollback, drag, reduced motion,
and destructive behavior remain unchanged. Empty lists and composers are
outside this card-only change. No task field, persistence, ownership,
entitlement, browser capability, or MCP contract changes.

### Verification plan

Storybook measures the one-line title-to-action and action-to-surface gaps
while asserting that the title and completion targets remain at least 44 px at
mobile width. Static component coverage pins the shared spacing classes.
Approved Planner baselines are refreshed and visually inspected at 375 px and
desktop widths. Existing card interactions, accessibility, layout, Planner,
Braindump, Tasks, formatting, architecture, MCP parity, typecheck, tests,
Storybook, and production builds are rerun.
