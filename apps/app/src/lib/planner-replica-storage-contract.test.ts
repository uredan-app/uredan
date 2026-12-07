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
      taskProjectionVersion: 4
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

  it("keeps schema version 5 store and index declarations stable", async () => {
    const databaseName = `replica-storage-contract-${crypto.randomUUID()}`;
    const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
    try {
      await database.open();
      expect(database.verno).toBe(5);
      expect(database.tables.map(({ name }) => name).sort()).toEqual([
        "attachmentThumbnails",
        "calendarEventRanges",
        "conflicts",
        "entityStages",
        "labels",
        "lists",
        "meta",
        "outbox",
        "plannerPreferences",
        "savedViews",
        "tasks",
        "trashedTasks"
      ]);
      expect(database.tasks.schema.primKey.src).toBe("[ownerId+id]");
      expect(database.tasks.schema.indexes.map(({ src }) => src)).toEqual(["ownerId"]);
      expect(database.outbox.schema.primKey.src).toBe("[ownerId+mutationId]");
      expect(database.outbox.schema.indexes.map(({ src }) => src)).toEqual([
        "ownerId",
        "[ownerId+sequenceKey]",
        "[ownerId+taskId]",
        "[ownerId+entityKey]"
      ]);
      expect(database.meta.schema.primKey.src).toBe("ownerId");
      expect(database.meta.schema.indexes).toEqual([]);
      expect(database.conflicts.schema.primKey.src).toBe("[ownerId+mutationId]");
      expect(database.conflicts.schema.indexes.map(({ src }) => src)).toEqual([
        "ownerId",
        "[ownerId+taskId]",
        "[ownerId+entityKey]"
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
      for (const table of [database.lists, database.savedViews, database.trashedTasks]) {
        expect(table.schema.primKey.src).toBe("[ownerId+id]");
        expect(table.schema.indexes.map(({ src }) => src)).toEqual(["ownerId"]);
      }
      expect(database.labels.schema.primKey.src).toBe("[ownerId+id]");
      expect(database.labels.schema.indexes.map(({ src }) => src)).toEqual([
        "ownerId",
        "[ownerId+listId]"
      ]);
      expect(database.plannerPreferences.schema.primKey.src).toBe("ownerId");
      expect(database.plannerPreferences.schema.indexes).toEqual([]);
      expect(database.entityStages.schema.primKey.src).toBe("[ownerId+entityKind+id]");
      expect(database.entityStages.schema.indexes.map(({ src }) => src)).toEqual([
        "ownerId",
        "[ownerId+entityKind]"
      ]);
    } finally {
      database.close();
      await indexedDB.deleteDatabase(databaseName);
    }
  });

  it.each([1, 2] as const)(
    "preserves durable records while upgrading schema version %s to version 5",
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

        expect(upgraded.verno).toBe(5);
        expect(await upgraded.tasks.toArray()).toEqual([legacyRecords.task]);
        // Schema 5 backfills the entity key of queued work and conflicts (ADR 0055).
        expect(await upgraded.outbox.toArray()).toEqual([
          { ...legacyRecords.outbox, entityKey: "task:task-one" }
        ]);
        expect(await upgraded.meta.toArray()).toEqual([legacyRecords.meta]);
        expect(await upgraded.conflicts.toArray()).toEqual([
          { ...legacyRecords.conflict, entityKey: "task:task-one" }
        ]);
        expect(await upgraded.lists.count()).toBe(0);
        expect(await upgraded.calendarEventRanges.count()).toBe(0);
        expect(await upgraded.attachmentThumbnails.count()).toBe(0);
      } finally {
        upgraded.close();
        await factory.deleteDatabase(databaseName);
      }
    }
  );

  it("copies a version-4 metadata catalog into provisional List and label rows", async () => {
    const factory = new IDBFactory();
    const databaseName = `replica-storage-upgrade-v4-${crypto.randomUUID()}`;
    const legacy = new Dexie(databaseName, { indexedDB: factory, IDBKeyRange });
    legacy.version(4).stores({
      ...durableSchema,
      calendarEventRanges: "[ownerId+startDate+endDate], ownerId, [ownerId+startDate]",
      attachmentThumbnails: "[ownerId+attachmentId], ownerId, [ownerId+cachedAt]"
    });
    await legacy.open();
    const catalog = {
      schemaVersion: 1,
      savedAt: "2026-07-28T12:00:00.000Z",
      lists: [
        {
          id: "list-one",
          name: "Errands",
          icon: null,
          colorToken: "teal",
          version: 3,
          parentListId: null,
          archivedAt: null
        }
      ],
      globalLabels: [{ id: "label-one", name: "Calls", version: 2, colorToken: "rose" }],
      listLabels: [
        { id: "label-two", name: "Shop", version: 1, listId: "list-one", archived: true }
      ]
    };
    try {
      await legacy.table("meta").put({ ...legacyRecords.meta, taskMetadataCatalog: catalog });
    } finally {
      legacy.close();
    }

    const upgraded = new ReplicaDatabase(databaseName, factory, IDBKeyRange);
    try {
      await upgraded.open();
      expect(await upgraded.lists.toArray()).toEqual([
        {
          ownerId: "owner-one",
          id: "list-one",
          revision: "0",
          provisional: true,
          entity: {
            id: "list-one",
            name: "Errands",
            icon: null,
            colorToken: "teal",
            parentListId: null,
            sortKey: 0,
            archivedAt: null,
            hasCustomIcon: false,
            version: 3,
            createdAt: catalog.savedAt,
            updatedAt: catalog.savedAt
          }
        }
      ]);
      const labels = await upgraded.labels.toArray();
      expect(
        labels.map(({ id, listId, provisional, entity }) => [
          id,
          listId,
          provisional,
          entity.archivedAt
        ])
      ).toEqual([
        ["label-one", "", true, null],
        ["label-two", "list-one", true, catalog.savedAt]
      ]);
      expect(
        await upgraded.labels.where("[ownerId+listId]").equals(["owner-one", "list-one"]).count()
      ).toBe(1);
      // The blob stays for builds that predate the entity stores.
      expect((await upgraded.meta.get("owner-one"))?.taskMetadataCatalog).toEqual(catalog);
    } finally {
      upgraded.close();
      await factory.deleteDatabase(databaseName);
    }
  });
});
