# Task consolidation, backlog rollover, and completion history UX

- Status: Accepted implementation brief
- Reviewed: 2026-08-08
- Applies to: Planner and Tasks context menus, Weekly Backlog, and Day Timeline
- Extends: [task-context-menu-multi-select-ux.md](./task-context-menu-multi-select-ux.md),
  [task-checklists-ux.md](./task-checklists-ux.md),
  [weekly-backlog-ux.md](./weekly-backlog-ux.md), and
  [day-timeline-ux.md](./day-timeline-ux.md)

## Outcome and insertion points

Four related planning gaps are closed without adding a destination or a
recurring step:

1. a desktop user can select two or more tasks, open their existing context
   menu, name one new parent task, and convert the selected rows into that
   parent's one-level checklist;
2. an incomplete task left in an expired Weekly Backlog moves to the current
   saved-timezone week when rollover runs;
3. Planner and Tasks context menus can move a task directly to the current
   week's Backlog even while another week is visible; and
4. a completed planned-day task remains visible on that day's Timeline as a
   static derived block ending at its recorded completion time.

Grouping is an occasional cleanup action and adds one title-entry step only
after the user explicitly chooses it. Backlog rollover is automatic during the
existing profile rollover boundary. Current-week movement reuses the existing
Plan submenu. Completion history reuses the existing Timeline scale and adds no
completion step.

## Existing journey and regression surface

Modifier selection and Base UI context menus already work in Planner and
Tasks. Checklists already belong only to task details, expose progress on the
parent row, and are limited to 100 one-level items. Weekly Backlog is canonical
week-owned placement. Saved timezone already defines Today and daily rollover.
Timeline currently omits completed tasks and treats all rendered blocks as
editable planning blocks.

The adjacent regression surface is selection order and focus, single-task
context actions, title validation, checklist limits, Trash/Restore, recurrence,
offline state, ownership and exact versions, task ordering, current/next-week
labels, rollover idempotency, completed-day lists, Timeline overlap layout,
read-only state, mobile details, and browser/MCP parity.

## Current-product evidence

[Microsoft To Do](https://support.microsoft.com/en-US/ToDo/add-steps-importance-notes-tags-and-categories-to-your-tasks)
was revalidated on 2026-08-08. It keeps steps inside task details, commits a
step with Enter, and exposes completed/total progress on the parent.

[Things](https://culturedcode.com/things/support/articles/2803569/) was
revalidated on 2026-08-08. It converts pasted lines into an ordered, bounded
checklist, and its
[Move documentation](https://culturedcode.com/things/support/articles/9651894/)
applies one desktop operation to a multi-selection. Uredan adopts ordered,
bounded conversion and multi-selection, but requires one server-authoritative
transaction so a partial parent/checklist/Trash state cannot escape.

The accepted Uredan Backlog and Timeline research remains the closer evidence
for rollover and completion display: exclusive placement is preserved, and a
completion block remains estimate-derived rather than becoming measured time.

## Options and decisions

### Group selected tasks as a checklist

1. Copy titles and leave the original tasks. Rejected because it duplicates
   commitments and makes completion ambiguous.
2. Create the parent, append items, then Trash each original through separate
   browser calls. Rejected because retries or failures can leave a partial
   conversion.
3. Use one versioned application capability that creates the parent, inserts
   selected titles as checklist items in visible selection order, and moves the
   originals to Trash atomically. Chosen.

The context-menu item appears only for a selection of 2–100 active tasks.
Choosing it opens a small dialog with one required parent-title field and a
clear statement that the selected tasks will move to Trash. The new parent
inherits placement and List only when every source shares each value; otherwise
that independent dimension is unset. It is inserted at the first selected
task's position where inherited. Duration, priority, due, labels, reminders,
recurrence, and existing source checklists do not silently collapse into the
parent. Completed sources produce completed checklist items; active sources
produce active items. The returned parent opens in details so the result and
checklist are immediately inspectable.

The source tasks remain recoverable in Trash. Undo is not claimed because
restoring several source tasks and removing an already-edited parent would be
unsafe after the transaction. The dialog makes the recoverable consequence
explicit before submit.

### Weekly Backlog rollover and current-week movement

An incomplete active task with `backlog_week_start` before the current Monday
moves to the current Monday during the existing saved-timezone rollover
transaction. One or many missed weeks converge to the current week in one run;
the rollover count increases by the number of crossed week boundaries.
Completed and trashed tasks never roll. Repeated reads on the same local day are
idempotent.

**This week's backlog** is always available in the context Plan submenu unless
it is already the task's placement. Visible-week and next-week Backlog options
remain available when distinct. No new shortcut is assigned; `B` retains its
accepted next-week meaning.

### Completed Timeline block

A completed task still belongs to its canonical planned day. On that day's
Timeline, a task that already carries `planned_start_minutes` keeps that
scheduled slot: its static block begins at the fixed start and lasts
`planned_minutes`, wherever `completed_at` falls. Completing scheduled work
therefore never moves its block, and its accessible name states the scheduled
start instead of a completion time. Only a task with no fixed start is placed
from its completion: that block ends at `completed_at` expressed in the owner's
saved timezone and begins at that minute minus `planned_minutes`. An unset
duration uses the existing 30-minute visual fallback, and both forms are clipped
at local midnight. This is an estimate-shaped completion marker, not measured
actual time. It does not move the task to the completion date.

Completed blocks are muted, labelled **Completed**, and participate in overlap
lanes, but do not influence automatic placement of active tasks. They cannot be
dragged, resized, reset, or targeted by scheduling keyboard commands. Reopening
the task removes the historical block and returns it to normal planning.

## States and input contract

- **Desktop pointer and keyboard:** grouping is available through the existing
  fine-pointer context menu and Tasks Select fallback. The dialog autofocuses
  the title, Enter submits, Escape cancels, and close restores focus to the
  invoking row when it remains mounted.
- **Mobile/touch:** no long-press menu is added. Existing task details and
  explicit Tasks selection remain unchanged; completed Timeline blocks render
  in mobile Plan but are static.
- **Loading/empty:** grouping is unavailable without 2 loaded selected tasks.
  An empty Backlog still shows `0m`. Timeline empty guidance appears only when
  neither active nor completed blocks exist.
- **Disabled/read-only:** all three mutations are disabled. Completed Timeline
  history remains readable. The dialog cannot submit while saving.
- **Error/rollback:** the grouping transaction leaves all source tasks
  unchanged on failure and keeps the title for retry. Rollover commits all
  affected placements and change-log records together. Timeline projection is
  read-only derivation and needs no optimistic rollback.
- **Conflict:** grouping requires the exact current version of every source;
  any mismatch rejects the entire operation and asks for refresh.
- **Destructive:** sources move to recoverable Trash, never permanent delete.
  The dialog names the consequence and count before submit.
- **Focus/accessibility:** the group action announces the selected count;
  completed blocks expose title, completion label, end time, and estimated
  duration without button semantics or scheduling shortcuts. Color is not the
  only completion cue.
- **Reduced motion:** dialog and context-menu transitions keep the existing
  reduced-motion contract; Timeline history appears without a special
  animation.
- **Offline:** automatic backlog rollover remains server-owned. Grouping is
  disabled offline because the current replica does not support an atomic
  composite mutation. Completed blocks may render from cached `completed_at`.

## Data and capability contract

`tasks.group_as_checklist` is a versioned `tasks:write` capability shared by
browser and MCP. Input contains an idempotency key, new parent ID, title,
ordered source task IDs, and an exact version for every source. The server
derives owner, shared placement, shared organization, source titles and source
completion. Output returns the new parent, its checklist, and the trashed source
IDs. The capability never accepts owner IDs or client-authored checklist titles.

Backlog rollover changes no public mutation schema; it extends the existing
read-triggered rollover invariant. Completed Timeline history uses the existing
`completed_at` timestamp already present in task payloads and adds no database
column. Browser projections must retain that timestamp instead of reducing it
to a boolean.

## Checklist-grouping reliability repair (2026-08-09)

### User outcome and frequency

An occasional grouping attempt must create one inspectable parent checklist
instead of returning the generic retry error. The target user, selection entry
point, title step, submit action, success condition, and recoverable Trash
consequence remain exactly as accepted above.

### Existing journey and regression surface

The Planner and Tasks clients already share the bounded grouping dialog and the
versioned `tasks.group_as_checklist` capability. The current browser coverage
opens and cancels the dialog, while persistence coverage replaces the database
repositories with mocks; neither proves that a submitted route succeeds against
the checked-in PostgreSQL migration chain. The regression surface is therefore
the existing atomic parent/checklist/Trash transaction, inherited placement and
List ordering, exact source versions, idempotent replay, source-task recovery,
parent detail loading, and browser/MCP parity.

The accepted Uredan grouping research and its revalidated Microsoft To Do and
Things evidence still cover the exact interaction. This repair adds no workflow,
surface, control, or user decision, so additional competitor research would not
change the integration choice.

### Options and recommended integration

1. Add a second confirmation, retry step, or separate grouping surface. Rejected
   because it would make the standard flow slower without repairing the
   canonical capability.
2. Fall back to separate parent, checklist, and Trash browser requests. Rejected
   because partial completion would violate the recoverable atomic contract.
3. Repair the existing server-backed capability and prove the real route against
   disposable PostgreSQL while retaining the current client dialog and response
   semantics. Chosen as the least disruptive integration.

The standard flow remains select tasks -> Group as checklist -> enter or review
the parent title -> Create parent task. The step-count delta is zero. Entry,
Escape cancellation, title focus, focus return, loading copy, read-only/offline
disablement, conflict recovery, and the recoverable destructive disclosure do
not change.

### State, responsive, accessibility, and data contract

Desktop pointer and keyboard behavior, the explicit Tasks selection fallback,
375 px layout, touch treatment, focus, reduced motion, loading, disabled,
read-only, and offline states remain unchanged because the repair introduces no
UI change. Empty does not apply after the existing two-task gate. On error the
title remains available for retry and the transaction must leave every source
unchanged; on success the server-authoritative parent opens with the selected
titles in visible order and the originals are recoverable in Trash. Owner,
entitlement, exact-version, idempotency, and browser/MCP contracts remain
server-enforced and version-compatible.

### Verification plan

- Exercise the submitted browser route against the full disposable PostgreSQL
  migration chain and assert the returned parent, checklist order, source Trash
  state, and idempotent replay.
- Prove transaction rollback when any source conflicts and preserve the focused
  application, route, manifest, and MCP contract tests.
- Re-run the shared dialog interaction story plus Planner and Tasks selection,
  cancellation, error, successful parent-details, and Trash-recovery journeys
  at desktop and 375 px references where applicable.
- Run the repository format, architecture, MCP, lint, typecheck, database,
  relevant unit/integration/end-to-end, Storybook, and application-build gates.

## Completed scheduled-block retention (2026-09-01)

### User outcome and frequency

Completing a scheduled task is the most frequent Timeline action of the day.
The owner expects the block they deliberately placed to stay where they placed
it and simply become history. Before this change the block jumped to the
completion minute minus its duration, so a task scheduled for 14:00 that was
ticked at 14:12 redrew at 13:42, and one finished early moved hours away from
its plan. The day's shape stopped matching the day the owner planned.

### Existing journey and regression surface

Plan mode, the Timeline block surface, muting, overlap lanes, reopening, and
the ADR 0036 move/resize correction are unchanged. The regression surface is
completed-block placement and its accessible name, the derived placement of
tasks that were never scheduled, midnight clipping, completed-rail restacking
after a reorder, and active automatic placement, which completed blocks still
never influence.

### Current pattern evidence

The accepted Uredan Timeline research and [ADR 0022](../adr/0022-day-timeline-planning.md)
already establish that `planned_start_minutes` is explicit owner intent that
automatic arrangement may never override, and that a completion block is
estimate-derived rather than measured time. Honoring that fixed start after
completion applies the accepted rule instead of introducing a new interaction,
so external re-research would not change the decision. ADR 0022 also already
carved out the exact case where a corrected block ends at
`planned_start_minutes + planned_minutes`; this change makes that the rule for
every scheduled task rather than only for a coincidental match.

### Options and rejected alternatives

1. Keep the completion-derived start for every completed task. Rejected because
   it silently discards the owner's placement and is the reported defect.
2. Keep the scheduled start but stretch the block to `completed_at`. Rejected
   because the span would become a measured-time claim ADR 0022 excludes, and a
   task completed before its scheduled start has no forward span at all.
3. Persist a completion correction that rewrites `planned_start_minutes` on
   every completion. Rejected because completion is not a scheduling edit; it
   would add writes, conflicts, and offline replay to a read-only projection.
4. **Chosen:** keep the derivation read-only and prefer the fixed start. A
   scheduled task's block is `planned_start_minutes` for `planned_minutes`; a
   task with no fixed start keeps the existing `completed_at`-derived block.

### State, responsive, accessibility, and data contract

- No schema, capability, MCP, or write-path change: placement stays a read-only
  projection over fields the task already carries, so offline replicas,
  optimistic completion, and rollback behave exactly as before.
- Desktop and 375 px mobile Plan, muting, overlap lanes, read-only and pending
  states, reduced motion, and pointer/keyboard correction are unchanged.
- The accessible name of a retained scheduled block reads "completed, scheduled
  at HH:MM" so the block never announces a completion time it does not record.
  A block still placed from `completed_at` keeps "completed at HH:MM".
- The visible block label continues to read `HH:MM–HH:MM · Completed` for the
  span actually drawn.
- A retained slot is clipped at local midnight like a derived one, and reopening
  returns the task to ordinary planning at the same fixed start.

### Verification plan

- Unit-test retention for tasks completed early and late, the unchanged derived
  placement without a fixed start, and midnight clipping of a retained slot.
- Add Storybook coverage for a completed scheduled block, its accessible name,
  and its visible span next to the existing derived-history story.
- Re-run the completed-rail reorder end-to-end journey, which restacks completed
  Timeline times, and the scheduled-ordering and drag journeys around it.

## Whole-journey verification

- Unit-test grouping validation, exact version maps, shared/mixed placement and
  List inheritance, selected order, completed items, 100-item limit, complete
  rollback, idempotent replay, ownership, and Trash readback.
- Add application/manifest/MCP contract tests and a browser route test for the
  grouping capability.
- End-to-end test Planner and Tasks multi-selection, dialog focus/cancel/error,
  successful parent details/checklist, source removal, and Trash recovery.
- Integration-test Backlog rollover across one and several weeks, completed and
  trashed exclusions, saved-timezone Monday boundary, count, sync changes, and
  same-day idempotency.
- Test context-menu current-week behavior while current, past, and future weeks
  are visible, plus the unchanged next-week `B` shortcut.
- Unit/Storybook/end-to-end test completed Timeline placement, midnight clip,
  fallback duration, overlaps, static semantics, reopening, read-only, 375 px,
  and unchanged active dragging/resizing.
- Run format, architecture, MCP, lint, typecheck, database checks, relevant
  unit/integration/e2e tests, Storybook accessibility, and application build.
