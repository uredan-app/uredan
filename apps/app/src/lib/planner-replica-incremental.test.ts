import { IDBFactory } from "fake-indexeddb";
import { afterEach } from "vitest";

import {
  createPlannerReplica,
  describe,
  expect,
  formatPositionKey,
  IDBKeyRange,
  it,
  jsonResponse,
  options,
  positionKeyFromLegacySortKey,
  response,
  spyOnTableMethod,
  syncTasksToPlannerTasks,
  task,
  vi,
  type PlannerSyncRequest,
  type PlannerTask,
  type SyncTask
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  resetTabCoordination,
  TestLockManager
} from "./planner-replica-tab-test-support";
import { DEFAULT_PLANNER_TASK_STATUSES } from "./planner";
import type { PlannerReplica } from "./planner-replica";
import { ReplicaTaskProjection } from "./planner-replica/projection";
import { replicaChannelName } from "./planner-replica/storage";
import {
  MULTI_ROW_MUTATION_EFFECTS,
  type MultiRowMutationEffects
} from "./planner-replica/task-materialization";
import type { SyncMutation } from "./planner-sync-protocol";

afterEach(() => {
  resetTabCoordination();
});

const DAY = "2026-07-28";
const NEXT_DAY = "2026-07-29";

function id(index: number) {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

function dayTask(index: number, overrides: Partial<SyncTask> = {}): SyncTask {
  return task({
    id: id(index),
    title: `Task ${index}`,
    positionKey: positionKeyFromLegacySortKey(index * 1024),
    revision: String(index),
    ...overrides
  });
}

function seed(): SyncTask[] {
  return [
    dayTask(1),
    dayTask(2),
    dayTask(3, { plannedDate: NEXT_DAY }),
    dayTask(4, { plannedDate: null, listId: id(90) }),
    dayTask(5, { plannedDate: null, parentTaskId: id(6), listId: id(90) }),
    dayTask(6, {
      plannedDate: null,
      checklistItems: [{ id: id(70), taskId: id(5), title: "Child", completed: false, version: 1 }]
    })
  ];
}

describe("incremental replica projection (LF-29)", () => {
  it("matches the full materialization", () => {
    const projection = new ReplicaTaskProjection();
    projection.reset(seed());
    expect(projection.tasks()).toEqual(syncTasksToPlannerTasks(seed()));
  });

  it("keeps unchanged tasks, groups, and Lists identical after a change", () => {
    const projection = new ReplicaTaskProjection();
    projection.reset(seed());
    const before = new Map(projection.tasks().map((item) => [item.id, item]));
    const nextDay = projection.group({ plannedDate: NEXT_DAY, backlogWeekStart: null });
    const list = projection.list(id(90));

    projection.apply(new Map([[id(1), dayTask(1, { title: "Renamed" })]]));

    const after = new Map(projection.tasks().map((item) => [item.id, item]));
    expect(after.get(id(1))).not.toBe(before.get(id(1)));
    expect(after.get(id(1))?.title).toBe("Renamed");
    for (const unchanged of [id(2), id(3), id(4), id(5), id(6)]) {
      expect(after.get(unchanged)).toBe(before.get(unchanged));
    }
    expect(projection.group({ plannedDate: NEXT_DAY, backlogWeekStart: null })).toBe(nextDay);
    expect(projection.list(id(90))).toBe(list);
    expect(projection.tasks()).toEqual(
      syncTasksToPlannerTasks([dayTask(1, { title: "Renamed" }), ...seed().slice(1)])
    );
  });

  it("moves a task between groups and renumbers only the groups it left and joined", () => {
    const projection = new ReplicaTaskProjection();
    projection.reset(seed());
    const untouched = projection.task(id(4));
    projection.apply(
      new Map([[id(1), dayTask(1, { plannedDate: NEXT_DAY, positionKey: formatPositionKey(1n) })]])
    );
    expect(
      projection.group({ plannedDate: DAY, backlogWeekStart: null }).map(({ id }) => id)
    ).toEqual([id(2)]);
    expect(
      projection.group({ plannedDate: NEXT_DAY, backlogWeekStart: null }).map(({ id }) => id)
    ).toEqual([id(1), id(3)]);
    expect(projection.task(id(2))?.sortKey).toBe(1024);
    expect(projection.task(id(4))).toBe(untouched);
  });

  it("rebuilds a checklist parent when its child task changes", () => {
    const projection = new ReplicaTaskProjection();
    projection.reset(seed());
    const parent = projection.task(id(6));
    projection.apply(
      new Map([
        [id(5), dayTask(5, { plannedDate: null, parentTaskId: id(6), title: "Child renamed" })]
      ])
    );
    expect(projection.task(id(6))).not.toBe(parent);
    expect(projection.task(id(6))?.checklistTasks?.[0]?.title).toBe("Child renamed");
  });

  it("keeps every object when a reload finds equal rows", () => {
    const projection = new ReplicaTaskProjection();
    projection.reset(seed());
    const tasks = projection.tasks();
    expect(projection.reset(seed().map((row) => structuredClone(row)))).toEqual([]);
    expect(projection.tasks()).toBe(tasks);
  });
});

/**
 * The first queued change starts a one-time storage-durability check that publishes its
 * diagnostics; let it finish so a test counts only the command's own snapshot.
 */
async function settleFirstQueuedChange(replica: PlannerReplica) {
  await replica.patch(id(1), { notes: "warm-up" });
  await vi.waitFor(() => expect(replica.getSnapshot().storageDiagnostics).toBeTruthy());
}

async function openLive(databaseName: string, factory: IDBFactory, initialTasks = seed()) {
  const replica = createPlannerReplica({
    ...options(databaseName, {
      indexedDB: factory,
      IDBKeyRange,
      initialTasks,
      cursor: "10",
      online: () => false
    }),
    syncLeadership: false
  });
  await replica.initialize();
  return replica;
}

describe("replica reads and writes by key (LF-29)", () => {
  it("publishes a local command with one changed task and one snapshot", async () => {
    installTabCoordination(new TestLockManager());
    const replica = await openLive(`incremental-command-${crypto.randomUUID()}`, new IDBFactory());
    await settleFirstQueuedChange(replica);
    const before = replica.getSnapshot();
    const listener = vi.fn();
    replica.subscribe(listener);
    const scan = vi.spyOn(
      (replica as unknown as { db: { tasks: { where(index: string): unknown } } }).db.tasks,
      "where"
    );

    await replica.patch(id(2), { title: "Only this one" });

    const after = replica.getSnapshot();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(scan).not.toHaveBeenCalled();
    const changed = after.tasks.filter(
      (item) => before.tasks.find(({ id: other }) => other === item.id) !== item
    );
    expect(changed.map(({ id }) => id)).toEqual([id(2)]);
    expect(replica.getGroupTasks({ plannedDate: NEXT_DAY, backlogWeekStart: null })).toBe(
      replica.getGroupTasks({ plannedDate: NEXT_DAY, backlogWeekStart: null })
    );
    replica.close();
  });

  it("rereads only the rows another tab names", async () => {
    installTabCoordination(new TestLockManager());
    const factory = new IDBFactory();
    const databaseName = `incremental-peer-${crypto.randomUUID()}`;
    const writer = await openLive(databaseName, factory);
    const reader = await openLive(databaseName, factory);
    const scan = vi.spyOn(
      (reader as unknown as { db: { tasks: { where(index: string): unknown } } }).db.tasks,
      "where"
    );
    const untouched = reader.getTask(id(3));

    await writer.patch(id(1), { title: "Seen by the other tab" });

    await vi.waitFor(() => expect(reader.getTask(id(1))?.title).toBe("Seen by the other tab"));
    expect(scan).not.toHaveBeenCalled();
    expect(reader.getTask(id(3))).toBe(untouched);
    writer.close();
    reader.close();
  });

  it("reloads every row when an older tab does not name its changes", async () => {
    const lockManager = installTabCoordination(new TestLockManager());
    void lockManager;
    const factory = new IDBFactory();
    const databaseName = `incremental-legacy-peer-${crypto.randomUUID()}`;
    const reader = await openLive(databaseName, factory);
    const writer = await openLive(databaseName, factory);
    const legacy = new (globalThis.BroadcastChannel as typeof BroadcastChannel)(
      replicaChannelName(databaseName, "owner-one")
    );
    await (
      writer as unknown as {
        db: { tasks: { put(record: unknown): Promise<unknown> } };
      }
    ).db.tasks.put({
      ownerId: "owner-one",
      id: id(1),
      serverTask: dayTask(1, { title: "Written by an old build" }),
      task: dayTask(1, { title: "Written by an old build" })
    });
    legacy.postMessage({ kind: "changed", requestSync: false });

    await vi.waitFor(() => expect(reader.getTask(id(1))?.title).toBe("Written by an old build"));
    legacy.close();
    writer.close();
    reader.close();
  });

  it("writes only the rows a sync response changes", async () => {
    installTabCoordination(new TestLockManager());
    const many = Array.from({ length: 50 }, (_, index) => dayTask(index + 1));
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as PlannerSyncRequest;
      return jsonResponse(
        response({
          cursor: "60",
          results: body.mutations.map(({ mutationId }) => ({
            mutationId,
            status: "applied" as const,
            revision: "60"
          })),
          changes: [
            {
              kind: "upsert",
              revision: "60",
              task: dayTask(7, { title: "Changed on the server", revision: "60", version: 2 })
            }
          ]
        })
      );
    });
    const replica = createPlannerReplica({
      ...options(`incremental-rebase-${crypto.randomUUID()}`, {
        indexedDB: new IDBFactory(),
        IDBKeyRange,
        initialTasks: many,
        cursor: "50",
        fetch: fetcher as typeof fetch
      }),
      syncLeadership: false
    });
    await replica.initialize();
    // Finish the first pull so later ones are ordinary forward pulls.
    fetcher.mockImplementationOnce(async () => jsonResponse(response({ cursor: "50" })));
    await replica.sync();
    await replica.patch(id(3), { title: "Local" });
    const bulkPut = spyOnTableMethod((replica as unknown as { db: object }).db, "tasks", "bulkPut");

    await replica.sync();
    bulkPut.restore();

    const written = bulkPut.calls.flatMap(([records]) =>
      (records as { id: string }[]).map((record) => record.id)
    );
    expect(written.sort()).toEqual([id(3), id(7)].sort());
    expect(replica.getTask(id(7))?.title).toBe("Changed on the server");
    expect(replica.getSnapshot().pendingCount).toBe(0);
    replica.close();
  });
});

describe("projection consistency", () => {
  it("matches IndexedDB after concurrent commands, reloads, and canonical results", async () => {
    installTabCoordination(new TestLockManager());
    const factory = new IDBFactory();
    const databaseName = `incremental-concurrency-${crypto.randomUUID()}`;
    const replica = await openLive(databaseName, factory);
    const peer = await openLive(databaseName, factory);
    const [planned] = syncTasksToPlannerTasks([dayTask(4, { plannedDate: null, listId: id(90) })]);

    await Promise.all([
      replica.patch(id(1), { title: "One" }),
      replica.attemptSync(),
      replica.setCompletion(id(2), true),
      peer.patch(id(3), { title: "From the other tab" }),
      replica.applyCanonicalTasks([{ ...planned!, title: "Canonical", version: 9 }]),
      replica.correctCompletedTimeline(id(2), {
        plannedStartMinutes: 600,
        plannedMinutes: 25,
        completedAt: "2026-07-28T10:25:00.000Z"
      }),
      replica.place(id(1), { plannedDate: NEXT_DAY, backlogWeekStart: null, index: 0 }),
      replica.write(async (write) => {
        await write.patch(id(2), { notes: "Batched" });
        await write.patch(id(6), { title: "Parent renamed" });
      })
    ]);
    await vi.waitFor(() => expect(replica.getTask(id(3))?.title).toBe("From the other tab"));

    const inMemory = replica.getSnapshot().tasks;
    const fresh = await openLive(databaseName, factory);
    expect(inMemory).toEqual(fresh.getSnapshot().tasks);
    expect(replica.getTask(id(2))).toMatchObject({
      plannedStartMinutes: 600,
      notes: "Batched",
      completed: true
    });
    for (const tab of [replica, peer, fresh]) tab.close();
  });
});

describe("atomic multi-mutation replica write (Wave 2)", () => {
  it("commits many outbox records in one transaction, or none of them", async () => {
    const lockManager = installTabCoordination(new TestLockManager());
    void lockManager;
    const factory = new IDBFactory();
    const databaseName = `atomic-many-${crypto.randomUUID()}`;
    const replica = await openLive(databaseName, factory, [dayTask(1)]);
    await settleFirstQueuedChange(replica);
    const peer = new (globalThis.BroadcastChannel as typeof BroadcastChannel)(
      replicaChannelName(databaseName, "owner-one")
    );
    const messages: unknown[] = [];
    peer.addEventListener("message", (event) => messages.push(event.data));
    const listener = vi.fn();
    replica.subscribe(listener);

    const { result, tasks } = await replica.write(async (write) => {
      const created = await write.create({
        id: id(20),
        title: "Quick Add with details",
        plannedDate: DAY,
        backlogWeekStart: null
      });
      await write.assignList(created.id, id(90), 3);
      await write.setLabels(created.id, [{ id: id(91), name: "Focus" }]);
      return created.id;
    });

    expect(result).toBe(id(20));
    expect(tasks.get(id(20))).toMatchObject({ listId: id(90), labelIds: [id(91)] });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(messages).toEqual([{ kind: "changed", requestSync: true, taskIds: [id(20)] }]);
    const queued = replica.getSnapshot().queuedChanges.filter(({ taskId }) => taskId === id(20));
    expect(queued.map(({ mutation }) => mutation.kind)).toEqual([
      "create",
      "assign-list",
      "set-labels"
    ]);
    const sequences = queued.map(({ mutation }) => BigInt(mutation.clientSequence));
    expect(sequences[1]! - sequences[0]!).toBe(1n);
    expect(sequences[2]! - sequences[1]!).toBe(1n);

    // A domain error partway through commits nothing.
    await expect(
      replica.write(async (write) => {
        await write.create({ id: id(21), title: "Half", plannedDate: DAY, backlogWeekStart: null });
        await write.patch(id(404), { title: "Missing" });
      })
    ).rejects.toThrow("Task not found.");
    expect(replica.getTask(id(21))).toBeUndefined();
    expect(replica.getSnapshot().pendingCount).toBe(4);

    peer.close();
    replica.close();
  });

  it("lets one queued record write several rows and replays it over server state", async () => {
    installTabCoordination(new TestLockManager());
    // A test-only kind standing in for a later multi-row command, such as a split that creates
    // a second task: it shortens its own task and creates a sibling in the same record.
    const kind = "test-split";
    const effects: MultiRowMutationEffects = {
      rows: (mutation) => [
        mutation.taskId,
        (mutation as unknown as { createdId: string }).createdId
      ],
      apply: (row, mutation, at, rowId) => {
        const { createdId, minutes } = mutation as unknown as {
          createdId: string;
          minutes: number;
        };
        if (rowId === mutation.taskId) {
          return row ? { ...row, plannedMinutes: minutes, updatedAt: at } : row;
        }
        if (rowId === createdId) {
          return (
            row ??
            dayTask(30, {
              id: createdId,
              title: "Split part",
              plannedMinutes: minutes,
              revision: "0",
              createdAt: at,
              updatedAt: at
            })
          );
        }
        return row;
      }
    };
    MULTI_ROW_MUTATION_EFFECTS[kind] = effects;
    let uploaded: SyncMutation[] = [];
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      uploaded = (JSON.parse(String(init?.body)) as PlannerSyncRequest).mutations;
      // The server confirms nothing yet but changes the source task's title meanwhile.
      return jsonResponse(
        response({
          cursor: "11",
          changes: [
            {
              kind: "upsert",
              revision: "11",
              task: dayTask(1, { title: "Renamed elsewhere", revision: "11", version: 2 })
            }
          ]
        })
      );
    });
    const replica = createPlannerReplica({
      ...options(`atomic-multi-row-${crypto.randomUUID()}`, {
        indexedDB: new IDBFactory(),
        IDBKeyRange,
        initialTasks: seed(),
        cursor: "10",
        fetch: fetcher as typeof fetch
      }),
      syncLeadership: false
    });
    try {
      await replica.initialize();
      fetcher.mockImplementationOnce(async () => jsonResponse(response({ cursor: "10" })));
      await replica.sync();

      const { tasks } = await replica.write(async (write) => {
        await write.append({
          schemaVersion: 1,
          taskId: id(1),
          baseRevision: "1",
          kind,
          createdId: id(31),
          minutes: 15
        } as unknown as Parameters<typeof write.append>[0]);
      });
      expect([...tasks.keys()].sort()).toEqual([id(1), id(31)].sort());
      expect(replica.getSnapshot().pendingCount).toBe(1);
      expect(replica.getTask(id(1))?.plannedMinutes).toBe(15);
      expect(replica.getTask(id(31))).toMatchObject({ title: "Split part", plannedMinutes: 15 });

      // The unsettled record is replayed on every row it writes, over the newer server row.
      await replica.sync().catch(() => undefined);
      expect(uploaded).toHaveLength(1);
      expect(replica.getTask(id(1))).toMatchObject({
        title: "Renamed elsewhere",
        plannedMinutes: 15
      });
      expect(replica.getTask(id(31))?.title).toBe("Split part");
    } finally {
      delete MULTI_ROW_MUTATION_EFFECTS[kind];
      replica.close();
    }
  });
});

describe("canonical online results in the replica (LF-37)", () => {
  function canonical(overrides: Partial<PlannerTask> = {}): PlannerTask {
    const [planned] = syncTasksToPlannerTasks([dayTask(2)]);
    return { ...planned!, ...overrides };
  }

  it("stores a newer server result without queueing it and replays local work on top", async () => {
    installTabCoordination(new TestLockManager());
    const replica = await openLive(`canonical-${crypto.randomUUID()}`, new IDBFactory());
    await replica.patch(id(2), { title: "Local rename" });

    await replica.applyCanonicalTasks([
      canonical({
        version: 5,
        status: { ...DEFAULT_PLANNER_TASK_STATUSES[1]!, name: "Doing" },
        reminder: null
      })
    ]);

    expect(replica.getSnapshot().pendingCount).toBe(1);
    expect(replica.getTask(id(2))).toMatchObject({
      title: "Local rename",
      version: 5,
      status: { id: DEFAULT_PLANNER_TASK_STATUSES[1]!.id, name: "Doing" }
    });

    // An older result, or a page read before the canonical write, does not undo it.
    await replica.applyCanonicalTasks([canonical({ version: 4, title: "Stale" })]);
    expect(replica.getTask(id(2))?.version).toBe(5);
    replica.close();
  });

  it("adds a task the replica does not hold, such as a checklist child planned online", async () => {
    installTabCoordination(new TestLockManager());
    const replica = await openLive(`canonical-new-${crypto.randomUUID()}`, new IDBFactory());
    await replica.applyCanonicalTasks([
      canonical({ id: id(40), title: "Planned child", parentTaskId: id(6), version: 3 })
    ]);
    expect(replica.getTask(id(40))).toMatchObject({ title: "Planned child", parentTaskId: id(6) });
    expect(replica.getSnapshot().pendingCount).toBe(0);
    replica.close();
  });

  it("keeps a canonical result through an older forward pull, and takes the newer one", async () => {
    installTabCoordination(new TestLockManager());
    const fetcher = vi.fn(async () =>
      jsonResponse(
        response({
          cursor: "12",
          changes: [
            {
              kind: "upsert",
              revision: "12",
              task: dayTask(2, { title: "Older page", revision: "12", version: 4 })
            }
          ]
        })
      )
    );
    const replica = createPlannerReplica({
      ...options(`canonical-pull-${crypto.randomUUID()}`, {
        indexedDB: new IDBFactory(),
        IDBKeyRange,
        initialTasks: seed(),
        cursor: "10",
        fetch: fetcher as typeof fetch
      }),
      syncLeadership: false
    });
    await replica.initialize();
    fetcher.mockImplementationOnce(async () => jsonResponse(response({ cursor: "10" })));
    await replica.sync();
    await replica.applyCanonicalTasks([canonical({ version: 5, title: "Canonical" })]);

    await replica.sync();
    expect(replica.getTask(id(2))?.title).toBe("Canonical");

    fetcher.mockImplementationOnce(async () =>
      jsonResponse(
        response({
          cursor: "13",
          changes: [
            {
              kind: "upsert",
              revision: "13",
              task: dayTask(2, { title: "Newer server", revision: "13", version: 6 })
            }
          ]
        })
      )
    );
    await replica.sync();
    expect(replica.getTask(id(2))).toMatchObject({ title: "Newer server", version: 6 });
    replica.close();
  });
});

export type { PlannerReplica };
