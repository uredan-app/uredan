# ADR 0019: Exclusive Braindump and planner placement

- Status: Accepted
- Date: 2026-08-01
- Amended: 2026-08-05 (desktop visibility control)
- Partially supersedes:
  [ADR 0013](./0013-personal-task-system-and-navigation.md) and
  [ADR 0016](./0016-continuous-desktop-planner.md)

## Context

ADR 0013 made Lists and execution placement independent, but also used
`list_id = null` as permanent Braindump membership. An unlisted task planned
for a day or weekly Backlog therefore appeared in both Braindump and its
planner destination. That duplicate projection makes planning feel like a copy
instead of a move and leaves the capture queue populated with already planned
work.

The placement model already supports exactly one planned day, one weekly
Backlog, or neither. The application-level Braindump query already identifies
the third state without changing task ownership, List assignment, deadline, or
lifecycle. The browser can therefore make the three planner destinations
exclusive without a database migration or a new capability.

## Decision

Inside Planner, a task appears in exactly one execution destination:

- **Braindump** when both `planned_date` and `backlog_week_start` are null;
- the applicable **weekly Backlog** when `backlog_week_start` is set; or
- the applicable **day** when `planned_date` is set.

Braindump is the capture and no-placement queue, not permanent organization
membership. Planning a task into Backlog or a day removes its Braindump view.
Moving a task from Backlog or a day into Braindump clears its execution
placement. Both directions preserve `list_id`, due fields, priority, duration,
notes, completion, recurrence, reminders, labels, and ownership.

Lists remain an independent organization axis. An unplanned task may appear
in both its List and Braindump; a planned task may appear in both its List and
its planner destination. `list_id = null` continues to mean no user-managed
List, but it no longer creates an additional Braindump projection for planned
work.

On desktop, Braindump remains visible as the same bounded left-rail task
surface on both primary authenticated work destinations: Planner and Tasks.
Tasks keeps its local task-library navigation beside that rail. This is a
second projection of the same canonical no-placement tasks, not a second
organization or storage model. Account, billing, import, authentication, and
other administration-only routes do not add the work rail. Mobile keeps the
dedicated Braindump destination because a simultaneous rail would compress the
selected Planner or Tasks view.

The authenticated header identity is the persistent desktop visibility control
for that rail on Planner and Tasks. It keeps the Uredan mark unchanged and adds
an adjacent Inbox glyph plus an explicit accessible expanded state. Collapsing
removes the complete rail column and preserves that presentation preference
between the two work destinations; the panel's own Close action returns focus
to the header control. This presentation state does not change task data,
mobile navigation, or administration-only routes.

Pointer, touch-hold, and keyboard dragging use the same server-authoritative
planning reorder for Braindump, weekly Backlog, and day destinations. Hover
shows only the insertion gap, persistence happens on drop, failure rolls back
only that move, and the changed destination plus a polite status announcement
confirm success. Successful placement moves do not create a persistent
notification or Undo action; a user can reverse one through the same placement
picker or drag command. The existing placement picker remains the non-drag
alternative. Trash keeps its separate immediate Undo contract.

## Consequences

- Planning visibly removes work from the capture queue instead of duplicating
  it.
- Dragging from a planner column to Braindump is a valid placement move rather
  than an organization reorder or rejected cross-dimension drop.
- Organization order remains relevant to unplanned Braindump work; planner
  placement order remains relevant to Backlog and day work.
- Desktop capture remains available while a user plans or searches the task
  library, without adding a top-level destination or changing mobile
  navigation.
- Existing task placement browser and MCP contracts remain unchanged because
  all three destinations already map to canonical placement values.
- No schema, migration, ownership, entitlement, billing, or task-copy behavior
  changes.
- The focused interaction and regression contract is recorded in
  [Exclusive Braindump placement UX](../research/exclusive-braindump-placement-ux.md).
