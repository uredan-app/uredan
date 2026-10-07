import Dexie, { type Table } from "dexie";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";

import {
  getPlannerReplicaStatus,
  loadLatestPlannerReplicaBootstrap,
  migratePlannerReplicaNamespace
} from "./planner-replica";
import {
  sessionActivationMeta,
  TRANSITIONAL_SESSION_ACTIVATION_META_KEY
} from "./planner-replica/storage";

const ownerId = "owner-one";
const transitionalDatabaseName = "nunc-planner-replica-v1";
const canonicalDatabaseName = "uredan-planner-replica-v1";

class NamespaceFixtureDatabase extends Dexie {
  tasks!: Table<Record<string, unknown>, [string, string]>;
  outbox!: Table<Record<string, unknown>, [string, string]>;
  meta!: Table<Record<string, unknown>, string>;
  conflicts!: Table<Record<string, unknown>, [string, string]>;

  constructor(name: string, indexedDB: IDBFactory) {
    super(name, { indexedDB, IDBKeyRange });
    this.version(1).stores({
      tasks: "[ownerId+id], ownerId",
      outbox: "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId]",
      meta: "ownerId",
      conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId]"
    });
  }
}

function ownerMeta() {
  return {
    ownerId,
    clientId: "client-one",
    clientSequence: "1",
    cursor: "1",
    continuation: null,
    stagedChanges: [],
    seeded: true,
    fullySynced: true,
    lastSyncedAt: "2026-07-31T10:00:00.000Z",
    lastError: null,
    entitlement: { state: "active", canWrite: true, writeEndsAt: null },
    bootstrap: {
      schemaVersion: 1,
      user: {
        id: ownerId,
        name: "Owner",
        email: "owner@example.test",
        avatarUrl: null,
        timeZone: "Europe/Zagreb"
      },
      billingMode: "mock",
      mode: "mock",
      offlineAccessEndsAt: "2026-08-31T10:00:00.000Z"
    }
  };
}

async function seedTransitionalDatabase(indexedDB: IDBFactory) {
  const database = new NamespaceFixtureDatabase(transitionalDatabaseName, indexedDB);
  await database.open();
  await database.transaction(
    "rw",
    database.tasks,
    database.outbox,
    database.meta,
    database.conflicts,
    async () => {
      await database.tasks.put({
        ownerId,
        id: "task-one",
        serverTask: null,
        task: null
      });
      await database.outbox.put({
        ownerId,
        mutationId: "mutation-one",
        taskId: "task-one",
        sequenceKey: "1".padStart(30, "0"),
        mutation: { kind: "delete" },
        createdAt: "2026-07-31T10:00:00.000Z",
        attempts: 0
      });
      await database.conflicts.put({
        ownerId,
        mutationId: "conflict-one",
        taskId: "task-one"
      });
      await database.meta.bulkPut([
        ownerMeta(),
        {
          ...ownerMeta(),
          ownerId: "__nunc_active_owner__",
          activeOwnerId: ownerId,
          activeSessionBinding: "scope-token"
        }
      ]);
    }
  );
  database.close();
}

describe("planner replica namespace migration", () => {
  it("does not quarantine current data after an empty transitional database cannot be deleted", async () => {
    const indexedDB = new IDBFactory();
    const deletion = vi.spyOn(indexedDB, "deleteDatabase").mockImplementation(() => {
      throw new DOMException("Temporary cleanup failure", "UnknownError");
    });
    const destination = new NamespaceFixtureDatabase(canonicalDatabaseName, indexedDB);
    try {
      await expect(migratePlannerReplicaNamespace({ indexedDB, IDBKeyRange })).resolves.toBe(false);
      await destination.open();
      await destination.meta.put(ownerMeta());
      await destination.tasks.put({
        ownerId,
        id: "captured",
        serverTask: null,
        task: null
      });
      destination.close();

      await expect(migratePlannerReplicaNamespace({ indexedDB, IDBKeyRange })).resolves.toBe(false);
      await destination.open();
      await expect(destination.tasks.count()).resolves.toBe(1);
      await expect(destination.meta.get(ownerId)).resolves.toMatchObject({ seeded: true });
    } finally {
      destination.close();
      deletion.mockRestore();
    }
  });

  it("cleans up a retained cancellation marker without replacing current owner data", async () => {
    const indexedDB = new IDBFactory();
    const source = new NamespaceFixtureDatabase(transitionalDatabaseName, indexedDB);
    const destination = new NamespaceFixtureDatabase(canonicalDatabaseName, indexedDB);
    try {
      await source.open();
      await source.meta.put({
        ...sessionActivationMeta("cleanup-one", "cancelled"),
        ownerId: TRANSITIONAL_SESSION_ACTIVATION_META_KEY
      });
      source.close();
      await destination.open();
      await destination.meta.put(ownerMeta());
      await destination.tasks.put({ ownerId, id: "captured", serverTask: null, task: null });
      destination.close();

      await expect(migratePlannerReplicaNamespace({ indexedDB, IDBKeyRange })).resolves.toBe(false);
      await destination.open();
      await expect(destination.tasks.count()).resolves.toBe(1);
      await expect(destination.meta.get(ownerId)).resolves.toEqual(ownerMeta());
      expect(
        (await indexedDB.databases()).some(({ name }) => name === transitionalDatabaseName)
      ).toBe(false);
    } finally {
      source.close();
      destination.close();
    }
  });

  it("copies and verifies every owner partition before deleting the transitional database", async () => {
    const indexedDB = new IDBFactory();
    await seedTransitionalDatabase(indexedDB);

    await expect(migratePlannerReplicaNamespace({ indexedDB, IDBKeyRange })).resolves.toBe(true);
    await expect(
      loadLatestPlannerReplicaBootstrap({
        indexedDB,
        IDBKeyRange,
        now: () => new Date("2026-07-31T12:00:00.000Z")
      })
    ).resolves.toMatchObject({ ownerId });
    await expect(getPlannerReplicaStatus(ownerId, { indexedDB, IDBKeyRange })).resolves.toEqual({
      pendingCount: 1,
      conflictCount: 1
    });
    await expect(indexedDB.databases()).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ name: canonicalDatabaseName })])
    );
    expect(
      (await indexedDB.databases()).some(({ name }) => name === transitionalDatabaseName)
    ).toBe(false);
  });

  it("retains source data when an unverified destination already exists", async () => {
    const indexedDB = new IDBFactory();
    await seedTransitionalDatabase(indexedDB);
    const destination = new NamespaceFixtureDatabase(canonicalDatabaseName, indexedDB);
    await destination.open();
    await destination.tasks.put({ ownerId, id: "unverified", serverTask: null, task: null });
    destination.close();

    await expect(migratePlannerReplicaNamespace({ indexedDB, IDBKeyRange })).rejects.toThrow(
      "already contains unverified data"
    );

    const source = new NamespaceFixtureDatabase(transitionalDatabaseName, indexedDB);
    await source.open();
    await expect(source.tasks.count()).resolves.toBe(1);
    source.close();
  });
});
