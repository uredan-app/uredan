# Offline Planner replica modules

This document records the compatibility boundary and implementation ownership for the browser
replica accepted by [ADR 0010](./adr/0010-offline-first-task-sync.md). The refactor tracked by
issue #284 changes no user journey, storage contract, or synchronization semantics.

## Pre-refactor baseline

The following inventory was captured from `origin/main` before the #284 extraction. All
production callers imported the single `apps/app/src/lib/planner-replica.ts` module. That
2,836-line module directly depended on:

```text
@uredan/ui type contracts
Dexie
lib/billing-mode
lib/calendar-events-client
lib/planner
lib/planner-position
lib/planner-sync-protocol
browser IndexedDB, BroadcastChannel, Web Locks, fetch, navigator, and crypto APIs
```

Its public value exports were:

```text
PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT
PlannerReplica
activatePlannerReplicaSession
createPlannerReplica
getPlannerReplicaStatus
loadLatestPlannerReplicaBootstrap
loadPlannerReplicaTaskCreationDrafts
migratePlannerReplicaNamespace
preparePlannerReplicaForSessionEnd
purgePlannerReplica
purgePlannerReplicaCalendarEventRanges
reconcilePlannerReplicaCalendarProjectionEpoch
recoverPlannerReplicaSession
savePlannerReplicaTaskCreationDraft
syncTasksToPlannerTasks
```

Its public type exports were:

```text
PlannerReplicaBootstrap
PlannerReplicaBootstrapOptions
PlannerReplicaBootstrapSnapshot
PlannerReplicaCalendarEventPurgeOptions
PlannerReplicaCalendarEventRange
PlannerReplicaCalendarEventRangeInput
PlannerReplicaCompletedTimelineCorrection
PlannerReplicaConflict
PlannerReplicaCreateInput
PlannerReplicaLabel
PlannerReplicaOptions
PlannerReplicaPatch
PlannerReplicaPendingCreate
PlannerReplicaSessionActivationOptions
PlannerReplicaSessionEndOptions
PlannerReplicaSessionEndResult
PlannerReplicaSnapshot
PlannerReplicaStatus
PlannerReplicaTaskCreationDraftRecord
PlannerReplicaTaskMetadataCatalog
PlannerReplicaTaskMetadataCatalogUpdate
PlannerReplicaTaskMetadataLabel
PlannerReplicaTaskMetadataList
```

The implementation graph was therefore a single fan-in and fan-out point:

```text
Planner, Tasks, Quick Add, Settings, and offline shell callers
                         |
                         v
                 planner-replica.ts
       / storage / session / tasks / sync / calendar \
                         |
                         v
        Dexie + sync protocol + browser coordination APIs
```

## Current module graph

`apps/app/src/lib/planner-replica.ts` remains the only supported public import. It is now a
small compatibility facade with exactly the baseline exports above.

```text
planner-replica.ts (compatibility facade)
  |-- planner-replica/storage.ts -----------> lib/storage-durability (types only)
  |-- planner-replica/durability.ts --------> storage (types only)
  |-- planner-replica/namespace.ts ---------> storage
  |-- planner-replica/calendar-cache.ts ----> storage
  |-- planner-replica/task-materialization.ts -> storage
  |-- planner-replica/session.ts -----------> namespace, calendar-cache, storage
  `-- planner-replica/replica.ts -----------> task-operations, task-materialization, storage,
        |                                    sync-errors, ../planner-sync-update
        |-- sync-errors.ts -----------------> (no replica imports)
        `-- task-operations.ts -------------> replica-base, task-materialization, storage
              `-- replica-base.ts ----------> durability, namespace, session,
                                               calendar-cache, task-materialization,
                                               storage, lib/storage-durability
```

The graph is deliberately acyclic. Directory-internal exports are implementation details; app
callers must continue to use the compatibility facade.

## Ownership and extension points

- `storage.ts` owns Dexie versions, stores, indexes, serialized record shapes, database and
  coordination identifiers, and public replica types. A storage-shape change belongs here and
  requires a separately reviewed compatible migration plus an update to the storage-contract
  characterization test.
- `namespace.ts` exclusively owns the Nunc-to-Uredan namespace quarantine, verified copy, and
  source-deletion sequence.
- `calendar-cache.ts` owns date-range and projection-epoch validation. Owner/session-fenced
  calendar cache entry points remain in `session.ts` and `replica-base.ts`.
- `durability.ts` owns storage-failure classification (`PlannerReplicaStorageError` and its
  `quota`, `closed`, `superseded`, and `storage` codes), the recovery copy, and the stale-outbox
  warning. The browser persistence policy and `estimate()` rounding live in
  `apps/app/src/lib/storage-durability.ts`.
- `task-materialization.ts` owns pure projection, ordering, placement validation, entitlement
  normalization, and semantic mutation replay.
- `replica-base.ts` owns database lifetime, owner/session assertions, initialization,
  subscriptions, snapshot hydration, metadata, owner-scoped calendar range storage, the
  `versionchange`/`blocked` handlers, the cross-tab projection probe, the unsafe-storage state,
  and persistent-storage requests.
- `task-operations.ts` owns atomic local task projection plus outbox append, ordering
  compaction, local commands, and pending-create discard.
- `replica.ts` owns synchronization batching, server rebase, continuation staging, conflicts,
  retry, tolerant response parsing, delivery-attempt counts, in-memory monotonic backoff and
  `Retry-After` gating with one wake-up sync per wait, `attemptSync()` outcomes, cursor reset,
  the sync-owned cursor anchor (stored with its cursor) in replica metadata, and the public
  `PlannerReplica` class.
- `sync-errors.ts` owns the typed transport failures (`PlannerSyncTransientError`,
  `PlannerSyncRejectedError`, `PlannerSyncCursorResetError`, `PlannerSyncUpdateRequiredError`)
  and `Retry-After` parsing. Callers classify failures by class, never by message text.
- `../planner-sync-update.ts` is deliberately outside the replica: it holds the per-tab,
  in-memory "update available/required" signal for the code currently loaded, which must not
  be persisted in the shared replica database.
- `session.ts` owns stateless bootstrap/status, creation-draft, activation/recovery,
  projection-purge, session-end, and full-purge entry points.

Future work should extend the narrowest owning module. It must not import a higher layer to reach
an implementation detail or add a second public facade. New semantic task mutations still require
the versioned sync protocol and ADR 0010 transaction guarantees; new storage fields still require
schema compatibility review.

## Compatibility invariants

The extraction preserves these exact identifiers and declarations:

```text
database:                 uredan-planner-replica-v1
transitional database:    nunc-planner-replica-v1
schema version:           4 (native IndexedDB version 40)
stores:
  tasks                    [ownerId+id], ownerId
  outbox                   [ownerId+mutationId], ownerId,
                           [ownerId+sequenceKey], [ownerId+taskId]
  meta                     ownerId
  conflicts                [ownerId+mutationId], ownerId, [ownerId+taskId]
  calendarEventRanges      [ownerId+startDate+endDate], ownerId,
                           [ownerId+startDate]
  attachmentThumbnails     [ownerId+attachmentId], ownerId,
                           [ownerId+cachedAt]
task projection version:  3 (meta.taskProjectionVersion)
active metadata:          __uredan_active_owner__
session activation:       __uredan_session_activation__
namespace migration:      __uredan_namespace_migration__
replica channel prefix:   uredan-planner
sync lock prefix:         uredan-planner-sync
namespace migration lock: uredan-planner:namespace-migration:v1
projection probe kinds:   projection-probe, projection-present (replica channel)
```

Version 3 cleared calendar ranges that predate the projection epoch. Version 4 added the
`attachmentThumbnails` store without changing any existing store or record.

The transitional metadata keys and `nunc-planner` channel prefix are retained for migration.
Protocol schemas, request payloads, semantic mutation records, cursor/continuation staging,
transaction boundaries, retry behavior, and privacy-minimal diagnostics are unchanged.

## Characterization coverage

Tests are split by the responsibility they protect and share deterministic fixtures from
`planner-replica-test-support.ts`:

- `planner-replica-storage-contract.test.ts`: exact database, store, index, metadata, channel,
  lock, and task-projection identifiers plus v1/v2 durable-record preservation and v2 derived
  calendar-range invalidation during the v3 upgrade.
- `planner-replica-coordination.test.ts`: cross-tab change, purge, calendar-purge, active-session,
  and close behavior plus serialized sync, discard, and namespace migration Web Lock paths.
- `planner-replica-namespace.test.ts`: namespace quarantine, verified copy, retained source on
  unsafe destination, and deletion coordination.
- `planner-replica-projection.test.ts`: projection materialization, checklist continuity,
  bootstrap hydration, and legacy projection refresh.
- `planner-replica-session.test.ts`: owner/session isolation, activation, bootstrap, drafts,
  session-end fences, recovery, and owner-scoped purge.
- `planner-replica-mutations.test.ts`: atomic local commands, offline persistence, outbox
  creation, placement, ordering, and compaction.
- `planner-replica-sync.test.ts`: batching, replay, continuation staging, server rebase,
  entitlement rejection/retry, and conflict creation/resolution.
- `planner-replica-sync-faults.test.ts`: fault injection for poison mutations (per-item and
  older-server whole-batch refusals), cursor reset and anchors, unknown response fields and
  enums, incompatible responses, captive-portal bodies, 429/503 `Retry-After`, delivery-attempt
  counts, jittered monotonic backoff, wake-up syncs, deferred attempts, mutations a server leaves
  unsettled, stale anchors left by older tabs, and conflicted-placement anchors.
- `planner-replica-calendar.test.ts`: projection epochs, bounded ranges, retention, disconnect
  purge, and owner/session fences.
- `planner-replica-durability.test.ts`: quota and storage-failure mapping with atomic rollback and
  recovery, `versionchange` and blocked upgrades, the projection-version probe, stale-outbox
  warnings, and persistent-storage requests with rounded estimates.

The #284 extraction was a code-only refactor. Existing journeys and their loading, offline,
error, read-only, keyboard, touch, focus, and responsive behavior had zero intended delta, so the
UX-safe feature gate did not add a new impact brief.

## Storage durability and tabs on different versions

Added on 2026-11-07 for backlog items LF-04 and LF-36. The user-visible decisions and their UX
brief are in [docs/pwa.md](./pwa.md#local-first-durability-and-update-extension-2026-11-07).

- **Write failures.** `task-operations.ts` commits each command as one transaction through
  `commitWrite`. A `QuotaExceededError`, closed database, or other IndexedDB failure commits
  nothing. It is rethrown as a `PlannerReplicaStorageError` and published as
  `snapshot.storageError`, which the existing recovery notice renders. Domain errors such as
  "Task not found." pass through unchanged.
  - Only a `VersionError`, or a write after a `versionchange`, maps to code `closed`. A closed
    connection or `InvalidStateError` is transient: Dexie reopens the database, so it maps to
    code `storage`.
  - Any successful write clears the state. While a transient state is set, `refresh()` also
    probes recovery by rewriting the owner's metadata record in one transaction.
  - Derived caches (`attachmentThumbnails`, `calendarEventRanges`) release their rows when a
    write hits the quota, without setting the unsafe-storage state.
  - `replica.ts` maps a failed `rebase()` transaction during sync through the protected
    `recordStorageWriteFailure`, so a full device during sync shows the same notice.
- **Persistence and diagnostics.** After the first completed bootstrap (`fullySynced` or
  `lastSyncedAt`) or whenever the outbox is not empty, the replica calls
  `requestPersistentStorage` once per page. It then records `persisted`, the request result, and
  `estimate()` usage and quota, rounded up to 64 KiB, in the in-memory
  `snapshot.storageDiagnostics`.
- **Stale outbox.** `snapshot.durabilityWarning` is set when the oldest queued change is more
  than three days old and storage is not persisted. The Planner sync notice shows it as a
  persistent warning until those changes sync.
- **`versionchange`.** The replica closes its connection with Dexie's auto-reopen disabled and
  sets `storageError` to a reload message. Committed records stay in IndexedDB, and later writes
  throw `PlannerReplicaStorageError` code `closed`. This is the only permanent storage state;
  it lasts until the page reloads.
- **`blocked`.** While another connection blocks this tab's upgrade, `storageError` explains that
  older tabs must close. The message clears when the database opens.
- **Projection version.** `assertActiveSession` is the guard for every write, including
  synchronization in `replica.ts`. It throws code `superseded` when the stored
  `taskProjectionVersion` is newer than the running code. Reads, `refresh()`, and derived caches
  use `assertSessionFence`, so an older tab keeps rendering.
  - On startup, a tab that finds a newer stored version posts `projection-probe` on the replica
    channel. Newer tabs answer with `projection-present`.
  - When a newer tab answers, the older tab leaves the projection, cursor, and outbox untouched.
  - When none answers, for example after a rollback, the older code resets the projection as it
    would for an upgrade.
  - This stops two tabs from forcing each other into repeated full re-pulls. Tabs from before
    the probe ignore its message kinds.

## Server change log across entity kinds (ADR 0055 Release A)

Migration `0061` adds `owner_entity_changes` and the nullable
`sync_mutation_receipts.entity_kind`. Release A reads both change logs as one
owner history but serves and writes no entity change. The replica needs no
change, and existing clients see no new response field or value.

- **One revision sequence.** `allocateOwnerTaskRevision` (also exported as
  `allocateOwnerRevision`) and `readOwnerTaskSyncPosition` take the greater of
  the two logs' maximums in one statement, under the existing owner lock. The
  contract test fails if any source reads the head from `task_changes` alone,
  writes `owner_entity_changes` outside `recordOwnerEntityChanges` and the
  retention job, or calls that recorder before Release B.
- **Cursor anchor.** A revision with a task row keeps its anchor byte for byte,
  so stored cursors stay valid. A revision with only entity rows is anchored to
  its first entity row by kind in byte order and then ID, and the hash also
  covers the kind.
- **Pull order and paging.** `listOwnerChanges` reads one page in one
  statement: revision, then the group's task rows by task ID, then its entity
  rows by kind and ID, skipping superseded rows. Without entity kinds it is the
  earlier `task_changes` statement. A forward page without overflow returns
  the head it read as its cursor. A revision-2 browser therefore crosses
  entity-only revisions in the same round trip and never sees an entity change.
- **`afterEntity`.** A continuation inside a group's entity rows carries
  `afterEntity: { kind, id }` and the nil UUID as `afterTaskId`. Servers accept
  it from every client, so a rollback from Release B to A continues the group
  and does not refuse the request. A server sends it only to revision 3 and
  later, and `syncPlanner` refuses to address it to an older client. A
  position that names no entity change at its revision resets the cursor.
- **Rollback deferral.** When a newer client's mutation is left unsettled,
  later mutations of the same record wait, keyed by `entityKind:entityId` or
  `task:<id>`. So does any task mutation that references the record: an
  `assign-list` to its List, or `set-labels` with its label.
- **Retention.** The retention job prunes superseded entity rows below the same
  horizon as task rows and keeps each entity's latest change, tombstones
  included. The run summary reports `prunedEntityChanges`.

## Sync protocol and server modules

The mutation schemas and the server dispatch are split by family. Each family
has one protocol module and one server module, and each side has a single
registry. The public entrypoints `planner-sync-protocol.ts` and
`planner-sync-server.ts` keep every name they exported before, so importers
are unchanged, the replica included.

| Family         | Kinds                                                   | Protocol module                         | Server module                         |
| -------------- | ------------------------------------------------------- | --------------------------------------- | ------------------------------------- |
| `capture`      | `create`                                                | `planner-sync-protocol/capture.ts`      | `planner-sync-server/capture.ts`      |
| `fields`       | `patch`, `set-completion`, `correct-completed-timeline` | `planner-sync-protocol/fields.ts`       | `planner-sync-server/fields.ts`       |
| `placement`    | `place`                                                 | `planner-sync-protocol/placement.ts`    | `planner-sync-server/placement.ts`    |
| `organization` | `assign-list`                                           | `planner-sync-protocol/organization.ts` | `planner-sync-server/organization.ts` |
| `labels`       | `set-labels`                                            | `planner-sync-protocol/labels.ts`       | `planner-sync-server/labels.ts`       |
| `trash`        | `delete`                                                | `planner-sync-protocol/trash.ts`        | `planner-sync-server/trash.ts`        |

- **Shared protocol pieces.** `primitives.ts` holds the shared field schemas,
  strict or tolerant object construction, and degradable presentation values.
  `task.ts` holds the synchronized task projection. `mutation-base.ts` holds
  the task-addressed base fields.
- **Shared server pieces.** `context.ts` defines what a handler receives. That
  is the owner-locked transaction, which has already checked the receipt,
  replay horizon, and entitlement, together with the canonical applications
  and task lookups. `results.ts` builds outcomes, and `canonical.ts` binds the
  `@uredan/application` capabilities to the transaction.
- **Dispatch.** `registry.ts` maps each kind to its handler and receipt kind.
  A `new-task` handler runs directly. An `active-task` handler runs after the
  shared checks:
  - a base revision is required;
  - a task that is no longer active is `deleted` or `not-found`, unless the
    handler's `whenMissing` settles it (Trash answers a repeated delete with
    the earlier deletion);
  - a base above the task's revision is `invalid`.
- **Adding a family.**
  1. Add its schemas to `planner-sync-protocol/registry.ts`.
  2. Add its kinds to `SYNC_MUTATION_KINDS`.
  3. Add its handlers to `planner-sync-server/registry.ts`, under the same
     family name.

  The registry tests fail if the two sides disagree, and a kind without a
  handler does not compile. A later kind stores the receipt kind `patch`.

- **Characterization.** These snapshots were recorded before the split and
  must not be updated to absorb a behaviour change:
  - `planner-sync-protocol-characterization.test.ts` pins schema structure and
    a parse corpus;
  - `sync-dispatch-characterization.integration.test.ts` drives every kind's
    outcomes through PostgreSQL.

## Entity changes, snapshots, and switches (ADR 0055 Release B)

Release B is the server half of step A3 of the
[offline coverage plan](./local-first-offline-coverage-plan.md). It must be
deployed only after Release A (the union allocator, head, anchor, and pull)
is in production. From this release on, catalog, preference, and Trash writers
add rows to `owner_entity_changes`. A rollback to a build that predates
Release A could then reuse a revision, so it is unsupported. A rollback to
Release A stays safe.

- **Entity kinds.** `list`, `label`, `saved-view`, `planner-preferences`
  (one row per owner, entity ID the nil UUID), and `trashed-task`. Their wire
  payloads live in `planner-sync-protocol/entity-sync.ts`, and the headers in
  `planner-sync-protocol/entity-headers.ts`. Track B owns `entities.ts` on both
  sides for the entity mutation kinds.
- **Writers.** Every writer of `task_lists`, `task_labels`,
  `task_saved_views`, the four planning-preference columns of `profiles`, or
  `task_trash` calls `recordOwnerEntityWrite` in its READ COMMITTED,
  owner-locked transaction.
  - A write allocates one revision for all of its rows, in both logs
    (decision D2). `bumpOwnedTaskVersion` accepts that revision, so a write
    that also bumps tasks keeps them in the same group. Each task can be bumped
    at most once per revision.
  - Trash, restore, and permanent delete record their `trashed-task` change at
    the revision of their task change.
  - A metadata bump of a task in Trash also records a `trashed-task` upsert,
    so the replicated Trash view sees the change.
  - A List removal is one revision. It covers the List delete, its promoted
    children, its deleted List labels, and every task it unassigns. A label
    rename, recolour, icon change, or removal is likewise one revision with
    the tasks that show the label.
  - `task-change-log-contract.test.ts` enforces this for every workspace
    source.
- **Negotiation.**
  - A revision-3 client lists the kinds it applies in
    `x-uredan-sync-entities`, and the kinds it still needs to bootstrap in
    `x-uredan-sync-entity-snapshot`.
  - The server serves a kind only when the client lists it and the deployment
    switches it on. `UREDAN_SYNC_ENTITY_KINDS` holds the switched-on kinds, and
    is empty by default.
  - Every response to a revision-3 client advertises the kinds in
    `x-uredan-sync-features`: `v1`, then `entity:<kind>` and `mutation:<kind>`
    items. This includes error responses.
  - Revision-1 and revision-2 requests receive neither entity data nor the
    advertisement, and their pulls run unchanged.
  - The server keeps announcing `x-uredan-sync-server: 2` until Release C ships
    browsers that send revision 3. It accepts revision 3 through
    `PLANNER_SYNC_SERVER_ACCEPTED_REVISION`.
- **Entity changes.** `entity-upsert` carries the entity's current payload,
  and `entity-delete` carries its kind and ID. Within a revision group they
  follow the task changes, ordered by kind in byte order and then by ID, and
  the `afterEntity` continuation pages them.
- **Snapshots.** `entitySnapshots` pages hold at most the change limit of
  entities per response, in request order. A kind's first page takes the
  current head as its `revision`, which becomes the kind's floor once every
  page is applied.
  - `next` is the item to send back. Its form is `kind@revision:afterEntityId`.
  - A position above the head restarts the kind at the head. The client
    discards what it staged when a page's revision changes.
  - Each entity carries its latest recorded change revision, or `0` if it
    predates the entity log. Applying a staged entity therefore never replaces
    a newer row that a pull delivered in the meantime.
  - A row missing from a completed snapshot is removed only when its stored
    revision is at or below the floor.
  - While pages remain, `hasMore` stays true.
- **Unsettled kinds.**
  - These stay unsettled, with no receipt, and so do the later mutations of
    the same record:
    - an entity-addressed mutation whose entity kind is switched off;
    - from a client at revision 3 or later, any well-formed kind token
      (`^[a-z][a-z0-9-]{0,39}$`) this build does not know. A rollback from a
      build that added the kind therefore keeps the user's queued intent.
  - A kind that is not such a token can never be registered, so it is settled
    `rejected/invalid`. Otherwise it would hold back the record's later
    mutations forever.
  - A known kind that fails validation is settled `rejected/invalid`. An
    entity-addressed one stores its receipt under its entity ID, with
    `entity_kind` set.
  - Earlier clients only send kinds this build knows, so for them an unknown
    kind is still `rejected/invalid`.
