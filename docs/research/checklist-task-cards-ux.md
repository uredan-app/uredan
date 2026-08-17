# Checklist task cards UX impact

Status: implementation gate

Reviewed: 2026-08-16

Decision: [ADR 0034](../adr/0034-canonical-checklist-tasks-and-expandable-cards.md)

## User outcome and frequency

The user can break a task into one level of independently actionable checklist
tasks without rebuilding the same work as unrelated tasks. A checklist task
keeps the parent task's List, has its own title, notes, completion, status,
priority, planned time, placement, scheduled time, due date, applicable labels,
reminder, and attachments, and can therefore be planned like ordinary work.
It cannot repeat, own another checklist, or move to a different List.

Completing a visible checklist task is frequent. Expanding a parent card,
editing a child property, and scheduling a child are occasional. Entry remains
the parent's checklist progress action and the Checklist section in task
details. No destination, modal, setup step, or permanent navigation is added.

Success means a user can expand the parent card, recognize every linked child
as a task card, directly complete and edit its ordinary task properties, open
the existing task-details surface for the complete field set, and find a
scheduled child in Planner without losing its parent context.

Step deltas:

| Journey                                        |                  Before |                             After | Delta |
| ---------------------------------------------- | ----------------------: | --------------------------------: | ----: |
| Complete the parent                            |                       1 |                                 1 |     0 |
| Inspect checklist progress                     |               1 popover |                1 inline expansion |     0 |
| Complete a checklist task from the parent card |                       2 |                                 2 |     0 |
| Open a checklist task's full details           |             unavailable |            expand, then open card |   new |
| Edit a visible child property                  | convert, then edit task | expand, then use the card control |    -1 |
| Schedule a checklist task                      |  convert, then schedule | expand, then use Plan on the card |    -1 |
| Change parent List                             |                       1 |  1; children follow automatically |     0 |

## Existing journey and regression surface

Today a checklist item is a separate title/completion/order row. It is loaded
through `checklists.get`, edited through one versioned command, and shown from a
card through an anchored checklist popover. It cannot own task properties. The
current Convert to task command atomically deletes the item and creates an
unrelated ordinary task with the parent List and execution placement.

The implementation was traced through `TaskChecklist`, `TaskCard`, Planner and
Tasks card adapters, `TaskAdvancedProperties`, the checklist browser route,
provider-neutral application capabilities, checklist/task/reminder/label
repositories, MCP registration, recurrence materialization, import/grouping,
Storybook, and Planner/Tasks end-to-end coverage. Live authenticated data was
not available during the gate; mock-auth desktop and 375 px behavior will be
run and inspected after implementation.

Adjacent regression surfaces are card density, task-card drag versus disclosure,
parent completion, child completion and progress, List assignment, List-scoped
label authority, status catalogs, Planner order and totals, Timeline placement,
reminder lifecycle, recurrence creation, child removal and Undo, existing
legacy checklist items, grouping, details history/focus, search,
offline/read-only behavior, narrow wrapping, and optimistic rollback.

The production follow-up for Uredan task
`7cd5ce7b-4090-4558-8e98-635c98e589db` exposed a transition gap. The task and
its checklist were created before canonical checklist children shipped. PR 301
correctly renders rows that already have a canonical `taskId` as task cards,
but nullable legacy rows still take the compatibility renderer and therefore
remain title fields with checkboxes. The accepted no-read-side-effect rule left
those existing rows without any path to acquire the canonical fields. This is
a data-shape distinction rather than a deployment or task-card styling failure.

## Current pattern evidence

[Todoist task-view guidance](https://www.todoist.com/help/articles/use-the-task-view-to-manage-tasks-in-todoist-eDeRDO0C)
was reviewed on 2026-08-14. Todoist gives a subtask the ordinary task detail
fields, including date, duration, priority, labels, attachments, and reminders,
and keeps subtasks editable in the parent detail view. Its current Today
guidance confirms dated tasks enter the execution view. Uredan adopts shared
task semantics and scheduled projection, but not arbitrary nesting, independent
projects, recurrence, comments, or collaboration.

[ClickUp's current List-view guidance](https://help.clickup.com/hc/en-us/articles/7255389296919-Customize-List-view)
and [subtask editing guidance](https://help.clickup.com/hc/en-us/articles/6310382044567-Create-and-edit-subtasks-in-List-and-Board-view)
were reviewed on 2026-08-14. ClickUp supports collapsed, expanded, and separate
subtask projections; one parent disclosure expands children in place, while
children can carry due dates and other task properties. Uredan adopts per-parent
inline expansion and a separate scheduled projection, not a global view setting,
nested subtasks, or a configurable hierarchy mode.

[Asana's current subtask guidance](https://help.asana.com/s/article/subtasks?language=en_US)
was reviewed on 2026-08-14. Asana describes subtasks as independent tasks with
parent fields and expands them beneath the parent in list view. It does not
automatically associate a subtask with the parent's project. Uredan deliberately
chooses the opposite List rule: a checklist task always inherits the parent's
single List so List-scoped labels and status remain coherent.

Microsoft To Do's existing Steps pattern was revalidated as the lighter
alternative. It keeps progress compact but cannot supply the requested
independent scheduling and reminder behavior, so the prior title-only decision
no longer fits this task.

## Options and rejected alternatives

1. Add task-like columns and reminder/label tables to checklist items. Rejected
   because it would duplicate ownership, scheduling, reminder, attachment,
   query, status, and rollback rules in a second almost-task system.
2. Convert an item to an unrelated task before it can be planned. Rejected
   because it removes the checklist relationship and adds a recurring manual
   step before normal planning.
3. Model every new checklist item as a canonical task linked one level to its
   parent. Selected. Browser and MCP adapters reuse the same owner-scoped task
   capabilities; the relationship only constrains List, recurrence, nesting,
   projection, and lifecycle behavior.
4. Expand children in an anchored popover. Rejected because the user asked to
   expand the card, nested task cards need more room than a bounded popover,
   and scheduling/details transitions should preserve surrounding task context.
5. Expand every parent by default or add a global expansion setting. Rejected
   because dense Planner days would become unstable and another view preference
   is unnecessary. Each parent starts collapsed and owns a direct disclosure.
6. Render children only beneath the parent. Rejected because scheduled work
   would be absent from the day it is meant to be executed. An explicitly
   placed child also gets its ordinary Planner projection and retains its parent
   identifier; an unplaced child remains only under the parent.
7. Let children choose any List. Rejected because it makes the parent hierarchy
   and applicable List labels/status ambiguous. The parent List is inherited
   and read-only. Label assignments remain child-specific from the global and
   inherited-List catalogs; assigning a List still does not auto-apply labels.
8. Keep title-only rows and put task properties behind **Open task details**.
   Rejected after implementation review because the expanded result still reads
   as a text checklist, hides the feature's defining capabilities, and adds a
   details-dialog round trip to routine planning.
9. Promote legacy rows automatically when a parent is read or expanded.
   Rejected because a presentation-only read would silently create user tasks,
   make offline and read-only expansion behave differently, and leave failure
   without an intentional recovery point.
10. Keep legacy rows permanently basic or require one conversion per row.
    Rejected because existing checklists would never satisfy the full-task
    outcome, while the existing Convert action detaches the item from its
    parent and repeats work for every row.
11. Offer one direct **Upgrade to task cards** action for all current legacy
    rows. Selected. The owner-triggered mutation preserves titles, completion,
    and order, creates unplaced canonical children under the inherited List,
    and replaces the rows in place without a modal or destination change.

## Recommended integration and before/after steps

The parent's existing checklist progress action is a disclosure with
`aria-expanded`. Activating it expands a nested, flat child-card list directly
below the parent without opening a popover or task details. The parent card and
expanded list remain one semantic group. Each linked child uses the shared
compact `TaskCard` anatomy and its completion, duration, priority, status, due,
Labels, reminder-summary, and details behavior. Its inherited List remains
visible without an assignment control. Repeat and Checklist are absent.

Checklist order continues to use the existing labelled drag handle, touch hold,
keyboard pickup/drop announcements, and Move up/Move down menu actions. The
card exposes the normal Plan picker because a drag gesture inside the nested
list means checklist reorder; scheduled copies elsewhere in Planner retain the
ordinary card-surface placement drag. Legacy unlinked rows keep their existing
inline title editor and Convert to task action.

When a checklist contains legacy rows, show one quiet transition message before
the list: the rows were created before task cards and can be upgraded to gain
planning, priority, labels, and reminders. **Upgrade _n_ items** performs one
owner-scoped batch mutation. It does not run on load, expansion, or ordinary
editing. On success, the message and basic rows disappear and focus moves to
the first upgraded card's details action. On failure, every legacy row and its
completion state remain unchanged, the action stays reachable, and the existing
inline checklist error explains that nothing was upgraded.

Canonical children use the same compact task-card renderer both below an
expanded parent card and in the parent's Checklist section in task details.
Opening a parent dialog must not fall back to the legacy row anatomy merely
because the checklist is inside a modal. The dialog supplies the same Plan and
Due choices and child-details transition as the parent-card expansion.

Opening a child uses the existing details dialog and same-document history. A
child scheduled for a day or Backlog also appears there as a normal task card.
Unscheduled children do not become a second Braindump or ordinary All/List row.

Adding checklist text creates canonical linked children with defaults and the
parent's current List. Changing the parent List updates all active children in
the same owner transaction. Existing Group as checklist and legacy Convert to
task behavior remain unchanged in this increment.

## State, responsive, accessibility, and data contract

| Concern            | Required behavior                                                                                                                                                                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop            | Disclosure expands children below the parent without covering adjacent cards. Linked children reuse compact task-card geometry, property controls, and one restrained Stone nesting cue.                                                                                                              |
| Mobile/touch       | The same inline expansion uses one indentation cue, no horizontal nesting or overflow, at least 44 px targets, and touch scrolling before the labelled reorder handle activates.                                                                                                                      |
| Keyboard           | Disclosure is a button with `aria-expanded`/`aria-controls`. Tab enters each card and property control in normal task-card order. Reorder uses the labelled handle; Escape from details returns to the invoking card.                                                                                 |
| Focus              | Existing add and remove focus rules remain. The disclosure retains focus when toggled.                                                                                                                                                                                                                |
| Loading            | Preserve the parent card and progress while each linked card keeps its title in a bounded card-shaped loading surface. No route spinner or layout replacement.                                                                                                                                        |
| Empty              | No disclosure is rendered for zero children. Details keeps one Add checklist task action.                                                                                                                                                                                                             |
| Error              | Failed child-card metadata keeps its checklist title and an inline Retry. A failed legacy upgrade creates and links no children, leaves every basic row unchanged, and keeps Upgrade reachable. Failed property or lifecycle changes roll back only the affected card and keep its control reachable. |
| Disabled/read-only | Expansion and reading remain available. Child mutations are disabled with the same surface-level reason as ordinary tasks.                                                                                                                                                                            |
| Offline            | The cached parent and its progress remain visible. Loading or changing canonical children requires the server and shows the existing reconnect/error guidance; no optimistic offline child mutation is added.                                                                                         |
| Rollback           | Creation/linking, legacy batch upgrade, and parent-List cascade use the existing owner-locked mutation boundary. No half-linked visible state is returned.                                                                                                                                            |
| Destructive        | Removing a child moves it to recoverable Trash and removes the active link; the checklist Undo action restores both. Parent Trash behavior is unchanged.                                                                                                                                              |
| Reduced motion     | Expansion changes immediately under reduced motion; otherwise use only the existing 120 ms disclosure opacity/height treatment without layout springing.                                                                                                                                              |
| Recurrence         | A checklist task cannot own recurrence or a checklist. A recurring parent does not copy canonical child tasks into its next occurrence. Existing legacy title-only templates remain readable during transition.                                                                                       |

The additive nullable child reference reuses the existing owner-scoped
checklist row, stable order, and version. A child remains a row in
the canonical task tables, so task title, notes, completion, priority, duration,
placement, due state, status, labels, reminder, attachments, versions, and sync
revisions keep their existing authorities. The relationship never accepts an
owner ID from a client. The parent List is derived and transactionally mirrored
to the child organization row; direct child List assignment is rejected.

New versioned checklist-task capabilities list, add, reorder, and remove
relationships with `tasks:read`, `tasks:write`, or `tasks:delete` scopes. Existing
task capabilities operate on child fields, while recurrence creation and nested
checklist mutation reject a linked child. Presentation-only expanded state is
device-local and needs no MCP capability.

Legacy title-only checklist rows remain readable. They are promoted to canonical
children only through the explicit batch upgrade mutation, not through a
database-migration backfill or a read side effect. The command validates the
complete legacy-row count, every item version, the parent task version, unique
client-generated child IDs, ownership, and the one-level constraint before it
creates or links anything. Browser and MCP adapters expose the same
`checklists.promote_legacy` capability. New items remain canonical from creation.

## Braindump projection regression correction

### User outcome and frequency

Creating or synchronizing a checklist task must not add a second copy to
Braindump. This affects every new unplaced checklist task and every replica
refresh that includes one. Success means the child remains reachable from its
parent while only an explicitly planned child gains an ordinary Planner or
Backlog projection. The standard creation and planning flows add no steps.

### Existing journey and regression surface

The direct Planner range query already excludes unplaced linked tasks, and the
Tasks-library adapter already hides a child when its serialized payload retains
`parentTaskId`. The replica sync payload did not retain that relationship, so
the local projection reconstructed an unplaced child as an ordinary task and
placed it in Braindump after synchronization. The affected surface is task
serialization, replica storage and hydration, Braindump grouping, scheduled
child projection, and compatibility with cached payloads written before this
field existed. Checklist creation, expansion, focus, task details, ordering,
and mutation steps remain unchanged.

### Current pattern evidence

ADR 0034 and the accepted projection option above already require unplaced
children to stay under their parent and scheduled children to remain ordinary
Planner cards with parent context. This correction revalidates that exact
pattern and adds no workflow or interaction, so new external-product research
would not change the integration decision.

### Options and rejected alternatives

1. Filter every unplaced task from Braindump after a checklist refresh.
   Rejected because it relies on transient UI state and fails after reload or
   cross-device sync.
2. Omit all checklist children from sync. Rejected because scheduled children
   need offline projection and the replica must preserve canonical task state.
3. Preserve the nullable parent relationship in the authoritative sync payload
   and carry it into `PlannerTask`. Selected because all existing projection
   helpers can then apply the accepted rule at every local hydration boundary.

### Recommended integration and before/after steps

The sync protocol carries `parentTaskId` as optional nullable metadata. Current
servers serialize the owner-scoped relationship in both paged Planner and sync
responses; the replica retains it and restores it into `PlannerTask`. Missing
metadata from an older cached or server payload defaults to `null`, preserving
backward compatibility. Creation, expansion, scheduling, and details keep the
same controls, focus transitions, and step counts.

### State, responsive, accessibility, and data contract

This changes projection data only. Desktop, 375 px mobile, touch, keyboard,
focus, loading, empty, error, disabled, read-only, destructive, rollback, and
reduced-motion behavior keep the accepted contract above. Offline hydration
now distinguishes linked children when the server has supplied the
relationship; legacy cached records remain readable and are corrected on the
next authoritative sync. Ownership remains server-derived, and no browser or
MCP mutation contract changes.

### Verification plan

- Assert Planner serialization includes the parent for a scheduled linked child
  while the repository continues to exclude an unplaced child.
- Assert sync serialization and replica hydration preserve `parentTaskId`.
- Assert a hydrated unplaced child has no Braindump projection while a hydrated
  planned child keeps its planned projection.
- Re-run the focused planner server, sync protocol, replica, Planner grouping,
  formatting, architecture, MCP, lint, typecheck, and app tests.

## Verification plan

- Domain/application tests cover canonical creation, legacy compatibility,
  inherited List, title/completion synchronization, recurrence/nesting
  rejection, scheduled projection, exact versions, idempotency, and owner
  isolation.
- Persistence tests assert relationship constraints, no ordinary unplaced-child
  projection, scheduled child query eligibility, transactional List cascade,
  reminder behavior, child remove/Undo, and expand-only migration/forward-fix
  behavior.
- Shared stories cover collapsed, loading, expanded canonical task cards,
  legacy rows and their batch upgrade, long titles, completed, read-only,
  error, 375 px, keyboard focus, touch targets, and reduced motion.
- End to end, create children, expand/collapse a parent, complete and edit one,
  assign priority/labels/duration/reminder, schedule it, verify its day
  projection, upgrade a pre-existing legacy checklist in one action, confirm
  full cards in parent details, change the parent List, remove/Undo,
  and reload at desktop and 375 px.
- Re-run parent card drag/selection/details, checklist progress, List-label and
  status pickers, Timeline totals/order, recurrence, reminder delivery state,
  import/grouping, Trash, replica rollback, accessibility, formatting,
  architecture, MCP, database, unit, Storybook, build, and focused Playwright.
