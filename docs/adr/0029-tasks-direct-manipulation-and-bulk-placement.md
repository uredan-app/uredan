# ADR 0029: Tasks direct manipulation and bulk placement

- Status: Accepted
- Date: 2026-08-10
- Amended: 2026-08-25 (grouped-child placement transfer)
- Partially supersedes:
  [ADR 0013](./0013-personal-task-system-and-navigation.md),
  [ADR 0014](./0014-advanced-personal-task-workflows.md),
  [ADR 0020](./0020-card-surface-task-movement-and-translucent-planner-chrome.md),
  and [ADR 0028](./0028-task-library-action-and-list-identity-refinements.md)

## Context

The Tasks header places Filters after the action cluster even though the
cluster's ellipsis is intended to be the final control. Filters and More use
outlined treatments that overstate quiet, self-evident icon actions. Active
task rows repeat a Trash shortcut beside every card. Lists can be reordered
only through commands, labels have no canonical order, and a single-task
context menu exposes fewer property actions than the selected-task menu.

Planner already supports canonical multi-selection and atomic affected-list
reordering, but selected cards are deliberately excluded from drag. The user
supplied the explicit decision to enable selected-task movement as one group,
add sidebar drag ordering for Lists and labels, simplify the action hierarchy,
and extend the canvas above and below browser chrome. These changes relocate
an existing destructive shortcut, add persistent label ordering, and revise a
primary drag contract, so they require an accepted decision under ADR 0007.

## Decision

Render Tasks result actions in this order: direct view and selection actions,
icon-only **Filters**, and a final icon-only **More task view actions** menu.
Filters and More use borderless ghost styling with the shared focus ring,
accessible name, hover title, and 32 px desktop geometry. Expanded Filters uses
the selected semantic surface and its accessible name includes the number of
active criteria. The overflow remains the only header location for Import and
selected-view maintenance.

Remove the separate Move to Trash button from every active Tasks result row.
Recoverable Move to Trash remains in task details and retains Undo. Trash rows
retain Restore and permanent deletion with the accepted named confirmation.

On desktop, active user Lists and global labels are directly reorderable by
dragging their named sidebar row. The drop target communicates position without
a persistent grip. The selected List or label overflow also exposes Move up and
Move down as keyboard, no-pointer, and recovery alternatives. Mobile keeps the
labelled view selector and does not depend on drag.

Add nullable `sort_key` to `task_labels` through an expand-only migration. It
applies to global and List-scoped label rows, while this initial UI reorders
only the active global labels displayed in Tasks navigation. Existing null
rows keep a deterministic normalized-name, then ID fallback; no migration
backfill is allowed. A reorder locks the owner, validates the exact active
global-label set and every expected version, writes spaced positive sort keys,
and increments each affected label version in one transaction.

Keep the strict existing label read and mutation schemas unchanged. Add the
versioned provider-neutral `labels.reorder` capability and matching browser and
MCP adapters. Its input contains the exact ordered label IDs and exact version
record; its output contains the existing strict label objects in the requested
canonical order. Storage coordinates are not exposed as user data.

Single-task context menus expose the existing List, Label, Priority, Plan, and
Due date nested submenus also used by multi-selection. Open details and
Duplicate remain single-only; Group as checklist remains multi-only. Every
mutation continues through the existing owner-scoped capability and preserves
read-only, offline, rollback, and focus behavior.

The browser uses the versioned `tasks.group_as_checklist_v3` capability for
**Group as checklist**. It preserves each selected task as a canonical linked
child instead of replacing it with a title-only row and moving it to Trash. It
also clears each selected child's execution placement in the same owner
transaction, while a shared selected placement transfers to the new parent.
The earlier capabilities remain available to existing clients with their
original recoverable-Trash or placement-preserving semantics. The standard
selection, title, submit, error, and focus steps are unchanged; the dialog
describes that the selected tasks move inside the parent and keep their task
details.

Below 768 px, the visible task-card ellipsis opens the same applicable
single-task action composition through an anchored Base UI menu. It includes
the single-task root actions and List, Label, Priority, applicable Status, Plan,
and Due date submenus while omitting multi-selection-only actions. This replaces
the placement-only ellipsis popover, so planning becomes ellipsis, Plan, then
destination. Mobile does not enable long-press context menus or modifier
selection.

When Tasks selection mode is active, expose **Select all filtered tasks**.
Unlike the desktop modifier shortcut's visible-row selection, this explicit
command resolves every cursor page for the exact current view, search, filter,
saved-view, and sort query, up to a 10,000-task safety ceiling. Keep
the current task stack mounted while resolving it; success selects the complete
canonical result in query order, while failure preserves the prior selection
and reports that nothing new was selected.

The desktop Tasks Braindump uses the same compact List property control as
other writable task cards. An unset List may stay quiet at fine-pointer rest
and appears on card hover or keyboard focus; touch layouts keep their existing
visible property access. Changing a task property merges the authoritative
record into its existing position. Adding a new task places it at the
query-defined insertion point and removing one closes the gap, but replica
bootstrap, background refresh, mutation acknowledgement, and pagination never
reorder surviving task IDs.

A selected Planner set is one ordered drag payload. Dragging any selected card
or using its card-sized keyboard Move control moves every selected canonical
task as one contiguous block, preserving relative visible order. The drop may
reorder within Braindump, Backlog, or a day, or change execution placement
across those destinations. Persist the complete affected source and destination
lists through the existing atomic planner reorder capability. A conflict rolls
back the complete selected move. Exact Timeline scheduling remains single-task
only because assigning multiple tasks the same start is ambiguous.

The app retains `viewport-fit=cover` and safe-area padding on interactive
content. Installed iOS uses the translucent status-bar mode so the neutral or
ambient app canvas paints above and below browser chrome while headers, bottom
navigation, dialogs, and controls remain inside `env(safe-area-inset-*)`.

## Consequences

- Header scan order and keyboard order match, and quiet actions no longer look
  like primary outlined controls.
- List and label order can be manipulated directly without making drag the only
  available path.
- Label ordering adds one nullable column and one browser/MCP capability but
  does not break strict existing label clients.
- A multi-selection can be positioned like one block without partial moves or
  changes to List, due, label, priority, completion, or ownership data.
- Explicit filtered selection can cover unloaded result pages without changing
  the underlying query or replacing already rendered content.
- Braindump List assignment gains card-level parity, and task order remains
  stable across local and server reconciliation.
- Task rows become quieter while recoverable and irreversible deletion
  boundaries remain unchanged.
- Edge-to-edge canvas treatment expands presentation only; safe-area ownership,
  authentication, billing, task data, and native packaging scope do not change.
- The detailed state and regression contract is recorded in
  [Tasks direct manipulation and bulk placement UX](../research/tasks-direct-manipulation-and-bulk-placement-ux.md).
