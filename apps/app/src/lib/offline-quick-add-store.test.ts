import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";

import {
  createOfflineQuickAddStore,
  type OfflineQuickAddClipboardPort
} from "./offline-quick-add-store";
import { createPlannerReplica, type PlannerReplicaOptions } from "./planner-replica";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  type PlannerSyncRequest,
  type PlannerSyncResponse
} from "./planner-sync-protocol";

const ownerId = "11111111-1111-4111-8111-111111111111";
const sessionBinding = "a".repeat(64);
const instant = "2026-07-29T08:00:00.000Z";
const entitlement = {
  state: "active" as const,
  canWrite: true,
  writeEndsAt: null
};

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

function replicaOptions(
  databaseName: string,
  online: () => boolean,
  overrides: Partial<PlannerReplicaOptions> = {}
): PlannerReplicaOptions {
  return {
    ownerId,
    mode: "live",
    databaseName,
    indexedDB,
    IDBKeyRange,
    now: () => new Date(instant),
    online,
    retryDelaysMs: [0],
    syncScopeToken: sessionBinding,
    sessionVerificationFetch: vi.fn(async () => jsonResponse({ ownerId })) as typeof fetch,
    entitlement,
    ...overrides
  };
}

function successfulSyncResponse(request: PlannerSyncRequest): PlannerSyncResponse {
  const create = request.mutations.find((mutation) => mutation.kind === "create");
  if (!create || create.kind !== "create") {
    throw new Error("Expected one create mutation.");
  }
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    results: [
      {
        mutationId: create.mutationId,
        status: "applied",
        revision: "1"
      }
    ],
    changes: [
      {
        kind: "upsert",
        revision: "1",
        task: {
          ...create.task,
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
          recurrenceStatus: null,
          reminder: null,
          workSessions: [],
          revision: "1",
          createdAt: instant,
          updatedAt: instant
        }
      }
    ],
    cursor: "1",
    continuation: null,
    hasMore: false,
    serverNow: instant,
    entitlement
  };
}

describe("offline Quick Add planner-replica adapter", () => {
  it("commits capture to the shared task projection and semantic outbox", async () => {
    const databaseName = `offline-quick-add-shared-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(replicaOptions(databaseName, () => false));
    const store = createOfflineQuickAddStore({
      replica,
      authenticatedOnlineBefore: true,
      lastKnownCanWrite: true,
      online: false
    });

    const result = await store.capture("  Capture thought  ");

    expect(result).toMatchObject({
      ok: true,
      item: {
        title: "Capture thought",
        status: "waiting",
        attentionReason: null
      }
    });
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      pendingCreates: [{ title: "Capture thought" }],
      tasks: [{ title: "Capture thought", plannedDate: null, backlogWeekStart: null }]
    });

    const observer = createPlannerReplica(replicaOptions(databaseName, () => false));
    await observer.initialize();
    expect(observer.getSnapshot()).toMatchObject({
      pendingCount: 1,
      pendingCreates: [{ title: "Capture thought" }]
    });

    store.dispose();
    observer.close();
    await replica.purge();
    replica.close();
  });

  it("drains through planner sync and reports the acknowledged canonical task", async () => {
    const databaseName = `offline-quick-add-sync-${crypto.randomUUID()}`;
    let online = false;
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      return jsonResponse(successfulSyncResponse(request));
    });
    const replica = createPlannerReplica(
      replicaOptions(databaseName, () => online, { fetch: fetcher as typeof fetch })
    );
    const synced = vi.fn();
    const store = createOfflineQuickAddStore({
      replica,
      authenticatedOnlineBefore: true,
      lastKnownCanWrite: true,
      online,
      onSyncedTask: synced
    });
    await store.capture("Sync once");

    online = true;
    store.setOnline(true);
    await store.drain();

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(store.getSnapshot().items).toEqual([]);
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      pendingCreates: [],
      tasks: [{ title: "Sync once" }]
    });
    expect(synced).toHaveBeenCalledWith(expect.objectContaining({ title: "Sync once" }));

    store.dispose();
    await replica.purge();
    replica.close();
  });

  it("deletes and restores an offline capture without creating a second queue", async () => {
    const databaseName = `offline-quick-add-delete-${crypto.randomUUID()}`;
    const clipboard: OfflineQuickAddClipboardPort = {
      writeText: vi.fn(async () => undefined)
    };
    const replica = createPlannerReplica(replicaOptions(databaseName, () => false));
    const store = createOfflineQuickAddStore({
      replica,
      authenticatedOnlineBefore: true,
      lastKnownCanWrite: true,
      online: false,
      clipboard
    });
    const result = await store.capture("Copy then delete");
    if (!result.ok) throw result.error;

    await expect(store.copy(result.item.id)).resolves.toBe("Copy then delete");
    await expect(store.copyAll()).resolves.toBe("Copy then delete");
    await store.delete(result.item.id);
    expect(store.getSnapshot().items).toEqual([]);
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 0, pendingCreates: [] });

    await store.undoDelete(result.item.id);
    expect(store.getSnapshot().items).toMatchObject([
      { id: result.item.id, title: "Copy then delete", status: "waiting" }
    ]);
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 1 });

    store.dispose();
    await replica.purge();
    replica.close();
  });

  it("keeps the draft when the active replica cannot accept a local write", async () => {
    const databaseName = `offline-quick-add-read-only-${crypto.randomUUID()}`;
    const replica = createPlannerReplica(replicaOptions(databaseName, () => false));
    const store = createOfflineQuickAddStore({
      replica,
      authenticatedOnlineBefore: true,
      lastKnownCanWrite: false,
      online: false
    });

    await expect(store.capture("Do not lose this")).resolves.toMatchObject({
      ok: false,
      draft: "Do not lose this",
      error: {
        name: "OfflineQuickAddDomainError",
        code: "INVALID_STATE"
      }
    });
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 0, pendingCreates: [] });

    store.dispose();
    await replica.purge();
    replica.close();
  });
});
