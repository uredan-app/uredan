import Dexie, { type Table } from "dexie";
import { IDBFactory, IDBKeyRange, indexedDB } from "fake-indexeddb";
import { describe, expect, it } from "vitest";

import {
  ACTIVE_REPLICA_META_KEY,
  DEFAULT_REPLICA_DATABASE_NAME,
  NAMESPACE_MIGRATION_LOCK_NAME,
  NAMESPACE_MIGRATION_META_KEY,
  REPLICA_CHANNEL_PREFIX,
  ReplicaDatabase,
  SESSION_ACTIVATION_META_KEY,
  TASK_PROJECTION_VERSION,
  TRANSITIONAL_ACTIVE_REPLICA_META_KEY,
  TRANSITIONAL_REPLICA_CHANNEL_PREFIX,
  TRANSITIONAL_REPLICA_DATABASE_NAME,
  TRANSITIONAL_SESSION_ACTIVATION_META_KEY,
  replicaChannelName,
  sessionChannelName,
  syncLockName,
  transitionalSessionChannelName
} from "./planner-replica/storage";

type LegacyRecord = Record<string, unknown>;

const durableSchema = {
  tasks: "[ownerId+id], ownerId",
  outbox: "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId]",
  meta: "ownerId",
  conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId]"
};

class LegacyReplicaDatabase extends Dexie {
  tasks!: Table<LegacyRecord, [string, string]>;
  outbox!: Table<LegacyRecord, [string, string]>;
  meta!: Table<LegacyRecord, string>;
  conflicts!: Table<LegacyRecord, [string, string]>;
  calendarEventRanges!: Table<LegacyRecord, [string, string, string]>;

  constructor(name: string, version: 1 | 2, factory: IDBFactory) {
    super(name, { indexedDB: factory, IDBKeyRange });
    this.version(1).stores(durableSchema);
    if (version === 2) {
      this.version(2).stores({
        ...durableSchema,
        calendarEventRanges: "[ownerId+startDate+endDate], ownerId, [ownerId+startDate]"
      });
    }
  }
}

const legacyRecords = {
  task: {
    ownerId: "owner-one",
    id: "task-one",
    serverTask: null,
    task: null,
    seededFromInitial: true
  },
  outbox: {
    ownerId: "owner-one",
    mutationId: "mutation-one",
    taskId: "task-one",
    sequenceKey: "00000000000000000001",
    mutation: {
      schemaVersion: 1,
      taskId: "task-one",
      baseRevision: "7",
      kind: "delete"
    },
    createdAt: "2026-07-28T12:00:00.000Z",
    attempts: 2
  },
  meta: {
    ownerId: "owner-one",
    clientId: "client-one",
    clientSequence: "7",
    cursor: "6",
    continuation: null,
    stagedChanges: [],
    seeded: true,
    fullySynced: false,
    lastSyncedAt: "2026-07-28T12:00:00.000Z",
    lastError: null,
    entitlement: null
  },
  conflict: {
    ownerId: "owner-one",
    mutationId: "conflict-one",
    taskId: "task-one",
    mutation: {
      schemaVersion: 1,
      taskId: "task-one",
      baseRevision: "7",
      kind: "delete"
    },
    status: "conflict",
    reason: "Legacy conflict",
    fields: ["title"],
    taskTitle: "Legacy task",
    localTask: null,
    serverTask: null,
    createdAt: "2026-07-28T12:00:00.000Z"
  },
  calendarRange: {
    ownerId: "owner-one",
    startDate: "2026-07-28",
    endDate: "2026-07-29",
    events: [{ id: "unverified-v2-calendar-event" }],
    cachedAt: "2026-07-28T12:00:00.000Z"
  }
} satisfies Record<string, LegacyRecord>;

describe("planner replica storage contract", () => {
  it("keeps every database, metadata, channel, and lock identifier stable", () => {
    expect({
      database: DEFAULT_REPLICA_DATABASE_NAME,
      transitionalDatabase: TRANSITIONAL_REPLICA_DATABASE_NAME,
      activeOwnerMeta: ACTIVE_REPLICA_META_KEY,
      transitionalActiveOwnerMeta: TRANSITIONAL_ACTIVE_REPLICA_META_KEY,
      sessionActivationMeta: SESSION_ACTIVATION_META_KEY,
      transitionalSessionActivationMeta: TRANSITIONAL_SESSION_ACTIVATION_META_KEY,
      namespaceMigrationMeta: NAMESPACE_MIGRATION_META_KEY,
      replicaChannelPrefix: REPLICA_CHANNEL_PREFIX,
      transitionalReplicaChannelPrefix: TRANSITIONAL_REPLICA_CHANNEL_PREFIX,
      namespaceMigrationLock: NAMESPACE_MIGRATION_LOCK_NAME,
      taskProjectionVersion: TASK_PROJECTION_VERSION
    }).toEqual({
      database: "uredan-planner-replica-v1",
      transitionalDatabase: "nunc-planner-replica-v1",
      activeOwnerMeta: "__uredan_active_owner__",
      transitionalActiveOwnerMeta: "__nunc_active_owner__",
      sessionActivationMeta: "__uredan_session_activation__",
      transitionalSessionActivationMeta: "__nunc_session_activation__",
      namespaceMigrationMeta: "__uredan_namespace_migration__",
      replicaChannelPrefix: "uredan-planner",
      transitionalReplicaChannelPrefix: "nunc-planner",
      namespaceMigrationLock: "uredan-planner:namespace-migration:v1",
      taskProjectionVersion: 3
    });
    expect(sessionChannelName(DEFAULT_REPLICA_DATABASE_NAME)).toBe(
      "uredan-planner:uredan-planner-replica-v1:active-session"
    );
    expect(transitionalSessionChannelName(TRANSITIONAL_REPLICA_DATABASE_NAME)).toBe(
      "nunc-planner:nunc-planner-replica-v1:active-session"
    );
    expect(replicaChannelName(DEFAULT_REPLICA_DATABASE_NAME, "owner-one")).toBe(
      "uredan-planner:uredan-planner-replica-v1:owner-one"
    );
    expect(syncLockName(`${DEFAULT_REPLICA_DATABASE_NAME}:owner-one`)).toBe(
      "uredan-planner-sync:uredan-planner-replica-v1:owner-one"
    );
  });

  it("keeps schema version 4 store and index declarations stable", async () => {
    const databaseName = `replica-storage-contract-${crypto.randomUUID()}`;
    const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
    try {
      await database.open();
      expect(database.verno).toBe(4);
      expect(database.tables.map(({ name }) => name).sort()).toEqual([
        "attachmentThumbnails",
        "calendarEventRanges",
        "conflicts",
        "meta",
        "outbox",
        "tasks"
      ]);
      expect(database.tasks.schema.primKey.src).toBe("[ownerId+id]");
      expect(database.tasks.schema.indexes.map(({ src }) => src)).toEqual(["ownerId"]);
      expect(database.outbox.schema.primKey.src).toBe("[ownerId+mutationId]");
      expect(database.outbox.schema.indexes.map(({ src }) => src)).toEqual([
        "ownerId",
        "[ownerId+sequenceKey]",
        "[ownerId+taskId]"
      ]);
      expect(database.meta.schema.primKey.src).toBe("ownerId");
      expect(database.meta.schema.indexes).toEqual([]);
      expect(database.conflicts.schema.primKey.src).toBe("[ownerId+mutationId]");
      expect(database.conflicts.schema.indexes.map(({ src }) => src)).toEqual([
        "ownerId",
        "[ownerId+taskId]"
      ]);
      expect(database.calendarEventRanges.schema.primKey.src).toBe("[ownerId+startDate+endDate]");
      expect(database.calendarEventRanges.schema.indexes.map(({ src }) => src)).toEqual([
        "ownerId",
        "[ownerId+startDate]"
      ]);
      expect(database.attachmentThumbnails.schema.primKey.src).toBe("[ownerId+attachmentId]");
      expect(database.attachmentThumbnails.schema.indexes.map(({ src }) => src)).toEqual([
        "ownerId",
        "[ownerId+cachedAt]"
      ]);
    } finally {
      database.close();
      await indexedDB.deleteDatabase(databaseName);
    }
  });

  it.each([1, 2] as const)(
    "preserves durable records while upgrading schema version %s to version 4",
    async (legacyVersion) => {
      const factory = new IDBFactory();
      const databaseName = `replica-storage-upgrade-v${legacyVersion}-${crypto.randomUUID()}`;
      const legacy = new LegacyReplicaDatabase(databaseName, legacyVersion, factory);
      await legacy.open();
      try {
        await legacy.tasks.put(legacyRecords.task);
        await legacy.outbox.put(legacyRecords.outbox);
        await legacy.meta.put(legacyRecords.meta);
        await legacy.conflicts.put(legacyRecords.conflict);
        if (legacyVersion === 2) {
          await legacy.calendarEventRanges.put(legacyRecords.calendarRange);
          expect(await legacy.calendarEventRanges.count()).toBe(1);
        }
      } finally {
        legacy.close();
      }

      const upgraded = new ReplicaDatabase(databaseName, factory, IDBKeyRange);
      try {
        await upgraded.open();

        expect(upgraded.verno).toBe(4);
        expect(await upgraded.tasks.toArray()).toEqual([legacyRecords.task]);
        expect(await upgraded.outbox.toArray()).toEqual([legacyRecords.outbox]);
        expect(await upgraded.meta.toArray()).toEqual([legacyRecords.meta]);
        expect(await upgraded.conflicts.toArray()).toEqual([legacyRecords.conflict]);
        expect(await upgraded.calendarEventRanges.count()).toBe(0);
        expect(await upgraded.attachmentThumbnails.count()).toBe(0);
      } finally {
        upgraded.close();
        await factory.deleteDatabase(databaseName);
      }
    }
  );
});
