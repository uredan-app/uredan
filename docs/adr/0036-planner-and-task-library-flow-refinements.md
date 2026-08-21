# ADR 0036: Planner and task-library flow refinements

- Status: Accepted
- Date: 2026-08-19
- Amended: 2026-08-20 (completed Timeline correction)
- Partially superseded by:
  [ADR 0039](./0039-custom-label-icons-and-expanded-icon-presets.md)
- Partially supersedes:
  [ADR 0017](./0017-task-property-inputs-and-calendar-layout.md),
  [ADR 0020](./0020-card-surface-task-movement-and-translucent-planner-chrome.md),
  [ADR 0026](./0026-list-scoped-task-labels.md),
  [ADR 0028](./0028-task-library-action-and-list-identity-refinements.md), and
  [ADR 0029](./0029-tasks-direct-manipulation-and-bulk-placement.md)
- Related:
  [ADR 0010](./0010-local-first-offline-sync.md),
  [ADR 0012](./0012-mcp-first-application-access.md), and
  [ADR 0034](./0034-canonical-checklist-tasks-and-expandable-cards.md)

## Context

Planner and Tasks now have the canonical placement, List, label, duration,
checklist, timeline, and local-replica boundaries needed for ordinary daily
use. Several small differences still make the same task feel less direct on
mobile or outside a day column: committed native time input waits for blur,
Braindump count is mobile-only, Planner date navigation is not restorable,
calendar loading copy shifts task content, and non-Planner cards omit their
planned date. Braindump and Backlog also lack the one-shot sorting already
available for a day.

The user supplied the explicit product decision to correct those differences,
replace the fixed two-field duration editor with one permissive text input,
split an estimated task into two adjacent tasks, reorder completed work in
Plan, reorder a selected List without moving tasks across days, give labels
recognition icons, and allow a private custom image for a user List. The last
three points revise accepted ordering and bounded-icon rules and therefore need
an explicit decision before implementation.

The supporting interaction and regression evidence is recorded in
[Planner and task-library flow refinements UX](../research/planner-task-library-flow-refinements-ux.md).

## Decision

Keep the standard Planner and Tasks journeys and correct their existing entry
points without adding a destination, recurring step, or standard-flow modal.
Desktop Braindump receives the same count badge as mobile. Mobile application
navigation stacks each label below its icon. Every mobile day-selector cell
centres its date and planned-time summary in both selected and unselected
states. Calendar loading and refresh status remains announced but never
participates in task-list or timeline layout.

A committed native scheduled-time change saves immediately. Blur remains a
fallback for typed desktop input, and revision guards prevent a late request
from replacing a newer value. Planner stores the selected day in the `date`
query parameter. The first move away from the current history entry pushes one
dated entry; subsequent day moves replace it. Browser Back therefore returns
to the original day without replaying every intermediate date. Direct dated
URLs and Back/Forward restore the same day and visible range.

Braindump and each weekly Backlog expose the existing one-shot Planner sort
menu. Sort choices receive leading Lucide icons and retain their visible names.
Sorting loads the complete destination before writing its exact order and uses
the existing atomic Planner reorder capability. It does not create a persistent
auto-sort mode.

The duration control uses one labelled text input. It accepts plain minutes,
hour/minute forms such as `1h30`, separated forms such as `1 30`, and the
existing quick choices, now including five minutes. The shared parser produces
an integer from 1 through 1,440 minutes or a visible validation error. Task
details and cards reuse that control. When a canonical parent has linked
checklist tasks whose estimated-duration sum is positive and differs from the
parent estimate, the card header shows the labelled checklist total beside the
parent timing metadata. Equal and zero totals remain quiet.

Add the versioned `tasks.split_duration` capability. From task details, a
labelled anchored surface asks for the new task estimate and the remaining
original estimate. Changing the new estimate proposes `original - new` without
locking that field; one action restores the original estimate as a fallback.
The owner-scoped transaction validates the source version and positive
durations, updates the original, creates one active adjacent task carrying the
source's editable content and organization/placement metadata, and returns both
authoritative records. It clears completion, recurrence, reminder, calendar
origin, rollover, attachment history, and checklist membership from the new task.
When the source has a fixed start, the new task starts after the confirmed
remaining duration when that still falls on the same day. It copies global and
List-scoped label assignments. A failed transaction
creates neither a partial copy nor a partial duration update. Browser and MCP
adapters share the contract.

Plan includes completed tasks in its reorderable task rail. Completion remains
visually explicit, and rail reordering changes only the selected day's
canonical order. A completed Timeline block also supports the existing direct
move and duration-resize gestures plus their keyboard equivalents so an owner
can correct an inaccurate completion record. One versioned owner-scoped
capability atomically stores the corrected fixed start, planned duration, and
completion instant on the task's existing planned local day. The completion
instant is the corrected start plus duration in the owner's saved timezone;
the block cannot be moved or extended beyond that local day. This is an
explicit history correction, not automatic rescheduling, tracked time, a timer,
or a second actual-duration field. A completed block has no reset-to-automatic
action; reopening restores the corrected fixed start and duration to ordinary
active planning. Calendar blocks remain distinct, and the existing red
current-time rule remains the timeline authority.

The unfiltered active result for one selected user List becomes manually
reorderable through named card actions and the versioned
`tasks.reorder_in_list` capability. The
transaction writes the exact organization order and, for tasks that already
share a planned day, reassigns only those List tasks' existing Planner sort
slots in their new relative order. Tasks from another List retain their sort
keys. It never changes `planned_date`,
`backlog_week_start`, List membership, completion, due data, or hidden filtered
results. Search, filters, saved views, Smart Views, labels, Trash, and incomplete
cursor results remain non-draggable. Keyboard Move up/down commands call the
same capability. Browser and MCP adapters share the contract.

All non-Planner task cards with a planned date show a compact labelled date
control before scheduled time and duration. Activating it opens the existing
day picker; it changes execution placement only and does not change due data.
Planner cards omit it because the day column already supplies that context.

Retain the curated List icon preset and add a nullable private custom-image
override through dedicated versioned read/write capabilities. The browser accepts PNG, JPEG, or WebP up
to 128 KiB and 512 by 512 pixels, rejects SVG and animated or malformed input,
and uploads only after server-validated authentication. A dedicated owned
record stores the validated content, media type, byte size, and update time;
an authenticated private route returns the image bytes at a List-version-keyed
URL, so a replaced image is never served from cache. List reads report whether
an owned icon exists, and only a List that has one is rendered from that route:
a standard List icon must never depend on a failed image request. Replacing or
removing an image updates only that owned record, and account deletion cascades
to it.
Existing v1-v3 List contracts remain strict and unchanged.
Custom images are recognition only: visible List names, focus, selection,
contrast, and fallback glyphs remain required.

Add a bounded nullable Lucide icon to global and List-scoped labels through
versioned label contracts and an expand-only column. Existing label contracts
remain strict. Labels keep visible names and their current optional color; an
icon never carries lifecycle, priority, status, or destructive meaning. The
same icon is rendered in every picker, task metadata surface, and management
surface.

Persist the latest successful active List, global-label, and List-label catalog
in the owner-bound local task replica. Planner and Tasks read it before remote
refresh, so previously loaded List-scoped labels remain usable for display and
selection during slow or offline startup. Server refresh replaces the cached
catalog atomically. Global label mutations keep their accepted durable offline
path. Canonical List-label and icon mutations remain disabled offline unless a
later ADR adds conflict semantics; cached metadata never grants entitlement or
ownership.

Dragging a Planner card collapses its source layout slot and does not leave a
ghost at the origin. The active insertion target takes the measured height of
the dragged card rather than a fixed approximation. The lifted card remains
visible, pointer and keyboard cancellation restore the exact source order, and
reduced-motion behavior stays direct rather than decorative.

## Consequences

- Frequent time, date, duration, sorting, and navigation edits lose extra taps
  without adding persistent chrome or a new destination.
- Direct URLs preserve the selected Planner day while the history stack remains
  bounded to one dated navigation entry per visit.
- Task splitting and List-view reordering add owner-scoped transactional
  capabilities and matching browser/MCP tools instead of browser-only
  compositions.
- Completed Timeline correction adds one browser/MCP capability and reuses the
  existing task columns; no migration or second time-tracking model is needed.
- `task_labels` gains nullable icon metadata. Private List images require an
  additive owned content table and authenticated read/write capabilities; old
  List contracts receive their exact prior shapes.
- The local replica stores only the current owner's bounded metadata catalog.
  Sign-out and owner changes clear it through the existing replica boundary.
- Source-free drag layout supersedes the prior quiet source-ghost rule. Focus,
  announcements, keyboard movement, rollback, and exact destination ordering
  remain required.
