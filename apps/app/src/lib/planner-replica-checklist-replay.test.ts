import { IDBFactory } from "fake-indexeddb";
import { afterEach, vi } from "vitest";

import {
  createPlannerReplica,
  describe,
  expect,
  IDBKeyRange,
  it,
  options,
  positionKeyFromLegacySortKey,
  response,
  task,
  type PlannerSyncRequest,
  type PlannerSyncResponse,
  type SyncTask
} from "./planner-replica-test-support";
import {
  installTabCoordination,
  networkSessionVerification,
  resetTabCoordination,
  TestLockManager
} from "./planner-replica-tab-test-support";
import { PlannerQueueRecoveryError } from "./planner-queue-recovery-error";
import type { SyncMutation } from "./planner-sync-protocol";
import { heldOutboxRecords } from "./planner-replica/entity-dependencies";
import {
  PlannerReplicaClosedKindError,
  type PlannerReplicaConflict,
  type ReplicaOutboxRecord
} from "./planner-replica/storage";

/**
 * Track D through the real replica (ADR 0034, 2026-11-08 amendment, and ADR 0055): a split and a
 * group are each one outbox record that writes several rows in one transaction, upload as one
 * mutation, and replay on every row they write over newer server state until the server settles
 * them.
 */

afterEach(() => {
  resetTabCoordination();
});

const DAY = "2026-12-14";
const ADVERTISED = "v1, mutation:split-duration, mutation:group-as-checklist";

function id(index: number) {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

function dayTask(index: number, overrides: Partial<SyncTask> = {}): SyncTask {
  return task({
    id: id(index),
    title: `Task ${index}`,
    plannedDate: DAY,
    positionKey: positionKeyFromLegacySortKey(index * 1024),
    revision: String(index),
    ...overrides
  });
}

function seed(): SyncTask[] {
  return [dayTask(1, { plannedMinutes: 60 }), dayTask(2), dayTask(3)];
}

type Reply = { body: PlannerSyncResponse; features?: string | null };

/** A replica whose server answers each sync with the next scripted reply. */
async function scriptedReplica(replies: Reply[]) {
  installTabCoordination(new TestLockManager());
  const uploads: PlannerSyncRequest["mutations"][] = [];
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    uploads.push((JSON.parse(String(init?.body)) as PlannerSyncRequest).mutations);
    const reply = replies.shift() ?? { body: response({ cursor: "10" }) };
    const headers: Record<string, string> = { "content-type": "application/json" };
    const features = reply.features === undefined ? ADVERTISED : reply.features;
    if (features !== null) headers["x-uredan-sync-features"] = features;
    return new Response(JSON.stringify(reply.body), { status: 200, headers });
  });
  const indexedDB = new IDBFactory();
  const databaseName = `checklist-replay-${crypto.randomUUID()}`;
  const open = () =>
    createPlannerReplica({
      ...options(databaseName, {
        indexedDB,
        IDBKeyRange,
        initialTasks: seed(),
        cursor: "10",
        fetch: fetcher as typeof fetch,
        sessionVerificationFetch: networkSessionVerification("owner-one")
      }),
      syncLeadership: false
    });
  const replica = open();
  await replica.initialize();
  // The first sync of a session learns the advertisement.
  await replica.sync();
  /** Closes the replica and opens the same database again, to read what was stored. */
  const reopen = async () => {
    replica.close();
    const reopened = open();
    await reopened.initialize();
    return reopened;
  };
  return { replica, uploads, replies, reopen };
}

const split = {
  schemaVersion: 1,
  taskId: id(1),
  baseRevision: "1",
  kind: "split-duration",
  createdTaskId: id(40),
  originalPlannedMinutes: 40,
  createdPlannedMinutes: 20,
  expectedPlannedMinutes: 60,
  created: {
    title: "Task 1",
    notes: null,
    priority: "none",
    plannedDate: DAY,
    backlogWeekStart: null,
    plannedStartMinutes: null,
    positionKey: positionKeyFromLegacySortKey(1536),
    organizationSortKey: 1536,
    listId: null,
    dueDate: null,
    dueTime: null,
    labels: []
  },
  affectedTaskIds: [id(40)]
} as const;

const source = (index: number, itemIndex: number) => ({
  taskId: id(index),
  baseRevision: String(index),
  itemId: id(itemIndex),
  title: `Task ${index}`,
  completed: false,
  listId: null,
  plannedDate: DAY,
  backlogWeekStart: null
});

const group = {
  schemaVersion: 1,
  taskId: id(50),
  baseRevision: null,
  kind: "group-as-checklist",
  title: "Errands",
  parent: {
    listId: null,
    plannedDate: DAY,
    backlogWeekStart: null,
    positionKey: positionKeyFromLegacySortKey(2048),
    organizationSortKey: 2048
  },
  sources: [source(2, 60), source(3, 61)],
  affectedTaskIds: [id(2), id(3)]
} as const;

type Append = Parameters<
  Parameters<Awaited<ReturnType<typeof scriptedReplica>>["replica"]["write"]>[0]
>[0]["append"];

describe("Track D records in the replica's outbox", () => {
  it("writes a split's source and copy in one record and replays it over a server rename", async () => {
    const renamed = dayTask(1, { title: "Renamed elsewhere", plannedMinutes: 60, revision: "11" });
    const { replica, uploads } = await scriptedReplica([
      { body: response({ cursor: "10" }) },
      // The server has not settled the split yet but renamed its source meanwhile.
      {
        body: response({
          cursor: "11",
          changes: [{ kind: "upsert", revision: "11", task: renamed }]
        })
      }
    ]);
    try {
      const { tasks } = await replica.write(async (write) => {
        await (write.append as Append)(split as unknown as Parameters<Append>[0]);
      });
      expect([...tasks.keys()].sort()).toEqual([id(1), id(40)]);
      expect(replica.getSnapshot().pendingCount).toBe(1);
      expect(replica.getTask(id(1))?.plannedMinutes).toBe(40);
      expect(replica.getTask(id(40))).toMatchObject({ title: "Task 1", plannedMinutes: 20 });

      await replica.sync().catch(() => undefined);
      const uploaded = uploads.at(-1)!;
      expect(uploaded).toHaveLength(1);
      expect(uploaded[0]).toMatchObject({ kind: "split-duration", createdTaskId: id(40) });
      // Replayed on both rows over the newer server state.
      expect(replica.getTask(id(1))).toMatchObject({
        title: "Renamed elsewhere",
        plannedMinutes: 40
      });
      expect(replica.getTask(id(40))?.plannedMinutes).toBe(20);
    } finally {
      replica.close();
    }
  });

  it("settles a split with the server's rows", async () => {
    const { replica, replies } = await scriptedReplica([{ body: response({ cursor: "10" }) }]);
    try {
      await replica.write(async (write) => {
        await (write.append as Append)(split as unknown as Parameters<Append>[0]);
      });
      const queued = replica.getSnapshot().queuedChanges[0]!;
      const pulledSource = dayTask(1, { plannedMinutes: 40, revision: "12", version: 2 });
      const pulledCopy = dayTask(40, {
        title: "Task 1",
        plannedMinutes: 20,
        positionKey: positionKeyFromLegacySortKey(1500),
        revision: "12",
        version: 1
      });
      replies.push({
        body: response({
          cursor: "12",
          results: [{ mutationId: queued.mutationId, status: "applied", revision: "12" }],
          changes: [
            { kind: "upsert", revision: "12", task: pulledSource },
            { kind: "upsert", revision: "12", task: pulledCopy }
          ]
        })
      });
      await replica.sync();
      expect(replica.getSnapshot().pendingCount).toBe(0);
      expect(replica.getTask(id(1))).toMatchObject({ plannedMinutes: 40, version: 2 });
      expect(replica.getTask(id(40))).toMatchObject({ plannedMinutes: 20, version: 1 });
    } finally {
      replica.close();
    }
  });

  it("writes a group's parent and sources in one record and replays it over a source change", async () => {
    const retitled = dayTask(2, { title: "Pharmacy", revision: "11" });
    const { replica, uploads, replies } = await scriptedReplica([
      { body: response({ cursor: "10" }) }
    ]);
    try {
      const { tasks } = await replica.write(async (write) => {
        await (write.append as Append)(group as unknown as Parameters<Append>[0]);
      });
      expect([...tasks.keys()].sort()).toEqual([id(2), id(3), id(50)]);
      expect(replica.getSnapshot().pendingCount).toBe(1);
      expect(replica.getTask(id(50))).toMatchObject({
        title: "Errands",
        plannedDate: DAY,
        checklistProgress: { completed: 0, total: 2 }
      });
      for (const index of [2, 3]) {
        expect(replica.getTask(id(index))).toMatchObject({
          parentTaskId: id(50),
          plannedDate: null
        });
      }

      // The server renamed a source meanwhile and has not settled the group.
      replies.push({
        body: response({
          cursor: "11",
          changes: [{ kind: "upsert", revision: "11", task: retitled }]
        })
      });
      await replica.sync().catch(() => undefined);
      expect(uploads.at(-1)).toHaveLength(1);
      expect(uploads.at(-1)![0]).toMatchObject({
        kind: "group-as-checklist",
        affectedTaskIds: [id(2), id(3)]
      });
      expect(replica.getTask(id(2))).toMatchObject({
        title: "Pharmacy",
        parentTaskId: id(50),
        plannedDate: null
      });
      expect(replica.getTask(id(50))?.checklistItems?.map(({ taskId }) => taskId)).toEqual([
        id(2),
        id(3)
      ]);
    } finally {
      replica.close();
    }
  });

  it("refuses to queue a kind the server does not advertise", async () => {
    const { replica } = await scriptedReplica([
      { body: response({ cursor: "10" }), features: "v1" }
    ]);
    try {
      await expect(
        replica.write(async (write) => {
          await (write.append as Append)(split as unknown as Parameters<Append>[0]);
        })
      ).rejects.toBeInstanceOf(PlannerReplicaClosedKindError);
      expect(replica.getSnapshot().pendingCount).toBe(0);
      expect(replica.getTask(id(40))).toBeUndefined();
      expect(replica.getTask(id(1))?.plannedMinutes).toBe(60);
    } finally {
      replica.close();
    }
  });
});

describe("Track D records in queue recovery and settlement", () => {
  // A Track D record writes rows beyond its own task, so removing, restoring, or settling it
  // rebuilds every row it wrote, keeping any other queued change to those rows.
  async function queue(mutation: unknown) {
    const opened = await scriptedReplica([{ body: response({ cursor: "10" }) }]);
    await opened.replica.write(async (write) => {
      await (write.append as Append)(mutation as Parameters<Append>[0]);
    });
    return opened;
  }

  const queuedIds = (replica: Awaited<ReturnType<typeof queue>>["replica"], taskId: string) =>
    replica
      .getSnapshot()
      .queuedChanges.filter((item) => item.taskId === taskId)
      .map(({ mutationId }) => mutationId);

  it("lists every row a queued record writes as pending", async () => {
    const { replica } = await queue(split);
    try {
      expect(replica.getSnapshot().pendingTaskIds).toEqual([id(1), id(40)]);
      await replica.write(async (write) => {
        await (write.append as Append)(group as unknown as Parameters<Append>[0]);
      });
      expect(replica.getSnapshot().pendingTaskIds).toEqual([id(1), id(2), id(3), id(40), id(50)]);
    } finally {
      replica.close();
    }
  });

  it("removes a split's copy with it, and restores both", async () => {
    const { replica } = await queue(split);
    try {
      await replica.setAsideQueuedTask(id(1), queuedIds(replica, id(1)));
      expect(replica.getSnapshot()).toMatchObject({
        pendingCount: 0,
        conflicts: [{ status: "paused" }]
      });
      expect(replica.getTask(id(1))?.plannedMinutes).toBe(60);
      expect(replica.getTask(id(40))).toBeUndefined();

      await replica.restoreQueuedTask(id(1));
      expect(replica.getSnapshot()).toMatchObject({ pendingCount: 1, conflicts: [] });
      expect(replica.getTask(id(1))?.plannedMinutes).toBe(40);
      expect(replica.getTask(id(40))).toMatchObject({ title: "Task 1", plannedMinutes: 20 });
    } finally {
      replica.close();
    }
  });

  it("returns a group's sources to their day when the group is removed, and restores it", async () => {
    const { replica } = await queue(group);
    try {
      await replica.setAsideQueuedTask(id(50), queuedIds(replica, id(50)));
      expect(replica.getSnapshot().pendingCount).toBe(0);
      expect(replica.getTask(id(50))).toBeUndefined();
      for (const index of [2, 3]) {
        expect(replica.getTask(id(index))).toMatchObject({ plannedDate: DAY });
        expect(replica.getTask(id(index))?.parentTaskId ?? null).toBeNull();
      }

      await replica.restoreQueuedTask(id(50));
      expect(replica.getSnapshot().pendingCount).toBe(1);
      expect(replica.getTask(id(50))?.checklistItems?.map(({ taskId }) => taskId)).toEqual([
        id(2),
        id(3)
      ]);
      for (const index of [2, 3]) {
        expect(replica.getTask(id(index))).toMatchObject({
          parentTaskId: id(50),
          plannedDate: null
        });
      }
    } finally {
      replica.close();
    }
  });

  it("keeps a source inside a queued group when the source's own changes are removed and restored", async () => {
    const { replica } = await queue(group);
    try {
      await replica.patch(id(2), { title: "Pharmacy" });
      await replica.setAsideQueuedTask(id(2), queuedIds(replica, id(2)));
      expect(replica.getTask(id(2))).toMatchObject({
        title: "Task 2",
        parentTaskId: id(50),
        plannedDate: null
      });

      await replica.restoreQueuedTask(id(2));
      expect(replica.getTask(id(2))).toMatchObject({
        title: "Pharmacy",
        parentTaskId: id(50),
        plannedDate: null
      });
      expect(replica.getSnapshot().pendingCount).toBe(2);
    } finally {
      replica.close();
    }
  });

  it("refuses to remove a split while a change to its copy is queued", async () => {
    const { replica } = await queue(split);
    try {
      await replica.patch(id(40), { title: "Second half" });
      await expect(
        replica.setAsideQueuedTask(id(1), queuedIds(replica, id(1)))
      ).rejects.toBeInstanceOf(PlannerQueueRecoveryError);
      expect(replica.getSnapshot().pendingCount).toBe(2);
      expect(replica.getTask(id(40))).toMatchObject({ title: "Second half", plannedMinutes: 20 });
    } finally {
      replica.close();
    }
  });

  it("rolls back both rows of a split the server answers with a conflict", async () => {
    const { replica, replies } = await queue(split);
    try {
      const [queued] = replica.getSnapshot().queuedChanges;
      const changed = dayTask(1, { plannedMinutes: 90, revision: "12" });
      replies.push({
        body: response({
          cursor: "12",
          results: [
            {
              mutationId: queued!.mutationId,
              status: "conflict",
              reason: "changed-field",
              fields: ["plannedMinutes"],
              serverTask: changed
            }
          ],
          changes: [{ kind: "upsert", revision: "12", task: changed }]
        })
      });
      await replica.sync().catch(() => undefined);
      expect(replica.getSnapshot()).toMatchObject({
        pendingCount: 0,
        conflicts: [{ status: "conflict", fields: ["plannedMinutes"] }]
      });
      expect(replica.getTask(id(1))?.plannedMinutes).toBe(90);
      expect(replica.getTask(id(40))).toBeUndefined();
    } finally {
      replica.close();
    }
  });

  it("rolls back a group's parent and sources when the server rejects it", async () => {
    const { replica, replies } = await queue(group);
    try {
      const [queued] = replica.getSnapshot().queuedChanges;
      replies.push({
        body: response({
          cursor: "12",
          results: [{ mutationId: queued!.mutationId, status: "rejected", reason: "invalid" }]
        })
      });
      await replica.sync().catch(() => undefined);
      expect(replica.getSnapshot()).toMatchObject({
        pendingCount: 0,
        conflicts: [{ status: "rejected" }]
      });
      expect(replica.getTask(id(50))).toBeUndefined();
      for (const index of [2, 3]) {
        expect(replica.getTask(id(index))).toMatchObject({ plannedDate: DAY });
        expect(replica.getTask(id(index))?.parentTaskId ?? null).toBeNull();
      }
    } finally {
      replica.close();
    }
  });
});

describe("Track D records on a capture deleted before it syncs", () => {
  // Deleting a capture that never synced discards every record addressed to it. A split's copy
  // and new checklist children exist only through those records, so they go with it, and nothing
  // stays pending. A change still queued elsewhere for one of those rows keeps the capture.
  const ALL_KINDS = `${ADVERTISED}, mutation:checklist-add, mutation:checklist-reorder, mutation:checklist-remove, mutation:checklist-restore`;
  const CAPTURE = id(70);

  async function captured(...records: unknown[]) {
    const opened = await scriptedReplica([
      { body: response({ cursor: "10" }), features: ALL_KINDS }
    ]);
    await opened.replica.create({
      id: CAPTURE,
      title: "Capture",
      plannedMinutes: 60,
      plannedDate: DAY,
      backlogWeekStart: null
    });
    for (const record of records) {
      await opened.replica.write(async (write) => {
        await (write.append as Append)(record as Parameters<Append>[0]);
      });
    }
    return opened;
  }

  const onCapture = { schemaVersion: 1, taskId: CAPTURE, baseRevision: null } as const;
  // A capture's row has revision "0" until the server settles it.
  const captureGroup = {
    ...group,
    sources: [source(2, 60), { ...source(70, 61), baseRevision: "0", title: "Capture" }],
    affectedTaskIds: [id(2), CAPTURE]
  };
  const captureSplit = {
    ...split,
    ...onCapture,
    createdTaskId: id(71),
    expectedPlannedMinutes: 60,
    created: { ...split.created, title: "Capture" },
    affectedTaskIds: [id(71)]
  };
  const add = {
    ...onCapture,
    kind: "checklist-add",
    items: [
      { itemId: id(80), taskId: id(72), title: "Pack" },
      { itemId: id(81), taskId: id(73), title: "Book" }
    ],
    afterId: null,
    beforeId: null,
    childListId: null,
    affectedTaskIds: [id(72), id(73)]
  };
  const reorder = {
    ...onCapture,
    kind: "checklist-reorder",
    childTaskId: id(73),
    afterId: null,
    beforeId: id(80),
    previousAfterId: id(80),
    previousBeforeId: null,
    affectedTaskIds: []
  };
  const remove = {
    ...onCapture,
    kind: "checklist-remove",
    childTaskId: id(72),
    affectedTaskIds: [id(72)]
  };
  const restore = {
    ...onCapture,
    kind: "checklist-restore",
    childTaskId: id(72),
    itemId: id(80),
    itemVersion: 1,
    title: "Pack",
    completed: false,
    afterId: null,
    beforeId: id(81),
    affectedTaskIds: [id(72)]
  };

  async function expectDiscarded(
    { replica, reopen }: Awaited<ReturnType<typeof captured>>,
    rows: string[]
  ) {
    await expect(replica.discardPendingCreate(CAPTURE)).resolves.toMatchObject({
      id: CAPTURE,
      title: "Capture"
    });
    expect(replica.getSnapshot()).toMatchObject({
      pendingCount: 0,
      pendingTaskIds: [],
      pendingCreates: []
    });
    for (const rowId of [CAPTURE, ...rows]) expect(replica.getTask(rowId)).toBeUndefined();
    // Server rows are untouched.
    expect(replica.getTask(id(1))?.plannedMinutes).toBe(60);
    // The rows and records are gone from storage too, not only from memory.
    const stored = await reopen();
    try {
      expect(stored.getSnapshot()).toMatchObject({ pendingCount: 0, pendingTaskIds: [] });
      for (const rowId of [CAPTURE, ...rows]) expect(stored.getTask(rowId)).toBeUndefined();
      expect(stored.getTask(id(1))?.plannedMinutes).toBe(60);
    } finally {
      stored.close();
    }
  }

  it("removes the copy of a split capture", async () => {
    const opened = await captured(captureSplit);
    const { replica } = opened;
    try {
      expect(replica.getTask(id(71))).toMatchObject({ title: "Capture", plannedMinutes: 20 });
      await expectDiscarded(opened, [id(71)]);
    } finally {
      replica.close();
    }
  });

  it("removes the children a checklist add created on the capture", async () => {
    const opened = await captured(add);
    const { replica } = opened;
    try {
      expect(replica.getTask(id(72))?.parentTaskId).toBe(CAPTURE);
      await expectDiscarded(opened, [id(72), id(73)]);
    } finally {
      replica.close();
    }
  });

  it("removes them after a reorder on the capture", async () => {
    const opened = await captured(add, reorder);
    const { replica } = opened;
    try {
      await expectDiscarded(opened, [id(72), id(73)]);
    } finally {
      replica.close();
    }
  });

  it("removes them after a remove on the capture", async () => {
    const opened = await captured(add, remove);
    const { replica } = opened;
    try {
      await expectDiscarded(opened, [id(72), id(73)]);
    } finally {
      replica.close();
    }
  });

  it("removes them after a remove and restore on the capture", async () => {
    const opened = await captured(add, remove, restore);
    const { replica } = opened;
    try {
      expect(replica.getTask(id(72))?.parentTaskId).toBe(CAPTURE);
      await expectDiscarded(opened, [id(72), id(73)]);
    } finally {
      replica.close();
    }
  });

  it("keeps a capture that a queued group uses as a source", async () => {
    const { replica } = await captured(captureGroup);
    try {
      await expect(replica.discardPendingCreate(CAPTURE)).rejects.toBeInstanceOf(
        PlannerQueueRecoveryError
      );
      expect(replica.getSnapshot().pendingCount).toBe(2);
      expect(replica.getTask(CAPTURE)?.parentTaskId).toBe(id(50));
    } finally {
      replica.close();
    }
  });

  it("keeps a split capture while a change to its copy is queued", async () => {
    const { replica } = await captured(captureSplit);
    try {
      await replica.patch(id(71), { title: "Second half" });
      await expect(replica.discardPendingCreate(CAPTURE)).rejects.toBeInstanceOf(
        PlannerQueueRecoveryError
      );
      expect(replica.getSnapshot().pendingCount).toBe(3);
      expect(replica.getTask(CAPTURE)?.plannedMinutes).toBe(40);
      expect(replica.getTask(id(71))).toMatchObject({ title: "Second half", plannedMinutes: 20 });
    } finally {
      replica.close();
    }
  });

  it("sets aside a group whose source is a capture, leaving the capture queued", async () => {
    const { replica } = await captured(captureGroup);
    try {
      const groupIds = replica
        .getSnapshot()
        .queuedChanges.filter((item) => item.taskId === id(50))
        .map(({ mutationId }) => mutationId);
      await replica.setAsideQueuedTask(id(50), groupIds);
      expect(replica.getSnapshot()).toMatchObject({
        pendingCount: 1,
        pendingTaskIds: [CAPTURE],
        conflicts: [{ status: "paused" }]
      });
      expect(replica.getTask(id(50))).toBeUndefined();
      for (const rowId of [CAPTURE, id(2)]) {
        expect(replica.getTask(rowId)).toMatchObject({ plannedDate: DAY });
        expect(replica.getTask(rowId)?.parentTaskId ?? null).toBeNull();
      }
    } finally {
      replica.close();
    }
  });

  const queuedFor = (replica: Awaited<ReturnType<typeof captured>>["replica"], taskId: string) =>
    replica
      .getSnapshot()
      .queuedChanges.filter((item) => item.taskId === taskId)
      .map(({ mutationId }) => mutationId);
  const SET_ASIDE_REFUSAL =
    "A change set aside in Review uses this capture or a task made from it.";

  it("keeps a capture that a set-aside group uses, so the group restores whole", async () => {
    const { replica } = await captured(captureGroup);
    try {
      await replica.setAsideQueuedTask(id(50), queuedFor(replica, id(50)));
      await expect(replica.discardPendingCreate(CAPTURE)).rejects.toThrow(SET_ASIDE_REFUSAL);
      expect(replica.getSnapshot().pendingCreates).toMatchObject([{ taskId: CAPTURE }]);

      await replica.restoreQueuedTask(id(50));
      expect(replica.getSnapshot()).toMatchObject({ pendingCount: 2, conflicts: [] });
      expect(replica.getTask(CAPTURE)?.parentTaskId).toBe(id(50));
      expect(replica.getTask(id(50))?.checklistItems?.map(({ taskId }) => taskId)).toEqual([
        id(2),
        CAPTURE
      ]);
    } finally {
      replica.close();
    }
  });

  it("keeps a split capture while a set-aside change to its copy waits", async () => {
    const { replica } = await captured(captureSplit);
    try {
      await replica.patch(id(71), { title: "Second half" });
      await replica.setAsideQueuedTask(id(71), queuedFor(replica, id(71)));
      await expect(replica.discardPendingCreate(CAPTURE)).rejects.toThrow(SET_ASIDE_REFUSAL);
      expect(replica.getSnapshot().pendingCount).toBe(2);
      expect(replica.getTask(id(71))).toMatchObject({ plannedMinutes: 20 });

      await replica.restoreQueuedTask(id(71));
      expect(replica.getTask(id(71))).toMatchObject({ title: "Second half", plannedMinutes: 20 });
    } finally {
      replica.close();
    }
  });

  it("rebuilds a server row the capture's changes wrote, keeping its other queued changes", async () => {
    // A restore on the capture that relinks a task the server holds writes that task's row too.
    const relink = {
      ...onCapture,
      kind: "checklist-restore",
      childTaskId: id(3),
      itemId: id(82),
      itemVersion: 1,
      title: "Task 3",
      completed: false,
      afterId: null,
      beforeId: null,
      affectedTaskIds: [id(3)]
    };
    const opened = await captured(relink);
    const { replica } = opened;
    try {
      await replica.patch(id(3), { title: "Renamed" });
      expect(replica.getTask(id(3))?.parentTaskId).toBe(CAPTURE);

      await replica.discardPendingCreate(CAPTURE);
      const rebuilt = (task: ReturnType<typeof replica.getTask>) => {
        expect(task).toMatchObject({ title: "Renamed", plannedDate: DAY });
        expect(task?.parentTaskId ?? null).toBeNull();
      };
      rebuilt(replica.getTask(id(3)));
      expect(replica.getSnapshot()).toMatchObject({ pendingCount: 1, pendingTaskIds: [id(3)] });
      const stored = await opened.reopen();
      try {
        rebuilt(stored.getTask(id(3)));
      } finally {
        stored.close();
      }
    } finally {
      replica.close();
    }
  });
});

describe("Track D records behind creates that need attention", () => {
  // ADR 0055, "Ordering and dependencies": a Track D record writes every row its gate's record
  // keys declare, so it waits for each create that an earlier held record of those rows waits for.
  const listX = id(91);
  const listY = id(92);

  function record(mutation: Record<string, unknown>, sequence: number): ReplicaOutboxRecord {
    const taskId = mutation.taskId as string;
    return {
      ownerId: "owner-one",
      mutationId: `m${sequence}`,
      taskId,
      entityKey: `task:${taskId}`,
      sequenceKey: String(sequence).padStart(10, "0"),
      mutation: {
        ...mutation,
        mutationId: `m${sequence}`,
        clientId: id(99),
        clientSequence: String(sequence)
      } as unknown as SyncMutation,
      createdAt: "2026-12-12T10:00:00.000Z",
      attempts: 0
    };
  }

  const assignList = (taskIndex: number, listId: string) => ({
    schemaVersion: 1,
    taskId: id(taskIndex),
    baseRevision: String(taskIndex),
    kind: "assign-list",
    listId,
    previousListId: null,
    expectedListVersion: 1
  });

  function listCreateConflict(listId: string): PlannerReplicaConflict {
    return {
      mutationId: `create-${listId}`,
      taskId: listId,
      entityKey: `list:${listId}`,
      mutation: {
        mutationId: `create-${listId}`,
        entityKind: "list",
        entityId: listId,
        kind: "list-create"
      }
    } as unknown as PlannerReplicaConflict;
  }

  it("holds a group, and later edits of its parent, behind each source's List create", () => {
    const outbox = [
      record(assignList(2, listX), 1),
      record(assignList(3, listY), 2),
      record(group, 3),
      record(
        {
          schemaVersion: 1,
          taskId: id(50),
          baseRevision: "1",
          kind: "checklist-reorder",
          childTaskId: id(3),
          afterId: null,
          beforeId: id(60),
          previousAfterId: id(60),
          previousBeforeId: null,
          affectedTaskIds: []
        },
        4
      ),
      record(assignList(1, listX), 5)
    ];
    const held = heldOutboxRecords(outbox, [listCreateConflict(listX), listCreateConflict(listY)]);
    const both = [`create-${listX}`, `create-${listY}`];
    expect([...held]).toEqual([
      ["m1", [`create-${listX}`]],
      ["m2", [`create-${listY}`]],
      ["m3", both],
      ["m4", both],
      ["m5", [`create-${listX}`]]
    ]);
    // Discarding either create leaves the group waiting for the other.
    expect(heldOutboxRecords(outbox, [listCreateConflict(listY)]).get("m3")).toEqual([
      `create-${listY}`
    ]);
  });

  it("holds a split's copy behind the create its source waits for", () => {
    const outbox = [
      record(assignList(1, listX), 1),
      record(split, 2),
      record(
        {
          schemaVersion: 1,
          taskId: id(40),
          baseRevision: "1",
          kind: "checklist-remove",
          childTaskId: id(41),
          affectedTaskIds: [id(41)]
        },
        3
      ),
      record(assignList(2, listY), 4)
    ];
    expect([...heldOutboxRecords(outbox, [listCreateConflict(listX)])]).toEqual([
      ["m1", [`create-${listX}`]],
      ["m2", [`create-${listX}`]],
      ["m3", [`create-${listX}`]]
    ]);
  });
});
