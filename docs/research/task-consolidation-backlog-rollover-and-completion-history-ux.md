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
Timeline, its static block ends at `completed_at` expressed in the owner's saved
timezone and begins at that minute minus `planned_minutes`; an unset duration
uses the existing 30-minute visual fallback. The start is clipped at local
midnight. This is an estimate-shaped completion marker, not measured actual
time. It does not move the task to the completion date.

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
