# ADR 0018: Task details dialog and Braindump disclosure

- Status: Accepted
- Date: 2026-08-01
- Partially supersedes:
  [ADR 0013](./0013-personal-task-system-and-navigation.md)
  and [ADR 0017](./0017-expanded-completion-and-inline-task-properties.md)
- Partially superseded by:
  [ADR 0020](./0020-card-surface-task-movement-and-translucent-planner-chrome.md)

## Context

Uredan currently replaces the desktop Braindump rail with a non-modal task
inspector and replaces the mobile planner with a dedicated details view. That
keeps the planner available, but it also changes the horizontal rail geometry
when a task opens. The current implementation resets the planner scroller to
its left edge as part of that transition, so opening a task can lose the day
the user was inspecting.

Braindump also loads and renders completed unlisted tasks with the initial
planner range even though active capture and planning are the normal entry
path. Card controls and inline composers remain denser than necessary when an
optional value is unset or a composer has no draft.

The explicit product direction and complete interaction contract are recorded
in [Task details and Braindump UX](../research/task-details-and-braindump-ux.md).

## Decision

Task details open in one accessible modal dialog. At 768 px and wider, the
dialog is centered over the unchanged Planner or Tasks context and has a
bounded width and height. Below 768 px, it fills the viewport, including safe
areas. The dialog traps focus, closes with Escape, browser or system Back, its
labelled close action, or an outside press on desktop, and restores focus to
the originating task instance or the established local fallback. Opening and
closing it never changes the planner's horizontal scroll position.

This is an explicit exception to ADR 0007's normal preference for non-modal
inspectors. It is accepted because the user chose a focused task-details
surface and because frequent completion, duration, priority, due-date, and
placement changes remain available directly from cards. The dialog does not
add a confirmation step or require details for routine planning.

Task-detail planning, due date, planned time, and priority use the same shared
anchored picker primitives as task cards. Organization and advanced properties
keep their existing shared controls. Autosave, field-scoped failure, read-only,
history, deletion, and owner-authoritative behavior do not change.

Braindump remains the pinned left desktop rail, but its header exposes a
labelled collapse action. Collapsing hides the panel and leaves a compact,
keyboard-focusable restore action at the rail edge. Mobile retains Braindump as
its dedicated bottom-navigation view and does not add a second collapse state.

Active Braindump tasks load in the initial planner response. Completed
Braindump tasks move to a labelled disclosure at the bottom, collapsed by
default. Its visible count may be unknown until activation. Opening the
disclosure lazily requests completed tasks, preserves already loaded completed
day projections, deduplicates canonical task IDs, and shows stable loading,
empty, retry, and read-only states. Planner days, weekly Backlog, and Tasks
List sections retain ADR 0017's expanded-by-default completed groups.

Inline composers use the card surface with the placeholder **Add** in planning
columns and **Add a thought** in Braindump. A blank composer reserves no action
row. Once a non-whitespace draft exists, it reveals priority, planned-time, and
due-date pickers plus the submit action. These values are submitted through the
existing canonical task-create fields and reset only after a successful save.

Task-card priority follows Complete or Reopen. On pointer-capable desktop
layouts, unset optional duration and due-date controls are visually hidden
until card hover or focus-within; assigned values remain visible. Priority
remains present because its outlined circle is itself the defined no-priority
value. Touch layouts keep all writable controls visible. Hiding never removes
an assigned value, changes DOM order, or prevents keyboard discovery.

## Consequences

- Task details no longer resize or replace Planner and Tasks layout regions.
- The modal creates an intentional focus boundary, so notifications and field
  errors that originate inside it must remain inside that accessibility tree.
- Initial live planner reads omit completed tasks whose only planner projection
  is Braindump; completed day and Backlog rows required by the visible range
  remain available.
- Lazy completed loading is a presentation and query-timing change. Task
  lifecycle, organization, placement, browser mutation contracts, and MCP
  semantics do not change.
- Shared dialog, picker, composer, card, and Braindump states require Storybook
  interaction and accessibility coverage plus desktop and mobile end-to-end
  regression checks.
