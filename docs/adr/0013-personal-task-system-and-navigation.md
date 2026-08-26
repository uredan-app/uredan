# ADR 0013: Personal task system and authenticated navigation

- Status: Accepted
- Date: 2026-07-29
- Amended: 2026-08-02, 2026-08-07, 2026-08-09
- Partially superseded by:
  [ADR 0014](./0014-advanced-personal-task-workflows.md),
  [ADR 0016](./0016-continuous-desktop-planner.md),
  [ADR 0017](./0017-expanded-completion-and-inline-task-properties.md),
  [ADR 0018](./0018-task-details-dialog-and-braindump-disclosure.md),
  [ADR 0019](./0019-exclusive-braindump-placement.md), and
  [ADR 0027](./0027-read-only-calendar-integrations.md), and
  [ADR 0028](./0028-task-library-action-and-list-identity-refinements.md), and
  [ADR 0029](./0029-tasks-direct-manipulation-and-bulk-placement.md), and
  [ADR 0046](./0046-list-hierarchy.md)

## Context

Uredan began with a day-first planner, an unscheduled Braindump, and a
week-scoped Backlog. The implemented placement model treats a task as planned
for one day, held in one weekly Backlog, or in neither placement. The current
interface calls the third case Braindump.

The next personal-task-system work adds user-managed Lists, independent due
dates, smart views, search and filtering, completed-task review, recoverable
deletion, and capture from anywhere in the authenticated app. Treating
Braindump as an execution placement would make a planned task disappear as
soon as it was assigned to a day, while treating Lists as another placement
would prevent organized work from appearing in the planner. The same task can
also qualify for more than one smart view.

These capabilities need a coherent task model and one discoverable library.
They also add a top-level authenticated destination and change the meaning of
the existing global add control, so they require an explicit product decision
under [ADR 0007](./0007-ux-safe-feature-integration.md).

## Decision

### Separate task axes

A task has independent organization, execution, deadline, and lifecycle axes:

- **Organization:** nullable `list_id`. A task with no List belongs to
  **Braindump**. A task belongs to at most one user-managed List. Lists are
  one level deep; projects, nested folders, tags, and team ownership are not
  introduced.
- **Execution placement:** exactly one of `planned_date`,
  `backlog_week_start`, or neither. A planned date commits the task to a day.
  A Backlog week records rough intent for that Monday–Sunday week. Neither
  means no execution commitment.
- **Deadline:** optional `due_date` and optional `due_time`. Deadline never
  assigns a List, plans a day, or moves a task into a weekly Backlog.
- **Lifecycle:** active, completed, or in Trash. Completion does not erase
  organization, placement, deadline, priority, duration, or notes.

Organization and execution placement are deliberately independent. An
unlisted task planned for Tuesday appears in both Tuesday and Braindump. A
task in a List can also appear in a day, weekly Backlog, or smart view. Moving
between a day, Backlog, and no placement preserves List membership and due
fields. Assigning or removing a List preserves execution placement and due
fields.

All appearances are projections of one owner-scoped task record, never copied
tasks. A mutation through any projection updates every visible appearance
from the same server-authoritative result.

### Legacy organization normalization

`task_organization` is an additive projection. In accordance with ADR 0009,
its migration performs no data backfill. For a legacy task with no matching
owner-scoped organization row, every application query interprets the
canonical organization as `listId = null` and the organization order as the
task's existing `sort_key`. For issue #38, “backfill existing tasks as
unassigned” means this logical normalization, not migration DML.

The task remains in Braindump while its planned day, due state, reminder,
completion state, and prior order remain unchanged; a missing row never
implies or creates an Inbox or default List. New task-system creation writes
the organization row. The first owner-scoped List assignment or organization
reorder of a legacy task materializes or updates that row transactionally and
advances the task version.

Any future eager physical backfill, non-null invariant, or existing-table
index requires a separately accepted online-transition ADR and must not be
added to the automatic expand-only migration.

### Authenticated information architecture

Use one authenticated shell with these primary destinations:

- **Planner** remains the primary execution view. It keeps the visible week's
  Backlog before Monday, daily columns, and the desktop Braindump rail.
- **Tasks** is the task library. It contains Today, Upcoming, All, Important,
  Overdue, and Completed smart views; active and archived Lists; search,
  filters, and sorting; and a secondary Trash destination.
- **Braindump** remains an immediate mobile destination and the pinned desktop
  planner rail. It is not renamed Inbox.
- **Account** keeps profile, timezone, entitlement, and billing controls.

Desktop adds one **Tasks** link to the light authenticated header. It does not
add a permanent planner sidebar or a second rail. Within `/tasks`, a local
sidebar switches among smart views and Lists. Mobile bottom navigation keeps
the fixed order **Braindump**, **Planner**, **Tasks** on every destination and
visibly marks the active item as the current page. This puts immediate capture
first without changing Planner as the default `/planner` view. **Account**
remains in the authenticated header and is not duplicated in bottom
navigation. `/tasks` replaces the sidebar with a compact labelled view
selector.

Within the mobile Planner, Weekly Backlog remains week-scoped but uses a fixed
control beside an independently scrollable Monday-Sunday rail. The selected
date is brought into view on initial entry and after date navigation. This
keeps both the current planning day and Backlog directly reachable without
turning Backlog into a primary destination.

Smart views, individual Lists, Archived Lists, search, and Trash are not
additional primary-navigation items. Their selected view, query, filters,
sort, and pagination cursor are URL-addressable where applicable so browser
Back and shared links restore task-library context.

Search, filter, and sort controls are secondary Tasks chrome. Keep them
collapsed by default behind one labelled filter disclosure beside the local
Tasks actions. A URL with an active search, filter, or non-default sort opens
the disclosure automatically so restored or shared criteria are never hidden.
Every compact select trigger names both its criterion and current value, such
as **Priority: Any**, instead of exposing an ambiguous raw value.

### Task-library behavior

Today includes each incomplete task that is overdue, due today, or planned
today exactly once. When a task satisfies several rules, display it under the
first matching group in this order: Overdue, Due today, Planned today.
Upcoming contains incomplete tasks with a future due or planned date, ordered
by their next relevant date. All contains every active task, Important
contains incomplete high-priority tasks, Overdue contains incomplete tasks
whose due date is before Today, and Completed contains completed tasks ordered
most recently completed first.

Completed work is collapsed by default inside each planner day and weekly
Backlog. Its count remains visible, completed minutes are excluded from
remaining totals, and expanding the disclosure keeps completion and reopening
available. The dedicated Completed view remains the full review surface.

List creation and renaming are inline. Reordering uses the existing pointer,
touch, and keyboard movement contract. Archiving a List is reversible and
keeps its tasks assigned. Its tasks still qualify for date- and
priority-derived smart views; only the List moves out of active List
navigation and assignment choices. Removing a non-empty List requires a named
confirmation and returns its tasks to Braindump without changing their
execution placement or due fields. Batch List assignment is available through
an explicit selection mode rather than persistent row checkboxes.

Search matches task titles and notes. Filters, sorting, and cursor pagination
live in Tasks and do not add controls to every planner column. Manual order is
available only in views with one stable destination order; computed smart
views use deterministic date and task tie-breakers.

### Capture, deletion, and projection focus

Contextual day, weekly Backlog, List, and Braindump composers remain inline
and inherit their visible destination.

The authenticated shell's desktop **New task** control, the `Q` shortcut, and
the persistent mobile add action open one non-modal Quick Add surface from any
authenticated route. `Q` is app-global, not an operating-system shortcut, and
does nothing while an editable control, dialog, popover, or menu has focus.
Quick Add always defaults to Braindump with no execution placement. Optional
List, planned date, due date/time, priority, and duration fields are
progressively disclosed. It does not infer a destination from the page behind
it.

Ordinary delete means **Move to Trash**. It commits directly, removes every
visible projection, and offers immediate Undo. Restoring from Trash is direct
and returns the task to its stored organization and placement. Only permanent
deletion is irreversible and requires one confirmation that names the task.
The initial Trash has no timed purge: tasks remain until the user permanently
deletes them or account deletion removes all owned data. A future automatic
retention policy requires a superseding product and recovery decision.

Focus belongs to a rendered view instance, identified by the task and its
projection, not merely to the canonical task ID. After a mutation, focus stays
on that instance when it remains eligible. If it disappears, focus moves to
the next row, previous row, or that view's add control, in that order. It must
not jump to another appearance of the same task elsewhere on screen. Undo
restores the source view instance and exact local order when that projection
supports manual ordering.

### Authority and parity

The server derives the owner from the validated session, validates every
independent field and transition, and applies an explicit owner predicate to
every query. Date-only values continue to use `YYYY-MM-DD` and the saved IANA
timezone. Client optimism is a presentation layer; a failed mutation restores
only its own optimistic layer and cannot overwrite newer work.

Task-system capabilities must be represented at the provider-neutral
application boundary defined by
[ADR 0012](./0012-mcp-first-application-access.md). Lists, placement, deadlines,
completion, search, Trash, and Quick Add must not exist only as
browser-specific behavior.

## Consequences

- Uredan expands beyond the original planner-only MVP with one accepted Tasks
  destination while preserving the day-first Planner as the default surface.
- Weekly Backlog keeps its planner placement and week scope. On mobile it is
  separated from weekday scrolling so it remains reachable from every selected
  day. It is no longer used to infer Braindump or List membership.
- Planner, Braindump, Lists, and smart views may show the same task
  simultaneously, so query, optimistic-state, accessibility, and focus logic
  must be projection-aware.
- Lists, due fields, Trash state, and any task mutation idempotency data require
  additive, backward-compatible migrations and owner-scoped indexes.
- The focused UX briefs for the library, due dates, and Quick Add govern their
  implementation:
  [task library](../research/task-library-ux.md),
  [due dates](../research/due-date-ux.md), and
  [global Quick Add](../research/global-quick-add-ux.md).
- Calendar integrations, recurrence, subtasks, nested projects, tags, teams,
  AI, voice capture, and native or operating-system global capture remain out
  of scope under this decision. ADR 0014 later accepts a bounded exception for
  recurrence, one-level checklist items, flat labels, reminders, file import,
  and browser/PWA offline Quick Add while preserving the other exclusions.
  ADR 0027 later accepts a bounded read-only external calendar-event overlay
  with Google Calendar as the first provider while preserving the remaining
  calendar and automation exclusions.
