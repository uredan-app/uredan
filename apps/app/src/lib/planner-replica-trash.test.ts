import { afterEach, beforeEach } from "vitest";

import {
  bootstrap,
  createPlannerReplica,
  describe,
  entitlement,
  expect,
  IDBKeyRange,
  indexedDB,
  instant,
  it,
  jsonResponse,
  options,
  ownerId,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  resetTabCoordination,
  TestLockManager
} from "./planner-replica-tab-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./planner-sync-protocol";
import { drainPlannerOutbox } from "./planner-replica/background-drain";
import { retryRegisteredConflict } from "./planner-replica/conflict-retry";
import { restoredCopyTaskId } from "./planner-sync-protocol/restore-retry";
import { cancelUnsentDelete, readTrashedTask } from "./planner-replica/page-replica";
import { ReplicaDatabase, syncLockName, type ReplicaOutboxRecord } from "./planner-replica/storage";
import { PlannerReplicaClosedKindError } from "./planner-replica";
import {
  queueRestore,
  restoreOnDevice,
  restoreUnsentTrash,
  trashOnDevice
} from "./task-commands/trash";

/**
 * Trash on this device (ADR 0055, "Task restore"; Track B step B4): the local cancel of a Move to
 * Trash that never left it, which needs no switch, and the device's Trash, which the
 * `trashed-task` advertisement gates.
 */

const taskId = "d0000000-0000-4000-8000-00000000000d";
const olderTrash = "d1000000-0000-4000-8000-0000000000d1";
const newerTrash = "d2000000-0000-4000-8000-0000000000d2";

type ScriptedRequest = { body: PlannerSyncRequest; headers: Record<string, string> };
type Reply = { body: Record<string, unknown>; features?: string };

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

/** The server's Trash: two tasks moved there before this device's. */
const serverTrash = [
  {
    entityId: olderTrash,
    revision: "3",
    entity: {
      task: task({ id: olderTrash, title: "Older plan" }),
      trashedAt: "2026-06-01T09:00:00.000Z"
    }
  },
  {
    entityId: newerTrash,
    revision: "4",
    entity: {
      task: task({ id: newerTrash, title: "Newer plan" }),
      trashedAt: "2026-06-02T09:00:00.000Z"
    }
  }
];

/** The `trashed-task` snapshot when the request asks for one. */
function trashSnapshot(request: ScriptedRequest) {
  const header = request.headers["x-uredan-sync-entity-snapshot"] ?? "";
  return header.includes("trashed-task")
    ? {
        entitySnapshots: [
          { entityKind: "trashed-task", revision: "5", entities: serverTrash, next: null }
        ]
      }
    : {};
}

const databases: string[] = [];
beforeEach(() => {
  installTabCoordination();
});
afterEach(async () => {
  resetTabCoordination();
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

async function replicaWith(
  script: (request: ScriptedRequest, call: number) => Reply = () => ({ body: body() }),
  overrides: Record<string, unknown> = {}
) {
  const databaseName = `replica-trash-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const requests: ScriptedRequest[] = [];
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = {
      body: JSON.parse(String(init?.body)) as PlannerSyncRequest,
      headers: { ...(init?.headers as Record<string, string>) }
    };
    requests.push(request);
    const reply = script(request, requests.length);
    return new Response(JSON.stringify(reply.body), {
      status: 200,
      headers: {
        "content-type": "application/json",
        "x-uredan-sync-features": reply.features ?? "v1"
      }
    });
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

/** A synced task, edited and then moved to Trash on this device; neither has left it. */
async function trashedTask(
  overrides: Record<string, unknown> = {},
  features: string | undefined = undefined
) {
  const harness = await replicaWith(
    (request, call) => ({
      body: body({
        ...(call === 1
          ? {
              changes: [
                {
                  kind: "upsert",
                  revision: "2",
                  task: task({ id: taskId, title: "Server title", revision: "2" })
                }
              ]
            }
          : {}),
        ...trashSnapshot(request)
      }),
      features
    }),
    overrides
  );
  await harness.replica.sync();
  if (features) await harness.replica.sync();
  await harness.replica.patch(taskId, { title: "Edited offline" });
  await harness.replica.delete(taskId);
  expect(harness.replica.getSnapshot().tasks.some(({ id }) => id === taskId)).toBe(false);
  return harness;
}

describe("local cancel of an unsent delete (ADR 0055, Task restore)", () => {
  it("removes the delete and restores the row with the rest of the queue, uploading nothing", async () => {
    const { replica, requests, database } = await trashedTask();
    const before = requests.length;
    const restored = await cancelUnsentDelete(replica, taskId);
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
    const { replica, database } = await trashedTask();
    const queued = (await database.outbox.toArray()) as ReplicaOutboxRecord[];
    const sent = queued.find(({ mutation }) => mutation.kind === "delete")!;
    await database.outbox.put({ ...sent, attempts: 1 });
    expect(await cancelUnsentDelete(replica, taskId)).toBeNull();
    expect((await database.outbox.toArray()).map(({ mutation }) => mutation.kind)).toEqual([
      "patch",
      "delete"
    ]);
    replica.close();
  });

  it("waits for a sync in another tab that did not send the delete, then cancels it", async () => {
    const locks = new TestLockManager();
    installTabCoordination(locks);
    const { replica, database, databaseName } = await trashedTask();
    // Another tab's sync holds the lock; it pulls and uploads nothing of this task.
    let release!: () => void;
    const held = locks.request(
      syncLockName(`${databaseName}:${ownerId}`),
      () => new Promise<void>((resolve) => (release = resolve))
    );
    let settled = false;
    const cancelled = cancelUnsentDelete(replica, taskId).finally(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled, "the cancel waits for the sync").toBe(false);
    expect(await database.outbox.count()).toBe(2);
    release();
    await held;
    expect(await cancelled).toMatchObject({ id: taskId, title: "Edited offline" });
    expect((await database.outbox.toArray()).map(({ mutation }) => mutation.kind)).toEqual([
      "patch"
    ]);
    replica.close();
  });

  it("keeps the delete when a sync holds the lock past the wait", async () => {
    const locks = new TestLockManager();
    installTabCoordination(locks);
    const { replica, database, databaseName } = await trashedTask();
    let release!: () => void;
    const held = locks.request(
      syncLockName(`${databaseName}:${ownerId}`),
      () => new Promise<void>((resolve) => (release = resolve))
    );
    expect(await cancelUnsentDelete(replica, taskId, { lockWaitMs: 20 })).toBeNull();
    expect(await database.outbox.count()).toBe(2);
    release();
    await held;
    // The abandoned wait left the lock free for the next caller.
    expect(await cancelUnsentDelete(replica, taskId)).toMatchObject({ id: taskId });
    replica.close();
  });

  it("without Web Locks, cancels only while offline", async () => {
    vi.stubGlobal("navigator", { onLine: true });
    let online = true;
    const { replica } = await trashedTask({ online: () => online });
    expect(await cancelUnsentDelete(replica, taskId)).toBeNull();
    online = false;
    expect(await cancelUnsentDelete(replica, taskId)).toMatchObject({ id: taskId });
    replica.close();
  });

  it("cancels the Move to Trash of a task created on this device and never sent", async () => {
    const { replica, database, requests } = await replicaWith();
    await replica.sync();
    const created = await replica.create({
      title: "Captured offline",
      plannedDate: "2026-07-28",
      backlogWeekStart: null
    });
    await replica.delete(created.id);
    expect(await database.tasks.get([ownerId, created.id])).toBeUndefined();
    const before = requests.length;
    expect(await cancelUnsentDelete(replica, created.id)).toMatchObject({
      id: created.id,
      title: "Captured offline"
    });
    expect((await database.outbox.toArray()).map(({ mutation }) => mutation.kind)).toEqual([
      "create"
    ]);
    expect(replica.getSnapshot().tasks.map(({ id }) => id)).toContain(created.id);
    expect(requests.length).toBe(before);
    replica.close();
  });

  it("returns null for a task with no queued delete, and for a replica that is not a page's", async () => {
    const { replica } = await replicaWith();
    expect(await cancelUnsentDelete(replica, taskId)).toBeNull();
    expect(await cancelUnsentDelete({}, taskId)).toBeNull();
    expect(await restoreUnsentTrash({}, taskId)).toBeNull();
    replica.close();
  });

  it("restoreUnsentTrash leaves the delete queued when the cancel fails", async () => {
    const { replica, database } = await trashedTask();
    vi.spyOn(
      replica as never as { cancelUnsentDelete: () => Promise<unknown> },
      "cancelUnsentDelete"
    ).mockRejectedValueOnce(new Error("The device's storage is full."));
    expect(await restoreUnsentTrash(replica, taskId)).toBeNull();
    expect(await database.outbox.count()).toBe(2);
    expect(await restoreUnsentTrash(replica, taskId)).toMatchObject({ title: "Edited offline" });
    replica.close();
  });
});

describe("local cancel during a Background Sync drain (ADR 0057)", () => {
  it("waits for the worker's drain, and leaves Undo to the server once the drain sent the delete", async () => {
    const locks = installTabCoordination();
    const databaseName = `replica-trash-drain-${crypto.randomUUID()}`;
    databases.push(databaseName);
    const storage = new ReplicaDatabase(databaseName, indexedDB, IDBKeyRange);
    const seed = createPlannerReplica({
      ...options(databaseName, {
        bootstrap: bootstrap(),
        initialTasks: [task({ id: taskId, title: "Server title" })],
        cursor: "10"
      }),
      syncLeadership: false
    });
    await seed.initialize();
    await seed.delete(taskId);
    seed.close();

    // The drain verifies the session and uploads while it holds the sync lock. Each step waits for
    // the test, which tries the cancel from a tab at that moment.
    const steps: Array<() => void> = [];
    const step = () => new Promise<void>((resolve) => steps.push(resolve));
    const reached: string[] = [];
    let reachedStep = () => {};
    const nextReached = () =>
      new Promise<void>((resolve) => {
        reachedStep = resolve;
      });
    const uploads: PlannerSyncRequest[] = [];
    const workerFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "/api/sync/session") {
        reached.push("session");
        reachedStep();
        await step();
        return jsonResponse({ ownerId });
      }
      const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      uploads.push(request);
      reached.push("upload");
      reachedStep();
      await step();
      return jsonResponse(
        body({
          cursor: "11",
          results: request.mutations.map(({ mutationId }) => ({
            mutationId,
            status: "applied",
            revision: "11"
          }))
        })
      );
    }) as unknown as typeof fetch;

    let reachedSession = nextReached();
    const drain = drainPlannerOutbox({
      fetch: workerFetch,
      locks: locks as unknown as LockManager,
      databaseName,
      indexedDB,
      IDBKeyRange,
      now: () => performance.now(),
      requestTimeoutMs: 5_000,
      openChannel: () => ({ postMessage: vi.fn(), close: vi.fn() })
    });
    await reachedSession;
    const tab = createPlannerReplica({
      ...options(databaseName, { bootstrap: bootstrap() }),
      syncLeadership: false
    });
    await tab.initialize();

    // The session check: the drain holds the lock and has not recorded a delivery attempt yet.
    // Undo now must not drop the delete the drain is about to send: it waits for the drain.
    const pending = (await storage.outbox.toArray()) as ReplicaOutboxRecord[];
    expect(pending.map(({ mutation, attempts }) => [mutation.kind, attempts ?? 0])).toEqual([
      ["delete", 0]
    ]);
    const order: string[] = [];
    const cancelled = cancelUnsentDelete(tab, taskId).then((result) => {
      order.push("cancel");
      return result;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(order).toEqual([]);
    expect(await storage.outbox.count()).toBe(1);

    // The upload: the worker sends the delete while the cancel still waits.
    reachedSession = nextReached();
    steps.shift()!();
    await reachedSession;
    expect(reached).toEqual(["session", "upload"]);
    expect(order).toEqual([]);

    steps.shift()!();
    await drain.then(() => order.push("drain"));
    // The cancel decided after the drain: the delete was sent and settled, so nothing is left to
    // cancel, and Undo restores through the server, after the delete, not alongside it.
    expect(await cancelled).toBeNull();
    expect(order).toEqual(["drain", "cancel"]);
    expect(uploads.flatMap(({ mutations }) => mutations.map(({ kind }) => kind))).toEqual([
      "delete"
    ]);
    expect(await storage.outbox.count()).toBe(0);
    tab.close();
    storage.close();
  });
});

describe("the device's Trash (ADR 0055, B4)", () => {
  const features = "v1, entity:trashed-task";

  it("is null while the server does not advertise trashed-task", async () => {
    const { replica } = await trashedTask();
    expect(await trashOnDevice(replica)).toBeNull();
    replica.close();
  });

  it("is null until the first trashed-task snapshot completes", async () => {
    const { replica } = await replicaWith(() => ({ body: body(), features }));
    await replica.sync();
    expect(await trashOnDevice(replica)).toBeNull();
    replica.close();
  });

  it("lists the server's Trash and this device's queued Move to Trash, newest first", async () => {
    const { replica } = await trashedTask({}, features);
    const trash = await trashOnDevice(replica);
    expect(trash?.map(({ id, title }) => [id, title])).toEqual([
      [taskId, "Edited offline"],
      [newerTrash, "Newer plan"],
      [olderTrash, "Older plan"]
    ]);
    // An Undo that cancels the move takes the task out of the device's Trash.
    await restoreUnsentTrash(replica, taskId);
    expect((await trashOnDevice(replica))?.map(({ id }) => id)).toEqual([newerTrash, olderTrash]);
    replica.close();
  });

  it("orders tasks moved at the same moment by ID", async () => {
    const { replica, database } = await trashedTask({}, features);
    await database.trashedTasks.update([ownerId, olderTrash], {
      "entity.trashedAt": "2026-06-02T09:00:00.000Z"
    } as never);
    expect((await trashOnDevice(replica))?.map(({ id }) => id)).toEqual([
      taskId,
      olderTrash,
      newerTrash
    ]);
    replica.close();
  });

  it("reads a stored trashed task inside a write, and nothing while the kind is not served", async () => {
    const served = await trashedTask({}, features);
    const read = await served.replica.write(async (write) => ({
      stored: await readTrashedTask(write, newerTrash),
      queuedHere: await readTrashedTask(write, taskId),
      active: await write.get(taskId)
    }));
    expect(read.result).toEqual({
      stored: { task: expect.objectContaining({ id: newerTrash }), revision: "4" },
      queuedHere: null,
      active: null
    });
    served.replica.close();

    // A row the replica holds for a kind it is not serving, as after the advertisement is withdrawn.
    const unserved = await trashedTask();
    await unserved.database.trashedTasks.put({
      ownerId,
      id: newerTrash,
      revision: "4",
      entity: serverTrash[1]!.entity
    } as never);
    const none = await unserved.replica.write((write) => readTrashedTask(write, newerTrash));
    expect(none.result).toBeNull();
    unserved.replica.close();
  });
});

describe("a queued restore (ADR 0055, Task restore; B4)", () => {
  const features = "v1, entity:trashed-task, mutation:restore";
  type Answer = (mutation: PlannerSyncRequest["mutations"][number]) => Record<string, unknown>;

  /** The server's Trash on this device, with `restore` advertised; `answer` settles uploads. */
  async function trashHere(answer: Answer | null = null, advertised = features) {
    const harness = await replicaWith((request) => ({
      body: body({
        results: answer ? request.body.mutations.map(answer) : [],
        ...trashSnapshot(request)
      }),
      features: advertised
    }));
    await harness.replica.sync();
    await harness.replica.sync();
    return harness;
  }

  async function queuedKinds(database: ReplicaDatabase) {
    return (await database.outbox.toArray()).map(({ mutation }) => mutation.kind);
  }

  it("brings back a task in the server's Trash at once, and queues its restore", async () => {
    const { replica, database, requests } = await trashHere();
    const before = requests.length;
    await expect(restoreOnDevice(replica, newerTrash)).resolves.toEqual({
      kind: "restored",
      task: expect.objectContaining({ id: newerTrash, title: "Newer plan" })
    });
    expect(replica.getSnapshot().tasks.map(({ id }) => id)).toContain(newerTrash);
    expect((await trashOnDevice(replica))?.map(({ id }) => id)).toEqual([olderTrash]);
    const [queued] = (await database.outbox.toArray()) as ReplicaOutboxRecord[];
    expect(queued?.mutation).toMatchObject({
      kind: "restore",
      taskId: newerTrash,
      // The revision of the Trash change this device holds, and the task as it was trashed.
      baseRevision: "4",
      task: expect.objectContaining({ id: newerTrash, title: "Newer plan" })
    });
    expect(requests.length).toBe(before);
    replica.close();
  });

  it("settles on the server's answer, and keeps the task out of Trash before the pull catches up", async () => {
    const { replica, database, requests } = await trashHere(({ mutationId }) => ({
      mutationId,
      status: "applied",
      revision: "6"
    }));
    await restoreOnDevice(replica, newerTrash);
    await replica.sync();
    expect(requests.at(-1)?.body.mutations.map(({ kind }) => kind)).toEqual(["restore"]);
    expect(await database.outbox.count()).toBe(0);
    expect(replica.getSnapshot().tasks.find(({ id }) => id === newerTrash)).toBeDefined();
    // The server's answer carried no Trash change, so the task's Trash row is still stored.
    expect(await database.trashedTasks.get([ownerId, newerTrash])).toBeDefined();
    expect((await trashOnDevice(replica))?.map(({ id }) => id)).toEqual([olderTrash]);
    replica.close();
  });

  it("shows the server's task once a pull brings it back while the restore waits", async () => {
    // The server holds the restore (as while its switch is off there) and returns the task,
    // restored and renamed on another device.
    const harness = await replicaWith((request, call) => ({
      body: body({
        results: request.body.mutations.map(({ mutationId }) => ({
          mutationId,
          status: "deferred",
          reason: "gate-closed"
        })),
        changes:
          call >= 3
            ? [
                {
                  kind: "upsert",
                  revision: "7",
                  task: task({ id: newerTrash, title: "Renamed elsewhere", revision: "7" })
                }
              ]
            : [],
        ...trashSnapshot(request)
      }),
      features
    }));
    await harness.replica.sync();
    await harness.replica.sync();
    await restoreOnDevice(harness.replica, newerTrash);
    await harness.replica.sync();
    expect(await queuedKinds(harness.database)).toEqual(["restore"]);
    expect(harness.replica.getSnapshot().tasks.find(({ id }) => id === newerTrash)?.title).toBe(
      "Renamed elsewhere"
    );
    harness.replica.close();
  });

  it("puts the task back in Trash when the restore conflicts, and keeps it while the task is still in Trash here", async () => {
    const { replica, database } = await trashHere(({ mutationId }) => ({
      mutationId,
      status: "conflict",
      reason: "deleted",
      fields: [],
      serverTask: null
    }));
    await restoreOnDevice(replica, newerTrash);
    await replica.sync();
    const [conflict] = replica.getSnapshot().conflicts;
    expect(conflict).toMatchObject({ taskId: newerTrash, mutation: { kind: "restore" } });
    expect(replica.getSnapshot().tasks.map(({ id }) => id)).not.toContain(newerTrash);
    // Restore as new task needs to know the task is gone, and this device still holds it in
    // Trash, so the conflict stays.
    expect(await replica.resolveConflict(conflict!.mutationId, "retry")).toBe(false);
    expect(replica.getSnapshot().conflicts).toHaveLength(1);
    expect(await database.outbox.count()).toBe(0);
    expect(await replica.resolveConflict(conflict!.mutationId, "discard")).toBe(true);
    expect(replica.getSnapshot().conflicts).toHaveLength(0);
    expect(replica.getSnapshot().tasks.map(({ id }) => id)).not.toContain(newerTrash);
    expect((await trashOnDevice(replica))?.map(({ id }) => id)).toEqual([newerTrash, olderTrash]);
    replica.close();
  });

  it("keeps a restore conflict for Discard after a pull brings the task back", async () => {
    // The restore conflicts, then another device restores the task and this device pulls it.
    const harness = await replicaWith((request, call) => ({
      body: body({
        results: request.body.mutations.map(({ mutationId }) => ({
          mutationId,
          status: "conflict",
          reason: "changed-field",
          fields: ["lifecycle"],
          serverTask: null
        })),
        changes:
          call >= 4
            ? [
                {
                  kind: "upsert",
                  revision: "8",
                  task: task({ id: newerTrash, title: "Newer plan", revision: "8" })
                }
              ]
            : [],
        ...trashSnapshot(request)
      }),
      features
    }));
    await harness.replica.sync();
    await harness.replica.sync();
    await restoreOnDevice(harness.replica, newerTrash);
    await harness.replica.sync();
    await harness.replica.sync();
    expect(harness.replica.getSnapshot().tasks.map(({ id }) => id)).toContain(newerTrash);
    const [conflict] = harness.replica.getSnapshot().conflicts;
    expect(conflict?.mutation.kind).toBe("restore");
    expect(await harness.replica.resolveConflict(conflict!.mutationId, "retry")).toBe(false);
    expect(harness.replica.getSnapshot().conflicts).toHaveLength(1);
    expect(await queuedKinds(harness.database)).toEqual([]);
    harness.replica.close();
  });

  it("moves a restored task to Trash again, and Undo cancels that move on the device", async () => {
    const { replica, database } = await trashHere();
    await restoreOnDevice(replica, newerTrash);
    await replica.delete(newerTrash);
    expect(await queuedKinds(database)).toEqual(["restore", "delete"]);
    expect((await trashOnDevice(replica))?.map(({ id }) => id)).toEqual([newerTrash, olderTrash]);
    await expect(restoreOnDevice(replica, newerTrash)).resolves.toMatchObject({
      kind: "restored",
      task: { id: newerTrash }
    });
    expect(await queuedKinds(database)).toEqual(["restore"]);
    expect((await trashOnDevice(replica))?.map(({ id }) => id)).toEqual([olderTrash]);
    replica.close();
  });

  it("leaves the restore to the server while restore is not advertised", async () => {
    const { replica, database } = await trashHere(null, "v1, entity:trashed-task");
    await expect(restoreOnDevice(replica, newerTrash)).resolves.toEqual({ kind: "server" });
    expect(await database.outbox.count()).toBe(0);
    replica.close();
  });

  it("leaves a recurring task, an active task, and one not in the stored Trash to the server", async () => {
    const { replica, database } = await trashHere();
    await database.trashedTasks.update([ownerId, newerTrash], {
      "entity.task.recurrenceStatus": "active"
    } as never);
    await expect(restoreOnDevice(replica, newerTrash)).resolves.toEqual({ kind: "server" });
    await expect(restoreOnDevice(replica, taskId)).resolves.toEqual({ kind: "server" });
    await restoreOnDevice(replica, olderTrash);
    expect(await queueRestore(replica, olderTrash)).toBeNull();
    expect(await queuedKinds(database)).toEqual(["restore"]);
    replica.close();
  });

  it("reports a storage failure, and a kind closed under it as the server's", async () => {
    const { replica, database } = await trashHere();
    const write = vi.spyOn(replica, "write");
    write.mockRejectedValueOnce(new Error("The device's storage is full."));
    await expect(restoreOnDevice(replica, newerTrash)).resolves.toEqual({ kind: "failed" });
    write.mockRejectedValueOnce(new PlannerReplicaClosedKindError("restore"));
    await expect(restoreOnDevice(replica, newerTrash)).resolves.toEqual({ kind: "server" });
    expect(await database.outbox.count()).toBe(0);
    replica.close();
  });
});

describe("Restore as new task (ADR 0055, Task restore; B4b2)", () => {
  const features = "v1, entity:trashed-task, mutation:restore";
  const listId = "00000000-0000-4000-8000-0000000000b1";
  const label = { id: "00000000-0000-4000-8000-0000000000c1", name: "Focus" };
  const errands = { id: "00000000-0000-4000-8000-0000000000c2", name: "Errands" };
  const someday = { id: "00000000-0000-4000-8000-0000000000c3", name: "Someday" };
  const sprint = { id: "00000000-0000-4000-8000-0000000000c4", name: "Sprint" };
  type Script = {
    after?: (call: number) => Record<string, unknown>;
    features?: string;
    /** The owner's Lists and labels, served with their kinds when given. */
    lists?: Record<string, unknown>[];
    labels?: Record<string, unknown>[];
  };

  function listEntity(archived = false) {
    return {
      id: listId,
      name: "Work",
      icon: null,
      colorToken: null,
      parentListId: null,
      sortKey: 1024,
      archivedAt: archived ? instant : null,
      hasCustomIcon: false,
      version: 1,
      createdAt: instant,
      updatedAt: instant
    };
  }

  function labelEntity(
    { id, name }: { id: string; name: string },
    { archived = false, list = null }: { archived?: boolean; list?: string | null } = {}
  ) {
    return {
      id,
      listId: list,
      name,
      normalizedName: name.toLowerCase(),
      icon: null,
      colorToken: "teal",
      sortKey: null,
      archivedAt: archived ? instant : null,
      hasCustomIcon: false,
      version: 1,
      createdAt: instant,
      updatedAt: instant
    };
  }

  function entitySnapshot(entityKind: string, entities: Record<string, unknown>[]) {
    return {
      entityKind,
      revision: "5",
      entities: entities.map((entity) => ({
        entityId: entity.id,
        revision: "2",
        entity
      })),
      next: null
    };
  }

  /**
   * The server's Trash holds `trashed`; once this device sends its restore, the task is deleted
   * forever elsewhere: the restore conflicts as `deleted`, and the same answer removes the task
   * from Trash. Later changes are applied at revision 7.
   */
  async function deletedForever(
    trashed = task({ id: newerTrash, title: "Newer plan" }),
    { after = () => ({}), features: later, lists, labels }: Script = {}
  ) {
    const served = [
      features,
      ...(lists ? ["entity:list"] : []),
      ...(labels ? ["entity:label"] : [])
    ].join(", ");
    const harness = await replicaWith((request, call) => {
      const requested = new Set(
        (request.headers["x-uredan-sync-entity-snapshot"] ?? "")
          .split(",")
          .map((item) => item.trim().split("@")[0])
      );
      const snapshot = requested.has("trashed-task");
      return {
        body: body({
          results: request.body.mutations.map(({ mutationId, kind }) =>
            kind === "restore"
              ? { mutationId, status: "conflict", reason: "deleted", fields: [], serverTask: null }
              : { mutationId, status: "applied", revision: "7" }
          ),
          ...(call >= 3
            ? {
                cursor: "6",
                changes: [
                  {
                    kind: "entity-delete",
                    revision: "6",
                    entityKind: "trashed-task",
                    entityId: newerTrash
                  }
                ]
              }
            : {}),
          ...(snapshot
            ? {
                entitySnapshots: [
                  {
                    entityKind: "trashed-task",
                    revision: "5",
                    entities: [
                      serverTrash[0],
                      { ...serverTrash[1], entity: { ...serverTrash[1]!.entity, task: trashed } }
                    ],
                    next: null
                  },
                  ...(lists && requested.has("list") ? [entitySnapshot("list", lists)] : []),
                  ...(labels && requested.has("label") ? [entitySnapshot("label", labels)] : [])
                ]
              }
            : {}),
          ...after(call)
        }),
        features: later && call >= 4 ? later : served
      };
    });
    await harness.replica.sync();
    await harness.replica.sync();
    await restoreOnDevice(harness.replica, newerTrash);
    await harness.replica.sync();
    const [conflict] = harness.replica.getSnapshot().conflicts;
    expect(conflict).toMatchObject({ taskId: newerTrash, reason: "deleted" });
    expect((await trashOnDevice(harness.replica))?.map(({ id }) => id)).toEqual([olderTrash]);
    return { ...harness, conflict: conflict! };
  }

  async function queuedKinds(database: ReplicaDatabase) {
    return (await database.outbox.toArray()).map(({ mutation }) => mutation.kind);
  }

  it("queues a copy under an ID derived from the restore, with its List, labels, and completion", async () => {
    const { replica, database, requests, conflict } = await deletedForever(
      task({
        id: newerTrash,
        title: "Newer plan",
        plannedMinutes: 30,
        listId,
        labels: [label],
        completedAt: "2026-06-02T08:00:00.000Z"
      }),
      { lists: [listEntity()], labels: [labelEntity(label)] }
    );
    const copyId = await restoredCopyTaskId(conflict.mutationId);
    expect(await replica.resolveConflict(conflict.mutationId, "retry")).toBe(true);
    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(replica.getSnapshot().tasks.find(({ id }) => id === copyId)).toMatchObject({
      title: "Newer plan",
      plannedDate: "2026-07-28",
      plannedMinutes: 30,
      listId,
      labels: ["Focus"],
      completedAt: expect.any(String)
    });
    expect(replica.getSnapshot().tasks.map(({ id }) => id)).not.toContain(newerTrash);
    expect(await queuedKinds(database)).toEqual([
      "create",
      "assign-list",
      "set-labels",
      "set-completion"
    ]);

    // Pressing it again, as another tab or a page that stopped before the conflict went would,
    // finds the copy.
    expect(await retryRegisteredConflict(conflict.mutation, replica)).toBe("unchanged");
    expect(await queuedKinds(database)).toHaveLength(4);

    await replica.sync();
    const sent = requests.at(-1)!.body.mutations;
    expect(sent.map(({ kind }) => kind)).toEqual([
      "create",
      "assign-list",
      "set-labels",
      "set-completion"
    ]);
    expect(sent.every((mutation) => "taskId" in mutation && mutation.taskId === copyId)).toBe(true);
    replica.close();
  });

  it("leaves out an archived List, and an archived or List label among active ones", async () => {
    const { replica, database, conflict } = await deletedForever(
      task({
        id: newerTrash,
        title: "Newer plan",
        listId,
        labels: [label, someday, errands, sprint]
      }),
      {
        lists: [listEntity(true)],
        labels: [
          labelEntity(label),
          labelEntity(someday, { archived: true }),
          labelEntity(errands),
          labelEntity(sprint, { list: listId })
        ]
      }
    );
    expect(await replica.resolveConflict(conflict.mutationId, "retry")).toBe(true);
    const copyId = await restoredCopyTaskId(conflict.mutationId);
    // No assign-list: the List is archived. Only the active global labels travel.
    expect(await queuedKinds(database)).toEqual(["create", "set-labels"]);
    expect((await database.outbox.toArray())[1]?.mutation).toMatchObject({
      kind: "set-labels",
      taskId: copyId,
      labels: [label, errands]
    });
    expect(replica.getSnapshot().tasks.find(({ id }) => id === copyId)).toMatchObject({
      listId: null,
      labels: ["Focus", "Errands"]
    });
    replica.close();
  });

  it("leaves out the List and labels while this device serves neither", async () => {
    const { replica, database, conflict } = await deletedForever(
      task({ id: newerTrash, title: "Newer plan", listId, labels: [label] })
    );
    expect(await replica.resolveConflict(conflict.mutationId, "retry")).toBe(true);
    expect(await queuedKinds(database)).toEqual(["create"]);
    replica.close();
  });

  it("queues only the create for a task with no List, labels, or completion", async () => {
    const { replica, database, conflict } = await deletedForever();
    expect(await replica.resolveConflict(conflict.mutationId, "retry")).toBe(true);
    expect(await queuedKinds(database)).toEqual(["create"]);
    expect((await database.outbox.toArray())[0]?.mutation).toMatchObject({
      kind: "create",
      taskId: await restoredCopyTaskId(conflict.mutationId),
      task: { title: "Newer plan", plannedDate: "2026-07-28" }
    });
    replica.close();
  });

  it("keeps the conflict once this device no longer serves its Trash", async () => {
    // A rollback stops advertising trashed-task, so this device cannot tell the task is gone.
    const { replica, database, conflict } = await deletedForever(undefined, {
      features: "v1, mutation:restore"
    });
    await replica.sync();
    expect(await replica.resolveConflict(conflict.mutationId, "retry")).toBe(false);
    expect(replica.getSnapshot().conflicts).toHaveLength(1);
    expect(await database.outbox.count()).toBe(0);
    replica.close();
  });

  it("makes no copy of a task this device shows as active again", async () => {
    const { replica, database, conflict } = await deletedForever(undefined, {
      after: (call) =>
        call >= 4
          ? {
              cursor: "8",
              changes: [
                {
                  kind: "upsert",
                  revision: "8",
                  task: task({ id: newerTrash, title: "Newer plan", revision: "8" })
                }
              ]
            }
          : {}
    });
    await replica.sync();
    expect(replica.getSnapshot().tasks.map(({ id }) => id)).toContain(newerTrash);
    expect(await replica.resolveConflict(conflict.mutationId, "retry")).toBe(true);
    expect(await database.outbox.count()).toBe(0);
    expect(replica.getSnapshot().tasks.map(({ id }) => id)).not.toContain(
      await restoredCopyTaskId(conflict.mutationId)
    );
    replica.close();
  });
});
