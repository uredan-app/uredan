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
  task,
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import type { PlannerReplica } from "./planner-replica";
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncTask } from "./planner-sync-protocol";
import { splitTaskDurationCommand } from "./task-commands/checklist";

/**
 * A conflicted `split-duration` is Discard only (`CONFLICT_DISCARD_ONLY_KINDS`, ADR 0034,
 * 2026-11-08 amendment): the real replica against a scripted `/api/sync`. The conflict itself
 * already shows the task as the server has it, without the copy the split made on this device;
 * the split stays only in Review. Retry keeps the conflict, and Discard removes it, leaving the
 * task as the server has it, also after a reload.
 */

const sourceId = "00000000-0000-4000-8000-000000000001";
const copyId = "00000000-0000-4000-8000-000000000002";
const advertised = ["v1", "mutation:split-duration"].join(", ");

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

type ConflictReply = {
  reason: "changed-field" | "deleted";
  fields: string[];
  serverTask: SyncTask | null;
};

/** A replica holding a 60-minute task, split on this device into 45 and 15 minutes. */
async function splitOnThisDevice() {
  let reply: ConflictReply | null = null;
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const response =
      request.mutations.length > 0 && reply
        ? body({
            cursor: "6",
            results: request.mutations.map(({ mutationId }) => ({
              mutationId,
              status: "conflict",
              ...reply
            }))
          })
        : body();
    return new Response(JSON.stringify(response), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `replica-split-conflict-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const open = () =>
    createPlannerReplica(
      options(databaseName, {
        initialTasks: [task({ id: sourceId, title: "Write report", plannedMinutes: 60 })],
        fetch: fetcher as typeof fetch,
        syncLeadership: false
      } as never)
    );
  const replica = open();
  await replica.initialize();
  // The first sync learns the advertisement.
  await replica.sync();

  const result = await splitTaskDurationCommand(
    { replica, online: true },
    {
      taskId: sourceId,
      originalPlannedMinutes: 45,
      createdPlannedMinutes: 15,
      createId: () => copyId
    }
  );
  expect(result.route).toBe("outbox");
  expect(replica.getTask(sourceId)?.plannedMinutes).toBe(45);
  expect(replica.getTask(copyId)).toMatchObject({ title: "Write report", plannedMinutes: 15 });

  return {
    replica,
    /** Closes the replica and opens its database again, as a reload does. */
    async reopen() {
      replica.close();
      const reopened = open();
      await reopened.initialize();
      return reopened;
    },
    /** Uploads the split, which the server answers with `conflict`. */
    async conflictOn(conflict: ConflictReply) {
      reply = conflict;
      await replica.sync();
      reply = null;
      const conflicts = replica.getSnapshot().conflicts;
      expect(conflicts).toEqual([
        expect.objectContaining({ status: "conflict", reason: conflict.reason })
      ]);
      expect(replica.getSnapshot().queuedChanges).toEqual([]);
      return conflicts[0]!;
    }
  };
}

// Another device changed the estimate to 90 minutes before this split arrived.
const reestimated: ConflictReply = {
  reason: "changed-field",
  fields: ["plannedMinutes"],
  serverTask: task({ id: sourceId, title: "Write report", plannedMinutes: 90, revision: "4" })
};

describe("conflict Discard for split-duration (ADR 0034, 2026-11-08 amendment)", () => {
  it("keeps the conflict on Retry, which it does not offer", async () => {
    const { replica, conflictOn } = await splitOnThisDevice();
    const conflict = await conflictOn(reestimated);

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ mutationId: conflict.mutationId })
    ]);
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    replica.close();
  });

  it("shows the task as the server has it, without the copy, and keeps it so on Discard and reopening", async () => {
    const { replica, conflictOn, reopen } = await splitOnThisDevice();
    const conflict = await conflictOn(reestimated);

    const atServer = (shownBy: PlannerReplica) => {
      expect(shownBy.getSnapshot().queuedChanges).toEqual([]);
      expect(shownBy.getTask(sourceId)?.plannedMinutes).toBe(90);
      expect(shownBy.getTask(copyId)).toBeUndefined();
      expect(shownBy.getSnapshot().tasks.map(({ id }) => id)).toEqual([sourceId]);
    };
    atServer(replica);
    await expect(replica.resolveConflict(conflict.mutationId, "discard")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    atServer(replica);
    const reopened = await reopen();
    atServer(reopened);
    reopened.close();
  });

  it("shows neither task when the task was removed on another device, also after Discard", async () => {
    const { replica, conflictOn, reopen } = await splitOnThisDevice();
    const conflict = await conflictOn({ reason: "deleted", fields: [], serverTask: null });

    const removed = (shownBy: PlannerReplica) => {
      expect(shownBy.getSnapshot().queuedChanges).toEqual([]);
      expect(shownBy.getTask(sourceId)).toBeUndefined();
      expect(shownBy.getTask(copyId)).toBeUndefined();
    };
    removed(replica);
    await expect(replica.resolveConflict(conflict.mutationId, "discard")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    removed(replica);
    const reopened = await reopen();
    removed(reopened);
    reopened.close();
  });
});
