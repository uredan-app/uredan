import { IDBFactory } from "fake-indexeddb";
import { afterEach, vi } from "vitest";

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
  stubTableMethod,
  syncTasksToPlannerTasks,
  task,
  type PlannerSyncRequest,
  type PlannerTask,
  type SyncTask
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  networkSessionVerification,
  TestBroadcastChannel,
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

// The outbox queues only registered kinds (ADR 0055). The multi-row test's stand-in kind is
// registered here as always open, like a revision-2 kind.
vi.mock("./planner-sync-protocol/registry", async (importOriginal) => {
  const original = await importOriginal<typeof import("./planner-sync-protocol/registry")>();
  const gates = await import("./planner-sync-protocol/gates");
  return {
    ...original,
    SYNC_MUTATION_GATES: {
      ...original.SYNC_MUTATION_GATES,
      "test-split": gates.BASELINE_SYNC_MUTATION_GATE
    }
  };
});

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
      online: () => false,
      sessionVerificationFetch: networkSessionVerification("owner-one")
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
    const scan = spyOnTableMethod((replica as unknown as { db: object }).db, "tasks", "where");

    await replica.patch(id(2), { title: "Only this one" });

    scan.restore();
    const after = replica.getSnapshot();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(scan.calls).toEqual([]);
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
    const scan = spyOnTableMethod((reader as unknown as { db: object }).db, "tasks", "where");
    const untouched = reader.getTask(id(3));

    await writer.patch(id(1), { title: "Seen by the other tab" });

    await vi.waitFor(() => expect(reader.getTask(id(1))?.title).toBe("Seen by the other tab"));
    scan.restore();
    expect(scan.calls).toEqual([]);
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
        fetch: fetcher as typeof fetch,
        sessionVerificationFetch: networkSessionVerification("owner-one")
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

describe("writes that another tab raced", () => {
  it("gives two tabs creating at the top of the same day distinct positions", async () => {
    installTabCoordination(new TestLockManager());
    const factory = new IDBFactory();
    const databaseName = `incremental-race-${crypto.randomUUID()}`;
    const first = await openLive(databaseName, factory);
    const second = await openLive(databaseName, factory);

    await Promise.all([
      first.create({ id: id(50), title: "A", plannedDate: DAY, backlogWeekStart: null }),
      second.create({ id: id(51), title: "B", plannedDate: DAY, backlogWeekStart: null })
    ]);
    await vi.waitFor(() => expect(first.getTask(id(51))).toBeDefined());

    const day = first.getSnapshot().syncTasks.filter((row) => row.plannedDate === DAY);
    expect(new Set(day.map(({ positionKey }) => positionKey)).size).toBe(day.length);
    // The second write read the first one's row, so it holds the day in full afterwards.
    expect(
      second.getGroupTasks({ plannedDate: DAY, backlogWeekStart: null }).map(({ id }) => id)
    ).toEqual(
      first.getGroupTasks({ plannedDate: DAY, backlogWeekStart: null }).map(({ id }) => id)
    );
    first.close();
    second.close();
  });

  it("places next to a task another tab created before its message arrived", async () => {
    installTabCoordination(new TestLockManager());
    TestBroadcastChannel.synchronous = false;
    const factory = new IDBFactory();
    const databaseName = `incremental-race-place-${crypto.randomUUID()}`;
    const writer = await openLive(databaseName, factory);
    const placer = await openLive(databaseName, factory);
    // The placer never hears about this create.
    (placer as unknown as { channel: TestBroadcastChannel }).channel.listeners.clear();
    await writer.create({
      id: id(60),
      title: "Created elsewhere",
      plannedDate: NEXT_DAY,
      backlogWeekStart: null
    });

    await placer.place(id(1), { plannedDate: NEXT_DAY, backlogWeekStart: null, index: 0 });

    const placed = placer
      .getSnapshot()
      .queuedChanges.find(({ mutation }) => mutation.kind === "place")?.mutation;
    expect(placed).toMatchObject({ kind: "place", afterId: null, beforeId: id(60) });
    expect(
      placer.getGroupTasks({ plannedDate: NEXT_DAY, backlogWeekStart: null }).map(({ id }) => id)
    ).toEqual([id(1), id(60), id(3)]);
    writer.close();
    placer.close();
  });

  it("sees another tab's canonical result when it creates at the top of that day", async () => {
    installTabCoordination(new TestLockManager());
    const factory = new IDBFactory();
    const databaseName = `incremental-race-canonical-${crypto.randomUUID()}`;
    const creator = await openLive(databaseName, factory);
    const writer = await openLive(databaseName, factory);
    // The creator has not heard about the canonical write yet.
    (creator as unknown as { channel: TestBroadcastChannel }).channel.listeners.clear();
    const [half] = syncTasksToPlannerTasks([
      dayTask(41, { title: "Split half", positionKey: positionKeyFromLegacySortKey(512) })
    ]);
    await writer.applyCanonicalTasks([{ ...half!, sortKey: 512, version: 1 }]);

    await creator.create({ id: id(52), title: "Top", plannedDate: DAY, backlogWeekStart: null });

    const day = creator.getGroupTasks({ plannedDate: DAY, backlogWeekStart: null });
    expect(day.map(({ id }) => id)).toEqual([id(52), id(41), id(1), id(2)]);
    const keys = creator
      .getSnapshot()
      .syncTasks.filter((row) => row.plannedDate === DAY)
      .map(({ positionKey }) => positionKey);
    expect(new Set(keys).size).toBe(keys.length);
    creator.close();
    writer.close();
  });

  it("stays current through other tabs' named writes, so a create reads no other row", async () => {
    installTabCoordination(new TestLockManager());
    const factory = new IDBFactory();
    const databaseName = `incremental-peer-fresh-${crypto.randomUUID()}`;
    const reader = await openLive(databaseName, factory);
    const writer = await openLive(databaseName, factory);
    const [half] = syncTasksToPlannerTasks([
      dayTask(41, { title: "Split half", positionKey: positionKeyFromLegacySortKey(512) })
    ]);

    await writer.patch(id(1), { title: "Renamed elsewhere" });
    await writer.applyCanonicalTasks([{ ...half!, sortKey: 512, version: 1 }]);
    await writer.create({
      id: id(53),
      title: "Next day",
      plannedDate: NEXT_DAY,
      backlogWeekStart: null
    });
    await vi.waitFor(() => expect(reader.getTask(id(53))).toBeDefined());
    await vi.waitFor(() => expect(reader.getTask(id(41))).toBeDefined());

    const scan = spyOnTableMethod((reader as unknown as { db: object }).db, "tasks", "where");
    await reader.create({ id: id(52), title: "Top", plannedDate: DAY, backlogWeekStart: null });
    scan.restore();

    expect(scan.calls).toEqual([]);
    expect(
      reader.getGroupTasks({ plannedDate: DAY, backlogWeekStart: null }).map(({ id }) => id)
    ).toEqual([id(52), id(41), id(1), id(2)]);
    reader.close();
    writer.close();
  });

  it("rereads every row on visibility regain after missing a change message", async () => {
    installTabCoordination(new TestLockManager());
    const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", page);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const factory = new IDBFactory();
      const databaseName = `incremental-missed-${crypto.randomUUID()}`;
      const writer = await openLive(databaseName, factory);
      const reader = await openLive(databaseName, factory);
      (reader as unknown as { channel: TestBroadcastChannel }).channel.listeners.clear();
      await writer.patch(id(2), { title: "Missed by the other tab" });
      expect(reader.getTask(id(2))?.title).toBe("Task 2");

      // Within a minute of the last full reload nothing is reread.
      page.dispatchEvent(new Event("visibilitychange"));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(reader.getTask(id(2))?.title).toBe("Task 2");

      vi.setSystemTime(Date.now() + 61_000);
      page.dispatchEvent(new Event("visibilitychange"));
      await vi.waitFor(() => expect(reader.getTask(id(2))?.title).toBe("Missed by the other tab"));
      writer.close();
      reader.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays uninitialized when its first load fails, then loads every row before writing", async () => {
    installTabCoordination(new TestLockManager());
    const replica = createPlannerReplica({
      ...options(`incremental-init-failure-${crypto.randomUUID()}`, {
        indexedDB: new IDBFactory(),
        IDBKeyRange,
        initialTasks: seed(),
        cursor: "10",
        online: () => false,
        sessionVerificationFetch: networkSessionVerification("owner-one")
      }),
      syncLeadership: false
    });
    const database = (replica as unknown as { db: object }).db;
    let failures = 1;
    const restore = stubTableMethod(
      database,
      "tasks",
      "where",
      function (this: { where: unknown }, ...args: unknown[]) {
        if (failures > 0) {
          failures -= 1;
          throw Object.assign(new Error("Read failed"), { name: "UnknownError" });
        }
        return (
          Object.getPrototypeOf(Object.getPrototypeOf(this)) as {
            where(...whereArgs: unknown[]): unknown;
          }
        ).where.apply(this, args);
      }
    );
    try {
      await expect(replica.initialize()).rejects.toThrow();
      expect(replica.getSnapshot().initialized).toBe(false);

      await replica.patch(id(1), { title: "After recovery" });
      expect(replica.getSnapshot().tasks).toHaveLength(seed().length);
      expect(replica.getTask(id(1))?.title).toBe("After recovery");
    } finally {
      restore();
      replica.close();
    }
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
    await vi.waitFor(() =>
      expect(messages).toEqual([
        {
          kind: "changed",
          requestSync: true,
          taskIds: [id(20)],
          taskRows: { before: expect.any(String), after: expect.any(String) }
        }
      ])
    );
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
    let uploaded: PlannerSyncRequest["mutations"] = [];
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
        fetch: fetcher as typeof fetch,
        sessionVerificationFetch: networkSessionVerification("owner-one")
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

  it("merges canonical values onto the server row, never onto queued local edits", async () => {
    installTabCoordination(new TestLockManager());
    const replica = await openLive(`canonical-values-${crypto.randomUUID()}`, new IDBFactory());
    await replica.patch(id(2), { title: "Unsynced rename" });
    const database = (
      replica as unknown as {
        db: {
          tasks: { get(key: [string, string]): Promise<{ serverTask: SyncTask; task: SyncTask }> };
        };
      }
    ).db;
    const stored = (await database.tasks.get(["owner-one", id(2)])).serverTask;
    expect(stored.organizationSortKey).toBeNull();

    // A result with no newer version is not server state worth storing.
    await replica.applyCanonicalTaskValues(id(2), { version: 1, reminder: null });
    await replica.applyCanonicalTaskValues(id(2), {
      version: 2,
      recurrenceStatus: "active"
    });

    const row = await database.tasks.get(["owner-one", id(2)]);
    // Every field the values leave alone keeps its stored value, such as a missing List order.
    expect(row.serverTask).toEqual({
      ...stored,
      version: 2,
      recurrenceStatus: "active",
      updatedAt: expect.any(String)
    });
    expect(row.task).toMatchObject({ title: "Unsynced rename", recurrenceStatus: "active" });
    expect(replica.getSnapshot().pendingCount).toBe(1);

    // An equal version from a later response does not overwrite what is stored.
    const [planned] = syncTasksToPlannerTasks([dayTask(2, { version: 2, title: "Equal version" })]);
    await replica.applyCanonicalTasks([planned!]);
    expect((await database.tasks.get(["owner-one", id(2)])).serverTask.title).toBe("Task 2");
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
        fetch: fetcher as typeof fetch,
        sessionVerificationFetch: networkSessionVerification("owner-one")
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
