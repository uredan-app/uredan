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
import { purgePlannerReplica } from "./planner-replica/session";
import {
  REPLICA_ENTITY_STORES,
  ReplicaDatabase,
  replicaEntityStoreTables,
  TASK_PROJECTION_VERSION,
  transactionTables,
  type ReplicaStatusCatalogRecord
} from "./planner-replica/storage";

/**
 * The entity-store registry (ADR 0055): every path that clears, sweeps, or resets entity state
 * iterates `REPLICA_ENTITY_STORES`, so schema 6's `statusCatalogs` store is covered without
 * naming it in any of them. A later store is added the same way.
 */

/** Stores that hold no entity rows: task state, the queue, metadata, caches, and staging. */
const NON_ENTITY_STORES = [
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

describe("the replica entity-store registry", () => {
  it("registers every entity store the schema declares, and only those", async () => {
    const { replica, database } = await openReplica();
    await database.open();
    const entityStores = database.tables
      .map(({ name }) => name)
      .filter((name) => !NON_ENTITY_STORES.includes(name))
      .sort();
    expect(REPLICA_ENTITY_STORES.map(({ table }) => table).sort()).toEqual(entityStores);
    expect(replicaEntityStoreTables(database).map(({ name }) => name)).toEqual(
      REPLICA_ENTITY_STORES.map(({ table }) => table)
    );
    replica.close();
    database.close();
  });

  it("keys every registered store's owner by `ownerId`, never inside a compound key", async () => {
    const { replica, database } = await openReplica();
    await database.open();
    for (const { table } of REPLICA_ENTITY_STORES) {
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
});
