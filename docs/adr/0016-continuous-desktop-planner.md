# ADR 0016: Continuous desktop planner day rail

- Status: Accepted
- Date: 2026-07-31
- Amended: 2026-08-10 (bounded desktop Today alignment, mounted-week Backlog
  disclosure, and empty-disclosure behavior); 2026-08-16 (week-first desktop
  alignment); 2026-08-17 (uniform Backlog disclosure and Monday default);
  2026-08-20 (empty-Backlog Today recovery alignment); 2026-08-30
  (completed-only Backlog navigation semantics)
- Partially supersedes:
  [ADR 0013](./0013-personal-task-system-and-navigation.md)
- Partially superseded by:
  [ADR 0020](./0020-card-surface-task-movement-and-translucent-planner-chrome.md)

## Context

ADR 0013 kept the desktop planner inside one visible Monday-Sunday week. That
boundary makes a weekly Backlog easy to understand, but it interrupts the more
frequent job of scanning and placing work across upcoming days. The desktop
planner already uses horizontal day columns and server capabilities that accept
date-only ranges, so replacing week-at-a-time paging does not require a new task
placement model or transport capability.

The current drag preview also renders the moved task in React state during
hover and emphasizes the entire destination column. This makes the task appear
to have landed before drop and obscures the exact before-or-after position that
will be saved.

The interaction evidence and regression plan are recorded in
[Continuous planner days UX](../research/continuous-planner-days-ux.md).

## Decision

On desktop, the planner uses one horizontally scrolling, continuous week rail.
Every Monday-Sunday week uses the same compact, expandable Backlog boundary
immediately before Monday. Opening the planner and using the previous or next
week controls align a destination Backlog with incomplete tasks first with one
12 px inter-column gutter inward from the visible rail edge; a destination
without incomplete Backlog tasks aligns Monday first. Activating the centered
Today control keeps that Backlog anchor when the current Backlog has incomplete
tasks and otherwise aligns Today at the same inset. Completed Backlog tasks
remain available through their completed disclosure but do not influence entry
alignment or automatic expansion. Monday through Sunday remain in chronological
order. Today remains the selected date whenever the current week is restored.
Previous and next controls move by seven days, while horizontal scrolling loads
later day columns in week-sized increments.
The client keeps a bounded 28-day DOM and data window and recycles elapsed
columns at the far edge so the interaction can continue without unbounded
memory growth. Recycling preserves the user's visual scroll anchor and focus.

Mobile retains the accepted one-selected-day view, weekday strip, swipe
shortcut, Today recovery, and week-boundary loading. Its fixed Backlog segment
and selected weekday strip do not inherit the desktop scroll anchor.

When the optional desktop Timeline inspector from ADR 0022 is open, its day
context follows horizontal rail navigation. The day crossing a small probe just
inside the rail's leading visible edge becomes the inspector day, so users do
not need to align a column pixel-perfectly. This presentation selection does
not move focus, announce every scroll frame, or persist task data.

With a desktop fine pointer, pressing and horizontally dragging
non-interactive Weekly Backlog or day background pans this same rail directly.
Task cards, controls, editable content, the pinned Braindump, and native
scrollbar gutters retain their existing pointer behavior. The pan starts only
after a small horizontal movement threshold, follows the pointer without
inertia, and stops without snapping. Touch and coarse pointers retain the
mobile day-swipe and native scrolling contracts instead.

Weekly Backlog remains week-scoped. Every Monday already mounted in the bounded
desktop range has the same compact week-boundary Backlog disclosure immediately
before it, including the range-start week. It shows the relative week and
remaining planned time, and expands the same canonical Backlog list in place
for creation, inspection, movement, and ordering. Collapsing restores the
compact boundary without moving or copying tasks into a day. On the current
Monday only, a non-empty Backlog starts expanded by default; an empty Backlog
stays compact. User expansion and collapse remain local presentation state and
are not overridden by later task changes. Mobile retains its fixed Backlog
segment for the selected week.

Once a later week's Backlog has loaded with no task projections, its compact
`0m` boundary remains informational instead of expanding into a complete empty
column. The boundary becomes a disclosure as soon as that Backlog contains a
task. Loading and failed boundaries remain expandable so their canonical
loading or recovery state is reachable. If an already expanded Backlog becomes
empty, it stays open until the user collapses it so task-move focus and an
in-progress composer are not removed unexpectedly. That collapse focuses the
informational boundary programmatically without adding it to the ordinary tab
order.

Every desktop day header shows a relative name (`Today`, `Tomorrow`, or the
weekday) with a quieter month-and-day label underneath. Its accessible name
continues to include weekday, month, day, and year.

During pointer or keyboard drag, the source remains the moving object and the
sortable list opens only an insertion gap at the projected before-or-after
position. The destination column may use a quiet one-pixel inset boundary and
low-contrast surface tint; it must not use the standard focus ring or visually
place the task before drop. Drop remains the only point that updates optimistic
application state and persists exact relative order.

Task rows use a labelled **Complete** action with a checkmark instead of a bare
checkbox. Completed rows expose **Reopen** with a reversal icon. The action
remains first in the row and keeps a 44 px effective target. Title and action
rows use the smallest spacing that preserves those targets and metadata
legibility.

## Consequences

- Planning across a week boundary no longer requires a navigation action.
- Every explicit desktop week entry has a stable compact Backlog -> Monday ->
  ... -> Sunday order. Initial and week-arrow entry uses an incomplete Backlog
  or Monday; Today recovery uses an incomplete Backlog or Today. Today remains
  selected when the current week is restored.
- The DOM, range query, pagination cursor, and drag snapshot stay bounded even
  though the perceived rail is continuous.
- Week navigation remains available as a coarse seven-day jump and for
  keyboard users who do not use horizontal scrolling.
- A user scanning later mounted weeks can open the matching Backlog at its week
  boundary without replacing the continuous rail or navigating away from the
  dates in view.
- Mouse users can traverse the rail from its board surface without adding a
  mode, while card drag, native scrollbars, focus, and mobile gestures keep
  distinct ownership.
- Weekly Backlog semantics, date-only storage, ownership, entitlement, browser
  and MCP task capabilities, and mobile navigation do not change.
- Continuous-range loading, scroll-anchor preservation, date labels, insertion
  feedback, labelled completion, reduced motion, and narrow-view regressions
  require automated coverage.
