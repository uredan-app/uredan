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
  |-- planner-replica/sync-cadence.ts ------> (no replica imports)
  |-- planner-replica/tab-registry.ts ------> replica, storage
  `-- planner-replica/replica.ts -----------> task-operations, task-materialization, storage,
        |                                    sync-errors, sync-leader, sync-cadence,
        |                                    ../planner-sync-update
        |-- sync-errors.ts -----------------> (no replica imports)
        |-- sync-leader.ts -----------------> storage, sync-cadence (types only)
        `-- task-operations.ts -------------> replica-base, task-materialization, storage
              `-- replica-base.ts ----------> durability, namespace, session, projection,
                    |                          calendar-cache, task-materialization,
                    |                          storage, lib/storage-durability
                    `-- projection.ts ------> task-materialization
```

React surfaces reach the tab's replica through `apps/app/src/hooks/use-planner-tab-replica.ts`,
whose registry the authenticated product shell provides.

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
  normalization, semantic mutation replay, the canonical-result conversion
  (`canonicalSyncTask`), and `MULTI_ROW_MUTATION_EFFECTS`, where a later mutation kind declares
  every row one queued record writes.
- `projection.ts` owns the in-memory read model: projected rows, placement groups in display
  order, identity-stable `PlannerTask` objects, checklist parent rebuilding, and List views.
- `replica-base.ts` owns database lifetime, owner/session assertions, initialization,
  subscriptions, snapshot hydration, metadata, owner-scoped calendar range storage, the
  `versionchange`/`blocked` handlers, the cross-tab projection probe, the unsafe-storage state,
  and persistent-storage requests.
- `task-operations.ts` owns the atomic replica write (`write()` and its `PlannerReplicaWrite`
  context), keyed reads inside it, ordering compaction, local commands, and pending-create
  discard.
- `replica.ts` owns synchronization batching, server rebase, continuation staging, conflicts,
  retry, tolerant response parsing, delivery-attempt counts, in-memory monotonic backoff and
  `Retry-After` gating with one wake-up sync per wait, `attemptSync()` outcomes, cursor reset,
  the sync-owned cursor anchor (stored with its cursor) in replica metadata, and the public
  `PlannerReplica` class.
- `sync-leader.ts` owns the per-owner-and-session sync leader election, the follower request
  and acknowledgement protocol, and the leader's sync-state broadcast.
- `sync-cadence.ts` owns the foreground sync triggers and the 30-second visible interval; it is
  the one place adaptive cadence (Track F) changes.
- `tab-registry.ts` owns one replica per tab: sharing by owner, session, mode, and forced
  offline, retention, the release grace period, and adopting a later surface's bootstrap.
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
sync leader lock:         uredan-planner-sync-leader:<database>:<owner>:<session key>
namespace migration lock: uredan-planner:namespace-migration:v1
projection probe kinds:   projection-probe, projection-present (replica channel)
sync leader kinds:        sync-leader, sync-request, sync-ack, sync-result, sync-state
                          (replica channel)
changed message:          { kind: "changed", requestSync, taskIds?, taskRows? }
```

The session key is the first 96 bits of SHA-256 over a fixed prefix and the session binding;
lock names and messages never carry the binding itself. Tabs from before LF-30 ignore the leader
kinds and the optional `taskIds` and `taskRows`, because they validate `kind` and `requestSync`
only.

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
- `planner-replica-session-purge.test.ts`: an `active-session` message purges a tab only when the
  stored active marker no longer names its session, so a late quarantine message from its own or
  a joined activation leaves it running, while sign-out, quarantine, and a session switch still purge.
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
- `planner-replica-incremental.test.ts`: projection equivalence with `syncTasksToPlannerTasks`,
  object and group identity, checklist parents, keyed peer reloads (and the full reload an older
  tab's message needs), rebase writing only changed rows, consistency after concurrent commands,
  two tabs creating in the same day, placing next to another tab's unseen create, creating above
  another tab's unseen canonical result, staying current through peers' named writes without a
  full read, healing a missed message on visibility regain, a failed first load, both
  atomic-write shapes, and canonical write-through and value merges with their version guards
  (a value merge keeps every field it does not change).
- `planner-replica-leader.test.ts`: election, forwarding through the leader, failure reporting,
  failover with a resent request and the phase afterwards, taking over from a leader closed
  mid-sync, an edit committed after the leader's last outbox read, an edit arriving during an
  interval tick, `versionchange` resignation, the acknowledgement fallback, frozen leaders,
  interval coalescing, relayed sync details, and forced-offline shells. Its channel delivers each
  message in a later task, as a browser does.
- `planner-replica-tab-registry.test.ts`: sharing, separation by key, grace-period release,
  unmounted renders, purged and closed replicas, and bootstrap adoption.
- `planner-replica-perf.bench.test.ts`: the opt-in 5,000-task benchmark below
  (`UREDAN_REPLICA_BENCH=1`).
- `e2e/planner/sync-leader-tabs.spec.ts`: three live-mode Planner tabs in Chromium, one sync
  request per edit, failover after the leader closes, and a tab that takes over from a leader
  closed mid-sync showing its own sync state.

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
  - Derived caches (`attachmentThumbnails`, `calendarEventRanges`) release their rows when their
    own write hits the quota, without setting the unsafe-storage state. The release frees nothing
    in the same session: in Chromium the estimated usage rises, and the space comes back only when
    the browser compacts the database, some time after the page has gone. Kept rows never gave it
    back, so the release is what lets a later session save again (measured 2026-12-21, in
    `docs/research/offline-task-attachments-ux.md`).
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

Migration `0062` adds `owner_entity_changes` and the nullable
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
  - The server accepts revision 3 through `PLANNER_SYNC_SERVER_ACCEPTED_REVISION`
    and announces `PLANNER_SYNC_CLIENT_REVISION`, the revision its own browser sends,
    in `x-uredan-sync-server`. With Release C (below) both are 3.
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

## Incremental projection, one replica per tab, and the sync leader

Added on 2026-11-28 for backlog items LF-29, LF-30, and LF-37 and the Wave 2 atomic
multi-mutation write that the
[offline coverage plan](./local-first-offline-coverage-plan.md) lists as a prerequisite. Storage
is unchanged: Dexie schema 4, task projection version 3, the same stores, records, and
protocol. Synchronization semantics are those of ADR 0010; ADR 0057 decision B1's leader tab is
implemented with today's fixed 30-second cadence.

### Reads and writes by key (LF-29)

- **In-memory projection.** `ReplicaTaskProjection` holds every projected row and keeps its
  placement groups sorted incrementally. A `PlannerTask` keeps its object identity until its row,
  its index in its group, or a checklist child changes, so a snapshot after a command replaces one
  task object (plus the tasks whose group index shifted), not all of them. `getGroupTasks`,
  `getListTasks`, and `getTask` return arrays and objects that stay identical until they change.
- **Local commands** read their task, and the members of a destination group, by key inside the
  write transaction. Every transaction that writes task rows (local commands, rebases, canonical
  results, queue review, and discarded captures) also replaces the owner metadata's optional
  `taskRowsStamp`. With the client sequence, cursor, and last sync time, which an older build's
  commands and syncs change, it identifies the task-row state (`taskRowsKey`). The tab records
  the state its projection is known to match. While a write reads that state, group members come
  from the projection and each is reread by key, so a command never scans every task. When it
  differs, another tab or build wrote rows this tab may not have applied yet, so the write reads
  every owner row once, as before LF-29; a concurrent create in the same day is never missed, and
  the projection is resynchronized from those rows. The stamp is an optional field of the
  existing metadata record: no index, Dexie schema, or projection version changes.
- **Rebase** reads the outbox (unsynced work only), rereads by key the rows the response or its
  settled mutations touch, replays the remaining outbox over them, and writes only those rows.
  Completing an initial snapshot still visits every row once, to drop tasks the server no longer
  has, and peers then reload every row.
- **Peers.** A `changed` message names its rows (up to 512); peers reread only those, plus the
  queue and metadata. Messages that arrive while a reload is queued are merged. A message that
  names every row its write changed also carries the write's step (`taskRows`: the task-row state
  before and after). A tab keeps the steps whose rows it holds, from peers' rows it reread and
  from its own writes; once they lead from the state its projection matched to the stored one,
  the projection matches again without a full read, so a follower stays current through the
  leader's syncs. A step it never received, or an older build's write, leaves it behind until
  the next write that needs every row. A message without
  `taskIds`, from an older tab or a very large change, reloads every row. Without a
  BroadcastChannel, every refresh rereads every row, as before. As a safety net for a missed
  message, a tab rereads every row when it becomes visible again (at most once a minute) and when
  it returns from the back/forward cache.
- **Startup.** A replica whose first full load fails is not initialized, so no command writes
  against an empty projection, and a write never publishes a projection that was never loaded.
- **Ordering.** A replica runs every transaction that writes task rows (local writes, rebases,
  canonical results, cursor resets, and queue review) and every projection reload one at a time,
  in one queue, and applies each result before the next starts, so a reload never overwrites a
  newer write. An idle queue starts at once, so a write still opens its transaction in the
  caller's tick. Transactions that write no task rows (upload attempt counts, a sync error, the
  metadata catalog, bootstrap adoption, and the calendar and thumbnail caches) run outside the
  queue. The projection and outbox still commit in one IndexedDB transaction, and staged
  continuation pages still apply in one transaction with the final page.
- **Transaction binding.** Every table operation inside a replica transaction, in
  `replica-base.ts`, `replica.ts`, `task-operations.ts`, `session.ts`, and `namespace.ts`, uses the
  tables of that transaction (`transactionTables`). Dexie otherwise finds the transaction through
  its ambient zone, which nested async calls can lose while another transaction runs; an
  operation would then run outside the transaction and commit on its own. Bound tables fail
  instead, and nothing partial commits. Tests that inject storage failures use `stubTableMethod`,
  which also reaches the bound tables.
- **New task-row writers.** Code that writes task rows outside `write()` and the rebase runs its
  transaction in the projection queue with bound tables, writes `withTaskRowsStamp(meta)` in the
  same transaction, applies the rows it wrote (or reloads them), and posts
  `notifyChanged(ids, false, committedTaskRowsStep(write))`, as `commitCanonical` does.

### Atomic multi-mutation write (Wave 2)

`replica.write(async (write) => ...)` commits every command in its callback as one IndexedDB
transaction: the projected rows, every outbox record (with consecutive client sequences), and the
metadata, or none of them. It publishes one snapshot and one `changed` message and returns the
callback's result with each changed `PlannerTask`. The context offers `get`, `create`, `patch`,
`setCompletion`, `correctCompletedTimeline`, `assignList`, `setLabels`, `place` (compacting the
destination in the same write when needed), `delete`, and `append`.

- **Many records, one transaction.** Quick Add (Planner, Tasks, and route Quick Add) and
  Duplicate create a task with its List and global labels through `createTaskWithLocalDetails`:
  `create`, `assign-list`, and `set-labels` commit together. A List whose version this device
  does not know is left out and offered as a retry on the same task; there is no longer a
  half-created task. Planner's multi-task move and Tasks' bulk List and label assignment are one
  write each.
- **One record, many rows.** `append` takes any semantic mutation. A kind registered in
  `MULTI_ROW_MUTATION_EFFECTS` names every row it writes and how each row changes; the replica
  applies it to all of them on append and replays it over every one of them after each pull, so
  for projection and replay, split, group, and checklist add (tracks C and D) need only register
  their kinds. Queue review still keys a record by its primary task.

### One replica per tab and one sync leader (LF-30)

- **One replica per tab.** Planner, its Quick Add, route Quick Add, and Tasks acquire the tab's
  replica through `usePlannerTabReplica`. Replicas are shared by database, owner, mode, session
  binding, and forced-offline state. An unused replica closes 15 seconds after its last surface
  unmounts, so a Planner to Tasks navigation reuses the open replica and its loaded projection.
  Outside the authenticated shell a replica closes as soon as nothing uses it. Server rendering
  creates a throwaway instance and never caches one.
- **Leader election.** Every live replica with a session binding that follows the browser's
  connectivity queues for an exclusive Web Lock per owner and session and holds it while open.
  The holder is the sync leader: only it polls, uploads, and pulls. When it closes, reloads,
  stops after `versionchange`, or is purged, the next tab in line takes over at once and runs any
  queued work.
- **Followers.** A follower's `sync()`, `attemptSync()`, and `retry()` go to the leader as a
  `sync-request`, with whether it is explicit and whether it follows a user gesture. The leader
  acknowledges, runs it as its own sync (joining one in flight), and answers with the outcome;
  `deferred` carries the remaining wait and a failure is rethrown as `PlannerSyncLeaderError`. A
  request no leader acknowledges within 1.5 seconds runs in the follower under the shared sync
  lock, so a frozen or missing leader never strands queued work; for the next 30 seconds, or
  until the leader is heard from, that follower syncs by itself without waiting. A leader whose
  page is frozen (the Page Lifecycle `freeze` event) gives up leadership and queues again on
  `resume`. A request the leader acknowledged is resent to a new leader. A request joins one
  already pending only if that one is at least as strong (an explicit Retry, then a trigger, then
  an interval tick), so an edit is never dropped as an early tick and a Retry still skips the
  client backoff. A leader that joins a sync already in flight checks the outbox when it settles
  and syncs again if a record committed after that sync last read it, from this tab or another.
- **Local commands** still sync at once, through the leader: with a leader, a command's
  `changed` message asks no peer to sync and the writing tab asks the leader instead. Without Web
  Locks every tab is its own leader, and peers sync on `requestSync` as before. A tab from before
  LF-30 that asks peers to sync is answered by the leader only.
- **State in every tab.** The leader posts `sync-state` when a sync starts and ends. Followers
  show the syncing phase and list the finished sync, with its counts, in their sync details,
  which remain in-memory aggregates. A follower rereads metadata after a failed leader sync, so
  the recovery notice appears in every tab. A leader that gives up leadership mid-sync reports
  the sync as ended, and a follower stops showing a remote sync when it becomes the leader, when
  a different leader announces itself, or when the leader does not acknowledge a request, so a
  closed, crashed, or frozen leader never leaves another tab "syncing".
- **Cadence.** `sync-cadence.ts` installs focus, visibility, `online`, and `offline` triggers and
  the 30-second visible interval for each tab that runs Planner. Every visible tab ticks; the
  leader drops a tick within 80 percent of an interval after its last sync, so several windows
  still cost one poll per interval.
- **Unchanged.** Owner and session fences, session-ending fences, purge, quarantine, and the
  projection-version probe guard every write as before. Offline shells use a forced-offline
  replica that never leads or forwards.

### One read model in Planner (LF-37)

The Planner no longer merges memory into the replica snapshot. `mergePlannerReplicaSnapshotTask`
and the retained-checklist-task merge are gone from its snapshot path; its groups are a
projection of the replica (`plannerGroupsFromReplica`) that keeps unchanged days' arrays. Results
of canonical online endpoints (status, checklist, recurrence, reminders, grouping, split, Linear
and GitHub capture, and conflicts) are written into the replica with `applyCanonicalTasks` as
server state: nothing becomes pending, queued local changes replay on top, and the next pull
replaces the rows with their revisioned records. Partial metadata results (recurrence, reminder,
checklist progress, and the like) go through `applyCanonicalTaskValues`, which merges them onto
the stored server row, never onto queued local edits; only the fields the values change are
replaced, because the round trip through `PlannerTask` would turn a missing List order into a
group index. A canonical result is stored only when its
task version is newer than the stored server row's. The endpoints return a task version but no
revision, so the stored revision stays the last pulled one, and a forward pull carrying an older
task version for the same task is ignored; a snapshot always replaces. A checklist card's own
echo of a change Planner already saved carries a provisional version and is not written. An in-flight command's
presentation layer remains only until the command settles and is never folded into a second read
model. Tasks keeps its server pages and their merge until its views move to the projection.

### Measurements

The opt-in benchmark `apps/app/src/lib/planner-replica-perf.bench.test.ts` seeds 5,000 tasks:
2,000 active across 28 days, the Braindump, a weekly Backlog, and Lists, plus 3,000 completed
tasks of history. It runs on fake-indexeddb under Node 22, so absolute times are not browser
times. Each column is the mean of two medians from paired runs, `main` at `4418848c` and this
change back to back on the same machine under the same load (one run for the row about another
tab's write). That row is the slower path: the projection may be behind, so the write reads every
row, as every placement write did before. The next row is the usual one for a tab that is not the
sync leader: the other tab's change message has arrived, so the write reads no other row. It was
measured on this change only (one run; 32.5 ms without the step chaining), because on `main`
every `create` read every row.

| Measure (median)                         | Before  | After   |
| ---------------------------------------- | ------- | ------- |
| `patch` command                          | 56.1 ms | 0.4 ms  |
| `setCompletion` command                  | 56.0 ms | 0.4 ms  |
| `create` command                         | 56.4 ms | 1.8 ms  |
| `place` command                          | 56.5 ms | 1.7 ms  |
| `create` right after another tab wrote   | 92 ms   | 33 ms   |
| `create` after that change arrived       | —       | 3.7 ms  |
| Task objects replaced per `patch`        | 5,007   | 1       |
| Task objects replaced per `place`        | 5,008   | 31      |
| Snapshots published per command          | 1       | 1       |
| Sync acknowledging one change            | 219 ms  | 1.3 ms  |
| Sync pulling 100 changed tasks           | 225 ms  | 7.7 ms  |
| Sync of one revision over 3 pages of 100 | 476 ms  | 21.6 ms |
| Another tab shows a change               | 89 ms   | 1.7 ms  |
| Sync requests per edit with 3 tabs       | 3       | 1       |
| Cold open                                | 194 ms  | 188 ms  |

In Chromium, `sync-leader-tabs.spec.ts` observes one `/api/sync` request for a capture with three
Planner tabs open. A `create` or `place` replaces the tasks whose position in their group shifted,
because `sortKey` is their index; the 31 above are the rest of that day.

## Entity stores in the replica (ADR 0055 Release C)

The client half of step A3. Browsers send protocol revision 3 and keep
Lists, labels, saved views, planner preferences, and Trash in their own
stores. While the server advertises no kind, which is the default, nothing
fills those stores and every surface keeps its current reads and online
paths. Track B moves surfaces to the stores and adds the entity mutation
kinds.

- **Storage.** Dexie schema 5 adds the following stores, each row holding its
  payload and the revision of the last change applied:
  - `lists`, `savedViews`, and `trashedTasks`, keyed `[ownerId+id]`;
  - `labels`, also indexed `[ownerId+listId]`, with an empty string for a
    global label;
  - `plannerPreferences`, one row per owner.

  `entityStages` holds snapshot pages until each kind is complete. The outbox
  and conflict stores gain an `[ownerId+entityKey]` index (`task:<id>` for task
  mutations). The upgrade backfills existing records. The entity stores start
  empty and fill only from snapshots of kinds the server advertises; the
  `taskMetadataCatalog` blob stays and is still written. Opening the replica
  backfills the key again, for records an older build queued after the
  upgrade.

- **Owner sweep.** Session activation deletes the entity rows and staged pages
  of every owner with no metadata or with a session-ending one. A build that
  predates these stores clears only its own stores at sign-out, so this removes
  what it left behind.

- **Projection version 4.** An older tab is refused writes as superseded while
  a version-4 tab is open, so it cannot advance the shared cursor without asking
  for entity changes. The first version-4 tab re-pulls its tasks once. Any
  change of the stored projection version also resets entity history, as a
  cursor reset does (below), because the task re-pull skips the entity changes
  in between.
- **Requests.**
  - Every request names all five kinds in `x-uredan-sync-entities`.
  - It names in `x-uredan-sync-entity-snapshot` each advertised kind that has
    no floor yet. A kind being staged is sent as its last page's `next`.
- **Responses.** The rebase applies the following in its one transaction, in
  the projection queue, on bound tables:
  1. **The advertisement.** It is stored in metadata (`syncFeatures`) and
     exposed on the snapshot.
  2. **Snapshot pages.** They are staged; a kind's last page applies them all
     and sets its floor.
  3. **Entity changes.** These are the changes of completed revision groups;
     a group's entity changes are staged like its task changes until its final
     page.

  A write that changes entity rows also replaces `taskRowsStamp`.

- **Ordering rules.**
  - A change at or below its kind's floor is ignored, and a row with a newer
    revision is never replaced.
  - A delete that arrives while a snapshot of its kind is staging is staged
    too, so completing the snapshot cannot bring the entity back.
  - A page whose revision differs from the staged one restarted the snapshot,
    and earlier staged rows are dropped.
  - A completed snapshot removes the stored rows it does not contain, unless a
    change newer than the snapshot wrote them. Provisional rows always yield.
- **Rollback and switches.**
  - A revision-3 response without `x-uredan-sync-features`, after one that
    had it, means the server rolled back. The stores are kept, but the snapshot
    reports `entityStoresStale` and every floor is dropped, so snapshots are
    requested when the header returns.
  - A kind the server stops advertising loses its floor too.
  - A cursor reset drops every floor, snapshot position, staged page, and
    staged entity change, and marks every stored entity row provisional. The
    server may have been restored to an earlier point, so a row's revision
    proves nothing about the new history; the next complete snapshot replaces
    or removes each row.
- **Dependencies in queue review.**
  - These queued records are held, which means they are not uploaded and do
    not keep the sync looping:
    - a record that references an entity whose create needs attention (a
      conflict, a rejection, or a set-aside create);
    - every later record of a held record's own entity.
  - `queuedChanges[].heldBy` names the create, and queue review says the
    change waits for a List or label.
  - Discarding the create sets its dependents aside, where **Restore to
    queue** brings them back.
  - Until Track B registers entity creates, nothing can be held.
- **Reads and commands.**
  - `replica.readEntities(kind)` reads one kind's rows.
  - `lib/task-commands/` holds the shared command context and
    `taskCommandRoute`. A newer kind uses the outbox only while advertised.
    Otherwise it takes the online path, or shows "needs a connection" offline.
    Each track adds its own command modules there.

## Adaptive sync cadence (ADR 0057 A.3)

Added on 2026-12-07 (Track F). It supersedes the fixed 30-second interval described under
"Cadence" above and in the module list; storage, protocol, and leader messages are otherwise
unchanged. The UX contract is the
[sync freshness brief](./research/sync-freshness-and-background-drain-ux.md#amendment-adaptive-cadence-ships-2026-12-07).

- **Intervals.** `plannerSyncIntervalMs` chooses 15 seconds for two minutes after a pull applied
  a change this device did not make, 60 seconds after ten minutes without input in any tab, and
  30 seconds otherwise. A recent remote change wins over idleness, and queued work never idles:
  while the outbox holds a change (and, once ADR 0056 lands, an attachment upload) the leader
  keeps 30 seconds. Nothing polls while every tab
  is hidden, and focus, visibility, `online`, `offline`, and local commands still sync at once.
  Backoff and `Retry-After` override every interval.
- **State.** Each replica owns one `PlannerSyncCadence` with two monotonic timestamps: the last
  remote change and the last input. A tab's schedule records its input (passive, capture-phase
  pointer, key, wheel, touch, focus, and visibility listeners); the leader records a remote
  change after `rebase()` commits a page. Opening a tab counts as input.
- **Sharing.** Tabs post `{ kind: "sync-cadence", requestSync: false, event }` on the replica's
  coordination channel, with `event` `"input"` (at most every 30 seconds per tab) or
  `"remote-change"`. The message carries no time, task, owner, or session data; a receiver stamps
  it with its own clock, so tabs never compare clocks. `replica.ts` routes it to the cadence
  before the leader protocol sees it.
- **Ticks.** Every visible tab arms one timeout for its current interval after its last tick. A
  shorter interval (a remote change, or input after an idle stretch) re-arms it, never earlier
  than the last tick. The leader drops a tick within 80 percent of its current interval after
  its last sync start (`PlannerSyncCadence.intervalSyncDue`), so several visible windows still
  cost one poll per interval.
- **Remote changes.** `remoteChangeCandidates` keeps each pulled task change at a revision none of
  this sync's uploads was applied at (`uploadedRevisions`, from `applied` and `duplicate` results,
  across every page of the sync). `pullAppliedRemoteChange` then counts a candidate only when it
  is newer than the server row the replica held before `rebase()` (read by
  `storedServerVersions`): an upsert whose version exceeds the stored `serverTask.version`, or for
  a task the replica had no confirmed row for; a delete of a task the server had confirmed here.
  An online command whose result carries the task's new version writes it first (a full task with
  `applyCanonicalTasks`; checklist edits, label assignment, reminders, and recurrence with
  `applyCanonicalTaskValues`), so its echo is not remote. The browser calls versioned
  capabilities for this: `reminders.set_v3`, `cancel_v2`, `snooze_v2`, and `dismiss_v2` return
  `taskVersion`, and `recurrence.create_v2` and `apply_v2` return `taskVersions` for every task
  the change involved, read at the end of its transaction. A retry that replays an idempotency
  receipt returns the stored reminder or series without versions: the task may have changed
  since, and a newer version would hide that change. The client then records nothing, or
  estimates the closed occurrence's version. The original capabilities and their MCP tools keep
  their strict results unchanged. Planner completion and Trash of a recurring task use
  the same `taskVersions` for the closed occurrence. Entity changes never count, because online
  entity commands leave no canonical record to compare with. A page requested from cursor null or
  "0" is a snapshot and never counts.
- **Rollback.** `PLANNER_SYNC_ADAPTIVE_CADENCE = false` restores the fixed 30 seconds. The replica
  takes it as the `adaptiveSyncCadence` option (defaulting to the constant).
- **Accepted gaps.** A label rename, recolour, or delete bumps every task carrying the label in
  one revision group, and the label result does not list them, so their echo counts as remote:
  up to two minutes of 15-second polling, never a missed change. Listing every carrying task's
  version would make the label result unbounded, for an edit made in Settings. The occurrence a
  skip from task details creates is new to the replica when it is echoed, and a planned-repeat
  preview toggle returns no task version; both cost the same.
- **Follow-up.** A tab opened during a burst starts at 30 seconds until the next remote change;
  cadence state is not replayed to a joining tab.

## Background Sync drain and the sync budget (ADR 0057 B)

Added on 2026-12-08 (Track F) and hardened on 2026-12-10 after the #804
review. The drain ships behind `PLANNER_BACKGROUND_SYNC_ENABLED`, which is off;
`docs/pwa.md` describes the worker side.

- **Sync budget.** `PlannerReplicaSyncOptions.syncBudget`
  (`{ maxRequests, deadlineMs }`) caps each sync run. Only the Background Sync
  drain passes one; page syncs never do, and without it a run sends the same
  requests and stores the same result as before. A budgeted run always sends
  its first request. It checks the budget only at the top of the page loop,
  after the previous page committed, so the cursor, entity floors, and staged
  entity snapshots stay where that page left them. Queued changes stay queued,
  the sync lock is released, and no `lastError` or conflict is written.
  `attemptBudgetedSync()` then answers
  `{ status: "incomplete", reason: "budget" }`, distinct from `synced`; the
  next run resumes from the committed cursor with no gap and no page twice.
  A budgeted run never starts an attachment transfer (ADR 0056), even in the
  sync leader. The transfer keeps its own deadline and abort, which the budget
  does not bound, so it runs only in a tab's sync.
- **Budget options for the drain.** At the same point, `uploadsOnly` ends the
  run as `synced` once no queued change is uploadable, so it never pulls for
  its own sake, though it still pulls the rest of an interrupted initial
  snapshot that a change waits behind. `shouldYield()` is asked before each
  request; `true` stops the run as `{ status: "incomplete", reason: "yielded" }`.
  Every budgeted request aborts at the later of the deadline and
  `minRequestMs` (10 seconds by default) after it starts, and fails as a
  transient `Planner sync timed out.`.
- **Replica options for the drain.** `syncLockHeld` runs syncs without
  requesting the sync lock, because the caller holds it for the replica's whole
  life. `backgroundDrain` makes `initialize()` skip session activation and the
  newer-tab projection probe. Inside its write transaction it throws, instead of
  resetting the projection or creating the owner record, when the stored
  `taskProjectionVersion` differs from this build's or the owner record is
  missing. Page replicas set neither, and behave as before.
- **Drain.** `planner-replica/background-drain.ts` reads the active-owner,
  session-activation, and owner records in one read-only transaction and stops
  unless a live session is active, its record matches, no activation is in
  progress or failed, no session-ending fence is set, the stored
  `taskProjectionVersion` equals this build's, and the outbox holds a change
  that is not waiting on a conflict (`heldOutboxRecords`). It stops when a tab
  holds or requests the sync leader lock (`locks.query()`, or an `ifAvailable`
  probe without it). Otherwise it takes the sync lock with `ifAvailable`, or
  stops as `busy`, and holds it for the rest of the run. It verifies the stored
  binding with `/api/sync/session` (aborted after 10 seconds) before opening a
  replica, so a rejection records no failed activation. Then it opens a
  non-leading replica with `backgroundDrain`, `syncLockHeld`, the stored
  binding, one attempt per request, and a budget of five requests within what
  is left of 30 seconds, `uploadsOnly`, and a `shouldYield` that is `true` once
  a tab leads.
- **Outcomes.** `drained`, `idle`, `busy` (a tab leads or syncs, also when it
  started during the run), `needs-owner` (a conflict or a change waiting on
  one), `stopped`, and `retry` (a transient failure, a timed-out request, or a
  spent budget). `retry` and `busy` reject the Background Sync event, so the
  browser fires it again; the page also registers the tag again on each stuck
  phase and when it is hidden or unloaded with changes queued.
- **Coordination.** A worker has no `window`, so the replica opens no
  coordination channel there. After a run that may have written, the drain
  posts `{ kind: "changed", requestSync: false }` on the replica channel, and
  open tabs reread every row.
- **Attachments.** ADR 0056 uploads stay with the tab leader. While its upload
  queue is not part of the replica's pending count, a drain that empties the
  outbox reports `drained` even if attachment uploads still wait for a tab.

## Mutation-kind gates

Added on 2026-12-08 for the [offline coverage plan](./local-first-offline-coverage-plan.md)'s
Tracks B to E. ADR 0055 ships every new kind behind a default-off switch, and ADRs 0026 and 0032
require that turning a kind off leaves queued changes unsettled until it returns. Turning a kind
off is the rollback lever, so a closed gate must never wedge the queue or reorder a record's
changes.

- **Each registered kind declares its gate** in `SYNC_MUTATION_GATES`
  (`planner-sync-protocol/registry.ts`):
  - `baseline`: the eight revision-2 kinds in `BASELINE_SYNC_MUTATION_KINDS`, which is frozen.
    They are always advertised, applied, and queued, as before.
  - `mutation-switch`: open while `UREDAN_SYNC_MUTATION_KINDS` lists the kind.
  - `entity`: open while `UREDAN_SYNC_ENTITY_KINDS` lists its entity kind **and**
    `UREDAN_SYNC_MUTATION_KINDS` lists the kind, for example Track B's `list-create` with `list`.
    Reads turn on first, and each write kind's turn-on is its own change.
- **Records a kind writes.** A kind that writes more than the record it addresses declares a
  `recordKeys` hook with its gate (`switchedSyncMutationGate({ recordKeys })` or
  `entitySyncMutationGate(kind, { recordKeys })`). An example is a split that also creates a
  task. The hook reads the raw mutation, because the gate decides before parsing.
  `syncMutationRecordKeys` returns the addressed record plus the declared ones, and the server
  and the client both use it.
- **One decision, three uses.** `syncMutationKindOpen` (`planner-sync-protocol/gates.ts`)
  decides:
  - the `mutation:<kind>` items the server advertises, from its environment;
  - which mutations `syncPlanner` holds;
  - whether a client may queue a command (`syncMutationKindQueueable`), from the advertisement.
- **Closed gate on the server.** A mutation of a registered kind whose gate is closed is held,
  parsed or not, with no receipt and no conflict. So is every later mutation that writes or
  references a record a held mutation writes. Opening the gate again applies them in order.
  - A revision-3 client receives a `deferred` result (`reason: "gate-closed"`) for each held
    mutation whose ID it can read. An earlier client sees the mutation unsettled, as before.
  - The route logs held mutations as `gateHeldMutationCount` on `planner_sync_completed`, never
    as `planner_sync_mutation_invalid`, even when they are malformed.
- **Closed gate on the client.** A `deferred` result is not a failure. It causes no error state,
  no backoff, and no message.
  - For the rest of that sync, the replica skips the deferred changes and every later change that
    writes or references their records (`gateHeldOutboxRecords`). It uploads the changes behind
    them, so 25 or more held changes at the head of the queue never block an unrelated edit.
  - Held changes stay queued. They do not start another sync on their own; the next sync offers
    them first, and they apply once the gate reopens.
- **Command routing** (`task-commands/routing.ts`). `commandRoute(context, kind, records)` takes
  every record the command writes or references. A later kind joins the outbox only while the
  advertisement opens its gate. Otherwise the command takes the online path, or shows the "needs
  a connection" state offline.
  - Online, a kind outside the outbox takes the online path whatever is queued (#833 review). The
    page's online command keeps its own behaviour toward the task's queued changes, so a kind that
    is not advertised changes nothing in production. The outbox keeps each record's queued
    changes in order.
- **Outbox guard.** `ReplicaWriteTransaction.append` refuses a closed kind with
  `PlannerReplicaClosedKindError`. It reads the advertisement inside the write transaction, so a
  command that skips `commandRoute`, or races a new advertisement, cannot queue it.
- **Default.** With both variables empty, the advertisement, the applied kinds, and the queued
  kinds are exactly those of revision 2. Turning a kind on is its own change: add the kind to its
  switch after that kind's verification passes.
- **Limit.** A gate closed for more than 90 days can lose a held change to sync history retention,
  which is then rejected as invalid when the gate reopens. See the turn-off runbook in
  [deployment](./deployment.md#offline-sync-kind-switches).
- **Registered switch kinds.** Track D's six kinds, `checklist-add`, `checklist-reorder`,
  `checklist-remove`, `checklist-restore`, `split-duration`, and `group-as-checklist` (ADR 0034,
  2026-11-08 amendment), are each listed on their own.
  - Their gates declare `recordKeys`: the task the mutation addresses plus every task in its
    `affectedTaskIds` (new checklist children, the split copy, the grouped sources). The server
    and the replica therefore hold every task such a change writes, not only the one it names.
  - None is turned on before the client projects it through `MULTI_ROW_MUTATION_EFFECTS`. Until
    then no client queues them. The Review dialog and the replica's single-row projection
    already name them, so a later turn-on changes no copy.
  - None is turned on before Review's Retry can rebuild it through `CONFLICT_RETRY_REBUILDERS`.
    Without a rebuilder, Retry deletes the conflicted change instead of queuing it again.
    `task-commands/checklist.test.ts` lists the kinds still waiting, and each kind's turn-on
    change registers its rebuilder and removes the kind from that list.
  - `checklist-add` has its rebuilder (`planChecklistAddRetry` in
    `planner-sync-protocol/checklists.ts`). Retry sends the same items, with their item and task
    IDs, between the same neighbours under the parent this device shows now. The anchors fall
    back as on any first sync (`checklistAnchorIndex`), and the children take the parent's
    current List. A rule the parent now breaks keeps the conflict for Discard rather than adding
    fewer items, and a checklist that already holds the items resolves it with nothing queued.
    Review runs the same plan against the server task: it offers Retry exactly when the rebuild
    queues or resolves, shows the rule's message otherwise, and says when both neighbours are
    gone, so the items go at the end.
  - `checklist-reorder` has its rebuilder (`planChecklistReorderRetry` in the same file). Retry
    moves the same item between the same neighbours under the parent this device shows now,
    with the same anchor fallback, and reads the previous neighbours again from that parent. The
    server checks no rule for a move, so nothing keeps it for Discard. An item that left the
    checklist (which the server also applies as nothing to move) or already sits where the move
    puts it resolves with nothing queued. Review runs the same plan and says which of these
    applies, and when both neighbours are gone, so the item goes to the end.
  - `checklist-remove` has its rebuilder (`planChecklistRemoveRetry` in the same file). Retry
    removes the same item again under the parent this device shows now, moving its child to
    Trash. The server checks no rule for a removal, so nothing keeps it for Discard. An item
    that already left the checklist (which the server also applies as a removal that already
    happened) resolves with nothing queued. Review runs the same plan and says whether Retry
    removes the item or there is nothing to remove.
  - `checklist-restore` is Discard only, listed in `CONFLICT_DISCARD_ONLY_KINDS` in
    `conflict-retry.ts`. A restore conflicts when the child was deleted forever (`deleted`), or
    joined another checklist or gained items of its own (`changed-field`), so no rebuild puts
    the item back as it was. Retry keeps the conflict rather than sending it down the built-in
    path, and Review offers only Discard, with a summary for each reason. The conflict itself
    already shows the parent's checklist as the server has it, without the child's row that the
    Undo restored on this device: like every settled conflict, its rows are rebuilt from the
    server's rows and the changes still queued. The Undo stays only in Review, and Discard
    removes it; the server's state stays, also after a reload. Either conflict means the child
    is no longer in Trash: it was deleted for good, or it lives elsewhere now.
    `task-commands/checklist.test.ts` checks that every kind has exactly one Retry rule: a
    rebuilder, Discard only, or still waiting for its turn-on change.
  - `split-duration` is Discard only too, in the same list. A split conflicts when the estimate
    changed (`changed-field` on `plannedMinutes`), when a split rule now refuses the task
    (`completion`, `recurrence`, or `parentTaskId`, and `plannedMinutes` for a task with no
    planned time left), or when the task was removed (no server task). The owner chose both
    durations against the estimate they saw, so no rebuild, and no second split, keeps their
    choice. Review reads the server task: a rule it now breaks gives that rule's message, else it
    says the planned time changed; a removed task keeps the general wording. The conflict itself
    already shows the task as the server has it, without the copy the split made on this device;
    Discard removes the split from Review, and the server's state stays, also after a reload.
  - `group-as-checklist` has its rebuilder: Group again, keyed to the kind. A group conflicts
    when a source moved to another List (`listId`) or placement (`placement`), was deleted or
    moved to Trash (`task`), or now breaks a grouping rule (`parentTaskId`, `checklist`,
    `recurrence`). The parent was never created, so the conflict carries no server task, and the
    conflict itself shows the sources as the server has them, with no parent. Group again queues
    the same tasks, in the same order, under the same title, parent, and item IDs, grouped as
    this device shows them now: the parent takes their current placement and List, as a first
    group would (`groupAsChecklistMutation` in `planner-sync-protocol/checklists.ts`, which the
    command also runs). It never groups fewer: a source this device no longer holds, or one a
    grouping rule now refuses (`groupRetryRefusal`), keeps the conflict for Discard. It never
    moves a task either: sources that no longer share the day or List they shared when grouped
    keep the conflict for Discard (`groupRetryDestination`), since grouping them would pull one
    out of where another device put it. Review's `canRetry` consults the group rule by kind
    rather than requiring a server task. It considers **Group again** only when every field is
    `listId` or `placement` (`groupConflictRegroups`), then runs `groupRetryDestination` over
    the sources as this device shows them (the dialog's `currentTask`): apart sources get
    Discard only with "These tasks are no longer on the same day (or in the same List), so they
    can't be grouped again." ("all without a List" or "all in Braindump" when that is what they
    shared); sources that moved together get Group again, naming where the checklist goes, such
    as "Group again puts the checklist in “Errands”, planned for tomorrow."; and sources back
    where they were keep "Group again groups the same tasks as they are now.". Days and weekly
    backlogs read as Planner labels them, against the owner's today in their timezone (the
    dialog's `today`): "today", "tomorrow", "Wednesday, August 12", "this week’s backlog".
    Grouping always takes each source off its own day (the parent carries a shared one) and out
    of its List unless they all share one, so the owner chose that only for where the sources
    were. A source another device moved to a new List or day since, which Group again would take
    it out of, is a `leaves` entry, and Review names it: "…, and takes “Pay rent” out of “Home”."
    Without `currentTask`, Review offers no Group again. Otherwise it offers Discard only, with
    the reason. Discard removes the group from Review, leaving the sources as the server has
    them.
  - The client queues the four item kinds only together (`syncMutationKindsQueueable` in
    `planner-sync-protocol/gates.ts`, used by `task-commands/checklist.ts`). The checklist reads
    its items and children from the replica only while all four are advertised, else from the
    server, so an add queued while it read the server would be fetched before it synced. With a
    subset advertised, every item command keeps its online path. `split-duration` and
    `group-as-checklist` stay independent.

## Entity-store registry and schema 6

Added on 2026-12-08 for Track C of the
[offline coverage plan](./local-first-offline-coverage-plan.md) (ADR 0032, 2026-11-08
amendment). Track E's attachment store takes schema 7 the same way.

- **Registry.** `REPLICA_ENTITY_STORES` (`planner-replica/storage.ts`) lists every entity store.
  Since [schema 7](#schema-7-attachment-descriptors-and-waiting-files), a second list,
  `REPLICA_OWNER_DATA_STORES`, holds owner-scoped stores of this device's own data, and
  `REPLICA_OWNER_STORES` is both lists together. Owner discovery reads each store's `ownerId`
  key path: an index, or the primary key for `plannerPreferences`. No path names a store:
  - sign-out, the session fence, the purge report, and the orphan sweep at session activation
    iterate `REPLICA_OWNER_STORES`;
  - history resets, which mark rows provisional after a cursor reset or a projection-version
    change, and the transactions that apply, reset, or read entity state iterate only
    `REPLICA_ENTITY_STORES`.
- **Adding a store.**
  1. Declare a new Dexie version with the full schema.
  2. Register the store in one list:
     - `REPLICA_ENTITY_STORES` when it holds an entity kind's server rows, which a history reset
       may mark provisional and a complete snapshot may replace;
     - `REPLICA_OWNER_DATA_STORES` when it holds the owner's own data that no snapshot can bring
       back, such as files waiting to upload.
  3. Add its `ReplicaTransactionTables` entry.

  `planner-replica-entity-store-registry.test.ts` fails if a declared store is in neither list
  and not named by the clearing paths, or is neither keyed nor indexed by `ownerId`. It also
  derives the owner-scoped stores from the declared schema and fails if sign-out leaves any of
  them holding the signed-out owner's rows.

- **Schema 6** adds `statusCatalogs` (`[ownerId+id], ownerId, [ownerId+listId]`). The global
  catalog's `listId` is an empty string.
  - The store starts empty, with no upgrade step. Nothing from another store or owner is copied
    into it.
  - Only snapshots and changes of the advertised `status-catalog` kind will fill it, once
    Track C registers that kind.
  - An older tab closes on `versionchange`, as for schema 5.

## Schema 7: attachment descriptors and waiting files

Added on 2026-12-12 for Track E of the
[offline coverage plan](./local-first-offline-coverage-plan.md)
([ADR 0056](./adr/0056-offline-task-attachments.md)). Both stores start empty, with no upgrade
step. Nothing from another store or owner is copied into them, and nothing writes them until
their features ship. An older tab closes on `versionchange`, as for schema 6.

- **`attachments`** (`[ownerId+id], ownerId, [ownerId+taskId]`) holds attachment descriptors.
  - It is an entity store, registered in `REPLICA_ENTITY_STORES` like `statusCatalogs`.
  - Only snapshots and changes of the advertised `attachment` kind fill it; see
    [the attachment entity kind](#the-attachment-entity-kind).
  - A history reset marks its rows provisional, and the next complete snapshot removes any it
    does not contain. So it never holds the descriptor of a file still waiting to upload.
- **`attachmentBlobs`** (`[ownerId+attachmentId], ownerId`) holds the files this device keeps
  until they upload: the `Blob`, its size, SHA-256, state (`staged`, `stored`, `uploaded`), and
  the uploaded `pathname`.
  - Its rows are the owner's own unsynced data, not a copy of server history. It is
    registered in a second list, `REPLICA_OWNER_DATA_STORES`.
- **Two lists, one registry.** `REPLICA_OWNER_STORES` is both lists together.
  - Sign-out, the session fence, the purge report, and the orphan sweep at session activation
    iterate `REPLICA_OWNER_STORES`. So they clear waiting files in the same transaction as
    tasks and the outbox.
  - History resets and the transactions that apply, reset, or read entity state iterate only
    `REPLICA_ENTITY_STORES`. So a cursor reset or projection re-pull never marks a waiting file
    provisional, and entity transactions never lock the file store.
  - A sign-out that is blocked by queued work keeps the files too: every waiting file keeps
    its queued `add-attachment` record until the add settles.
- **Tests.**
  - `planner-replica-entity-store-registry.test.ts` derives the owner-scoped stores from the
    declared schema. It fails if purge or the session-ending fence leaves any of them holding
    the signed-out owner's rows, or touches another owner's.
  - It also checks, with real file bytes, sign-out, the blocked sign-out, the sweep, and that
    resets skip waiting files.
- **Rollback.** A build on schema 6 can open a schema 7 database. Dexie 4 catches the
  `VersionError`, reopens at the version on disk, and accepts it, because schema 6's
  declarations are a subset of 7's. The queue stays readable and writable, and the new stores
  are kept for when schema 7 returns. `planner-replica-storage-contract.test.ts` pins this.

## The attachment entity kind

Added on 2026-12-12 for Track E ([ADR 0056](./adr/0056-offline-task-attachments.md),
"Descriptors"). The `attachment` kind is registered on both sides and **off by default**:
`UREDAN_SYNC_ENTITY_KINDS` must list `attachment` before a server serves or advertises it.

- **Payload.** `id`, `taskId`, `filename`, `contentType`, `sizeBytes`, and `createdAt`, with
  the bounds of `attachments.list` (ADR 0024). The storage `pathname` stays on the server, and a
  strict parse refuses it. Revision 3 changes and snapshot pages carry it, as for every kind.
- **Writers.** Every writer of `task_attachments` records its change (#800): add, remove, and
  permanent deletion of a task, a generated recurring occurrence included. A task deleted
  forever deletes its descriptors in the task's revision. Account deletion removes the owner's
  whole log with its rows.
- **Replica.** Rows go to the `attachments` store with their `taskId`, for the task index.
  `readProjectedEntities("attachment")` returns null until the kind is advertised and its first
  snapshot completes, so the Files view and the inspector keep their online reads.
- **Files waiting to upload are not entity rows.** An entity store holds only the server's rows:
  a history reset marks them provisional, and a complete snapshot removes the ones it does not
  contain. So a waiting file's descriptor is its queued `add-attachment` record, which carries
  `attachmentId`, the task, `filename`, `contentType`, `sizeBytes`, and `sha256`.
  - `add-attachment` is task-addressed (ADR 0056, "Upload queue"), so `projectEntities`, which
    folds entity-addressed mutations, does not fold it. The surfaces that read descriptors
    offline fold queued `add-attachment` and `remove-attachment` records over the stored rows
    themselves.
  - The startup sweep deletes only `staged` files that no `add-attachment` record refers to, in
    either the outbox or `conflicts`. It never looks for a descriptor row, which a waiting file
    does not have.
  - A rejected, conflicting, or set-aside add moves from the outbox to `conflicts`. Its
    `stored` or `uploaded` file stays, so Review's **Save file** and **Upload again** still
    have the bytes, and a restored add still has its file. The sweep's tests must show that a
    rejected add's file survives it.
- **Tests.** `planner-sync-attachment-entity.test.ts` covers the wire schema, the switch, and
  the environment contract. `planner-replica-attachment-entities.test.ts` covers the replica:
  snapshot, add, removal, and a complete snapshot that removes a stale descriptor without
  touching a waiting file. `sync-attachment-entity.integration.test.ts` covers `/api/sync`
  against PostgreSQL.

## Status and List-label mutation kinds

Added on 2026-12-08 for Track C of the [offline coverage plan](./local-first-offline-coverage-plan.md).
Both kinds declare the `mutation-switch` gate, so they stay off until `UREDAN_SYNC_MUTATION_KINDS`
lists them. Each turns on in its own change.

- **`set-status`** (`planner-sync-protocol/status.ts`) carries the effective `catalogId`, the
  chosen `statusId` with its `expectedCategory`, the `previousStatusId` the task shows in that
  workflow (or null), and the chosen definition as a `status` snapshot. The client takes
  `previousStatusId` from `shownStatus`, which mirrors `getForTasks` as far as the replica can:
  - the row's own status, while the workflow has it and its category matches completion;
  - for an unsynced capture, whose state the replica knows, what the server will show: the
    workflow's default for the task's completion when it assigns by default, else none; or, for a
    completed capture still showing the non-Complete status it chose, the Complete default, whatever
    the assignment setting, since the server stores that choice. Choosing a derived status is still
    queued, since the server stores a status it showed only as a default;
  - unknown after a queued List move or completion change of a task the server already has
    (`queuedShownStatusChange`), after a capture's List move that follows a queued status choice,
    for a row status the workflow does not have, and for a Complete status on an open task. The
    server's answer then depends on a selection only it holds (one per task and effective catalog,
    and the last non-Complete choice), so the choice takes the online path, and needs a connection
    offline.

  A List the `status-catalog` cache holds no row for also resolves nothing and takes the online
  path.

  The pickers ask `statusChoiceNeedsConnection` before they open (C3d, 2026-12-12), so they
  are not disabled only because the device is offline. While `set-status` is not advertised the
  connection decides, as before. While it is, a picker needs a connection only offline, and only
  when every choice would: no cached workflow for the task's List yet, or `shownStatus` unknown.
  A choice that depends on the status chosen, such as reopening a recurring occurrence, still
  says so when it is made. Each page reads the cached workflows with `useCachedStatusWorkflows`,
  again whenever a sync starts or ends, keeping the previous value when the workflows did not
  change, and passes the check to every Status entry point it renders: the Planner and Tasks
  cards' pickers, their More actions and context menus, task details, and checklist tasks in
  details and in the cards' checklists. A context menu acting on a selection needs a connection
  if any selected task does, because a bulk choice runs the Status command for each task.
  The server attaches a task's Status options, so a capture's row has none until its create
  syncs. While `set-status` is advertised, every Status entry point shows a capture the cached
  workflow for its List instead (`statusPickerTask`), with the Status `shownStatus` says the
  server will show; nothing is written to the row (C3d-2, 2026-12-12). A bulk choice resolves
  each selected task the same way and checks all of them before changing any
  (`selectionStatusChanges`), so a Status one task cannot take changes none. In live mode that
  check applies the recurring rules from task fields too: a Complete Status for an open
  recurring occurrence refuses the selection, and reopening a completed one needs a connection
  offline.

  The server calls `statuses.assign_v4` (ADR 0032, 2026-11-08 amendment):
  - a rename or colour change since the client read the catalog still applies;
  - a different catalog, a disabled scope, a removed definition, a changed category, or a
    different current status settles as a conflict that carries the server task;
  - choosing the status the owner already chose, while the task shows it, writes nothing. A
    status the task shows only as a default is stored, as in v3;
  - a non-complete status on a completed recurring occurrence is refused as `changed-field` on
    `completion`, the field every completion conflict uses, before the capability runs.
    Reopening would trash the generated next occurrence and rewrite the series, records the
    mutation cannot name, so a closed gate could not hold their later changes. Reopen goes
    through `set-completion`, which owns recurrence. The refusal never pre-empts the no-op: a
    completed task shows a complete-category status or none, so a non-complete choice is never
    the one it shows, and re-choosing the shown status applies as a no-op.

- **`set-list-labels`** (`planner-sync-protocol/list-labels.ts`) replaces only the labels from
  the task's current List, given `listId`, the chosen `labels`, and `previousLabelIds`. The server
  calls `list_labels.assign_v2` (ADR 0026, 2026-11-08 amendment):
  - a task that left the List conflicts on `listId`, and an archived List on `listLabels` and
    `archivedList`;
  - a removed label settles as `deleted` on `listLabels`, and a newly added archived label
    conflicts on `listLabels` and `archivedLabel`; an archived label the task already has may
    stay (ADR 0026 step 2, owner decision of 2026-12-10);
  - a target equal to the current set then writes nothing;
  - assignments that changed since the client read them conflict on `listLabels`;
  - assignments from an earlier List stay with the task, dormant.
- **Ordering.** `set-list-labels` references `list:<listId>` and each `label:<id>`, so it waits
  behind a deferred change to that List or label in the same batch.
- **Replica.** `applyStatusAssignment` shows the chosen definition. A complete category keeps or
  sets `completedAt`, and any other category clears it. `applyListLabelAssignment` replaces the
  previous List partition and leaves global labels alone. It changes nothing when the task is no
  longer in the named List.
- **List-label command (2026-12-13).** `assignTaskListLabels` (`task-commands/labels.ts`) queues
  `set-list-labels` in one replica write while the kind is advertised and the `label` cache is
  served. `previousLabelIds` is the replica row's labels from that List at queue time, which the
  cache tells apart from global ones. A change queued behind another unsynced one therefore
  expects that change's result, and `assign_v2` applies both in order. The chosen labels take
  the cache's current names (`rebuildListLabelAssignment`, which Retry also uses). The command
  first refuses what `assign_v2` would refuse, in its order and with its messages
  (`LIST_LABEL_REFUSALS`):
  - a task that is no longer in the List on this device;
  - a cached label from another List;
  - a newly chosen archived label.

  A label the cache lacks, and an archived List, are left for the server to settle.

  The pages call `listLabelsOutbox` first. It reads only the replica's snapshot, and it returns
  a context only when the replica holds the task and the route is `outbox`. Otherwise the
  existing online PUT runs as before, with nothing awaited or written ahead of it. The online
  PUT sends no `previousLabelIds`: its `expectedTaskVersion` is checked against the whole task,
  which is stricter. If the kind is advertised but the label cache is missing, the change goes
  online, and offline it needs a connection.

- **List-label pickers (2026-12-13).** The Planner and Tasks cards' Labels pickers, and the
  details label editor (through `TaskInspector`'s optional `listLabelsNeedConnection`, which
  falls back to the connection), ask `listLabelsNeedConnection` before they open, so a List's labels are disabled only when
  `assignTaskListLabels` would need a connection. Before `set-list-labels` is advertised the
  connection decides, as before. While it is, they need one only offline, and only until the
  `label` cache is served or for a task the replica does not hold. Each page learns whether the
  cache is served with `useLabelCacheServed`, which reads again whenever a sync starts or ends,
  and reads nothing until both the kind and the `label` cache are advertised. A picker whose
  List labels need a connection keeps its trigger for the global labels, and the trigger and
  the popover are described by the reason. The creation composers keep their offline state,
  because they create through capture, and checklist tasks keep theirs, because the replica
  does not hold them.
- **A capture's List left out (2026-12-13).** A List whose version is unknown cannot be assigned,
  so `createTaskWithLocalDetails` leaves it out with the List labels that need it, and
  `captureTask` reports them as a `"List labels"` failure with `"List"` instead of dropping them.
  `retryCaptureDetails` takes the caller's `applyCaptureListLabels` step and runs it once the
  List is applied, and afterwards repeats only that step. `applyCaptureListLabels` queues them
  through `queueTaskListLabels` while the kind is queueable and the label cache answers, and
  otherwise uses `assignCaptureListLabels` after the create is acknowledged.
- **Captures with List labels (2026-12-13).** `createTaskWithLocalDetails` takes optional
  `listLabels` with the cached labels they are checked against, and queues them last in the
  create's own write through `queueTaskListLabels`, so their `set-list-labels` names no earlier
  assignments (`previousLabelIds` is empty) and the server applies create, `assign-list`,
  `set-labels`, then `set-list-labels`. A refusal rolls the whole write back. `captureTask` sets
  them only while the kind is queueable (`captureQueuesListLabels`, a snapshot read, so nothing is
  awaited otherwise) and `readProjectedEntities("label")` answers, and only when the List was
  assigned; it then returns no List labels for `assignCaptureListLabels`. `duplicateTask` queues
  the source's List labels only when `listLabelsCopyable` holds, so a stale label never fails the
  copy, and otherwise leaves them to `copyServerDetails`.
- **Composers' List labels (2026-12-13).** The creation composers' `listLabelsOffline` (both
  Quick Add panels and the Tasks view composer) is `captureListLabelsNeedConnection`: offline,
  unless `set-list-labels` is queueable and `useLabelCacheServed` answers. That is when
  `captureTask` queues them, so an offered label is one the submit can save. Where the page does
  not capture through the replica (the Planner without its snapshot, Tasks without offline
  capture), it keeps its offline flag, as before.

- **List-label menus (2026-12-13).** The Tasks context menu and More actions follow
  `listLabelsNeedConnection` as the cards do. A context menu acting on a selection needs a
  connection if any selected task does, because a bulk choice runs the List-label command for
  each task. The Planner's card menus already followed it through the card's `listLabelsOffline`.

- **List moves.** A queued `assign-list` to another List clears the row's `status` and
  `statusOptions`, as the online command does (`withoutListStatus`). The server keeps one selection
  per task and effective catalog (`getForTasks`), so the status after a move depends on the target's
  workflow, its Statuses setting, and any selection the task kept there. A move between Braindump
  and Lists that inherit the global workflow keeps the same status, while a move into a List with
  its own workflow shows that workflow's earlier selection, else its default when it assigns one,
  else none. The replica cannot know which before sync, so it shows no status until the server's row
  arrives. A move to the task's own List keeps both. `sync-list-move-status.integration.test.ts`
  pins the server's side.
- **Evidence.** `sync-status-list-labels.integration.test.ts` runs both kinds through
  `/api/sync` against PostgreSQL. It covers the switch off (unsettled, no receipt), the switch
  on (applied, then `duplicate` on resend), the conflicts above, and completion: a Complete
  status completes the task and a later non-complete status reopens it.
- **Conflict Retry.** On Retry, `resolveConflict` consults `CONFLICT_RETRY_REBUILDERS`
  (`planner-replica/conflict-retry.ts`) first, before it needs a task row, so an
  entity-addressed kind (ADR 0055) can register too. A registered kind settles there and never
  reaches the built-in kinds, so no change is applied twice. Other tracks append an entry for a
  kind that has no replica command of its own. Both kinds rebuild the owner's change over the
  task the server returned, in one write:
  - `set-status` runs `planStatusRetry` against the cached `status-catalog`: the same definition,
    resolved with the task's current catalog, category, and previous status, by the rules the
    Status command uses. After the `completion` refusal it reopens the occurrence through
    `set-completion` first, and expects the status the server shows once it is reopened
    (`statusShownAfterReopen`): the status the owner last saw on the open occurrence, else the
    non-Complete default when the workflow assigns by default, else none. The completed
    occurrence's Complete status would conflict again as `status_changed`.
  - `set-list-labels` queues the same labels for the same List, from the task's current
    assignments from that List (`rebuildListLabelAssignment`).
  - A change it cannot rebuild keeps its conflict, and `resolveConflict` returns false. That
    covers a missing cached catalog, a task that left the List, a refused status, and a status
    the server's answer alone can settle (`shownStatus` unknown), such as after a queued List
    move or completion change of the task. A reopen waits for such a change too: the status it
    expects would be a guess, and a wrong one conflicts once more.
  - Review (`planner-sync-conflict-dialog.tsx`) offers Retry only where the rebuild succeeds. For
    a Status change it runs the same `planStatusRetry` against the workflow the server task
    carries, which explains the change, and against what the rebuild reads: the Planner's cached
    workflows (`statusCatalogs`) and the queued changes. Retry waits while a queued List move or
    completion change of the task is unsynced, or while the cached workflow does not allow the
    change yet, and Review says so. A List-label change that used a removed label
    (`deleted`), an archived List (`archivedList`), or a newly added archived label
    (`archivedLabel`) stays for Discard: resending it would conflict again, so Review asks the
    owner to restore what was archived instead of offering Retry. Each reason has its own
    wording, per the UX brief.
  - The replica reaches the registry through its required `retryConflict` option
    (`retryRegisteredConflict`), not an import. The page-facing `createPlannerReplica`
    (`planner-replica/page-replica.ts`), which every Planner, Tasks, and Quick Add replica goes
    through, always supplies it. The Background Sync drain passes `retryConflict: null`, so the
    worker leaves out the rebuilders and the rules they import. Without the function, Retry fails
    closed: `resolveConflict` keeps every conflict and returns false, because it can no longer
    tell a registered kind from a built-in one, and the built-in path would drop a registered
    change.

## Entity-addressed mutations in the outbox (Track B, B0)

Added on 2026-12-08 for Track B of the
[offline coverage plan](./local-first-offline-coverage-plan.md) (ADR 0055). It refines the queue
review and read rules of the entity-store section above.

- **Registration.** A track registers each entity mutation kind once, in
  `SYNC_ENTITY_MUTATION_FAMILIES` (`planner-sync-protocol/registry.ts`), with its entity kind,
  its schema, and, for a kind that writes more than the entity it addresses, its `recordKeys`.
  The parse schema, `SYNC_ENTITY_MUTATION_KINDS`, and an `entity` gate per kind in
  `SYNC_MUTATION_GATES` are derived from that list, so a registered kind cannot skip the gate.
  The gate is open only while the entity kind and the mutation kind are both switched on.
  `recordKeys` is fixed once a kind is registered; a kind that needs other records is a new kind.
- **Parsing.** The server, and the route's invalid-mutation diagnostics, validate an
  entity-addressed mutation only against the registered entity kinds and any other mutation only
  against the task kinds.
- **Queueing.** `write.appendEntity` applies the same guard as `append`
  (`syncMutationKindQueueable` under the stored advertisement, else
  `PlannerReplicaClosedKindError`), then parses the mutation with the registered schema. It
  stores the parsed form. A refused or invalid mutation queues nothing and spends no client
  sequence.
- **Upload.** An entity mutation is uploaded exactly as stored and never re-parsed, so a retry
  sends the bytes its receipt was hashed from, whichever build sends it.
- **Applied results.** The rebase that deletes an applied (or duplicate) entity mutation folds it
  into its stored row as server state at the result's revision. The entity stays visible until
  the server's change arrives, which replaces it. An older change, or a snapshot taken before the
  mutation, cannot bring back the earlier state. A stored row already at that revision or newer
  is left alone, and a result without a revision writes a provisional row.
- **Held changes.** A held record waits for every create it references or writes, and for every
  create that an earlier held record writing one of the same records waits for. `queuedChanges[].heldByAll` lists them all,
  and `heldBy` is the first. Discarding any one of them sets the record aside, and queue review
  lists the record under each of those creates.
- **Reads.** Surfaces and task commands read the catalog through
  `replica.readProjectedEntities(kind)` only: `TaskCommandReplica` exposes nothing else.
  `replica.readEntities(kind)` returns the stored rows, ungated and without queued changes, for
  tests and diagnostics.

## The attachment upload transfer (ADR 0056, "Transfer")

`createAttachmentTransfer()` in `planner-replica/attachment-transfer.ts` builds the
`PlannerReplicaAttachmentTransfer` the sync engine runs in the leader. Pages register it
(`followAttachmentUploads`, from `createPlannerPageReplica`), and it uploads files only while
`add-attachment` is advertised; the Background Sync worker never runs it.

- **Which files.** `stored` files, oldest first, at most two at once. A file waits while its task
  was created here and is not yet acknowledged (its row has no `serverTask`), because the token
  route checks that the task exists. A file whose task has no row, because it was trashed or
  deleted here or elsewhere and synced away, is sent: the route's 404 marks it `not-found` for
  Review instead of leaving it waiting forever. `staged` files, `uploaded` ones, and those marked
  `needsAttention` are skipped.
- **One upload.** A fresh token from `/api/task-attachments/upload`, with the same path and
  payload as the online upload (`taskAttachmentUploadPathname`), then `put` from
  `@vercel/blob/client`, in parts from 5 MB as online. One fenced transaction then moves the file
  to `uploaded` with the returned `pathname`, unless the file was removed or changed meanwhile.
- **Cancellation.** The run's `signal` goes to the token request and to `put`, and the run checks
  it before each step. The context's reads and writes refuse once it aborts. A cancelled upload
  records nothing and starts no backoff.
- **Retry.** A network failure, a 5xx, a 401, 408, 425, or 429, or a token response without a
  token waits in memory with ADR 0010's equal-jitter backoff from 1 s to 5 minutes, on the
  monotonic clock, and honours `Retry-After`, as seconds or an HTTP date, up to 10 minutes. A
  failed `put` is retried the same way, honouring the `retryAfter` of `@vercel/blob`'s
  rate-limit error. ADR 0056 records 401, 408, 425, and 429 as the retried 4xx. While any file waits to retry, the run rejects with a count and no file names
  ("2 files could not upload yet. They retry automatically."), which the engine reports as
  `attachmentTransferError`. The report clears once those uploads succeed or the files are
  removed. A reload starts again from the beginning, because the bytes are still local.
- **Refusal.** Any other 4xx from the token route is permanent: the file stays `stored` and
  records `needsAttention: { reason, at }`, where `reason` is `not-found` (404), `read-only`
  (403 `read_only`), or `refused`. That is reviewable state for Review, not a transfer failure.
  The token route now answers 404 for a missing task and 400 (`upload_refused`) for an
  unsupported type or a mismatched path; both used to fall through to a 500.
- **The engine's report** (`replica.attachmentTransferError`) also clears when a run is
  cancelled because this tab stopped leading, when this tab stops leading between runs, when the
  transfer is removed, and on close and purge.
- **Later steps.** Holding the `add-attachment` record until its file uploads, and releasing it,
  are described under "Files queued on the device". A file marked `needsAttention` reaches
  Review through the moved add ("Review's file step"). Pages register the transfer, as above.
- **Tests.** `planner-replica-attachment-upload.test.ts` drives the transfer against a real
  replica database with the token route and Blob storage faked.
  `planner-replica-attachment-transfer.test.ts` covers the engine and its report, and
  `api/task-attachments/upload/route.test.ts` covers the route's statuses.

## The status-catalog entity kind

Added on 2026-12-12 for Track C (C2b) of the
[offline coverage plan](./local-first-offline-coverage-plan.md), under the
[ADR 0032 amendment](./adr/0032-task-status-workflows.md#2026-11-08-amendment-offline-status-assignment).
It is read only and stays off until `UREDAN_SYNC_ENTITY_KINDS` lists `status-catalog`. Turn it on
before `set-status`, whose picker reads the cached catalog.

- **Entity.** One per `task_status_catalogs` row, addressed by the catalog ID: the owner's
  global catalog (`listId` null) and each List's own row. The payload
  (`planner-sync-protocol/entity-sync.ts`) carries `inherited`, `enabled`, `assignByDefault`,
  `version`, and `statuses`, the row's own definitions in order, in the shape of a task's
  `status`.
- **Effective catalog.** The client resolves it as `statuses.ts` does on the server:
  - a task without a List uses the global catalog;
  - a List with no row, or an `inherited` row, shows the global catalog's definitions and
    `catalogId`, with the List row's `enabled` and `assignByDefault` (both off without a row);
  - otherwise the List row is the catalog.

  An inheriting row keeps any definitions it had before; they apply again only if the List
  returns to its own workflow.

- **Writers.** Each records one `upsert` in its own transaction, under the owner lock:
  - the lazy creation of the default global catalog;
  - `replaceCatalog` (definitions);
  - `setListMode`;
  - `setListSettings`, for the global catalog and for a List (creating the List's row on first
    use).

  Deleting a List removes its own catalog row through the foreign-key cascade, so the List
  delete in `task-lists.ts` records that row's `delete` in its own revision. Reads record
  nothing, including `getForTasks` and `readForTasks`. A status assignment is a task change, not
  a catalog change. `task-change-log-contract.test.ts` guards both catalog tables.

- **Task rows.** A task row embeds the status the task shows and its workflow's options
  (`getForTasks`), which a workflow write changes without touching the task (2026-12-12). So
  `replaceCatalog`, `setListMode`, and `setListSettings` also move each affected active task to
  one new revision and record its `upsert` (`refreshStatusRows`), and record their catalog
  `upsert` at that revision, one revision group. The affected tasks are those whose workflow has
  Statuses on before or after the write: for the global workflow, Braindump tasks and tasks in
  enabled inheriting Lists; for a List, its tasks. A settings write refreshes them all when it
  turns Statuses on or off. When it changes automatic assignment, it refreshes only the tasks that
  show the default, or nothing, because no stored choice in that catalog applies: no choice, or an
  open task whose stored Complete choice has no earlier non-Complete one. A replacement that
  changes no definition, and any other settings write, refreshes nothing. Tasks in Trash are never
  refreshed. The update is one set-based statement, and the change rows go in bulk inserts of up
  to 5,000. The lazy default catalog needs no refresh, because it starts with Statuses off. The
  task's `version` stays, so an online edit already in flight still applies, and a queued change's
  base revision stays valid, because conflicts compare the values a change expects. Before this,
  the replica kept the old status and options until the task itself changed, and the Status
  command trusted that row (`shownStatus`, `row`): the status it showed was skipped as unchanged
  and lost, and any other choice conflicted falsely. It was a turn-on blocker for `set-status`.
  `sync-status-workflow-refresh.integration.test.ts` covers each writer, the scopes, and a queued
  change from before the writes.

- **Replica.** Rows go to `statusCatalogs` (schema 6) with `listId` set to the List, or an
  empty string for the global catalog, for the `[ownerId+listId]` index.
- **Tolerant parse.** An unknown colour token degrades to `stone`. An unknown category makes
  the response incompatible, because a category decides completion and is never guessed.

## List mutation kinds (Track B, B1)

Added on 2026-12-12 for Track B of the
[offline coverage plan](./local-first-offline-coverage-plan.md) (ADR 0055). The four kinds are
registered in the `lists` family of `SYNC_ENTITY_MUTATION_FAMILIES`, each with an `entity` gate
on `list`. They stay off until `UREDAN_SYNC_ENTITY_KINDS` lists `list` and
`UREDAN_SYNC_MUTATION_KINDS` lists the kind; each turns on in its own change. Until then the
server holds them with no receipt, as for every closed gate.

- **Capabilities.** Each kind calls one canonical capability that MCP also exposes
  (`planner-sync-server/entities.ts`):
  - `list-create` calls `lists.create_v5` with the browser's List ID, name, icon, colour, and
    parent. The server puts the List at the end of its parent's children. The browser's
    provisional `sortKey` only places it in this device's projection until then.
  - `list-update` calls `lists.update_v5` with `values` and their `expected` base values.
  - `list-move` calls `lists.move` with the destination parent and the `afterId` and `beforeId`
    anchors. The server places the List between its anchors' current positions with the LF-39
    fallbacks, and renumbers the destination's siblings in the same revision when no midpoint
    fits. The browser's provisional and previous keys never reach the server.
  - `list-set-archived` calls `lists.archive_v4` or `lists.restore_v4` with the List's current
    version, read under the owner lock, so the later accepted archive or restore wins.
- **Outcomes.** An applied result carries the List's latest entity revision, or null for a List
  that has not changed since the entity log began. Conflicts carry no server task, because the
  List's current state reaches the client as entity changes.
  - A taken ID is `already-exists`, and so is a removed List's ID: IDs are final, so
    `lists.create_v5` refuses it for MCP too, under the owner lock. The refusal reads the
    removal's `delete` row in `owner_entity_changes`. A List removed before migration 0062
    created that log has no row, so its ID is not refused. No queued List change can name such
    an ID, because the List kinds came later.
  - A field that holds neither its expected nor its attempted value is `changed-field` on that
    field, and nothing of the update is written. A value the List already holds is applied
    without a new revision.
  - An archived parent is `changed-field` on `parentListId`.
  - A missing or foreign parent, a cycle, or a fifth level is `rejected/invalid`.
  - A List that never existed for the owner is `rejected/not-found`. A removed one is a
    `deleted` conflict before the handler runs.
  - Archiving an archived List, or restoring an active one, is applied as a no-op.
- **Replica.** `LIST_MUTATION_FOLDS` (`planner-replica/list-folds.ts`) shows a queued change over
  the stored List until the server's change replaces it. A fold never invents a List that an edit
  addresses: with no stored row, the edit shows nothing and the server settles it.
  - A create appears at its provisional key, pending, without a revision.
  - An update shows the attempted values.
  - A move shows the destination parent and the provisional key.
  - Archive and restore set or clear `archivedAt`.
- **Not yet.** No surface queues these kinds yet. The Tasks sidebar reads Lists through
  `readProjectedEntities("list")` and queues them through `task-commands/catalog.ts` in the
  next step.
- **Evidence.** `planner-sync-server/entities.test.ts` pins each kind's capability input and
  error mapping, and `planner-replica-list-folds.test.ts` pins the folds.
  `sync-list-mutations.integration.test.ts` runs the four kinds through `/api/sync` against
  PostgreSQL. It covers:
  - every gate combination held without a receipt, then applied once both switches list the kind;
  - the server's keys, replay as `duplicate`, and a taken ID;
  - field conflicts and the no-op update;
  - anchored moves, and an archived, missing, or cyclic parent;
  - archive and restore no-ops, and a removed List winning.

## The add-attachment and remove-attachment kinds (ADR 0056, "Upload queue")

`planner-sync-protocol/attachments.ts` and `planner-sync-server/attachments.ts` register both
kinds, default-off: each opens only while `UREDAN_SYNC_MUTATION_KINDS` lists it. The `attachment`
entity kind does not open them. Capture, task details, and Review's Retry queue them on the
device: see "Files queued on the device" and the sections after it.

- **Payloads.** `add-attachment` carries `attachmentId`, `filename`, `contentType`, `sizeBytes`
  (at most 25 MB), `sha256` (lowercase hex of the bytes saved on the device), and `pathname`.
  `pathname` is null while the file waits to upload; the device holds the record back until the
  upload records it, and the server refuses a null `pathname` as `invalid`. The server does not
  check `sha256`, because storage does not report one; it is for the device.
  `remove-attachment` carries only `attachmentId`.
- **Ordering.** Both address the task, and each gate also holds `attachment:<attachmentId>`, so a
  removal waits behind a held add of the same file, and neither overtakes its task's create.
- **Server.** Both call the application's `attachments.add` and `attachments.remove` through the
  canonical sync application, whose attachments port is `createSyncAttachmentPort`
  (`planner-sync-server/attachment-port.ts`). It differs from the browser port because its writes
  commit with the sync transaction:
  - The add checks the uploaded object under the owner lock, and gives storage 5 seconds
    (`SYNC_ATTACHMENT_VERIFY_TIMEOUT_MS`). The deadline aborts a plain `AbortController` and also
    races the request: `@vercel/blob` retries a failed request up to ten times with a growing
    backoff, stops early only on an `AbortError` (`AbortSignal.timeout` raises a `TimeoutError`,
    which it keeps retrying), and an abort does not cut short a backoff already under way. A
    storage request that fails or times out fails the whole request without a receipt, so the
    device retries it later.
  - Sync never deletes a stored object itself. A removal queues its file in
    `task_attachment_cleanup` in the same transaction, and so does an add that refuses an object
    in the attachment's own path prefix (one that does not match its upload, a task already at 20
    files, a reused attachment ID, or a task deleted forever), unless an attachment records that
    file. The cleanup job deletes the file after commit; the device keeps its own copy for
    Review. A file already queued for cleanup is never finalized again: the repository's `create`
    refuses it for every adapter, and the sync port refuses it before asking storage.
- **Task in Trash.** A task in Trash keeps its attachments and can take more (ADR 0056, "Task in
  Trash"), so both kinds settle it themselves (`whenMissing`): they run against the task in Trash
  after the same base check. The browser and MCP `attachments.add`, the upload token route, and
  the repository's `create` accept a task in Trash too.
- **Results.** These follow ADR 0056's "Conflicts and recovery" table. An applied change reports
  its task's revision, which the device adopts as its base. The task's revision moves only when
  its preview changed. The attachment itself arrives with the `attachment` entity kind.
  - A missing object, one whose path, size, or type does not match its upload, or a task already
    at 20 files is `invalid`.
  - An attachment ID used before with other values, or whose file is queued for cleanup, is a
    `changed-field` conflict on `attachments` that carries the task.
  - Adding to a task deleted forever is `not-found`.
  - Removing a file that is already gone applies, because removal is idempotent, and so does
    removing one from a task deleted forever, at the deletion's revision. Removing another task's
    file is `invalid`, because its gate held only its own task.
- **Receipts.** Both record the legacy receipt kind `patch`. Logs name no file, type, or path.

## Files queued on the device (ADR 0056, "Local file storage" and "Gating")

`planner-replica/attachment-blobs.ts` keeps files in `attachmentBlobs` until they upload.
Capture and task details save and queue files through it (`task-commands/attachments.ts`), and the
replica refuses to queue `add-attachment` until the server advertises it.

- **Two-step write.**
  - **Step 1.** `stageAttachmentFile` writes the file alone, `staged`, with its SHA-256 and
    sanitized name. Files waiting to upload may use at most 200 MB, or 20% of the quota
    `navigator.storage.estimate()` reports, whichever is smaller. A file over that, or one the
    device has no room for, is refused with `AttachmentDeviceStorageError`, whose message the
    composer shows on the file's chip. The replica's unsafe-storage state is never set.
  - **A full device.** A file the device has no room for is refused, and the thumbnail cache is
    kept. Releasing the cache cannot make room in the same session in Chromium: deleted
    IndexedDB data is reclaimed only when the browser compacts the database, some time after the
    page that wrote it has gone, and the estimated usage rises after a release (measured
    2026-12-20 and 2026-12-21, in `docs/research/offline-task-attachments-ux.md`). Only a
    thumbnail's own write releases the cache, as before.
  - **Step 2.** `appendAttachmentAdd` queues the `add-attachment` record in a replica write, with
    `pathname` null and the task's current revision as its base. `write()` includes
    `attachmentBlobs`: each queued add moves its file to `stored` and clears any earlier upload.
    A missing file aborts the whole write with `ReplicaAttachmentFileMissingError`.
  - **A task in Trash** has no task row. While `trashed-task` is served, its attachment changes
    are based on its stored Trash row's revision: `attachmentChangeBaseRevision` reads the task
    row, then that row with `readTrashedTask` (page-only), for an add, details' removal, and both
    Retry rebuilders. The server's base check accepts it: a move to Trash, and every later change
    of a task in Trash, records that row at the task's own new revision. Otherwise, including for
    a task in Trash only through a `delete` queued here, the change is refused with "Task not
    found." as before, and Retry keeps it in Review. The write adds no task row, and the
    acknowledgement updates only rows that exist, so the task stays in Trash.
- **Holding and releasing.**
  - `uploadableOutboxRecords` leaves out an add whose `pathname` is null, and any later record of
    the same attachment. The task's other records still upload. The sync loop, its uploadable
    count, and the Background Sync drain's has-work check all use it. The drain therefore answers
    `needs-owner` for a held add alone, because only a tab uploads files.
  - The transfer uploads only `stored` files whose add is queued. In the upload's own
    transaction, `releaseAttachmentAdd` writes the returned `pathname` into that queued add, and
    the engine's extra exchange sends it.
- **Leaving the device.** A file is deleted in the same transaction as:
  - the acknowledgement of its add;
  - Undo of the unsynced capture it belongs to;
  - Review's Discard of its refused add.

  At the start of each run, the transfer calls `reconcileAttachmentFiles`, which does two things:
  - It deletes every file that no `add-attachment` record refers to, in the outbox or
    `conflicts`. A `staged` file is first kept for ten minutes, in case another tab is between its
    two steps.
  - It releases a restored add whose file had already uploaded.

- **Retry** (`CONFLICT_RETRY_REBUILDERS`):
  - `add-attachment` is ADR 0056's **Upload again**. It queues the same file again, and the write
    resets the upload, so the refused object is never sent again. If the server's `attachment`
    rows already show the file, Retry resolves without queueing. If the task or the file is no
    longer on this device, the add stays in Review. A task in Trash counts while `trashed-task`
    is served, and the add is queued again on its stored Trash row's revision, as a new add is.
  - `remove-attachment` queues the removal again on the task's current revision, or a task in
    Trash's while `trashed-task` is served. If the server's rows show the file gone, Retry
    resolves without queueing. If they show it on another task, or the task is gone from this
    device, the removal stays in Review.
- **The card's preview.** Both kinds now project a task's preview fields: see "The card's preview
  from this device's queue". The commands, the readers' fold, the "N files" wording, Review's Save
  file, and the transfer's registration in pages have shipped; the sections below describe them.

- **Tests.** `planner-replica-attachment-queue.test.ts` covers:
  - the two steps;
  - the budget;
  - the hold, the release, and the acknowledgement;
  - Undo and Discard;
  - both rebuilders;
  - the sweep.

  `planner-replica-attachment-upload.test.ts` and `planner-replica-background-drain.test.ts` cover
  the transfer's release and the drain.

## Capture saves files on the device (ADR 0056)

`task-commands/attachments.ts` is the queue's first caller. While the server advertises
`add-attachment`, a capture with files keeps them on the device. While it does not, every path is
the online one it was before, and no file is written.

- **At submit.** Planner `createQuickTask`, Tasks `createQuickTask`, and route
  `createReplicaQuickTask` call `saveCaptureFiles` before the task is created. It saves each file
  `staged` with `taskId: ""`, because the task does not exist yet.
  - A file over the pending budget, or one the device has no room for, throws
    `TaskAttachmentDraftError` naming those files. It first deletes the files this call saved, so
    the composer keeps the text and every file, and no task is created.
  - Any other failure saves nothing. The files are then saved when they are queued, so a surface
    that falls back to the server still can.
  - Saving an attachment ID again replaces a row that is still `staged`, and restarts its grace
    period.
  - Because files are written at submit rather than when picked, a composer left open never loses
    one to the sweep.
- **After the create.** `uploadCaptureAttachments`, the one place a capture hands files on, calls
  `queueCaptureAttachments` instead of waiting for the acknowledgement.
  - It queues every file's add in one write, behind the create, then starts a sync.
  - `write()` binds each file to its add's task as it stores it.
  - A file missing at that point is saved again from the draft and the write runs once more. A
    file already queued is skipped.
  - Image links still go online after the acknowledgement, because the server fetches them.
  - A file that cannot be queued is a failure, which each surface reports with its existing
    partial-outcome message.
- **Composers.** Each composer and Quick Add panel on those three surfaces sets
  `attachmentsSavedOnDevice` from `attachmentsSaveLocally`, so offline it accepts files only when
  capture keeps them.
- **The upload.** `createPlannerPageReplica` calls `followAttachmentUploads`, which registers the
  transfer while `add-attachment` is advertised and removes it while it is not. With the kind off,
  a sync runs no transfer and shows no "Attachments" step. The Background Sync worker does not
  import it.
- **Review's Discard.** Discarding a refused add runs as one transaction over `conflicts`, the
  outbox, and `attachmentBlobs`. It keeps the file when the task's outbox already queues a record
  of the same attachment, which is what a Retry in another tab does. So a Retry and a Discard
  never leave a queued add without its file. Retry already refuses when the file is gone.
- **Worker size.** Binding and the one-transaction Discard add 257 bytes raw and 90 gzip to the
  Background Sync worker. That leaves 1,034 bytes raw and 775 gzip of headroom (408,566 and
  116,985 of 409,600 and 117,760).
- **Readiness.** Review's attachment step has landed, so the kinds can be turned on in the order
  `docs/deployment.md` gives. A file the token route refuses for good moves its add to Review.
- **Later steps.** Task details (adding, removing, cancelling a file never uploaded, Undo, and the
  20-file check on the device), the readers' fold, and the "N files" wording follow in the
  sections below, and the card's preview in "The card's preview from this device's queue".
- **Tests.**
  - `planner-replica-attachment-capture.test.ts`:
    - saving at submit and its refusal;
    - re-saving the same file;
    - queueing after the create, a file the sweep deleted, and a file that disappears just before
      the write;
    - the image-link split;
    - the unadvertised path;
    - registering the transfer.
  - `planner-replica-attachment-queue.test.ts`: the Retry and Discard race, both ways.
  - `route-quick-add-attachments.test.tsx`: the advertised flag, an offline capture's queued file,
    and a refusal that creates no task and raises no page alert.

## Entity mutation schemas outside the Background Sync worker (Track B, B2 preparation)

Added on 2026-12-13 for Track B of the
[offline coverage plan](./local-first-offline-coverage-plan.md) (ADR 0055), before the label
family. It amends the **Registration** and **Queueing** bullets of the entity-addressed mutations
section above. Behaviour does not change.

- **Registration.** A registration in `SYNC_ENTITY_MUTATION_FAMILIES` now names only its kind,
  its entity kind, and any `recordKeys`; a family declares these in
  `planner-sync-protocol/entity-kinds.ts`. Its schemas are registered under the same family name,
  by kind, in `SYNC_ENTITY_MUTATION_SCHEMA_FAMILIES` (`planner-sync-protocol/entity-schemas.ts`),
  which also exports `syncEntityMutationSchema`. `registry.test.ts` checks that both registries
  hold the same families and kinds in the same order, and that each schema parses its own kind.
- **Parsing.** The server and the sync route import `syncEntityMutationSchema` from
  `entity-schemas.ts`. The `planner-sync-protocol` entrypoint no longer exports it, because the
  worker imports that entrypoint.
- **Queueing.** `write.appendEntity` parses through the replica's required
  `parseEntityMutation` option. The page-facing `createPlannerReplica` always supplies
  `syncEntityMutationSchema.parse`. The Background Sync drain passes null, because it only uploads
  what is queued, as stored. Without the function, queueing an entity change fails closed: the
  write throws and queues nothing.
- **Folds stay in the worker.** The drain still folds an applied entity mutation into its stored
  row. It syncs with `uploadsOnly` and does not pull after its last upload, so without the fold a
  new entity would be missing, and an edited one would show its old state, until a tab pulls.
- **Worker size.** Leaving out the List schemas saves 1,443 bytes raw and 335 gzip. The worker is
  now 407,123 bytes raw and 116,650 gzip, of 409,600 and 117,760.
- **Tests.**
  - `service-worker.test.ts` asserts that the worker bundles `registry.ts` and `entity-kinds.ts`,
    and not `entity-schemas.ts`, `entities.ts`, or `list-retry.ts`.
  - The test registry (`planner-sync-entity-test-registry.ts`) mocks both registries:
    `withTestEntityMutations` for the kinds and gates, and `withTestEntityMutationSchemas` for the
    schemas.

## Task details saves files on the device (ADR 0056)

While the server advertises `add-attachment`, task details in Planner and Tasks adds and removes
files through the replica, online or offline. While it does not, the inspector is the online one
it was before. Both inspectors receive the tab's replica as `attachmentReplica`.

- **Reading.** `queuedTaskAttachments` folds the task's queued `add-attachment` and
  `remove-attachment` records over the server's list. A queued file shows as a `queued` chip, with
  its local image preview, and a queued removal hides its file. The inspector subscribes only to
  the advertisement bit and to `queuedChanges`, which keeps its identity while unchanged.
- **Adding.** `addTaskFiles` saves and queues files in the same two steps as capture.
  - It refuses files that would take the task over 20, counting the files details knows.
  - It refuses a file the device cannot keep.
  - In both cases nothing is saved.
- **Cancelling and Undo.** `cancelUnsentAttachmentChange` lives on the page replica, a subclass
  that only `createPlannerPageReplica` builds, so the Background Sync worker does not bundle it. It
  follows `cancelUnsentDelete`:
  - it takes the sync lock with `ifAvailable`; without Web Locks, it runs only offline with no
    sync;
  - it deletes the change's records, and for an add its file too, in one transaction;
  - it refuses if any record was attempted.
  - When it refuses a queued file's cancel, a removal is queued after the add.
  - Undo cancels only the removal records.
- **After the queue.** A change that leaves the queue while online reloads the server's list, and
  keeps showing as it was until the list arrives, so a synced file or removal does not flash in or
  out.
  - The departure is computed while rendering, not in an effect. Even `useLayoutEffect` would
    commit the file once before hiding it again.
  - A change details is cancelling itself (a queued file's removal, or Undo) is held until the
    cancel answers, online or offline. A successful cancel shows at once without a reload. A
    refused one loads the list again, because the change may have synced while the cancel waited
    for the sync lock.
- **The card's preview** follows these changes too: see "The card's preview from this device's
  queue".
- **Later step.** The Files view, the stored descriptors read offline in details and in the
  Files view, and the "N files" wording: see "Files on the device" below.
- **Worker size:** unchanged by this change: 407,123 raw and 116,650 gzip, with the entity
  schemas left out as described above.
- **Tests.**
  - `planner-replica-attachment-details.test.ts` covers:
    - adding;
    - the 20-file and device refusals;
    - the fold;
    - cancelling with and without the lock, after an attempted add, and online without Web Locks;
    - queueing a removal;
    - Undo, and a sent removal's Undo;
    - Undo keeping the add.
  - `task-inspector-attachments.test.tsx` covers:
    - the unadvertised inspector;
    - an offline add's chip;
    - cancelling;
    - read-only;
    - Undo, with focus, and focus moving to Add files (or the heading) when the Undo line leaves;
    - the reload after a synced removal, recording every commit so the file never returns;
    - a removal that syncs while Undo waits for the lock, online and with details offline;
    - a cancel online without a reload, and another view's cancel offline;
    - the 20-file refusal.

## Label sync kinds (Track B, B2a)

Added on 2026-12-13 for Track B of the
[offline coverage plan](./local-first-offline-coverage-plan.md) (ADR 0055). It registers the label
family, for global and List-scoped labels, behind the `label` entity kind. Nothing queues a label
change yet: the Tasks sidebar's label edits come in a later step, and every kind stays off until
its turn-on change.

- **Kinds.** `label-create`, `label-update`, `label-move`, and `label-set-archived`, registered in
  the `labels` family of both `SYNC_ENTITY_MUTATION_FAMILIES` (`entity-kinds.ts`) and
  `SYNC_ENTITY_MUTATION_SCHEMA_FAMILIES` (`entity-schemas.ts`). Each is gated by `label` and by
  its own kind in `UREDAN_SYNC_MUTATION_KINDS`.
- **Wire shape.**
  - `label-create` carries `{ listId, name, icon, colorToken }` and no key. The server counts the
    500-label bound itself.
  - `label-update` carries `values` and `expected` for the same fields: `name`, `icon`, or
    `colorToken`. A label's List is fixed at creation.
  - `label-move` carries the anchors, the browser's provisional key, and the previous key, which
    is null for a label without one.
  - `label-set-archived` carries the attempted and previous state.
- **Capabilities.**
  - A create, update, or move calls `labels.apply_v2` for a global label and
    `list_labels.apply_v2` for a List-scoped one. MCP exposes these as `labels_apply_v2` and
    `list_labels_apply_v2`, with scope `tasks:write`. An edit's scope comes from the stored label,
    read for the owner under the owner lock. A create's scope comes from the mutation's `listId`.
  - An archive or restore calls v1 `labels.apply` or `list_labels.apply` at the current version.
    A state the label already has is applied without a write.
  - The v1 contracts do not change.
- **Server order.**
  - A label without a key, such as a new one, sorts by name after the keyed labels.
  - A move goes to the anchors' integer midpoint when every sibling has a key.
  - Otherwise, the scope's active labels are renumbered in the move's revision. This also covers
    the first move in a scope created online, where no label has a key yet.
  - A field change bumps every task showing the label in the same revision.
- **Outcomes.**
  - A taken ID or name is `already-exists`. Names are unique per owner across every scope,
    ignoring case and width.
  - A field changed elsewhere is `changed-field`, naming the field.
  - An archived List is `changed-field` on `listId`.
  - A missing List, including another owner's, is `rejected/invalid`.
  - A full scope is `rejected/invalid`, through the new `limit-reached` catalog conflict.
  - A label the owner does not have, including another owner's, is `rejected/not-found`. A
    removed one is a `deleted` conflict, and its ID is never accepted again.
- **Replica.**
  - `planner-replica/label-folds.ts` folds a queued change over the stored label. It computes the
    normalized name the way the server does.
  - A List-scoped `label-create` references its List, so it is held behind that List's create
    while the create needs attention, and so is every later change of the label.
- **Worker size.** The label kinds and folds add 1,151 bytes raw and 248 gzip to the Background
  Sync worker. It is now 408,274 bytes raw and 116,898 gzip, of 409,600 and 117,760.
- **Label folds stay in the worker.** The budget rule in [PWA](./pwa.md) ("Code the drain does
  not need") keeps out of the worker what no drain path reaches. That covers the label schemas,
  but not the folds. The drain folds each applied change into its stored label. It syncs with
  `uploadsOnly` and does not pull after its last upload, so without the fold:
  - a label it created would be missing until a tab pulls;
  - one it edited would show its old state until a tab pulls.

  A later family keeps its folds in the worker for the same reason, and trims only the schemas
  and Review code.

- **Tests.**
  - `packages/db/tests/task-label-catalog.integration.test.ts` covers:
    - creates, and taken IDs and names;
    - removed IDs;
    - another owner's label or List as scope, anchor, or target;
    - missing and archived Lists;
    - the limit;
    - compare-and-set, and task version bumps;
    - midpoint moves and renumbering.
  - `sync-label-mutations.integration.test.ts` covers the same rules through `/api/sync`,
    including the gate.
  - `mcp-postgres.integration.test.ts` covers a removed ID and owner isolation through MCP.
  - `planner-sync-server/entities-labels.test.ts` covers the handlers and outcome mapping.
  - `planner-replica-label-folds.test.ts` covers the folds.
  - `planner-replica-label-dependencies.test.ts` covers the dependency rule.

## The calendar range cache outside the Background Sync worker (Track B, B2 preparation)

Added on 2026-12-13 to make room in the Background Sync worker for Track B's
label folds (ADR 0057, "Code the drain does not need"). Behaviour does not
change.

- **Page only.** `cacheCalendarEventRange`, `loadCalendarEventRange`, and
  `reconcileCalendarProjectionEpoch` now live on `PlannerPageReplica`
  (`page-replica.ts`), with their initialization guard, moved verbatim.
  - Their only callers are pages. `use-planner-calendar` caches and reads
    ranges through Planner's tab replica, which the page factory builds.
  - The drain runs `uploadsOnly` and never touches a calendar range.
- **The base replica refuses them.** It keeps the same signatures, so callers
  and their types are unchanged. On the drain's replica each call throws "This
  replica does not cache calendar events."
- **Purges stay shared.** The base keeps the calendar purge listeners and the
  cross-tab purge message.
- **Imports.** `replica-base.ts` no longer imports `calendar-events-client.ts`
  or `calendar-cache.ts`. `storage.ts` imports only a type from it.
- **Worker size.** On `main` with B2a, the worker drops from 408,274 to 402,841
  bytes raw, and from 116,901 to 115,232 gzip, of 409,600 and 117,760.
- **Tests.**
  - `service-worker.test.ts` asserts that the worker bundles `replica-base.ts`,
    and not `calendar-events-client.ts` or `page-replica.ts`.
  - `planner-replica-calendar-page-only.test.ts` checks that the drain's
    replica refuses each call and a page's serves it.

## Files on the device: the Files view, stored files offline, and "N files" (ADR 0056)

While the server serves the `attachment` entity kind, task details and the Files view list the
files the device stores when offline. Unserved, both are the server-only views they were before,
and nothing reads the `attachments` store.

- **Reader.** `readTaskFilesOnDevice` in `task-commands/attachments.ts` reads `attachments`,
  `outbox`, `tasks`, and `trashedTasks` with the meta record in one transaction through
  `attachmentFiles().read`. It answers null unless `entityKindServed(meta, "attachment")`.
  - Sync commits an acknowledgement and the entity rows it pulled in one transaction, so a file
    being acknowledged is either queued or stored, never missing and never both.
  - With `queued`, while `add-attachment` is queueable, it folds the outbox in sequence order: a
    queued add lists its file, and a queued removal hides one. Task details reads the stored rows
    alone and folds the queue itself from the snapshot, which keeps Undo synchronous.
  - Each file carries its task: from the `tasks` row; otherwise, as trashed, from the
    `trashed-task` row while that kind is served, or from the row's last synced task when a
    `delete` is queued; otherwise none. The snapshot holds every task outside Trash, so a file
    without a task belongs to one in Trash.
  - It sorts newest first, by `createdAt` and then `id`, as the server's list does.
- **Hook.** `useTaskFilesOnDevice` subscribes only while enabled and while the advertisement
  lists `attachment`, so an unserved page has no new re-render. It reads again when a sync starts
  or ends, when staleness, the advertisement, or the queue changes, and keeps the previous list
  while a read runs or when a read finds the same files. A failed read answers as unserved.
- **The Files view.** Offline, while the kind is served, it lists from the device and filters
  and pages locally with the server's rules: `image/` types are photos, search matches the file
  name or task title case-insensitively, and pages hold 50. Online it keeps the server's list,
  because it names a file's task in Trash while `trashed-task` is off. While `add-attachment` is
  advertised, it lists this device's queued files first, from `queuedTaskAttachments` without a
  task, and hides files with a queued removal. A change that leaves the queue makes the view load
  the server's list again; the change keeps showing until a load that started after it settles.
  This is computed while rendering, as in task details. A load that started before the change is
  superseded: whichever order the two answer in, its list is ignored. Only a departure supersedes
  a load, so without the advertisement every load answers as before.
- **Task details.** Offline it lists the stored rows, `storedTaskAttachmentItem` with state
  `stored`, and counts them in the 20-file check. Removing a saved or stored file now also needs
  `remove-attachment` to be advertised, because it has its own switch and `append` refuses a
  closed kind. A control that needs a connection stays focusable with `aria-describedby`.
- **"N files".** `unsyncedFileCounts(snapshot)` counts queued `add-attachment` records as
  `pending`, and adds refused adds in Review for `unsynced`. The offline notice reads "Offline ·
  3 changes and 2 files saved on this device". The sign-out question in Planner and Tasks reads
  "3 planner changes and 2 files have not reached the server". With no files, both read as
  before. The counts come from the page's snapshot, so `session.ts` and the worker are untouched.
- **Not here.** Opening a queued file waits for Review's **Save file**, which downloads the
  device's copy rather than rendering it in the app's origin. Settings' sign-out warning still
  counts captures only.
- **Worker size:** unchanged by this change: 402,841 raw and 115,232 gzip, measured against
  `main` at 7fa7e30b.
- **Tests.**
  - `planner-replica-attachment-files.test.ts` covers the reader and the counts over a real
    replica.
  - `task-files-view-device.test.tsx` covers the Files view's device list, its filter and
    paging, the described Download, the unserved view, and the online fold. It also covers the
    reload after a queued file is sent, without the file leaving the list in any commit; an
    older load answering first or last; and a refused file leaving once the list arrives.
  - `use-task-files-on-device.test.tsx` covers the hook: no read and no re-render while
    unadvertised or disabled, equal answers kept, and a failed read answering as unserved.
  - `task-inspector-attachment-files.test.tsx` covers details offline: the stored list, the
    described Download, a queued removal with Undo, Remove and Add files described while their
    kinds are off, the 20-file count, the online list, and the unserved inspector.
  - `planner-sync-notice.test.tsx` and `planner-sign-out-dialog.test.tsx` cover the wording.

## Review's file step and the retried-upload sweep (ADR 0056)

The last commands step: a refused file reaches Review, Review offers **Save file** and **Upload
again** where they help, and a daily sweep deletes the extra objects retried uploads leave.

- **A refused upload joins Review.** `moveRefusedAttachmentAdd` (in `attachment-blobs.ts`) moves
  the file's queued add to `conflicts` as `rejected`, with sync's reason (`not-found`,
  `read-only`, or `invalid`), its task's title and rows, and the refusal time. The transfer calls
  it in the transaction that marks the file. `reconcileAttachmentFiles` calls it for a file an
  earlier build marked and left queued. The file stays, because a conflict refers to it.
- **Review's read.** `readAttachmentReview` reads, in one transaction, this device's copy of each
  file Review lists, and how many files the server's rows show per task while the `attachment`
  kind is served. `useAttachmentReview` runs it while Review is open and lists an
  `add-attachment`, and again when those conflicts change. Planner passes the answer to
  `PlannerSyncConflictDialog` as `attachmentReview`.
- **Review's wording and actions.** `attachmentConflictReview` follows the group review in the
  dialog's summary and Retry chains, so it applies only to attachment kinds.
  - **Upload again** is the add's Retry label. It needs the file, the task on this device, and
    write access. It is not offered for `not-found`, a task the server's rows show at 20 files, or
    a `conflict`.
  - **Save file** (`saveDeviceAttachmentFile`) downloads the copy, retyped as
    `application/octet-stream`, through a `download` link. Its object URL is revoked after
    `SAVED_FILE_URL_LIFETIME_MS` (40 seconds).
- **Settings' sign-out warning** adds `fileCount` from `unsyncedFileCounts(...).unsynced`,
  reported by route Quick Add. When the warning opens is unchanged.
- **The Files search** escapes `%`, `_`, and `\` with `likeLiteral` before `ilike`, on file names
  and task titles.
- **The retried-upload sweep.**
  - The token route counts each token in `task_attachment_uploads` (migration 0063) before
    returning it.
  - The daily `purge-task-attachments` cron runs `sweepRetriedTaskAttachmentUploads(50)` after
    the cleanup queue. It works on prefixes whose last token is over an hour old.
  - A prefix issued one token before its attachment was recorded is forgotten in one statement.
  - Others whose attachment is recorded are listed, and every object but the recorded one is
    deleted. A deleted account's are deleted whole.
  - It fails safe. If the listing lacks the recorded pathname exactly, nothing under the prefix is
    deleted, the prefix counts as `unmatched`, and it is forgotten.
  - A prefix whose add is not recorded yet waits.
  - The response adds content-free counts under `retriedUploads`.
- **Worker size:** unchanged and byte-identical: 402,841 raw and 115,232 gzip, with the same
  SHA-256 as the branch with this change swapped out. The worker never imports Review, the
  transfer, or the sweep.
- **Tests.**
  - `planner-replica-attachment-upload.test.ts` covers each refusal moving its add to Review and a
    marked file moving on the next run.
  - `planner-sync-conflict-dialog-attachments.test.tsx` covers every outcome's wording and buttons,
    Upload again, Save file, a failed save, and a card before the device's read answers.
  - `use-attachment-review.test.tsx` covers the hook. `planner-replica-attachment-files.test.ts`
    covers the read.
  - `offline-sign-out.test.ts` and `route-quick-add-attachments.test.tsx` cover Settings' wording
    and the reported count.
  - `like-literal.test.ts` and `task-attachments.integration.test.ts` cover the search escape and
    the ledger.
  - `task-attachment-upload-sweep.test.ts`, the token route test, and the cron route test cover
    the sweep.

## Sweep hardening and Settings' file count (ADR 0056)

The retried-upload sweep re-reads each prefix before every delete and also clears removed
attachments' prefixes. Settings' sign-out warning counts files whether or not `add-attachment` is
advertised.

- **Re-read before each delete.** `createTaskAttachmentUploadRepository().recheck` reads the
  prefix's token count and recorded pathname again. The sweep deletes only while both match its
  listing. Otherwise it stops for that prefix, counts it as `changed`, and leaves its ledger row
  for the next run. This closes the window where a token is issued, or the same attachment ID is
  recorded again, during a run.
- **Removed attachments.** `listDue` also lists a prefix whose attachment has no row but has an
  `attachment` `delete` entity change, which every removal records (directly or with its task).
  Sync retention keeps an entity's latest change. Its `keep` is null, so the sweep deletes every
  object under it and forgets the row. Before, such a row waited for the owner's lifetime. A
  prefix whose attachment was never recorded still waits.
- **Settings' file count.** `useCaptureFiles` counts `unsyncedFileCounts(...).unsynced` whenever
  offline capture is on, no longer gated on the `add-attachment` advertisement, as Planner's
  notice and sign-out already were. A file queued before the kind was turned off is still named.
  Whether a capture keeps its files still follows the advertisement.
- **Tests.**
  - `task-attachment-upload-sweep.test.ts` covers the re-read before each delete, and a prefix
    that changes during a run in each way: a new token, a recording, a forgotten row, and a
    deleted account.
  - `task-attachments.integration.test.ts` covers listing removed prefixes, directly and with
    the task, and `recheck` over PostgreSQL.
  - `use-capture-files.test.tsx` covers the count after the advertisement is withdrawn.

## The card's preview from this device's queue (ADR 0056)

A card's preview image follows this device's queued attachment changes, as the server picks it:
the task's oldest image.

- **Projection.** `applyMutation` in `task-materialization.ts`:
  - An `add-attachment` of an `image/` type becomes the task's `attachmentPreview` when the task
    has none. A queued file is newer than every stored one, so an existing preview stays.
  - A `remove-attachment` of the preview clears it. Which image comes next is the server's to
    say, so the card shows none until the server's row arrives.
- **A change that leaves the queue without reaching the server.** The task's row is rebuilt from
  its server row and what is left in the queue (`rebuildRowAfterAttachmentChange`). The rebuild
  replaces the task-rows stamp, as every row write does. This covers:
  - **Cancel and Undo in details.** `cancelUnsentAttachmentChange` cancels a file never sent, or
    undoes a queued removal. Its write runs in the projection queue with the row's reread
    (`reloadRows`) queued right behind it, so this tab never publishes a reread of the queue alone
    in between. With a channel between tabs, a refresh rereads only the queue. It names the row
    to other tabs, with its step.
  - **A refused upload moved to Review.** `moveRefusedAttachmentAdd` rebuilds the row in the
    transfer's own write. A page wraps its transfer (`rereadRowsAfter`): when a run changes the
    task-rows key, the tab rereads every row and tells other tabs to. Refusals are rare.

    Until the run ends, which can be up to two minutes while other files upload, a tab's row can
    still name the refused file as the preview after a command has reread the queue without it.
    The file is in Review then, so the card (below) does not ask the server for it.

  - **Discard from Review.** A page's replica overrides `resolveConflict` for an
    `add-attachment` discard (`PlannerPageReplica`). It is the base's discard, but the write runs
    in the projection queue with the task's row reread right behind it, then names the row to
    other tabs. A refused file discarded during the run is then in neither the queue nor Review,
    so this tab's row must not still name it as the preview. The override is page code: the
    worker never resolves conflicts, and its bundle is unchanged.
  - **Other tabs.** Each rereads a named row when the change notice arrives. A tab can reread the
    queue between another tab's write and that notice: for its own command, or for a notice
    naming other tasks. If a cancelled or discarded image was the preview, that tab's card can
    then request its thumbnail once and fall back to the image tile.

    Closing this would need every queue reread to also reread the rows of changes that left the
    queue or Review. That is a change to `replica-base.ts`, outside Track E.

  - **A server refusal of a sent change** rebuilds the row as for any kind.
- **The card.**
  - **Which previews the server does not have.** The app's `TaskCard` wrapper
    (`components/task-card.tsx`) reads `unsyncedFileIds` from the replica:
    `TaskThumbnailCacheProvider` holds one subscription for every card. These are the queued adds
    and the refused adds in Review, the same files `unsyncedFileCounts` counts. A refused add
    moves from the queue to Review in one transaction, and a snapshot reads both together, so the
    refusal never drops a file out of the list while a row may still name it.
  - **The device's copy.** Such a preview shows the file through an object URL
    (`useLocalAttachmentPreviews`). The card is told to show only cached thumbnails, so it
    requests none.
  - **After acknowledgement.** The URL is revoked once the server acknowledges the add or the
    file leaves Review, and on unmount. After an acknowledgement the card loads the server's
    thumbnail and caches it, as before.
  - **No file on the device.** The card shows its image tile, with no request.
- **Worker size:** the projection adds 252 bytes raw and 58 gzip, to 404,788 and 116,071 of
  409,600 and 117,760 (measured with saved views on main). The row rebuilds and rereads, the
  transfer wrapper, Discard's override, and the card are page code.
- **Tests.**
  - `planner-replica-attachment-preview.test.ts` covers:
    - the projection's rules;
    - a file queued in details;
    - cancel, Undo, and a refusal into Review, each leaving the server's preview;
    - with a channel between two tabs: cancel, Undo, and the upload route's refusal through the
      leader's sync, each reread in both tabs;
    - a refusal while another file's upload is still running: the other tab's row still names the
      refused file after a queue reread, and `unsyncedFileIds` still holds it;
    - a Discard of that refused file during the run: no snapshot in either tab names it as the
      preview once it has left Review, and both rows drop it.
  - `task-card.test.tsx` covers:
    - the device's copy, with no thumbnail request until the add is acknowledged, or while the
      refused add is in Review;
    - revocation then, and on unmount;
    - a file missing from the device, a stored preview, and a removed one.

## Label Retry and label moves that renumber their scope (Track B, B2c)

Added on 2026-12-13 for Track B of the
[offline coverage plan](./local-first-offline-coverage-plan.md) (ADR 0055), with
the [UX amendment](./research/offline-catalog-and-trash-ux.md#amendment-2026-12-13-retry-for-label-changes).
Every label kind is still off.

- **A move that renumbers its scope.** The server renumbers a scope's active
  labels in a move's revision when one of them has no key, or when no integer
  midpoint fits between the new neighbours' keys. Every label created online
  has no key, so a scope's first reorder always renumbers it. This device now
  does the same.
  - Entity folds can change a mutation's siblings: a kind's mutation kind may
    register an `EntitySiblingFold` in `ENTITY_SIBLING_FOLDS`. It reads every
    entity of the kind before the mutation and returns the entities it
    changes. Its result replaces the addressed entity's own fold.
  - `label-move` keys the whole scope in its new order whenever
    `labelMoveSortKeys` renumbers it: when one of its active labels has no key,
    or when the new neighbours' keys are adjacent. The moved label takes its key
    from the same renumbering. A move that takes an integer midpoint changes
    only the moved label.
  - The projected view applies it to queued moves. A sibling keeps its own
    `pending` state.
  - A settled move writes the renumbered siblings as of the move's revision,
    since the server records them in that revision (ADR 0055 D2). A sibling
    already stored at that revision or later stays, and the server's change at
    that revision replaces the others.
- **Order helpers.** `planner-sync-protocol/anchored-order.ts` holds the
  device's copy of the server's anchored ordering:
  - `anchoredIndex`, which the List commands and List Retry each had a copy of;
  - the List order and provisional List key, unchanged;
  - the label order, the label move keys (integer midpoint, else renumbering),
    and the server's label name normalization.
- **Retry.** `planLabelRetry` (`planner-sync-protocol/label-retry.ts`) rebuilds a
  `label-update`, `label-move`, or `label-set-archived` over the projected labels
  and Lists.
  - The replica's rebuilder and Review run the same plan.
  - It refuses a removed or unsynced label, a List-scoped label whose List is
    archived or gone, and a rename to a name another label has.
  - A `label-create` has no rebuilder.
- **Review.** `conflictReferenceCatalog` also reads the projected labels. A
  label conflict uses label wording, and a `label-create` is titled by the name
  it sets.
- **Worker size.** The scope fold and the order helpers it uses add 1,650 bytes
  raw and 687 gzip. The label order mirrors the server's comparator exactly,
  which keeps that small. With the calendar range cache out of the worker, it
  is 404,491 bytes raw and 115,919 gzip, of 409,600 and 117,760. The label Retry plan and Review stay out of it, as
  `conflict-retry.ts` does.
- **Tests.**
  - `planner-replica-label-move-scope.test.ts` covers the scope fold, queued
    and settled.
  - `planner-sync-protocol/anchored-order.test.ts` covers the shared helpers.
  - `planner-sync-protocol/label-retry.test.ts` covers the plan.
  - `planner-replica-label-retry.test.ts` covers Retry in the replica.
  - `planner-sync-conflict-dialog-labels.test.tsx` covers Review.

## Trash on the device: local cancel and the Trash view (Track B, B4a)

ADR 0055, "Task restore". The UX brief is the B4 amendment in
`docs/research/offline-catalog-and-trash-ux.md`.

- **Local cancel.** `cancelUnsentDelete` moved from the sync engine to
  `PlannerPageReplica`. Only pages call it, and `task-commands/trash.ts`
  (`restoreUnsentTrash`) is its one entry for Planner's and Tasks' Undo and
  for Tasks' Restore. It needs no switch, because nothing reaches the server.
  - It removes a task's queued `delete`, when that is the task's latest
    queued change, and rebuilds the row from its last synced task with the
    rest of its queue. A task the server has never returned to this device,
    such as one created here, has no stored row once it is in Trash; its
    queue alone rebuilds it.
  - It runs under the sync lock. Every tab syncs under that lock, and so does
    the Background Sync drain (ADR 0057) for its whole run. While a sync holds
    it, the cancel waits, up to `UNSENT_DELETE_LOCK_WAIT_MS` (10 seconds, the
    drain's per-request timeout), then decides: a `delete` that sync sent is
    settled or has a delivery attempt, so it is left. When the wait runs out,
    the `delete` is left too. So Undo never races an upload of the `delete`.
  - A `delete` with a delivery attempt may have reached the server, so it is
    left too. Without Web Locks, it cancels only while offline with no sync
    running.
  - When it leaves the `delete`, or its write fails, the caller restores
    through the server as before.
- **The Trash view's device list.** `PlannerPageReplica.readTrash`, read by
  `useDeviceTrash`, is null unless `trashed-task` is served: advertised, not
  stale, and its first snapshot complete.
  - It lists the stored `trashed-task` rows, plus each task whose latest
    queued change is its `delete`, as it was before that move. Newest first,
    by `trashedAt` or the queued `delete`'s time, then by ID, as the server's
    Trash query orders.
  - While it answers, Tasks' Trash view reads nothing from the server.
    Opening Trash, and a refresh after Delete permanently, sync instead.
  - Offline, Restore stays available for a task whose Move to Trash is
    queued here. A Restore or Delete permanently that only the connection
    disables stays focusable, described by a note above the list.
- **Reading a trashed task in a write.** `readTrashedTask(write, taskId)` in
  `page-replica.ts` returns a stored `trashed-task` row and its revision. It
  returns null while the kind is not served, and for a task trashed only by a
  `delete` queued here. It reads through the write's `meta` and
  `readStoredTrashedTask`, the only store a write exposes, and only to read
  one row; the write's tables stay private. The write transaction now covers
  `trashedTasks`.
- **Worker size.** Moving the local cancel out took 1,539 bytes raw and 377
  gzip off the worker. The worker is 403,052 bytes raw and 115,576 gzip, of
  409,600 and 117,760; the one-row Trash read costs 79 raw and 21 gzip. Dropping `task-operations.ts`'s import of
  `entity-projection.ts` moves five entity modules later in the bundle, which
  costs about 170 bytes of gzip; in the same order, the Trash read's move
  saves 179 raw and 61 gzip. A metafile assertion keeps `page-replica.ts`,
  `task-commands/trash.ts`, and `use-device-trash.ts` out, and the source
  check keeps out `cancelUnsentDelete`, `readTrash`, and `getTrashed`.
- **Undo's progress.** While Undo waits, for a sync or the server, Planner
  and Tasks show a "Restoring …" notice and announce it, after
  `RESTORE_PROGRESS_DELAY_MS` (300 ms) so a fast Undo shows nothing
  (`withRestoreProgress` in `task-commands/trash.ts`). Planner runs one Undo
  at a time: a second one keeps its own Undo and says "Still restoring …. Try
  Undo again when it finishes."
- **Tests.**
  - `planner-replica-trash.test.ts` covers local cancel, before and after a
    delivery attempt, waiting for another tab's sync, a wait that runs out,
    and waiting for a Background Sync drain that sends the `delete`. It also
    covers the device's Trash and `readTrashedTask`.
  - `tasks-client-trash.test.tsx` covers offline Undo, the server read while
    `trashed-task` is off, the device's Trash offline with focus and
    description of the controls that need a connection, its search, and a
    sync instead of a read on open. `planner-client-trash.test.tsx` covers
    Planner's offline Undo.

## Restore on the device: the `restore` kind (Track B, B4b1)

ADR 0055, "Task restore". The UX brief is the B4b1 amendment in
`docs/research/offline-catalog-and-trash-ux.md`.

- **The kind.** `restore` is a task kind with its own `restore` schema
  family, after every earlier family. It carries the task's stored
  `trashed-task` revision as `baseRevision` and that row's task as `task`. Its
  gate is `entitySyncMutationGate("trashed-task")`, so it queues only while
  `trashed-task` and `restore` are both advertised. Its switch is
  `UREDAN_SYNC_MUTATION_KINDS=restore`, listed in `SYNC_MUTATION_SWITCH_KINDS`
  after the attachment kinds, in registry order.
- **The fold.** A queued `restore` makes the row active from its snapshot.
  When the row already holds a task (the server returned it, restored
  elsewhere), the server's task wins. An applied `restore` settles
  `serverTask` the same way until the pull.
- **The server.** The handler targets `active-task`: an active task is a
  no-op at its revision. A missing one goes to `whenMissing`, which restores a
  task in Trash through `tasks.restore` at the version it reads, refuses a
  base above that task's revision as `invalid`, and otherwise leaves the
  shared answer (`deleted` after a recorded deletion, else `not-found`). Its
  receipt uses the legacy `patch` hash.
- **The command.** `restoreOnDevice` (`task-commands/trash.ts`) runs the
  local cancel, then `queueRestore`, which appends `restore` inside a replica
  write. It reads the stored row with `readTrashedTask`. It skips a task this
  device shows as active, one it does not hold in Trash, and a recurring one.
  A failed write reports `failed`; a kind closed under the write reports
  `server`.
- **The device's Trash** leaves out tasks this device shows as active.
- **Local cancel** rebuilds a task with no stored row from its queue.
- **Review.** `restore`'s `CONFLICT_RETRY_REBUILDERS` entry answers
  `unavailable`, so Retry keeps the conflict, and Review offers only Discard,
  with copy for a task deleted forever. A `changed-field` answer comes only
  from a closed recurring occurrence, which this device never queues, so it
  keeps the general wording. B4b2 puts
  its rebuild in that entry. `CONFLICT_DISCARD_ONLY_KINDS` stays the
  checklist family's list.
- **Worker size.** The schema and fold add 292 bytes raw and 125 gzip, for
  403,344 and 115,701 of 409,600 and 117,760. The command and the Trash read
  stay out of the worker (metafile assertion).

## Restore as new task (Track B, B4b2)

ADR 0055, "Task restore". The UX brief is the B4b2 amendment in
`docs/research/offline-catalog-and-trash-ux.md`.

- **The rebuild.** `restore`'s `CONFLICT_RETRY_REBUILDERS` entry is
  `retryRestoreAsNewTask` (`planner-replica/conflict-retry.ts`). It answers
  `unavailable`, keeping the conflict, while this device cannot tell the task
  is gone: `trashed-task` is not served, or its stored Trash still holds the
  task. Otherwise, in one replica write, it answers `unchanged` when the task
  or its copy is already here, and else queues a `create` of the copy, then
  `assign-list`, `set-labels`, and `set-completion` as the snapshot needs.
  These are core kinds, so the copy queues with no switch.
- **The List and labels.** The rebuild reads the projected Lists and labels
  (`listRetryLists`, `labelRetryLabels`, as Review does) and re-applies only
  the task's List while it is active, and its global labels that are active
  (`restoredCopy`). An archived or removed one would conflict on the copy, a
  List label never travels in `set-labels`, and an unserved kind cannot be
  confirmed, so all of these are left out.
- **The copy** (`planner-sync-protocol/restore-retry.ts`): its fields come
  from the conflict's snapshot (`restoredCopy`). Its ID is a version 8 UUID
  from SHA-256 of the restore's mutation ID (`restoredCopyTaskId`). Retry
  deletes the conflict after the rebuild's write, not inside it, so a page
  that stops between them, or a second tab, retries the same conflict; the
  derived ID makes that retry `unchanged` instead of a second copy.
- **Left out:** files, checklist items, the List and labels above, reminder,
  and source link (`restoredCopyOmissions`), which Review's sentence names,
  the List and labels by name once Review has read them; also status, order,
  and the completion time.
- **Review** shows the Retry as **Restore as new task** for a `deleted`
  restore conflict with write access, and stays open after it with a focused
  status line: "Restored “Title” as a new task.", or "“Title” is already back
  in your tasks." when `currentTask` shows the original active again. Every
  other restore conflict stays Discard-only.
- **Known limit (B4c, deferred).** Files can't be added on this device to a
  task moved to Trash here until that Move to Trash syncs.
- **Worker size.** None: the rebuild runs only in a page; a metafile
  assertion keeps `restore-retry.ts` out of the worker.

## Saved-view kinds, edits, and Retry (Track B, B3)

Added on 2026-12-14 for Track B of the
[offline coverage plan](./local-first-offline-coverage-plan.md) (ADR 0055).
Tasks' saved-view edits save on the device, as List and label edits do. The
UX decision is the
[offline catalog amendment for saved views](./research/offline-catalog-and-trash-ux.md#amendment-2026-12-14-saved-view-edits-and-their-retry-b3).
Every kind stays off until its turn-on change.

- **Kinds.** `saved-view-create`, `saved-view-update`, `saved-view-move`, and
  `saved-view-set-archived`, in the `savedViews` family of both registries.
  Each is gated by the `saved-view` entity kind and by its own kind in
  `UREDAN_SYNC_MUTATION_KINDS`.
- **Wire shape.**
  - `saved-view-create` carries `{ name, definition, sortKey }`. The key is
    the browser's provisional one, after the last active view.
  - `saved-view-update` carries `values` and `expected` for `name` and
    `definition`.
  - `saved-view-move` carries the anchors, the provisional key, and the
    previous key.
  - `saved-view-set-archived` carries the attempted and previous state.
  - The protocol takes a definition as a record. The server validates it.
- **Capabilities.**
  - A create, update, or move calls the new `saved_views.apply_v2`. MCP
    exposes it as `saved_views_apply_v2`, with scope `tasks:write`.
  - An archive or restore calls v1 `saved_views.apply` at the view's current
    version. A state the view already has is applied without a write.
  - The v1 contract does not change.
- **Server rules.**
  - A create places the view after the last active view.
  - A move places the view among the views in its own archive state, at the
    anchors' midpoint. Keys are fractional, as for Lists.
  - Definitions compare by content: key order does not matter.
- **Outcomes.**
  - A taken ID or name is `already-exists`. Names are unique per owner,
    archived views included, ignoring case and width.
  - A field changed elsewhere is `changed-field`, naming the field.
  - A definition naming a List or label the owner does not have is
    `rejected/invalid`, through the `reference-missing` catalog conflict.
  - A 101st view is `rejected/invalid`, through `limit-reached`.
  - A view the owner does not have, including another owner's, is
    `rejected/not-found`.
- **Replica.**
  - `planner-replica/saved-view-folds.ts` folds queued changes over the stored
    view. A fold never invents a view that an edit addresses.
  - A create or definition update references the Lists and labels its `list`
    and `label` filters name (`definitionReferences`). It is held behind the
    create of one of those while that create needs attention.
- **Tasks** (`task-commands/saved-view-catalog.ts`).
  - Edits save on the device only while all four kinds are advertised and the
    replica holds the saved-view snapshot. Tasks then shows the replica's
    views, through `createCatalogSavedViewOverlay`.
  - **Move up** and **Move down** become one anchored move.
  - A change the server would refuse saves nothing and shows the server's
    words.
  - Otherwise every control keeps its request.
- **Retry** (`planner-sync-protocol/saved-view-retry.ts`). Review and the
  rebuilder both run `planSavedViewRetry` over the projected views:
  - an update resends the same values, expecting the current ones;
  - a move resends the same neighbours;
  - an archive or restore resends the same state;
  - a change already applied clears;
  - a name another view has is Discard only;
  - a create is never retried.
- **Worker size.** The kinds, folds, and definition references add 1,192
  bytes raw and 312 gzip. The worker is now 404,536 bytes raw and 116,013
  gzip, of 409,600 and 117,760.
  - The folds stay in the worker, for the reason given under "Label sync
    kinds".
  - A metafile assertion keeps the schemas, the Retry plan, Review, and the
    Tasks commands out.
- **Tests.**
  - `sync-saved-view-mutations.integration.test.ts` covers every rule above
    through `/api/sync` against PostgreSQL, including the gate.
  - `mcp-postgres.integration.test.ts` covers the same outcomes through MCP.
  - `entities-saved-views.test.ts` covers the handlers.
  - `planner-replica-saved-view-folds.test.ts` covers the folds and the
    dependency rule.
  - `saved-view-retry.test.ts` covers the plan and the rebuilder.
  - `saved-view-catalog.test.ts` covers the commands against the replica.
  - `planner-sync-conflict-dialog-saved-views.test.tsx` covers Review.
  - `tasks-client-saved-view-edits.test.tsx` covers Tasks offline and
    online.

## Changes behind an entity create the server did not create (Track B, before B3b)

- **Before.** The server held a request's later changes only behind a create
  it left unsettled, for example behind a closed gate. A List, label, or
  saved-view create answered with a conflict or a rejection counted as
  settled. A device uploads a create and the changes that name it in one
  request, so each of those changes settled on its own against an entity that
  does not exist:
  - a label choice (`set-labels`, `set-list-labels`) became a `deleted`
    conflict on `labels`, as if the label had been removed elsewhere;
  - a saved view naming it was `rejected/invalid`;
  - a move into a List whose create conflicted on a taken ID filed the task
    into the owner's other List with that ID.

  Only changes uploaded after the device stored the create's conflict waited
  behind it.

- **Now** (`syncPlanner` in `planner-sync-server.ts`).
  - Once an entity create (`isEntityCreate`: `list-create`, `label-create`,
    `saved-view-create`) is answered `conflict` or `rejected`, its entity key
    is unsettled for the rest of the request. A replay of such a receipt
    counts too.
  - Later changes in the request that write or reference the entity are left
    unsettled, with no result and no receipt. So are later changes of any
    record a held change writes, such as a held task's later title edit, so
    none overtakes a held one.
  - An `applied` or `duplicate` create settled its entity. No create of an
    existing entity is an applied no-op: the same ID is `already-exists`, and
    a resend whose receipt expired is `rejected/invalid` (the receipt
    horizon).
  - A task `create` is not an entity create, so its conflict holds nothing,
    as before. Core kinds wait only after a held change of the same task.
- **One mapping.** `referencedEntityKeys` and `isEntityCreate` now live in
  `planner-sync-protocol/gates.ts`, beside the record keys, and the client's
  `entity-dependencies.ts` re-exports them. The server's own copy skipped
  entity kinds; with the shared one, a List-scoped `label-create` and a saved
  view's `list` and `label` filters also wait behind an unsettled or
  gate-held List or label, as they already did on the device.
- **On the device.** A change with no result is the existing unsettled
  outcome: it stays queued, with no error, no backoff, and no message.
  - The device stores the create's conflict from the same response, and
    `heldOutboxRecords` holds the same changes behind it, so none is uploaded
    again in that sync. A second unsettled answer in one sync would have been
    the "need a newer server" error; the hold prevents it.
  - Review lists them under the create ("Waiting for this"), each "Waiting
    for a List or label that needs attention". Discarding the create sets them
    aside, where **Restore to queue** brings them back.
  - They have no receipt, so their next upload is a first attempt. A resend of
    the whole batch replays the create's conflict and holds them again.
- **Telemetry.** Unchanged. The route's `deferredMutationCount` counts them,
  as it counts every unsettled change.
- **Worker size.** +5 bytes raw and +20 gzip, from renamed identifiers only:
  404,541 and 116,033.
- **Tests.**
  - `sync-entity-create-dependents.integration.test.ts`, through `/api/sync`
    against PostgreSQL:
    - a taken label name, with a task's labels, its later edit, and a saved
      view, and the replay;
    - a List create on a taken ID, with a move;
    - a rejected List create, with a move, a List-scoped label, and a saved
      view;
    - an applied create, and its `duplicate` replay;
    - a task create's conflict, which holds nothing.
  - `planner-sync-server-entity-create-dependents.test.ts` covers each result
    status and a malformed `kind`.
  - `planner-replica-entity-mutations.test.ts` covers the device: no error,
    no resend, and the hold.

## Use existing and Rename for a taken name (Track B, B3b)

A label or saved-view create that the server answers `conflict/already-exists`
holds every queued change that names it (above). Review now offers two ways
to keep those changes instead of setting them aside. Both are page-only
writes in `page-replica.ts`, wired through `task-commands/taken-name.ts`; the
rules are in `planner-sync-protocol/entity-name-collision.ts`.

- **When.** Only when the projected catalog (stored rows with this device's
  queued changes) has another entity with the same normalized name. Label
  names are unique across all of an owner's labels, and saved-view names
  across all views, archived included.
  - **Use existing**: the match is on the server (`revision` not null),
    active, and, for a label, in the same scope. A task takes only labels of
    its own List, or labels outside any List when it has none.
  - **Rename only**: the match is archived, in another scope, or only queued
    on this device.
  - **Discard only**: no name match, so the create's identity is taken. A
    List create, whose name is not unique, always keeps Discard only.
- **Use existing** (`useExistingEntity`), in one transaction:
  - every held change that names the new label is rewritten in place: task
    labels and List labels (`labels` and `previousLabelIds`), and a saved
    view's `label` filter ids in a create or in both sides of an update. Each
    keeps its `mutationId`, `clientSequence`, and `sequenceKey`, so the
    changes release in their original order. In-place rewriting is safe
    because a held change never got a receipt: the server holds the same
    changes (#910) and the device stopped uploading them;
  - the new entity's own held edits (writes to its record) are set aside as
    `paused/set-aside` conflicts with their `queuedRecord`, so Restore to
    queue keeps them;
  - the create's conflict is deleted, and the rewritten task rows are rebuilt
    from the queue.
- **Rename** (`renameRefusedCreate`), in one transaction:
  - the create is queued again with the same entity ID and the new name, a
    new `mutationId`, and the next `clientSequence`. A new sequence matters:
    the refused one may be at or below the server's receipt horizon, which
    would reject it as `rejected/invalid`;
  - its `sequenceKey` is the last free key before the first held change
    (`renamedCreateOrderKey`), counting queued records and set-aside
    `queuedRecord`s as taken. It is not derived from the new sequence, so the
    create uploads ahead of every change that waits for it, including those
    another tab queued after the refusal. A stored conflict keeps no
    `sequenceKey`, so a second Rename finds a free key the same way;
  - a held rename of the new entity whose `expected.name` is the refused name
    now expects the new one, so it does not conflict with the create;
  - a name the server would refuse saves nothing (`TakenNameResolutionError`
    with `field: "name"`).
- **The sync lock.** A sync reads the outbox and the conflicts in two reads.
  Between them, a Use existing could release the waiting changes before
  their rewrite reached that sync, and the server would refuse them. Both
  writes therefore run under `syncLockName`, as Undo's local cancel does, and
  refuse after a 10-second wait or when the browser has no Web Locks.
- **No loop.** Each Rename is the owner's action. A renamed create refused
  again for its name offers the same choices; refused for its identity, it
  matches no name, so only Discard is left.
- **Worker size.** 0 bytes: 404,787 raw and 116,094 gzip on `main` and with
  the change. A metafile assertion keeps the rules and the commands out.
- **Tests.**
  - `entity-name-collision.test.ts`: the match rules, the rewrites, and the
    queue key.
  - `planner-replica-taken-name.test.ts`, the page replica against a scripted
    `/api/sync`: Use existing re-points a task's labels and a saved view's
    filter in place, sets aside the new label's rename, and syncs the rest in
    order; Rename queues ahead of the waiting changes, also after another
    tab queued more; refusals, the lock, no Web Locks, and saved views.
  - `planner-sync-conflict-dialog-taken-name.test.tsx`: the four offer cases
    and their wording, the "Set aside if you use" marks, Rename's field
    (focus, Enter, Cancel, invalid state, announcements), and read-only.
  - `sync-entity-create-taken-name.integration.test.ts`, through `/api/sync`
    against PostgreSQL: the re-pointed changes apply with the existing label;
    a renamed create applies as a new mutation, the refused one's receipt
    still answers only for itself, and the waiting changes apply.

## Use existing and Rename: two follow-ups (Track B, B3b)

- **A waiting split's copy.** `split-duration` carries the labels its copy
  takes on this device (`created.labels`). The server ignores them and copies
  the source's labels itself, so they only matter until the next pull. Use
  existing re-points them with the rest, so the copy shows the existing label
  at once instead of the refused one.
- **Set-aside positions stay taken.** Rename skips a `sequenceKey` that a
  set-aside change keeps in its `queuedRecord`. Restore to queue puts such a
  change back at that key, so it keeps its place after the renamed create.
  `planner-replica-taken-name.test.ts` covers both.

## Task order inside a List: the server (Track B, B5a)

`set-organization-order` moves one task between sibling anchors inside its
List (ADR 0055, "Ordering keys"). B5a ships the server, the capability, and
the MCP tool. It is behind its own default-off switch and no device queues it
yet; the device fold and the Tasks call site are B5b.

- **Wire.** `listId` (the List the client saw the task in), `beforeId`,
  `afterId`, a provisional `organizationSortKey`, the previous key and
  neighbours, and `plannerSlots`. The server reads none of the provisional or
  previous fields. `plannerSlots` is the device's Planner mirror (at most 500,
  unique task IDs, valid position keys). The server reads it only to derive
  gate record keys (`organizationOrderRecordKeys`), so while the switch is
  closed it holds later changes of those tasks as well as the moved one. See
  the 2026-12-14 amendment in ADR 0055.
- **Capability.** `tasks.move_in_list` v1, MCP tool `tasks_move_in_list`
  (`tasks:write`), browser entrypoint `POST /api/sync` kind
  `set-organization-order`. It is idempotent on `idempotencyKey` (the
  mutation ID through `/api/sync`) and checks the moved task's version only.
  The first answer lists every task it changed, the moved one first. The
  request names only the moved task, so a replay answers with that task's
  stored keys, as the other advanced replays read stored rows.
- **Errors.** The port reports a missing task or List as `NOT_FOUND` and a
  version or List conflict as `CONFLICT`, each with the repository error as
  its `cause`, so an MCP client never reads `INTERNAL` for them. The sync
  handler reads the cause to settle a missing List as `deleted`.
- **Order.** Under the owner lock, the List's active tasks (completed ones
  included) are read in List order. The task takes the midpoint of its
  anchors' current `task_organization.sort_key`. When no midpoint fits, the
  List is renumbered at 1024 steps. A completed task between two open-lane
  anchors keeps its key; the task lands between the anchors either way.
- **Planner mirror.** `plannerSlotsForListMove`: the List's tasks on the
  moved task's planned day trade the Planner positions they hold, in the new
  List order. A position is a `sort_key` and `position_key` pair and moves
  whole, so no key goes through a float. Above a sort key of about 9,007
  (2^53 / 10^12), a double cannot hold every 40-digit position key: deep
  midpoint keys would round onto, or past, a neighbour's. The List's tasks
  hold the same pairs before and after, so a task outside the List keeps its
  exact keys and its place among them. Positions sort as the server orders a
  day, by `sort_key` and then `position_key`. A task with no `position_key`
  yet takes the one sync reconciliation would give it. Only tasks whose pair
  changes are written. Other days and unplanned tasks are not touched.
- **One revision.** The move, a renumber, and the re-slotted day share one
  owner revision, so a device never sees half of it.
- **Conflicts.** The task no longer in `listId` is `changed-field` on
  `listId`, before any write. A List archived or removed is `deleted` on
  `listId`. Review offers Discard only (B5b adds its wording).
- **Unchanged.** `tasks.reorder_in_list` v1, its whole-set request,
  `reorderTasksWithPlannerDays`, and `plannerSortKeysForListOrder`. The
  whole-set mirror still writes only `sort_key`.
- **Worker size.** The schema is in the registry the worker validates with:
  406,011 raw and 116,382 gzip, from 404,787 and 116,094 on `main` (+1,224
  and +288).
- **Tests.**
  - `organization-order.test.ts` (protocol): the schema's bounds, the gate,
    and the record keys.
  - `task-list-move-planner-order.test.ts` (db): the pure mirror, including
    deep midpoint keys that a double cannot hold.
  - `handlers.test.ts`: canonical error mapping, and both conflicts.
  - `advanced-capabilities.test.ts` and the MCP `protocol.test.ts`: manifest
    parity, dispatch, and idempotency.
  - `mcp-postgres.integration.test.ts`: `tasks_move_in_list` against
    PostgreSQL: the move and its Planner slots, the replay, a stale version
    and a task outside the List as `CONFLICT`, and another owner's List as
    `NOT_FOUND`.
  - `sync-set-organization-order.integration.test.ts`, through `/api/sync`
    against PostgreSQL: the hold while gated, including a slot task's later
    change; a midpoint move and its replay; the day re-slotted; deep midpoint
    keys, with the tasks outside the List keeping their exact keys and their
    order as the server and a device sort the day; a completed
    task between open-lane anchors; a renumber in one revision and two
    concurrent moves under the owner lock; and both conflicts.

## Task order inside a List: the device (Track B, B5b)

The device side of `set-organization-order`. No kind is turned on: until the
B5 turn-on change, Tasks keeps the whole-set request. The UX amendment is
"moving a task within its List (B5b)" in
[offline catalog and Trash UX](./research/offline-catalog-and-trash-ux.md).

- **Command.** `task-commands/organization.ts`:
  - `listLaneMove` names the moved task's neighbours in its lane (open or
    completed tasks), before and after.
  - `moveTaskInListCommand` saves the move while the kind is advertised and
    the replica holds the task in that List. Otherwise it returns `online`,
    and so it does when the advertisement closed the kind before the write.
    A failed write throws.
- **Call site.** One branch at the top of `reorderListTask` in
  `tasks-client.tsx`. **Move up in List**, **Move down in List**, and drag all
  call it. On `online`, the existing whole-set request and its offline message
  run unchanged. Drag's online-only condition (Track G's) is unchanged.
- **Place and provisional key.** The replica's List tasks, in the server's
  order (List key, then creation, then ID), without the moved task.
  `anchoredIndex` places the task as the server will. `provisionalListSortKey`
  gives it a key between its new neighbours, so the List view, which sorts by
  List key, shows it there until the server's key arrives.
- **Planner mirror.** `listMovePlannerSlots` covers the List's tasks on the
  moved task's planned day that the replica holds. In the List's new order,
  they trade the `position_key`s they hold, each whole. The device orders a
  day by `position_key` alone, so the keys sort as strings. Only changed keys
  go into `plannerSlots`. If more change than one move may carry (500),
  `plannerSlots` is empty, and the server's answer brings the keys. An
  unplanned task carries no slots.
- **Effect.** `planner-replica/organization-order-effects.ts`, registered in
  `MULTI_ROW_MUTATION_EFFECTS`, replaces B5a's single-row case:
  - The moved task takes its provisional List key, and each slot's task its
    `position_key`.
  - A row whose task left the List, an unplanned row, and a missing row are
    left as the pull left them.
  - A replay over newer server rows keeps their other fields.
- **Review.** Discard only, with "This task moved to another List before its
  new order synced." for `changed-field`, and "This task's List was archived
  or removed before its new order synced." for `deleted`.
- **Known limits** (B5a's server mirror, and this device mirror):
  - **Exact duplicate pairs.** A task outside the List that holds exactly the
    same `sort_key` and `position_key` pair as a List task ties with it. The
    server and a device then order the two by `created_at` and ID, so a trade
    can flip that tie. Only legacy equal sort keys make such pairs. This is
    pre-existing, and it stays a documented limit.
  - **A missing `position_key` on the server.** A List task on that day with
    no `position_key` yet gets the one sync reconciliation would give it, and
    its version bumped, even when its position does not change. Harmless.
  - **Device coverage.** The device mirror covers only the List tasks this
    device holds. A task another device moved to another day before this move
    syncs shows at its traded position on its new day until the server's
    answer arrives.
- **Worker size.** The effect ships with the drain. The command and Review do
  not (metafile assertion in `service-worker.test.ts`). The worker is 406,431
  bytes raw and 116,529 gzipped, from 406,011 and 116,382 on `main` (+420 and
  +147, within B5b's cap of +700 and +250).
- **Tests.**
  - `task-commands/organization.test.ts`, against the real replica:
    - lane anchors and the traded keys;
    - the route while the kind is closed;
    - one queued move whose day trades exact deep-midpoint keys while tasks
      outside the List keep theirs;
    - an unplanned move;
    - a task the device does not hold in that List;
    - a kind closed before the write, and a failed save.
  - `planner-replica/organization-order-effects.test.ts`: the effect's rows,
    values, replay, and guards.
  - `planner-sync-conflict-dialog-list-move.test.tsx`: Discard only, and both
    messages.
  - `tasks-client-list-move.test.tsx`, the offline Tasks shell:
    - a move saves on the device and sends no request;
    - without the kind, today's offline message stays, and nothing is queued.

## Planner preferences: reads (Track B, B6)

ADR 0055 decision D4 replicates the three planning preferences for offline
reads only. B6 makes Planner and Tasks read them; editing stays in Settings,
online.

- **The read.** `useProjectedPlannerPreferences` (in `hooks/`) reads the
  `planner-preferences` row through `readProjectedEntities`. It reads again
  whenever `useProjectedCatalog` would, using the same key, now shared as
  `projectedEntityReadKey`. `plannerPreferenceValues`
  (`task-commands/planner-preferences.ts`) maps the row:
  - each null value takes the default the server's routes answer: 360 minutes
    of daily capacity, 540 to 1020 for working hours, and 5 minutes for the
    increment;
  - an increment other than 5, 10, 15, 30, or 60 takes 5, as Tasks already
    did for the server's answer;
  - no row means nothing was saved, so every value is a default.

  The result is null while the replica cannot answer: the kind is not
  advertised, the entity stores are stale, or the kind's first snapshot has
  not completed. A read that finds the same values keeps the earlier object,
  so the page does not render again.

- **Planner.** `usePlannerPreferences` takes the read as `projected`:
  - While it holds values, Planner uses them and requests none of the three
    preference routes.
  - While Planner waits for the replica (`waiting`), it sends nothing and
    reports nothing. The replica may still answer until
    `replicaStartupReady`, because before its start settles its snapshot has
    no advertisement, so the read key is null. It may also answer while a
    read for the current key runs.
  - The wait is bounded: `PLANNER_PREFERENCES_REPLICA_WAIT_MS`, 1,000 ms,
    counted from when the hook began waiting. A normal start settles in tens
    of milliseconds, and the longest wait it plans is the 300 ms projection
    probe. The timer runs only while the replica may still answer, so a
    normal start adds no render.
  - Once the replica cannot answer, or the wait runs out, it reads the routes
    as before, each once: daily capacity at once, and working hours with the
    increment when Plan or the timeline first opens. A failed route shows
    today's notice.
  - If the replica answers after that, its values win, and
    `onLoadErrorWithdrawn` clears a notice it reported (Planner clears
    `planner-notice` only while that notice is still the one shown).
  - The call moved below `usePlannerSession`, which provides the replica and
    `replicaStartupReady`.
- **Tasks.** A move to tomorrow uses the replica's working-hours start and
  increment while it holds them. Its background request is held while the
  replica holds them, or while Tasks waits for it, for at most the same
  second. Its startup signal is the offline store's `initialized`, or an
  error. Otherwise it uses the last values the
  server sent, or the defaults.
- **Known limit.** Settings saves to the server only and does not write the
  replica. So a change reaches Planner and Tasks with their next sync, in the
  same tab too. Until then they show the values stored before.
- **Review hardening (from #914).** `organizationOrderReview` now needs a
  conflict that both names `listId` and carries the task:
  - A task that is gone (in Trash or deleted forever) settles as `deleted`
    with no fields and no task, and keeps the general message.
  - "moved to another List" also needs the server's task to be in a List
    other than the move's. The handler's canonical `CONFLICT` (for example a
    full List, or an order changed elsewhere) also settles as `changed-field`
    on `listId`, with the task still in its List, and keeps the general field
    message.
  - A conflict on another field keeps the general field message.

  Review still offers Discard only for the kind.

- **Worker size.** None of this is in the worker (metafile assertion in
  `service-worker.test.ts`). The stored row and its projection already
  shipped with the drain. The worker stays at 406,431 bytes raw and 116,529
  gzipped, as after #914 (+0 and +0, within B6's cap of +100 gzipped).
- **Tests.**
  - `task-commands/planner-preferences.test.ts`:
    - the mapping, its defaults, and the comparison;
    - the real replica answering offline from its snapshot, and answering
      nothing while the kind is not advertised.
  - `hooks/use-projected-planner-preferences.test.tsx`: the read, kept values
    with no extra render, new values after a sync, waiting until the
    replica's start settles or one second passes, no timer or render for a
    normal start, and no read while the kind is not advertised or the replica
    cannot answer.
  - `components/planner/use-planner-preferences.test.tsx`:
    - the replica's values with no request;
    - no request and no notice while it waits for the replica, or once the
      replica answers;
    - the requests, once each, and their notices once the replica cannot
      answer, withdrawn if it answers after all;
    - today's requests without the replica;
    - both hooks composed on fake timers: a start that never settles sends
      the request at exactly one second and shows today's notice; the kind
      off with a normal start sends it as the start settles; a start that
      settles late with the row wins and withdraws the notice.
  - `planner-client-preferences.test.tsx`, the whole Planner, with notices
    read from the recorded toasts:
    - after a sync, the day column shows the replica's capacity, offline too;
    - opened offline with the row stored: no preference request, no toast,
      and the replica's capacity;
    - opened offline without the kind: today's request and its toast;
    - online without the kind: the server's capacity, with the wait set far
      beyond the test, so the request went out as the start settled;
    - a start that never settles: the request after one second, and its
      toast;
    - a start that settles after the limit with the row: its capacity, and
      `planner-notice` dismissed.
  - `tasks-client-planner-preferences.test.tsx`:
    - in the offline Tasks shell, `t` puts a 30-minute task before tomorrow's
      fixed 08:30 task with an 08:00 working-hours start, and after it with
      the 09:00 default;
    - opened online with the row stored, Tasks never sends its preference
      request; without the kind, it does, as before; with a start that never
      settles, it does after one second.
  - `planner-sync-conflict-dialog-list-move.test.tsx`: a gone task, a
    conflict on another field, and a conflict that leaves the task in its
    List keep the general messages.

## Planner's List and label pickers (Track B, B7)

Planner's pickers read the replica's Lists and labels as the Tasks sidebar
does. The UX amendment is "Planner's List and label pickers (B7)" in
[offline catalog and Trash UX](./research/offline-catalog-and-trash-ux.md).

- **Hook.** `components/planner/use-planner-catalog.ts`, called once in
  `planner-client.tsx`, reads `useProjectedLists` and `useProjectedLabels`:
  - **Gate.** The gate is the sidebar's: `listEditsSaveOnDevice` and
    `labelEditsSaveOnDevice`. These need the entity kind and its four edit
    kinds advertised, and the replica holding the snapshot. Until then
    Planner shows its server reads and saved catalog, as before.
  - **Overlay.** While a gate is open, the hook applies `createCatalogOverlay`
    over Planner's state with the same rules as the sidebar:
    - a change queued on the device always shows;
    - otherwise the newer version wins, from the replica or Planner's server
      read;
    - an item that only the server read holds stays until the replica holds
      it.
  - **What it covers.** The pickers offer active items only: Lists (in Quick
    Add, task details, the composers, and the quick links), global labels,
    and the List labels of the Lists Planner shows.
  - **Archived items.** Every List and label of each scope goes through the
    overlay. The overlay's `hidden` option then hides archived ones, and
    List labels whose List Planner does not show. A hidden item still
    counts as one the replica holds, so Planner's copy of it does not stay
    as a server-only item. A newer version in Planner's read still wins.
    - This matters at open. Filtering archived items out first would hide a
      List archived on the device (the change still queued) from an overlay
      that had not seen it yet. Planner would then keep offering it from
      its server read or saved catalog, and picking it would queue a change
      that conflicts later.
    - So a change queued on the device shows from the moment Planner opens,
      also offline and while sync fails.
    - The Tasks sidebar passes no `hidden` and is unchanged.
  - **Settling.** The overlay returns Planner's own array when nothing
    changes, so its effects settle.
  - **Saved catalog.** Planner's server reads and their writes to the saved
    catalog are unchanged.
- **Queued Lists.** The server answers `GET /api/task-system/lists/{id}/labels`
  with 404 for a List whose create is still queued (`revision` null). So
  Planner's per-List label read skips those Lists, and the replica holds any
  labels created in them. Without the skip, a List created on the device
  online would fail the whole read, and Planner would show the catalog
  notice.
- **Order and loading.** Showing the replica's Lists marks the List order
  available (`listSortAvailable`). Showing its labels ends Quick Add's label
  loading, also in the offline shell without a saved catalog.
- **Planner preferences, a late answer (from the B6 review).** This amends
  B6's "If the replica answers after that, its values win":
  - **Rule.** A value the server answered before the replica's start settled
    is held (`useServerAnswerHold`). The replica first shows its stored copy,
    whose last sync may predate that answer. So the server's value stays
    while the replica shows what it first showed after it.
  - **Release.** A different value means a later sync brought it. From then
    on the replica's value shows, even one equal to the first.
  - **Not held.** A server answer after the start settled is not held: the
    replica can then show only what a sync brings, which is newer.
  - **Unchanged.** Failed reads behave as before: the replica's values replace
    the defaults, and the notice is withdrawn.
  - **Limit.** A value saved in Settings between the server's answer and the
    replica's first sync is shown once it changes again or the page reloads.
  - **Tasks** still uses the replica's values whenever it holds them, because
    it uses them only to place a task moved to tomorrow and shows none of
    them.
  - **Pinned wait.** The composed test now pins the one-second wait with
    literal times, so changing the constant fails it.
- **Worker size.** None of this is in the worker: Planner's components and
  hooks are not in its bundle.
- **Tests.**
  - `components/planner/use-planner-catalog.test.ts`:
    - the List and label mappings, including custom icons online and their
      absence in the offline shell;
    - Planner's own array kept when the replica agrees;
    - the newer version, a queued create, and a server-only List;
    - a List archived in the replica, queued or synced, hidden from a fresh
      overlay, unless Planner's copy is newer.
  - `planner-client-catalog.test.tsx`, the whole Planner, with the day
    column's composer as the seam:
    - with only the entity kinds advertised, the server reads, even where
      the replica is newer;
    - with the edit kinds too, the newer of each, and no catalog notice;
    - offline, a List, a global label, and a label in the new List created
      on the device show, and an archived List leaves with its labels;
    - no label read for the queued List;
    - never the server-archived List Old, its active label, or Work's
      archived label;
    - opened online with sync failing, and opened offline from the saved
      catalog, a List and a global label archived on the device (both still
      queued) are not offered, nor is the archived List's label.
  - `components/planner/use-planner-preferences.test.tsx`:
    - a server answer given before the start settled is held, per value,
      until a sync changes the replica's, and the replica's value shows from
      then on;
    - an answer after the start settled is not held.
    - Composed: the wait is pinned at 1,000 ms, and a late start's stored
      value never shows over the server's, while its next sync's value does.

## Dragging within a List offline (Track B, B5c)

A drag in a List's task view now stays on offline while
`set-organization-order` is advertised. The UX amendment is "dragging within a
List offline (B5c)" in
[offline catalog and Trash UX](./research/offline-catalog-and-trash-ux.md).

- **Change.** `tasks-client.tsx` adds `listMovesSaveOnDevice` to drag's
  enabling condition, `directListCardReorderEnabled`. It holds when the view
  is a List, the page is live, and `organizationOrderQueueable` is true. Drag
  already called `reorderListTask`, which saves one move on the device in
  that case (B5), so a drop offline saves one move, as the menu items do.
- **Unchanged.** Online, drag behaves as before. With the kind off, drag
  stays off offline. All's same-day reorder keeps its online-only condition,
  which Track G owns. Drag's other conditions are as before: a desktop fine
  pointer, every task in the view loaded, not read-only, not selecting, and
  no change pending. Offline, "every task loaded" means the replica's view of
  the List.
- **Worker size.** None of this is in the worker.
- **Tests.** In `tasks-client-list-move.test.tsx`, on a fine pointer in the
  offline shell:
  - with the kind, drag is on and a drop queues one move with no request;
  - without it, drag is off;
  - in All, with the kind, drag stays off.

## Labels of a List whose create is queued (Track B, B2 follow-up)

Tasks reads no labels of a List whose create is still queued on the device,
as Planner does since B7. The UX amendment is "labels of a List whose create
is queued (B2 follow-up)" in
[offline catalog and Trash UX](./research/offline-catalog-and-trash-ux.md).

- **Why.** The server answers 404 for such a List's labels until its
  `list-create` syncs. Tasks' read of the active Lists' labels fails as a
  whole when one request fails, so right after a create online it said "List
  labels could not be refreshed" and refreshed no List's labels.
- **Change.** `useQueuedListIds` in `hooks/use-projected-lists.ts` names the
  replica's Lists whose `revision` is null, and keeps its identity while the
  same Lists stay queued. Planner's catalog hook now uses it too.
  - **The page's read** in `tasks-client.tsx` leaves those Lists out, and the
    set of Lists it covers, for the B2b2 merge and replace rules, is the Lists
    it read. Once a List syncs, the read runs again and includes it.
  - **The List-label manager** does not read a queued List's labels from the
    server while label edits save on the device; it shows the replica's.
    While label edits use the server, it keeps its read, and with it the
    server's 404 and **Retry** until the List syncs.
- **Worker size.** None of this is in the worker.
- **Tests.** `tasks-client-list-label-manager.test.tsx`'s server now answers
  404 for the labels of a List it does not hold, as the server does. Online:
  - with the List kinds, a List created on the device is not read before it
    syncs, and is read once the device holds the server's copy;
  - with the label kinds too, its manager opens with no server read, and a
    label created there queues in that List;
  - with the label kinds off, its manager keeps the server read.

## Move to Trash as a shared command (Track B, LF-38)

Move to Trash on this device is `moveToTrashOnDevice` in
`task-commands/trash.ts`, which both page clients call instead of the
replica's `delete`. The UX amendment is "Move to Trash for a task this device
does not hold yet" in
[offline catalog and Trash UX](./research/offline-catalog-and-trash-ux.md).

- **Planner** is unchanged: it calls the command while it uses the replica and
  the task is not recurring, as it called `delete`.
- **Tasks** calls it only for a task the replica holds, as Complete does. For
  one it does not hold, such as a task the page read from the server before
  this device pulled it, Move to Trash uses the server's route online, and
  offline says it needs a connection. Before, the replica refused such a task,
  and the page showed "Task not found.".
- **Failures show in task details.** Tasks throws a Move to Trash failure to
  the details view, as Planner does, so it shows in the dialog's error line
  with "Task not moved", not on the page behind the modal dialog.
- **No new kind.** `delete` predates the entity kinds, so nothing is switched,
  and the sync protocol, schema, and MCP are unchanged.
- **Worker size.** None of this is in the worker.
- **Tests.** The two page clients' `*-commands.characterization.test.tsx` gain
  a "Move to Trash" block: online, offline, a storage failure, and, in Planner,
  a recurring task offline; in Tasks, a task the device does not hold, online,
  offline, after a server failure and after a version conflict, each recording
  whether task details stay open.
