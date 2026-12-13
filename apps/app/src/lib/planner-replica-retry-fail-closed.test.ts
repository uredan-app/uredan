import { afterEach } from "vitest";

import {
  createPlannerReplica as createPageReplica,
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
import { createPlannerReplica } from "./planner-replica/replica";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  type SyncMutation,
  type SyncTask
} from "./planner-sync-protocol";
import { addChecklistItemsCommand } from "./task-commands/checklist";

/**
 * Review's Retry is injected (`retryConflict`): the page-facing `createPlannerReplica` supplies
 * `retryRegisteredConflict`, and the Background Sync drain passes null so the worker leaves the
 * rebuilders out. A replica without it must fail closed, keeping every conflict for a replica
 * that can retry it, instead of sending a registered kind down the built-in path, which would
 * drop it.
 */

const taskId = "00000000-0000-4000-8000-000000000001";
const advertised = [
  "v1",
  "mutation:checklist-add",
  "mutation:checklist-reorder",
  "mutation:checklist-remove",
  "mutation:checklist-restore"
].join(", ");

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

/**
 * A replica holding `seed`, built by `build`, whose server advertises the checklist item kinds
 * and answers every later upload with a conflict on `fields`, carrying `serverTask`.
 */
async function conflictingReplica(build: "drain" | "page", seed: SyncTask) {
  let conflict: { fields: string[]; serverTask: SyncTask } | null = null;
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const reply =
      request.mutations.length > 0 && conflict
        ? body({
            cursor: "6",
            results: request.mutations.map(({ mutationId }) => ({
              mutationId,
              status: "conflict",
              reason: "changed-field",
              ...conflict
            }))
          })
        : body();
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `replica-retry-fail-closed-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replicaOptions = {
    ...options(databaseName, { initialTasks: [seed], fetch: fetcher as typeof fetch }),
    syncLeadership: false
  };
  const replica =
    build === "drain"
      ? createPlannerReplica({ ...replicaOptions, retryConflict: null, parseEntityMutation: null })
      : createPageReplica(replicaOptions);
  await replica.initialize();
  await replica.sync();
  return {
    replica,
    async conflictOn(fields: string[], serverTask: SyncTask) {
      conflict = { fields, serverTask };
      await replica.sync();
      conflict = null;
      const conflicts = replica.getSnapshot().conflicts;
      expect(conflicts).toHaveLength(1);
      expect(replica.getSnapshot().queuedChanges).toEqual([]);
      return conflicts[0]!;
    }
  };
}

function queued(replica: PlannerReplica): SyncMutation[] {
  return replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation as SyncMutation);
}

async function conflictedAdd(build: "drain" | "page") {
  const setup = await conflictingReplica(build, task({ id: taskId }));
  const result = await addChecklistItemsCommand(
    { replica: setup.replica, online: true },
    { parentId: taskId, titles: ["Pack"], createId: () => crypto.randomUUID() }
  );
  expect(result.route).toBe("outbox");
  const conflict = await setup.conflictOn(["checklist"], task({ id: taskId, revision: "4" }));
  return { ...setup, conflict };
}

describe("Review's Retry without its rebuilders", () => {
  it("keeps a conflicted change of a registered kind and queues nothing", async () => {
    const { replica, conflict } = await conflictedAdd("drain");

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ mutationId: conflict.mutationId, mutation: conflict.mutation })
    ]);
    expect(queued(replica)).toEqual([]);
    // Discard still resolves it.
    await expect(replica.resolveConflict(conflict.mutationId, "discard")).resolves.toBe(true);
    expect(replica.getSnapshot().conflicts).toEqual([]);
    replica.close();
  });

  it("keeps a conflicted change of a built-in kind and queues nothing", async () => {
    const { replica, conflictOn } = await conflictingReplica("drain", task({ id: taskId }));
    await replica.patch(taskId, { title: "Call the printer" });
    const conflict = await conflictOn(
      ["title"],
      task({ id: taskId, title: "Email the printer", revision: "4" })
    );

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ mutationId: conflict.mutationId })
    ]);
    expect(queued(replica)).toEqual([]);
    replica.close();
  });

  it("queues the change again through the page-facing factory", async () => {
    const { replica, conflict } = await conflictedAdd("page");

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(replica)).toEqual([
      expect.objectContaining({ kind: "checklist-add", taskId, baseRevision: "4" })
    ]);
    replica.close();
  });
});
