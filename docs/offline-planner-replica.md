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
  |-- planner-replica/storage.ts
  |-- planner-replica/namespace.ts ---------> storage
  |-- planner-replica/calendar-cache.ts ----> storage
  |-- planner-replica/task-materialization.ts -> storage
  |-- planner-replica/session.ts -----------> namespace, calendar-cache, storage
  `-- planner-replica/replica.ts -----------> task-operations, task-materialization, storage,
        |                                    sync-errors, ../planner-sync-update
        |-- sync-errors.ts -----------------> (no replica imports)
        `-- task-operations.ts -------------> replica-base, task-materialization, storage
              `-- replica-base.ts ----------> namespace, session, calendar-cache,
                                               task-materialization, storage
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
- `task-materialization.ts` owns pure projection, ordering, placement validation, entitlement
  normalization, and semantic mutation replay.
- `replica-base.ts` owns database lifetime, owner/session assertions, initialization,
  subscriptions, snapshot hydration, metadata, and owner-scoped calendar range storage.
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
schema version:           3
stores:
  tasks                    [ownerId+id], ownerId
  outbox                   [ownerId+mutationId], ownerId,
                           [ownerId+sequenceKey], [ownerId+taskId]
  meta                     ownerId
  conflicts                [ownerId+mutationId], ownerId, [ownerId+taskId]
  calendarEventRanges      [ownerId+startDate+endDate], ownerId,
                           [ownerId+startDate]
active metadata:          __uredan_active_owner__
session activation:       __uredan_session_activation__
namespace migration:      __uredan_namespace_migration__
replica channel prefix:   uredan-planner
sync lock prefix:         uredan-planner-sync
namespace migration lock: uredan-planner:namespace-migration:v1
```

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

This is a code-only refactor. Existing journeys and their loading, offline, error, read-only,
keyboard, touch, focus, and responsive behavior have zero intended delta, so the UX-safe feature
gate does not add a new impact brief.
