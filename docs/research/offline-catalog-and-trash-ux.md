# Offline Lists, labels, saved views, List order, and Trash Undo UX impact

Status: design gate for
[ADR 0055](../adr/0055-multi-entity-offline-replica-and-outbox.md)

Reviewed: 2026-11-08

Backlog items: LF-05, LF-15, LF-19, LF-20.

## User outcome and frequency

An owner who opened Uredan online once can keep organizing without a
connection:

- create, rename, recolour, re-icon, nest, reorder, archive, and restore Lists,
  global labels, List labels, and saved views;
- reorder tasks inside a List view;
- undo Move to Trash, and restore from the Trash view;
- see their real daily capacity, working hours, and planning increment in the
  Planner;
- browse the Trash view, saved views, and the inspector's checklist, reminder,
  and recurrence panels.

Each action finishes as soon as it is saved on the device, and survives reload.

Frequency:

- **Trash Undo** follows every Move to Trash.
- **Reordering inside a List** is a daily action for owners who keep ordered
  Lists.
- **Catalog edits** are weekly or rarer, but they cluster around reorganizing
  sessions, often on a laptop away from a reliable connection.

Success means none of these controls is disabled or failing offline, except
the ones listed below as staying online.

## Existing journey and regression surface

Traced in code on 2026-11-08 at `a8ceb83d`, with three read-only code surveys of
the replica, the database schema, and the service worker. The authenticated
app was not run for this design. Mock auth never calls `/api/sync` (LF-40), so
the offline paths cannot be exercised end to end until the implementation adds
live-mode coverage.

| Journey                         | Today                                                                                                                                                                                                            |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List create and edit (Tasks)    | Sidebar **New List**, then Edit List for name, icon, colour, and parent; overflow for Move up/down, Nest under previous, and Move out; sidebar drag for order and nesting. Each is one request, blocked offline. |
| Label and List-label management | The Labels section and the List's contextual label management. Each command is one request; the List-label picker is disabled offline.                                                                           |
| Saved views                     | Created from Filters and managed in the Tasks sidebar. The list lives only in React state; changes are blocked offline.                                                                                          |
| Order inside a List (Tasks)     | Named card actions or drag. One whole-List request; the moved card is read-only and every other direct reorder is disabled until it returns. Blocked offline.                                                    |
| Trash Undo                      | Undo in the Move to Trash toast. Planner fails offline with "Task wasn't restored"; Tasks blocks it with "Restoring from Trash needs a connection". The two send different versions.                             |
| Trash view                      | A server query. The replica projection is skipped for it.                                                                                                                                                        |
| Planner preferences             | Fetched on mount. Offline, the capacity bar and Timeline use defaults (360 minutes, 9:00–17:00, 5-minute increment).                                                                                             |
| Inspector panels                | Checklist, reminder, and recurrence panels fetch on open. Offline, only the cached checklist renders.                                                                                                            |

Adjacent journeys that must not regress:

- Planner and Tasks drag and drop, including keyboard moves;
- the List scope control and `includeDescendants` URLs (ADR 0046);
- the List removal confirmation and its Undo;
- saved-view execution;
- the conflict Review dialog and **Remove from queue**;
- read-only entitlement;
- sign-out fencing;
- the 2026-11-07 fixes that keep a cached catalog writable (LF-21, LF-26).

## Current pattern evidence

The accepted pattern is in [offline sync UX](./offline-sync-ux.md). Its
Todoist, Linear, and Notion evidence was revalidated on 2026-08-27. The
[local-first shell amendment](./local-first-authenticated-shell-ux.md) applied
it to the remaining task commands on 2026-11-07. This extends the same pattern
to more data. It adds no new workflow.

Revalidated on 2026-11-08 from first-party documentation:

- [Todoist's offline help](https://www.todoist.com/help/articles/use-todoist-while-offline-4rbaZw)
  promises offline add, delete, and edit for tasks. It shows an offline icon
  and syncs automatically on reconnection. It documents nothing about
  projects, labels, or filters offline, and warns that logging out before sync
  loses unsynced work.
- [Linear's offline documentation](https://linear.app/docs/get-the-app)
  stores changes locally and retries after reconnection, including across
  restarts. It shows a "Syncing" count only when many changes queue or sending
  is slow. It calls offline mode a failsafe, and its edits can overwrite newer
  teammate changes.

Both support quiet local completion with degraded-state-only visibility. Neither
documents conflict handling for organizational data. Uredan keeps its explicit
field-level conflicts so an offline rename never silently overwrites a newer
one. Further external research would not change the decision: the interaction
is unchanged, and only its availability changes.

## Options and rejected alternatives

- **Selected:** keep every control where it is and route it through the
  replica, with conflicts in the existing Review dialog.
- **Rejected: disable catalog editing offline with better copy.** This is
  today's behavior. It leaves organizing sessions dependent on the network.
- **Rejected: queue the existing requests in a service worker.** It has no
  merge, receipts, or tombstones, and ADR 0010 already rejected response-cache
  approaches.
- **Rejected: offline List removal.** Removal is permanent. It unassigns tasks,
  rewrites recurrence templates, deletes List labels, and refuses when a saved
  view references the List. Archive covers the offline need. ADR 0055 decision
  D3 records the alternative.
- **Rejected: editing planner preferences offline from Settings.** Settings
  stays server-authoritative under ADR 0025. The values are rarely changed.
  ADR 0055 decision D4 records the alternative.
- **Rejected: a separate "Trash (offline)" view.** The existing Trash view reads
  the new local store instead.

## Recommended integration and before/after steps

| Journey                    | Before (offline)                       | After                                                       | Step delta            |
| -------------------------- | -------------------------------------- | ----------------------------------------------------------- | --------------------- |
| Create or edit a List      | Blocked                                | Same steps; completes locally                               | 0                     |
| Nest or reorder Lists      | Blocked                                | Same drag or overflow action; completes locally             | 0                     |
| Label and List-label edits | Blocked                                | Same steps                                                  | 0                     |
| Saved-view edits           | Blocked                                | Same steps                                                  | 0                     |
| Reorder inside a List      | Blocked; online, the card is read-only | Same action; no read-only card; other reorders stay enabled | 0, and less waiting   |
| Undo Move to Trash         | Fails or is blocked                    | One step, as online                                         | from unavailable to 1 |
| Restore from Trash view    | Trash view does not load               | One step                                                    | from unavailable to 1 |
| Remove a List or label     | Blocked                                | Still blocked, with the existing "needs a connection" state | 0                     |

Online, every step count is unchanged. The only visible difference online is
that a reorder inside a List no longer locks the card while it saves.

## State, responsive, accessibility, and data contract

- **Offline.** All listed controls stay enabled once their mutation kind is
  advertised by the server. The existing offline notice counts the queued
  catalog changes with task changes ("Offline · N changes saved on this
  device"). Controls that stay online keep their existing disabled reason.
- **Before advertisement or during a server rollback.** Controls keep today's
  online path and offline state, so no control appears to work and then fails.
- **Loading.** A cached catalog renders immediately, as LF-21 requires. Before
  the first entity snapshot, the existing catalog blob is used. Before any
  cached preference exists, the Planner uses today's defaults without a
  spinner.
- **Empty.** An empty Trash, an empty saved-view list, and an empty List keep
  their current empty states.
- **Conflict.** Review lists catalog conflicts beside task conflicts with the
  existing layout and focus behavior. Two actions are new, and both are
  ordinary buttons in that dialog:
  - **Use existing** for a name that already exists. It re-points this
    device's queued references to the existing label, view, or List.
  - **Restore as new task** for a Trash Undo whose task was deleted forever on
    another device.

  A queued change that depends on a create needing attention is listed under
  it, and **Remove from queue** removes both.

  Refined on 2026-12-08 with the entity-mutation plumbing (B0). No kind is
  turned on yet, so nothing below is reachable until the first one is:

  - A held change appears under its create, in **Waiting for this · N**, with
    its task's title and attempted change. It is not repeated in its task's
    queue group. When that task also has changes that are not held, the group
    says how many more wait under the create, and its **Remove from queue**
    still removes every queued change of the task, so the reviewed set matches
    the stored queue.
  - **Discard local change** on a create that needs attention sets its
    dependents aside, where **Restore to queue** brings each task's changes
    back.
  - **Remove from queue** on a create that is still queued sets the create
    aside. Its dependents are then held and listed under it in **Set aside**.
    That section adds one button, **Discard saved attempt**, for a set-aside
    create only. It discards the create together with the rest of that
    entity's set-aside changes, which cannot apply without it, and sets the
    dependents aside. **Restore to queue** returns the create, and the
    dependents upload after it.
  - A queued or conflicted entity change is titled by the name it sets, then
    the stored name, then its kind ("List"). Until a kind adds its own
    wording, the change reads "Create List “Errands”", "Archive label",
    "Move List", or "Change saved view". Entity changes offer no **Try my
    change again** yet; each kind adds its own retry.
  - The new button and list follow the dialog's existing keyboard order,
    focus, and disabled-while-working behavior. The result message takes
    focus like other queue decisions. At 375 px the held list wraps like a
    task group.

- **Error.** A storage write failure rolls back only that command and uses the
  existing unsafe-storage notice. A permanent server rejection keeps the
  attempted value in Review.
- **Read-only entitlement.** Unchanged. The client stops new writes at the known
  access end, and the server rejects late uploads into Review.
- **Destructive.** Move to Trash keeps its Undo. Delete forever, Empty Trash,
  and List or label removal stay online with their existing confirmations.
- **Keyboard, touch, focus.** No control, accessible name, or focus target
  changes. Undo returns focus as today. A List reorder keeps focus on the moved
  card's handle, and no longer loses it to a read-only state.
- **Narrow viewport and reduced motion.** No layout change and no new
  animation. At 375 px the compact List selector and Trash view behave as
  today.
- **Data.** The server stays authoritative. IDs are generated on the device.
  Archived Lists and labels are filtered out of pickers. All new stores are
  cleared by the session-ending fence.

## Verification plan

- **Unit:**
  - entity mutation materialization: create, update, move, and archive;
  - dependency holding and Review grouping;
  - local cancel of an unsent `delete` on Undo;
  - the provisional List-order key and the Planner-slot mirror;
  - entity floors and snapshot staging;
  - the Dexie version 5 migration from `taskMetadataCatalog`.
- **Server integration (PostgreSQL):**
  - union revision allocation and the cursor anchor;
  - entity change coverage for every catalog writer, enforced by a contract
    test;
  - an entity-only revision skipped by a revision-2 client;
  - snapshots at head;
  - name collisions, cycle and depth rejections, and delete-wins;
  - restore after trash, after restore, and after delete forever;
  - List removal paged in one revision.
- **Playwright, one worker, live mode (LF-40):** go offline in Tasks, then:
  - create and nest a List, reorder it, create a label and assign it,
    reorder tasks inside the List, trash a task and undo, and restore another
    from the Trash view;
  - reload offline and confirm everything is still there;
  - reconnect and confirm server state.

  Repeat on a 375 px touch viewport and in WebKit.

- **Two tabs:** the same rename conflict, and a dependency held behind a
  conflicted create.
- **Regression:** re-run the Planner and Tasks drag-and-drop, keyboard move,
  List hierarchy, saved-view, Trash, conflict Review, sign-out, and read-only
  suites. Confirm unchanged step counts online at desktop and 375 px.

## Amendment 2026-12-08: a queued change to a removed List or label

This is a narrow extension of the conflict state above, made before Track B's
catalog kinds turn on. It applies to the two existing task commands that
reference catalog entities: `assign-list` and `set-labels`.

### Existing journey and regression surface

Traced in code and in the PostgreSQL dispatch characterization on
2026-12-08 at `2b30c09f`:

- A task is assigned to a List, or given a label, on this device.
- The List or label is removed on another device before this device syncs.
- The upload fails with HTTP 500 and stores no receipt, so the change can never
  settle. Every later queued change stays behind it, and the sync notice keeps
  reporting a failure the owner cannot act on.
- An archived label in the same position also returned 500. An archived List
  returned a `changed-field` conflict only when the List version had moved.

The regression surface is the conflict Review dialog, **Discard local change**,
and the other changes waiting in the same queue.

### Decision

ADR 0055 ("Delete wins", and "Archive and restore") already decides the outcome,
so no new pattern evidence is needed:

- A removed List or label settles as a receipted `deleted` conflict on `listId`
  or `labels`. The task stays active, and the server's current task is returned
  with it.
- An archived List or label settles as a `changed-field` conflict on the same
  field, whatever List version the device last read.

The conflict appears in the existing Review dialog, with the existing layout,
focus, and actions. Only its summary differs, because the task itself was not
removed:

- "This change used a List that was removed on another device. Your attempted
  change is retained below."
- "This change used a label that was removed on another device. Your attempted
  change is retained below."

**Discard local change** is the only action for a removed reference, because
retrying would send the same reference again. Discarding keeps the server's
List and labels for the task.

An archived reference is named, and **Try my change again** is offered only
once the List or label is restored, because until then a retry conflicts again
(review of #796):

- "This change used the List “Errands”, which was archived on another device.
  Restore the List to try the change again."
- "This change added the label “Waiting”, which was archived on another
  device. Restore the label to try the change again."

The dialog tells an archived reference from a stale one with the Lists and
labels this device last read: a List marked archived there, or an added label
missing from the active global labels when the server still holds the labels
the change started from. It rereads them whenever a conflict arrives. Without
that catalog, or with a List the device has not yet seen archived, it shows the
generic changed-field summary and keeps the retry, as before.

Step delta: the standard flow is unchanged. A change that previously blocked
the queue now costs one Review decision.

States:

- **Older clients.** An older build shows its generic "This task was removed on
  another device" summary for the same result. The copy is wrong, but the queue
  drains and **Discard local change** behaves correctly, which is better than
  a request that fails forever.
- **Responsive, keyboard, touch, reduced motion.** No layout, control, or focus
  change.
- **Read-only.** Unchanged.

### Verification

- Unit: each sync handler settles a removed List, a removed label, and an
  archived label as described, without calling the generic conflict mapping.
- Component: the Review dialog shows the reference copy, keeps the task-removed
  copy for a removed task, and offers no retry for either. It names an archived
  List or label and offers a retry only once the catalog shows it restored.
- PostgreSQL: the dispatch characterization records a 200 response with a
  receipted `deleted` conflict for each reference.
- PostgreSQL: a List or label removed after this device saw it settles as a
  `deleted` conflict, and a resend of the same batch replays it with the same
  complete server task (List, labels, and due date), so the rollback keeps them.
- Unit: List assignment to an archived List is a `TaskListConflictError` (REST
  409 `list_conflict`), not a missing List (404); the replica rollback of a
  removed-reference conflict keeps the server's List and labels.

## Amendment 2026-12-10: every conflict carries the complete server task

### Existing journey and regression surface

Traced in code and in PostgreSQL on 2026-12-10:

- A change queued on this device conflicts with the server: a title or
  Timeline edited elsewhere, a completion undone elsewhere, a placement,
  completion, or move to Trash the canonical rules refuse, or a create whose
  task already exists.
- The first response built its `serverTask` from the `tasks` row alone, so it
  had no List, labels, due date, checklist, or reminder. A replay of the same
  receipt was already complete (review of #796).
- The device stores `serverTask` as its server copy and rolls the task back to
  it. The task moved to Braindump and lost its labels and due date, and nothing
  repaired that, because a conflict does not advance the revision.

The regression surface is the rollback and the Review dialog.

### Decision

Every conflict carries the task as a pull sends it. This restores the state
the server already holds, so it needs no new pattern evidence. The Review
dialog, its copy, its actions, and the standard flow are unchanged. Step delta:
none.

States: offline, read-only, keyboard, touch, narrow viewport, and reduced
motion are unaffected, because nothing in the interface changes. An older
client receives the same field names it already reads from pulls.

### Verification

- PostgreSQL: the first response to a conflict for `patch` (a stale title, and
  a Timeline start the canonical rules refuse), `correct-completed-timeline`,
  `place`, `set-completion`, `delete`, and `create` carries the task's List,
  labels, and due date. Every case fails without the change.
- PostgreSQL: the dispatch characterization is re-recorded. Only
  `organizationSortKey` moves in its conflicts, from null to the task's order.
- Unit: each handler passes only its error and fields to the canonical mapping,
  which always returns the complete task.

## Amendment 2026-12-13: Retry for List changes

### User outcome and frequency

Sometimes a List change made offline conflicts with a change made on another
device. Today Review offers only **Discard local change** for it. With this
amendment the owner can try a rename, icon or color change, move, archive, or
restore again instead of recreating it. The case is rare: it needs an offline
List edit and a concurrent edit elsewhere. No List kind is turned on yet, so
nothing here is reachable until the List turn-on change.

### Existing journey and regression surface

A List conflict appears in the existing Review dialog. B0 deferred its Retry
("each kind adds its own retry"). Its summary uses the general task wording
("The same task field changed elsewhere", "This task was removed"), and its
attempted change reads "Change List" or "Create List". The regression surface
is Review's existing Retry rules for task, Status, List-label, and checklist
changes, the changes held under a create, and **Set aside**.

### Current pattern evidence

The interaction is the accepted **Try my change again** in
[offline sync UX](./offline-sync-ux.md). The Status and List-label amendment in
[offline status and List label assignment UX](./offline-status-and-list-label-assignment-ux.md)
and [offline checklist operations UX](./offline-checklist-operations-ux.md)
refined it on 2026-11-08 for changes without a task-field compare-and-set:

- Retry rebuilds the owner's intent over what the device shows now.
- It never sends fewer changes than the owner made.
- Review offers it exactly where the rebuild queues.

These were revalidated on 2026-12-13. The first-party Todoist and Linear
documentation revalidated above on 2026-11-08 documents no conflict handling
for organizational data. Further external research would not change the
decision: the interaction is unchanged, and only which conflicts offer Retry,
and their wording, change.

### Decision

Review offers **Try my change again** on a List conflict when the same rebuild
the replica runs would queue. Review runs it over this device's projected
Lists, the server's Lists with this device's queued changes folded in, which
load with Review's reference catalog. Without them (the `list` entity kind is
not served), Review offers no List Retry.

- **Rename, icon, or color** (`list-update`). Retry sends the same values,
  expecting the List's current ones. Review says which detail changed on
  another device ("This List's name changed on another device."). When the
  List already shows the attempted values, Retry clears the conflict without
  queueing anything.
- **Move** (`list-move`). Retry sends the same destination and neighbours.
  The server applies the usual fallbacks when a neighbour is gone. Review
  offers Retry only while the destination List exists, is active, and can
  hold the List within four levels. Otherwise it says why, and offers only
  Discard: the destination was archived ("Restore that List to try the change
  again"), it was removed, or the move would nest Lists too deeply.
- **Archive or restore** (`list-set-archived`). Retry sends the same state.
  When the List is already in it, Retry clears the conflict.
- **Create** (`list-create`). It gets no Retry. The changes that wait for a
  create are queued before it, so a create queued again would upload after
  them. Discard sets them aside, as today, where **Restore to queue** brings
  them back. A create whose List identity is taken says "This List was removed
  on another device, or its identity is already in use, so it cannot be
  created again." One whose parent List was archived says "The List it belongs
  in was archived on another device."; one whose parent was removed, or which
  would nest too deeply, says so.
- **Removed List** (`deleted`, `not-found`). Review says "This List was removed
  on another device." and offers only Discard.
- **List not synced yet.** A change to a List whose create is still queued has
  no revision to rebuild on. Review says so and offers only Discard until it
  syncs.
- Retry never narrows the change. It keeps every field the owner changed, and
  a change it cannot rebuild stays for Discard.
- The attempted change gets List wording:
  - `Rename to “Errands”`, `Change icon`, or `Change color`, joined with " · ";
  - `Reorder List`, `Move List into another List`, or `Move List to the top
level`;
  - `Archive List` or `Restore List`;
  - `Create List “Errands”`.

  The card's title is the name the change sets, else the List's stored name.

The standard flow's step delta is zero. A List conflict gains the existing
Retry button where it can succeed.

### State, responsive, accessibility, and data contract

- **Keyboard, focus, touch, reduced motion, and 375 px.** Unchanged. Retry is
  the existing button, in the same place and order, with the same
  disabled-while-working state.
- **Loading.** The projected Lists load with the reference catalog when Review
  opens or a conflict arrives. Until they load, a List conflict shows Discard
  only, as archived-reference conflicts already do.
- **Error.** A rebuild that cannot queue keeps the conflict and shows the
  existing message. Review avoids this by offering Retry only where the
  rebuild queues.
- **Read-only.** Retry of a read-only rejection still needs writable access.
- **Data.** The server stays authoritative. A rebuilt change carries the List's
  current revision as its base, and the server applies its own rules again.

### Verification plan

- Unit: the List Retry plan per kind. It queues the same intent over the current
  List, clears an already-applied change, and refuses a missing, archived, or
  too-deep destination or a removed List.
- Unit, replica: **Try my change again** re-queues each edit kind with a fresh
  base revision, instead of dropping it. An already-applied change clears the
  conflict, a change that cannot be rebuilt keeps it, and a create is never
  retried.
- Component: Review's List wording per kind and reason, and Retry offered
  exactly where the plan queues. The existing Review tests stay unchanged.
- The List turn-on change verifies the whole journey in the running app.

## Amendment 2026-12-13: List edits in the Tasks sidebar

### User outcome and frequency

This applies the design above to the Tasks sidebar's List controls, the first
catalog kind wired to the replica (Track B, B1b). Once the List kinds are
turned on, an owner can create, edit, nest, reorder, archive, and restore
Lists without a connection, and each change finishes when it is saved on the
device. Catalog edits are weekly or rarer but cluster in reorganizing
sessions. No kind is turned on here: until the List turn-on change, every
control behaves exactly as today.

### Existing journey and regression surface

Traced in code on 2026-12-13 at `92a53763`. The authenticated app was not run:
no List kind is advertised in any environment yet, so the new path is not
reachable in the running app. Its whole-journey check belongs to the List
turn-on change (see Verification). Every List control in the sidebar sends
one request:

| Control                                                                 | Request today                                       |
| ----------------------------------------------------------------------- | --------------------------------------------------- |
| **Create a List**                                                       | `POST /api/task-system/lists`                       |
| **Edit List** (name, icon, colour, parent)                              | `PATCH …/lists/{id}`, action `rename`               |
| **Archive List**, **Restore**, and the archive toast's **Undo**         | `PATCH …/lists/{id}`, action `archive` or `restore` |
| **Move up**, **Move down**, **Nest under previous**, **Move out**, drag | `PUT …/lists/reorder` with the whole active order   |
| **Delete List** and the toast's **Undo** for an empty List              | `DELETE …/lists/{id}`, then `POST` with its ID      |
| Custom List icon                                                        | `PUT` or `DELETE …/custom-icon`                     |

Offline, all of these are disabled with "Connect to the internet to change
Lists.". The sidebar reads the server's Lists and, when that fails, the
catalog saved on the device (LF-21, LF-26).

Adjacent journeys that must not regress: the List hierarchy rules and keyboard
moves, the List scope control, List removal and its confirmation, List labels,
saved views that reference a List, the conflict Review dialog, read-only
entitlement, and the offline shell.

### Current pattern evidence

This is the accepted design above, revalidated with Todoist and Linear on
2026-11-08, and applied the same way as the Status choice in
[offline status and List label assignment UX](./offline-status-and-list-label-assignment-ux.md):
a command saves on the device only while its kind is advertised, and keeps
today's online path otherwise. Further research would not change the
decision, since the controls and their steps are unchanged.

### Decision

- **Saving on the device.** While the server advertises `list-create`,
  `list-update`, `list-move`, and `list-set-archived`, and the replica holds
  the List snapshot, the List edits in the table save on the device, online or
  offline, and sync later. Delete and the custom icon stay online.
- **All four kinds or none.** With only some of the four advertised, every
  List control keeps its online request, whichever kind it writes, and the
  sidebar shows the server's Lists. A List created on the device would
  otherwise be missing from the sidebar until sync, and a later online edit
  could address a List the server does not have yet. The four are turned on
  together.
- **What the sidebar shows.** While List edits save on the device, the
  sidebar shows the replica's Lists: the server's Lists with this device's
  queued changes. A queued change always shows. A change the page makes
  online holds until the replica's next sync brings it:
  - a List removed by **Delete List** stays removed;
  - its **Undo** shows the List again;
  - a newer version, such as after a custom icon change, stays shown.

  Known limit: a List deleted online while it has a change queued on this
  device shows again until the replica's next sync, because a queued change
  always shows. That sync removes it, and its queued change goes to Review as
  in the amendment of 2026-12-08.

- **Edit List.** An edit that changes the parent saves the field changes and a
  move to the end of the new parent, as the online edit does. Both save
  together.
- **Reordering.** A reorder, nest, move out, or drag that moves one List saves
  one move between its new neighbours. Any other reorder keeps the online
  request. A List shown at the top level because its parent is archived is
  never a neighbour: the server keeps it under that parent, so a drop beside
  it lands beside the nearest List that is really at the top level.
- **Stays online.** **Delete List**, its Undo, and custom List icons keep their
  requests and their offline state ("Connect to the internet to change
  Lists."). Label management is unchanged until labels are wired (B2).
- **Before saving on the device.** Before the kinds are advertised, before the
  first List snapshot, and after a server rollback, every control keeps
  today's request and offline state. No control appears to work and then
  fails.
- **Refusals.** A change the device can already tell the server would refuse
  saves nothing and shows the existing error line:
  - an empty name, or one over 100 characters;
  - a destination List that is missing or archived;
  - a move under the List itself or one of its sublists;
  - a move that nests Lists more than four levels deep.

  Each refusal uses the server's words.

  A conflict with another device goes to Review, which offers Retry for List
  edits (#853).

The step delta is zero online and offline.

### State, responsive, accessibility, and data contract

- **Offline.** The controls in the table stay enabled. The offline notice
  counts queued List changes with task changes. **Delete List** keeps its
  disabled state and reason.
- **Loading.** The saved catalog renders first, as today. The replica's Lists
  replace it once its List snapshot is held.
- **Empty.** The sidebar's empty Lists section is unchanged.
- **Error.** A failed save on the device changes nothing, and uses the existing
  error line and the unsafe-storage notice.
- **Read-only.** Unchanged: read-only access disables every List control.
- **Keyboard, touch, focus.** No control, accessible name, or focus target
  changes. Focus returns as today after a form closes.
- **Narrow viewport and reduced motion.** No layout change and no animation.
- **Rollback.** A change the server refuses later stays in Review with the
  attempted value. The sidebar then shows the server's List.
- **Destructive.** Archive keeps its Undo. Delete stays online with its
  confirmation.

### Verification

- Unit, `task-commands/catalog.ts`. Each command:
  - saves on the device while all four List kinds are advertised and the List
    snapshot is held;
  - keeps the online path otherwise, including with only some kinds
    advertised, or needs a connection offline;
  - refuses what the server would refuse, saving nothing.

  Also unit: the single-move rule for reorders, the read of the replica's
  Lists, and how the sidebar holds online changes until the replica syncs.

- Component, Tasks. With the List kinds advertised:
  - offline, the List controls are enabled and save on the device;
  - **Delete List** stays disabled.

  Without all four, today's offline state is unchanged, and online, with
  `list-create` advertised alone, **Create a List** keeps its request and
  queues nothing.

- The List turn-on change runs the whole journey in live mode, at desktop and
  375 px: offline create, edit, nest, reorder, archive, and Undo, then reload,
  then reconnect.

## Amendment 2026-12-13: Retry for label changes

### User outcome and frequency

Sometimes a label change made offline conflicts with a change made on another
device. Today Review offers only **Discard local change** for it. With this
amendment the owner can try a rename, icon or color change, reorder, archive,
or restore again instead of redoing it. This covers global labels and
List-scoped labels. The case is rare: it needs an offline label edit and a
concurrent edit elsewhere. No label kind is turned on yet, and nothing queues a
label change until the Tasks sidebar wiring (B2b), so nothing here is reachable
until the label turn-on change.

### Existing journey and regression surface

A label conflict appears in the existing Review dialog with the general entity
wording ("Change label", "Create label “Errands”"). Its summary is the general
task wording. The regression surface is:

- Review's existing Retry rules for task, Status, List-label, checklist, and
  List changes;
- the changes held under a create;
- **Set aside**;
- the List Retry plan, whose sort and anchor helpers this change moves into a
  shared module without changing their behaviour.

### Current pattern evidence

The interaction is the accepted **Try my change again** in
[offline sync UX](./offline-sync-ux.md), as the List amendment above applies
it. Those rules were revalidated on 2026-12-13:

- Retry rebuilds the owner's intent over what the device shows now.
- It never sends fewer changes than the owner made.
- Review offers it exactly where the rebuild queues.

Labels follow the List amendment with two differences. A label's List is fixed
when it is created, so a label never moves between scopes. And a label name
must be unique across all of the owner's labels. External research would not
change the decision: the interaction is unchanged, and only which conflicts
offer Retry, and their wording, change.

### Decision

Review offers **Try my change again** on a label conflict when the rebuild the
replica runs would queue. Review runs it over two things, both loaded with its
reference catalog:

- this device's projected labels: the server's labels with this device's queued
  changes folded in;
- its projected Lists.

Without the labels (the `label` entity kind is not served), Review offers no
label Retry.

- **Rename, icon, or color** (`label-update`).
  - Retry sends the same values, expecting the label's current ones.
  - Review says which detail changed on another device ("This label's name
    changed on another device.").
  - When the label already shows the attempted values, Retry clears the
    conflict without queueing anything.
  - When another label already has the attempted name, Review says so ("Another
    label is already named “Errands”.") and offers only Discard. It reads the
    name from the labels this device shows, archived ones included, and from
    the server's `already-exists` answer when this device does not show the
    other label yet.
- **Reorder** (`label-move`).
  - Retry sends the same neighbours. The server applies the usual fallbacks
    when a neighbour is gone or was archived.
  - When the label already sits where the move put it, Retry clears the
    conflict.
- **Archive or restore** (`label-set-archived`). Retry sends the same state.
  When the label is already in it, Retry clears the conflict.
- **A List-scoped label whose List was archived or removed.** The server
  refuses every change to such a label.
  - Archived List: Review says "This label's List “Work” was archived on
    another device. Restore that List to try the change again." and offers
    only Discard. Without the List's name it says "This label's List".
  - Without the Lists this device shows, Review leaves the List to the server,
    as the rebuild does.
  - Removed List: Review says the List was removed, and offers only Discard.
- **Create** (`label-create`). It gets no Retry, for the same reason as a List
  create: the changes waiting for it were queued before it. Discard sets them
  aside, as today. Review's wording by reason:
  - identity or name taken: "This label's name is already in use, or its
    identity is, so it cannot be created again.";
  - List archived: "The List it belongs in was archived on another device.";
  - List removed, or the scope full: "The List it belongs in was removed, or it
    already has 500 labels." For a global label: "You already have 500
    labels."
- **Removed label** (`deleted`, `not-found`). Review says "This label was
  removed on another device." and offers only Discard.
- **Label not synced yet.** A change to a label whose create is still queued
  has no revision to rebuild on. Review says so and offers only Discard until
  it syncs.
- The attempted change gets label wording:
  - `Rename to “Errands”`, `Change icon` or `Remove icon`, `Change color`,
    joined with " · ";
  - `Reorder label`;
  - `Archive label` or `Restore label`;
  - `Create label “Errands”`.

The card's title is the name the change sets, else the label's stored name.

The standard flow's step delta is zero. A label conflict gains the existing
Retry button where it can succeed.

### State, responsive, accessibility, and data contract

- **Keyboard, focus, touch, reduced motion, and 375 px.** Unchanged. Retry is
  the existing button, in the same place and order, with the same
  disabled-while-working state.
- **Loading.** The projected labels load with the reference catalog when Review
  opens or a conflict arrives. Until they load, a label conflict shows Discard
  only, as List conflicts already do.
- **Error.** A rebuild that cannot queue keeps the conflict and shows the
  existing message.
- **Read-only.** Retry of a read-only rejection still needs writable access.
- **Data.**
  - The server stays authoritative. A rebuilt change carries the label's
    current revision as its base, and the server applies its own rules again:
    uniqueness, scope, active List, and anchors.
  - A rebuilt reorder carries a provisional key computed as the server
    computes its own: the integer midpoint when every sibling has a key, else
    the renumbered position.
- **Reorder that renumbers the scope.** The server renumbers a scope's active
  labels when one of them has no key, which every label created online lacks,
  so the first reorder of a scope always renumbers it. It also renumbers when no
  integer midpoint fits between the new neighbours' keys. This device now does
  the same in that revision, for a queued move and for a settled one: it keys
  the scope's active labels in their new order. Otherwise the moved label alone
  would have a new key and show out of place until sync. B2b's sidebar reorder relies on this, and so does Retry.

### Verification plan

- Unit, the label Retry plan per kind:
  - it queues the same intent over the current label;
  - it clears an already-applied change;
  - it refuses a removed or unsynced label, an archived or removed List, and a
    taken name;
  - its provisional reorder key matches the server's integer midpoint and
    renumbering.
- Unit, replica folds: a move in a scope without keys, or between neighbours
  with adjacent keys, keys the whole scope, only that scope's active labels,
  both while queued and once settled. A move that takes an integer midpoint
  changes only the moved label.
- Unit, the shared order helpers: List Retry and the List commands give the
  same results as before (the existing List suites, unchanged).
- Unit, replica: **Try my change again** re-queues each label edit kind with a
  fresh base revision. An already-applied change clears the conflict, one that
  cannot be rebuilt keeps it, and a create is never retried.
- Component: Review's label wording per kind and reason, and Retry offered
  exactly where the plan queues. The existing Review tests stay unchanged.
- The label turn-on change verifies the whole journey in the running app.

## Amendment 2026-12-13: label edits in the Tasks sidebar

### User outcome and frequency

This applies the List design of the amendment "List edits in the Tasks
sidebar" to labels (Track B, B2b). Once the label kinds are turned on, an
owner can create, rename, recolour, change the icon of, reorder, archive, and
restore labels without a connection, both global labels in the sidebar's
Labels section and a List's labels in its List-label manager. Each change
finishes when it is saved on the device. Label edits are weekly or rarer and
cluster in reorganizing sessions, like List edits. No kind is turned on here:
until the label turn-on change, every control behaves exactly as today.

It ships in two changes, B2b1 for global labels and B2b2 for the List-label
manager, under this one decision. The label kinds are turned on only after
both, so no one sees one surface saving on the device while the other needs a
connection.

### Existing journey and regression surface

Traced in code on 2026-12-13 at `3585471d` (#876). The authenticated app was
not run: no label kind is advertised in any environment yet, so the new path
is not reachable in the running app. Its whole-journey check belongs to the
label turn-on change (see Verification).

Global labels: every control goes through one function, `applyLabelCommand`,
or the reorder request:

| Control                                            | Request today                                        |
| -------------------------------------------------- | ---------------------------------------------------- |
| **Create a label** (name, colour, icon)            | `POST /api/task-system/labels`, command `create`     |
| **Rename**, **Change color**, **Change icon**      | the same, commands `rename`, `set_color`, `set_icon` |
| **Archive**, the toast's **Undo**, and **Restore** | the same, commands `archive`, `restore`              |
| **Move up**, **Move down**, and drag               | `PUT …/labels/reorder` with the whole active order   |
| **Delete permanently** (typed confirmation)        | `DELETE …/labels/{id}`                               |
| Custom label icon                                  | `PUT` or `DELETE …/labels/{id}/custom-icon`          |

A List's labels: the List-label manager's create, rename, colour, icon,
archive, and restore go through `applyListLabelCommand`
(`POST …/lists/{id}/labels`). Its permanent removal and custom icons use their
own requests. It has no reorder.

Offline, every global label control is disabled (the create button's title is
"Labels are unavailable for editing"), and the List-label manager is disabled
with "Connect to the internet to change List labels.". The sidebar shows the
labels it last read.

Adjacent journeys that must not regress: the label filter and its match mode,
the archive toast ("Its filter remains active"), permanent deletion and its
confirmation, custom icons, saved views that reference a label, label
assignment in the Labels pickers (Track C), the task details' inline
**Create label**, the conflict Review dialog and its label Retry (#876),
read-only entitlement, and the offline shell.

### Current pattern evidence

This is the accepted design above, revalidated with Todoist and Linear on
2026-11-08 and applied to Lists in the amendment "List edits in the Tasks
sidebar". Labels use the same controls, steps, and saving rule, so further
research would not change the decision.

### Decision

- **Saving on the device.** While the server advertises `label-create`,
  `label-update`, `label-move`, and `label-set-archived`, and the replica
  holds the label snapshot, the label edits in the tables above save on the
  device, online or offline, and sync later. A label that was moved this way
  shows in its new place at once.
- **All four kinds or none.** With only some of the four advertised, every
  label control keeps its online request, whichever kind it writes, and shows
  the server's labels, as for Lists.
- **What the sidebar shows.** While label edits save on the device, the Labels
  section and the List-label manager show the replica's labels: the server's
  labels with this device's queued changes. They hold the page's own online
  changes (Delete, a custom icon) until the replica's next sync, as the List
  overlay does. The page's read of the active Lists' active labels then adds
  to the List labels instead of replacing them, so it does not hide a List's
  archived labels (B2b2). It still drops a label it covers and leaves out
  when the replica does not hold that label, such as one another device
  created and deleted before this device synced; a label the replica holds
  stays until the replica changes it. Without all four kinds, each read
  replaces the active labels of the Lists it reads and keeps their archived
  labels, which only the List-label manager's own read loads, so an open
  manager's Archived section no longer empties after a sync. An archived
  label that another device deletes permanently therefore stays in an open
  manager until it reads its List again. Its **Restore**, **Archive**, or
  **Delete permanently** then gets the server's 404, and the manager reads
  the List's labels again and says "This label no longer exists. The List’s
  labels were reloaded." instead of the generic "The requested item was not
  found.".
- **One field per control.** Rename, colour, and icon each save one
  `label-update` with the field's current value as its expected value, as
  their requests do today.
- **Reordering.** **Move up**, **Move down**, and a drag move one label: they
  save one move between its new neighbours. When the move renumbers its scope,
  because some label has no key yet or no integer midpoint fits, the device
  keys the whole scope as the server does (#876). A reorder that moves more
  than one label keeps the online request.
- **Stays online.** Delete permanently and custom label icons keep their
  requests and offline states. **Create** in task details' Labels picker
  saves on the device under the same rule; see the amendment "Create and
  apply in task details" below.
- **Known limit.** The Labels pickers keep listing the labels this device last
  read from the server, so a label created on the device can be assigned once
  it has synced. Track B's B7 closes it (see "Create and apply in task
  details").
- **Before saving on the device.** Before the kinds are advertised, before the
  first label snapshot, and after a server rollback, every control keeps
  today's request and offline state. No control appears to work and then
  fails.
- **Refusals.** A change the device can already tell the server would refuse
  saves nothing and shows the existing error line, in the server's words:
  - an empty name, or one over 100 characters;
  - a name another label already has, in any scope and archived included: "A
    label with that name already exists.";
  - a 501st label: "At most 500 labels can be active or archived.";
  - a label that is missing: "The label was not found.";
  - for a List's label, a List that is missing or archived.

  A conflict with another device goes to Review, which offers Retry for label
  edits (#876).

The step delta is zero online and offline.

### State, responsive, accessibility, and data contract

- **Offline.** The controls in the tables stay enabled. The offline notice
  counts queued label changes with task changes. Delete permanently and custom
  icons stay disabled. Delete permanently now says why, beside an enabled
  Restore: the Archive view's Labels section shows "Deleting a label
  permanently needs a connection.", and the button stays focusable and is
  described by that note, as Track E's offline file controls are. Delete List
  (B1b) gets the same treatment in the List menu: its item reads "Needs a
  connection" on a second line and is described by it. The List-label manager
  matches the Labels section (B2b2): its Archived heading is followed by
  "Deleting a label permanently needs a connection.", which describes each
  focusable Delete permanently, and its custom icon field says "Connect to the
  internet to change a custom label icon.". While its labels cannot save on
  the device, the manager keeps today's single reason, "Connect to the
  internet to change List labels.", and every control stays disabled.
- **Loading.** The labels last read render first, as today. The replica's
  labels replace them once its label snapshot is held.
- **Empty.** The empty Labels section and the empty List-label manager are
  unchanged.
- **Error.** A failed save on the device changes nothing, and uses the existing
  error line and the unsafe-storage notice.
- **Read-only.** Unchanged: read-only access disables every label control.
- **Keyboard, touch, focus.** No control or focus target changes, except that
  an unavailable deletion offline stays reachable: Delete permanently by Tab,
  and Delete List by the menu's arrow keys, as Base UI menu items already are.
  Each is described by its reason. Focus returns as today after a form closes.
- **Narrow viewport and reduced motion.** No layout change and no animation.
- **Rollback.** A change the server refuses later stays in Review with the
  attempted value, and the sidebar then shows the server's label.
- **Destructive.** Archive keeps its Undo toast. Delete stays online with its
  typed confirmation.

### Verification

- Unit, the label commands in `task-commands/`. Each command:
  - saves on the device while all four label kinds are advertised and the
    label snapshot is held;
  - keeps the online path otherwise, including with only some kinds
    advertised, or needs a connection offline;
  - refuses what the server would refuse, saving nothing.

  Also unit: the single-move rule for reorders, the read of the replica's
  labels, and the overlay that holds online changes until the replica syncs.

- Component, Tasks. With the label kinds advertised:
  - offline, the label controls are enabled and save on the device;
  - Delete permanently and custom icons stay disabled. Delete permanently
    stays focusable, is described by its connection note, and opens nothing
    when pressed. Delete List is reached by the arrow keys and described by
    its "Needs a connection" line.
  - in the List-label manager (B2b2), offline, create, archive, and restore
    save on the device for that List; Delete permanently stays focusable and
    described, and the custom icon field says it needs a connection. Online,
    create saves on the device too, and a read of the active labels that lands
    while the manager is open keeps its archived labels and the labels the
    replica holds, and drops an active label only the page had read. Without
    all four, that read still drops a label deleted on the server, and the
    manager keeps its archived labels.

  Without all four, today's offline state is unchanged, and online, with
  `label-create` advertised alone, **Create a label** keeps its request and
  queues nothing. The List-label manager keeps "Connect to the internet to
  change List labels." offline, and its **Create label** keeps its request
  online.

- The label turn-on change runs the whole journey in live mode, at desktop
  and 375 px: offline create, rename, recolour, reorder, archive and Undo, and
  a List's label edits, then reload, then reconnect.

## Amendment 2026-12-13: Trash Undo and the Trash view offline

### User outcome and frequency

This is Track B step B4 of the accepted design above: **Undo** after Move to
Trash, **Restore** in the Trash view, and browsing Trash, without a
connection. Undo follows every Move to Trash. The Trash view is visited
rarely, usually to recover something deleted by mistake.

It ships behind two default-off switches, turned on in this order:

1. the `trashed-task` entity kind: the Trash view reads from the device;
2. the `restore` mutation kind (gated by `trashed-task`): Undo and Restore
   save on the device.

Until the owner turns a switch on, the switched behavior is today's. One part
needs no switch, because nothing reaches the server: **local cancel**. An Undo
whose Move to Trash has not left this device removes the queued `delete` and
puts the task back, in one transaction (ADR 0055, "Task restore").

### Existing journey and regression surface

Traced in code on 2026-12-13 at `bf7450fc` (#894). The authenticated app was
not run: neither kind is advertised in any environment, so the switched path
is not reachable in the running app. Its whole-journey check belongs to each
turn-on change (see Verification).

| Journey                  | Today                                                                                                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Move to Trash (Planner)  | The replica queues `delete` and syncs at once. The toast "Moved … to Trash" offers **Undo**.                                                                                                                         |
| Undo (Planner)           | `PATCH …/tasks/{id}` `restore` with the task's version guessed as one higher. Offline, or before the `delete` reaches the server, it fails with "Task wasn’t restored".                                              |
| Move to Trash (Tasks)    | The replica queues `delete`; the toast offers **Undo**.                                                                                                                                                              |
| Undo and Restore (Tasks) | `PATCH …/tasks/{id}` `restore` with the version shown. Offline, blocked with "Restoring from Trash needs a connection. Try again when you’re online."                                                                |
| Trash view (Tasks)       | A server query (`view=trash`); the replica projection skips it. Offline it does not load. Empty: "Trash is empty". Restore and Delete permanently are disabled offline; Delete permanently asks for the exact title. |
| Recurring tasks          | Planner and Tasks trash and restore a recurring task through its own server transition. Unchanged by this step (ADR 0055).                                                                                           |

Adjacent journeys that must not regress: Move to Trash and its focus moves,
Delete permanently, the task details opened from the Trash view,
search in the Trash view, files of a task in Trash (Track E), checklist
children in Trash (Track D), conflict Review, sign-out, and read-only
entitlement.

### Current pattern evidence

This is the accepted design above ("Undo Move to Trash" and "Restore from
Trash view"), revalidated with Todoist and Linear on 2026-11-08. Its Undo and
Restore keep their controls and steps; only where they save changes. Further
research would not change the decision.

### Decision

- **Undo, in both pages**, through one command in `task-commands/trash.ts`:
  1. local cancel (`cancelUnsentDelete`) when the `delete` never left the
     device: nothing is uploaded. While a sync is in flight, it waits for
     that sync (up to 10 seconds) and then decides, so it never races the
     upload;
  2. otherwise, while `restore` is open, queue `restore`: the task is back in
     its place at once, and the change uploads with the queue;
  3. otherwise, today's online request, with today's offline messages.
- **Restore in the Trash view** uses the same steps. Offline, its button stays
  available for a task whose Move to Trash is still queued here (step 1); for
  other tasks it stays disabled until `restore` is on.
- **Offline in the Trash view**, a Restore or Delete permanently that only the
  connection disables stays focusable and is described by a visible note
  above the list: "Restore and Delete permanently need a connection, except
  Restore for a task moved to Trash on this device that has not synced yet."
  This follows the archived labels' Delete permanently (#890).
- **The Trash view**, while `trashed-task` is served and its first snapshot
  has completed, lists the device's tasks in Trash, newest first as the server
  orders them: the stored rows, plus tasks whose Move to Trash is queued here,
  minus tasks whose restore is queued here. Search and sort apply to that list
  as to other views. While the device answers, the view reads nothing from
  the server: sync keeps the stored rows current, so opening Trash, and a
  refresh after Delete permanently, sync instead. If the device stops
  answering (a rollback marks the stores stale), the view reads the server
  again.
- **Server.** `restore` restores a task in Trash at its current version, read
  under the owner lock. A task that is already active is a no-op. A task
  deleted forever elsewhere is a `deleted` conflict: Review keeps the task as
  this device last saw it and offers **Restore as new task**.
- **Stays online:** Delete permanently and recurring tasks, with their
  existing disabled reasons.

### State, responsive, accessibility, and data contract

- **Offline, switches on:** Undo and Restore finish in one step. The offline
  notice counts the queued restore with other changes.
- **Switches off:** today's behavior, except local cancel.
- **Loading:** until the first `trashed-task` snapshot completes, the Trash
  view keeps its server read, so it does not flash empty.
- **Empty:** "Trash is empty", unchanged.
- **Error:** a storage write failure rolls back only that Undo or Restore,
  with the existing unsafe-storage notice; the task stays in Trash.
- **Conflict:** the `deleted` conflict above. A restore of a task already
  restored elsewhere applies as a no-op, so it never conflicts.
- **Read-only entitlement:** unchanged; Undo and Restore are disabled as today.
- **Destructive:** Delete permanently keeps its exact-title confirmation and
  stays online.
- **Keyboard, touch, focus:** no control or name changes. Offline, the Trash
  view's Restore and Delete permanently stay in the tab order with
  `aria-disabled` and `aria-describedby` pointing at the note, instead of
  being skipped with no reason. Undo returns focus to the restored task as
  today. Restore in the Trash view moves focus as today.
- **Waiting:** while the cancel waits for a sync, Restore in the Trash view
  shows its existing progress state. Undo, whose notification has closed and
  whose task is not on screen, shows a "Restoring …" notice and announces it
  in the page's polite status region once it has run for 300 ms, so a fast
  Undo shows nothing; the notice closes when it ends. Planner runs one Undo
  at a time: a second Undo meanwhile keeps its own Undo notification, which
  says "Still restoring …. Try Undo again when it finishes.", and announces
  that, instead of being dropped.
- **Narrow viewport and reduced motion:** no layout change and no animation.
- **Data:** the server stays authoritative. No client sends a version for
  `restore`. The `trashedTasks` store is cleared by the session-ending fence.

### Verification plan

- **Unit:** local cancel before and after a delivery attempt and during a
  sync; the queued `restore` fold, including a pull that brings the task's
  Trash change while the restore waits; the Trash view's device list (queued
  `delete` added, queued `restore` removed, search).
- **Server (PostgreSQL):** restore after trash, after a restore elsewhere
  (no-op), and after Delete permanently (`deleted` conflict); the receipt replay
  of a retried `restore`.
- **Worker:** the size budget, and metafile assertions that the Trash view
  read and the `restore` command stay out of the worker.
- **Pages:** Planner and Tasks Undo with each switch state; Tasks' Trash view
  offline with `trashed-task` on, and Restore with `restore` on.
- **At each turn-on:** go offline in Tasks, trash a task and undo, restore
  another from the Trash view, reload offline, then reconnect and confirm the
  server state; at desktop and 375 px.
- **Regression:** the Trash, Delete permanently, recurring trash, conflict Review,
  and attachment-in-Trash suites.

### Delivery

- **B4a** ships local cancel, which needs no switch, and the Trash view's
  device list, behind `trashed-task`. Both pages call
  `task-commands/trash.ts` once each. The cancel waits for the sync lock, up
  to 10 seconds, as every tab and the Background Sync drain (ADR 0057) sync
  under it. Then it leaves a `delete` that sync sent, or any `delete` with a
  delivery attempt, to the server. When the lock stays held longer, Undo
  restores through the server. The cancel and the device read live in
  `page-replica.ts`, outside the worker, which a metafile assertion keeps
  them out of. B4a also adds a read of a stored trashed task inside a replica
  write (`readTrashedTask(write, taskId)` in `page-replica.ts`), which B4b's
  queued `restore` and Track E's file added to a task in Trash use.
- **B4b** adds the `restore` kind (step 2), its server handler, and Review's
  **Restore as new task**.

## Amendment 2026-12-14: Restore on the device (B4b1)

### User outcome and frequency

Step 2 of the B4 decision above: while `restore` is on, **Undo** after Move to
Trash and **Restore** in the Trash view save on the device for a task the
server already holds in Trash, offline too. The task is back in its place at
once and the change uploads with the queue. Frequency is as in B4: Undo
follows every Move to Trash; the Trash view is visited rarely.

### Existing journey and regression surface

Traced in code on 2026-12-14 at `606ca7d1` (B4a, #897). The authenticated app
was not run: `restore` is not advertised in any environment, so its path is
not reachable there; its whole-journey check belongs to the turn-on change.

- Once its `delete` has synced, Undo (Planner) and Restore (Tasks) go through
  the server. Offline, Planner shows "Task wasn’t restored" and Tasks shows
  "Restoring from Trash needs a connection. Try again when you’re online."
- Offline, the Trash view's Restore is available only for a task whose Move
  to Trash is still queued here (B4a's local cancel).
- B4a's local cancel did not reach a task the server has never returned to
  this device, such as one created here offline and then moved to Trash: its
  row is not stored once it is in Trash, so Undo fell through to the server
  and failed offline. B4b1 fixes this (below).

The regression surface is B4's, plus conflict Review for a restore.

### Current pattern evidence

The accepted B4 decision, revalidated on 2026-11-08. B4b1 changes no control,
name, or step; only where Undo and Restore save. Further research would not
change the decision.

### Decision

- **Queue `restore`** (`task-commands/trash.ts`, `restoreOnDevice`): after
  the local cancel, while `restore` is advertised (with `trashed-task`), Undo
  and Restore queue `restore` for a task this device holds in its stored
  Trash. The change carries the revision of that Trash row and the task as it
  was trashed, so the task shows at once.
- **Stays online:** a recurring task, a task this device does not hold in
  Trash (its Trash change not pulled yet), and Delete permanently. They keep
  today's path and messages.
- **The Trash view's offline note** reads, while `restore` queues here:
  "Delete permanently needs a connection, and so does Restore for a recurring
  task." Its Restore is enabled for every other task. The note and its
  `aria-describedby` wiring are B4a's.
- **The device's Trash** leaves out any task this device shows as active: a
  queued restore, or one the server applied before the pull removed its Trash
  row.
- **Storage failure:** if queueing fails to save, the task stays in Trash.
  Tasks says "“Title” wasn’t restored. This device couldn’t save the change."
  Planner shows its existing "Task wasn’t restored" toast. Neither falls
  back to the server, which could restore a task the device failed to save.
- **Local cancel** also cancels a Move to Trash of a task with no stored
  row, rebuilding it from its queue (a task created here, or restored here).
- **Server:** as B4: `tasks.restore` at the current version; a no-op for an
  active task; a `deleted` conflict for a task deleted forever. A base above
  the task's revision is `invalid`; a lower base, from an older Trash change,
  still restores.
- **Review offers Discard only** for a restore conflict in B4b1:
  - deleted forever: "This task was deleted forever on another device, so it
    can't be restored.";
  - other reasons keep the general wording. The server answers `changed-field`
    only for a closed recurring occurrence, which this device never queues, so
    B4b1 adds no copy for it.
    Discard leaves the task where the server has it. Retry would send the same
    restore again, so the engine keeps it for Discard (its
    `CONFLICT_RETRY_REBUILDERS` entry answers `unavailable`). **Restore as new task**, which B4 planned
    for the `deleted` conflict, ships separately as B4b2, before `restore` is
    turned on.

### State, responsive, accessibility, and data contract

As B4, with these specifics:

- **Offline, switches on:** Undo and Restore finish in one step; the queued
  restore counts in the offline notice with other changes.
- **Switch off:** today's behavior, with the local-cancel fix.
- **Waiting:** Restore keeps its progress state while the device saves, as for
  the local cancel.
- **Keyboard, touch, focus, narrow viewport, reduced motion:** no change. A
  Restore enabled by the switch is an ordinary button; one that stays online
  keeps B4a's focusable, described state.
- **Data:** the server reads the version under the owner lock; no client
  sends one. The snapshot a `restore` carries is display only; the server
  ignores it.

### Verification

- **Server unit** (`planner-sync-server/trash.test.ts`): restore at the
  server's version, a lower base, an active task's no-op, `deleted`,
  `not-found`, a base above the Trash change, no base, the error mapping, and
  a snapshot of another task.
- **PostgreSQL** (`sync-trash-restore.integration.test.ts`): the gate holds
  it without a receipt until both switches are listed; restore in one
  revision with the Trash row's delete; a resend's receipt replay; an older
  base; a no-op after a restore elsewhere; `deleted` after Delete
  permanently; `not-found` for a missing task and another owner's; `invalid`
  for a base above the Trash change.
- **Replica** (`planner-replica-trash.test.ts`): queueing and the device's
  Trash; settling before the pull; a pull while the restore waits; a conflict
  and its Discard; a conflict whose task a pull brings back; Trash again with
  its local cancel; the switch off; recurring, active and unstored tasks;
  storage failure and a closed kind; and an offline-created task's cancel.
- **Pages:** Tasks' Trash view restores offline with the note's copy and
  focus, then uploads once online (`tasks-client-trash.test.tsx`). Planner's
  Undo queues the restore after the `delete` synced
  (`planner-client-trash.test.tsx`). Review's Discard-only copy is covered in
  `planner-sync-conflict-dialog.test.tsx`.
- **Mutation checks:** each guard above was broken by hand, and a test
  failed every time.
- **Worker:** 403,265 bytes raw and 115,679 gzip (+292 and +124 for the
  schema and fold, which the drain needs), within 409,600 and 117,760.
- **At turn-on:** as B4, plus Undo after a synced Move to Trash, offline, and
  a reload before reconnecting.

## Amendment 2026-12-14: Restore as new task (B4b2)

### User outcome and frequency

The last part of the B4 decision: when a queued restore conflicts because the
task was deleted forever on another device, Review offers **Restore as new
task**. It puts a copy of the task, as this device last saw it, back on its
day, backlog week, or Braindump, and the copy uploads with the queue. Rare:
it needs a restore queued here (Undo or Restore offline, `restore` on) and a
Delete permanently of the same task elsewhere before this device syncs.

### Existing journey and regression surface

Traced in code on 2026-12-14 at `1df20696` (B4b1, #899). The authenticated app
was not run: `restore` is not advertised in any environment, so the conflict
cannot occur there; its whole-journey check belongs to the turn-on change.

- After B4b1, Review shows the `deleted` restore conflict with "This task was
  deleted forever on another device, so it can't be restored." and only
  **Discard local change**. The task stays gone.
- Review is Planner's sync conflict dialog. Its Retry button already takes a
  per-kind label ("Group again", "Upload again"), and a kind's
  `CONFLICT_RETRY_REBUILDERS` entry decides what Retry queues.
- Regression surface: Review's other kinds and their Retry, Discard, the
  dialog's auto-close and focus return, the offline notice's count, and
  B4b1's restore path.

### Current pattern evidence

Checked on 2026-12-14:

- **Dropbox** ([conflicted copy](https://help.dropbox.com/organize/conflicted-copy)):
  when edits cannot merge, Dropbox keeps both, saving the user's version as a
  separate copy beside the original.
- **Notion** ([use pages offline](https://www.notion.com/help/use-pages-offline)):
  merges text edits made offline, and warns that other offline changes can
  conflict instead of merging them silently.
- **Things** ([State of Sync](https://culturedcode.com/things/blog/2010/12/state-of-sync-part-1/)):
  names a delete on one device against a change on another as a conflict that
  needs a decision, without documenting which wins.

All three keep the user's work recoverable and none merges a deletion
silently. Dropbox's separate copy fits a task deleted forever: the original
cannot come back, but the user's intent to keep it can, as a new task.

### Decision

- **Restore as new task** is the Retry of a `deleted` restore conflict, under
  its own label, beside **Discard local change**. No new control, step, or
  dialog: it uses Review's per-kind Retry label and summary.
- **Copy:** "This task was deleted forever on another device, so it can't be
  restored. Restore as new task makes a copy of it. Your attempted change is
  retained below." When the task had any, the second sentence names what the
  copy leaves out instead, in this order: "…makes a copy without its files,
  checklist items, reminder or source link." A List or label the copy leaves
  out is named after the checklist items, with why when it is known:
  "…without its archived List “Work”, archived label “Someday”, List label
  “Sprint” or label “Gone”." (the last is one this device no longer shows).
  Review names them once it has read the Lists and labels this device shows,
  as it does for List and label conflicts; until then it names neither.
- **What the copy keeps:** title, notes, duration, timeline start, priority,
  day or backlog week, due date and time, its List and global labels that
  this device shows active, and completion. Files and checklist items were
  deleted forever with the task. A reminder
  has no change that queues on this device. A source link stays with the
  task it was captured into, so exact-source deduplication never links the
  same source twice. An archived or removed List or label is left out, as
  ADR 0055 leaves them out of pickers: sending one would come back as a new
  conflict on the copy right after it is made, and one archived label would
  block the whole label set. A List label is left out too, because
  `set-labels` carries global labels only and `set-list-labels` has its own
  switch. While this device does not serve `list` or `label`, it cannot
  confirm them, so it leaves them out as well; production turns both on
  before `restore`. Status, order, and the completion time are not kept
  either: the copy takes the default status, goes to the top of its group,
  and, when completed, is completed at the time it is restored.
- **One copy only:** the copy's ID is derived from the restore (a version 8
  UUID from SHA-256 of its mutation ID). Pressing it again, in another tab, or
  after a page stopped before the conflict was removed finds the copy instead
  of making a second.
- **When it isn't offered:** without write access (read-only), Review shows
  neither the button nor the copy sentence. Every other restore conflict
  (`changed-field`, access changed) stays Discard-only.
- **When it can't make a copy:** if this device no longer serves its Trash
  (`trashed-task` rolled back) or still holds the task in Trash, it cannot
  tell the task is gone; the conflict stays, with Review's existing "This
  sync decision could not be saved. Try again." If the task is active here
  again (restored elsewhere before the delete), no copy is made, the
  conflict closes, and Review says "“Title” is already back in your tasks."
- **After it:** Review stays open and announces "Restored “Title” as a new
  task." in its status line, which takes focus, so the outcome is read before
  the dialog closes. The copy is on its day at once.
- **B4c deferred:** a file added offline to a task moved to Trash on this
  device is not built. **Known limit:** Files can't be added on this device
  to a task moved to Trash here until that Move to Trash syncs.
- **Known minor limit, the sentence before Review reads the Lists and
  labels:** until that read completes, or if it fails, the button's sentence
  reads "…makes a copy of it" (or names only the files, checklist items,
  reminder, or source link) without naming a List or labels the copy will
  leave out. The read is a single local one when Review opens, and a device
  that queued a restore has saved its catalog, so the gap is brief. A fix
  could only give a general clause, because the items cannot be named until
  the read completes; it is left until the gap is seen in use.
- **Possible later improvement:** once `set-list-labels` is on, the copy could
  keep its List labels by queueing one `set-list-labels` for its List, instead
  of leaving them out and naming them.

### State, responsive, accessibility, and data contract

- **Offline:** the copy queues offline and counts in the offline notice.
- **Switch off:** `restore` never queues, so the conflict cannot occur. If the
  switch is rolled back with a conflict still held, the conflict stays
  Discard-only in practice (the device's Trash is no longer served).
- **Waiting and error:** Review's existing busy state and its "could not be
  saved" error.
- **Keyboard, touch, focus, narrow viewport, reduced motion:** the button is
  Review's ordinary Retry button. After it, focus moves to the status line;
  closing the dialog returns focus as before.
- **Destructive and rollback:** nothing is deleted. The copy is an ordinary
  task the user can move to Trash; Discard remains available until the copy
  is made.
- **Data:** the copy is an ordinary `create`, then `assign-list`,
  `set-labels`, and `set-completion` as needed, all core kinds with no switch.
  The rebuild and Review read the same projected Lists and labels
  (`listRetryLists`, `labelRetryLabels`), so what Review names is what the
  copy leaves out. The server still checks the List and labels as for any
  task, so one archived between the copy and its upload conflicts as usual.

### Verification

- **Unit** (`restore-retry.test.ts`): the same mutation ID gives the same ID;
  64 different ones give 64 different IDs; each has version 8 and the RFC 9562
  variant and passes `z.uuid()`; the mapping, including a backlog week; an
  archived, removed, or unserved List; archived, List, removed, and unserved
  labels among active ones; each omission and the sentence's variants,
  including the named List and labels.
- **Replica** (`planner-replica-trash.test.ts`): a deleted-forever conflict
  queues the copy with its List, labels, and completion under the derived ID,
  closes the conflict, and uploads; a second Retry finds the copy; an
  archived List and an archived and a List label among active ones are left
  out; neither is re-applied while unserved; a plain task queues only the
  create; the conflict stays when the Trash is not
  served and while the task is still in Trash here; no copy for a task active
  here again.
- **Review** (`planner-sync-conflict-dialog.test.tsx`): the button and copy,
  the omissions sentence, the archived List and archived label named from
  the projected catalog, read-only, Discard-only for other reasons, the
  dialog staying open with its focused announcement, and "already back" when
  the original is active again.
- **Planner** (`planner-client-trash.test.tsx`): with Lists and labels
  served, Undo offline queues the restore, the server answers it deleted
  forever, Review's Restore as new task puts the copy back with its List and
  label, and the copy uploads.
- **Mutation checks:** each guard above was broken by hand, and a test failed
  every time.
- **Worker:** no change (403,344 bytes raw, 115,701 gzip): the rebuild runs
  only in a page, which a metafile assertion keeps.
- **At turn-on:** as B4b1, plus a Delete permanently on a second device while
  the first restores offline, then Restore as new task on the first.

## Amendment 2026-12-14: saved-view edits and their Retry (B3)

### User outcome and frequency

This applies the List and label designs above ("List edits in the Tasks
sidebar", "label edits in the Tasks sidebar", and their Retry amendments) to
saved views (Track B, B3; ADR 0055, "saved views"). Once the saved-view kinds
are turned on, an owner can save the current filters as a view, rename a view,
move it up or down, archive it (with Undo), and restore it without a
connection. Each change finishes when it is saved on the device. Opening a
saved view already works offline: it copies the view's filters into the Tasks
filters. Saved-view edits are rarer than List edits and cluster in the same
reorganizing sessions. No kind is turned on here: until the saved-view turn-on
change, every control behaves exactly as today.

### Existing journey and regression surface

Traced in code on 2026-12-14 at `647a7f21` (#902). The authenticated app was
not run: no saved-view kind is advertised in any environment yet, so the new
path is not reachable in the running app. Its whole-journey check belongs to
the saved-view turn-on change.

Every saved-view control goes through one function, `applySavedViewCommand`,
which posts one command to `POST /api/task-system/saved-views`:

| Control                                               | Command today        |
| ----------------------------------------------------- | -------------------- |
| **Save view** (toolbar, then the name form)           | `create`             |
| **Rename saved view** (overflow menu)                 | `rename`             |
| **Move up**, **Move down** (overflow menu)            | `reorder` to index   |
| **Archive saved view**, the toast's **Undo**          | `archive`, `restore` |
| **Restore** in the Archive view's Saved views section | `restore`            |

Tasks reads the active and archived views when it loads its metadata. Offline,
every control above is disabled (`savedViewChangesDisabled`); the views it last
read stay listed and open. There is no permanent deletion of a saved view, and
Tasks does not edit a view's filters in place (MCP's `update_definition` does).

Adjacent journeys that must not regress: opening a view and its "archived" and
"unavailable" messages, the URL's `savedViewId`, the "This view is already
saved" state of **Save view**, the List and label edits and their overlays,
the Lists and labels a view's filters reference, the conflict Review dialog,
read-only entitlement, and the offline shell.

### Current pattern evidence

This is the accepted design above, revalidated with Todoist and Linear on
2026-11-08 and applied to Lists and labels. Saved views use the same controls,
steps, saving rule, and Retry, so further research would not change the
decision.

### Decision

- **Saving on the device.** While the server advertises `saved-view-create`,
  `saved-view-update`, `saved-view-move`, and `saved-view-set-archived`, and
  the replica holds the saved-view snapshot, every control in the table saves
  on the device, online or offline, and syncs later. With only some of the
  four advertised, every control keeps its online request.
- **What Tasks shows.** While saved-view edits save on the device, Tasks lists
  the replica's saved views (the server's with this device's queued changes),
  active and archived, in the server's order.
- **Commands.** **Save view** queues one create with the ID Tasks generated
  and the current filters as its definition. **Rename** queues one
  `saved-view-update` of the name, expecting the current name. **Move up** and
  **Move down** queue one move between the view's new neighbours among the
  active views, with a provisional key that shows it there until the server's
  key arrives. **Archive**, **Undo**, and **Restore** queue one
  `saved-view-set-archived`.
- **References.** A view's List and label filters name Lists and labels. A
  queued view waits behind the create of a List or label it names while that
  create needs attention, as a task's List does (ADR 0055, "Ordering and
  dependencies"). A List or label that no longer exists on the server makes
  the server refuse the view (`rejected/invalid`), which Review shows.
- **Refusals.** A change the device can already tell the server would refuse
  saves nothing and shows the existing error line, in the server's words: an
  empty name or one over 100 characters; "A saved view with that name already
  exists." (any view, archived included); "At most 100 saved views can be
  active or archived."; "The saved view was not found.".
- **Retry in Review.** As for labels, Review offers **Try my change again**
  where the rebuild would queue, over this device's projected saved views:
  - **Rename or definition** (`saved-view-update`): the same values, expecting
    the view's current ones; already applied clears the conflict; a name
    another view has offers only Discard ("Another saved view is already
    named “Focus”.").
  - **Reorder** (`saved-view-move`): the same neighbours; already in place
    clears the conflict.
  - **Archive or restore** (`saved-view-set-archived`): the same state;
    already in it clears the conflict.
  - **Create** gets no Retry, like a List or label create. Review says "This
    saved view's name is already in use, or its identity is, so it cannot be
    created again." or, for a refused one, "It names a List or label that no
    longer exists, or you already have 100 saved views."
  - **Not synced yet** or **removed**: Discard only, as for labels.
  - The attempted change reads `Save view “Focus”`, `Rename to “Focus”`,
    `Change filters`, `Reorder saved view`, `Archive saved view`, or
    `Restore saved view`. The card's title is the name the change sets, else
    the view's stored name.

The step delta is zero online and offline.

### State, responsive, accessibility, and data contract

- **Offline.** The controls in the table stay enabled while edits save on the
  device. The offline notice counts queued saved-view changes with the others.
- **Loading.** The views last read render first, as today. The replica's
  views replace them once its saved-view snapshot is held.
- **Empty.** The empty Saved views section is unchanged.
- **Error.** A failed save on the device changes nothing and uses the existing
  error line and the unsafe-storage notice.
- **Read-only.** Unchanged: read-only access disables every saved-view control.
- **Keyboard, touch, focus, narrow viewport, reduced motion.** No control,
  focus target, layout, or animation changes.
- **Rollback.** A change the server refuses later stays in Review with the
  attempted value, and Tasks then shows the server's view.
- **Destructive.** Archive keeps its Undo toast. Nothing is deleted.
- **Before saving on the device.** Before the kinds are advertised, before the
  first saved-view snapshot, and after a server rollback, every control keeps
  today's request and offline state.
- **Data.** `saved_views.apply_v2` (browser through `/api/sync`, MCP
  `saved_views_apply_v2`) creates with a caller ID, updates the name or
  definition with field-level expected values (a definition is compared
  whole), and moves between anchors. The server counts the 100-view bound
  under its lock and checks references. Archive and restore use the current
  version on the server, so the later accepted one wins.
- **Worker.** The folds, the kind registrations, and the reference rule run in
  the Background Sync worker (about 1.2 KB raw, 0.3 KB gzip). The Retry plan,
  Review, the commands, and the schemas stay out of it, which a metafile
  assertion checks.

### Verification

- Unit: the saved-view commands save on the device with all four kinds and
  the snapshot, keep the online path otherwise or need a connection offline,
  and refuse what the server would; the folds; the reference rule; the Retry
  plan per kind.
- Replica: Retry re-queues each edit kind with a fresh base; an applied change
  clears; a create is never retried; a view naming a List whose create needs
  attention waits.
- Server and PostgreSQL: `saved_views.apply_v2` through `/api/sync` and MCP,
  including taken IDs and names, the 100-view bound, missing references,
  field conflicts, anchored moves, and archive at the current version.
- Component, Tasks: with the kinds advertised, offline save, rename, move,
  archive and Undo, and restore save on the device; without all four, today's
  states are unchanged. Review's saved-view wording and Retry.
- The saved-view turn-on change runs the whole journey in live mode, at
  desktop and 375 px, offline then online.

## Amendment 2026-12-14: Use existing and Rename for a taken name (B3b)

### User outcome and frequency

A label or saved view created on this device can reach the server after one
with the same name was created elsewhere (on another device, through MCP, or
online in another tab). The server refuses the create (`already-exists`), and
every queued change that names the new label waits behind it in Review
(ADR 0055, "Ordering and dependencies"). Today Review offers only Discard,
which sets those waiting changes aside. This amendment adds the two actions
the accepted design above already names for this case: **Use existing**,
which keeps the waiting changes and points them at the label or view the
server already has, and **Rename**, which creates the new one under another
name. It is rare: it needs the same name created in two places before the
device syncs. No kind is turned on here: until the label and saved-view
turn-on changes, no create can reach Review.

### Existing journey and regression surface

Traced in code on 2026-12-14 at `65f2f31d` (#910). The authenticated app was
not run: no create kind is advertised in any environment yet, so this path is
not reachable in the running app. Its whole-journey check belongs to the
turn-on changes.

1. The owner creates a label (Tasks sidebar, List-label manager) or saves a
   view while offline. It saves on the device, and the device shows it at
   once. Changes that use it (task labels, List labels, a view's label filter)
   save on the device too.
2. The device syncs. The server answers the create with
   `conflict/already-exists` and keeps every later change of the same request
   that names it unsettled (#910); the device holds those changes too.
3. The sync control shows that changes need attention. Review lists the
   create, says "This label's name is already in use, or its identity is, so
   it cannot be created again.", lists the held changes under "Waiting for
   this", and offers **Discard local change**, which sets them aside.

Adjacent journeys that must not regress: Discard and its set-aside, Restore to
queue, every other conflict's Retry and wording, held changes for a List
create (which keep Discard only), the label and saved-view commands' own
name checks, the sync lock, the Background Sync worker, read-only access, and
the dialog's focus return.

### Current pattern evidence

The accepted design above already chose **Use existing** for this case
(revalidated with Todoist and Linear on 2026-11-08). ADR 0055 accepts both
actions for an entity create refused for its name. Revalidated on 2026-12-14
for the name-collision step itself:

- **Todoist** (label guide): typing a label name that exists offers that
  label; **Create** appears only for a name that does not exist. Reusing the
  existing label is the default answer to a taken name.
- **Google Drive** (Google Workspace Updates, 2016 deduplication flow, still
  the documented behavior): an upload whose name exists in the folder
  becomes a new version of the existing file by default, and **Keep as
  separate file** keeps both under distinct names.

Both resolve a taken name in place, at the point of collision, with "use the
existing one" first and "keep mine under another name" second. Neither opens
a separate editor or merges silently.

### Options and rejected alternatives

1. **Use existing, Rename, and Discard in the conflict's card** (chosen). One
   decision at the card that already explains the refusal; zero new steps
   elsewhere.
2. **Discard only** (today). Correct but lossy: every waiting change is set
   aside and must be restored or redone by hand.
3. **Merge automatically into the same-named label.** Rejected: it changes
   which label a task gets without the owner's decision, and a same-named
   label can be archived or in another List.
4. **Restore an archived same-named label and use it.** Rejected by the owner
   on 2026-12-14: Review says the label is archived, and restoring it stays in
   Archived items.
5. **Rename in the label editor.** Rejected: it leaves Review for another
   surface, and the create does not exist there to edit.

### Decision

- **When Review offers them.** Only for a label or saved-view create refused
  with `already-exists` when this device's projected catalog (the server's
  labels or views with this device's queued changes) has another entity with
  the same normalized name (trimmed, NFKC, lower case; the server's rule).
  Names are unique across all of an owner's labels, and across all saved
  views, archived included.
  - **Usable match** (on the server, active, and for a label in the same
    scope: both outside any List, or in the same List): **Use existing “Calls”**,
    **Rename**, and **Discard local change**. Review says "A label named
    “Calls” already exists. Use it for the changes waiting below, or rename
    this one." (for a view: "A saved view named “Focus” already exists. Use it,
    or rename this one.").
  - **Archived match:** **Rename** and **Discard local change**. Review says
    "A label named “Calls” is archived. Rename this one, or restore “Calls”
    from Archived items in Tasks instead." (for a view, "A saved view named
    “Focus” is archived. …").
  - **Match in another scope** (labels only): **Rename** and **Discard local
    change**. Review says "The List “Work” already has a label named “Calls”.
    Label names are unique across your labels, so rename this one." or "A
    label named “Calls” already exists outside this List. …".
  - **Match only queued on this device** (its own create has not synced):
    **Rename** and **Discard local change**, with "A label named “Calls” is
    waiting to sync on this device. Rename this one.".
  - **No name match** (the label's or view's identity is taken): **Discard
    local change** only, with "This label's identity is already in use, so it
    cannot be created again." Lists keep Discard only.
- **Use existing.** Saved on the device, in one step under the sync lock:
  - every waiting change that names the new label points at the existing one
    instead (task labels, List labels, a saved view's label filter, and the
    labels a waiting Split duration gives its copy on this device), with its
    name, without duplicates, and keeps its place in the queue, so the
    changes sync in their original order;
  - the new label's or view's own later edits (rename, color, move, archive)
    have nothing to apply to, so they are set aside, where Restore to queue
    keeps them. Review names them beforehand: each such waiting change says
    "Set aside if you use “Calls”";
  - the refused create leaves Review. Review announces "Waiting changes now
    use “Calls”." The device shows the existing label on those tasks, and a
    sync starts.
- **Rename.** **Rename** opens a name field in the card, labelled "New name",
  filled with the attempted name and selected. **Save name** (or Enter)
  checks it with the commands' rules: 1 to 100 characters, and no other label
  (or view) with that name in the projected catalog. A refusal keeps the
  field open and focused, marks it invalid, and announces the reason in the
  server's words ("A label with that name already exists.", "A label name must
  have 1 to 100 characters."). **Cancel** closes the field and returns focus
  to **Rename**. A valid name queues the create again with the same ID and
  the new name, ahead of every change that waits for it, and removes the
  refused create from Review; the waiting changes then sync behind it.
  Review announces "Renamed to “Clients”." A queued rename of the new label
  that expected the refused name now expects the new one. If the renamed
  create is refused again for its name, Review offers the same choices; for
  its identity, Discard only, so Rename cannot repeat on its own.
- **Read-only access** hides Use existing and Rename, as it hides Retry.
- **Without the Web Locks API**, both refuse with the existing message, since
  another tab could upload the waiting changes halfway through.

The step delta is zero for every other journey. For this conflict, the owner
gains one click (Use existing) or one short form (Rename) in place of Discard
and redoing the waiting changes.

### State, responsive, accessibility, and data contract

- **Offline.** Both work offline: they change only this device's queue. The
  sync follows when a connection returns.
- **Loading.** While either saves, the card's buttons show "Saving…" and every
  decision in Review is disabled, as for Discard and Retry.
- **Error.** A failed save keeps the conflict and shows the dialog's existing
  error line. A name refused on the device keeps the field open with its
  error under it (`aria-invalid`, `aria-describedby`) and announced.
- **Stale catalog.** Both recheck the match, the scope, and the name inside
  the write. If the existing label changed name, was archived, or is gone,
  Use existing saves nothing and Review explains that the labels changed.
- **Keyboard and focus.** Rename's field takes focus when it opens; Enter
  saves; Cancel returns focus to Rename. After either action, focus follows the
  dialog's existing rule for a resolved conflict.
- **Touch and narrow viewport.** The buttons use the card's existing stacked
  layout under `sm`; the field spans the card's width.
- **Reduced motion.** No animation is added.
- **Destructive.** Nothing is deleted. Use existing sets aside only the new
  entity's own edits, named beforehand and restorable.
- **Rollback.** Both are device-only until the next sync. A later refusal of
  a waiting change, or of the renamed create, shows in Review as any other.
- **Data.** No new server capability, kind, or schema: Use existing rewrites
  held queue records in place (they have no server receipt, because the
  server and the device both hold them), and Rename queues one ordinary
  `label-create` or `saved-view-create` with a new mutation ID and client
  sequence. It takes a queue position just before the first waiting change,
  so it uploads ahead of them, even after another tab queues more changes.
- **Worker.** Nothing ships in the Background Sync worker (0 bytes), which a
  metafile assertion checks.

### Verification plan

- Unit: the match rule (usable, archived, other scope, no match, the same ID,
  a queued-only create); the re-pointing of task labels, List labels, a
  view's label filter, and a split copy's labels, deduplicated; the queue
  position for a Rename, with and without waiting changes and with occupied
  positions.
- Replica: Use existing re-points the waiting changes in place, sets aside the
  new label's own edits, releases the rest in their original order, and
  refuses a stale match; Rename queues the create ahead of the first waiting
  change, also when another tab queued more after it, and before a position
  a set-aside change holds, so Restore to queue keeps the order; refuses a
  taken or empty name, and rebases a queued rename of the new label. Use
  existing also re-points a waiting split's copy, which shows the existing
  label before the next pull.
- PostgreSQL through `/api/sync`: after Use existing, the re-pointed changes
  apply with the existing label, and a saved view's label filter names it;
  after Rename, the create applies under the new name and the old mutation's
  receipt does not answer for the new one; the held changes then apply.
- Component, Review: the four offer cases and their wording, Use existing's
  "Set aside if you use" marks, Rename's field focus, Enter, Cancel, invalid
  state, and announcements; read-only hides both.
- The label and saved-view turn-on changes run the whole journey in live mode,
  at desktop and 375 px.

## Amendment 2026-12-14: moving a task within its List (B5b)

### User outcome and frequency

In a List's task view, **Move up in List**, **Move down in List**, and a
desktop drag reorder the List's tasks. Once `set-organization-order` is
turned on, each of these moves saves on the device, offline too, and syncs
later. Planner then shows the moved task's day with the List's tasks in their
new order. Owners who plan from Lists do this daily, and often several times
in a row while tidying a List. No kind is turned on here: until the B5 turn-on
change, every control behaves exactly as today.

### Existing journey and regression surface

Traced in code on 2026-12-14 at `685ae270`. The authenticated app was not
run: `set-organization-order` is not advertised in any environment yet, so the
new path is not reachable in the running app. Its whole-journey check belongs
to the B5 turn-on change (see Verification).

Today, in an unfiltered List view:

- **Move up in List** and **Move down in List** are in the card's context menu
  and in the task menu, including the 375 px **More actions** menu. Each one
  swaps the task with its neighbour in its lane: open and completed tasks
  reorder separately.
- On a desktop with a fine pointer, a card can be dragged within its lane once
  every task in the List has loaded.
- Each move calls `reorderListTask`:
  - When the view has not loaded every task in the List, the whole List is
    loaded first.
  - The new order shows at once, with the Planner mirror on `sort_key`.
  - `PUT /api/task-system/lists/{id}/reorder-tasks` then sends every task ID
    with its version. Every task in the List gets a new List key and version.
- The Planner sorts a day by `position_key`, which this request does not
  write. So the mirrored order appears in Planner only after a later pull
  repairs the key (ADR 0055's known gap).
- Offline, the menu items stay enabled but show "List reordering is
  unavailable while offline.", and drag is off.

Adjacent journeys that must not regress:

- the same-day reorder in All (Track G);
- List assignment;
- the whole-set reorder while the kind is closed;
- MCP `tasks_reorder_in_list` v1 and `tasks_move_in_list`;
- Planner day order;
- conflict Review;
- read-only access;
- the offline shell.

### Current pattern evidence

This is the accepted design above, and the same rule the List edits
amendment of 2026-12-13 applies: a command saves on the device only while its
kind is advertised, and keeps today's online path otherwise. Todoist and
Linear, revalidated on 2026-11-08 for that design, reorder items in place
offline and sync the order later. The controls, their steps, and their
wording are unchanged, so further research would not change the decision.

### Decision

- **Saving on the device.** These conditions must all hold:
  - `set-organization-order` is advertised with its gate open;
  - the replica holds the moved task.

  Then **Move up in List**, **Move down in List**, and drag save one move,
  online or offline. The move places the task between its new neighbours in
  its lane. The view shows the new order at once and loads nothing first.
  The whole List no longer needs to be loaded or sent.

- **Planner mirror on the device.** The List's tasks on the moved task's
  planned day trade the Planner positions they hold, in the List's new order.
  This is the server's rule, applied to the tasks this device holds. Each
  `position_key` moves whole. Tasks outside the List, and other days, are not
  touched. The server computes its own mirror from its rows, and its answer
  brings the final keys of every task it changed.
- **Otherwise unchanged.** While the kind is closed, or the replica does not
  hold the task, every control keeps today's whole-set request. Offline it
  keeps today's message.
- **Drag offline.** Unchanged: drag stays online-only, as for the same-day
  reorder in All, whose enabling condition Track G owns. The menu items work
  offline. Enabling drag offline for both reorders is a follow-up for Track G.
- **Conflicts.** Review offers Discard only:
  - The task left the List before the move synced: "This task moved to
    another List before its new order synced."
  - The List was archived or removed: "This task's List was archived or
    removed before its new order synced."

  Retrying an order in a List the task has left, or in one that is gone,
  means nothing. Gone anchors are not a conflict: the server falls back as
  `place` does.

- **Known limits.**
  - A task outside the List that holds exactly the same `sort_key` and
    `position_key` pair as a List task ties with it, so creation time and ID
    decide which comes first. A trade can flip that tie. Only legacy equal
    sort keys make such pairs.
  - On the server, a List task on that day with no `position_key` yet gets
    one filled in, and its version bumped, even when its position does not
    change. The key is the one sync reconciliation would give it.
  - The device mirror covers only the List tasks this device holds. Another
    device may move one of them to another day before this move syncs. Until
    the server's answer arrives, that task then shows at its traded position
    on its new day.

The step delta is zero online and offline.

### State, responsive, accessibility, and data contract

- **Offline.** With the kind open, **Move up in List** and **Move down in
  List** save on the device. The offline notice counts the queued move with
  other task changes. Drag keeps its online-only state.
- **Loading.** The device path needs no full-List load. When the view has not
  loaded every task, the anchors are the moved task's visible neighbours, and
  the server places the task after the one it follows.
- **Empty.** Not applicable: a move needs a neighbour, and the menu items stay
  disabled without one, as today.
- **Error.** A failed save on the device changes nothing in the view, and
  uses the existing error line and the unsafe-storage notice.
- **Read-only.** Unchanged: read-only access disables every reorder control.
- **Keyboard, touch, focus.** No control, accessible name, or focus target
  changes. The status message stays "Moved {title} within this List.".
- **Narrow viewport and reduced motion.** No layout change and no animation.
- **Rollback.** Closing the switch returns every control to the whole-set
  request. A move queued while it was open stays queued, and the server holds
  it until the switch opens again.
- **Destructive.** None: a move is reversible by moving the task back.

### Verification plan

- Unit, `task-commands/organization.ts`:
  - the route: on the device while the kind is open and the replica holds the
    task, and otherwise the online path, which keeps today's offline message;
  - lane anchors, past and new, with completed tasks between open ones;
  - the provisional List key;
  - the Planner slots, traded exactly and only on the moved task's day;
  - a kind closed before the write takes the online path, and a storage
    failure writes nothing.
- Unit, the replica effect: it writes the moved task's List key and each
  slot's `position_key`. It leaves a task that left the List unchanged. A
  replay over the server's rows shows the move until the server's answer.
- Component, Review: both conflicts offer Discard only, with their wording.
- Component, Tasks: with the kind advertised, offline **Move down in List**
  saves on the device and sends no `reorder-tasks` request. Without it, the
  offline message and the online request are unchanged.
- Worker: the effect ships with the drain, and the command stays out
  (metafile). The growth stays within +250 bytes gzipped and +700 raw.
- The B5 turn-on change runs the whole journey in live mode, at desktop and
  375 px: offline moves, a reload, then reconnect, with Planner showing the
  day in the List's new order.

## Amendment 2026-12-14: Planner preference reads (B6)

### User outcome and frequency

Planner's day columns show the owner's daily capacity. Plan and the timeline
use their working hours and planning increment. Moving a task to tomorrow
places it from their working-hours start. Once `planner-preferences` is turned
on, all of this uses the owner's own values offline too, instead of the
defaults. Every Planner visit reads these values, and an offline visit is
where the defaults show today. Nothing is turned on here: until the kind's
turn-on change, Planner and Tasks behave exactly as today.

### Existing journey and regression surface

Traced in code on 2026-12-14 at `e44993ca`. The authenticated app was not run,
because `planner-preferences` is not advertised in any environment, so the
new path is not reachable in the running app. Its whole-journey check belongs
to the kind's turn-on note in `docs/deployment.md`.

Today:

- **Planner.** On mount, Planner reads `/api/preferences/daily-capacity`.
  When Plan or the timeline first opens, it reads `working-hours` and
  `planning-increment` (`use-planner-preferences.ts`). If a request fails,
  for example offline, a notice says "Daily capacity could not be loaded.
  Planner is showing the default 6 hours." or "Planning preferences could not
  be loaded. Plan is using 09:00–17:00 and 5-minute increments." The defaults
  stay until the page reloads.
- **Planner's move to tomorrow** uses working hours only after the timeline
  has loaded them. Before that it uses 09:00 and 5 minutes.
- **Tasks' move to tomorrow** reads `working-hours` and `planning-increment`
  in the background while online, and uses the defaults until that read
  succeeds. Offline it never reads them.
- **Settings** edits all three online. Each save records a
  `planner-preferences` entity change (A3).

Adjacent journeys that must not regress:

- the capacity breakdown and remaining time in each day column, at desktop
  and in the 375 px day view;
- the timeline's working-hours band and drop targets;
- Planner's notices;
- the Settings edits;
- moving to tomorrow with the `t` shortcut and the Plan menu, in Planner and
  Tasks;
- the offline shell.

### Current pattern evidence

This is decision D4 of ADR 0055, accepted with the design above: replicate
the preferences for offline reads, and keep edits in Settings. It adds no
control, step, or wording. Only the values shown and the notices' timing
change, so there is no new workflow to compare. The read follows the cached
catalog rule this brief already uses for Lists, labels, and saved views: read
the replica while it can answer for the kind, and keep today's path
otherwise.

The step delta is zero, online and offline.

### Decision

- **Reading on the device.** While the replica can answer for
  `planner-preferences`, Planner and Tasks use its values and request none of
  the preference routes. An unset value reads as the server's default, as
  the routes answer.
- **Otherwise unchanged.** While the kind is not advertised, its stores are
  stale, or its first snapshot has not completed, Planner and Tasks read the
  routes as before, once the device's start settles (at most one second).
- **Requests and notices.** While the replica may still answer, no request is
  sent and no notice shows. That covers the time before its start settles,
  when its stored advertisement is not known yet, and the time while its read
  runs. The wait is bounded at one second. A normal start settles in tens of
  milliseconds, and the longest wait a start plans is the 300 ms cross-tab
  projection probe. A blocked start (an IndexedDB upgrade held by another tab,
  or a stalled session check) therefore delays today's requests by one
  second, never indefinitely. Once the replica holds the row, nothing is sent
  at all. Once it cannot answer, or the wait runs out, the requests go as
  today, and a failed one shows today's notice. If the replica answers after
  that, its values replace the server's or the defaults, and the notice is
  withdrawn: a notice stays only while neither source can answer.
- **Step delta with the kind off.** The requests still happen, with the same
  results and notices. They now go out once the device's start settles,
  rather than at Planner's first render, and at most one second later than
  today. Planner shows its loading skeleton until that start settles, so the
  day columns are not on screen during the wait.
- **Settings** is unchanged. It saves to the server only and does not write
  the device's copy. So a saved change reaches Planner and Tasks with their
  next sync, in the same tab as in any other. Opening the page starts that
  sync; until it completes, they show the values stored before, and offline
  they keep them until a sync succeeds. This is accepted as a known limit, not
  hidden.
- **Rejected alternatives:**
  - _Keep the requests, and use the replica only when one fails._ An offline
    page would still show the notice whenever the request failed before the
    replica answered.
  - _Let Settings write through the replica._ This is decision D4's rejected
    alternative: it would amend ADR 0025's Settings boundary.
  - _Read only after the first sync completes._ Offline, a page would show the
    defaults until it reconnects, which is the gap this step closes.

### Review hardening (B5b follow-up)

Review's two List messages for a move inside a List ("This task's List was
archived or removed before its new order synced." and "This task moved to
another List before its new order synced.") now need a conflict that both
names `listId` and carries the task:

- A task that went to Trash or was deleted forever settles as `deleted` with
  neither, and keeps the general "This task was removed on another device."
- "This task moved to another List…" also needs the task to be in another
  List now. A conflict that leaves it in its List, such as a full List or an
  order changed elsewhere, keeps the general field message.
- A conflict on another field keeps the general field message.

Review still offers Discard only for this kind.

### State, responsive, accessibility, and data contract

- **Loading.** The defaults show until the replica's read or the request
  answers, as today. The replica's read is local and usually faster.
- **Error.** The notice text is unchanged. It appears only when neither
  source can answer.
- **Offline and read-only access.** The values are read only, so read-only
  access changes nothing. Offline is the case this step serves.
- **Empty.** With no saved value, the defaults show, as the server answers.
- **Keyboard, touch, reduced motion, and the 375 px layout.** No control or
  layout changes. The values feed the same day column, timeline, and
  move-to-tomorrow rule at every width.
- **Data.** The server remains the authority. Settings writes the values, and
  the device reads only what sync delivered for its owner. The session fence
  clears the row with the other product records.
- **Rollback.** Removing the kind from `UREDAN_SYNC_ENTITY_KINDS` restores
  today's requests and notices. There is no queued write to hold.

### Verification plan

- Automated: the pure mapping and the real replica's offline read; the hook's
  reads, render stability, and its wait until the replica's start settles,
  bounded at one second with no timer or render for a normal start; Planner's
  hook holding every request while it waits, its notices once the replica
  cannot answer, and their withdrawal once it answers after all; the two hooks
  composed on fake timers: a start that never settles sends the request at
  exactly one second and shows today's notice, and a normal start without the
  kind sends it as the start settles; the whole Planner, with a start that
  never settles and one that settles late with the row, and with the notices
  read from the
  recorded toasts, showing the replica's capacity after a sync and when opened
  offline with no request and no toast, and today's request and toast without
  the kind; Tasks sending no preference request online while the replica holds
  the row, and placing a move to tomorrow from its working-hours start
  offline; Review's general messages for a gone task, another field, and a
  task still in its List; the worker metafile assertion. Each of these was
  also run with its change removed, and failed.
- At turn-on: the signed-in browser check in the kind's turn-on note in
  `docs/deployment.md`, at desktop and 375 px, online, offline, and after a
  reload.

## Amendment 2026-12-14: Create and apply in task details

### User outcome and frequency

Track D. While the Tasks sidebar's label edits save on the device, the task
details' **Create** in the Labels field saves there too, online or offline.
The owner names a missing label, and it is created and applied without
leaving the task. Before this, **Create** was hidden offline. The owner had
to reconnect, or create the label in the sidebar and come back to apply it.
Creating a label from task details is occasional and clusters in triage
sessions. No new kind is turned on: the create is `label-create`, and the
assignment is `set-labels` or `set-list-labels`, all already gated.

### Existing journey and regression surface

Traced in code on 2026-12-14 at `685ae270`. The authenticated app was not
run: no label kind is advertised in any environment yet, so the new path is
reachable only in tests until the label turn-on.

Today, task details' Labels field (`TaskLabelPickerPopover`, `allowCreate`
only online) runs **Create**, then a name, a colour, and a scope ("Available
everywhere" or "Only in {List}" when the task is in a List), then **Create and
apply**. That sends `POST /api/task-system/labels` or `…/lists/{id}/labels`,
then the page's assignment, `onSetLabels`. Planner and Tasks save a global
assignment on the device as `set-labels`. A List label's assignment is
`set-list-labels` while that kind is advertised, otherwise the online `PUT`.

Must not regress: the online create while the label kinds are off; the
List-scoped create; the card pickers, which never create; the sidebar's label
edits (B2b); Review for a refused create (B3b); label suggestions; read-only.

### Current pattern evidence

No new pattern. The control, its steps, and its saving rule are the ones this
brief accepted for label edits in the Tasks sidebar. The 2026-11-08 Todoist and
Linear evidence still applies.

### Options and rejected alternatives

- **Keep the create online.** Rejected: the owner leaves the task to create
  a label in the sidebar, and the same create behaves differently in two
  places.
- **Save on the device only while offline.** Rejected for the reason B2b
  saves sidebar edits on the device online too. An online create reaches the
  server before the replica knows it, and an assignment queued on the device
  could name a label the server does not have yet.
- **Save a List label on the device while its assignment uses the online
  `PUT`.** Rejected: that `PUT` would name a label still queued on the device.

### Decision

- **When it saves on the device.** **Create and apply** saves the label on the
  device while the sidebar's label edits do: the label kinds are advertised
  and the replica holds the label snapshot. It uses the sidebar's command,
  `createLabelCommand`, then applies the label through the page's existing
  assignment. The upload sends the create first, and the server applies it
  before the assignment that names it. If the server refuses the name,
  because another device took it, the assignment waits behind the create. Review
  then offers **Use existing** or **Rename** (B3b).
- **When Create shows.** Online, as today, or offline while the create saves
  on the device. Before the replica's labels load, an online create keeps
  today's request.
- **A List label** saves on the device only while its assignment does too:
  `set-list-labels` is advertised and the replica holds the task. Otherwise it
  keeps its online request. Offline, "Only in {List}" is then disabled but
  stays reachable with the arrow keys. It is described by the List's reason
  ("Connect to the internet to change {List} labels. Global labels remain
  available offline."), as is the scope field. A new global label still saves.
- **Refused before saving**, with the sidebar's messages: a name this device
  already has, 500 labels in the scope, and a missing or archived List. The
  form keeps the name.
- **Steps.** Unchanged online. Offline, **Create** → name, colour, scope →
  **Create and apply**, three steps where there were none.
- **Known limit.** Other Labels pickers, such as Planner's, list a label
  created on the device after it syncs. Track B's B7, which has Planner's
  pickers read the projected catalog, closes it. The details picker shows the
  new label at once, applied.

### State, responsive, accessibility, and data contract

- **Saving.** **Create and apply** keeps focus while the label saves: it is
  disabled with `aria-disabled`, not removed from the tab order. The popover
  cannot close mid-save.
- **Success.** The form closes, focus returns to **Create**, and a polite
  status says "Created and applied “{name}”." The label shows checked, and the
  count updates.
- **Refusal or failure.** The form stays with its name, focus stays on
  **Create and apply**, and an alert says why. Before this, the popover
  replaced every reason with "The label could not be created and applied. Try
  again.".
  - The alert gives the reason only for a deliberate refusal, from this device
    or the server: a taken name, the 500-label limit, an archived or missing
    List, or "Connect to the internet to create this label."
  - Every other failure, such as a dropped connection's "Failed to fetch" or a
    server error's text, keeps the general message. The panel holds the
    allowed reasons in an explicit list.
- **Offline without the kinds, read-only, loading.** Unchanged: **Create** is
  hidden, the picker is disabled, or the picker loads.
- **Narrow and touch.** The same popover. The disabled scope option keeps its
  touch-size row.
- **Rollback.** Before the kinds are advertised, before the first label
  snapshot, and after a server rollback, the create keeps today's request, as
  the sidebar does. A queued create is discarded in Review like any label
  create.
- **Data.** No new kind, schema, migration, or MCP capability. The worker is
  unchanged: none of these modules are in its metafile, and at `685ae270` it
  measured 405,369 raw and 116,318 gzip bytes with and without this change.

### Verification

- Component, against the real replica and a scripted `/api/sync`
  (`task-advanced-properties-label-create.test.tsx`):
  - offline, the create queues `label-create` and then `set-labels` naming it,
    with no request and no server re-read;
  - online, they upload in that order in one batch;
  - a name the server refuses leaves the assignment held behind the create;
  - a name this device has is refused with its reason, saving nothing;
  - each allowed reason shows, from the server and from this device, while a
    dropped connection or a server error's text shows the general message;
  - with the kinds off, the online create stays, and **Create** is hidden
    offline;
  - a List label saves on the device only while its assignment does, and
    otherwise keeps its online request or, offline, needs a connection.
- Stories with interaction tests (`task-label-picker.stories.tsx`):
  "Create while List labels offline", "Create returns focus", and "Create
  refusal keeps focus". Each fails when its behaviour is reverted.
- The label turn-on's whole-journey check adds an offline **Create and apply**
  from task details at desktop and 375 px, then a reload and a reconnect.

## Amendment 2026-12-19: Planner's List and label pickers (B7)

### User outcome and frequency

Planner's List and Labels pickers offer the same Lists and labels as the Tasks
sidebar. The owner creates a List or a label on the device, offline too, and
picks it at once in Planner's Quick Add, task details, a day's composer, or the
quick links, without waiting for a sync. Picking a List or label while
capturing or planning is a daily action. Creating one and then using it in
Planner is occasional, and clusters in triage and planning sessions. No new
kind is turned on: Planner follows the List and label kinds' existing gates.

### Existing journey and regression surface

Traced in code on 2026-12-19 at `800188f5`. The authenticated app was not run.
No List or label kind is advertised in any environment yet, and mock auth
never calls `/api/sync` (LF-40). So the new path is reachable only in tests
until the List and label turn-ons. Their whole-journey checks gain a Planner
step (see Verification).

Today, Planner keeps its own catalog:

- On open, Planner reads the active Lists, the active global labels, and each
  active List's labels from the server, and saves them on the device.
  Offline, it shows that saved copy.
- Its pickers all read that catalog: Quick Add, task details, the day and
  Braindump composers, the card and bulk Labels pickers, and the quick links.
- The Tasks sidebar already shows the replica's Lists and labels while their
  edits save on the device. It shows a change queued on the device at once,
  and otherwise the newer version. So a List or label created on the device
  shows in Tasks at once, but in Planner only after it syncs and Planner reads
  the server again. The label turn-on note and the task-details **Create and
  apply** amendment record this as a known limit, which this step closes.

Must not regress:

- Planner's pickers while the kinds are off, and offline from the saved
  catalog;
- the List order Planner sorts by;
- custom icons, online and in the offline shell;
- the catalog-refresh notices;
- Quick Add's label loading;
- task details' **Create and apply**;
- List-scoped labels;
- the Tasks sidebar.

### Current pattern evidence

There is no new pattern. This applies the rule this brief accepted for the
Tasks sidebar (2026-12-13) to Planner's pickers: while a catalog's edits save
on the device, the device's catalog, with its queued changes, is what the
owner works with. The evidence revalidated on 2026-11-08 still applies:

- Todoist and Linear keep offline changes on the device and sync them later,
  quietly.
- Neither documents projects or labels offline, so they do not settle which
  pickers offer a new one.

That choice follows from Uredan's own rule that the two pages show one catalog.
The controls, their steps, and their wording are unchanged, so further
research would not change the decision.

### Options and rejected alternatives

- **The sidebar's gate and overlay (chosen).** Planner uses the same gate,
  `listEditsSaveOnDevice` and `labelEditsSaveOnDevice`, and the same overlay
  over its server reads. The two pages then never disagree.
- **Read the replica once the entity kind alone is advertised.** Rejected.
  Planner would switch before Tasks does. With the edit kinds off, the
  replica cannot hold a device-created item, so the switch gains nothing and
  makes the two pages diverge.
- **Replace Planner's server reads with the replica.** Rejected. A server
  read newer than the replica's last sync, such as a List renamed on another
  device a moment ago, would be hidden until the next sync. The overlay keeps
  the newer version from either source.

### Decision

- **Gate.** While List edits save on the device, Planner's List pickers show
  the replica's active Lists over Planner's server read. The same holds for
  labels and the Labels pickers, with the active global labels and the active
  List labels of the shown Lists. The gate is the sidebar's: the entity kind
  and its four edit kinds are advertised, and the replica holds the snapshot.
- **Overlay rules,** as in the sidebar:
  - a change queued on the device always shows;
  - otherwise the newer version wins, from the replica or the server read;
  - an item only the server read holds stays until the replica holds it.

  An archived List or label leaves the pickers, and so do the labels of an
  archived List. This holds from the moment Planner opens, also offline and
  while sync fails: a List archived on the device, with the change still
  queued, is never offered from Planner's server read or saved catalog.
  Picking it would queue a change that conflicts once the archive syncs.

- **Queued Lists.** Planner reads no labels of a List whose create is still
  queued. The server does not hold it yet and would answer 404, failing the
  whole read. The replica holds any labels created in it.
- **Otherwise unchanged.** With the kinds closed, or before the replica holds
  the snapshot, Planner keeps its server reads and saved catalog. These still
  run and still update the saved catalog while the replica's show.

The step delta is zero online and offline. Creating a List or label stays in
Tasks and in task details' **Create and apply**. Planner's pickers only offer
the result sooner.

### Planner preferences: a late answer (from the B6 review)

The B6 rule "if the replica answers later, its values win" can show older
values over the server's. With a start slower than the one-second wait, the
server answers first. The replica then shows its stored copy, from its last
sync, which may predate that answer. Planner then holds the server's value:

- **When it holds.** When the server answered before the replica's start
  settled, Planner keeps the server's value while the replica shows what it
  first showed.
- **Release.** A different value means a later sync brought it. That value
  shows, and the replica's values show from then on.
- **Not held.** An answer after the start settled is not held. The replica
  can then show only what a sync brings, which is newer.
- **Failed reads** are unchanged: the replica's values replace the defaults,
  and the notice is withdrawn.

So no older value replaces a newer one on screen. The one-second wait is now
pinned by a test.

### State, responsive, accessibility, and data contract

- **Offline.** With the kinds open, the pickers offer the device's catalog,
  with its queued changes, from the moment Planner opens. Custom icons show
  the built-in icon in the offline shell, as the saved catalog does.
- **Loading.** Before the replica holds the snapshot, the pickers show what
  they show today. Quick Add's label loading ends once the replica's labels
  show, also in the offline shell without a saved catalog.
- **Empty.** No Lists or labels is the same empty state as today.
- **Error.** A failed server read keeps its notice rules. A List whose create
  is still queued no longer fails the List-label read.
- **Read-only.** Unchanged: the pickers stay as read-only access sets them.
- **Keyboard, touch, focus, narrow viewport, reduced motion.** No control,
  name, focus target, layout, or animation changes. An option appears or
  leaves as the catalog changes, as when a server read completes.
- **Rollback.** Closing the List or label kinds returns Planner's pickers to
  its server reads, with the sidebar. A change still queued shows as the
  server has it, or not at all, until the kinds return.
- **Destructive.** None: Planner only reads the catalog.

### Verification plan

- Unit, `use-planner-catalog.ts`:
  - the List and label mappings, with custom icons online and their absence
    in the shell;
  - Planner's own array is kept when nothing changes;
  - the newer version, a queued create, and a server-only List;
  - an item the replica holds archived, hidden from a fresh overlay, unless
    the page's copy is newer.
- Component, the whole Planner (`planner-client-catalog.test.tsx`):
  - with only the entity kinds, the server reads;
  - with the edit kinds, the newer of each, and no catalog notice;
  - offline, a List and labels created on the device show, an archived List
    leaves with its labels, and the queued List's labels are not read;
  - never a List the server archived, its active label, or an archived
    label;
  - opened online with sync failing, and opened offline from the saved
    catalog, a List and a global label archived on the device (still
    queued) are not offered, nor is that List's label.
- Preferences: the hold, per value, until a sync changes the replica's; no
  hold after the start settled; and the wait pinned at 1,000 ms.
- Mutation checks, each failing a test:
  - the entity-kind-only gate;
  - no queued-List skip;
  - no overlay;
  - archived items filtered out before the overlay (the first review's
    finding);
  - archived Lists, global labels, or List labels kept;
  - List labels of every List, not only the shown ones;
  - the overlay ignoring `hidden`, or applying it before the newer-version
    rule;
  - no hold, a hold after the start settled, and a hold never released;
  - a three-second wait.
- The List and label turn-ons run the whole journey in live mode, at desktop
  and 375 px. Offline, they create a List and labels in Tasks, then open
  Planner's Quick Add and a task's Labels picker: they offer the new ones,
  and not an archived List. Then they reload and reconnect.

## Amendment 2026-12-19: dragging within a List offline (B5c)

### User outcome and frequency

On a desktop with a fine pointer, an owner drags a card within a List's task
view offline, as they already can online and as **Move up in List** and **Move
down in List** already do offline. The drag saves one move on the device and
syncs later. Owners who plan from Lists reorder daily, and a drag is the
quickest way to move a card several places at once. No kind is turned on here.
Until the B5 turn-on change, every control behaves exactly as today.

### Existing journey and regression surface

Traced in code on 2026-12-19 at `800188f5`. The authenticated app was not
run, because `set-organization-order` is not advertised in any environment
yet. The whole-journey check belongs to the B5 turn-on change (see
Verification).

Today, after B5:

- **Online.** A drag calls `reorderListTask`, the same callback as the menu
  items. While the kind is advertised and the replica holds the task, that
  callback saves one move on the device.
- **Offline.** The menu items do the same. Drag, however, is off, because its
  enabling condition needs a connection. The B5b amendment kept that rule and
  left drag offline as a follow-up. So offline the card cannot be picked up,
  and the owner has to step one place at a time through the menu.

Must not regress:

- drag online, with the kind on or off;
- All's same-day reorder, which stays online-only (Track G);
- drag's other conditions: a fine pointer, every task in the List loaded, not
  read-only, not selecting, no change pending, an unfiltered default view;
- touch, which has no card drag;
- the menu items;
- drag's announcements and its keyboard path.

### Current pattern evidence

This is the B5b design, unchanged except for when drag is available. Drag
calls the same move as the menu items, which already save offline. Todoist and
Linear, revalidated on 2026-11-08 for that design, reorder items in place
offline and sync the order later. No control, step, or wording changes, so
further research would not change the decision.

### Options and rejected alternatives

- **Drag on offline in a List while the kind is advertised (chosen).** Drag
  then has exactly the menu items' availability, and it saves through the
  same callback.
- **Drag on offline for All's same-day reorder too.** Rejected for this step.
  That reorder has no command that saves on the device, so offline it could
  only fail. Its enabling condition is Track G's.
- **Keep drag online-only.** Rejected. Offline, a card that can be moved from
  its menu but not dragged is an unexplained gap, and stepping a card one
  place at a time through a menu is slow.

### Decision

- **When drag is on offline.** In a List's task view, drag stays on offline
  while `set-organization-order` is advertised with its gate open. Its other
  conditions are unchanged.
- **What a drop does.** A drop saves one move on the device, placing the task
  between its new neighbours in its lane, and the view shows the new order at
  once. The menu items do the same.
- **Unchanged.** Online, drag is unchanged. With the kind off, drag is off
  offline, as today. All's same-day reorder stays online-only.

The step delta is zero. Offline, a drag replaces a series of menu steps, and
no step is added.

### State, responsive, accessibility, and data contract

- **Offline.** With the kind open, a drop queues one `set-organization-order`.
  The offline notice counts it with other task changes. With the kind closed,
  drag stays off, as today.
- **Loading.** Drag waits until every task in the view has loaded, as today.
  Offline, that is the replica's view of the List.
- **Error.** If a move cannot be saved on the device, the card keeps its
  place, the error shows as for the menu items, and the drag announces "Could
  not move" with the task's title. A conflict at sync offers Discard, with
  B5b's messages.
- **Empty, read-only, selection mode, pending change.** Unchanged: drag is off
  or has nothing to move.
- **Keyboard, touch, focus, narrow viewport, reduced motion.** Unchanged. A
  coarse pointer and the 375 px view have no card drag and keep the named menu
  items. The drag's pickup, position, drop, and cancel announcements are
  unchanged.
- **Rollback.** Closing the kind turns drag off offline again. A held move
  follows B5's rollback.
- **Destructive.** None.

### Verification plan

- Component, in the offline Tasks shell on a fine pointer
  (`tasks-client-list-move.test.tsx`):
  - with the kind advertised, drag is on in the List, and a drop queues one
    move between its new neighbours and sends no request;
  - without the kind, drag is off offline;
  - in All, with the kind advertised, the same-day reorder's drag stays off
    offline.
- Mutation checks, each failing a test:
  - drag kept online-only;
  - All included offline;
  - no advertisement check.
- The B5 turn-on's whole-journey check adds a desktop drag offline: drag a
  card two places down in a List, reload and see the order kept, then
  reconnect and see one `set-organization-order` upload.

## Amendment 2026-12-20: labels of a List whose create is queued (B2 follow-up)

### User outcome and frequency

An owner creates a List in the Tasks sidebar while the List kinds save on the
device, and goes on working: Tasks keeps showing every List's labels with no
error, and the new List's **Labels** opens at once. Creating a List is weekly
at most, but every create online meets this until the List syncs. No kind is
turned on here. Until the List turn-on change, Tasks behaves exactly as today.

### Existing journey and regression surface

Traced in code on 2026-12-20 at `335a75e5`. The authenticated app was not
run, because the List kinds are not advertised in any environment yet. The
whole-journey check belongs to the List and label turn-on changes (see
Verification).

Today, while the four `list-` kinds are advertised:

- **The page's List-label read.** Each change to the sidebar's Lists reads
  the active labels of every active List, in one request per List, and fails
  as a whole if one request fails. A List created on the device is in the
  sidebar at once, but on the server only once its `list-create` syncs, and
  until then the server answers 404 for its labels. So, online, the read fails
  right after a create, and the page says "List labels could not be
  refreshed. Showing the list labels saved on this device." The other Lists'
  labels are not refreshed by that read either.
- **The List-label manager.** Opening **Labels** for that List reads its
  labels from the server, gets 404, and shows the error with **Retry**, which
  also blocks its changes, even while label edits save on the device.
- Planner already reads no labels of such a List (B7).

Must not regress:

- the read of every synced List's labels, and its merge or replace rules
  (B2b2);
- the read again once the new List syncs;
- the manager's server read while label edits use the server;
- the offline shell, which reads nothing from the server.

### Current pattern evidence

This keeps the B2 and B7 design: a List created on the device behaves as a
List at once, as in Todoist and Linear (revalidated on 2026-11-08 for B2), and
syncs later. Only which Lists a read asks the server about changes. No
control, step, or wording changes, so further research would not change the
decision.

### Options and rejected alternatives

- **Skip a List whose create is queued (chosen).** The page reads the labels
  of the Lists the server holds, and reads the new List's once it syncs. The
  manager shows the replica's labels for it while label edits save on the
  device. Planner and Tasks share the rule.
- **Treat a 404 as no labels.** Rejected. A 404 also means a List deleted
  elsewhere, whose labels the read must not keep, and the request is wasted.
- **Read each List on its own, so one failure spares the others.** Rejected
  for this fix. It keeps the failing request and its message for the new List,
  and changes how the read reports failures.
- **Also skip the manager's read while label edits use the server.** Rejected.
  The manager would then offer **Create**, which posts to the server and gets
  the same 404. Today's error and **Retry** say more until the List syncs.

### Decision

- **The page's read** asks only about Lists the server holds: a List whose
  create is still queued on the device is left out until it syncs, and then
  read as any other.
- **The manager**, while label edits save on the device, does not read a
  queued List's labels from the server: it shows the replica's, with no error,
  and its changes save on the device.
- **Unchanged.** While label edits use the server, the manager still reads
  the server and shows its error and **Retry** until the List syncs. With the
  List kinds off, nothing is queued, so nothing changes.

The step delta is zero: no step is added, and an error that stopped the
manager is gone.

### State, responsive, accessibility, and data contract

- **Loading.** The manager shows a queued List's labels at once, with no
  loading state, because nothing is read.
- **Error.** No error shows for a queued List. A read of the synced Lists that
  fails says so as today.
- **Offline.** Unchanged: the offline shell reads nothing from the server.
- **Empty.** A new List has no labels until one is created in it.
- **Keyboard, touch, focus, narrow viewport, reduced motion, read-only.**
  Unchanged: no control or focus order changes.
- **Rollback.** With the List kinds removed, a held `list-create` keeps its
  List out of the sidebar, as B2's rollback says, so nothing reads it.
- **Destructive.** None.

### Verification plan

- Component, in the online Tasks page with a replica
  (`tasks-client-list-label-manager.test.tsx`), whose server answers 404 for
  the labels of a List it does not hold:
  - with the List kinds advertised, a List created on the device is not read
    before it syncs, no "could not be refreshed" message shows, and it is
    read once the device holds the server's copy;
  - with the label kinds also advertised, its **Labels** opens with no server
    read, and a label created there queues one `label-create` in that List;
  - with the label kinds off, its **Labels** keeps the server read.
- Mutation checks, each failing a test or the lint: the page read keeping
  queued Lists; the manager reading a queued List; the manager skipping
  without the label kinds; no List counted as queued; every List counted as
  queued; and the read not running again when a List syncs (lint).
- The List turn-on's whole-journey check adds: online, create a List, and see
  no request for its labels before its `list-create` is answered, and no
  "could not be refreshed" message. The label turn-on's check adds: online,
  create a List and open its **Labels** at once, with no error.

## Amendment 2026-12-20: Move to Trash for a task this device does not hold yet

### User outcome and frequency

An owner moves a task to Trash from its details in Tasks, and it leaves the
view with **Undo**, whether or not this device has pulled that task yet. That
happens for a task another device or an MCP client created or changed after
this device's last sync, which the Task Library's server read already lists.
It is rare, but today it always fails.

### Existing journey and regression surface

Traced in code and reproduced in `tasks-client-commands.characterization.test.tsx`
on 2026-12-20 at `335a75e5`. The authenticated app was not run: the case needs
a second writer between two syncs, which the test builds directly.

- **Tasks** sends every Move to Trash through the replica's `delete`. For a
  task the replica does not hold, the replica refuses it, and the page shows
  "Task not found." above the tasks, online and offline. The task stays and
  nothing is sent, so the owner cannot move it to Trash until the next sync
  brings it.
- **Where a failure shows.** Tasks' only Move to Trash is in task details, a
  modal dialog that fills the screen below `md`. Every Move to Trash failure,
  a storage failure included, went to the page's error line behind it, and
  the dialog stayed as it was, with no error of its own. Complete from task
  details already shows its failure in the dialog, and so does Planner's Move
  to Trash.
- **Complete**, just above it, already keeps the server's route for such a task
  online and says it needs a connection offline.
- **Planner** reads its tasks from the replica, so it holds every task it
  shows. Its Move to Trash is unchanged.

Must not regress: Move to Trash on this device, online and offline, and its
**Undo**, which cancels a `delete` that has not left the device; a recurring
task's Move to Trash, which goes through the server; a storage failure, which
keeps the task and shows the device's error, now in task details; and
Planner's Move to Trash.

### Current pattern evidence

This is the rule Complete and the other task commands already follow (LF-09,
LF-38): a task the device holds changes on the device, and one it does not
hold keeps the server's route. No new control or step is added, so further
research would not change the decision.

### Options and rejected alternatives

- **The server's route online, and a connection message offline (chosen).**
  Move to Trash then works wherever the task shows, as Complete does.
- **Sync first, then move it on the device.** Rejected. It adds a wait to a
  one-tap action, and a sync that has not brought the task yet still fails.
- **Hide Move to Trash for such a task.** Rejected. The page cannot tell the
  owner why, and the server can move the task now.

### Decision

- **Online**, Move to Trash on a task this device does not hold sends
  `PATCH /api/task-system/tasks/{id}` with `action: "trash"` and the task's
  version, as before the replica. The task leaves the view, and **Undo**
  restores it through the server.
- **Offline**, it sends nothing and says "Moving this task to Trash needs a
  connection. Try again when you’re online.", as Complete does for such a
  task.
- **Every failure shows in task details.** Tasks throws a Move to Trash
  failure to the details view, as Planner does. The dialog stays open, shows
  the message in its error line, and its status says "Task not moved", so the
  owner can try again. Nothing shows on the page behind it.
- **Unchanged.** A task the device holds moves to Trash on the device, online
  and offline, through `moveToTrashOnDevice` in `task-commands/trash.ts`.

The step delta is zero: an action that failed now completes, and a failure
shows where the owner tapped.

### State, responsive, accessibility, and data contract

- **Loading.** None: the task leaves the view when the server answers.
- **Error.** Shown in task details, which stay open: the server's message
  for a server failure; the conflict message for a version conflict, which
  also loads the latest version; the connection message offline, instead of
  "Task not found."; and the device's error for a storage failure. The
  details' status says "Task not moved".
- **Narrow viewport.** At 375 px task details fill the screen, so the error
  shows on screen, in the dialog, and no longer on the hidden page behind it.
- **Focus and announcements.** Focus stays on Move to Trash. The error is in
  the modal dialog, so a screen reader can reach it; on the page behind an
  `aria-modal` dialog it could not.
- **Offline, keyboard, touch, reduced motion, read-only.** Unchanged: the
  same control. Read-only details still disable Move to Trash.
- **Rollback.** No switch: reverting the change brings back "Task not found."
- **Destructive.** Move to Trash keeps **Undo**, and Trash keeps Restore.

### Verification plan

- Characterization, in both page clients'
  `*-commands.characterization.test.tsx`, passing before and after the change:
  Move to Trash online and offline, and a storage failure; in Planner, a
  recurring task offline, which writes nothing.
- The fix, in Tasks: a task the device does not hold moves to Trash through
  the server online, and offline says it needs a connection and sends nothing.
  Both failed with "Task not found." before.
- Every Tasks failure, recorded with whether the details stay open: offline,
  a server failure (500), a version conflict (409), and a storage failure show
  in task details, which stay open, and not on the page.
- `task-inspector.test.tsx`: a Move to Trash that throws shows its message and
  "Task not moved", and Move to Trash stays available.
- Mutation checks, each failing a test: Tasks moving an unheld task on the
  device; Tasks without the offline message; Tasks sending a held task to the
  server; a command that writes nothing; Planner queuing a recurring task;
  Tasks showing failures on the page instead of in task details.
