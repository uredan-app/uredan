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
  const replica = createPlannerReplica({
    ...options(`checklist-replay-${crypto.randomUUID()}`, {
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
  // The first sync of a session learns the advertisement.
  await replica.sync();
  return { replica, uploads, replies };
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
