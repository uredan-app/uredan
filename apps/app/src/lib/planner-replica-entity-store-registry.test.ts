import { IDBFactory } from "fake-indexeddb";
import { afterEach } from "vitest";

import {
  createPlannerReplica,
  describe,
  expect,
  IDBKeyRange,
  indexedDB,
  it,
  options,
  ownerId
} from "./planner-replica-test-support";
import { resetEntityHistory } from "./planner-replica/entities";
import { preparePlannerReplicaForSessionEnd, purgePlannerReplica } from "./planner-replica/session";
import {
  REPLICA_ENTITY_STORES,
  REPLICA_OWNER_DATA_STORES,
  REPLICA_OWNER_STORES,
  ReplicaDatabase,
  replicaEntityStoreTables,
  replicaOwnerStoreTables,
  TASK_PROJECTION_VERSION,
  transactionTables,
  type ReplicaAttachmentBlobRecord,
  type ReplicaAttachmentRecord,
  type ReplicaStatusCatalogRecord
} from "./planner-replica/storage";

/**
 * The owner-store registry (ADR 0055, ADR 0056): every path that clears or sweeps an owner's
 * rows iterates `REPLICA_OWNER_STORES`, and every path that resets or applies entity state
 * iterates its entity part, `REPLICA_ENTITY_STORES`. Schema 6's `statusCatalogs` and schema 7's
 * `attachments` are entity stores; schema 7's `attachmentBlobs` holds this device's own files,
 * so it is cleared with the owner but never reset. A later store is added the same way.
 */

/** Stores the clearing paths name directly: task state, the queue, metadata, caches, staging. */
const NAMED_STORES = [
  "attachmentThumbnails",
  "calendarEventRanges",
  "conflicts",
  "entityStages",
  "meta",
  "outbox",
  "tasks"
];

const databases: string[] = [];
afterEach(async () => {
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

async function openReplica() {
  const databaseName = `replica-entity-stores-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(options(databaseName, { syncLeadership: false } as never));
  await replica.initialize();
  const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
  return { replica, database, databaseName };
}

function catalog(owner: string, id: string, listId = ""): ReplicaStatusCatalogRecord {
  return {
    ownerId: owner,
    id,
    listId,
    entity: {
      id,
      listId: listId || null,
      inherited: false,
      enabled: true,
      assignByDefault: false,
      version: 1,
      statuses: [],
      createdAt: "2026-12-12T10:00:00.000Z",
      updatedAt: "2026-12-12T10:00:00.000Z"
    },
    revision: "3"
  };
}

function descriptor(owner: string, id: string): ReplicaAttachmentRecord {
  return {
    ownerId: owner,
    id,
    taskId: "task-one",
    entity: {
      id,
      taskId: "task-one",
      filename: "brief.pdf",
      contentType: "application/pdf",
      sizeBytes: 9,
      createdAt: "2026-07-28T12:00:00.000Z"
    },
    revision: "5"
  };
}

/** A file kept until it uploads, with real bytes so a test can tell whose bytes are left. */
function pendingFile(
  owner: string,
  attachmentId: string,
  bytes: string
): ReplicaAttachmentBlobRecord {
  return {
    ownerId: owner,
    attachmentId,
    taskId: "task-one",
    blob: new Blob([bytes], { type: "application/pdf" }),
    filename: "waiting.pdf",
    contentType: "application/pdf",
    sizeBytes: bytes.length,
    sha256: "0".repeat(64),
    state: "stored",
    createdAt: "2026-07-28T12:00:00.000Z"
  };
}

async function fileBytes(database: ReplicaDatabase) {
  const records = await database.attachmentBlobs.toArray();
  return Promise.all(
    records.map(async (record) => [record.ownerId, record.attachmentId, await record.blob.text()])
  );
}

describe("the replica entity-store registry", () => {
  it("registers every store the schema declares beyond the named ones, and only those", async () => {
    const { replica, database } = await openReplica();
    await database.open();
    const registered = database.tables
      .map(({ name }) => name)
      .filter((name) => !NAMED_STORES.includes(name))
      .sort();
    const tables = (stores: readonly { table: string }[]) => stores.map(({ table }) => table);
    expect(tables(REPLICA_OWNER_STORES).sort()).toEqual(registered);
    // Entity stores and owner data stores are disjoint, and together they are the registry.
    expect(tables(REPLICA_OWNER_DATA_STORES)).toEqual(["attachmentBlobs"]);
    expect(tables(REPLICA_OWNER_STORES)).toEqual([
      ...tables(REPLICA_ENTITY_STORES),
      ...tables(REPLICA_OWNER_DATA_STORES)
    ]);
    expect(tables(REPLICA_ENTITY_STORES)).toContain("attachments");
    expect(tables(REPLICA_ENTITY_STORES)).not.toContain("attachmentBlobs");
    expect(replicaEntityStoreTables(database).map(({ name }) => name)).toEqual(
      tables(REPLICA_ENTITY_STORES)
    );
    expect(replicaOwnerStoreTables(database).map(({ name }) => name)).toEqual(
      tables(REPLICA_OWNER_STORES)
    );
    replica.close();
    database.close();
  });

  it("keys every registered store's owner by `ownerId`, never inside a compound key", async () => {
    const { replica, database } = await openReplica();
    await database.open();
    for (const { table } of REPLICA_OWNER_STORES) {
      const { schema } = database.table(table);
      // Owner discovery reads unique `ownerId` values: an index, or the whole primary key.
      const ownerKeyed =
        schema.primKey.keyPath === "ownerId" ||
        schema.indexes.some(({ keyPath }) => keyPath === "ownerId");
      expect([table, ownerKeyed]).toEqual([table, true]);
    }
    replica.close();
    database.close();
  });

  it("sweeps staged entity pages of owners without a live session when a session activates", async () => {
    const { replica, database, databaseName } = await openReplica();
    replica.close();
    const stage = (owner: string, id: string) => ({
      ownerId: owner,
      entityKind: "list" as const,
      id,
      revision: "4",
      entity: null
    });
    // Only staged pages are left for owner-two, from a build that predates the entity stores.
    await database.entityStages.bulkPut([
      stage("owner-two", "list-two"),
      stage(ownerId, "list-own")
    ]);

    const next = createPlannerReplica(options(databaseName, { syncLeadership: false } as never));
    await next.initialize();
    expect(await database.entityStages.toArray()).toEqual([stage(ownerId, "list-own")]);
    next.close();
    database.close();
  });

  it("reports a purge for an owner whose only rows left are entity rows", async () => {
    const { replica, database, databaseName } = await openReplica();
    replica.close();
    await database.statusCatalogs.put(catalog("owner-two", "catalog-two"));
    const purgeOptions = { databaseName, indexedDB, IDBKeyRange };
    await expect(purgePlannerReplica("owner-two", purgeOptions)).resolves.toBe(true);
    expect(await database.statusCatalogs.where("ownerId").equals("owner-two").count()).toBe(0);
    await expect(purgePlannerReplica("owner-two", purgeOptions)).resolves.toBe(false);
    database.close();
  });

  it("clears the owner's status catalogs on sign-out and keeps another owner's", async () => {
    const { replica, database } = await openReplica();
    await database.statusCatalogs.bulkPut([
      catalog(ownerId, "catalog-global"),
      catalog(ownerId, "catalog-list", "list-one"),
      catalog("owner-two", "catalog-other")
    ]);
    await replica.purge();
    expect(await database.statusCatalogs.toArray()).toEqual([
      catalog("owner-two", "catalog-other")
    ]);
    database.close();
  });

  it("sweeps status catalogs of owners without a live session when a session activates", async () => {
    const { replica, database, databaseName } = await openReplica();
    replica.close();
    // owner-two signed out on a build without this store; owner-three is ending its session.
    await database.meta.put({
      ...(await database.meta.get(ownerId))!,
      ownerId: "owner-three",
      sessionEnding: true
    });
    await database.statusCatalogs.bulkPut([
      catalog("owner-two", "catalog-two"),
      catalog("owner-three", "catalog-three"),
      catalog(ownerId, "catalog-own")
    ]);

    const next = createPlannerReplica(options(databaseName, { syncLeadership: false } as never));
    await next.initialize();
    expect(await database.statusCatalogs.toArray()).toEqual([catalog(ownerId, "catalog-own")]);
    next.close();
    database.close();
  });

  it("marks status catalogs provisional when the task history is replaced", async () => {
    const { replica, database, databaseName } = await openReplica();
    replica.close();
    await database.statusCatalogs.put(catalog(ownerId, "catalog-global"));
    // A projection-version change re-pulls the tasks and replaces the entity history.
    await database.meta.update(ownerId, { taskProjectionVersion: TASK_PROJECTION_VERSION - 1 });

    const reopened = createPlannerReplica(
      options(databaseName, { syncLeadership: false } as never)
    );
    await reopened.initialize();
    expect(await database.statusCatalogs.get([ownerId, "catalog-global"])).toEqual({
      ...catalog(ownerId, "catalog-global"),
      provisional: true
    });
    reopened.close();
    database.close();
  });

  it("marks every registered store's rows provisional in one reset, for the owner only", async () => {
    const { replica, database } = await openReplica();
    replica.close();
    await database.statusCatalogs.bulkPut([
      catalog(ownerId, "catalog-global"),
      catalog("owner-two", "catalog-other")
    ]);
    await database.lists.put({
      ownerId,
      id: "list-one",
      revision: "2",
      entity: { name: "Errands" } as never
    });
    await database.transaction(
      "rw",
      [...replicaEntityStoreTables(database), database.entityStages],
      async (transaction) => {
        await resetEntityHistory(transactionTables(transaction), ownerId);
      }
    );
    expect((await database.statusCatalogs.get([ownerId, "catalog-global"]))?.provisional).toBe(
      true
    );
    expect((await database.lists.get([ownerId, "list-one"]))?.provisional).toBe(true);
    expect(
      (await database.statusCatalogs.get(["owner-two", "catalog-other"]))?.provisional
    ).toBeUndefined();
    database.close();
  });

  it("clears the owner's attachment descriptors and file bytes on sign-out, and keeps another owner's", async () => {
    const { replica, database } = await openReplica();
    await database.attachments.bulkPut([
      descriptor(ownerId, "file-own"),
      descriptor("owner-two", "file-other")
    ]);
    await database.attachmentBlobs.bulkPut([
      pendingFile(ownerId, "file-own", "own bytes"),
      pendingFile("owner-two", "file-other", "other bytes")
    ]);
    await replica.purge();
    expect(await database.attachments.toArray()).toEqual([descriptor("owner-two", "file-other")]);
    expect(await fileBytes(database)).toEqual([["owner-two", "file-other", "other bytes"]]);
    database.close();
  });

  it("keeps waiting files while sign-out is blocked by queued work, and fences both together", async () => {
    const { replica, database, databaseName } = await openReplica();
    replica.close();
    const meta = (await database.meta.get(ownerId))!;
    // A queued change: the outbox record every waiting file keeps until its add settles.
    await database.outbox.put({
      ownerId,
      mutationId: "mutation-one",
      taskId: "task-one",
      entityKey: "task:task-one",
      sequenceKey: "0001",
      mutation: { kind: "create" }
    } as never);
    await database.attachmentBlobs.put(pendingFile(ownerId, "file-own", "own bytes"));
    const endOptions = {
      databaseName,
      indexedDB,
      IDBKeyRange,
      sessionBinding: meta.sessionBinding ?? "binding"
    };

    await expect(preparePlannerReplicaForSessionEnd(ownerId, endOptions)).resolves.toMatchObject({
      status: "blocked"
    });
    expect(await fileBytes(database)).toEqual([[ownerId, "file-own", "own bytes"]]);

    await expect(
      preparePlannerReplicaForSessionEnd(ownerId, { ...endOptions, discardPending: true })
    ).resolves.toMatchObject({ status: "cleared", fenced: true });
    expect(await database.outbox.where("ownerId").equals(ownerId).count()).toBe(0);
    expect(await database.attachmentBlobs.count()).toBe(0);
    database.close();
  });

  it("reports a purge for an owner whose only rows left are waiting files", async () => {
    const { replica, database, databaseName } = await openReplica();
    replica.close();
    await database.attachmentBlobs.put(pendingFile("owner-two", "file-two", "two"));
    const purgeOptions = { databaseName, indexedDB, IDBKeyRange };
    await expect(purgePlannerReplica("owner-two", purgeOptions)).resolves.toBe(true);
    expect(await database.attachmentBlobs.count()).toBe(0);
    await expect(purgePlannerReplica("owner-two", purgeOptions)).resolves.toBe(false);
    database.close();
  });

  it("sweeps attachment rows of owners without a live session when a session activates", async () => {
    const { replica, database, databaseName } = await openReplica();
    replica.close();
    // owner-two signed out on a build without these stores; owner-three is ending its session.
    await database.meta.put({
      ...(await database.meta.get(ownerId))!,
      ownerId: "owner-three",
      sessionEnding: true
    });
    await database.attachments.bulkPut([
      descriptor("owner-two", "file-two"),
      descriptor(ownerId, "file-own")
    ]);
    await database.attachmentBlobs.bulkPut([
      pendingFile("owner-two", "file-two", "two"),
      pendingFile("owner-three", "file-three", "three"),
      pendingFile(ownerId, "file-own", "own")
    ]);

    const next = createPlannerReplica(options(databaseName, { syncLeadership: false } as never));
    await next.initialize();
    expect(await database.attachments.toArray()).toEqual([descriptor(ownerId, "file-own")]);
    expect(await fileBytes(database)).toEqual([[ownerId, "file-own", "own"]]);
    next.close();
    database.close();
  });

  it("marks attachment descriptors provisional when the history is replaced, but never waiting files", async () => {
    const { replica, database, databaseName } = await openReplica();
    replica.close();
    await database.attachments.put(descriptor(ownerId, "file-own"));
    await database.attachmentBlobs.put(pendingFile(ownerId, "file-own", "own"));
    // A projection-version change re-pulls the tasks and replaces the entity history.
    await database.meta.update(ownerId, { taskProjectionVersion: TASK_PROJECTION_VERSION - 1 });

    const reopened = createPlannerReplica(
      options(databaseName, { syncLeadership: false } as never)
    );
    await reopened.initialize();
    expect(await database.attachments.get([ownerId, "file-own"])).toEqual({
      ...descriptor(ownerId, "file-own"),
      provisional: true
    });
    const [file] = await database.attachmentBlobs.toArray();
    expect(file).not.toHaveProperty("provisional");
    expect(await file!.blob.text()).toBe("own");
    reopened.close();
    database.close();
  });
});

/**
 * Derived from the declared schema rather than a list, so a later owner-scoped store that is
 * neither registered nor named by the clearing paths fails here.
 */
describe("every owner-scoped store the schema declares", () => {
  function keyPaths(table: ReplicaDatabase["tables"][number]): string[] {
    const paths = [table.schema.primKey, ...table.schema.indexes].flatMap(({ keyPath }) =>
      keyPath === undefined ? [] : Array.isArray(keyPath) ? keyPath : [keyPath]
    );
    return [...new Set(paths)];
  }

  function rowFor(table: ReplicaDatabase["tables"][number], owner: string) {
    const row: Record<string, unknown> = {};
    for (const path of keyPaths(table)) row[path] = path === "ownerId" ? owner : `${path}-1`;
    return row;
  }

  it.each(["purge", "session-end"] as const)(
    "is cleared for exactly one owner by %s",
    async (path) => {
      const factory = new IDBFactory();
      const name = `replica-owner-stores-${crypto.randomUUID()}`;
      const database = new ReplicaDatabase(name, factory, IDBKeyRange);
      await database.open();
      const ownerScoped = database.tables.filter(
        (table) => table.name !== "meta" && keyPaths(table).includes("ownerId")
      );
      expect(ownerScoped.map(({ name: table }) => table)).toEqual(
        expect.arrayContaining(["tasks", "outbox", "attachments", "attachmentBlobs"])
      );
      for (const table of ownerScoped) {
        await table.bulkPut([rowFor(table, "owner-a"), rowFor(table, "owner-b")]);
      }
      await database.meta.bulkPut([
        { ownerId: "owner-a", sessionBinding: "bind-a" } as never,
        { ownerId: "owner-b", sessionBinding: "bind-b" } as never
      ]);
      database.close();

      const clearOptions = { databaseName: name, indexedDB: factory, IDBKeyRange };
      if (path === "purge") {
        await expect(purgePlannerReplica("owner-a", clearOptions)).resolves.toBe(true);
      } else {
        await expect(
          preparePlannerReplicaForSessionEnd("owner-a", {
            ...clearOptions,
            discardPending: true,
            sessionBinding: "bind-a"
          })
        ).resolves.toMatchObject({ status: "cleared" });
      }

      await database.open();
      for (const table of ownerScoped) {
        const owners = (await table.toArray()).map((row) => String(row.ownerId));
        expect([table.name, owners]).toEqual([table.name, ["owner-b"]]);
      }
      database.close();
      await factory.deleteDatabase(name);
    }
  );
});
