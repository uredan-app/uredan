import { afterEach } from "vitest";

import type { PlannerReplica } from "../planner-replica";
import { PlannerReplicaClosedKindError } from "../planner-replica";
import {
  createPlannerReplica,
  describe,
  entitlement,
  expect,
  indexedDB,
  instant,
  it,
  options,
  task,
  vi
} from "../planner-replica-test-support";
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncTask } from "../planner-sync-protocol";
import {
  listLaneMove,
  listMovePlannerSlots,
  moveTaskInListCommand,
  type TaskListMove
} from "./organization";

/**
 * Moving a task inside its List on this device (ADR 0055, Track B step B5; offline catalog UX
 * amendment of 2026-12-14), against the real replica and a scripted `/api/sync` that advertises
 * `set-organization-order` and serves the tasks.
 */

const [LIST, OTHER_LIST, A, B, C, D, E, U, O1, O2, O3] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(
  (suffix) => `b0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string, string, string, string, string, string, string, string, string];
const DAY = "2026-07-28";
const OTHER_DAY = "2026-07-29";
const ADVERTISED = ["v1", "mutation:set-organization-order"].join(", ");

/** A deep midpoint near sort key 20,000, where a double cannot hold every position key. */
function position(offset: bigint): string {
  return (20_000n * 1_000_000_000_000n + offset).toString().padStart(40, "0");
}

/**
 * The List's tasks, in List order: A, completed D, B, and C on `DAY`, E on another day, and U
 * unplanned. O1, O2, and O3 share `DAY` outside the List. By position, the day reads
 * O1 A O2 B O3 C D.
 */
const SERVER_TASKS: SyncTask[] = [
  inList(A, "A", 1024, { positionKey: position(1n) }),
  inList(D, "D", 1536, { positionKey: position(7n), completedAt: instant }),
  inList(B, "B", 2048, { positionKey: position(3n) }),
  inList(C, "C", 3072, { positionKey: position(6n) }),
  inList(E, "E", 4096, { plannedDate: OTHER_DAY, positionKey: position(1n) }),
  inList(U, "U", 5120, { plannedDate: null }),
  task({ id: O1, title: "O1", positionKey: position(0n), revision: "4" }),
  task({ id: O2, title: "O2", positionKey: position(2n), revision: "4" }),
  task({ id: O3, title: "O3", positionKey: position(5n), revision: "4" })
];

function inList(
  id: string,
  title: string,
  organizationSortKey: number,
  overrides: Partial<SyncTask> = {}
): SyncTask {
  return task({ id, title, listId: LIST, organizationSortKey, revision: "4", ...overrides });
}

const databases: string[] = [];
afterEach(async () => {
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

async function listReplica({ advertised = ADVERTISED }: { advertised?: string } = {}) {
  const fetcher = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          results: [],
          changes: SERVER_TASKS.map((serverTask) => ({
            kind: "upsert",
            revision: "4",
            task: serverTask
          })),
          cursor: "5",
          continuation: null,
          hasMore: false,
          serverNow: instant,
          entitlement
        }),
        { headers: { "content-type": "application/json", "x-uredan-sync-features": advertised } }
      )
  );
  const databaseName = `organization-commands-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, { fetch: fetcher as typeof fetch, syncLeadership: false } as never)
  );
  await replica.initialize();
  await replica.sync();
  // From here on the device is offline: nothing uploads, so the move stays queued.
  fetcher.mockRejectedValue(new TypeError("offline"));
  return replica;
}

function queued(replica: PlannerReplica): Record<string, unknown>[] {
  return replica
    .getSnapshot()
    .queuedChanges.map(({ mutation }) => mutation as unknown as Record<string, unknown>);
}

/** The titles on `DAY`, as this device orders the day. */
function dayOrder(replica: PlannerReplica): string[] {
  return replica
    .getSnapshot()
    .tasks.filter(({ plannedDate }) => plannedDate === DAY)
    .toSorted((left, right) => left.sortKey - right.sortKey)
    .map(({ title }) => title);
}

/** Each task's exact position key, as the replica holds it. */
async function positionKeys(replica: PlannerReplica): Promise<Record<string, string>> {
  const { result } = await replica.write(async (write) => {
    const keys: Record<string, string> = {};
    for (const { id, title } of SERVER_TASKS) keys[title] = (await write.get(id))!.positionKey;
    return keys;
  });
  return result;
}

/** C to the start of the open lane: it now precedes A, where it followed B. */
const C_TO_START: TaskListMove = {
  taskId: C,
  listId: LIST,
  afterId: null,
  beforeId: A,
  previousAfterId: B,
  previousBeforeId: null
};

describe("listLaneMove", () => {
  const before = [
    { id: A, completed: false },
    { id: D, completed: true },
    { id: B, completed: false },
    { id: C, completed: false }
  ];

  it("names the task's neighbours in its lane, before and after", () => {
    const after = [before[3]!, before[1]!, before[0]!, before[2]!];
    expect(listLaneMove(before, after, C, LIST)).toEqual(C_TO_START);
  });

  it("skips the other lane, so a completed task is never an open task's anchor", () => {
    const after = [before[0]!, before[1]!, before[3]!, before[2]!];
    expect(listLaneMove(before, after, C, LIST)).toEqual({
      taskId: C,
      listId: LIST,
      afterId: A,
      beforeId: B,
      previousAfterId: B,
      previousBeforeId: null
    });
  });

  it("is null when the task keeps its neighbours or is missing", () => {
    expect(listLaneMove(before, before, C, LIST)).toBeNull();
    expect(listLaneMove(before, before.slice(0, 3), C, LIST)).toBeNull();
  });
});

describe("listMovePlannerSlots", () => {
  it("trades the day's position keys whole, in the List's new order", () => {
    const day = [
      { id: C, positionKey: position(6n) },
      { id: A, positionKey: position(1n) },
      { id: B, positionKey: position(3n) }
    ];
    expect(listMovePlannerSlots(day, 500)).toEqual([
      { taskId: C, positionKey: position(1n) },
      { taskId: A, positionKey: position(3n) },
      { taskId: B, positionKey: position(6n) }
    ]);
  });

  it("returns only changed keys, and none when more change than a move may carry", () => {
    const day = [
      { id: A, positionKey: position(1n) },
      { id: C, positionKey: position(6n) },
      { id: B, positionKey: position(3n) }
    ];
    expect(listMovePlannerSlots(day, 500)).toEqual([
      { taskId: C, positionKey: position(3n) },
      { taskId: B, positionKey: position(6n) }
    ]);
    expect(listMovePlannerSlots(day, 1)).toEqual([]);
  });
});

describe("moveTaskInListCommand", () => {
  it("keeps the online path, queueing nothing, while the kind is not advertised", async () => {
    const replica = await listReplica({ advertised: "v1" });
    expect(await moveTaskInListCommand(replica, C_TO_START)).toEqual({ route: "online" });
    expect(queued(replica)).toEqual([]);
  });

  it("queues one move, and the day trades its exact positions without touching other tasks", async () => {
    const replica = await listReplica();
    const before = await positionKeys(replica);
    expect(dayOrder(replica)).toEqual(["O1", "A", "O2", "B", "O3", "C", "D"]);

    expect(await moveTaskInListCommand(replica, C_TO_START)).toEqual({
      route: "outbox",
      organizationSortKey: 0
    });

    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "set-organization-order",
        taskId: C,
        baseRevision: "4",
        listId: LIST,
        afterId: null,
        beforeId: A,
        organizationSortKey: 0,
        previousOrganizationSortKey: 3072,
        previousAfterId: B,
        previousBeforeId: null,
        // The List's new order on DAY is C, A, D, B; E and U are on no slot.
        plannerSlots: [
          { taskId: C, positionKey: position(1n) },
          { taskId: A, positionKey: position(3n) },
          { taskId: D, positionKey: position(6n) },
          { taskId: B, positionKey: position(7n) }
        ]
      })
    ]);
    const after = await positionKeys(replica);
    expect(after).toEqual({
      ...before,
      C: position(1n),
      A: position(3n),
      D: position(6n),
      B: position(7n)
    });
    expect(dayOrder(replica)).toEqual(["O1", "C", "O2", "A", "O3", "D", "B"]);
    expect(replica.getSnapshot().tasks.find(({ id }) => id === C)?.organizationSortKey).toBe(0);
  });

  it("places by the anchors among every task in the List, and an unplanned move has no slots", async () => {
    const replica = await listReplica();
    const move: TaskListMove = {
      taskId: U,
      listId: LIST,
      afterId: A,
      beforeId: B,
      previousAfterId: E,
      previousBeforeId: null
    };
    // After A, so before the completed D: halfway between their List keys.
    expect(await moveTaskInListCommand(replica, move)).toEqual({
      route: "outbox",
      organizationSortKey: 1280
    });
    expect(queued(replica)).toEqual([
      expect.objectContaining({ taskId: U, organizationSortKey: 1280, plannerSlots: [] })
    ]);
  });

  it("keeps the online path for a task the device does not hold in that List", async () => {
    const replica = await listReplica();
    expect(await moveTaskInListCommand(replica, { ...C_TO_START, listId: OTHER_LIST })).toEqual({
      route: "online"
    });
    expect(
      await moveTaskInListCommand(replica, {
        ...C_TO_START,
        taskId: "b0000000-0000-4000-8000-000000000099"
      })
    ).toEqual({ route: "online" });
    expect(queued(replica)).toEqual([]);
  });

  it("keeps the online path when the kind closed before the write, and reports a failed save", async () => {
    const replica = await listReplica();
    const closing = {
      getSnapshot: replica.getSnapshot,
      write: () => Promise.reject(new PlannerReplicaClosedKindError("set-organization-order"))
    };
    expect(await moveTaskInListCommand(closing, C_TO_START)).toEqual({ route: "online" });
    const failure = new Error("The device could not save this change.");
    const failing = { getSnapshot: replica.getSnapshot, write: () => Promise.reject(failure) };
    await expect(moveTaskInListCommand(failing, C_TO_START)).rejects.toBe(failure);
  });
});
