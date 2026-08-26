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

## Cached parent-metadata recovery correction

### User outcome and frequency

Editing a checklist task's duration or another ordinary property must not be the
moment when a stale Braindump copy unexpectedly disappears. This affects an
owner once per device after the checklist parent relationship was added to the
sync projection, then protects every later child edit. Success means the local
replica learns the current parent relationship during background synchronization
while the ordinary duration flow remains open picker -> choose value, with a
step delta of zero and no placement mutation.

### Existing journey and regression surface

A production read-only audit on 2026-08-18 found five recently edited tasks that
all received a five-minute duration within one short sequence. Their canonical
`planned_date` and `backlog_week_start` values remained null, their sync receipts
contained only applied `patch` mutations, and every task was a linked checklist
child. The local replica had been fully synchronized before `parentTaskId` became
part of the projection. Because its stored cursor saw no new task revision for
that metadata-only contract change, the ordinary incremental sync never
revisited those records. Each duration edit then created a new task revision;
the resulting upsert finally supplied `parentTaskId`, and the accepted projection
rule removed that stale top-level Braindump copy.

The regression surface is cached authoritative task records, initial/full sync,
pending offline changes, conflicts, locally saved composer drafts, child
Braindump grouping, scheduled child projection, cross-tab coordination, failed
or interrupted refresh, and current-device offline startup. Server task content,
duration, List, placement, due fields, lifecycle, and checklist relationships
are not corrupted by the property mutation.

### Current pattern evidence

The parent-metadata correction above already requires the authoritative sync
payload to distinguish linked children. ADR 0010 requires the owner-partitioned
replica to preserve durable pending mutations through synchronization, and ADR
0034 keeps unplaced children under their parent while explicitly planned
children retain an ordinary Planner projection. This follow-up repairs the
cached-data transition for those exact accepted rules; external workflow
research would not change the recovery boundary or user journey.

### Options and rejected alternatives

1. Rewrite the affected tasks' placement. Rejected because production placement
   is already correct and a data write would invent a user decision.
2. Clear the complete IndexedDB database or use a new database name. Rejected
   because that can discard pending offline mutations, conflicts, and drafts.
3. Wait for each task's next mutation to refresh its metadata. Rejected because
   it preserves the surprising disappearance and can leave stale copies forever.
4. Version the cached task projection, mark the retained authoritative records
   for a complete snapshot reconciliation, reset only the sync cursor, and then
   replay the existing outbox. Selected because it obtains every current parent
   relationship while preserving local work and server authority.

### Recommended integration and before/after steps

When a live replica first opens with an older task-projection version, retain its
tasks, outbox, conflicts, entitlement, bootstrap, calendar cache, and creation
drafts. Mark the retained server snapshot for full reconciliation, clear its
cursor/continuation staging, and request the ordinary bounded sync from the
beginning. The server returns the complete owner-scoped task snapshot with
current `parentTaskId` metadata; the replica removes records absent from that
snapshot, reapplies pending mutations in sequence, and records the current
projection version. Current-version replicas continue incremental sync.

The user takes no recovery step. Before and after, a duration selection changes
only `plannedMinutes`; an unplaced linked child remains under its parent, and a
planned linked child remains in its date or Backlog destination.

### State, responsive, accessibility, and data contract

- **Online and failure:** rehydration uses the existing syncing and retry path.
  A network or server failure retains the local cache and pending work instead
  of clearing it; the next retry continues from the reset snapshot boundary.
- **Offline:** the cached product remains available. Older metadata may remain
  visually stale until the next authenticated online sync, but an offline
  launch remains valid, and an offline property edit keeps its durable outbox
  record and is replayed after the full snapshot arrives.
- **Pending, conflicts, and rollback:** the outbox and conflict store survive the
  transition. Full reconciliation establishes the authoritative base, then
  reapplies pending semantic mutations in sequence without fabricating a task
  placement or dropping a draft.
- **Responsive and accessibility:** desktop, 375 px mobile, touch, keyboard,
  focus, loading, empty, disabled, read-only, reduced-motion, and destructive
  behavior gain no control, message, animation, or focus transition.
- **Data and parity:** this is device-local cache metadata and read-side sync
  recovery. It changes no server schema, task capability, browser/MCP mutation
  contract, ownership rule, entitlement, or persisted task value.

### Verification plan

- Seed a fully synchronized older-version replica whose authoritative child
  lacks `parentTaskId`, plus unrelated current tasks, and verify initialization
  resets the snapshot cursor without deleting cached rows.
- Complete the full snapshot with current parent metadata and verify the child
  leaves Braindump before any property edit, absent server rows are removed,
  the offline launch remains valid while recovery is pending, and the current
  projection version prevents repeated full resets.
- Keep a pending duration mutation during recovery and verify it is replayed on
  top of the authoritative child without changing placement or losing its
  parent relationship.
- Re-run replica initialization, initial snapshot, offline outbox, conflict,
  Braindump grouping, sync protocol/server, Planner and Tasks projection,
  formatting, architecture, MCP, lint, typecheck, app tests, and build gates.

## Grouped-child planner visibility correction

Reviewed: 2026-08-25

### User outcome and frequency

After grouping selected tasks, an owner sees one new parent in the ordinary
Planner destination and the selected tasks only inside that parent's checklist.
Grouping is occasional, while scanning the resulting day is frequent. Success
means grouping tasks from one day or Backlog leaves one parent projection with
no duplicate child cards; explicitly planning a child later still gives that
child its ordinary execution projection.

### Existing journey and regression surface

The standard flow remains select at least two tasks -> **Group as checklist** ->
review or enter the parent title -> **Create parent task**. The existing v2
capability transfers a shared placement to the parent but also retains that
placement on every linked child. The accepted child-projection helper therefore
renders the parent and each child separately in the same day or Backlog, in
addition to rendering the children under the expanded parent.

The step-count delta is zero. The regression surface is the atomic grouping
transaction, shared and mixed placement, scheduled starts, source versions and
sync revisions, parent placement/order, List convergence, Planner and Tasks live
state, cached replica reconciliation, checklist expansion, later explicit child
planning, v2 compatibility, browser/MCP parity, failure rollback, and focus
return after the selected source cards disappear.

### Current pattern evidence

ADR 0034 already establishes that an unplaced linked child appears only inside
its parent and that a child becomes an ordinary Planner projection after an
explicit placement. The grouping transaction already creates the parent at the
sources' shared placement. Moving the sources to the accepted unplaced-child
state therefore uses the exact current hierarchy and projection rules rather
than introducing a new interaction. Additional external-product research would
not change the insertion point or information hierarchy of this narrow
correction.

### Options and rejected alternatives

1. Hide every linked child in the Planner presentation while retaining its
   persisted placement. Rejected because the UI would conceal an explicitly
   planned child and disagree with task queries, Timeline, MCP, and other
   projections.
2. Clear placement through follow-up browser mutations after grouping. Rejected
   because failure could leave a partial parent/child result and MCP clients
   would receive different semantics.
3. Version the grouping capability and atomically clear source placement while
   transferring a shared placement to the parent. Selected because the parent
   becomes the one execution projection, source task identity and fields remain
   intact, rollback stays all-or-nothing, and later child planning continues to
   use the ordinary capability.

### Recommended integration and before/after steps

Keep the existing dialog and action count. Clarify that selected tasks move
inside the parent and keep their details. On successful v3 grouping, create and
place the parent as today, clear each child's planned day, Backlog week, and
scheduled start, link the children in visible order, and publish every changed
task in one owner transaction. The initiating projection removes the selected
cards, inserts the parent, clears selection, closes the dialog, announces the
result, and opens the parent details as before. Cancel and Escape still return
focus without changing data.

The v1 recoverable-Trash and v2 placement-preserving contracts remain callable
for existing clients. Browser and MCP use v3 for the corrected behavior.

### State, responsive, accessibility, and data contract

- Desktop, 375 px mobile, pointer, touch, keyboard, dialog focus trapping,
  cancellation, focus return, and reduced motion reuse the existing grouping
  surface. The correction adds no control, destination, modal, or recurring
  step.
- Loading and saving keep the current dialog state. Failure or version conflict
  leaves the parent absent and every source linked and placed exactly as before;
  retry uses the existing idempotency boundary. Read-only and offline grouping
  remain unavailable. No destructive or Undo state is added.
- An empty or mixed-placement selection creates an unplaced parent and unplaced
  children. A common day or Backlog transfers to the parent. Clearing a planned
  day also clears the child's scheduled start. Due date, List, labels, priority,
  duration, completion, notes, attachments, reminders, and lifecycle remain
  unchanged.
- The server remains authoritative for ownership, entitlement, exact versions,
  one-level nesting, recurrence rejection, placement, relationship order, and
  sync revisions. The versioned browser and MCP adapters call the same
  application capability.

### Verification plan

- Persistence tests prove v3 transfers shared day and Backlog placement to the
  parent, clears every child's placement and scheduled start, preserves other
  fields, handles mixed Lists/placements, publishes current versions, and rolls
  back atomically on conflict.
- Keep v1 and v2 contract tests to prove compatibility. Add browser route, MCP
  registration, schema, registry, and application coverage for v3.
- Planner and Tasks tests verify live success removes grouped children from the
  ordinary projection, inserts the parent, preserves expanded checklist order,
  and lets a later explicit child placement restore one ordinary projection.
- Re-run grouping dialog stories at desktop and 375 px, keyboard cancellation,
  read-only/offline disabling, replica sync reconciliation, Planner projection,
  formatting, architecture, MCP, database, lint, typecheck, tests, Storybook,
  and app build gates.

## Task-backed grouping and offline continuity amendment

Reviewed: 2026-08-20

### User outcome and frequency

An owner can group selected tasks without losing their task fields or moving
the originals to Trash, and can expand a previously synchronized checklist
while offline. Grouping remains an occasional multi-selection action; reading
and completing checklist work is frequent. Scheduled-time entry and planned-
duration editing remain their existing anchored card/detail controls.

### Existing journey and regression surface

The standard flow is select two or more tasks, choose **Group as checklist**,
review or enter the parent title, then create the parent. Before this amendment
the server copied titles into legacy checklist rows and trashed each source,
even though ordinary checklist creation already produced canonical child tasks.
The offline replica stored child task rows and parent progress, but omitted the
ordered relationship payload, so expansion attempted an online preparation read
and surfaced a property-unavailable error. Scheduled-time entry was also
incorrectly constrained by the auto-arrangement increment, and the planned-time
AI action followed the presets rather than the popover heading.

The regression surface is the atomic grouping transaction, List inheritance,
source versions and lifecycle, child projection rules, checklist order and
completion, sync revisions, offline bootstrap, Planner/Tasks filtering, the
duration popover's focus order, and Timeline drag/keyboard snapping.

### Current pattern evidence

[Atlassian's current Trello checklist guidance](https://support.atlassian.com/trello/docs/adding-checklists-to-cards/)
and [ClickUp's current checklist guidance](https://help.clickup.com/hc/en-us/articles/6309942197783-Use-task-checklists)
were revalidated on 2026-08-20. Both treat richer checklist work as task/card
work: Trello converts an item when it needs descriptions, attachments, and
labels, while ClickUp can create tasks or subtasks from individual or all
checklist items. Uredan already accepted the stronger canonical-child model in
ADR 0034, so retaining the selected canonical tasks is more consistent than
copying their titles into a second legacy representation. The existing day-
Timeline and AI-suggestion research still covers exact-time entry and header-
level contextual actions; no new destination or modal is added.

### Options and rejected alternatives

1. Keep title-only rows and Trash. Rejected because grouping discards the
   selected tasks' task-backed continuity and contradicts new checklist writes.
2. Copy the selected tasks into new child tasks and keep or trash the sources.
   Rejected because it duplicates identity, completion, and field state.
3. Link each selected canonical task to the new parent in one owner transaction.
   Chosen. Mixed Lists converge to the parent's null List; recurring, already-
   linked, or checklist-owning sources are rejected to preserve one-level rules.
4. Fetch checklist rows whenever an offline parent expands. Rejected because a
   disconnected fetch cannot provide deterministic cached behavior.
5. Replicate ordered relationship rows beside existing child task records.
   Chosen. Relationship mutations remain online-only until the sync protocol
   gains a reviewed composite mutation.

### Recommended integration and before/after steps

Grouping keeps the same four user steps and focus/cancellation behavior; only
the result changes from recoverable source Trash to linked task children. The
dialog states that fields are preserved. Offline expansion changes from an
erroring preparation request to immediate cached rendering. Custom scheduled-
time entry accepts any minute, while Timeline drag, resize, automatic placement,
and keyboard movement continue to use the saved planning increment. **Suggest
time** moves into the planned-time popover header without adding a step.

### State, responsive, accessibility, and data contract

- Desktop, 375 px, touch, keyboard, Escape, focus return, and reduced motion
  reuse the existing dialog, popover, disclosure, and card behavior.
- Loading keeps the parent and known item titles. Offline hydration renders the
  ordered cached relationship and cached canonical child fields without a
  network request; relationship mutation stays visibly disabled offline.
- Empty, read-only, disabled, error, conflict, and rollback states keep their
  current surfaces. A failed grouping leaves every source unlinked and creates
  no parent. Success is non-destructive, so Trash recovery copy is removed.
- The new v2 grouping capability returns linked task IDs and current source
  versions. The previous capability retains its old semantics for compatible
  clients. Owner, entitlement, exact-version, one-level, List inheritance, and
  idempotency checks remain server-authoritative.
- Sync task payloads add bounded ordered checklist items. Child tasks remain
  separate records; the browser joins them locally by task ID. No task content
  enters coordination metadata or logs.

### Verification plan

- Prove v1 grouping retains its legacy contract and v2 atomically links source
  tasks, preserves their fields/lifecycle/order, rejects invalid nesting and
  recurrence, handles mixed Lists, and emits parent/child sync changes.
- Verify Planner and Tasks update children in place, hide unplaced children,
  retain planned children, and show the revised dialog copy at desktop and
  375 px with keyboard cancellation/focus return.
- Round-trip a 09:37 scheduled time through UI, application, persistence, sync,
  and replica while retaining increment snapping for Timeline manipulation.
- Bootstrap the replica online, disconnect, expand a parent, and verify ordered
  child cards render from IndexedDB without the unavailable-property error.
- Storybook-test the planned-time header AI position and manual fields during
  suggestion loading; rerun architecture, MCP, DB, type, unit, Storybook,
  application build, and focused browser gates.

## 2026-08-25 follow-up: offline checklist child availability

### User outcome and frequency

After the planner has synced once, a person can inspect and edit cached
checklist child fields while offline. Opening a parent checklist is frequent
during travel or flaky networks. Success means child cards render from the
local replica, ordinary title, completion, duration, priority, due, placement,
and label edits complete locally, and the previous
"This task property is unavailable while the planner is offline." error no
longer appears for a synced child. Adding, deleting, converting, or reordering
checklist relationship rows stays online-only.

### Existing journey and regression surface

ADR 0034 already stores ordered relationship rows and canonical child records
in the replica. The inspector still prepares every checklist mutation with a
network sync, skips replica writes when `parentTaskId` is set, and marks the
whole checklist offline. The journey remains **open checklist -> edit a child
field**. Step-count delta is zero. Adjacent regressions are parent progress
counts, unplaced-child Braindump hiding, online relationship commands,
replica conflict recovery, and read-only entitlement.

### Current pattern evidence

Accepted offline-sync and local-first shell research already require ordinary
task fields to complete against IndexedDB. This is that contract applied to
linked checklist children, not a new workflow. Todoist and Linear keep cached
task edits offline and only warn when a change cannot be represented locally.

### Options and rejected alternatives

1. Keep checklist children network-only. Rejected because cached children are
   already in IndexedDB and the unavailable-property error blocks inspection.
2. Queue relationship add/delete/reorder offline. Rejected until a versioned
   composite sync mutation exists, matching ADR 0034.
3. Hydrate children from the replica without a sync, and route ordinary child
   field writes through the existing replica outbox. Selected.

### Recommended integration and before/after steps

When offline, prepare from `getSnapshot()` instead of `sync()`. Child cards
render `checklistItems` joined to replica child records. Toggle, rename, and
other replica-backed fields use the same patch/completion commands as ordinary
tasks. Add item, delete, convert, promote, and relationship reorder stay
disabled with the existing connect-to-change copy.

### State, responsive, accessibility, and data contract

Desktop and 375 px keep the current checklist cards. Keyboard, touch, focus,
and reduced motion do not change. Empty, loading, read-only, pending-create,
and conflict states keep current copy except that a synced child is no longer
treated as missing while offline. Server authority is unchanged; replica
replay remains field-aware. No schema or MCP change.

### Verification plan

- Unit-test offline snapshot prepare, child replica patch/completion, and
  relationship commands remaining disabled.
- Replica-test that unplaced children hydrate on the parent and stay out of
  Braindump.
- Browser-test an expanded parent after disconnect: child cards remain usable
  and the unavailable-property error does not appear.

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

## Narrow follow-up: direct checklist capture and duration split placement

Reviewed: 2026-08-20

### User outcome and frequency

A person can type a checklist task as soon as task details opens and can find
the occasional Split action beside Planned time. Success means checklist entry
no longer begins with a reveal button and Split no longer consumes a second row
under the duration field.

### Existing journey and regression surface

The canonical child-task boundary, validation, rollback, parent relationship,
and expanded-card rendering remain unchanged. Checklist creation changes from
**Add item** -> type -> submit to type -> submit. Splitting remains one icon
activation followed by the existing focused dialog. The regression surface is
Copy, multiline paste, the 100-child limit, loading, pending, failure,
read-only/offline states, deletion focus, child nesting rejection, Planned time
layout, split eligibility, dialog cancellation, and focus return.

The accepted title-first Uredan composer already keeps an **Add a task** field
present and focused after Enter, and existing details labels already pair
bounded icon actions with their field. This applies those exact patterns, so
additional external workflow research would not change the decision.

### Options and rejected alternatives

1. Rename **Add item** without removing the reveal step. Rejected because it
   does not improve direct capture.
2. Reuse the full Planner composer. Rejected because its optional task
   properties cannot be applied by the checklist add command.
3. Put Split in a general overflow. Rejected because it obscures the field the
   action changes.
4. Use a persistent lightweight title composer plus a trailing icon-only Split
   action in the Planned time label row. Selected because it reduces capture by
   one step without changing canonical child or duration capabilities.

### Recommended integration and before/after steps

Place **Add a task** immediately after the Checklist header and before child
cards. Enter submits all non-empty lines, successful submission clears the
draft and keeps focus, Escape clears without hiding the field, and a failed
submission preserves the draft. Copy remains in the header. Limit, pending,
read-only, and offline states disable the input without removing it.

Place a Scissors-only **Split task** trigger at the trailing edge of the
**Planned time** label row. Keep the existing dialog, duration suggestions,
confirm/cancel flow, and disabled conditions.

### State, responsive, accessibility, and data contract

The composer and Split trigger retain 44 px coarse-pointer targets, shared
focus rings, complete accessible names, narrow-screen wrapping, and immediate
reduced-motion behavior. Deletion falls back to the persistent composer after
next/previous children. Neither change adds a nested checklist, mutation,
schema, ownership, entitlement, browser, application, or MCP contract.

### Verification plan

- Cover direct Enter submission, continued focus, multiline paste, failure
  preservation, limit/read-only disabling, Copy, and deletion fallback in the
  shared checklist story and focused browser test.
- Assert Split is icon-only, belongs to the Planned time label row, opens the
  unchanged dialog, returns focus, and preserves all disabled conditions at
  desktop and 375 px.
- Re-run checklist application/persistence coverage, shared accessibility,
  Storybook, focused Planner browser coverage, format, architecture, MCP, lint,
  typecheck, tests, and relevant builds.
