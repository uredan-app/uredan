import { afterEach } from "vitest";

import {
  PLANNER_REPLICA_STORAGE_MESSAGES,
  PLANNER_REPLICA_UPGRADE_BLOCKED_MESSAGE,
  PlannerReplicaStorageError,
  STALE_OUTBOX_WARNING_MESSAGE,
  classifyPlannerReplicaStorageFailure,
  staleOutboxWarning
} from "./planner-replica/durability";
import {
  ReplicaDatabase,
  TASK_PROJECTION_VERSION,
  replicaChannelName
} from "./planner-replica/storage";
import {
  IDBKeyRange,
  createPlannerReplica,
  describe,
  expect,
  indexedDB,
  instant,
  it,
  jsonResponse,
  options,
  ownerId,
  response,
  task,
  vi
} from "./planner-replica-test-support";
import type { StorageDurabilityEnvironment } from "./storage-durability";

type ReplicaWithDatabase = { db: ReplicaDatabase };

function databaseOf(replica: ReturnType<typeof createPlannerReplica>): ReplicaDatabase {
  return (replica as unknown as ReplicaWithDatabase).db;
}

function quotaError() {
  return new DOMException("The quota has been exceeded.", "QuotaExceededError");
}

async function withDatabase<T>(
  databaseName: string,
  action: (database: ReplicaDatabase) => Promise<T>
): Promise<T> {
  const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
  try {
    return await action(database);
  } finally {
    database.close();
  }
}

function openRaw(databaseName: string, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request =
      version === undefined ? indexedDB.open(databaseName) : indexedDB.open(databaseName, version);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

async function rawOutboxCount(databaseName: string): Promise<number> {
  const database = await openRaw(databaseName);
  try {
    return await new Promise<number>((resolve, reject) => {
      const request = database
        .transaction("outbox", "readonly")
        .objectStore("outbox")
        .index("ownerId")
        .count(ownerId);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
  } finally {
    database.close();
  }
}

async function offlineReplicaWithPendingPatch(databaseName: string, overrides = {}) {
  const replica = createPlannerReplica(
    options(databaseName, { initialTasks: [task()], online: () => false, ...overrides })
  );
  await replica.initialize();
  await replica.patch(task().id, { title: "Saved before the failure" });
  expect(replica.getSnapshot()).toMatchObject({ pendingCount: 1, storageError: null });
  return replica;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("planner replica storage failure classification", () => {
  it("maps browser storage failures and leaves domain errors alone", () => {
    expect(classifyPlannerReplicaStorageFailure(quotaError())).toBe("quota");
    expect(
      classifyPlannerReplicaStorageFailure({
        name: "AbortError",
        inner: { name: "QuotaExceededError" }
      })
    ).toBe("quota");
    expect(classifyPlannerReplicaStorageFailure({ name: "VersionError" })).toBe("closed");
    // A closed connection or invalid state is transient: Dexie reopens it.
    expect(classifyPlannerReplicaStorageFailure({ name: "DatabaseClosedError" })).toBe("storage");
    expect(classifyPlannerReplicaStorageFailure({ name: "InvalidStateError" })).toBe("storage");
    expect(classifyPlannerReplicaStorageFailure({ name: "UnknownError" })).toBe("storage");
    expect(classifyPlannerReplicaStorageFailure(new Error("Task not found."))).toBeNull();
    expect(classifyPlannerReplicaStorageFailure(new PlannerReplicaStorageError("superseded"))).toBe(
      "superseded"
    );
  });

  it("keeps recovery copy short enough for the existing notice", () => {
    for (const message of [
      ...Object.values(PLANNER_REPLICA_STORAGE_MESSAGES),
      PLANNER_REPLICA_UPGRADE_BLOCKED_MESSAGE,
      STALE_OUTBOX_WARNING_MESSAGE
    ]) {
      expect(message.length).toBeLessThanOrEqual(180);
      expect(message).not.toMatch(/^[[{]/);
    }
  });

  it("warns only about old unsynced changes on storage that may be evicted", () => {
    const now = new Date("2026-08-01T12:00:00.000Z");
    const old = [{ createdAt: "2026-07-28T11:00:00.000Z" }];
    const recent = [{ createdAt: "2026-07-31T12:00:00.000Z" }];
    expect(staleOutboxWarning(old, now, null)).toBe(STALE_OUTBOX_WARNING_MESSAGE);
    expect(staleOutboxWarning(old, now, false)).toBe(STALE_OUTBOX_WARNING_MESSAGE);
    expect(staleOutboxWarning(old, now, true)).toBeNull();
    expect(staleOutboxWarning(recent, now, false)).toBeNull();
    expect(staleOutboxWarning([], now, false)).toBeNull();
  });
});

describe("planner replica storage durability", () => {
  it("reports a full device without committing a partial change, then recovers", async () => {
    const databaseName = `replica-quota-${crypto.randomUUID()}`;
    const replica = await offlineReplicaWithPendingPatch(databaseName);
    const outbox = databaseOf(replica).outbox;
    const put = outbox.put.bind(outbox);
    const failingPut = vi.fn(() => {
      throw quotaError();
    });
    outbox.put = failingPut as unknown as typeof outbox.put;

    const failed = replica.patch(task().id, { title: "Does not fit" });
    await expect(failed).rejects.toBeInstanceOf(PlannerReplicaStorageError);
    await expect(failed).rejects.toMatchObject({
      code: "quota",
      message: PLANNER_REPLICA_STORAGE_MESSAGES.quota
    });
    expect(failingPut).toHaveBeenCalled();
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      storageError: PLANNER_REPLICA_STORAGE_MESSAGES.quota,
      tasks: [{ title: "Saved before the failure" }]
    });
    expect(await rawOutboxCount(databaseName)).toBe(1);

    // A domain error is not a storage failure and keeps its own message.
    await expect(replica.patch("missing-task", { title: "x" })).rejects.toThrow("Task not found.");

    outbox.put = put;
    await replica.patch(task().id, { title: "Fits again" });
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 2,
      storageError: null,
      tasks: [{ title: "Fits again" }]
    });
    replica.close();
  });

  it("reports a full device while a sync rebases server changes", async () => {
    const databaseName = `replica-quota-rebase-${crypto.randomUUID()}`;
    const fetcher = vi.fn(async () => jsonResponse(response({ cursor: "2" })));
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [task()], fetch: fetcher as typeof fetch })
    );
    await replica.initialize();
    const meta = databaseOf(replica).meta;
    const put = meta.put.bind(meta);
    meta.put = (() => {
      throw quotaError();
    }) as unknown as typeof meta.put;

    await expect(replica.sync()).rejects.toMatchObject({ code: "quota" });
    expect(fetcher).toHaveBeenCalled();
    expect(replica.getSnapshot().storageError).toBe(PLANNER_REPLICA_STORAGE_MESSAGES.quota);

    meta.put = put;
    await replica.sync();
    expect(replica.getSnapshot().storageError).toBeNull();
    replica.close();
  });

  it("clears the unsafe-storage state on refresh once storage accepts writes", async () => {
    const databaseName = `replica-quota-refresh-${crypto.randomUUID()}`;
    const replica = await offlineReplicaWithPendingPatch(databaseName);
    const outbox = databaseOf(replica).outbox;
    const put = outbox.put.bind(outbox);
    outbox.put = (() => {
      throw quotaError();
    }) as unknown as typeof outbox.put;
    await expect(replica.patch(task().id, { title: "Does not fit" })).rejects.toMatchObject({
      code: "quota"
    });
    outbox.put = put;

    await replica.sync();
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 1, storageError: null });
    replica.close();
  });

  it("clears a transient closed-connection failure once a write succeeds", async () => {
    const databaseName = `replica-transient-closed-${crypto.randomUUID()}`;
    const replica = await offlineReplicaWithPendingPatch(databaseName);
    const outbox = databaseOf(replica).outbox;
    const put = outbox.put.bind(outbox);
    outbox.put = (() => {
      throw Object.assign(new Error("Database has been closed"), { name: "DatabaseClosedError" });
    }) as unknown as typeof outbox.put;

    await expect(replica.patch(task().id, { title: "While closed" })).rejects.toMatchObject({
      code: "storage"
    });
    expect(replica.getSnapshot().storageError).toBe(PLANNER_REPLICA_STORAGE_MESSAGES.storage);

    outbox.put = put;
    await replica.patch(task().id, { title: "Reopened" });
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 2, storageError: null });
    replica.close();
  });

  it("clears a VersionError reload request once writes succeed again", async () => {
    const databaseName = `replica-version-error-${crypto.randomUUID()}`;
    const replica = await offlineReplicaWithPendingPatch(databaseName);
    const outbox = databaseOf(replica).outbox;
    const put = outbox.put.bind(outbox);
    outbox.put = (() => {
      throw Object.assign(new Error("Version mismatch"), { name: "VersionError" });
    }) as unknown as typeof outbox.put;

    await expect(replica.patch(task().id, { title: "Mismatch" })).rejects.toMatchObject({
      code: "closed"
    });
    expect(replica.getSnapshot().storageError).toBe(PLANNER_REPLICA_STORAGE_MESSAGES.closed);

    outbox.put = put;
    await replica.sync();
    expect(replica.getSnapshot()).toMatchObject({ pendingCount: 1, storageError: null });
    replica.close();
  });

  it("closes on versionchange, asks for a reload, and keeps queued work", async () => {
    const databaseName = `replica-versionchange-${crypto.randomUUID()}`;
    const replica = await offlineReplicaWithPendingPatch(databaseName);
    const installedVersion = databaseOf(replica).verno * 10;

    const upgraded = await openRaw(databaseName, installedVersion + 10);
    upgraded.close();

    expect(replica.getSnapshot().storageError).toBe(PLANNER_REPLICA_STORAGE_MESSAGES.closed);
    await expect(replica.patch(task().id, { title: "After the upgrade" })).rejects.toMatchObject({
      code: "closed"
    });
    expect(replica.getSnapshot().storageError).toBe(PLANNER_REPLICA_STORAGE_MESSAGES.closed);
    expect(await rawOutboxCount(databaseName)).toBe(1);
    replica.close();
  });

  it("explains a blocked upgrade and clears it once older tabs close", async () => {
    const databaseName = `replica-blocked-${crypto.randomUUID()}`;
    // An older connection at a lower version that ignores versionchange.
    const holder = await openRaw(databaseName, 1);
    const replica = createPlannerReplica(
      options(databaseName, { mode: "mock", initialTasks: [task()] })
    );
    const initialized = replica.initialize();
    await vi.waitFor(() =>
      expect(replica.getSnapshot().storageError).toBe(PLANNER_REPLICA_UPGRADE_BLOCKED_MESSAGE)
    );
    holder.close();
    await initialized;
    expect(replica.getSnapshot()).toMatchObject({ initialized: true, storageError: null });
    replica.close();
  });

  it("requests persistent storage once the outbox holds work and records rounded estimates", async () => {
    const databaseName = `replica-persist-${crypto.randomUUID()}`;
    const persist = vi.fn(async () => true);
    const storageDurability: StorageDurabilityEnvironment = {
      storage: {
        persist,
        persisted: vi.fn(async () => false),
        estimate: vi.fn(async () => ({ usage: 70_000, quota: 1_000_000 }))
      },
      userAgent: "Mozilla/5.0 Chrome/140.0"
    };
    const replica = createPlannerReplica(
      options(databaseName, { initialTasks: [task()], online: () => false, storageDurability })
    );
    await replica.initialize();
    // No completed bootstrap and no queued work yet.
    expect(persist).not.toHaveBeenCalled();

    await replica.patch(task().id, { title: "Queued" });
    await vi.waitFor(() => expect(replica.getSnapshot().storageDiagnostics).toBeTruthy());
    expect(persist).toHaveBeenCalledTimes(1);
    expect(replica.getSnapshot().storageDiagnostics).toEqual({
      persisted: true,
      persistence: "granted",
      usageBytes: 131_072,
      quotaBytes: 1_048_576,
      checkedAt: instant
    });
    replica.close();
  });

  it("warns when queued changes are old and storage is not persisted", async () => {
    const databaseName = `replica-stale-outbox-${crypto.randomUUID()}`;
    let now = new Date(instant);
    const storageDurability: StorageDurabilityEnvironment = {
      storage: {
        persist: vi.fn(async () => false),
        persisted: vi.fn(async () => false),
        estimate: vi.fn(async () => ({ usage: 1, quota: 2 }))
      },
      userAgent: "Mozilla/5.0 Chrome/140.0"
    };
    const replica = await offlineReplicaWithPendingPatch(databaseName, {
      now: () => now,
      storageDurability
    });
    await vi.waitFor(() => expect(replica.getSnapshot().storageDiagnostics).toBeTruthy());
    expect(replica.getSnapshot().durabilityWarning).toBeNull();

    now = new Date(Date.parse(instant) + 4 * 24 * 60 * 60_000);
    await replica.sync();
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 1,
      storageError: null,
      durabilityWarning: STALE_OUTBOX_WARNING_MESSAGE
    });
    replica.close();
  });

  it("waits for the persistence check before warning, and never warns for persisted storage", async () => {
    for (const persistedStorage of [false, true]) {
      const databaseName = `replica-stale-pending-check-${crypto.randomUUID()}`;
      let now = new Date(instant);
      let answerPersistenceCheck!: () => void;
      const persistenceChecked = new Promise<void>((resolve) => {
        answerPersistenceCheck = resolve;
      });
      const storageDurability: StorageDurabilityEnvironment = {
        storage: {
          persist: vi.fn(async () => false),
          persisted: vi.fn(async () => {
            await persistenceChecked;
            return persistedStorage;
          }),
          estimate: vi.fn(async () => ({ usage: 1, quota: 2 }))
        },
        userAgent: "Mozilla/5.0 Chrome/140.0"
      };
      const replica = await offlineReplicaWithPendingPatch(databaseName, {
        now: () => now,
        storageDurability
      });
      now = new Date(Date.parse(instant) + 4 * 24 * 60 * 60_000);
      await replica.sync();
      // The queued change is old, but persistence is not known yet: no flash.
      expect(replica.getSnapshot()).toMatchObject({
        storageDiagnostics: null,
        durabilityWarning: null
      });

      answerPersistenceCheck();
      await vi.waitFor(() => expect(replica.getSnapshot().storageDiagnostics).toBeTruthy());
      expect(replica.getSnapshot().durabilityWarning).toBe(
        persistedStorage ? null : STALE_OUTBOX_WARNING_MESSAGE
      );
      replica.close();
    }
  });
});

describe("planner replica tabs on different projection versions", () => {
  async function prepareNewerProjection(databaseName: string) {
    const replica = await offlineReplicaWithPendingPatch(databaseName, { cursor: "8" });
    replica.close();
    await withDatabase(databaseName, async (database) => {
      await database.meta.update(ownerId, {
        taskProjectionVersion: TASK_PROJECTION_VERSION + 1,
        cursor: "8"
      });
    });
  }

  async function storedMeta(databaseName: string) {
    return await withDatabase(databaseName, async (database) => database.meta.get(ownerId));
  }

  it("does not reset a newer projection while a newer tab is open", async () => {
    const databaseName = `replica-projection-newer-${crypto.randomUUID()}`;
    await prepareNewerProjection(databaseName);
    vi.stubGlobal("window", { BroadcastChannel });
    const newerTab = new BroadcastChannel(replicaChannelName(databaseName, ownerId));
    newerTab.onmessage = (event: MessageEvent) => {
      if (event.data?.kind !== "projection-probe") return;
      newerTab.postMessage({
        kind: "projection-present",
        requestSync: false,
        projectionVersion: TASK_PROJECTION_VERSION + 1,
        probeId: event.data.probeId
      });
    };

    const olderTab = createPlannerReplica(
      options(databaseName, { online: () => false, projectionProbeTimeoutMs: 2_000 })
    );
    try {
      await olderTab.initialize();
      expect(olderTab.getSnapshot()).toMatchObject({
        initialized: true,
        pendingCount: 1,
        storageError: PLANNER_REPLICA_STORAGE_MESSAGES.superseded,
        tasks: [{ title: "Saved before the failure" }]
      });
      await expect(olderTab.patch(task().id, { title: "Older code" })).rejects.toMatchObject({
        code: "superseded"
      });
      expect(await storedMeta(databaseName)).toMatchObject({
        cursor: "8",
        taskProjectionVersion: TASK_PROJECTION_VERSION + 1
      });
      expect(await rawOutboxCount(databaseName)).toBe(1);
    } finally {
      olderTab.close();
      newerTab.close();
    }
  });

  it("replaces a newer projection after a rollback leaves no newer tab open", async () => {
    const databaseName = `replica-projection-rollback-${crypto.randomUUID()}`;
    await prepareNewerProjection(databaseName);
    vi.stubGlobal("window", { BroadcastChannel });

    const olderTab = createPlannerReplica(
      options(databaseName, { online: () => false, projectionProbeTimeoutMs: 20 })
    );
    try {
      await olderTab.initialize();
      expect(olderTab.getSnapshot()).toMatchObject({ pendingCount: 1, storageError: null });
      expect(await storedMeta(databaseName)).toMatchObject({
        cursor: null,
        taskProjectionRefreshPending: true,
        taskProjectionVersion: TASK_PROJECTION_VERSION
      });
      await olderTab.patch(task().id, { title: "Rolled back code" });
      expect(olderTab.getSnapshot()).toMatchObject({ pendingCount: 2 });
    } finally {
      olderTab.close();
    }
  });

  it("answers an older tab's probe so it leaves this projection alone", async () => {
    const databaseName = `replica-projection-answer-${crypto.randomUUID()}`;
    vi.stubGlobal("window", { BroadcastChannel });
    const newerTab = createPlannerReplica(
      options(databaseName, { initialTasks: [task()], online: () => false })
    );
    await newerTab.initialize();
    const olderTab = new BroadcastChannel(replicaChannelName(databaseName, ownerId));
    try {
      const answer = new Promise<unknown>((resolve) => {
        olderTab.onmessage = (event: MessageEvent) => resolve(event.data);
      });
      olderTab.postMessage({
        kind: "projection-probe",
        requestSync: false,
        projectionVersion: TASK_PROJECTION_VERSION - 1,
        probeId: "probe-one"
      });
      await expect(answer).resolves.toEqual({
        kind: "projection-present",
        requestSync: false,
        projectionVersion: TASK_PROJECTION_VERSION,
        probeId: "probe-one"
      });
    } finally {
      olderTab.close();
      newerTab.close();
    }
  });
});
