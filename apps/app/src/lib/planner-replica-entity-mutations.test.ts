import { afterEach, vi } from "vitest";

vi.mock("./planner-sync-protocol/registry", async (importOriginal) => {
  const { withTestEntityMutations } = await import("./planner-sync-entity-test-registry");
  return withTestEntityMutations(await importOriginal());
});
vi.mock("./planner-sync-protocol/entity-schemas", async (importOriginal) => {
  const { withTestEntityMutationSchemas } = await import("./planner-sync-entity-test-registry");
  return withTestEntityMutationSchemas(await importOriginal());
});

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
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import { TestLockManager } from "./planner-replica-tab-test-support";
import {
  entitySyncMutationGate,
  PLANNER_SYNC_SCHEMA_VERSION,
  SYNC_MUTATION_GATES
} from "./planner-sync-protocol";
import { heldOutboxRecords } from "./planner-replica/entity-dependencies";
import {
  ENTITY_MUTATION_FOLDS,
  entityKindServed,
  foldSettledEntityMutation,
  projectEntities
} from "./planner-replica/entity-projection";
import {
  entityKindLabel,
  entityMutationTitle,
  uploadedMutation
} from "./planner-replica/queued-mutations";
import {
  PlannerReplicaClosedKindError,
  ReplicaDatabase,
  syncLockName,
  type PlannerReplicaConflict,
  type ReplicaOutboxRecord
} from "./planner-replica/storage";

/**
 * ADR 0055 B0 in the browser replica: entity-addressed mutations queued by entity key, settled
 * and conflicted by the rebase, the local cancel of an unsent `delete`, discarding a set-aside
 * entity create with its dependents, and the projected entity read. No entity kind is
 * registered yet, so these register test kinds (`planner-sync-entity-test-registry`) and a server
 * that advertises them.
 */

const listA = "a0000000-0000-4000-8000-00000000000a";
const taskId = "d0000000-0000-4000-8000-00000000000d";
const createMutationId = "e0000000-0000-4000-8000-00000000000e";
const labelOne = "b1000000-0000-4000-8000-0000000000b1";
const labelTwo = "b2000000-0000-4000-8000-0000000000b2";
const createOne = "e1000000-0000-4000-8000-0000000000e1";
const createTwo = "e2000000-0000-4000-8000-0000000000e2";

/** The test kinds, with both entity kinds switched on. */
const ADVERTISED = [
  "v1",
  "entity:list",
  "entity:label",
  "mutation:list-create",
  "mutation:list-rename",
  "mutation:list-move",
  "mutation:list-set-archived",
  "mutation:label-create"
].join(", ");

type ScriptedRequest = { body: PlannerSyncRequest; headers: Record<string, string> };
type Reply = { body: Record<string, unknown>; features?: string | null };

function list(id: string, name: string) {
  return {
    id,
    name,
    icon: null,
    colorToken: null,
    parentListId: null,
    sortKey: 1024,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: instant,
    updatedAt: instant
  };
}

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

const databases: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  delete (ENTITY_MUTATION_FOLDS as Record<string, unknown>).list;
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

async function replicaWith(
  script: (request: ScriptedRequest, call: number) => Reply | Promise<Reply> = () => ({
    body: body()
  }),
  overrides: Record<string, unknown> = {}
) {
  const databaseName = `replica-entity-mutations-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const requests: ScriptedRequest[] = [];
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = {
      body: JSON.parse(String(init?.body)) as PlannerSyncRequest,
      headers: { ...(init?.headers as Record<string, string>) }
    };
    requests.push(request);
    const reply = await script(request, requests.length);
    const headers: Record<string, string> = { "content-type": "application/json" };
    const advertised = reply.features === undefined ? ADVERTISED : reply.features;
    if (advertised !== null) headers["x-uredan-sync-features"] = advertised;
    return new Response(JSON.stringify(reply.body), { status: 200, headers });
  });
  const replica = createPlannerReplica(
    options(databaseName, {
      fetch: fetcher as typeof fetch,
      syncLeadership: false,
      ...overrides
    } as never)
  );
  await replica.initialize();
  const database = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
  return { replica, requests, database, databaseName };
}

/** A replica that learned the advertisement, as the first sync of a session does. */
async function advertisedReplica(...args: Parameters<typeof replicaWith>) {
  const harness = await replicaWith(...args);
  await harness.replica.sync();
  return harness;
}

/** An empty snapshot page at revision 5 for every kind the request asks to bootstrap. */
function snapshotPages(request: ScriptedRequest) {
  const header = request.headers["x-uredan-sync-entity-snapshot"];
  if (!header) return {};
  return {
    entitySnapshots: header
      .split(",")
      .map((item) => item.trim().split("@")[0]!)
      .map((entityKind) => ({ entityKind, revision: "5", entities: [], next: null }))
  };
}

const listMutation = (kind: string, values: Record<string, unknown> = {}) => ({
  schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
  entityKind: "list" as const,
  entityId: listA,
  baseRevision: kind === "list-create" ? null : "3",
  kind: kind as `list-${string}`,
  ...values
});

function listCreateConflict(
  status: PlannerReplicaConflict["status"],
  mutationId = createMutationId,
  kind = "list-create"
): PlannerReplicaConflict {
  const mutation = {
    ...listMutation(kind, { name: "Errands" }),
    mutationId,
    clientId: "c0000000-0000-4000-8000-00000000000c",
    clientSequence: "1"
  };
  return {
    ownerId,
    mutationId,
    taskId: listA,
    entityKey: `list:${listA}`,
    mutation: mutation as never,
    status,
    reason: status === "paused" ? "set-aside" : "invalid",
    ...(status === "paused"
      ? {
          queuedRecord: {
            ownerId,
            mutationId,
            taskId: listA,
            entityKey: `list:${listA}`,
            sequenceKey:
              mutationId === createMutationId ? "1".padStart(20, "0") : "2".padStart(20, "0"),
            mutation: mutation as never,
            createdAt: instant,
            attempts: 0
          }
        }
      : {}),
    fields: [],
    taskTitle: "Errands",
    localTask: null,
    serverTask: null,
    createdAt: instant
  };
}

function labelCreateConflict(
  mutationId: string,
  labelId: string,
  sequence: string
): PlannerReplicaConflict {
  const mutation = {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    entityKind: "label",
    entityId: labelId,
    baseRevision: null,
    kind: "label-create",
    name: `Label ${sequence}`,
    mutationId,
    clientId: "c0000000-0000-4000-8000-00000000000c",
    clientSequence: sequence
  };
  const queued = {
    ownerId,
    mutationId,
    taskId: labelId,
    entityKey: `label:${labelId}`,
    sequenceKey: sequence.padStart(20, "0"),
    mutation: mutation as never,
    createdAt: instant,
    attempts: 0
  };
  return {
    ownerId,
    mutationId,
    taskId: labelId,
    entityKey: `label:${labelId}`,
    mutation: mutation as never,
    status: "paused",
    reason: "set-aside",
    queuedRecord: queued,
    fields: [],
    taskTitle: `Label ${sequence}`,
    localTask: null,
    serverTask: null,
    createdAt: instant
  };
}

describe("entity-addressed mutations in the replica outbox (ADR 0055 B0)", () => {
  it("queues an entity mutation by its entity key and commits no task row", async () => {
    const { replica, database } = await advertisedReplica();
    const { result, tasks } = await replica.write((write) =>
      write.appendEntity(listMutation("list-create", { name: "Errands" }))
    );
    expect(tasks.size).toBe(0);
    expect(result).toMatchObject({ entityKind: "list", entityId: listA, kind: "list-create" });
    expect(await database.tasks.count()).toBe(0);
    const [record] = await database.outbox.toArray();
    expect(record).toMatchObject({
      taskId: listA,
      entityKey: `list:${listA}`,
      attempts: 0,
      mutation: { mutationId: result.mutationId, clientSequence: result.clientSequence }
    });
    expect(replica.getSnapshot().queuedChanges).toEqual([
      expect.objectContaining({ taskId: listA, taskTitle: "Errands", mutation: result })
    ]);
    replica.close();
  });

  it("commits task and entity mutations of one write together, in client order", async () => {
    const { replica, database } = await advertisedReplica();
    const { result } = await replica.write(async (write) => {
      const created = await write.create({
        id: taskId,
        title: "Errand",
        plannedDate: "2026-07-28",
        backlogWeekStart: null
      });
      const entity = await write.appendEntity(listMutation("list-create", { name: "Errands" }));
      return { created, entity };
    });
    const outbox = (await database.outbox.toArray()).sort((left, right) =>
      left.sequenceKey.localeCompare(right.sequenceKey)
    );
    expect(outbox.map(({ entityKey }) => entityKey)).toEqual([`task:${taskId}`, `list:${listA}`]);
    expect(BigInt(result.entity.clientSequence)).toBeGreaterThan(
      BigInt(outbox[0]!.mutation.clientSequence)
    );
    expect(await database.tasks.count()).toBe(1);
    replica.close();
  });

  it("refuses an entity mutation in mock mode, where local writes are the server state", async () => {
    const { replica, database } = await replicaWith(undefined, {
      mode: "mock",
      syncScopeToken: null
    });
    await expect(
      replica.write((write) => write.appendEntity(listMutation("list-create")))
    ).rejects.toThrow();
    expect(await database.outbox.count()).toBe(0);
    replica.close();
  });

  it("uploads an entity mutation as queued and settles it without touching task rows", async () => {
    const { replica, requests, database } = await advertisedReplica((request) => ({
      body: body({
        results: request.body.mutations.map(({ mutationId }) => ({
          mutationId,
          status: "applied",
          revision: "6"
        })),
        changes: request.body.mutations.length
          ? [
              {
                kind: "entity-upsert",
                revision: "6",
                entityKind: "list",
                entityId: listA,
                entity: list(listA, "Errands")
              }
            ]
          : []
      })
    }));
    const { result } = await replica.write((write) =>
      write.appendEntity(listMutation("list-create", { name: "Errands" }))
    );
    await replica.sync();
    expect(requests.at(-1)!.body.mutations).toEqual([result]);
    expect(await database.outbox.count()).toBe(0);
    expect(await database.tasks.count()).toBe(0);
    expect(replica.getSnapshot().conflicts).toEqual([]);
    replica.close();
  });

  it("names an entity conflict from the stored entity, then the mutation, then the kind", async () => {
    const { replica, database } = await advertisedReplica((request) => ({
      body: body({
        results: request.body.mutations.map(({ mutationId }) => ({
          mutationId,
          status: "conflict",
          reason: "deleted",
          fields: [],
          serverTask: null
        }))
      })
    }));
    await database.lists.put({ ownerId, id: listA, revision: "3", entity: list(listA, "Stored") });
    await replica.write((write) => write.appendEntity(listMutation("list-move")));
    await replica.sync();
    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({
        taskId: listA,
        entityKey: `list:${listA}`,
        taskTitle: "Stored",
        status: "conflict",
        reason: "deleted",
        fields: [],
        localTask: null,
        serverTask: null
      })
    ]);
    expect(await database.tasks.count()).toBe(0);
    replica.close();
  });

  it("queues only a kind the server advertises with its entity kind switched on (review #806, 6)", async () => {
    let features: string | null = "v1, entity:list, mutation:list-create";
    const { replica, database } = await replicaWith(() => ({ body: body(), features }));
    // Before any sync, the replica has seen no advertisement.
    await expect(
      replica.write((write) => write.appendEntity(listMutation("list-create", { name: "Errands" })))
    ).rejects.toThrow(PlannerReplicaClosedKindError);

    await replica.sync();
    // Registered and switched on, but not advertised: a newer server switched it on.
    await expect(
      replica.write((write) => write.appendEntity(listMutation("list-rename", { name: "Errands" })))
    ).rejects.toThrow(PlannerReplicaClosedKindError);
    // Advertised as a mutation kind while its entity kind is switched off.
    features = "v1, mutation:list-create";
    await replica.sync();
    await expect(
      replica.write((write) => write.appendEntity(listMutation("list-create", { name: "Errands" })))
    ).rejects.toThrow(PlannerReplicaClosedKindError);
    // A kind this build does not register.
    features = "v1, entity:list, mutation:list-create, mutation:list-unknown";
    await replica.sync();
    await expect(
      replica.write((write) => write.appendEntity(listMutation("list-unknown")))
    ).rejects.toThrow(PlannerReplicaClosedKindError);
    // Open, but not the registered shape: nothing is queued and the sequence is not spent.
    const sequenceBefore = (await database.meta.get(ownerId))?.clientSequence;
    await expect(
      replica.write((write) => write.appendEntity(listMutation("list-create", { name: "" })))
    ).rejects.toThrow();
    expect(await database.outbox.count()).toBe(0);
    expect((await database.meta.get(ownerId))?.clientSequence).toBe(sequenceBefore);

    const { result } = await replica.write((write) =>
      write.appendEntity(listMutation("list-create", { name: "Errands" }))
    );
    expect(result.clientSequence).toBe((BigInt(sequenceBefore ?? "0") + 1n).toString());
    expect(await database.outbox.count()).toBe(1);
    replica.close();
  });

  it("stores the parsed form and uploads it as stored, so a retry matches its receipt (review #806, 4)", async () => {
    const { replica, requests, database } = await advertisedReplica((request) => ({
      body: body({
        results: request.body.mutations.map(({ mutationId }) => ({
          mutationId,
          status: "applied",
          revision: "6"
        }))
      })
    }));
    const { result } = await replica.write((write) =>
      write.appendEntity(listMutation("list-set-archived", { archived: true }))
    );
    // The schema's default is applied when the change is queued, not at upload.
    expect(result).toMatchObject({ archived: true, reason: null });
    const [stored] = await database.outbox.toArray();
    expect(stored!.mutation).toEqual(result);

    // A record an earlier build stored before the schema gained `reason`.
    const fromEarlierBuild = { ...stored!.mutation } as Record<string, unknown>;
    delete fromEarlierBuild.reason;
    await database.outbox.put({ ...stored!, mutation: fromEarlierBuild as never });
    await replica.sync();
    expect(JSON.stringify(requests.at(-1)!.body.mutations)).toBe(
      JSON.stringify([fromEarlierBuild])
    );
    expect(uploadedMutation(fromEarlierBuild as never)).toBe(fromEarlierBuild);
    replica.close();
  });
});

describe("applied entity mutations in the entity stores (review #806, 2)", () => {
  function registerListFolds() {
    (ENTITY_MUTATION_FOLDS as Record<string, unknown>).list = {
      "list-create": (_entity: unknown, mutation: { entityId: string; name?: unknown }) =>
        list(mutation.entityId, String(mutation.name)),
      "list-rename": (entity: ReturnType<typeof list> | null, mutation: { name?: unknown }) =>
        entity ? { ...entity, name: String(mutation.name) } : null
    };
  }

  it("keeps an applied create visible while the pull that carries its change is still paging", async () => {
    registerListFolds();
    let createSent = false;
    let reachedPage2!: () => void;
    const page2Reached = new Promise<void>((resolve) => (reachedPage2 = resolve));
    let releasePage2!: () => void;
    const page2Released = new Promise<void>((resolve) => (releasePage2 = resolve));
    const { replica, database } = await replicaWith(async (request) => {
      if (request.body.mutations.length > 0) {
        createSent = true;
        // Applied at revision 6, while this page only reaches revision 5.
        return {
          body: body({
            results: request.body.mutations.map(({ mutationId }) => ({
              mutationId,
              status: "applied",
              revision: "6"
            })),
            hasMore: true
          })
        };
      }
      if (createSent) {
        reachedPage2();
        await page2Released;
        return {
          body: body({
            cursor: "6",
            changes: [
              {
                kind: "entity-upsert",
                revision: "6",
                entityKind: "list",
                entityId: listA,
                entity: { ...list(listA, "Errands"), sortKey: 2048 }
              }
            ]
          })
        };
      }
      return { body: body(snapshotPages(request)) };
    });
    // Learn the advertisement, then complete the List snapshot (floor 5).
    await replica.sync();
    await replica.sync();
    expect(await replica.readProjectedEntities("list")).toEqual([]);

    await replica.write((write) =>
      write.appendEntity(listMutation("list-create", { name: "Errands" }))
    );
    expect(await replica.readProjectedEntities("list")).toEqual([
      { id: listA, entity: list(listA, "Errands"), revision: null, pending: true }
    ]);

    const syncing = replica.sync();
    await page2Reached;
    // Page 1 settled the create and deleted its outbox record; its change has not arrived.
    expect(await database.outbox.count()).toBe(0);
    expect(await replica.readProjectedEntities("list")).toEqual([
      { id: listA, entity: list(listA, "Errands"), revision: "6", pending: false }
    ]);
    releasePage2();
    await syncing;
    // The server's change replaces the folded row.
    expect(await replica.readProjectedEntities("list")).toEqual([
      {
        id: listA,
        entity: { ...list(listA, "Errands"), sortKey: 2048 },
        revision: "6",
        pending: false
      }
    ]);
    expect((await database.lists.get([ownerId, listA]))?.provisional).toBeUndefined();
    replica.close();
  });

  it("folds as server state at the result's revision, never over a newer canonical row", async () => {
    registerListFolds();
    const { database } = await replicaWith();
    const record = (sequence: string, mutation: Record<string, unknown>): ReplicaOutboxRecord => ({
      ownerId,
      mutationId: `m${sequence}`,
      taskId: listA,
      entityKey: `list:${listA}`,
      sequenceKey: sequence.padStart(20, "0"),
      mutation: {
        mutationId: `m${sequence}`,
        clientId: "c",
        clientSequence: sequence,
        ...mutation
      } as never,
      createdAt: instant,
      attempts: 0
    });
    const rename = (sequence: string, name: string) =>
      record(sequence, listMutation("list-rename", { name }));
    const fold = (
      pending: ReplicaOutboxRecord,
      revision: string | null,
      folded = new Set<string>(),
      pulledThrough: string | null = "5"
    ) =>
      database.transaction("rw", database.lists, (transaction) =>
        foldSettledEntityMutation(
          { lists: transaction.table("lists") } as never,
          ownerId,
          pending,
          revision,
          pulledThrough,
          folded
        )
      );
    await database.lists.put({
      ownerId,
      id: listA,
      revision: "8",
      entity: list(listA, "Canonical")
    });
    // A duplicate's result older than the stored canonical row leaves it.
    expect(await fold(rename("1", "Old retry"), "7")).toBe(false);
    expect((await database.lists.get([ownerId, listA]))?.entity.name).toBe("Canonical");

    // Two of this device's changes applied at one revision both fold.
    const folded = new Set<string>();
    expect(await fold(rename("2", "First"), "9", folded)).toBe(true);
    expect(await fold(rename("3", "Second"), "9", folded)).toBe(true);
    expect(await database.lists.get([ownerId, listA])).toEqual({
      ownerId,
      id: listA,
      revision: "9",
      entity: list(listA, "Second")
    });

    // A result without a revision keeps the stored one and yields to any change.
    expect(await fold(rename("4", "No revision"), null)).toBe(true);
    expect(await database.lists.get([ownerId, listA])).toMatchObject({
      revision: "9",
      provisional: true,
      entity: { name: "No revision" }
    });
    // A duplicate's result the replica already pulled through: a later change may have removed
    // the entity, so the stored state stands.
    await database.lists.delete([ownerId, listA]);
    expect(await fold(rename("5", "Pulled already"), "10", new Set(), "10")).toBe(false);
    expect(await fold(rename("6", "Pulled already"), "10", new Set(), "12")).toBe(false);
    expect(await database.lists.get([ownerId, listA])).toBeUndefined();
    // A kind without a fold was never overlaid, so nothing is written.
    expect(await fold(record("5", listMutation("list-move")), "10")).toBe(false);
  });
});

describe("local cancel of an unsent delete (ADR 0055, Task restore)", () => {
  async function trashedTask(overrides: Record<string, unknown> = {}) {
    const harness = await replicaWith(
      (_request, call) => ({
        body: body(
          call === 1
            ? {
                changes: [
                  {
                    kind: "upsert",
                    revision: "2",
                    task: task({ id: taskId, title: "Server title", revision: "2" })
                  }
                ]
              }
            : {}
        )
      }),
      overrides
    );
    await harness.replica.sync();
    await harness.replica.patch(taskId, { title: "Edited offline" });
    await harness.replica.delete(taskId);
    expect(harness.replica.getSnapshot().tasks.some(({ id }) => id === taskId)).toBe(false);
    return harness;
  }

  it("removes the delete and restores the row with the rest of the queue, uploading nothing", async () => {
    vi.stubGlobal("navigator", { locks: new TestLockManager(), onLine: true });
    const { replica, requests, database } = await trashedTask();
    const before = requests.length;
    const restored = await replica.cancelUnsentDelete(taskId);
    expect(restored).toMatchObject({ id: taskId, title: "Edited offline" });
    expect(replica.getSnapshot().tasks.find(({ id }) => id === taskId)?.title).toBe(
      "Edited offline"
    );
    const queued = await database.outbox.toArray();
    expect(queued.map(({ mutation }) => mutation.kind)).toEqual(["patch"]);
    expect(requests.length).toBe(before);
    replica.close();
  });

  it("leaves a delete that may have reached the server", async () => {
    vi.stubGlobal("navigator", { locks: new TestLockManager(), onLine: true });
    const { replica, database } = await trashedTask();
    const queued = (await database.outbox.toArray()) as ReplicaOutboxRecord[];
    const sent = queued.find(({ mutation }) => mutation.kind === "delete")!;
    await database.outbox.put({ ...sent, attempts: 1 });
    expect(await replica.cancelUnsentDelete(taskId)).toBeNull();
    expect((await database.outbox.toArray()).map(({ mutation }) => mutation.kind)).toEqual([
      "patch",
      "delete"
    ]);
    replica.close();
  });

  it("does not cancel while a sync holds the sync lock in any tab", async () => {
    const locks = new TestLockManager();
    vi.stubGlobal("navigator", { locks, onLine: true });
    const { replica, database, databaseName } = await trashedTask();
    let release!: () => void;
    const held = locks.request(
      syncLockName(`${databaseName}:${ownerId}`),
      () => new Promise<void>((resolve) => (release = resolve))
    );
    expect(await replica.cancelUnsentDelete(taskId)).toBeNull();
    release();
    await held;
    expect(await database.outbox.count()).toBe(2);
    replica.close();
  });

  it("without Web Locks, cancels only while offline", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    let online = true;
    const { replica } = await trashedTask({ online: () => online });
    expect(await replica.cancelUnsentDelete(taskId)).toBeNull();
    online = false;
    expect(await replica.cancelUnsentDelete(taskId)).toMatchObject({ id: taskId });
    replica.close();
  });

  it("returns null for a task with no queued delete", async () => {
    vi.stubGlobal("navigator", { locks: new TestLockManager(), onLine: true });
    const { replica } = await replicaWith();
    expect(await replica.cancelUnsentDelete(taskId)).toBeNull();
    replica.close();
  });
});

describe("set-aside entity creates and their dependents (ADR 0055)", () => {
  it("discards a set-aside create with its entity's set-aside changes and sets dependents aside", async () => {
    const { replica, database } = await replicaWith((request) => ({
      body: body({
        results: request.body.mutations.map(({ mutationId }) => ({
          mutationId,
          status: "applied",
          revision: "5"
        })),
        changes: request.body.mutations.length
          ? [{ kind: "upsert", revision: "5", task: task({ id: taskId, revision: "5" }) }]
          : []
      })
    }));
    await replica.create({
      id: taskId,
      title: "Waits for its List",
      plannedDate: "2026-07-28",
      backlogWeekStart: null
    });
    await replica.sync();
    const laterEditId = "e0000000-0000-4000-8000-0000000000ef";
    await database.conflicts.bulkPut([
      listCreateConflict("paused"),
      listCreateConflict("paused", laterEditId, "list-update")
    ]);
    await replica.assignList(taskId, listA, 1);
    await replica.initialize();
    const [waiting] = replica.getSnapshot().queuedChanges;
    expect(waiting).toMatchObject({ heldBy: createMutationId });

    // A set-aside change is otherwise only restored, never resolved here.
    expect(await replica.resolveConflict(createMutationId, "retry")).toBe(false);
    expect(await replica.resolveConflict(laterEditId, "discard")).toBe(false);

    expect(await replica.resolveConflict(createMutationId, "discard")).toBe(true);
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({
        mutationId: waiting!.mutationId,
        status: "paused",
        taskTitle: expect.any(String),
        entityKey: `task:${taskId}`
      })
    ]);
    expect(replica.getSnapshot().tasks.find(({ id }) => id === taskId)?.listId ?? null).toBeNull();
    replica.close();
  });

  it("deletes a capture with its own change that a discarded List create set aside", async () => {
    vi.stubGlobal("navigator", { locks: new TestLockManager(), onLine: true });
    const { replica, database } = await replicaWith();
    await replica.create({
      id: taskId,
      title: "Capture",
      plannedDate: "2026-07-28",
      backlogWeekStart: null
    });
    await database.conflicts.put(listCreateConflict("paused"));
    await replica.assignList(taskId, listA, 1);
    await replica.initialize();
    expect(await replica.resolveConflict(createMutationId, "discard")).toBe(true);
    // The capture's create stays queued while its List change waits in Set aside, which
    // Restore could never send without the discarded List.
    expect(replica.getSnapshot().queuedChanges).toMatchObject([{ mutation: { kind: "create" } }]);
    expect(replica.getSnapshot().conflicts).toMatchObject([
      { taskId, status: "paused", mutation: { kind: "assign-list" } }
    ]);

    await expect(replica.discardPendingCreate(taskId)).resolves.toMatchObject({ id: taskId });
    expect(replica.getSnapshot()).toMatchObject({
      queuedChanges: [],
      conflicts: [],
      pendingCreates: []
    });
    expect(replica.getSnapshot().tasks.some(({ id }) => id === taskId)).toBe(false);
    expect(await database.conflicts.count()).toBe(0);
    expect(await database.outbox.count()).toBe(0);
    expect(await database.tasks.where("ownerId").equals(ownerId).count()).toBe(0);
    replica.close();
  });

  it("keeps another task's set-aside change when it deletes a capture", async () => {
    vi.stubGlobal("navigator", { locks: new TestLockManager(), onLine: true });
    const { replica, database } = await replicaWith();
    const otherId = "d0000000-0000-4000-8000-0000000000d2";
    for (const id of [taskId, otherId]) {
      await replica.create({
        id,
        title: id === taskId ? "Capture" : "Other capture",
        plannedDate: "2026-07-28",
        backlogWeekStart: null
      });
    }
    await database.conflicts.put(listCreateConflict("paused"));
    await replica.assignList(taskId, listA, 1);
    await replica.assignList(otherId, listA, 1);
    await replica.initialize();
    expect(await replica.resolveConflict(createMutationId, "discard")).toBe(true);
    const otherChange = replica
      .getSnapshot()
      .conflicts.find((conflict) => conflict.taskId === otherId);
    expect(otherChange).toMatchObject({ status: "paused", mutation: { kind: "assign-list" } });

    await expect(replica.discardPendingCreate(taskId)).resolves.toMatchObject({ id: taskId });
    // Only the deleted capture's own set-aside change goes; the other one waits to be restored.
    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ mutationId: otherChange!.mutationId, taskId: otherId })
    ]);
    expect((await database.conflicts.toArray()).map(({ mutationId }) => mutationId)).toEqual([
      otherChange!.mutationId
    ]);
    expect(replica.getSnapshot().queuedChanges).toMatchObject([
      { taskId: otherId, mutation: { kind: "create" } }
    ]);
    replica.close();
  });

  it("restores a set-aside entity create to the queue without writing a task row", async () => {
    vi.stubGlobal("navigator", { locks: new TestLockManager(), onLine: true });
    const { replica, database } = await replicaWith();
    await database.conflicts.put(listCreateConflict("paused"));
    await replica.initialize();
    await replica.restoreQueuedTask(listA);
    expect(await database.conflicts.count()).toBe(0);
    expect(await database.outbox.toArray()).toEqual([
      expect.objectContaining({ mutationId: createMutationId, entityKey: `list:${listA}` })
    ]);
    expect(await database.tasks.count()).toBe(0);
    replica.close();
  });

  it("holds a change for every create it references and sets it aside when either is discarded (review #806, 3)", async () => {
    vi.stubGlobal("navigator", { locks: new TestLockManager(), onLine: true });
    const { replica, requests, database } = await replicaWith((request) => ({
      body: body({
        results: request.body.mutations.map(({ mutationId }) => ({
          mutationId,
          status: "applied",
          revision: "5"
        })),
        changes: request.body.mutations.some(({ kind }) => kind === "create")
          ? [{ kind: "upsert", revision: "5", task: task({ id: taskId, revision: "5" }) }]
          : []
      })
    }));
    await replica.create({
      id: taskId,
      title: "Needs two labels",
      plannedDate: "2026-07-28",
      backlogWeekStart: null
    });
    await replica.sync();
    await database.conflicts.bulkPut([
      labelCreateConflict(createOne, labelOne, "1"),
      labelCreateConflict(createTwo, labelTwo, "2")
    ]);
    await replica.setLabels(taskId, [
      { id: labelOne, name: "Label 1" },
      { id: labelTwo, name: "Label 2" }
    ] as never);
    await replica.patch(taskId, { title: "Labelled" });
    await replica.initialize();
    const [waiting, later] = replica.getSnapshot().queuedChanges;
    expect(waiting).toMatchObject({
      mutation: { kind: "set-labels" },
      heldBy: createOne,
      heldByAll: [createOne, createTwo]
    });
    // A later change of the same task waits for both creates with it.
    expect(later).toMatchObject({
      mutation: { kind: "patch" },
      heldBy: createOne,
      heldByAll: [createOne, createTwo]
    });

    // Discarding the second create sets both aside.
    expect(await replica.resolveConflict(createTwo, "discard")).toBe(true);
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    expect(
      replica
        .getSnapshot()
        .conflicts.filter(({ status }) => status === "paused")
        .map(({ mutationId }) => mutationId)
        .sort()
    ).toEqual([waiting!.mutationId, later!.mutationId, createOne].sort());

    // Restoring the other create does not upload them with a reference to the discarded label.
    await replica.restoreQueuedTask(labelOne);
    await replica.sync();
    const uploaded = requests
      .flatMap(({ body }) => body.mutations)
      .map(({ mutationId }) => mutationId);
    expect(uploaded).toContain(createOne);
    expect(uploaded).not.toContain(waiting!.mutationId);
    expect(uploaded).not.toContain(later!.mutationId);
    replica.close();
  });

  it("maps each held record to every blocking create in conflict order", () => {
    const record = (sequence: string, mutation: Record<string, unknown>, entityKey: string) =>
      ({
        ownerId,
        mutationId: `m${sequence}`,
        taskId,
        entityKey,
        sequenceKey: sequence.padStart(20, "0"),
        mutation: mutation as never,
        createdAt: instant,
        attempts: 0
      }) satisfies ReplicaOutboxRecord;
    const held = heldOutboxRecords(
      [
        record(
          "2",
          { kind: "set-labels", taskId, labels: [{ id: labelTwo }, { id: labelOne }] },
          `task:${taskId}`
        ),
        record("3", { kind: "patch", taskId }, `task:${taskId}`),
        record("4", { kind: "assign-list", taskId: "other", listId: listA }, "task:other")
      ],
      [labelCreateConflict(createOne, labelOne, "1"), labelCreateConflict(createTwo, labelTwo, "1")]
    );
    expect(Object.fromEntries(held)).toEqual({
      m2: [createTwo, createOne],
      m3: [createTwo, createOne]
    });

    // A held record also holds the later changes of every record its gate's recordKeys declare.
    const gates = {
      ...SYNC_MUTATION_GATES,
      "label-attach": entitySyncMutationGate("label", {
        recordKeys: (raw) => [`list:${String(raw.listId)}`]
      })
    };
    const attach = {
      kind: "label-attach",
      entityKind: "label",
      entityId: labelOne,
      listId: listA
    };
    const declared = heldOutboxRecords(
      [
        record("2", attach, `label:${labelOne}`),
        record("3", { kind: "list-rename", entityKind: "list", entityId: listA }, `list:${listA}`),
        record("4", { kind: "patch", taskId }, `task:${taskId}`)
      ],
      [labelCreateConflict(createOne, labelOne, "1")],
      gates
    );
    expect(Object.fromEntries(declared)).toEqual({ m2: [createOne], m3: [createOne] });
  });
});

describe("projected entity reads (ADR 0055)", () => {
  it("answers only while the server serves the kind, its snapshot completed, and stores are current", async () => {
    let call = 0;
    const { replica } = await replicaWith(() => {
      call += 1;
      if (call === 1) return { body: body(), features: null };
      if (call === 2) return { body: body() };
      if (call === 3) {
        return {
          body: body({
            entitySnapshots: [
              {
                entityKind: "list",
                revision: "5",
                entities: [{ entityId: listA, revision: "3", entity: list(listA, "Errands") }],
                next: null
              }
            ]
          })
        };
      }
      return { body: body(), features: null };
    });
    await replica.sync();
    expect(await replica.readProjectedEntities("list")).toBeNull();
    await replica.sync();
    // Advertised, but the first snapshot has not completed.
    expect(await replica.readProjectedEntities("list")).toBeNull();
    await replica.sync();
    expect(await replica.readProjectedEntities("list")).toEqual([
      { id: listA, entity: list(listA, "Errands"), revision: "3", pending: false }
    ]);
    expect(await replica.readProjectedEntities("label")).toBeNull();
    await replica.sync();
    // A rollback leaves the stores stale.
    expect(await replica.readProjectedEntities("list")).toBeNull();
    replica.close();
  });

  it("serves a kind only with an advertisement, a floor, and current stores", () => {
    const meta = {
      syncFeatures: { entityKinds: ["list"], mutationKinds: [] },
      entityStoresStale: false,
      entityFloors: { list: "5" }
    };
    expect(entityKindServed(meta, "list")).toBe(true);
    expect(entityKindServed({ ...meta, entityStoresStale: true }, "list")).toBe(false);
    expect(entityKindServed({ ...meta, entityFloors: {} }, "list")).toBe(false);
    expect(entityKindServed({ ...meta, syncFeatures: null }, "list")).toBe(false);
    expect(entityKindServed(meta, "label")).toBe(false);
  });

  it("folds queued mutations of the kind over stored rows in client order", () => {
    const listB = "b0000000-0000-4000-8000-00000000000b";
    const record = (sequence: string, mutation: Record<string, unknown>): ReplicaOutboxRecord => ({
      ownerId,
      mutationId: `m${sequence}`,
      taskId: String(mutation.entityId ?? mutation.taskId),
      sequenceKey: sequence.padStart(20, "0"),
      mutation: {
        mutationId: `m${sequence}`,
        clientId: "c",
        clientSequence: sequence,
        ...mutation
      } as never,
      createdAt: instant,
      attempts: 0
    });
    const folds = {
      list: {
        "list-create": (_entity: unknown, mutation: { entityId: string; name?: unknown }) =>
          list(mutation.entityId, String(mutation.name)),
        "list-rename": (entity: ReturnType<typeof list> | null, mutation: { name?: unknown }) =>
          entity ? { ...entity, name: String(mutation.name) } : null,
        "list-remove": () => null
      }
    } as never;
    const projected = projectEntities(
      "list",
      [{ ownerId, id: listA, revision: "3", entity: list(listA, "Stored") }],
      [
        // Out of order on purpose: the fold follows client order.
        record("3", { ...listMutation("list-rename", { name: "Renamed twice" }), entityId: listB }),
        record("2", { ...listMutation("list-create", { name: "New" }), entityId: listB }),
        record("1", listMutation("list-rename", { name: "Renamed" })),
        record("4", { ...listMutation("list-unknown"), entityId: listA }),
        record("5", { schemaVersion: 1, taskId, baseRevision: "1", kind: "delete" }),
        record("6", { ...listMutation("label-create"), entityKind: "label", kind: "label-create" })
      ],
      folds
    );
    expect(projected).toEqual([
      { id: listA, entity: list(listA, "Renamed"), revision: "3", pending: true },
      { id: listB, entity: list(listB, "Renamed twice"), revision: null, pending: true }
    ]);
    expect(
      projectEntities(
        "list",
        [{ ownerId, id: listA, revision: "3", entity: list(listA, "Stored") }],
        [record("1", listMutation("list-remove"))],
        folds
      )
    ).toEqual([]);
  });
});

describe("queued mutation helpers (ADR 0055)", () => {
  it("titles an entity mutation by its name, the stored name, then its kind", () => {
    const mutation = {
      ...listMutation("list-move"),
      mutationId: createMutationId,
      clientId: "c",
      clientSequence: "1"
    };
    expect(entityMutationTitle({ ...mutation, name: "Errands" } as never, null)).toBe("Errands");
    expect(entityMutationTitle(mutation, list(listA, "Stored"))).toBe("Stored");
    expect(entityMutationTitle(mutation, { task: task({ title: "Trashed" }) })).toBe("Trashed");
    expect(entityMutationTitle(mutation, null)).toBe("List");
    expect(entityKindLabel("saved-view")).toBe("Saved view");
    expect(entityKindLabel("future-kind")).toBe("Planner item");
  });

  it("uploads any entity mutation exactly as queued, registered or not", () => {
    const mutation = {
      ...listMutation("list-create", { name: "Errands", extra: true }),
      mutationId: createMutationId,
      clientId: "c",
      clientSequence: "1"
    };
    expect(uploadedMutation(mutation as never)).toBe(mutation);
    // A registered kind is not re-parsed either: the schema's default is not added at upload.
    const archived = {
      ...listMutation("list-set-archived", { archived: true }),
      mutationId: createMutationId,
      clientId: "c0000000-0000-4000-8000-00000000000c",
      clientSequence: "1"
    };
    expect(uploadedMutation(archived as never)).toBe(archived);
  });
});
