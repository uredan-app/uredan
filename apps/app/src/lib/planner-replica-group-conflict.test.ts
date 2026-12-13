import { afterEach } from "vitest";

import {
  createPlannerReplica,
  describe,
  entitlement,
  expect,
  indexedDB,
  instant,
  it,
  options,
  positionKeyFromLegacySortKey,
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import type { PlannerReplica } from "./planner-replica";
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncTask } from "./planner-sync-protocol";
import { groupAsChecklistCommand } from "./task-commands/checklist";

/**
 * Group again for a conflicted `group-as-checklist` (`CONFLICT_RETRY_REBUILDERS`, ADR 0034,
 * 2026-11-08 amendment): the real replica against a scripted `/api/sync`. Group again queues the
 * same tasks, in the same order, under the same title, parent, and item IDs, grouped as this
 * device shows them now, and puts the checklist where they all are. It never groups fewer, and
 * never pulls a task out of where another device put it: a source that is gone, one a grouping
 * rule now refuses, or sources that no longer share the day or List they shared keep the
 * conflict for Discard.
 */

const firstId = "00000000-0000-4000-8000-0000000000a1";
const secondId = "00000000-0000-4000-8000-0000000000a2";
const parentId = "00000000-0000-4000-8000-0000000000b0";
const itemIds = ["00000000-0000-4000-8000-0000000000b1", "00000000-0000-4000-8000-0000000000b2"];
const day = "2026-07-28";
const advertised = ["v1", "mutation:group-as-checklist"].join(", ");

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
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

const first = task({
  id: firstId,
  title: "Call bank",
  plannedDate: day,
  positionKey: positionKeyFromLegacySortKey(1024),
  revision: "3"
});
const second = task({
  id: secondId,
  title: "Pay rent",
  plannedDate: day,
  positionKey: positionKeyFromLegacySortKey(2048),
  revision: "4"
});

type Change =
  | { kind: "upsert"; revision: string; task: SyncTask }
  | {
      kind: "delete";
      revision: string;
      taskId: string;
    };

/**
 * A replica holding two tasks, planned for one day unless `sources` says otherwise, grouped on
 * this device as "Admin".
 */
async function groupedOnThisDevice(sources: readonly [SyncTask, SyncTask] = [first, second]) {
  let reply: { fields: string[]; changes: Change[] } | null = null;
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const response =
      request.mutations.length > 0 && reply
        ? body({
            cursor: "6",
            results: request.mutations.map(({ mutationId }) => ({
              mutationId,
              status: "conflict",
              reason: "changed-field",
              fields: reply!.fields,
              // The parent was never created, so a group's conflict has no server task.
              serverTask: null
            })),
            changes: reply.changes
          })
        : body();
    return new Response(JSON.stringify(response), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `replica-group-conflict-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const open = () =>
    createPlannerReplica(
      options(databaseName, {
        initialTasks: [...sources],
        fetch: fetcher as typeof fetch,
        syncLeadership: false
      } as never)
    );
  const replica = open();
  await replica.initialize();
  // The first sync learns the advertisement.
  await replica.sync();

  const ids = [parentId, ...itemIds];
  const result = await groupAsChecklistCommand(
    { replica, online: true },
    { sourceIds: [firstId, secondId], title: "Admin", createId: () => ids.shift()! }
  );
  expect(result.route).toBe("outbox");
  const [queued] = replica.getSnapshot().queuedChanges;

  return {
    replica,
    /** The group as the command queued it. */
    original: queued!.mutation,
    /** Closes the replica and opens its database again, as a reload does. */
    async reopen() {
      replica.close();
      const reopened = open();
      await reopened.initialize();
      return reopened;
    },
    /** Uploads the group, which conflicts on `fields` while the pull brings `changes`. */
    async conflictOn(fields: string[], changes: Change[], parentShown = false) {
      reply = { fields, changes };
      await replica.sync();
      reply = null;
      const conflicts = replica.getSnapshot().conflicts;
      expect(conflicts).toEqual([
        expect.objectContaining({ status: "conflict", reason: "changed-field", fields })
      ]);
      expect(replica.getSnapshot().queuedChanges).toEqual([]);
      // The conflict leaves the tasks as the server has them: no parent, both sources unlinked.
      if (!parentShown) expect(replica.getTask(parentId)).toBeUndefined();
      return conflicts[0]!;
    }
  };
}

/** The parent's items and each source's parent, as `shownBy` shows them. */
function grouping(shownBy: PlannerReplica) {
  return {
    items: shownBy.getTask(parentId)?.checklistItems?.map(({ id, taskId }) => ({ id, taskId })),
    sourceParents: [firstId, secondId].map((id) => shownBy.getTask(id)?.parentTaskId ?? null)
  };
}

describe("conflict Group again for group-as-checklist (ADR 0034, 2026-11-08 amendment)", () => {
  it("groups the same tasks again where they all moved, also after reopening", async () => {
    const { replica, original, conflictOn, reopen } = await groupedOnThisDevice();
    // Another device moved both tasks to the next day first.
    const next = "2026-07-29";
    const conflict = await conflictOn(
      ["placement"],
      [
        { kind: "upsert", revision: "6", task: { ...first, plannedDate: next, revision: "6" } },
        { kind: "upsert", revision: "6", task: { ...second, plannedDate: next, revision: "6" } }
      ]
    );
    expect(grouping(replica).sourceParents).toEqual([null, null]);

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    const queued = replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation);
    expect(queued).toHaveLength(1);
    expect(queued[0]).not.toMatchObject({ mutationId: original.mutationId });
    // The same tasks, order, title, parent, and items; the sources as they are now, and the
    // parent on the day they share now, at the first task's place.
    expect(queued[0]).toMatchObject({
      kind: "group-as-checklist",
      taskId: parentId,
      title: "Admin",
      parent: { listId: null, plannedDate: next, backlogWeekStart: null },
      sources: [
        { taskId: firstId, itemId: itemIds[0], baseRevision: "6", plannedDate: next },
        { taskId: secondId, itemId: itemIds[1], baseRevision: "6", plannedDate: next }
      ],
      affectedTaskIds: [firstId, secondId]
    });
    const grouped = {
      items: [
        { id: itemIds[0], taskId: firstId },
        { id: itemIds[1], taskId: secondId }
      ],
      sourceParents: [parentId, parentId]
    };
    expect(grouping(replica)).toEqual(grouped);
    expect(replica.getTask(parentId)?.plannedDate).toBe(next);
    const reopened = await reopen();
    expect(reopened.getSnapshot().queuedChanges).toHaveLength(1);
    expect(grouping(reopened)).toEqual(grouped);
    expect(reopened.getTask(parentId)?.plannedDate).toBe(next);
    reopened.close();
  });

  // Grouping takes every source off its own day; one another device planned for a new day since
  // is taken off it too, which Review names.
  it("groups tasks on different days again, taking a newly planned one off its day", async () => {
    const later = { ...second, plannedDate: "2026-07-29" };
    const { replica, conflictOn, reopen } = await groupedOnThisDevice([first, later]);
    const conflict = await conflictOn(
      ["placement"],
      [
        {
          kind: "upsert",
          revision: "6",
          task: { ...later, plannedDate: "2026-07-31", revision: "6" }
        }
      ]
    );
    expect(replica.getTask(secondId)?.plannedDate).toBe("2026-07-31");

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    const [queued] = replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation);
    expect(queued).toMatchObject({
      kind: "group-as-checklist",
      taskId: parentId,
      parent: { listId: null, plannedDate: null, backlogWeekStart: null },
      sources: [
        { taskId: firstId, plannedDate: day },
        { taskId: secondId, baseRevision: "6", plannedDate: "2026-07-31" }
      ]
    });
    for (const shownBy of [replica, await reopen()]) {
      expect(grouping(shownBy).sourceParents).toEqual([parentId, parentId]);
      expect(shownBy.getTask(secondId)?.plannedDate ?? null).toBeNull();
      shownBy.close();
    }
  });

  it.each([
    [
      "a source was deleted on another device",
      ["task"],
      [{ kind: "delete", revision: "6", taskId: secondId }] as Change[]
    ],
    [
      "a grouping rule now refuses a source",
      ["recurrence"],
      [
        {
          kind: "upsert",
          revision: "6",
          task: { ...second, recurrenceStatus: "active", revision: "6", version: 1 }
        }
      ] as Change[]
    ],
    [
      "one task moved to another day, so they no longer share one",
      ["placement"],
      [
        {
          kind: "upsert",
          revision: "6",
          task: { ...second, plannedDate: "2026-07-29", revision: "6" }
        }
      ] as Change[]
    ],
    [
      "one task moved to a List, so they no longer share one",
      ["listId"],
      [
        {
          kind: "upsert",
          revision: "6",
          task: { ...second, listId: "00000000-0000-4000-8000-0000000000c1", revision: "6" }
        }
      ] as Change[]
    ],
    [
      "a task with the parent's ID arrived from another device",
      ["placement"],
      [
        {
          kind: "upsert",
          revision: "6",
          task: { ...first, plannedDate: "2026-07-29", revision: "6" }
        },
        {
          kind: "upsert",
          revision: "6",
          task: { ...second, plannedDate: "2026-07-29", revision: "6" }
        },
        {
          kind: "upsert",
          revision: "6",
          task: task({ id: parentId, title: "Admin", revision: "6" })
        }
      ] as Change[]
    ]
  ])("keeps the conflict, grouping nothing, when %s", async (_case, fields, changes) => {
    const { replica, conflictOn } = await groupedOnThisDevice();
    const parentShown = changes.some(
      (change) => change.kind === "upsert" && change.task.id === parentId
    );
    const conflict = await conflictOn(fields, changes, parentShown);

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ mutationId: conflict.mutationId })
    ]);
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    expect(grouping(replica).sourceParents).toEqual([null, null]);
    replica.close();
  });

  it("leaves the tasks as the server has them on Discard, also after reopening", async () => {
    const { replica, conflictOn, reopen } = await groupedOnThisDevice();
    const moved = { ...second, listId: "00000000-0000-4000-8000-0000000000c1", revision: "6" };
    const conflict = await conflictOn(["listId"], [{ kind: "upsert", revision: "6", task: moved }]);

    await expect(replica.resolveConflict(conflict.mutationId, "discard")).resolves.toBe(true);

    const atServer = (shownBy: PlannerReplica) => {
      expect(shownBy.getSnapshot().conflicts).toEqual([]);
      expect(shownBy.getSnapshot().queuedChanges).toEqual([]);
      expect(grouping(shownBy)).toEqual({ items: undefined, sourceParents: [null, null] });
      expect(shownBy.getTask(firstId)).toMatchObject({ plannedDate: day });
      expect(shownBy.getTask(secondId)).toMatchObject({ listId: moved.listId, plannedDate: day });
    };
    atServer(replica);
    const reopened = await reopen();
    atServer(reopened);
    reopened.close();
  });
});
