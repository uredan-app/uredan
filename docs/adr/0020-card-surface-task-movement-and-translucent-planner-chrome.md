# ADR 0020: Card-surface task movement and translucent planner chrome

- Status: Accepted
- Date: 2026-08-03
- Partially superseded by:
  [ADR 0029](./0029-tasks-direct-manipulation-and-bulk-placement.md) and
  [ADR 0030](./0030-completed-task-visual-treatment.md)
- Partially supersedes:
  [ADR 0016](./0016-continuous-desktop-planner.md),
  [ADR 0017](./0017-expanded-completion-and-inline-task-properties.md), and
  [ADR 0018](./0018-task-details-dialog-and-braindump-disclosure.md)
- Extends: [ADR 0011](./0011-appearance-modes-and-ambient-themes.md)

## Context

Compact task rows currently reserve a permanent grip handle and the width of
unset controls even when those controls are visually hidden. Completion also
uses different labelled treatments for active and completed rows. Together
these choices make the action order and spacing change across hover and task
states, especially inside a 288 px planner column.

The authenticated shell uses nearly opaque navigation surfaces, so the
accepted ambient canvas is barely visible through the product chrome. The
desktop planner also derives rail height from entitlement state. Dismissing the
alpha notice removes content above the planner without updating that fixed
height, leaving the horizontal scrollbar well above the bottom of the viewport.

The user supplied the explicit product decision to use direct card-surface
drag, icon-only completion, stable property controls, translucent navigation,
and viewport-filling planner geometry. The evidence and regression plan are
recorded in
[Compact task-card controls UX](../research/compact-task-card-controls-ux.md).

## Decision

Task cards do not show a permanent drag-handle glyph. Pointer drag may begin
from the title/card surface or any non-interactive part of a writable planner
card. A stationary primary click or tap on the title or any non-interactive
card space opens details through the same action. Completion, property,
placement, and other secondary controls, plus links, inputs, editable content,
and explicitly marked no-drag regions, retain their own actions and never
activate details or drag. Mouse drag retains a short movement threshold, while
touch requires the existing brief hold so vertical scrolling remains
available.

Keyboard movement remains available after the card's ordinary controls through
a card-sized Move control with no persistent glyph. Its accessible name states
the task and current destination, its description supplies the existing
Space/Enter, arrow-key, and Escape instructions, and keyboard focus draws the
standard ring around the whole card. Pointer and keyboard movement continue to
use the same atomic reorder, announcements, rollback, and placement semantics.

Completion is an icon-only checkmark control. Its accessible name remains
**Complete** or **Reopen** plus the task title. Completed state uses the semantic
green foreground in addition to the struck title and completed surface, so
meaning never depends on color alone.

Writable compact rows keep priority, planned time, and due-date controls in one
stable DOM and visual order on desktop and touch layouts, including their unset
icons. The no-priority ring uses the trigger's current foreground color so it
matches and follows standard hover treatment. Planner composers use the visible
placeholder **Add a task**; Braindump retains **Add a thought**.

Authenticated top headers, mobile planning navigation, mobile bottom
navigation, and the desktop Braindump panel or collapsed restore rail use a
translucent semantic background with restrained backdrop blur. Selected items
and ordinary task cards retain their existing opaque semantic surfaces. The
pinned Braindump rail recreates the ambient canvas immediately behind that
translucent surface so horizontally scrolled planner content cannot bleed
through it.

The authenticated planner shell is a definite viewport-height flex column on
desktop. Its main content and one horizontal planner scroller fill the space
left by the header, alpha notice, and contextual notices. Desktop rails and day
columns stretch to that scroller instead of subtracting hard-coded banner or
entitlement heights, and dense day content scrolls vertically inside its own
column. The page itself does not grow past the viewport, so the horizontal
scrollbar remains at the viewport's bottom inset whether the alpha notice is
present or dismissed.

## Consequences

- Pointer movement becomes easier without stealing clicks from task details or
  property controls, and keyboard movement remains explicit and focus-visible.
- Removing completion text and the grip glyph frees action-row width while
  retaining 44 px effective touch targets and textual accessible names.
- Unset property controls no longer leave unexplained desktop gaps or change
  order on hover.
- Ambient themes remain decorative canvas treatment and do not recolor cards,
  focus, completion, priority, or navigation selection semantics.
- Flex geometry responds to banners and notices without entitlement-specific
  height branches; dense columns retain their existing internal vertical
  scrolling.
- Task fields, ownership, entitlements, optimistic persistence, database
  schema, browser capability contracts, and MCP parity do not change.
