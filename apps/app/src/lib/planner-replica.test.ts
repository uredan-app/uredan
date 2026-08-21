import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";

import type { CalendarEventProjection } from "./calendar-events-client";
import { taskProjectionGroups, type PlannerTask } from "./planner";
import { formatPositionKey, positionKeyFromLegacySortKey } from "./planner-position";
import {
  activatePlannerReplicaSession,
  createPlannerReplica,
  loadPlannerReplicaTaskCreationDrafts,
  loadLatestPlannerReplicaBootstrap,
  PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT,
  purgePlannerReplicaCalendarEventRanges,
  purgePlannerReplica,
  reconcilePlannerReplicaCalendarProjectionEpoch,
  recoverPlannerReplicaSession,
  savePlannerReplicaTaskCreationDraft,
  syncTasksToPlannerTasks,
  type PlannerReplicaBootstrap,
  type PlannerReplicaOptions
} from "./planner-replica";
import {
  PLANNER_SYNC_MAX_REQUEST_BYTES,
  PLANNER_SYNC_SCHEMA_VERSION,
  type PlannerSyncRequest,
  type PlannerSyncResponse,
  type SyncTask
} from "./planner-sync-protocol";

const ownerId = "owner-one";
const instant = "2026-07-28T12:00:00.000Z";
const calendarProjectionEpochA = "0:00000000-0000-4000-8000-000000000201";
const calendarProjectionEpochB = "1:00000000-0000-4000-8000-000000000202";
const calendarProjectionEpochBConflict = "1:00000000-0000-4000-8000-000000000299";
const calendarProjectionEpochC = "2:00000000-0000-4000-8000-000000000203";
const entitlement = {
  state: "active" as const,
  canWrite: true,
  writeEndsAt: null
};

function uuidFactory() {
  let value = 10;
  return () => `00000000-0000-4000-8000-${String(value++).padStart(12, "0")}`;
}

function task(overrides: Partial<SyncTask> = {}): SyncTask {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    title: "Original",
    notes: null,
    plannedMinutes: null,
    priority: "none",
    plannedDate: "2026-07-28",
    backlogWeekStart: null,
    positionKey: positionKeyFromLegacySortKey(1024),
    completedAt: null,
    rolloverCount: 0,
    version: 0,
    listId: null,
    organizationSortKey: null,
    dueDate: null,
    dueTime: null,
    checklistProgress: null,
    checklistPlannedMinutes: null,
    labels: [],
    workSessions: [],
    recurrenceStatus: null,
    reminder: null,
    revision: "1",
    createdAt: instant,
    updatedAt: instant,
    ...overrides
  };
}

function seededPlannerTask(overrides: Partial<PlannerTask> = {}): PlannerTask {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    title: "SSR task",
    priority: "none",
    plannedDate: "2026-07-28",
    backlogWeekStart: null,
    completed: false,
    rolloverCount: 0,
    sortKey: 1024,
    ...overrides
  };
}

function options(
  databaseName: string,
  overrides: Partial<PlannerReplicaOptions> = {}
): PlannerReplicaOptions {
  return {
    ownerId,
    mode: "live",
    databaseName,
    indexedDB,
    IDBKeyRange,
    now: () => new Date(instant),
    randomUUID: uuidFactory(),
    online: () => true,
    retryDelaysMs: [0],
    syncScopeToken: "a".repeat(64),
    sessionVerificationFetch: vi.fn(async () =>
      jsonResponse({ ownerId: overrides.ownerId ?? ownerId })
    ) as typeof fetch,
    entitlement,
    ...overrides
  };
}

function bootstrap(
  bootstrapOwnerId = ownerId,
  overrides: Partial<PlannerReplicaBootstrap> = {}
): PlannerReplicaBootstrap {
  return {
    schemaVersion: 1,
    user: {
      id: bootstrapOwnerId,
      name: "Uredan User",
      email: `${bootstrapOwnerId}@example.test`,
      avatarUrl: null,
      timeZone: "Europe/Zagreb"
    },
    billingMode: "mock",
    mode: "mock",
    offlineAccessEndsAt: "2026-08-27T12:00:00.000Z",
    ...overrides
  };
}

function response(values: Partial<PlannerSyncResponse> = {}): PlannerSyncResponse {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    results: [],
    changes: [],
    cursor: "1",
    continuation: null,
    hasMore: false,
    serverNow: instant,
    entitlement,
    ...values
  };
}

function calendarEvent(overrides: Partial<CalendarEventProjection> = {}): CalendarEventProjection {
  return {
    id: "00000000-0000-4000-8000-000000000101",
    provider: "google",
    title: "Calendar focus block",
    visibility: "details",
    interval: {
      kind: "timed",
      startsAt: "2026-07-28T08:00:00.000Z",
      endsAt: "2026-07-28T09:00:00.000Z",
      sourceTimezone: "Europe/Zagreb"
    },
    source: {
      calendarLabel: "Work",
      calendarColor: "#3B82F6",
      accountLabel: "work@example.test",
      availableViaAccounts: 1,
      externalUrl: "https://calendar.google.com/calendar/event?eid=opaque"
    },
    stale: false,
    lastConfirmedAt: instant,
    ...overrides,
    availability: overrides.availability ?? "busy",
    plannerDisposition: overrides.plannerDisposition ?? "visible"
  };
}

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

async function removeTaskProjectionVersion(databaseName: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(databaseName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("meta", "readwrite");
      const store = transaction.objectStore("meta");
      const read = store.get(ownerId);
      read.onerror = () => reject(read.error);
      read.onsuccess = () => {
        const { taskProjectionVersion: _taskProjectionVersion, ...legacyMeta } = read.result as {
          taskProjectionVersion?: number;
          [key: string]: unknown;
        };
        store.put(legacyMeta);
      };
      transaction.oncomplete = () => {
        database.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    };
  });
}

describe("planner browser replica", () => {
  it("joins locally replicated checklist relationships to full child tasks", () => {
    const parentId = "00000000-0000-4000-8000-000000000099";
    const childId = "00000000-0000-4000-8000-000000000098";
    const projected = syncTasksToPlannerTasks([
      task({
        id: parentId,
        title: "Prepare launch",
        checklistItems: [
          {
            id: "00000000-0000-4000-8000-000000000097",
            taskId: childId,
            title: "Confirm venue",
            completed: false,
            version: 1
          }
        ]
      }),
      task({
        id: childId,
        parentTaskId: parentId,
        title: "Confirm venue",
        plannedMinutes: 45,
        notes: "Call the venue manager"
      })
    ]);

    expect(projected.find(({ id }) => id === parentId)?.checklistTasks).toEqual([
      expect.objectContaining({
        id: childId,
        parentTaskId: parentId,
        title: "Confirm venue",
        plannedMinutes: 45,
        notes: "Call the venue manager"
      })
    ]);
  });

  it("keeps unplaced checklist children out of Braindump after hydration", () => {
    const parentTaskId = "00000000-0000-4000-8000-000000000099";
    const unplannedChildId = "00000000-0000-4000-8000-000000000097";
    const plannedChildId = "00000000-0000-4000-8000-000000000098";
    const hydrated = syncTasksToPlannerTasks([
      task({
        id: unplannedChildId,
        parentTaskId,
        plannedDate: null
      }),
      task({
        id: plannedChildId,
        parentTaskId,
        plannedDate: "2026-07-29"
      })
    ]);
    const unplanned = hydrated.find(({ id }) => id === unplannedChildId)!;
    const planned = hydrated.find(({ id }) => id === plannedChildId)!;

    expect(unplanned).toMatchObject({ parentTaskId, plannedDate: null });
    expect(taskProjectionGroups(unplanned)).toEqual([]);
    expect(planned).toMatchObject({ parentTaskId, plannedDate: "2026-07-29" });
    expect(taskProjectionGroups(planned)).toEqual(["2026-07-29"]);
  });

  it("fully rehydrates an older cached projection before a property edit can reveal parent metadata", async () => {
    const databaseName = `replica-task-projection-${crypto.randomUUID()}`;
    const parentTaskId = "00000000-0000-4000-8000-000000000099";
    const child = task({
      id: "00000000-0000-4000-8000-000000000097",
      parentTaskId: undefined,
      plannedDate: null,
      revision: "2"
    });
    const absent = task({
      id: "00000000-0000-4000-8000-000000000096",
      title: "Removed elsewhere",
      plannedDate: null,
      revision: "1"
    });
    const initialFetch = vi.fn(async () => jsonResponse(response({ cursor: "9" })));
    let online = true;
    const legacyReplica = createPlannerReplica(
      options(databaseName, {
        cursor: "8",
        initialTasks: [child, absent],
        bootstrap: bootstrap(),
        fetch: initialFetch as typeof fetch,
        online: () => online
      })
    );
    await legacyReplica.initialize();
    await legacyReplica.sync();
    expect(legacyReplica.getSnapshot().tasks.map(({ id }) => id)).toEqual([absent.id, child.id]);
    expect(legacyReplica.getSnapshot().tasks.find(({ id }) => id === child.id)).not.toHaveProperty(
      "parentTaskId"
    );

    online = false;
    await legacyReplica.patch(child.id, { plannedMinutes: 5 });
    expect(legacyReplica.getSnapshot()).toMatchObject({ pendingCount: 1 });
    legacyReplica.close();
    await removeTaskProjectionVersion(databaseName);

    let recoveryRequest: PlannerSyncRequest | null = null;
    const recoveryFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      recoveryRequest = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      const pending = recoveryRequest.mutations[0]!;
      return jsonResponse(
        response({
          results: [
            {
              mutationId: pending.mutationId,
              status: "applied",
              revision: "3"
            }
          ],
          changes: [
            {
              kind: "upsert",
              revision: "3",
              task: task({
                ...child,
                parentTaskId,
                plannedMinutes: 5,
                revision: "3"
              })
            }
          ],
          cursor: "10"
        })
      );
    });
    const recovered = createPlannerReplica(
      options(databaseName, { fetch: recoveryFetch as typeof fetch })
    );
    await recovered.initialize();
    expect(recovered.getSnapshot().tasks.map(({ id }) => id)).toEqual([absent.id, child.id]);
    expect(recovered.getSnapshot().tasks.find(({ id }) => id === child.id)).toMatchObject({
      plannedMinutes: 5
    });
    expect(recovered.getSnapshot().tasks.find(({ id }) => id === child.id)).not.toHaveProperty(
      "parentTaskId"
    );
    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toMatchObject({ ownerId, bootstrap: bootstrap() });

    await recovered.sync();

    expect(recoveryRequest).toMatchObject({
      cursor: null,
      continuation: null,
      mutations: [
        expect.objectContaining({
          kind: "patch",
          taskId: child.id,
          values: { plannedMinutes: 5 }
        })
      ]
    });
    expect(recovered.getSnapshot()).toMatchObject({
      pendingCount: 0,
      tasks: [expect.objectContaining({ id: child.id, parentTaskId, plannedMinutes: 5 })]
    });
    expect(taskProjectionGroups(recovered.getSnapshot().tasks[0]!)).toEqual([]);
    recovered.close();

    let incrementalRequest: PlannerSyncRequest | null = null;
    const incrementalFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      incrementalRequest = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      return jsonResponse(response({ cursor: "10" }));
    });
    const reopened = createPlannerReplica(
      options(databaseName, { fetch: incrementalFetch as typeof fetch })
    );
    await reopened.initialize();
    await reopened.sync();
    expect(incrementalRequest).toMatchObject({ cursor: "10", continuation: null });
    reopened.close();
  });

  it("keeps synchronized Google Calendar provenance on planner tasks", () => {
    const origin = {
      kind: "google_calendar" as const,
      externalHref: "https://calendar.google.com/calendar/event?eid=focus-block"
    };

    expect(syncTasksToPlannerTasks([task({ origin })])[0]).toMatchObject({ origin });
  });

  it("persists unfinished task creation values only for the active owner and session", async () => {
    const databaseName = `replica-task-draft-${crypto.randomUUID()}`;
    const sessionBinding = "a".repeat(64);
    const replica = createPlannerReplica(options(databaseName, { syncScopeToken: sessionBinding }));
    await replica.initialize();
    const draft = {
      kind: "quick_add" as const,
      value: {
        title: "Book the venue",
        priority: "high",
        plannedMinutes: 45,
        listId: "planning",
        plannedDestination: "2026-07-29",
        dueDate: "2026-07-30",
        dueTime: "14:30",
        labelIds: ["events"]
      },
      operation: null,
      updatedAt: instant
    };
    const storage = { databaseName, indexedDB, IDBKeyRange };

    await savePlannerReplicaTaskCreationDraft(ownerId, sessionBinding, "quick-add", draft, storage);

    await expect(
      loadPlannerReplicaTaskCreationDrafts(ownerId, sessionBinding, storage)
    ).resolves.toEqual({ "quick-add": draft });
    await expect(
      loadPlannerReplicaTaskCreationDrafts(ownerId, "b".repeat(64), storage)
    ).resolves.toEqual({});
    await expect(
      savePlannerReplicaTaskCreationDraft(ownerId, "b".repeat(64), "quick-add", draft, storage)
    ).rejects.toThrow("active planner session changed");

    await replica.prepareForSessionEnd({ discardPending: true });
    await expect(
      loadPlannerReplicaTaskCreationDrafts(ownerId, sessionBinding, storage)
    ).resolves.toEqual({});
    replica.close();
  });

  it("retains only task-free launch metadata needed by the offline planner shell", async () => {
    const databaseName = `replica-bootstrap-${crypto.randomUUID()}`;
    const launchMetadata = bootstrap(ownerId, {
      billingMode: "live",
      mode: "live"
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        bootstrap: launchMetadata,
        fetch: vi.fn(async () => jsonResponse(response())) as typeof fetch
      })
    );
    await replica.initialize();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();

    await replica.sync();
    replica.close();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toEqual({
      ownerId,
      bootstrap: launchMetadata,
      entitlement: {
        state: "active",
        canWrite: true
      }
    });

    const reopened = createPlannerReplica(options(databaseName));
    await reopened.initialize();
    await reopened.purge();
    reopened.close();
  });

  it("refuses an expired offline bootstrap lease", async () => {
    const databaseName = `replica-expired-bootstrap-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [task()],
        bootstrap: bootstrap(ownerId, {
          offlineAccessEndsAt: "2026-07-28T11:59:59.999Z"
        })
      })
    );
    await replica.initialize();
    replica.close();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();

    await purgePlannerReplica(ownerId, { databaseName, indexedDB, IDBKeyRange });
  });

  it("refuses corrupt offline bootstrap metadata", async () => {
    const databaseName = `replica-corrupt-bootstrap-${crypto.randomUUID()}`;
    const validBootstrap = bootstrap(ownerId);
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [task()],
        bootstrap: {
          ...validBootstrap,
          user: {
            ...validBootstrap.user,
            timeZone: "Not/A-Timezone"
          }
        }
      })
    );
    await replica.initialize();
    replica.close();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();

    await purgePlannerReplica(ownerId, { databaseName, indexedDB, IDBKeyRange });
  });

  it("keeps the latest owner active without falling back after owner-scoped purges", async () => {
    const databaseName = `replica-active-owner-${crypto.randomUUID()}`;
    const secondOwnerId = "owner-two";
    const first = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [task()],
        bootstrap: bootstrap(ownerId)
      })
    );
    await first.initialize();
    first.close();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toMatchObject({ ownerId });

    const second = createPlannerReplica(
      options(databaseName, {
        ownerId: secondOwnerId,
        mode: "mock",
        initialTasks: [task({ id: "00000000-0000-4000-8000-000000000002", title: "Second" })],
        bootstrap: bootstrap(secondOwnerId)
      })
    );
    await second.initialize();
    second.close();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toMatchObject({ ownerId: secondOwnerId });

    await expect(
      purgePlannerReplica(ownerId, { databaseName, indexedDB, IDBKeyRange })
    ).resolves.toBe(true);
    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toMatchObject({ ownerId: secondOwnerId });

    await expect(
      purgePlannerReplica(secondOwnerId, { databaseName, indexedDB, IDBKeyRange })
    ).resolves.toBe(true);
    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();
  });

  it("quarantines the previous owner while a new live owner is not fully synchronized", async () => {
    const databaseName = `replica-incomplete-owner-switch-${crypto.randomUUID()}`;
    const secondOwnerId = "owner-two";
    const first = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [task({ title: "First owner task" })],
        bootstrap: bootstrap(ownerId)
      })
    );
    await first.initialize();
    first.close();

    const failedSecond = createPlannerReplica(
      options(databaseName, {
        ownerId: secondOwnerId,
        mode: "live",
        initialTasks: [],
        bootstrap: bootstrap(secondOwnerId, { mode: "live", billingMode: "live" }),
        sessionVerificationFetch: vi.fn(
          async () => new Response(null, { status: 503 })
        ) as typeof fetch
      })
    );
    await expect(failedSecond.initialize()).rejects.toThrow(
      "The authenticated planner session could not be verified."
    );
    failedSecond.close();
    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();

    const incompleteSecond = createPlannerReplica(
      options(databaseName, {
        ownerId: secondOwnerId,
        mode: "live",
        initialTasks: [
          task({
            id: "00000000-0000-4000-8000-000000000002",
            title: "Second owner task"
          })
        ],
        bootstrap: bootstrap(secondOwnerId, { mode: "live", billingMode: "live" }),
        online: () => false
      })
    );
    await incompleteSecond.initialize();
    incompleteSecond.close();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();

    const completedSecond = createPlannerReplica(
      options(databaseName, {
        ownerId: secondOwnerId,
        mode: "live",
        bootstrap: bootstrap(secondOwnerId, { mode: "live", billingMode: "live" }),
        fetch: vi.fn(async () => jsonResponse(response())) as typeof fetch
      })
    );
    await completedSecond.initialize();
    await completedSecond.sync();

    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toMatchObject({ ownerId: secondOwnerId });

    await completedSecond.purge();
    completedSecond.close();
    await purgePlannerReplica(ownerId, { databaseName, indexedDB, IDBKeyRange });
  });

  it("does not fall back to an older owner when the active owner is purged", async () => {
    const databaseName = `replica-no-owner-fallback-${crypto.randomUUID()}`;
    const secondOwnerId = "owner-two";
    const first = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [task()],
        bootstrap: bootstrap(ownerId)
      })
    );
    await first.initialize();
    first.close();

    const second = createPlannerReplica(
      options(databaseName, {
        ownerId: secondOwnerId,
        mode: "mock",
        initialTasks: [task({ id: "00000000-0000-4000-8000-000000000002", title: "Second" })],
        bootstrap: bootstrap(secondOwnerId)
      })
    );
    await second.initialize();
    second.close();

    await expect(
      purgePlannerReplica(secondOwnerId, { databaseName, indexedDB, IDBKeyRange })
    ).resolves.toBe(true);
    await expect(
      loadLatestPlannerReplicaBootstrap({
        databaseName,
        indexedDB,
        IDBKeyRange,
        now: () => new Date(instant)
      })
    ).resolves.toBeNull();

    await purgePlannerReplica(ownerId, { databaseName, indexedDB, IDBKeyRange });
  });

  it("persists mock tasks without creating outbox work or using the network", async () => {
    const databaseName = `replica-mock-${crypto.randomUUID()}`;
    const fetcher = vi.fn(() => Promise.reject(new Error("must not fetch")));
    const first = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [],
        fetch: fetcher as typeof fetch
      })
    );

    await first.initialize();
    await first.create({
      title: "Offline note",
      plannedDate: null,
      backlogWeekStart: null
    });
    expect(first.getSnapshot()).toMatchObject({
      pendingCount: 0,
      tasks: [{ title: "Offline note", plannedDate: null }]
    });
    first.close();

    const reopened = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [],
        fetch: fetcher as typeof fetch
      })
    );
    await reopened.initialize();
    expect(reopened.getSnapshot().tasks).toHaveLength(1);
    expect(fetcher).not.toHaveBeenCalled();
    await reopened.purge();
    reopened.close();
  });

  it("creates a task before existing tasks in its Planner destination", async () => {
    const databaseName = `replica-create-first-${crypto.randomUUID()}`;
    const existing = task({
      title: "Existing capture",
      plannedDate: null,
      backlogWeekStart: null
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        initialTasks: [existing]
      })
    );

    await replica.initialize();
    const created = await replica.create({
      title: "Newest capture",
      plannedDate: null,
      backlogWeekStart: null
    });

    expect(replica.getSnapshot().tasks.map(({ title }) => title)).toEqual([
      "Newest capture",
      "Existing capture"
    ]);
    expect(created.sortKey).toBeLessThan(
      replica.getSnapshot().tasks.find(({ id }) => id === existing.id)!.sortKey
    );
    expect(
      replica.getSnapshot().syncTasks[0]!.positionKey <
        replica.getSnapshot().syncTasks[1]!.positionKey
    ).toBe(true);

    await replica.purge();
    replica.close();
  });

  it("returns the canonical version when a local-first create finishes syncing", async () => {
    const databaseName = `replica-created-version-${crypto.randomUUID()}`;
    const createdId = "00000000-0000-4000-8000-000000000099";
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      const create = request.mutations[0]!;
      const canonical = task({
        id: createdId,
        title: "Clarify immediately",
        plannedDate: null,
        backlogWeekStart: null,
        positionKey: create.kind === "create" ? create.task.positionKey : task().positionKey,
        version: 1,
        revision: "2"
      });
      return jsonResponse(
        response({
          results: [
            {
              mutationId: create.mutationId,
              status: "applied",
              revision: "2"
            }
          ],
          changes: [{ kind: "upsert", revision: "2", task: canonical }],
          cursor: "2"
        })
      );
    });
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [], fetch: fetcher as typeof fetch })
    );
    await replica.initialize();
    await replica.create({
      id: createdId,
      title: "Clarify immediately",
      plannedDate: null,
      backlogWeekStart: null
    });

    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      pendingCreates: [{ taskId: createdId }],
      tasks: [{ id: createdId, version: 0 }]
    });

    const synced = await replica.sync();

    expect(synced).toMatchObject({
      pendingCount: 0,
      pendingCreates: [],
      tasks: [{ id: createdId, version: 1 }]
    });
    await replica.purge();
    replica.close();
  });

  it("commits the projected task and semantic outbox mutation atomically", async () => {
    const databaseName = `replica-atomic-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(options(databaseName, { initialTasks: [task()] }));
    await replica.initialize();

    await replica.patch(task().id, { title: "Local title" });
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      tasks: [{ title: "Local title" }]
    });
    replica.close();

    const reopened = createPlannerReplica(options(databaseName));
    await reopened.initialize();
    expect(reopened.getSnapshot()).toMatchObject({
      pendingCount: 1,
      tasks: [{ title: "Local title" }]
    });
    await reopened.purge();
    reopened.close();
  });

  it("commits due, List, and label changes to the local projection before sync", async () => {
    const databaseName = `replica-task-metadata-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [task()], online: () => false })
    );
    await replica.initialize();

    await replica.patch(task().id, { dueDate: "2026-08-12", dueTime: "09:30" });
    await replica.assignList(task().id, "00000000-0000-4000-8000-000000000004", 2);
    await replica.setLabels(task().id, [
      { id: "00000000-0000-4000-8000-000000000005", name: "Focus" }
    ]);

    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 3,
      tasks: [
        {
          dueDate: "2026-08-12",
          dueTime: "09:30",
          listId: "00000000-0000-4000-8000-000000000004",
          labelIds: ["00000000-0000-4000-8000-000000000005"],
          labels: ["Focus"]
        }
      ]
    });
    await replica.purge();
    replica.close();
  });

  it("persists timeline starts locally and clears them when a task leaves a day", async () => {
    const databaseName = `replica-timeline-${crypto.randomUUID()}`;
    const initialTask = task({ plannedStartMinutes: null });
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [initialTask], online: () => false })
    );
    await replica.initialize();

    await replica.patch(initialTask.id, { plannedStartMinutes: 555 });
    expect(replica.getSnapshot().tasks[0]).toMatchObject({ plannedStartMinutes: 555 });
    await replica.place(initialTask.id, {
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      index: 0
    });
    expect(replica.getSnapshot().tasks[0]).toMatchObject({
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      plannedStartMinutes: null
    });
    await replica.purge();
    replica.close();
  });

  it("persists a completed Timeline correction as one offline mutation", async () => {
    const databaseName = `replica-completed-timeline-${crypto.randomUUID()}`;
    const initialTask = task({
      plannedStartMinutes: 540,
      plannedMinutes: 30,
      completedAt: "2026-07-28T07:30:00.000Z"
    });
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [initialTask], online: () => false })
    );
    await replica.initialize();

    await replica.correctCompletedTimeline(initialTask.id, {
      plannedStartMinutes: 600,
      plannedMinutes: 45,
      completedAt: "2026-07-28T08:45:00.000Z"
    });

    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      tasks: [
        {
          plannedStartMinutes: 600,
          plannedMinutes: 45,
          completedAt: "2026-07-28T08:45:00.000Z"
        }
      ]
    });
    await replica.purge();
    replica.close();
  });

  it("settles a timeline start queued from a pre-timeline cached task", async () => {
    const databaseName = `replica-timeline-legacy-${crypto.randomUUID()}`;
    const legacyCachedTask = task();
    const uploadedRequests: PlannerSyncRequest[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      uploadedRequests.push(request);
      return jsonResponse(
        response({
          results: request.mutations.map(({ mutationId }) => ({
            mutationId,
            status: "applied",
            revision: "2"
          })),
          changes: [
            {
              kind: "upsert",
              revision: "2",
              task: task({ plannedStartMinutes: 545, revision: "2", version: 1 })
            }
          ],
          cursor: "2"
        })
      );
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [legacyCachedTask],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();

    await replica.patch(legacyCachedTask.id, { plannedStartMinutes: 545 });
    await replica.sync();

    expect(uploadedRequests[0]?.mutations[0]).toMatchObject({
      kind: "patch",
      values: { plannedStartMinutes: 545 },
      expected: { plannedStartMinutes: null }
    });
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      tasks: [{ plannedStartMinutes: 545 }]
    });
    await replica.purge();
    replica.close();
  });

  it("rebases server changes and replays newer pending work", async () => {
    const databaseName = `replica-rebase-${crypto.randomUUID()}`;
    let call = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      call += 1;
      if (call === 1) {
        return jsonResponse(
          response({
            results: [
              {
                mutationId: request.mutations[0]!.mutationId,
                status: "applied",
                revision: "2"
              }
            ],
            changes: [
              {
                kind: "upsert",
                revision: "2",
                task: task({ title: "Server title", revision: "2" })
              }
            ],
            cursor: "2"
          })
        );
      }
      return jsonResponse(
        response({
          results: [
            {
              mutationId: request.mutations[0]!.mutationId,
              status: "applied",
              revision: "3"
            }
          ],
          changes: [
            {
              kind: "upsert",
              revision: "3",
              task: task({
                title: "Server title",
                notes: "Newer local notes",
                revision: "3"
              })
            }
          ],
          cursor: "3"
        })
      );
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "Server title" });
    await replica.patch(task().id, { notes: "Newer local notes" });

    await replica.sync();

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      tasks: [{ title: "Server title", notes: "Newer local notes" }],
      lastSyncedAt: instant
    });
    await replica.purge();
    replica.close();
  });

  it("retains authoritative task-system metadata after a sync rebase", async () => {
    const databaseName = `replica-task-system-metadata-${crypto.randomUUID()}`;
    const listId = "00000000-0000-4000-8000-000000000101";
    const labelId = "00000000-0000-4000-8000-000000000102";
    const authoritative = task({
      revision: "2",
      version: 7,
      listId,
      organizationSortKey: 4096,
      dueDate: "2026-07-29",
      dueTime: "09:30",
      checklistProgress: { completed: 1, total: 3 },
      labels: [{ id: labelId, name: "Focus" }],
      recurrenceStatus: "paused",
      reminder: {
        localDate: "2026-07-29",
        localTime: "09:15",
        timezone: "Europe/Zagreb",
        status: "scheduled"
      }
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        fetch: vi.fn(async () =>
          jsonResponse(
            response({
              changes: [{ kind: "upsert", revision: "2", task: authoritative }],
              cursor: "2"
            })
          )
        ) as typeof fetch
      })
    );
    await replica.initialize();

    await replica.sync();

    expect(replica.getSnapshot().tasks).toEqual([
      expect.objectContaining({
        version: 7,
        listId,
        organizationSortKey: 4096,
        dueDate: "2026-07-29",
        dueTime: "09:30",
        checklistProgress: { completed: 1, total: 3 },
        labels: ["Focus"],
        labelIds: [labelId],
        recurrenceStatus: "paused",
        reminder: authoritative.reminder
      })
    ]);
    await replica.purge();
    replica.close();
  });

  it("splits valid pending changes below the synchronization byte limit", async () => {
    const databaseName = `replica-byte-limit-${crypto.randomUUID()}`;
    const originalNotes = "a".repeat(10_000);
    const nextNotes = "b".repeat(10_000);
    const initialTasks = Array.from({ length: 25 }, (_, index) =>
      task({
        id: `00000000-0000-4000-8000-${String(index + 100).padStart(12, "0")}`,
        title: `Task ${index + 1}`,
        notes: originalNotes,
        positionKey: formatPositionKey(BigInt(index + 1))
      })
    );
    const requestByteLengths: number[] = [];
    const uploadedMutationIds: string[] = [];
    let call = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = String(init?.body);
      const request = JSON.parse(body) as PlannerSyncRequest;
      requestByteLengths.push(new TextEncoder().encode(body).byteLength);
      uploadedMutationIds.push(...request.mutations.map(({ mutationId }) => mutationId));
      call += 1;
      return jsonResponse(
        response({
          results: request.mutations.map(({ mutationId }) => ({
            mutationId,
            status: "applied",
            revision: String(call + 1)
          })),
          cursor: String(call + 1)
        })
      );
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks,
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    for (const initialTask of initialTasks) {
      await replica.patch(initialTask.id, { notes: nextNotes });
    }

    await replica.sync();

    expect(fetcher.mock.calls.length).toBeGreaterThan(1);
    expect(requestByteLengths.every((length) => length <= PLANNER_SYNC_MAX_REQUEST_BYTES)).toBe(
      true
    );
    expect(new Set(uploadedMutationIds).size).toBe(25);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      tasks: initialTasks.map(({ id }) => ({ id, notes: nextNotes }))
    });
    await replica.purge();
    replica.close();
  });

  it("prunes an SSR seed deleted before the first authoritative sync", async () => {
    const databaseName = `replica-initial-snapshot-delete-${crypto.randomUUID()}`;
    const deletedBeforeSync = seededPlannerTask();
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [deletedBeforeSync],
        fetch: vi.fn(async () =>
          jsonResponse(
            response({
              changes: [],
              cursor: "0",
              continuation: null,
              hasMore: false
            })
          )
        ) as typeof fetch
      })
    );
    await replica.initialize();
    expect(replica.getSnapshot().tasks).toEqual([
      expect.objectContaining({ id: deletedBeforeSync.id })
    ]);

    await replica.sync();

    expect(replica.getSnapshot()).toMatchObject({
      tasks: [],
      syncTasks: [],
      pendingCount: 0
    });
    await replica.purge();
    replica.close();
  });

  it("waits for the complete initial snapshot before pruning absent SSR seeds", async () => {
    const databaseName = `replica-initial-snapshot-pages-${crypto.randomUUID()}`;
    const presentSeed = seededPlannerTask();
    const absentSeed = seededPlannerTask({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Deleted before sync",
      sortKey: 1024
    });
    const firstRemoteTask = task({
      id: presentSeed.id,
      title: "Authoritative first task",
      revision: "4"
    });
    const secondRemoteTask = task({
      id: "00000000-0000-4000-8000-000000000003",
      title: "Authoritative second task",
      positionKey: positionKeyFromLegacySortKey(3072),
      revision: "4"
    });
    let call = 0;
    let releaseSecondPage: ((value: Response) => void) | undefined;
    let markSecondPageStarted: (() => void) | undefined;
    const secondPageStarted = new Promise<void>((resolve) => {
      markSecondPageStarted = resolve;
    });
    const fetcher = vi.fn(async () => {
      call += 1;
      if (call === 1) {
        return jsonResponse(
          response({
            changes: [{ kind: "upsert", revision: "4", task: firstRemoteTask }],
            cursor: "0",
            continuation: {
              revision: "4",
              afterTaskId: firstRemoteTask.id
            },
            hasMore: true
          })
        );
      }
      markSecondPageStarted?.();
      return new Promise<Response>((resolve) => {
        releaseSecondPage = resolve;
      });
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [presentSeed, absentSeed],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();

    const syncPromise = replica.sync();
    await secondPageStarted;
    const observer = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        online: () => false
      })
    );
    await observer.initialize();
    expect(new Set(observer.getSnapshot().tasks.map(({ id }) => id))).toEqual(
      new Set([presentSeed.id, absentSeed.id])
    );
    observer.close();

    releaseSecondPage?.(
      jsonResponse(
        response({
          changes: [{ kind: "upsert", revision: "4", task: secondRemoteTask }],
          cursor: "4",
          continuation: null,
          hasMore: false
        })
      )
    );
    await syncPromise;

    expect(replica.getSnapshot().syncTasks).toEqual([
      expect.objectContaining({ id: firstRemoteTask.id, title: "Authoritative first task" }),
      expect.objectContaining({ id: secondRemoteTask.id, title: "Authoritative second task" })
    ]);
    await replica.purge();
    replica.close();
  });

  it("does not prune SSR seeds when synchronization starts from an existing cursor", async () => {
    const databaseName = `replica-noninitial-snapshot-${crypto.randomUUID()}`;
    const seeded = seededPlannerTask();
    const replica = createPlannerReplica(
      options(databaseName, {
        cursor: "9",
        initialTasks: [seeded],
        fetch: vi.fn(async () =>
          jsonResponse(
            response({
              changes: [],
              cursor: "9",
              continuation: null,
              hasMore: false
            })
          )
        ) as typeof fetch
      })
    );
    await replica.initialize();

    await replica.sync();

    expect(replica.getSnapshot().tasks).toEqual([expect.objectContaining({ id: seeded.id })]);
    await replica.purge();
    replica.close();
  });

  it("stages a continued revision until every page can be applied atomically", async () => {
    const databaseName = `replica-continuation-${crypto.randomUUID()}`;
    const firstRemoteTask = task({
      title: "First remote task",
      revision: "2"
    });
    const secondRemoteTask = task({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Second remote task",
      revision: "2"
    });
    let firstAttemptCall = 0;
    const interruptedFetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      firstAttemptCall += 1;
      if (firstAttemptCall === 1) {
        expect(request).toMatchObject({
          cursor: "1",
          continuation: null,
          mutations: []
        });
        return jsonResponse(
          response({
            changes: [{ kind: "upsert", revision: "2", task: firstRemoteTask }],
            cursor: "1",
            continuation: {
              revision: "2",
              afterTaskId: firstRemoteTask.id
            },
            hasMore: true
          })
        );
      }

      expect(request).toMatchObject({
        cursor: "1",
        continuation: {
          revision: "2",
          afterTaskId: firstRemoteTask.id
        },
        mutations: []
      });
      throw new Error("Page two unavailable");
    });
    const first = createPlannerReplica(
      options(databaseName, {
        cursor: "1",
        initialTasks: [],
        fetch: interruptedFetcher as typeof fetch
      })
    );
    await first.initialize();

    await expect(first.sync()).rejects.toThrow("Page two unavailable");
    expect(first.getSnapshot()).toMatchObject({
      tasks: [],
      syncTasks: []
    });
    first.close();

    const resumedFetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      expect(request).toMatchObject({
        cursor: "1",
        continuation: {
          revision: "2",
          afterTaskId: firstRemoteTask.id
        },
        mutations: []
      });
      return jsonResponse(
        response({
          changes: [{ kind: "upsert", revision: "2", task: secondRemoteTask }],
          cursor: "2",
          continuation: null,
          hasMore: false
        })
      );
    });
    const reopened = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        fetch: resumedFetcher as typeof fetch
      })
    );
    await reopened.initialize();
    expect(reopened.getSnapshot()).toMatchObject({
      tasks: [],
      syncTasks: []
    });

    await reopened.sync();

    expect(resumedFetcher).toHaveBeenCalledTimes(1);
    expect(reopened.getSnapshot()).toMatchObject({
      pendingCount: 0,
      syncTasks: [
        { id: firstRemoteTask.id, title: "First remote task", revision: "2" },
        { id: secondRemoteTask.id, title: "Second remote task", revision: "2" }
      ]
    });
    await reopened.purge();
    reopened.close();
  });

  it("retains a recoverable conflict while restoring server state", async () => {
    const databaseName = `replica-conflict-${crypto.randomUUID()}`;
    const serverTask = task({ title: "Other device", revision: "2" });
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      return jsonResponse(
        response({
          results: [
            {
              mutationId: request.mutations[0]!.mutationId,
              status: "conflict",
              reason: "changed-field",
              fields: ["title"],
              serverTask
            }
          ],
          changes: [{ kind: "upsert", revision: "2", task: serverTask }],
          cursor: "2"
        })
      );
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "My change" });

    await replica.sync();

    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      tasks: [{ title: "Other device" }],
      conflicts: [
        {
          taskTitle: "My change",
          fields: ["title"],
          localTask: { title: "My change" },
          serverTask: { title: "Other device" }
        }
      ]
    });
    const mutationId = replica.getSnapshot().conflicts[0]!.mutationId;
    await expect(replica.resolveConflict(mutationId, "retry")).resolves.toBe(true);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      tasks: [{ title: "My change" }],
      conflicts: []
    });
    await replica.purge();
    replica.close();
  });

  it("can retry a read-only rejected create after entitlement is restored", async () => {
    const databaseName = `replica-entitlement-${crypto.randomUUID()}`;
    let call = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      call += 1;
      if (call === 1) {
        return jsonResponse(
          response({
            results: [
              {
                mutationId: request.mutations[0]!.mutationId,
                status: "rejected",
                reason: "read-only"
              }
            ],
            entitlement: {
              state: "expired",
              canWrite: false,
              writeEndsAt: instant
            }
          })
        );
      }
      return jsonResponse(response());
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    const created = await replica.create({
      id: "00000000-0000-4000-8000-000000000009",
      title: "Created while offline",
      plannedDate: null,
      backlogWeekStart: null
    });

    await replica.sync();
    expect(replica.getSnapshot()).toMatchObject({
      tasks: [],
      conflicts: [{ reason: "read-only", taskTitle: "Created while offline" }],
      entitlement: { canWrite: false }
    });

    await replica.sync();
    const conflictId = replica.getSnapshot().conflicts[0]!.mutationId;
    await expect(replica.resolveConflict(conflictId, "retry")).resolves.toBe(true);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      conflicts: [],
      tasks: [{ id: created.id, title: "Created while offline" }],
      entitlement: { canWrite: true }
    });
    await replica.purge();
    replica.close();
  });

  it("retries a rejected placement into its exact weekly backlog", async () => {
    const databaseName = `replica-backlog-conflict-${crypto.randomUUID()}`;
    let call = 0;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      call += 1;
      if (call === 1) {
        expect(request.mutations[0]).toMatchObject({
          kind: "place",
          plannedDate: null,
          backlogWeekStart: "2026-07-27",
          previousPlannedDate: "2026-07-28",
          previousBacklogWeekStart: null
        });
        return jsonResponse(
          response({
            results: [
              {
                mutationId: request.mutations[0]!.mutationId,
                status: "rejected",
                reason: "read-only"
              }
            ],
            entitlement: {
              state: "expired",
              canWrite: false,
              writeEndsAt: instant
            }
          })
        );
      }
      return jsonResponse(response());
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    await replica.place(task().id, {
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      index: 0
    });

    await replica.sync();
    expect(replica.getSnapshot()).toMatchObject({
      tasks: [{ plannedDate: "2026-07-28", backlogWeekStart: null }],
      conflicts: [
        {
          mutation: {
            kind: "place",
            plannedDate: null,
            backlogWeekStart: "2026-07-27"
          }
        }
      ]
    });

    await replica.sync();
    const conflictId = replica.getSnapshot().conflicts[0]!.mutationId;
    await expect(replica.resolveConflict(conflictId, "retry")).resolves.toBe(true);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      conflicts: [],
      tasks: [
        {
          plannedDate: null,
          backlogWeekStart: "2026-07-27"
        }
      ]
    });
    await replica.purge();
    replica.close();
  });

  it("keeps owner partitions isolated and purges only the selected owner", async () => {
    const databaseName = `replica-owner-${crypto.randomUUID()}`;
    const first = createPlannerReplica(
      options(databaseName, { mode: "mock", initialTasks: [task()] })
    );
    const second = createPlannerReplica(
      options(databaseName, {
        ownerId: "owner-two",
        mode: "mock",
        initialTasks: [task({ id: "00000000-0000-4000-8000-000000000002", title: "Second" })]
      })
    );
    await first.initialize();
    await second.initialize();

    await first.purge();
    expect(second.getSnapshot().tasks).toEqual([expect.objectContaining({ title: "Second" })]);

    await second.purge();
    first.close();
    second.close();
  });

  it("keeps read-only calendar ranges in owner partitions without creating outbox work", async () => {
    const databaseName = `replica-calendar-owner-${crypto.randomUUID()}`;
    const first = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        syncScopeToken: null,
        initialTasks: []
      })
    );
    const second = createPlannerReplica(
      options(databaseName, {
        ownerId: "owner-two",
        mode: "mock",
        syncScopeToken: null,
        initialTasks: []
      })
    );
    await Promise.all([first.initialize(), second.initialize()]);

    await first.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [calendarEvent()]
    });
    await second.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [
        calendarEvent({
          id: "00000000-0000-4000-8000-000000000102",
          title: "Second owner's event"
        })
      ]
    });

    await expect(first.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toMatchObject({
      events: [{ title: "Calendar focus block" }]
    });
    await expect(second.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toMatchObject({
      events: [{ title: "Second owner's event" }]
    });
    expect(first.getSnapshot().pendingCount).toBe(0);
    expect(second.getSnapshot().pendingCount).toBe(0);

    await first.purge();
    await expect(first.loadCalendarEventRange("2026-07-28", "2026-07-28")).rejects.toThrow(
      "Planner replica has not been initialized."
    );
    await expect(second.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toMatchObject({
      events: [{ title: "Second owner's event" }]
    });

    await second.purge();
    first.close();
    second.close();
  });

  it("evicts the oldest owner calendar ranges at the bounded cache limit", async () => {
    const databaseName = `replica-calendar-eviction-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        syncScopeToken: null,
        initialTasks: []
      })
    );
    await replica.initialize();
    const dates = Array.from(
      { length: PLANNER_REPLICA_CALENDAR_EVENT_RANGE_LIMIT + 1 },
      (_, index) => new Date(Date.UTC(2026, 6, index + 1)).toISOString().slice(0, 10)
    );

    for (const date of dates) {
      await replica.cacheCalendarEventRange({
        startDate: date,
        endDate: date,
        projectionEpoch: calendarProjectionEpochA,
        events: [calendarEvent()]
      });
    }

    await expect(replica.loadCalendarEventRange(dates[0]!, dates[0]!)).resolves.toBeNull();
    await expect(replica.loadCalendarEventRange(dates[1]!, dates[1]!)).resolves.toMatchObject({
      startDate: dates[1]
    });
    await expect(
      replica.loadCalendarEventRange(dates.at(-1)!, dates.at(-1)!)
    ).resolves.toMatchObject({ startDate: dates.at(-1) });
    expect(replica.getSnapshot().pendingCount).toBe(0);

    await replica.purge();
    replica.close();
  });

  it("purges changed calendar projections and rejects late responses from older epochs", async () => {
    const databaseName = `replica-calendar-epoch-${crypto.randomUUID()}`;
    const sessionBinding = "a".repeat(64);
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        bootstrap: bootstrap(),
        syncScopeToken: sessionBinding,
        initialTasks: []
      })
    );
    await replica.initialize();
    await replica.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [calendarEvent({ title: "Retired event" })]
    });
    const purgeListener = vi.fn();
    const unsubscribe = replica.subscribeCalendarEventPurges(purgeListener);

    await expect(
      replica.cacheCalendarEventRange({
        startDate: "2026-07-29",
        endDate: "2026-07-29",
        projectionEpoch: calendarProjectionEpochB,
        events: [calendarEvent({ title: "Current event" })]
      })
    ).resolves.toMatchObject({ projectionEpoch: calendarProjectionEpochB });
    expect(purgeListener).toHaveBeenCalledTimes(1);
    await expect(replica.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toBeNull();

    await expect(
      replica.cacheCalendarEventRange({
        startDate: "2026-07-28",
        endDate: "2026-07-28",
        projectionEpoch: calendarProjectionEpochA,
        events: [calendarEvent({ title: "Late retired event" })]
      })
    ).resolves.toBeNull();
    await expect(
      replica.cacheCalendarEventRange({
        startDate: "2026-07-28",
        endDate: "2026-07-28",
        projectionEpoch: calendarProjectionEpochBConflict,
        events: [calendarEvent({ title: "Conflicting same-generation event" })]
      })
    ).resolves.toBeNull();
    await expect(replica.loadCalendarEventRange("2026-07-29", "2026-07-29")).resolves.toMatchObject(
      { events: [{ title: "Current event" }] }
    );

    await expect(
      reconcilePlannerReplicaCalendarProjectionEpoch(ownerId, calendarProjectionEpochC, {
        databaseName,
        indexedDB,
        IDBKeyRange,
        sessionBinding
      })
    ).resolves.toBe(true);
    await expect(replica.loadCalendarEventRange("2026-07-29", "2026-07-29")).resolves.toBeNull();
    await expect(
      replica.cacheCalendarEventRange({
        startDate: "2026-07-29",
        endDate: "2026-07-29",
        projectionEpoch: calendarProjectionEpochB,
        events: [calendarEvent({ title: "Late second epoch" })]
      })
    ).resolves.toBeNull();

    unsubscribe();
    await replica.purge();
    replica.close();
  });

  it("removes calendar projections that have not been confirmed for 30 days", async () => {
    const databaseName = `replica-calendar-retention-${crypto.randomUUID()}`;
    let now = new Date(instant);
    const replica = createPlannerReplica(
      options(databaseName, {
        mode: "mock",
        syncScopeToken: null,
        initialTasks: [],
        now: () => now
      })
    );
    await replica.initialize();
    await replica.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [
        calendarEvent({
          id: "00000000-0000-4000-8000-000000000104",
          title: "Expired event",
          lastConfirmedAt: "2026-06-27T12:00:00.000Z"
        }),
        calendarEvent({ title: "Fresh event" })
      ]
    });

    await expect(replica.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toMatchObject(
      { events: [{ title: "Fresh event" }] }
    );
    now = new Date("2026-08-28T12:00:00.001Z");
    await expect(replica.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toBeNull();

    await replica.purge();
    replica.close();
  });

  it("clears calendar ranges after disconnect without purging canonical tasks", async () => {
    const databaseName = `replica-calendar-disconnect-${crypto.randomUUID()}`;
    const sessionBinding = "a".repeat(64);
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        syncScopeToken: sessionBinding
      })
    );
    await replica.initialize();
    await replica.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [calendarEvent()]
    });

    await expect(
      purgePlannerReplicaCalendarEventRanges(ownerId, {
        databaseName,
        indexedDB,
        IDBKeyRange,
        sessionBinding
      })
    ).resolves.toBe(true);
    await expect(replica.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toBeNull();
    expect(replica.getSnapshot()).toMatchObject({
      tasks: [{ title: "Original" }],
      pendingCount: 0
    });
    await expect(
      purgePlannerReplicaCalendarEventRanges(ownerId, {
        databaseName,
        indexedDB,
        IDBKeyRange,
        sessionBinding
      })
    ).resolves.toBe(false);

    await replica.purge();
    replica.close();
  });

  it("fences calendar range reads and writes to the verified active session", async () => {
    const databaseName = `replica-calendar-session-${crypto.randomUUID()}`;
    const firstSession = createPlannerReplica(
      options(databaseName, { initialTasks: [], syncScopeToken: "a".repeat(64) })
    );
    await firstSession.initialize();
    await firstSession.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [calendarEvent()]
    });

    const secondSession = createPlannerReplica(
      options(databaseName, { initialTasks: [], syncScopeToken: "b".repeat(64) })
    );
    await secondSession.initialize();

    await expect(
      secondSession.loadCalendarEventRange("2026-07-28", "2026-07-28")
    ).resolves.toMatchObject({ events: [{ title: "Calendar focus block" }] });
    await expect(firstSession.loadCalendarEventRange("2026-07-28", "2026-07-28")).rejects.toThrow();
    await expect(
      firstSession.cacheCalendarEventRange({
        startDate: "2026-07-28",
        endDate: "2026-07-28",
        projectionEpoch: calendarProjectionEpochA,
        events: [calendarEvent({ title: "Stale session write" })]
      })
    ).rejects.toThrow();
    expect(secondSession.getSnapshot().pendingCount).toBe(0);

    await secondSession.purge();
    firstSession.close();
    secondSession.close();
  });

  it("purges calendar ranges during session cleanup before verified recovery", async () => {
    const databaseName = `replica-calendar-session-cleanup-${crypto.randomUUID()}`;
    const sessionBinding = "d".repeat(64);
    const verifier = vi.fn(async () => jsonResponse({ ownerId })) as typeof fetch;
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        syncScopeToken: sessionBinding,
        sessionVerificationFetch: verifier
      })
    );
    await replica.initialize();
    await replica.cacheCalendarEventRange({
      startDate: "2026-07-28",
      endDate: "2026-07-28",
      projectionEpoch: calendarProjectionEpochA,
      events: [calendarEvent()]
    });
    await expect(replica.prepareForSessionEnd()).resolves.toMatchObject({
      status: "cleared",
      fenced: true
    });
    replica.close();

    await recoverPlannerReplicaSession(ownerId, sessionBinding, {
      databaseName,
      indexedDB,
      IDBKeyRange,
      fetch: verifier
    });
    const recovered = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        syncScopeToken: sessionBinding,
        sessionVerificationFetch: verifier
      })
    );
    await recovered.initialize();
    await expect(recovered.loadCalendarEventRange("2026-07-28", "2026-07-28")).resolves.toBeNull();

    await recovered.purge();
    recovered.close();
  });

  it("atomically fences cross-tab writes while preparing a session to end", async () => {
    const blockedDatabaseName = `replica-session-end-blocked-${crypto.randomUUID()}`;
    const first = createPlannerReplica(options(blockedDatabaseName, { initialTasks: [task()] }));
    const second = createPlannerReplica(options(blockedDatabaseName, { initialTasks: [task()] }));
    await Promise.all([first.initialize(), second.initialize()]);

    const patchPromise = first.patch(task().id, { title: "Pending in another tab" });
    const blockedPromise = second.prepareForSessionEnd();
    const [, blocked] = await Promise.all([patchPromise, blockedPromise]);

    expect(blocked).toEqual({
      status: "blocked",
      pendingCount: 1,
      conflictCount: 0
    });
    expect(second.getSnapshot()).toMatchObject({
      pendingCount: 1,
      tasks: [{ title: "Pending in another tab" }]
    });
    await second.prepareForSessionEnd({ discardPending: true });
    await expect(first.patch(task().id, { title: "Too late" })).rejects.toThrow(
      "The planner session is ending."
    );
    first.close();
    second.close();
    await purgePlannerReplica(ownerId, {
      databaseName: blockedDatabaseName,
      indexedDB,
      IDBKeyRange
    });

    const clearedDatabaseName = `replica-session-end-cleared-${crypto.randomUUID()}`;
    const writer = createPlannerReplica(
      options(clearedDatabaseName, {
        initialTasks: [task()],
        syncScopeToken: "b".repeat(64)
      })
    );
    const terminator = createPlannerReplica(
      options(clearedDatabaseName, {
        initialTasks: [task()],
        syncScopeToken: "b".repeat(64)
      })
    );
    const staleInitializer = createPlannerReplica(
      options(clearedDatabaseName, {
        initialTasks: [task()],
        syncScopeToken: "b".repeat(64)
      })
    );
    await Promise.all([writer.initialize(), terminator.initialize()]);
    const clearPromise = terminator.prepareForSessionEnd();
    const latePatchPromise = writer.patch(task().id, { title: "Racing write" });
    const staleInitializePromise = staleInitializer.initialize();

    await expect(clearPromise).resolves.toMatchObject({ status: "cleared" });
    await expect(latePatchPromise).rejects.toThrow("The planner session is ending.");
    await expect(staleInitializePromise).rejects.toThrow("The planner session is ending.");
    writer.close();
    terminator.close();
    staleInitializer.close();

    const olderSession = createPlannerReplica(
      options(clearedDatabaseName, {
        initialTasks: [task({ title: "Stale older session" })],
        syncScopeToken: "a".repeat(64),
        sessionVerificationFetch: vi.fn(
          async () => new Response(null, { status: 409 })
        ) as typeof fetch
      })
    );
    await expect(olderSession.initialize()).rejects.toThrow(
      "The authenticated planner session could not be verified."
    );
    olderSession.close();

    const nextSession = createPlannerReplica(
      options(clearedDatabaseName, {
        initialTasks: [task({ title: "Restored in a new session" })],
        syncScopeToken: "c".repeat(64)
      })
    );
    await expect(nextSession.initialize()).resolves.toMatchObject({
      tasks: [{ title: "Restored in a new session" }]
    });
    await nextSession.purge();
    nextSession.close();
  });

  it("requires explicit server-verified recovery before reopening an ending session", async () => {
    const databaseName = `replica-session-recovery-${crypto.randomUUID()}`;
    const sessionBinding = "d".repeat(64);
    const verifier = vi.fn(async () => jsonResponse({ ownerId })) as typeof fetch;
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        syncScopeToken: sessionBinding,
        sessionVerificationFetch: verifier
      })
    );
    await replica.initialize();
    await expect(replica.prepareForSessionEnd()).resolves.toMatchObject({
      status: "cleared",
      fenced: true
    });
    replica.close();

    await expect(
      activatePlannerReplicaSession(ownerId, sessionBinding, {
        databaseName,
        indexedDB,
        IDBKeyRange,
        fetch: verifier
      })
    ).rejects.toThrow("The planner session is ending.");

    await expect(
      recoverPlannerReplicaSession(ownerId, sessionBinding, {
        databaseName,
        indexedDB,
        IDBKeyRange,
        fetch: verifier
      })
    ).resolves.toBeUndefined();

    const recovered = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task({ title: "Recovered only after session verification" })],
        syncScopeToken: sessionBinding,
        sessionVerificationFetch: verifier
      })
    );
    await expect(recovered.initialize()).resolves.toMatchObject({
      tasks: [{ title: "Recovered only after session verification" }]
    });
    await recovered.purge();
    recovered.close();
  });

  it("reports offline without calling the sync endpoint", async () => {
    const databaseName = `replica-offline-${crypto.randomUUID()}`;
    const fetcher = vi.fn();
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        online: () => false,
        fetch: fetcher as typeof fetch
      })
    );
    await replica.initialize();
    await replica.patch(task().id, { title: "Queued" });

    await replica.sync();

    expect(replica.getSnapshot()).toMatchObject({ phase: "offline", pendingCount: 1 });
    expect(fetcher).not.toHaveBeenCalled();
    await replica.purge();
    replica.close();
  });

  it("surfaces and safely discards title-only local creates from the shared outbox", async () => {
    const databaseName = `replica-offline-capture-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task()],
        online: () => false
      })
    );
    await replica.initialize();
    const created = await replica.create({
      id: "00000000-0000-4000-8000-000000000099",
      title: "Route capture",
      plannedDate: null,
      backlogWeekStart: null
    });

    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      pendingCreates: [
        {
          taskId: created.id,
          title: "Route capture",
          status: "waiting",
          reason: null
        }
      ]
    });

    const discarded = await replica.discardPendingCreate(created.id);

    expect(discarded).toMatchObject({
      id: created.id,
      title: "Route capture",
      plannedDate: null,
      backlogWeekStart: null
    });
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      pendingCreates: []
    });
    expect(replica.getSnapshot().tasks).not.toContainEqual(
      expect.objectContaining({ id: created.id })
    );
    await replica.purge();
    replica.close();
  });

  it("persists every semantic task command across an offline restart", async () => {
    const databaseName = `replica-commands-${crypto.randomUUID()}`;
    const secondTask = task({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Second",
      positionKey: positionKeyFromLegacySortKey(2048)
    });
    const first = createPlannerReplica(
      options(databaseName, {
        initialTasks: [task(), secondTask],
        online: () => false
      })
    );
    await first.initialize();

    const created = await first.create({
      id: "00000000-0000-4000-8000-000000000003",
      title: "Created offline",
      plannedDate: "2026-07-28",
      backlogWeekStart: null
    });
    await first.patch(created.id, { notes: "Retained locally" });
    await first.setCompletion(created.id, true);
    await first.place(created.id, {
      plannedDate: null,
      backlogWeekStart: null,
      index: 0
    });
    await first.delete(secondTask.id);

    expect(first.getSnapshot()).toMatchObject({
      phase: "offline",
      pendingCount: 5,
      tasks: [
        {
          id: created.id,
          notes: "Retained locally",
          completed: true,
          plannedDate: null
        },
        { id: task().id }
      ]
    });
    first.close();

    const reopened = createPlannerReplica(
      options(databaseName, {
        online: () => false
      })
    );
    await reopened.initialize();
    expect(reopened.getSnapshot()).toMatchObject({
      phase: "offline",
      pendingCount: 5,
      tasks: [
        {
          id: created.id,
          notes: "Retained locally",
          completed: true,
          plannedDate: null
        },
        { id: task().id }
      ]
    });
    await reopened.purge();
    reopened.close();
  });

  it("keeps Braindump and weekly backlog placement distinct across an offline restart", async () => {
    const databaseName = `replica-weekly-backlog-${crypto.randomUUID()}`;
    const weeklyTask = task({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Already planned this week",
      plannedDate: null,
      backlogWeekStart: "2026-07-27"
    });
    const braindumpTask = task({
      id: "00000000-0000-4000-8000-000000000003",
      title: "Still unplanned",
      plannedDate: null,
      backlogWeekStart: null
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [weeklyTask, braindumpTask],
        online: () => false
      })
    );
    await replica.initialize();

    const created = await replica.create({
      id: "00000000-0000-4000-8000-000000000004",
      title: "Planned offline",
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      dueDate: "2026-08-03",
      dueTime: "09:30"
    });
    expect(created).toMatchObject({
      backlogWeekStart: "2026-07-27",
      plannedDate: null,
      dueDate: "2026-08-03",
      dueTime: "09:30"
    });
    expect(replica.getSnapshot().tasks.find(({ id }) => id === created.id)).toMatchObject({
      backlogWeekStart: "2026-07-27",
      plannedDate: null,
      dueDate: "2026-08-03",
      dueTime: "09:30",
      sortKey: 1024
    });
    expect(replica.getSnapshot().tasks.find(({ id }) => id === braindumpTask.id)).toMatchObject({
      backlogWeekStart: null,
      plannedDate: null,
      sortKey: 1024
    });

    await replica.place(created.id, {
      plannedDate: null,
      backlogWeekStart: null,
      index: 1
    });
    expect(replica.getSnapshot()).toMatchObject({ phase: "offline", pendingCount: 2 });
    expect(replica.getSnapshot().tasks.find(({ id }) => id === created.id)).toMatchObject({
      backlogWeekStart: null,
      plannedDate: null,
      sortKey: 2048
    });
    replica.close();

    const reopened = createPlannerReplica(
      options(databaseName, {
        online: () => false
      })
    );
    await reopened.initialize();
    expect(reopened.getSnapshot().tasks.find(({ id }) => id === weeklyTask.id)).toMatchObject({
      backlogWeekStart: "2026-07-27",
      plannedDate: null,
      sortKey: 1024
    });
    expect(reopened.getSnapshot().tasks.find(({ id }) => id === created.id)).toMatchObject({
      backlogWeekStart: null,
      plannedDate: null,
      sortKey: 2048
    });
    await reopened.purge();
    reopened.close();
  });

  it("rejects invalid weekly backlog placement before writing the outbox", async () => {
    const databaseName = `replica-invalid-backlog-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [],
        online: () => false
      })
    );
    await replica.initialize();

    await expect(
      replica.create({
        title: "Invalid overlap",
        plannedDate: "2026-07-28",
        backlogWeekStart: "2026-07-27"
      })
    ).rejects.toThrow("both a planned day and a weekly backlog");
    await expect(
      replica.create({
        title: "Invalid week",
        plannedDate: null,
        backlogWeekStart: "2026-07-28"
      })
    ).rejects.toThrow("must start on Monday");
    await expect(
      replica.create({
        title: "Invalid day",
        plannedDate: "2026-02-30",
        backlogWeekStart: null
      })
    ).rejects.toThrow("Expected a valid date");
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 0, tasks: [] });
    await replica.purge();
    replica.close();
  });

  it("atomically compacts an exhausted weekly backlog before placing", async () => {
    const databaseName = `replica-compaction-${crypto.randomUUID()}`;
    const first = task({
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      positionKey: formatPositionKey(100n)
    });
    const second = task({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Second",
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      positionKey: formatPositionKey(101n)
    });
    const moving = task({
      id: "00000000-0000-4000-8000-000000000003",
      title: "Moving",
      plannedDate: null,
      backlogWeekStart: null,
      positionKey: positionKeyFromLegacySortKey(1024)
    });
    const replica = createPlannerReplica(
      options(databaseName, {
        initialTasks: [first, second, moving],
        online: () => false
      })
    );
    await replica.initialize();

    await replica.place(moving.id, {
      plannedDate: null,
      backlogWeekStart: "2026-07-27",
      index: 1
    });

    expect(replica.getSnapshot()).toMatchObject({
      phase: "offline",
      pendingCount: 3
    });
    expect(
      replica.getSnapshot().syncTasks.map(({ id, positionKey }) => ({
        id,
        positionKey
      }))
    ).toEqual([
      {
        id: first.id,
        positionKey: positionKeyFromLegacySortKey(1024)
      },
      {
        id: moving.id,
        positionKey: positionKeyFromLegacySortKey(2048)
      },
      {
        id: second.id,
        positionKey: positionKeyFromLegacySortKey(3072)
      }
    ]);
    await replica.purge();
    replica.close();
  });

  it("rejects compaction if another account activates before the fallback transaction", async () => {
    const databaseName = `replica-stale-compaction-${crypto.randomUUID()}`;
    const firstTask = task({ positionKey: formatPositionKey(100n) });
    const secondTask = task({
      id: "00000000-0000-4000-8000-000000000002",
      title: "Second",
      positionKey: formatPositionKey(101n)
    });
    const moving = task({
      id: "00000000-0000-4000-8000-000000000003",
      title: "Moving",
      plannedDate: null,
      backlogWeekStart: null,
      positionKey: positionKeyFromLegacySortKey(1024)
    });
    const stale = createPlannerReplica(
      options(databaseName, {
        initialTasks: [firstTask, secondTask, moving],
        online: () => false
      })
    );
    await stale.initialize();

    const current = createPlannerReplica(
      options(databaseName, {
        ownerId: "owner-two",
        initialTasks: [],
        syncScopeToken: "b".repeat(64),
        online: () => false
      })
    );
    await current.initialize();

    const compaction = stale as unknown as {
      compactAndPlace(
        taskId: string,
        input: {
          plannedDate: string | null;
          backlogWeekStart: string | null;
          index: number;
        }
      ): Promise<unknown>;
    };
    await expect(
      compaction.compactAndPlace(moving.id, {
        plannedDate: "2026-07-28",
        backlogWeekStart: null,
        index: 1
      })
    ).rejects.toThrow("The planner account changed.");
    expect(stale.getSnapshot()).toMatchObject({ pendingCount: 0 });

    await current.purge();
    current.close();
    await stale.purge();
    stale.close();
  });
});
