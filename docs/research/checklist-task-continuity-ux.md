# Checklist task continuity UX impact

Status: implementation gate

Reviewed: 2026-08-20

Decision: narrow extension of [ADR 0014](../adr/0014-advanced-personal-task-workflows.md),
[ADR 0018](../adr/0018-task-details-dialog-and-braindump-disclosure.md), and
[ADR 0024](../adr/0024-task-attachments-and-private-files.md)

## User outcome, frequency, and insertion point

The user can promote a checklist item when it grows into independently planned
work, manage a task's checklist from its existing card action row, and move
checklist or attachment context without retyping it. Checklist completion is
frequent; item conversion, copying, reordering, and attachment drag-and-drop
are occasional extensions of that existing work.

The insertion points remain the task-card checklist progress action and the
Checklist section in task details. Conversion is in each item's **More** menu.
The checklist header adds **Copy checklist** while a persistent **Add a task**
composer sits immediately below the header before checklist rows.
Task title and notes fields accept a dropped file or image through the same
staging/upload path as paste and file selection. No destination, modal, or
standard-flow confirmation is added.

Step deltas:

| Journey                          |                           Before |                     After |   Delta |
| -------------------------------- | -------------------------------: | ------------------------: | ------: |
| Complete a checklist item        |                                1 |                         1 |       0 |
| Open and manage a card checklist | 2 (open details, find checklist) | 1 (open checklist action) |      -1 |
| Promote one checklist item       |                              N/A | 2 (More, Convert to task) |     new |
| Reorder with pointer or touch    |     2 buttons repeated as needed |                    1 drag | reduced |
| Reorder without drag             |     2 buttons repeated as needed |    2 (More, Move up/down) |       0 |
| Copy the checklist               |                              N/A |                         1 |     new |
| Attach a dropped file            |                              N/A |                         1 |     new |

## Existing journey and regression surface

The existing shared `TaskChecklist` loads in task details, renders independent
completion and title controls, saves reorder through one versioned target-index
command, and offers deletion with Undo. Its title uses a single-line input and
its persistent Up, Down, and Delete buttons make long rows narrow. Task cards
show a passive completed/total count. Task Markdown copy already preserves the
parent title, completion, and indented notes, but it does not load checklist
items. Task composers, Quick Add, and task-details title/notes already accept
pasted files and exact HTTPS image URLs and use bounded private attachment
uploads.

The implementation was traced through the shared checklist/card/composer
components, task-details advanced-property adapter, browser routes, provider-
neutral application port, MCP registration, persistence transaction, stories,
and Planner/Tasks end-to-end tests. Live authenticated data was not available
during the gate; current mock-auth browser behavior will therefore be verified
after implementation at desktop and 375 px in addition to focused unit and
route coverage.

Adjacent regressions are parent completion, recurring occurrence defaults,
Checklist optimistic versions, item deletion Undo, card density and popover
focus, task projection eligibility, Markdown order and notes, clipboard
failure, text drag/drop, attachment limits, offline/read-only controls, touch
scrolling, nested planner drag providers, and narrow-screen wrapping.

## Current pattern evidence

[Trello's current checklist guidance](https://support.atlassian.com/trello/docs/adding-checklists-to-cards/)
was reviewed on 2026-08-13. It puts **Convert to card** in the checklist item's
actions menu, removes the source item, creates a new card from its title, and
uses direct drag-and-drop for order. Uredan adopts the atomic remove/create
shape and the quieter item menu, without Trello's multi-board or assignee
fields.

[ClickUp's current checklist guidance](https://help.clickup.com/hc/en-us/articles/6309942197783-Use-task-checklists)
was reviewed on 2026-08-13. It promotes an individual checklist item from its
row actions, shows checklist progress on the task, and supports drag reorder.
Uredan keeps a single ordinary task instead of adding ClickUp's nested-subtask
model.

[MeisterTask's current checklist guidance](https://support.meistertask.com/hc/en-us/articles/360015802399-Add-Checklists-to-Tasks)
was revalidated on 2026-08-13. It groups conversion under an ellipsis and uses
dragging for item order. This supports one discoverable More action with
keyboard movement retained inside it rather than three persistent row buttons.

The existing Uredan attachment brief already records Todoist's direct staged
drag/paste pattern. This follow-up only exposes drag data through the same
validated attachment drafts and does not add a new upload path.

## Options and decision

1. Copy the item into a new task and leave the checklist item. Rejected because
   it creates two independently completed representations and loses conversion
   semantics.
2. Delete the item, then call ordinary task creation as a second request.
   Rejected because either half can succeed alone and retries can duplicate the
   task.
3. Atomically create one ordinary task and remove the item at the shared
   application boundary. Selected. The title is preserved; the new task
   inherits the parent List and execution placement because those locate the
   work, but starts active with no notes, duration, scheduled time, priority,
   due date, labels, recurrence, reminder, checklist, or attachments because
   the source item owned none of those fields.
4. Keep persistent Up, Down, Convert, and Delete buttons. Rejected because the
   infrequent controls constrain the title and obscure the direct drag path.
5. Use a drag handle plus a More menu containing Convert, Move up, Move down,
   and Delete. Selected. Pointer/touch users get direct order; the menu retains
   a complete keyboard and no-drag alternative.
6. Keep checklist progress passive and require task details. Rejected because
   the accepted task-card action row already provides anchored management for
   other properties. The same count becomes a labelled checklist popover
   trigger; children still never expand in the card.
7. Copy only the visible count with task Markdown. Rejected because the user
   loses the item titles and completion context. Markdown copy loads missing
   item data on demand and nests each item under its parent task.

## State, responsive, accessibility, and data contract

| Concern               | Required behavior                                                                                                                                                                                                      |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop               | The card count opens one bounded anchored checklist popover. Rows wrap to their full title and drag from a labelled handle.                                                                                            |
| Mobile/touch          | The same popover stays within the viewport, controls remain at least 44 px, rows have no horizontal overflow, and touch-hold drag does not steal ordinary scrolling.                                                   |
| Keyboard              | The drag handle supports pickup, arrow movement, drop, and Escape; More exposes Convert, Move up, Move down, and Delete. Disabled boundary moves remain named but unavailable.                                         |
| Focus                 | Opening from a card focuses within the popover. After conversion or deletion, focus moves to the next row, previous row, then the persistent Add a task composer. Closing restores the card trigger.                   |
| Loading               | The existing bounded checklist loading state remains inside details or popover. Card progress stays visible while data loads.                                                                                          |
| Empty                 | The header can copy only when items exist; the empty checklist keeps the persistent Add a task composer and no inert row/menu.                                                                                         |
| Error                 | Failed conversion leaves the item and creates no task. Failed reorder restores exact order. Failed copy reports that nothing was copied. Failed drop preserves text and reports through the existing attachment error. |
| Disabled/read-only    | Reading and copying remain available. Add, edit, complete, reorder, convert, delete, and attachment drops are disabled. Offline conversion and attachment drops are unavailable with existing reconnect guidance.      |
| Rollback              | Conversion is one owner transaction and one idempotency receipt. UI updates only after the authoritative result; a follow-up projection refresh cannot undo the successful conversion.                                 |
| Destructive           | Conversion removes the source item but preserves its title in the created task; it is treated as a move, not Trash. Delete remains separately recoverable through Undo.                                                |
| Reduced motion        | Reorder follows direct input without decorative movement; menu, copy, conversion, and drop feedback are immediate.                                                                                                     |
| Copy                  | Checklist copy emits one Markdown checkbox per item. Task Markdown nests those rows after indented notes; plain-text task copy remains title-only.                                                                     |
| Drag/drop attachments | Only bounded file/image data or one exact HTTPS image URL is intercepted. Ordinary dragged text remains editable text. Existing private upload validation, limits, auth, and cleanup remain authoritative.             |

Conversion is a versioned `tasks:write` capability with browser and MCP
adapters. Input contains the parent task ID/version, item ID/version, a client-
generated task ID, and an idempotency key; it never accepts an owner ID or
client-authored item title. The persistence transaction rechecks ownership and
versions, creates the task from the stored item and parent context, removes the
item, and returns the created task ID plus the authoritative checklist. Missing
and foreign parent/item IDs remain indistinguishable.

## Whole-journey verification plan

- Unit-test nested Markdown formatting and on-demand checklist loading, long
  title wrapping, Copy, item-menu actions, drag target order, disabled boundary
  actions, and file/image drop extraction without intercepting ordinary text.
- Application and persistence tests assert stored-title authority, inherited
  List/placement only, exact version conflicts, owner isolation, atomic
  create/remove behavior, idempotent replay, browser route binding, and MCP
  schema registration.
- Storybook interaction/accessibility coverage opens the card checklist
  popover; copies, converts, reorders, and deletes from More; verifies long
  wrapped rows, narrow viewport, read-only, loading, error, and reduced motion.
- End to end, create a checklist, open it from the task card, drag-reorder,
  promote one item, verify the new task and reduced parent count, copy nested
  Markdown, and drop an image/file into create and details fields at desktop
  and 375 px.
- Re-run title/notes editing, text-only create, paste/file picker attachments,
  parent completion, recurrence, task-card drag, context-menu copy, Trash,
  Planner/Tasks projections, formatting, architecture, MCP registry, lint,
  typecheck, migration chain, unit, Storybook, build, and focused Playwright.
