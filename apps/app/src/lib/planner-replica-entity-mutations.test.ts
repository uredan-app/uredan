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
import { TestLockManager } from "./planner-replica-tab-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./planner-sync-protocol";
import { entityKindServed, projectEntities } from "./planner-replica/entity-projection";
import {
  entityKindLabel,
  entityMutationTitle,
  uploadedMutation
} from "./planner-replica/queued-mutations";
import {
  ReplicaDatabase,
  syncLockName,
  type PlannerReplicaConflict,
  type ReplicaOutboxRecord
} from "./planner-replica/storage";

/**
 * ADR 0055 B0 in the browser replica: entity-addressed mutations queued by entity key, settled
 * and conflicted by the rebase, the local cancel of an unsent `delete`, discarding a set-aside
 * entity create with its dependents, and the projected entity read. No entity kind is
 * registered yet, so these drive the plumbing with test mutations.
 */

const listA = "a0000000-0000-4000-8000-00000000000a";
const taskId = "d0000000-0000-4000-8000-00000000000d";
const createMutationId = "e0000000-0000-4000-8000-00000000000e";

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
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

async function replicaWith(
  script: (request: ScriptedRequest, call: number) => Reply = () => ({ body: body() }),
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
    const reply = script(request, requests.length);
    const headers: Record<string, string> = { "content-type": "application/json" };
    const advertised = reply.features === undefined ? "v1, entity:list" : reply.features;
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

describe("entity-addressed mutations in the replica outbox (ADR 0055 B0)", () => {
  it("queues an entity mutation by its entity key and commits no task row", async () => {
    const { replica, database } = await replicaWith();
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
    const { replica, database } = await replicaWith();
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
    const { replica, requests, database } = await replicaWith((request) => ({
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
    expect(requests[0]!.body.mutations).toEqual([result]);
    expect(await database.outbox.count()).toBe(0);
    expect(await database.tasks.count()).toBe(0);
    expect(replica.getSnapshot().conflicts).toEqual([]);
    replica.close();
  });

  it("names an entity conflict from the stored entity, then the mutation, then the kind", async () => {
    const { replica, database } = await replicaWith((request) => ({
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

  it("uploads an entity mutation no registered schema accepts exactly as queued", () => {
    const mutation = {
      ...listMutation("list-create", { name: "Errands", extra: true }),
      mutationId: createMutationId,
      clientId: "c",
      clientSequence: "1"
    };
    expect(uploadedMutation(mutation as never)).toBe(mutation);
  });
});
