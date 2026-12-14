# ADR 0055: Multi-entity offline replica and semantic outbox

- Status: Accepted
- Date: 2026-11-08 (proposed); accepted 2026-11-28
- Extends:
  [ADR 0010](./0010-offline-first-task-sync.md),
  [ADR 0012](./0012-mcp-first-application-access.md), and
  [ADR 0025](./0025-unified-local-first-authenticated-shell.md)
- Related:
  [ADR 0013](./0013-personal-task-system-and-navigation.md),
  [ADR 0014](./0014-advanced-personal-task-workflows.md),
  [ADR 0026](./0026-list-scoped-task-labels.md),
  [ADR 0036](./0036-planner-and-task-library-flow-refinements.md),
  [ADR 0041](./0041-daily-capacity-and-guided-planning.md), and
  [ADR 0046](./0046-list-hierarchy.md)
- Backlog items: LF-05, LF-15, LF-19, LF-20, LF-38 (local-first audit of
  2026-11-07)

This record is a proposal. Nothing in it changes accepted behavior until the
owner accepts it. The decisions that need acceptance are listed at the end.

## Context

ADR 0010 made tasks local-first. ADR 0025 extended the outbox to due dates,
List assignment, labels, and Move to Trash, and promised organization order
and attachment descriptors. The sync protocol in
`apps/app/src/lib/planner-sync-protocol.ts` still carries task mutations only:
`create`, `patch`, `set-completion`, `correct-completed-timeline`, `place`,
`assign-list`, `set-labels`, and `delete`. Every mutation and every change is
addressed by `taskId`.

Everything else the Planner and Tasks views edit is online-only:

- **Lists, labels, and saved views.** The browser keeps Lists, global labels,
  and List labels as one cached blob, `taskMetadataCatalog`, in replica
  metadata. Each online fetch replaces it. Planner and Tasks fetch different
  List sets and overwrite each other's copy. Saved views are held only in React
  state. Every create, rename, icon, colour, parent, archive, restore, reorder,
  and remove waits for a request.
- **Order inside a List.** The Tasks List view sends the complete ordered ID
  set with every task's expected version
  (`PUT /api/task-system/lists/:listId/reorder-tasks`). While the request runs,
  the moved card is read-only and every other direct reorder is disabled.
  ADR 0010 already calls whole-list reorders unsuitable for disconnected
  devices.
- **Trash Undo (LF-05).** Move to Trash is a replica `delete`. Undo calls the
  server restore route. Planner guesses the trashed version as `version + 1`;
  Tasks sends the pre-trash version. The server compares the trashed row's
  version, which `trashTask` has already incremented, so the two clients
  cannot both match it. Offline, Planner shows a failure toast and Tasks blocks
  the action. A queued, not-yet-uploaded `delete` is never cancelled.
- **Offline reads (LF-20).** Daily capacity, working hours, and planning
  increment fall back to defaults offline
  (`apps/app/src/components/planner/use-planner-preferences.ts`). The Trash
  view, saved views, the Files view, and the inspector's reminder and
  recurrence panels read from the server only.

On the server, the change log is `task_changes`
(`packages/db/src/schema.ts`). Its key is `(owner_id, revision, task_id)`,
`change_kind` is limited to `upsert` and `delete`, and `task_id` has no
foreign key. The owner head is `max(revision)` of that table, allocated under
the owner advisory lock (`allocateOwnerTaskRevision`,
`packages/db/src/task-sync.ts`). Lists, labels, and saved views have an
integer `version` but no revision and no change rows. The three planner
preferences are unversioned nullable columns on `profiles`. Organization
order is `task_organization.sort_key`, rewritten as `(index + 1) * 1024` on
every reorder, which also mirrors the new relative order into Planner day
slots (ADR 0036). Deployed `reconcileOwnerTaskChanges` treats a latest
`upsert` row whose task no longer exists as a legacy deletion and writes a task
tombstone for it.

Since 2026-11-07 the browser sends `x-uredan-sync-client: 2`, parses responses
tolerantly, and the server validates each mutation on its own. A server whose
protocol revision is older than the client's leaves a mutation it cannot
validate unsettled, with no receipt.

## Decision

Generalize the replica and the outbox from tasks to a small set of
owner-scoped entity kinds, under the same transaction, receipt, revision,
conflict, session-fence, and entitlement rules as ADR 0010.

### Scope

| Entity kind           | Offline commands                                                                       | Stays online, and why                                                                                                                                                        |
| --------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list`                | create, rename, preset icon, colour, move (sibling order and parent), archive, restore | **Remove**: permanent, needs task unassignment, recurrence-template rewrites, List-label deletion, and a saved-view reference check. **Custom icon upload**: binary content. |
| `label`               | create (global or List-scoped), rename, preset icon, colour, move, archive, restore    | **Remove**: permanent (`tasks:delete`). **Custom icon upload**: binary content.                                                                                              |
| `saved-view`          | create, rename, update definition, move, archive, restore                              | Nothing else exists.                                                                                                                                                         |
| `planner-preferences` | read only: daily capacity, working hours, planning increment                           | **Edits**: they live in Settings, which ADR 0025 keeps server-authoritative and outside the replica. See decision D4.                                                        |
| `trashed-task`        | read only: the Trash view                                                              | **Delete forever and Empty Trash**: permanent.                                                                                                                               |
| `task` (new kinds)    | `restore` (Trash Undo and Restore), `set-organization-order` (order inside a List)     | Permanent delete.                                                                                                                                                            |

Reminders, recurrence rules, and custom icons are not entity kinds in this
decision. Task status assignment with a read-only `status-catalog` kind,
List-scoped label assignment, checklist operations, and attachment descriptors
are proposed in the amendments to ADR 0032, ADR 0026, and ADR 0034 and in
ADR 0056. They reuse the framework defined here.

An offline command that this table keeps online stays visible and uses the
existing "needs a connection" treatment. Archive is the offline alternative to
List or label removal.

### Protocol evolution

Stay on `schemaVersion: 1` and raise the client protocol revision to 3.
Every deployed server checks the schema-version literal strictly, so a v2
envelope would be refused whole by each older server, including one restored
by a rollback. ADR 0025 already requires additive evolution.

- **Task-addressed kinds** (`restore`, `set-organization-order`, and the kinds
  in the amendments) keep the existing base, including `taskId`.
- **Entity-addressed kinds** use a parallel base:
  `schemaVersion`, `mutationId`, `clientId`, `clientSequence`, `entityKind`,
  `entityId`, `baseRevision`, and `kind`. They have no `taskId`. A singleton
  entity uses the nil UUID as its `entityId`.
- **Kind tokens** are hyphenated, such as `list-create`, `list-update`,
  `list-move`, `list-set-archived`, `label-create`, `label-update`,
  `label-move`, `label-set-archived`, `saved-view-create`,
  `saved-view-update`, `saved-view-move`, and `saved-view-set-archived`. They
  must match the receipt token pattern `^[a-z][a-z0-9-]{0,39}$`, so an older
  server can still record an unknown kind.
- **Field updates** carry `values` and `expected` like task `patch`: every
  changed field has its expected base value.
- **Moves** carry `beforeId`, `afterId`, a client provisional order key, and
  the previous parent and neighbours, like task `place`. A List move also
  carries `parentListId` and `previousParentListId`; changing a List's parent
  is a move.
- **Archive and restore** are one `*-set-archived` kind with `archived` and
  `previousArchived`. Setting the state the entity already has is applied as a
  no-op.

**Request headers.** Revision-3 browsers send
`x-uredan-sync-entities` with the entity kinds this build can apply, and
`x-uredan-sync-entity-snapshot` with the kinds it still needs to bootstrap.
Headers keep the request body schema unchanged for older servers.

**Feature advertisement.** The server answers `x-uredan-sync-features` with
the mutation kinds and entity kinds it currently accepts. The replica stores
the last advertised set in owner metadata. A command routes through the outbox
only when its kind was advertised. Otherwise the client keeps today's online
path, and offline shows the existing "needs a connection" state. A response
without the header after one that had it means the server rolled back: the
client marks its entity stores stale and returns to the online catalog fetches
until the header returns. It then requests a fresh snapshot.

**Responses.** Add two change kinds, `entity-upsert` and `entity-delete`,
each carrying `revision`, `entityKind`, `entityId`, and for an upsert the
entity payload. The server sends an entity change only to a client that listed
its entity kind in `x-uredan-sync-entities`. Revision-1 and revision-2
clients therefore never see a change kind or entity kind they cannot apply,
which the tolerant parser would otherwise report as incompatible. Their cursor
still advances across revisions that contain only entity changes, because the
cursor is the owner head (see below).

**Older tabs on the same database.** A revision-2 tab never asks for entity
changes, so it must not advance a cursor that a revision-3 tab shares. The
revision-3 client therefore raises the Dexie schema to version 5 and bumps the
task projection version. An older tab then closes on `versionchange`, or is
refused writes as `superseded` (the LF-36 rules), and stops syncing until it
reloads.

**Entity snapshots.** A kind listed in `x-uredan-sync-entity-snapshot` is
returned as additive response fields to that revision-3 client: the live rows
of the kind at the current owner head, paged under the existing change limit
with their own continuation. The browser stages the pages and applies them in
one IndexedDB transaction, then records an entity floor equal to the snapshot
revision. A later change for that kind at or below the floor is ignored. The
snapshot is always taken at the current head, which is at or after the
replica's cursor, so no entity change is missed and older re-delivered changes
cannot regress it.

**Tolerant parsing and per-mutation validation.** The tolerant parser treats
an entity payload's presentation fields, such as icon and colour tokens, as
degradable, with the same fallbacks as task fields. An unknown entity kind or
change kind remains structural. The server validates each entity mutation on
its own, as it does for tasks, and settles an invalid one as
`rejected/invalid` with a receipt. A server that recognises the protocol but
has an entity kind switched off leaves the mutation unsettled rather than
rejecting it, so turning the kind back on applies it.

**Ordering and dependencies.** The upload order is still `clientSequence`. The
rule "later mutations of the same task wait" becomes "later mutations of the
same entity wait", keyed by `entityKind:entityId` (`task:<id>` for tasks). It
also covers references. When the server leaves a create unsettled, later
mutations in the same request that reference that entity wait too:

- `assign-list` references a List;
- `set-labels` and `set-list-labels` reference labels;
- a List-scoped `label-create` references its List;
- a saved-view definition references Lists and labels.

On the client, a queued mutation that references an entity whose create needs
attention is held back and not uploaded. Queue review shows it under that
create. Removing the create from the queue also removes its dependents, with
the same retained, restorable semantics as the existing **Remove from queue**.

### Change log and revisions

- **One owner revision sequence** covers tasks and entities. A transaction that
  touches both, such as an online List removal that unassigns tasks, deletes
  List labels, and promotes child Lists, writes all of its rows at one
  revision. Pulls page that revision with the continuation mechanism, so the
  browser still applies it atomically. Separate per-entity cursors were
  rejected because they cannot keep such a transaction atomic.
- **A new table, `owner_entity_changes`**, holds entity rows:
  `owner_id` (foreign key to `profiles`, cascade), `revision`, `entity_kind`,
  `entity_id`, `change_kind` (`upsert` or `delete`), and `changed_at`. The key
  is `(owner_id, revision, entity_kind, entity_id)`, with an index on
  `(owner_id, entity_kind, entity_id, revision)`. `entity_kind` has no CHECK,
  so a later kind needs no constraint change; the application validates it.
  Reusing `task_changes` was rejected, because deployed reconciliation would
  turn a List's `upsert` row into a task tombstone.
- **The allocator, head, and anchor become unions.** The next revision is one
  more than the greater of the two tables' maximums, still allocated under the
  owner advisory lock. The pull head is the same union. The cursor anchor hashes
  the first change at the cursor revision, ordering task rows by task ID before
  entity rows by kind and ID; an entity row contributes its kind as well as its
  ID. The continuation gains an optional `afterEntity` (`kind` and `id`), sent
  only to revision-3 clients, because the response continuation schema is
  strict for revision-2 parsers.
- **Entity rows carry no revision column.** The replica stores, per entity, the
  revision of the last change it applied, and sends it as `baseRevision`. The
  server rejects a `baseRevision` above the head as `rejected/invalid`, the
  same restore-detection rule tasks use.
- **Tombstones.** Deleting an entity, which happens online or through MCP,
  writes an `entity-delete` row. Archive is an ordinary field change and writes
  an `upsert`. Tombstones follow the same retention horizon the server-cost
  work (LF-32) sets for task tombstones. A cursor behind that horizon resets.
- **Every writer records a change.** Every repository function that writes
  `task_lists`, `task_labels`, `task_saved_views`, the three planning-preference
  columns of `profiles`, or `task_trash` allocates the owner revision under the
  owner lock and records an entity change in the same transaction. This covers
  browser routes, MCP tools, imports, and jobs. A source contract test enforces
  it, as LF-07's test does for `tasks`. If the server-cost work introduces an
  owner head record, entity writers advance that same record.
- **Receipts.** Entity mutations reuse `sync_mutation_receipts`. `task_id`
  holds the addressed entity ID; it has no foreign key and UUIDs do not
  collide across kinds. A new nullable `entity_kind` column marks the kind,
  with null meaning a task. `mutation_kind` stores the legacy token `patch`,
  because its CHECK lists only the original five kinds, and
  `protocol_mutation_kind` stores the real kind. Receipts contain no names or
  definitions.

### Merge and conflict rules

These rules extend the ADR 0010 merge rules unchanged in spirit: mutations
are semantic, a stale change to a field that moved is an explicit conflict
with server state kept canonical, and the attempted value stays recoverable.

- **Field updates.** Different fields merge. A field whose current value
  differs from `expected`, and also from the attempted value, is a
  `changed-field` conflict that returns the server entity. An update that
  already matches the server is applied as a no-op.
- **Create.** Entity IDs are client-generated UUIDs and are final. A create
  replayed after a lost response is a receipt duplicate. A label or saved view
  whose case-insensitive name already exists for the owner, or a List created
  with an ID that already exists, is an `already-exists` conflict. Review offers
  **Use existing**, which re-points this device's queued references to the
  existing entity and discards the local create, and **Rename**. Both reuse
  the existing Review dialog.
- **Moves.** The latest server-accepted move of one entity wins. The server
  places the entity between the current positions of its anchors. A missing
  anchor falls back to the other anchor, then to the original edge, then to the
  end, the same rule LF-39 accepted for task placement. A List move is
  rejected as `rejected/invalid` when it would create a cycle, use a foreign or
  missing parent, or exceed depth four (ADR 0046). The replica runs the same
  pure checks first, so these rejections need a concurrent change.
- **Archive and restore.** Concurrent archive and restore of one entity: the
  later accepted one wins. A List or label archived elsewhere is not offered in
  pickers. A queued `assign-list` to a List archived concurrently becomes a
  `changed-field` conflict on `listId` that names the archived List.
- **Delete wins.** An entity removed online wins over a stale offline edit,
  move, or reference. The mutation becomes a `deleted` conflict and the
  attempted values stay recoverable. A queued `assign-list` or label
  assignment that references a removed entity conflicts the same way.
- **Labels.** A label's scope is fixed at creation: `listId` cannot change.
  The 500-label bound is checked by the server under the lock; the sync adapter
  reads the current count instead of trusting a client-supplied
  `expectedCount`. A full catalog settles the create as `rejected/invalid`.
- **Saved views.** The definition is one field, replaced whole and validated
  by the server. A reference to a List or label that no longer exists is
  `rejected/invalid`. The 100-view bound is enforced like the label bound.

### Ordering keys

- **Lists, labels, and saved views** keep their numeric server sort keys. The
  wire carries anchors and a client provisional key. The server computes the
  canonical key as the midpoint between the anchors' current keys and breaks
  ties by entity ID. When the gap is too small, or for labels whose
  `sort_key` is an integer, the server renumbers that sibling set in the same
  transaction, so the changes share one revision. These catalogs are small, so
  no new position-key columns are added.
- **Task order inside a List** (`set-organization-order`) has the same shape as
  `place` on the organization axis: `listId` (the task's expected current
  List), `beforeId`, `afterId`, a provisional key, and the previous key and
  neighbours. The server computes the midpoint of
  `task_organization.sort_key` and renumbers that List in one revision when the
  gap is exhausted. A task that left the List concurrently is a
  `changed-field` conflict on `listId`.
- **The Planner mirror is preserved.** As ADR 0036 requires,
  `set-organization-order` reassigns the existing Planner slots of tasks that
  share a planned day with the moved task, in their new relative order. The
  server writes both `sort_key` and `position_key` for those tasks, which also
  closes a known gap: today's mirror updates only `sort_key`. The replica
  applies the same pure mirror function locally, so the Planner reflects the
  move before sync.
- **Amendment (2026-12-14, Track B step B5): `plannerSlots`.** The
  `set-organization-order` wire adds one field, `plannerSlots`: the device's
  mirror result, as `{ taskId, positionKey }` for each List task on the moved
  task's planned day (at most 500, unique, valid task IDs). It is additive
  and the server ignores it: the server computes the order and the mirror
  from its own rows. The device needs it because it rebuilds a queued
  change's rows from that change alone, after a reload or when an earlier
  change settles. The server reads it only to derive gate record keys, so
  while the kind is switched off it also holds later changes of those
  tasks. The mirror touches only the List's tasks on that day, which trade
  the `sort_key` and `position_key` pairs they hold, each pair whole, so a
  deep midpoint `position_key` is never rounded through the float
  `sort_key`. The existing whole-set reorder (`tasks.reorder_in_list` v1) is
  unchanged and still writes only `sort_key`.

### Task restore (LF-05)

Add a task-addressed `restore` kind, with `baseRevision` set to the revision
of the trash change the replica holds.

- **Local cancel.** When the task's `delete` is still in the outbox with zero
  delivery attempts and no sync in flight, Undo removes that `delete` locally
  and restores the projection row in one transaction. Nothing is uploaded.
- **Queued restore.** Otherwise Undo, and Restore in the Trash view, append
  `restore`. The projection moves the task from the `trashed-task` store back
  to `tasks`.
- **Server rules.** A task in Trash is restored through the canonical restore
  with its current trashed version, read under the lock, so neither client
  supplies a version any more. Restoring an active task is applied as a no-op.
  A permanently deleted task is a `deleted` conflict. Its Review keeps the last
  snapshot and offers **Restore as new task**, which re-creates it with a new
  ID from the retained fields.
- **Recurring tasks** keep their current server Trash path in Planner and
  their Undo stays online in this decision.

### Replica storage and offline reads

- **Stores.** Dexie schema version 5 adds `lists`, `labels` (with an index on
  `[ownerId+listId]`), `savedViews`, `plannerPreferences` (one row per owner),
  and `trashedTasks`. Each row holds the payload and its last-applied
  revision. The outbox and conflict stores gain an `[ownerId+entityKey]`
  index; task rows keep the `[ownerId+taskId]` index.
- **Migration.** The version 5 upgrade leaves the new stores empty. They fill
  only from snapshots of advertised kinds, and until a kind's snapshot
  completes the interface keeps rendering from `taskMetadataCatalog`. The blob
  stays in metadata, and is still updated, during rollout, so a client rolled
  back to a revision-2 build still finds a current catalog. A later release
  removes it. (Revised during the Release C review on 2026-12-07: the proposal
  copied the blob into provisional rows, but a copy would hold one owner's
  catalog in stores that an older build does not clear at sign-out. Session
  activation now also deletes entity rows of owners with no live session.)
- **One catalog.** Planner and Tasks read Lists, labels, and saved views from
  the replica stores. Their separate catalog fetches end once the server
  advertises the kinds, which also removes the Planner/Tasks List-set
  overwrite. Archived entities are rows with `archivedAt`; views filter them.
- **Trash view.** The server records a `trashed-task` entity change when a
  task enters Trash, is restored, is deleted forever, or is purged. The payload
  is the task's last synchronized shape plus `trashedAt`. The Trash view reads
  that store, and Restore and Undo use it.
- **Planner preferences.** The Planner and the Tasks "move to tomorrow" path
  read daily capacity, working hours, and planning increment from the replica
  instead of defaults. The defaults remain only before the first snapshot.
- **Inspector panels.** The checklist, reminder, and recurrence panels render
  from the projection (`checklistItems`, child task rows, `reminder`,
  `recurrenceStatus`, `recurrenceFutureDates`, and
  `recurrencePreviewTemplate`) and refresh from the server only while online.
  Editing reminders and recurrence rules stays online: they are server-authored
  transitions under ADR 0025. The Files view and attachment list are defined
  in ADR 0056.
- **Session fence and privacy.** The new stores are product records. Sign-out,
  account switching, and the session-ending fence clear them in the same
  transaction as tasks and the outbox. Entity names and definitions never
  appear in logs, diagnostics, or receipts.

### MCP parity

The sync route remains a browser transport adapter under ADR 0012. MCP does not
expose the sync protocol. Every mutation kind maps to exactly one canonical
`@uredan/application` capability that MCP also exposes. MCP writes produce the
same change rows, so replicas observe them.

| Sync kind                | Canonical capability                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------ |
| `list-create`            | new `lists.create_v5`: accepts a caller-generated List ID without a removal mutation |
| `list-update`            | new `lists.update_v5`: optional field-level `expected` values                        |
| `list-move`              | new `lists.move`: anchors and parent, replacing whole-set reorder for one List       |
| `list-set-archived`      | `lists.archive_v4`, `lists.restore_v4`                                               |
| `label-create`           | `labels.apply` and `list_labels.apply` `create` (already take a caller ID)           |
| `label-update`           | new `labels.apply_v2` and `list_labels.apply_v2`: optional `expected` values         |
| `label-move`             | the same v2 commands with an anchor-based `move`                                     |
| `label-set-archived`     | `labels.apply` and `list_labels.apply` `archive` and `restore`                       |
| `saved-view-*`           | new `saved_views.apply_v2`: `expected` values and an anchor-based `move`             |
| `restore`                | `tasks.restore`                                                                      |
| `set-organization-order` | new `tasks.move_in_list`: anchors, with the ADR 0036 Planner mirror                  |

Field-level expected-value checks live in these application capabilities, not
in the sync route, so MCP clients get the same compare-and-set behavior. The
existing task `patch` comparison in `planner-sync-server.ts` predates this rule
and moves into the application during LF-38. Each new capability ships with
its MCP tool, least-privilege scope (`tasks:write`), registry entry, and
contract tests in the same change, and `pnpm mcp:check` gates it. Earlier
versions stay unchanged.

### Rollout

Each step is a separate release so that rolling back one step is always safe.

1. **Expand migration.** Create `owner_entity_changes` and add the nullable
   `sync_mutation_receipts.entity_kind` column. No backfill.
2. **Release A, read-compatible.** Allocator, head, cursor anchor, and pull
   use the union of both tables. The server still accepts protocol revision 2
   at most and writes no entity rows. Rolling back from release B to A is
   therefore safe, because A never allocates a revision that B already used.
3. **Release B, entity changes.** Every entity writer records changes. The
   server accepts revision 3, serves entity changes and snapshots to clients
   that ask for them, and advertises each kind behind a default-off server
   switch.
4. **Release C, clients.** Browsers send revision 3, adopt Dexie version 5,
   and route each command through the outbox only when its kind is advertised.
   Kinds are switched on one at a time: Lists, labels, saved views, `restore`,
   then `set-organization-order`.
5. **Cleanup.** After no deployed client depends on `taskMetadataCatalog`, a
   later release stops writing it.

**Rollback.** Switching a kind off makes the server leave its queued
mutations unsettled and stop advertising it; clients return to the online path
for new commands and keep queued work until the kind returns. Rolling back the
application from B to A stops entity writes, so revision-3 clients see the
advertisement disappear, mark entity stores stale, and request a snapshot once
it returns. Rolling back across release A after B has written entity rows is
not supported: a pre-A build allocates from `task_changes` alone and could
reuse a revision. Production does not reverse the migration. Defects ship as
forward fixes.

### Implementation plan: shared task commands (LF-38)

LF-38 is architecture only and needs no separate ADR. It is a precondition for
this wave, because Planner (7.8k lines) and Tasks (10.6k lines) each implement
the same commands, which is how LF-09's differences arose.

- **Module.** Add `apps/app/src/lib/task-commands/`, one module per command
  family: capture, fields, placement, organization, labels, status, Trash,
  checklist, attachments, and catalog. Each command takes the replica, the
  catalog snapshot, and its input. It validates against local state and
  commits through one replica write.
- **Atomic writes.** Commands that need several outbox records commit them with
  the atomic multi-mutation replica write planned for Wave 2. Quick Add with a
  List and labels is one example. Until that method lands, a command that needs
  it stays on its current path.
- **Shared callers.** Planner, Tasks, and route Quick Add call the same command.
  Focus, announcements, Undo toasts, and layout stay in the components.
  Online-only fallbacks, such as List removal, live in the command module, so
  each surface shows the same "needs a connection" state.
- **Migration order.** First add this wave's new commands there (`restore`,
  `set-organization-order`, entity CRUD). Then move existing families one at a
  time, each behind characterization tests: Duplicate, Quick Add, placement,
  List and label assignment, field patches. Delete the per-client copy in the
  same change. LF-37's in-memory optimistic layer shrinks as each family moves.

The suggested order across this wave, and the file-ownership split for
parallel sessions, are in the
[offline coverage implementation plan](../local-first-offline-coverage-plan.md).

## Consequences

- Lists, labels, saved views, task order inside a List, and Trash Undo finish
  locally and survive reload. Planner preferences, the Trash view, and
  inspector panels read correctly offline.
- One revision sequence keeps cross-entity server transactions atomic for
  replicas, at the cost of a union allocator and a two-release rollout.
- The protocol gains entity-addressed mutations and changes, a feature
  advertisement, and snapshots. Older tabs keep working because they never
  receive what they cannot parse.
- Seven capability versions are added, each with MCP parity. Every catalog
  writer must record a change, enforced by a contract test.
- Removing a List or label, custom icons, preference edits, reminder and
  recurrence edits, and recurring-task Trash stay online.

## Rejected alternatives

- **Protocol schema version 2.** Every deployed server, and every rollback
  target, would refuse it whole.
- **Reuse `task_changes` with an entity column.** Deployed reconciliation would
  write task tombstones for entity IDs during a rolling deploy or rollback.
- **A cursor per entity kind.** A List removal could not apply atomically with
  its task unassignments.
- **Keep the catalog blob and refetch it more often.** It cannot carry offline
  writes, receipts, conflicts, or tombstones, and the overwrite between
  Planner and Tasks would remain.
- **Whole-collection reorder offline.** One concurrent edit anywhere in the set
  conflicts the whole move.
- **A CRDT or managed sync service.** ADR 0010's reasons still hold.

## Accepted decisions

The owner accepted every recommended option on 2026-11-28. Each alternative
below is recorded as rejected.

- **D1 Protocol evolution.** Accepted: additive kinds under `schemaVersion: 1`,
  client revision 3, entity changes sent only to clients that list the kind.
  Rejected alternative: a schema version 2 envelope with a dual-protocol server.
- **D2 Change log.** Accepted: one owner revision sequence across a new
  `owner_entity_changes` table and `task_changes`, introduced read-first over
  two releases. Rejected alternative: a separate entity change stream with its
  own cursor.
- **D3 Permanent removal.** Accepted: List and label removal stay online;
  Archive is the offline path. Rejected alternative: queue removal offline with
  its confirmation, accepting that a rejected removal reappears.
- **D4 Planner preferences.** Accepted: replicate for offline reads only; edits
  stay in online Settings as ADR 0025 decided. Rejected alternative: let
  Settings write the three values through the replica, amending ADR 0025's
  Settings boundary.
- **D5 Trash view offline.** Accepted: a `trashed-task` entity kind. Rejected
  alternative: keep trashed tasks in the task store with `trashedAt`, which
  changes what `delete` means per client revision.
- **D6 Organization order.** Accepted: anchor-based `set-organization-order` on
  the numeric key, keeping the ADR 0036 Planner mirror. Rejected alternative:
  add a lexicographic organization position key column.
