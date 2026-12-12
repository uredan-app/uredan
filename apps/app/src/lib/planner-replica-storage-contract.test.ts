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

  it("keeps schema version 7 store and index declarations stable", async () => {
    const databaseName = `replica-storage-contract-${crypto.randomUUID()}`;
    const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
    try {
      await database.open();
      expect(database.verno).toBe(7);
      expect(database.tables.map(({ name }) => name).sort()).toEqual([
        "attachmentBlobs",
        "attachmentThumbnails",
        "attachments",
        "calendarEventRanges",
        "conflicts",
        "entityStages",
        "labels",
        "lists",
        "meta",
        "outbox",
        "plannerPreferences",
        "savedViews",
        "statusCatalogs",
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
      expect(database.statusCatalogs.schema.primKey.src).toBe("[ownerId+id]");
      expect(database.statusCatalogs.schema.indexes.map(({ src }) => src)).toEqual([
        "ownerId",
        "[ownerId+listId]"
      ]);
      expect(database.attachments.schema.primKey.src).toBe("[ownerId+id]");
      expect(database.attachments.schema.indexes.map(({ src }) => src)).toEqual([
        "ownerId",
        "[ownerId+taskId]"
      ]);
      expect(database.attachmentBlobs.schema.primKey.src).toBe("[ownerId+attachmentId]");
      expect(database.attachmentBlobs.schema.indexes.map(({ src }) => src)).toEqual(["ownerId"]);
    } finally {
      database.close();
      await indexedDB.deleteDatabase(databaseName);
    }
  });

  it.each([1, 2] as const)(
    "preserves durable records while upgrading schema version %s to version 7",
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

        expect(upgraded.verno).toBe(7);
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
        expect(await upgraded.statusCatalogs.count()).toBe(0);
        expect(await upgraded.attachments.count()).toBe(0);
        expect(await upgraded.attachmentBlobs.count()).toBe(0);
        expect(await upgraded.calendarEventRanges.count()).toBe(0);
        expect(await upgraded.attachmentThumbnails.count()).toBe(0);
      } finally {
        upgraded.close();
        await factory.deleteDatabase(databaseName);
      }
    }
  );

  it("upgrades version 5 with an empty status catalog store and every entity row kept", async () => {
    const factory = new IDBFactory();
    const databaseName = `replica-storage-upgrade-v5-${crypto.randomUUID()}`;
    const legacy = new Dexie(databaseName, { indexedDB: factory, IDBKeyRange });
    legacy.version(5).stores({
      tasks: "[ownerId+id], ownerId",
      outbox:
        "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId], [ownerId+entityKey]",
      meta: "ownerId",
      conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId], [ownerId+entityKey]",
      calendarEventRanges: "[ownerId+startDate+endDate], ownerId, [ownerId+startDate]",
      attachmentThumbnails: "[ownerId+attachmentId], ownerId, [ownerId+cachedAt]",
      lists: "[ownerId+id], ownerId",
      labels: "[ownerId+id], ownerId, [ownerId+listId]",
      savedViews: "[ownerId+id], ownerId",
      plannerPreferences: "ownerId",
      trashedTasks: "[ownerId+id], ownerId",
      entityStages: "[ownerId+entityKind+id], ownerId, [ownerId+entityKind]"
    });
    await legacy.open();
    const row = (ownerId: string, id: string, entity: unknown) => ({
      ownerId,
      id,
      entity,
      revision: "3"
    });
    const rows = {
      lists: [row("owner-one", "list-one", { name: "Errands" })],
      labels: [{ ...row("owner-two", "label-one", { name: "Calls" }), listId: "" }],
      savedViews: [row("owner-one", "view-one", { name: "Today" })],
      plannerPreferences: [row("owner-two", "singleton", { dailyCapacityMinutes: 360 })],
      trashedTasks: [row("owner-one", "task-two", { title: "Old" })],
      entityStages: [
        {
          ownerId: "owner-two",
          entityKind: "list",
          id: "list-two",
          revision: "4",
          entity: { name: "Staged" }
        }
      ]
    };
    try {
      await legacy.table("meta").put(legacyRecords.meta);
      for (const [table, records] of Object.entries(rows)) {
        await legacy.table(table).bulkPut(records);
      }
    } finally {
      legacy.close();
    }

    const upgraded = new ReplicaDatabase(databaseName, factory, IDBKeyRange);
    try {
      await upgraded.open();
      expect(upgraded.verno).toBe(7);
      // Nothing from another store or owner is copied into the new stores.
      expect(await upgraded.statusCatalogs.count()).toBe(0);
      expect(await upgraded.attachments.count()).toBe(0);
      expect(await upgraded.attachmentBlobs.count()).toBe(0);
      for (const [table, records] of Object.entries(rows)) {
        expect(await upgraded.table(table).toArray()).toEqual(records);
      }
      expect(await upgraded.meta.toArray()).toEqual([legacyRecords.meta]);
    } finally {
      upgraded.close();
      await factory.deleteDatabase(databaseName);
    }
  });

  it("upgrades version 6 with empty attachment stores and every row kept", async () => {
    const factory = new IDBFactory();
    const databaseName = `replica-storage-upgrade-v6-${crypto.randomUUID()}`;
    const legacy = new Dexie(databaseName, { indexedDB: factory, IDBKeyRange });
    legacy.version(6).stores({
      tasks: "[ownerId+id], ownerId",
      outbox:
        "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId], [ownerId+entityKey]",
      meta: "ownerId",
      conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId], [ownerId+entityKey]",
      calendarEventRanges: "[ownerId+startDate+endDate], ownerId, [ownerId+startDate]",
      attachmentThumbnails: "[ownerId+attachmentId], ownerId, [ownerId+cachedAt]",
      lists: "[ownerId+id], ownerId",
      labels: "[ownerId+id], ownerId, [ownerId+listId]",
      savedViews: "[ownerId+id], ownerId",
      plannerPreferences: "ownerId",
      trashedTasks: "[ownerId+id], ownerId",
      entityStages: "[ownerId+entityKind+id], ownerId, [ownerId+entityKind]",
      statusCatalogs: "[ownerId+id], ownerId, [ownerId+listId]"
    });
    await legacy.open();
    const rows = {
      tasks: [legacyRecords.task],
      outbox: [{ ...legacyRecords.outbox, entityKey: "task:task-one" }],
      conflicts: [{ ...legacyRecords.conflict, entityKey: "task:task-one" }],
      attachmentThumbnails: [
        {
          ownerId: "owner-one",
          attachmentId: "attachment-one",
          dataUrl: "data:image/png;base64,AA==",
          cachedAt: "2026-07-28T12:00:00.000Z"
        }
      ],
      lists: [{ ownerId: "owner-one", id: "list-one", entity: { name: "Errands" }, revision: "3" }],
      statusCatalogs: [
        { ownerId: "owner-two", id: "catalog-one", listId: "", entity: {}, revision: "4" }
      ]
    };
    try {
      await legacy.table("meta").put(legacyRecords.meta);
      for (const [table, records] of Object.entries(rows)) {
        await legacy.table(table).bulkPut(records);
      }
    } finally {
      legacy.close();
    }

    const upgraded = new ReplicaDatabase(databaseName, factory, IDBKeyRange);
    try {
      await upgraded.open();
      expect(upgraded.verno).toBe(7);
      // Nothing from another store or owner is copied into the new stores: the thumbnail cache
      // and the queued work stay where they are.
      expect(await upgraded.attachments.count()).toBe(0);
      expect(await upgraded.attachmentBlobs.count()).toBe(0);
      for (const [table, records] of Object.entries(rows)) {
        expect(await upgraded.table(table).toArray()).toEqual(records);
      }
      expect(await upgraded.meta.toArray()).toEqual([legacyRecords.meta]);
    } finally {
      upgraded.close();
      await factory.deleteDatabase(databaseName);
    }
  });

  it("upgrades version 4 with empty entity stores and keeps the metadata catalog", async () => {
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
      lists: [{ id: "list-one", name: "Errands", icon: null, colorToken: "teal", version: 3 }],
      globalLabels: [{ id: "label-one", name: "Calls", version: 2 }],
      listLabels: []
    };
    try {
      await legacy.table("meta").put({ ...legacyRecords.meta, taskMetadataCatalog: catalog });
    } finally {
      legacy.close();
    }

    const upgraded = new ReplicaDatabase(databaseName, factory, IDBKeyRange);
    try {
      await upgraded.open();
      // No copy of List or label names: a build that predates these stores could not clear it.
      for (const table of [
        upgraded.lists,
        upgraded.labels,
        upgraded.savedViews,
        upgraded.plannerPreferences,
        upgraded.trashedTasks,
        upgraded.entityStages,
        upgraded.statusCatalogs,
        upgraded.attachments,
        upgraded.attachmentBlobs
      ]) {
        expect(await table.count()).toBe(0);
      }
      // The blob stays for builds that predate the entity stores.
      expect((await upgraded.meta.get("owner-one"))?.taskMetadataCatalog).toEqual(catalog);
    } finally {
      upgraded.close();
      await factory.deleteDatabase(databaseName);
    }
  });

  /**
   * Rollback (ADR 0056, "Rollout and rollback"): a build on schema 6 opens a database this build
   * upgraded to 7. Dexie 4 catches the `VersionError`, reopens at the version on disk, and accepts
   * it because schema 6's declarations are a subset of 7's. So a plain revert keeps the queue.
   */
  it("lets a schema 6 build read and write the queue of a schema 7 database, and keeps the new stores", async () => {
    const factory = new IDBFactory();
    const databaseName = `replica-storage-rollback-v7-${crypto.randomUUID()}`;
    const current = new ReplicaDatabase(databaseName, factory, IDBKeyRange);
    const waitingFile = {
      ownerId: "owner-one",
      attachmentId: "attachment-one",
      taskId: "task-one",
      blob: new Blob(["waiting bytes"], { type: "application/pdf" }),
      filename: "waiting.pdf",
      contentType: "application/pdf",
      sizeBytes: 13,
      sha256: "0".repeat(64),
      state: "stored" as const,
      createdAt: "2026-07-28T12:00:00.000Z"
    };
    const queued = { ...legacyRecords.outbox, entityKey: "task:task-one" };
    try {
      await current.open();
      await current.meta.put(legacyRecords.meta as never);
      await current.outbox.put(queued as never);
      await current.attachmentBlobs.put(waitingFile);
    } finally {
      current.close();
    }

    const schemaSix = new Dexie(databaseName, { indexedDB: factory, IDBKeyRange });
    schemaSix.version(6).stores({
      tasks: "[ownerId+id], ownerId",
      outbox:
        "[ownerId+mutationId], ownerId, [ownerId+sequenceKey], [ownerId+taskId], [ownerId+entityKey]",
      meta: "ownerId",
      conflicts: "[ownerId+mutationId], ownerId, [ownerId+taskId], [ownerId+entityKey]",
      calendarEventRanges: "[ownerId+startDate+endDate], ownerId, [ownerId+startDate]",
      attachmentThumbnails: "[ownerId+attachmentId], ownerId, [ownerId+cachedAt]",
      lists: "[ownerId+id], ownerId",
      labels: "[ownerId+id], ownerId, [ownerId+listId]",
      savedViews: "[ownerId+id], ownerId",
      plannerPreferences: "ownerId",
      trashedTasks: "[ownerId+id], ownerId",
      entityStages: "[ownerId+entityKind+id], ownerId, [ownerId+entityKind]",
      statusCatalogs: "[ownerId+id], ownerId, [ownerId+listId]"
    });
    const later = { ...queued, mutationId: "mutation-two", sequenceKey: "00000000000000000002" };
    try {
      await schemaSix.open();
      // It opened the on-disk schema 7 (native version 70) without upgrading or deleting it.
      expect(schemaSix.backendDB().version).toBe(70);
      const outbox = schemaSix.table("outbox");
      expect(
        await outbox.where("[ownerId+sequenceKey]").above(["owner-one", ""]).toArray()
      ).toEqual([queued]);
      await outbox.put(later);
      await schemaSix.table("meta").update("owner-one", { clientSequence: "8" });
      expect(await outbox.where("ownerId").equals("owner-one").count()).toBe(2);
    } finally {
      schemaSix.close();
    }

    const reopened = new ReplicaDatabase(databaseName, factory, IDBKeyRange);
    try {
      await reopened.open();
      expect(reopened.verno).toBe(7);
      expect(await reopened.outbox.toArray()).toEqual([queued, later]);
      expect((await reopened.meta.get("owner-one"))?.clientSequence).toBe("8");
      const [file] = await reopened.attachmentBlobs.toArray();
      expect(file).toMatchObject({ attachmentId: "attachment-one", state: "stored" });
      expect(await file!.blob.text()).toBe("waiting bytes");
    } finally {
      reopened.close();
      await factory.deleteDatabase(databaseName);
    }
  });
});
