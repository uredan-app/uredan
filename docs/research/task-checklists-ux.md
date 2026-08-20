# Task checklists UX impact

Status: implementation gate

Reviewed: 2026-07-29

Superseded for current child-task and capture behavior by
[ADR 0034](../adr/0034-canonical-checklist-tasks-and-expandable-cards.md) and the
2026-08-20 direct-capture follow-up in
[Checklist task cards UX](./checklist-task-cards-ux.md).

Decision: [ADR 0014](../adr/0014-advanced-personal-task-workflows.md)

## User outcome and frequency

The user can keep a short sequence of concrete steps inside one task without
creating a project hierarchy or crowding the planner. Adding or reordering
items is occasional; checking an item while working is frequent.

Entry is a **Checklist** section in the existing task inspector or mobile
details view. Success means items can be added, completed, reordered, renamed,
or removed with predictable keyboard and touch behavior, while the parent task
remains the only object in Lists, Planner, search results, and smart views.

## Existing journey and regression surface

Uredan task details currently edit title, notes, planned minutes, priority, List,
execution placement, and due information as independent fields. Task rows are
compact, completion is direct, and the planner avoids nested content. There is
no child-item schema, progress count, item ordering, or recurrence reset rule.

The parent completion control must stay a one-action standard flow. Adjacent
regressions include inspector height and autosave, task-row density, parent
completion/reopen, recurrence templates, search, import, Trash, duplicate
projections, touch drag, keyboard focus, read-only entitlement, and optimistic
rollback.

The current inspector, task row, ordering, focus, and mobile-detail patterns
were inspected in accepted guidance and repository tests. A live checklist
surface does not exist; it needs new shared-component stories and end-to-end
coverage at 375 px.

## Current pattern evidence

[Microsoft To Do's steps guide](https://support.microsoft.com/en-US/ToDo/add-steps-importance-notes-tags-and-categories-to-your-tasks)
was reviewed on 2026-07-29. It adds steps from task details, commits with
Enter, and shows completed/total progress beneath the parent task.

[Things' checklist feature guide](https://culturedcode.com/things/features/)
was reviewed on 2026-07-29. It treats checklists as a lighter alternative to a
project and progressively hides the field until needed.
[Things' gesture guide](https://culturedcode.com/things/support/articles/2803582/)
documents direct completion, deletion, and grip-based reorder, while its
[external-content guide](https://culturedcode.com/things/support/articles/2803569/)
converts pasted lines into checklist rows with a bounded item limit.

Uredan adopts direct one-level items, progress metadata, multiline paste, and
dedicated reorder handles. It does not adopt subtasks with their own dates,
notes, Lists, reminders, or nested hierarchy.

## Options and rejected alternatives

1. **Use Markdown checkboxes in Notes.** Rejected because state, ordering,
   accessibility, recurrence reset, import, and MCP parity would depend on
   parsing free text.
2. **Implement full subtasks.** Rejected because independently schedulable
   children create hierarchy, projections, counts, and navigation outside the
   accepted product scope.
3. **Expand checklist items in every planner row.** Rejected because dense days
   would become variable-height nested lists and touch targets would conflict
   with task completion.
4. **Keep a one-level checklist in details and show only progress on rows.**
   Selected. It preserves planner anatomy and makes working steps accessible.

## Recommended integration and before/after steps

The inspector adds **Checklist** below Notes. **Add item** focuses an inline
field. Enter commits and opens the next blank item for rapid entry; Escape
clears the draft and returns focus to Add item. Pasting multiple non-empty
lines previews the number of items and adds them in one direct action when
within the 100-item limit.

Each item has a completion control, title, dedicated reorder handle, and
overflow Delete action. Title saves on Enter or blur and reverts on Escape.
Pointer, touch-hold, and keyboard reorder use the existing atomic ordering and
announcement contract. Delete is direct with Undo.

Planner and Tasks rows show `2 of 5 steps` in the metadata line when a checklist
exists. Activating the task body opens details; items never create their own
planner rows. Completing every item does not complete the parent. Completing
the parent with unfinished items is allowed and preserves their state on
reopen. A new recurring occurrence copies item titles/order and resets all item
completion.

Step counts:

| Journey                                      | Before | After | Delta |
| -------------------------------------------- | -----: | ----: | ----: |
| Complete parent task                         |      1 |     1 |     0 |
| Open task details                            |      1 |     1 |     0 |
| Add one item from open details               |    N/A |     2 |   new |
| Complete one visible checklist item          |    N/A |     1 |   new |
| Rename one item                              |    N/A |     2 |   new |
| Reorder one item with pointer/touch/keyboard |    N/A |     1 |   new |
| Delete one item                              |    N/A |     2 |   new |
| Paste several items from open details        |    N/A |     2 |   new |

The two delete actions are open item actions and choose Delete; Undo is offered
afterward. No checklist step is added to title-only capture.

## State, responsive, accessibility, and data contract

| Concern            | Required behavior                                                                                                                                   |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading            | Preserve inspector geometry with a bounded item skeleton; other task fields remain usable.                                                          |
| Empty              | Show `No checklist items` and one Add item action, not an empty nested card.                                                                        |
| Error              | Keep failed item text and exact order with Retry. Announce the affected item without reverting newer task fields.                                   |
| Limit              | At 100 items, keep existing items editable, disable Add item, and explain the limit adjacent to the control.                                        |
| Disabled/read-only | Show titles, state, and progress. Disable add, edit, complete, reorder, and delete with the surface-level entitlement explanation.                  |
| Rollback           | Remove only the failed optimistic item mutation and restore exact item focus/order; never roll back parent completion or another projection update. |
| Destructive        | Item deletion is recoverable through Undo. Parent Trash and permanent delete follow the existing task lifecycle.                                    |
| Desktop            | Checklist scrolls within normal document flow in the non-modal inspector; it does not create a nested overlay or planner expansion.                 |
| Mobile/touch       | Full-width details, 44 px completion/actions, dedicated handle, touch-hold reorder, safe-area spacing, and no horizontal nesting.                   |
| Keyboard/focus     | Each item is a labelled list item; Enter/Escape behavior is consistent, movement is announced, and deletion focuses next, previous, then Add item.  |
| Reduced motion     | Reorder overlay follows direct input; add, complete, and delete states otherwise update immediately.                                                |
| Offline            | Checklists are readable only from cached task detail if available; all checklist mutation stays disabled offline.                                   |

Checklist items are owner-scoped through their parent task and still receive
an explicit owner predicate in repository operations. Store stable item ID,
task ID, normalized title, completed timestamp or null, and server-owned order
key. Enforce non-empty bounded titles and 100 active items at the application
boundary.

Item commands use independent versions so a failed reorder cannot overwrite a
newer title or completion. Parent task completion never cascades item writes.
Moving the parent among projections changes no checklist state. Trash hides all
items with the parent and Restore returns them in exact order.

Series templates store checklist titles and order only. Occurrences own their
completion state. Import may create bounded items only after preview; excess or
nested source children become explicit warnings, not silent truncation.

Provider-neutral capabilities list, add, update, complete, reorder, and delete
items with the same owner, limit, order, and idempotency contract.

## Verification plan

- Unit-test validation, limit, progress, multiline paste, order keys, parent
  independence, recurrence reset, import warnings, Trash/Restore, and isolated
  optimistic rollback.
- Integration-test owner isolation through task joins, concurrent item edits,
  exact reorder, retry/idempotency, read-only rejection, and parent deletion.
- Add Storybook interaction and accessibility coverage for empty, populated,
  all complete, long titles, limit, paste preview, drag, keyboard move,
  pending, error, read-only, narrow viewport, and reduced motion.
- End-to-end test desktop and 375 px add/edit/complete/reorder/delete/Undo,
  keyboard and touch, parent complete/reopen, recurring next occurrence,
  import, Trash/Restore, progress in all task projections, and exact focus.
- Re-run task-row density, title/notes autosave, parent completion, placement,
  search, pagination, inspector, mobile details, entitlement, and rollback.
