# ADR 0017: Expanded completion and inline task properties

- Status: Accepted
- Date: 2026-08-01
- Partially supersedes:
  [ADR 0013](./0013-personal-task-system-and-navigation.md)
- Partially superseded by:
  [ADR 0018](./0018-task-details-dialog-and-braindump-disclosure.md),
  [ADR 0020](./0020-card-surface-task-movement-and-translucent-planner-chrome.md),
  and [ADR 0030](./0030-completed-task-visual-treatment.md)

## Context

ADR 0013 made completed work collapsed by default inside planner days, weekly
Backlog, and List sections. That keeps active work prominent, but it also hides
recently finished context behind a repeated disclosure action. The compact task
row meanwhile renders planned minutes as passive text, priority and due dates as
badges, and execution placement as a permanent calendar action. This consumes
space without making the most frequently adjusted estimates and priorities
directly editable.

The continuous planner accepted by ADR 0016 makes pointer, touch-hold, and
keyboard drag the primary desktop placement interaction. On mobile, Planner and
Braindump are separate views, so a compact non-drag placement path remains
necessary.

The evidence, interaction choices, and regression plan are recorded in
[Compact task-card controls UX](../research/compact-task-card-controls-ux.md).

## Decision

Completed task groups in planner days, weekly Backlog, and List sections start
expanded. Their labelled disclosure and count remain available so a user may
collapse a group locally. Completed tasks keep reduced visual emphasis, remain
directly reopenable, and remain excluded from remaining planned-minute totals.
The dedicated Completed view is unchanged.

In Planner day columns, reduced emphasis uses task-card opacity instead of a
different completed background. Hover and keyboard focus restore full opacity.
Earlier-day task cards and that day's inline Add task composer use the same
reversible opacity treatment so Today remains prominent without hiding prior
context. The Completed disclosure stays on the flat day surface without a
separator line.

Compact task rows replace passive priority badges with one small priority
circle: low, medium, and high use their existing semantic colors, while no
priority uses an outlined circle. The control's accessible name and the
popover's visible option labels always state the priority in text. Writable
rows expose the circle as an anchored priority picker.

Compact rows expose planned time through a small clock control. An unset value
shows only the clock; a set value adds its minute total. Activating it opens an
anchored planned-time editor. Priority and planned-time saves are independent,
server-authoritative task updates with isolated optimistic rollback.

Due metadata is no longer a badge. An unset due date shows only its calendar
control; a set due date shows the same icon and a short date. Overdue and
due-today values may use restrained semantic text color without a visible
`Overdue` or `Due` prefix; the complete due state remains in the accessible
name, inspector, and applicable task-library group heading. Activating the
control opens the existing due-date picker and never changes execution
placement.

Desktop compact rows do not render a separate execution-placement calendar
action. The dedicated drag handle retains pointer and keyboard placement, and
the task inspector retains a labelled placement field. On mobile, an ellipsis
control opens the existing placement choices and shared Calendar so a move does
not depend on cross-view drag.

All controls preserve the established 44 px effective touch target, semantic
focus treatment, popover focus return, pending/error behavior, read-only
presentation, and reduced-motion behavior. No task field, storage contract,
ownership rule, entitlement rule, capability schema, or MCP semantic changes.
The completed Reopen action uses a filled semantic-success circle containing a
contrasting checkmark, while its accessible name and title strike-through keep
completion from depending on color alone.

## Consequences

- Recent completed context is visible without an initial disclosure action,
  while dense columns can still be collapsed by the user.
- Priority, planned time, and due date become faster to adjust without opening
  task details or adding another modal.
- Compact rows lose badge-shaped status decoration and one permanent desktop
  placement icon, reducing visual competition in the action row.
- Priority meaning remains textual in accessible names and picker options even
  though its compact visual indicator is a circle.
- Mobile retains a discoverable non-drag placement path without restoring the
  desktop card action.
- Shared inline property controls require Storybook interaction,
  accessibility, narrow-width, disabled, pending, error, and reduced-motion
  coverage plus planner and Tasks end-to-end regression checks.
