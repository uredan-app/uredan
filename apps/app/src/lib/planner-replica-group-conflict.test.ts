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
 * device shows them now. It never groups fewer: a source that is gone, or that a grouping rule
 * now refuses, keeps the conflict for Discard.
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

/** A replica holding two tasks planned for one day, grouped on this device as "Admin". */
async function groupedOnThisDevice() {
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
        initialTasks: [first, second],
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
    async conflictOn(fields: string[], changes: Change[]) {
      reply = { fields, changes };
      await replica.sync();
      reply = null;
      const conflicts = replica.getSnapshot().conflicts;
      expect(conflicts).toEqual([
        expect.objectContaining({ status: "conflict", reason: "changed-field", fields })
      ]);
      expect(replica.getSnapshot().queuedChanges).toEqual([]);
      // The conflict leaves the tasks as the server has them: no parent, both sources unlinked.
      expect(replica.getTask(parentId)).toBeUndefined();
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
  it("groups the same tasks again as they are now, also after reopening", async () => {
    const { replica, original, conflictOn, reopen } = await groupedOnThisDevice();
    // Another device moved the second task to the next day first.
    const moved = { ...second, plannedDate: "2026-07-29", revision: "6", version: 1 };
    const conflict = await conflictOn(
      ["placement"],
      [{ kind: "upsert", revision: "6", task: moved }]
    );
    expect(grouping(replica).sourceParents).toEqual([null, null]);
    expect(replica.getTask(secondId)?.plannedDate).toBe("2026-07-29");

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    const queued = replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation);
    expect(queued).toHaveLength(1);
    expect(queued[0]).not.toMatchObject({ mutationId: original.mutationId });
    // The same tasks, order, title, parent, and items; the sources as they are now. The
    // placements now differ, so the parent goes to the top of the unplaced tasks.
    expect(queued[0]).toMatchObject({
      kind: "group-as-checklist",
      taskId: parentId,
      title: "Admin",
      parent: { listId: null, plannedDate: null, backlogWeekStart: null },
      sources: [
        { taskId: firstId, itemId: itemIds[0], baseRevision: "3", plannedDate: day },
        { taskId: secondId, itemId: itemIds[1], baseRevision: "6", plannedDate: "2026-07-29" }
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
    const reopened = await reopen();
    expect(reopened.getSnapshot().queuedChanges).toHaveLength(1);
    expect(grouping(reopened)).toEqual(grouped);
    reopened.close();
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
    ]
  ])("keeps the conflict, grouping nothing, when %s", async (_case, fields, changes) => {
    const { replica, conflictOn } = await groupedOnThisDevice();
    const conflict = await conflictOn(fields, changes);

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ mutationId: conflict.mutationId })
    ]);
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    expect(grouping(replica).items).toBeUndefined();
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
