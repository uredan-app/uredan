import { afterEach } from "vitest";

import {
  createPlannerReplica,
  describe,
  entitlement,
  expect,
  IDBKeyRange,
  indexedDB,
  instant,
  it,
  options,
  ownerId,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncTask } from "./planner-sync-protocol";
import { CONFLICT_RETRY_REBUILDERS } from "./planner-replica/conflict-retry";
import { ReplicaDatabase, type PlannerReplicaConflict } from "./planner-replica/storage";

/**
 * `resolveConflict` and `CONFLICT_RETRY_REBUILDERS`: a registered kind is consulted before Retry
 * needs a task row, so an entity-addressed kind can register too, and it never also runs a
 * built-in kind's retry. These register stub rebuilders and remove them afterwards.
 */

const listA = "a0000000-0000-4000-8000-00000000000a";
const mutationId = "e0000000-0000-4000-8000-00000000000e";
const registry = CONFLICT_RETRY_REBUILDERS as Record<string, unknown>;

const databases: string[] = [];
afterEach(async () => {
  delete registry["list-rename"];
  delete registry["set-completion"];
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

function body(values: Record<string, unknown> = {}) {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    results: [],
    changes: [],
    cursor: "5",
    continuation: null,
    hasMore: false,
    serverNow: instant,
    entitlement,
    ...values
  };
}

/** A replica whose server answers every upload with a `changed-field` conflict on `serverTask`. */
async function replicaWith(seed: SyncTask | null, serverTask: SyncTask | null = null) {
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const reply = body({
      results: request.mutations.map((mutation) => ({
        mutationId: mutation.mutationId,
        status: "conflict",
        reason: "changed-field",
        fields: ["completion"],
        serverTask
      }))
    });
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": "v1" }
    });
  });
  const databaseName = `replica-conflict-retry-registry-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, {
      initialTasks: seed ? [seed] : [],
      fetch: fetcher as typeof fetch,
      syncLeadership: false
    } as never)
  );
  await replica.initialize();
  return { replica, database: new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange) };
}

/** A `changed-field` conflict on an entity-addressed change, which has no task row. */
function entityConflict(): PlannerReplicaConflict {
  return {
    ownerId,
    mutationId,
    taskId: listA,
    entityKey: `list:${listA}`,
    mutation: {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      entityKind: "list",
      entityId: listA,
      baseRevision: "3",
      kind: "list-rename",
      name: "Errands",
      mutationId,
      clientId: "c0000000-0000-4000-8000-00000000000c",
      clientSequence: "1"
    } as never,
    status: "conflict",
    reason: "changed-field",
    fields: ["name"],
    taskTitle: "Errands",
    localTask: null,
    serverTask: null,
    createdAt: instant
  };
}

describe("resolveConflict with CONFLICT_RETRY_REBUILDERS", () => {
  it("retries a registered entity-addressed kind, which has no task row", async () => {
    const { replica, database } = await replicaWith(null);
    await database.conflicts.put(entityConflict());
    await replica.initialize();

    // Unregistered, Retry needs a task row and keeps the conflict.
    expect(await replica.resolveConflict(mutationId, "retry")).toBe(false);
    expect(await database.conflicts.count()).toBe(1);

    const rebuild = vi.fn(async () => "queued" as const);
    registry["list-rename"] = rebuild;
    expect(await replica.resolveConflict(mutationId, "retry")).toBe(true);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(rebuild).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "list-rename", entityId: listA, name: "Errands" }),
      replica
    );
    expect(await database.conflicts.count()).toBe(0);
    expect(replica.getSnapshot().conflicts).toEqual([]);
    replica.close();
  });

  it("keeps the conflict when a registered kind cannot rebuild it", async () => {
    const { replica, database } = await replicaWith(null);
    await database.conflicts.put(entityConflict());
    await replica.initialize();
    const rebuild = vi.fn(async () => "unavailable" as const);
    registry["list-rename"] = rebuild;

    expect(await replica.resolveConflict(mutationId, "retry")).toBe(false);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(replica.getSnapshot().conflicts.map((conflict) => conflict.mutationId)).toEqual([
      mutationId
    ]);
    // Discard still removes it, without consulting the registry.
    expect(await replica.resolveConflict(mutationId, "discard")).toBe(true);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(await database.conflicts.count()).toBe(0);
    replica.close();
  });

  it("runs only the registered rebuild for a kind that also has a built-in retry", async () => {
    const seed = task();
    const { replica } = await replicaWith(seed, task({ revision: "4", completedAt: instant }));
    await replica.setCompletion(seed.id, true);
    await replica.sync();
    const [conflict] = replica.getSnapshot().conflicts;
    expect(conflict).toMatchObject({ mutation: { kind: "set-completion" } });

    // The built-in retry would queue `set-completion` again; the registered one queues nothing.
    const rebuild = vi.fn(async () => "unchanged" as const);
    registry["set-completion"] = rebuild;
    expect(await replica.resolveConflict(conflict!.mutationId, "retry")).toBe(true);
    expect(rebuild).toHaveBeenCalledTimes(1);
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    expect(replica.getSnapshot().conflicts).toEqual([]);
    replica.close();
  });
});
