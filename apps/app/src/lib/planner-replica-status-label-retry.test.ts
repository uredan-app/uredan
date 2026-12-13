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
import type { PlannerReplica, PlannerReplicaMutationInput } from "./planner-replica";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  type SyncMutation,
  type SyncTask
} from "./planner-sync-protocol";
import { chooseTaskStatus } from "./task-commands/status";

/**
 * Conflict Retry for `set-status` and `set-list-labels` (`CONFLICT_RETRY_REBUILDERS`): the real
 * replica against a scripted `/api/sync`. Retry must queue the owner's change again, rebuilt over
 * the task the server returned, instead of resolving the conflict and dropping it.
 */

const listA = "a0000000-0000-4000-8000-00000000000a";
const listB = "b0000000-0000-4000-8000-00000000000b";
const globalCatalog = "d0000000-0000-4000-8000-00000000000d";
const listACatalog = "d0000000-0000-4000-8000-0000000000a1";
const globalLabel = "c0000000-0000-4000-8000-000000000001";
const label1 = "c0000000-0000-4000-8000-000000000011";
const label2 = "c0000000-0000-4000-8000-000000000012";
const label3 = "c0000000-0000-4000-8000-000000000013";

function status(id: string, name: string, category: string, position: number) {
  return {
    id,
    name,
    colorToken: "stone" as const,
    category: category as "not_started" | "in_progress" | "complete",
    isDefault: position === 0,
    position
  };
}
const todo = status("f0000000-0000-4000-8000-000000000001", "To do", "not_started", 0);
const doing = status("f0000000-0000-4000-8000-000000000002", "Doing", "in_progress", 1);
const review = status("f0000000-0000-4000-8000-000000000003", "Review", "in_progress", 2);
const done = status("f0000000-0000-4000-8000-000000000004", "Done", "complete", 3);
const statuses = [todo, doing, review, done];

function label(id: string, listId: string | null, name: string) {
  return {
    id,
    listId,
    name,
    normalizedName: name.toLowerCase(),
    icon: null,
    colorToken: "stone",
    sortKey: 1024,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: instant,
    updatedAt: instant
  };
}

const advertised = [
  "v1",
  "entity:status-catalog",
  "entity:label",
  "mutation:create",
  "mutation:set-status",
  "mutation:set-list-labels"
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

const snapshots = {
  entitySnapshots: [
    {
      entityKind: "status-catalog",
      revision: "5",
      entities: [
        {
          entityId: globalCatalog,
          revision: "2",
          entity: {
            id: globalCatalog,
            listId: null,
            inherited: false,
            enabled: true,
            assignByDefault: true,
            version: 1,
            statuses,
            createdAt: instant,
            updatedAt: instant
          }
        },
        {
          // List A inherits the global workflow, with Statuses on.
          entityId: listACatalog,
          revision: "2",
          entity: {
            id: listACatalog,
            listId: listA,
            inherited: true,
            enabled: true,
            assignByDefault: false,
            version: 1,
            statuses: [],
            createdAt: instant,
            updatedAt: instant
          }
        }
      ],
      next: null
    },
    {
      entityKind: "label",
      revision: "5",
      entities: [
        label(globalLabel, null, "Focus"),
        label(label1, listA, "Client"),
        label(label2, listA, "Waiting"),
        label(label3, listA, "Billing")
      ].map((entity) => ({ entityId: entity.id, revision: "3", entity })),
      next: null
    }
  ]
};

const databases: string[] = [];
afterEach(async () => {
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

/**
 * A replica holding `seed` whose server advertises both kinds and serves their catalogs. Every
 * later upload settles as a `changed-field` conflict on `fields`, carrying `serverTask`.
 */
async function conflictingReplica(seed: SyncTask) {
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
        : body(fetcher.mock.calls.length === 2 ? snapshots : {});
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `replica-status-label-retry-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, {
      initialTasks: [seed],
      fetch: fetcher as typeof fetch,
      syncLeadership: false
    } as never)
  );
  await replica.initialize();
  // The first sync learns the advertisement; the second receives both catalogs.
  await replica.sync();
  await replica.sync();
  expect(await replica.readProjectedEntities("status-catalog")).not.toBeNull();
  expect(await replica.readProjectedEntities("label")).not.toBeNull();
  return {
    replica,
    /** Uploads the queue, which the server answers with this conflict. */
    async conflictOn(fields: string[], serverTask: SyncTask) {
      conflict = { fields, serverTask };
      await replica.sync();
      conflict = null;
      const conflicts = replica.getSnapshot().conflicts;
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0]).toMatchObject({ status: "conflict", fields });
      expect(replica.getSnapshot().queuedChanges).toEqual([]);
      return conflicts[0]!;
    }
  };
}

function queued(replica: PlannerReplica): SyncMutation[] {
  return replica.getSnapshot().queuedChanges.map(({ mutation }) => mutation as SyncMutation);
}

describe("conflict Retry for set-status (ADR 0032, 2026-11-08 amendment)", () => {
  it("queues the chosen status again, from the status the server shows now", async () => {
    const seed = task({ status: todo, statusOptions: statuses });
    const { replica, conflictOn } = await conflictingReplica(seed);
    const choice = await chooseTaskStatus(
      { replica, online: true },
      { taskId: seed.id, statusId: doing.id }
    );
    expect(choice.route).toBe("outbox");

    // Another device moved the task to Review first.
    const conflict = await conflictOn(
      ["status"],
      task({ status: review, statusOptions: statuses, revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "set-status",
        baseRevision: "4",
        catalogId: globalCatalog,
        statusId: doing.id,
        previousStatusId: review.id,
        expectedCategory: "in_progress",
        status: doing
      })
    ]);
    replica.close();
  });

  it("reopens a completed recurring occurrence through set-completion, then queues the status", async () => {
    const seed = task({
      status: todo,
      statusOptions: statuses,
      recurrenceStatus: "active"
    });
    const { replica, conflictOn } = await conflictingReplica(seed);
    await chooseTaskStatus({ replica, online: true }, { taskId: seed.id, statusId: doing.id });

    // Another device completed the occurrence, so sync refuses the reopen on `completion`.
    const conflict = await conflictOn(
      ["completion"],
      task({
        status: done,
        statusOptions: statuses,
        recurrenceStatus: "active",
        completedAt: instant,
        revision: "4"
      })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(queued(replica)).toEqual([
      expect.objectContaining({ kind: "set-completion", completed: false, baseRevision: "4" }),
      expect.objectContaining({
        kind: "set-status",
        baseRevision: "4",
        catalogId: globalCatalog,
        statusId: doing.id,
        // The server shows the owner's stored To do again once the occurrence reopens, never
        // the Done it showed while completed, which would conflict as `status_changed`.
        previousStatusId: todo.id,
        expectedCategory: "in_progress"
      })
    ]);
    expect(replica.getSnapshot().conflicts).toEqual([]);
    replica.close();
  });

  it("keeps the conflict while a List move is queued, which only the server's row resolves", async () => {
    const seed = task({ status: todo, statusOptions: statuses });
    const { replica, conflictOn } = await conflictingReplica(seed);
    await chooseTaskStatus({ replica, online: true }, { taskId: seed.id, statusId: doing.id });
    const conflict = await conflictOn(
      ["status"],
      task({ status: review, statusOptions: statuses, revision: "4" })
    );
    // Then the owner moves the task to List A, which inherits the global workflow. The server
    // keeps the task's selection there, which the replica cannot know before the move syncs.
    await replica.assignList(seed.id, listA, 1);

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts).toHaveLength(1);
    expect(queued(replica).map(({ kind }) => kind)).toEqual(["assign-list"]);
    replica.close();
  });

  it("keeps a reopen's conflict while a List move is queued, rather than guess what it shows", async () => {
    const seed = task({ status: todo, statusOptions: statuses, recurrenceStatus: "active" });
    const { replica, conflictOn } = await conflictingReplica(seed);
    await chooseTaskStatus({ replica, online: true }, { taskId: seed.id, statusId: doing.id });
    const conflict = await conflictOn(
      ["completion"],
      task({
        status: done,
        statusOptions: statuses,
        recurrenceStatus: "active",
        completedAt: instant,
        revision: "4"
      })
    );
    // Then the owner moves the occurrence to List A. Which status its reopen shows there depends
    // on the selection the server keeps, which the replica cannot know before the move syncs.
    await replica.assignList(seed.id, listA, 1);

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts).toHaveLength(1);
    expect(queued(replica).map(({ kind }) => kind)).toEqual(["assign-list"]);
    replica.close();
  });

  it("keeps the conflict while a completion is queued, which only the server's row resolves", async () => {
    const seed = task({ status: todo, statusOptions: statuses });
    const { replica, conflictOn } = await conflictingReplica(seed);
    await chooseTaskStatus({ replica, online: true }, { taskId: seed.id, statusId: doing.id });
    const conflict = await conflictOn(
      ["status"],
      task({ status: review, statusOptions: statuses, revision: "4" })
    );
    // Then the owner completes the task. The server shows a Complete status the task was given
    // earlier, else the Complete default, which the replica cannot know before it syncs.
    await replica.setCompletion(seed.id, true);

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts).toHaveLength(1);
    expect(queued(replica).map(({ kind }) => kind)).toEqual(["set-completion"]);
    replica.close();
  });
});

describe("conflict Retry for set-list-labels (ADR 0026, 2026-11-08 amendment)", () => {
  const seedLabels = [
    { id: globalLabel, name: "Focus" },
    { id: label1, name: "Client" }
  ];

  async function queueListLabels(replica: PlannerReplica, seed: SyncTask) {
    await replica.write(async (write) => {
      await write.append({
        schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
        taskId: seed.id,
        baseRevision: seed.revision,
        kind: "set-list-labels",
        listId: listA,
        labels: [
          { id: label1, name: "Client" },
          { id: label2, name: "Waiting" }
        ],
        previousLabelIds: [label1]
      } as PlannerReplicaMutationInput);
    });
  }

  it("queues the chosen labels again, from the List assignments the server shows now", async () => {
    const seed = task({ listId: listA, labels: seedLabels });
    const { replica, conflictOn } = await conflictingReplica(seed);
    await queueListLabels(replica, seed);

    // Another device added "Billing" from the same List first.
    const conflict = await conflictOn(
      ["listLabels"],
      task({
        listId: listA,
        labels: [...seedLabels, { id: label3, name: "Billing" }],
        revision: "4"
      })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);

    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "set-list-labels",
        baseRevision: "4",
        listId: listA,
        labels: [
          { id: label1, name: "Client" },
          { id: label2, name: "Waiting" }
        ],
        previousLabelIds: [label1, label3]
      })
    ]);
    replica.close();
  });

  it("keeps the conflict in Review when the task moved to another List", async () => {
    const seed = task({ listId: listA, labels: seedLabels });
    const { replica, conflictOn } = await conflictingReplica(seed);
    await queueListLabels(replica, seed);

    const conflict = await conflictOn(
      ["listId"],
      task({ listId: listB, labels: [{ id: globalLabel, name: "Focus" }], revision: "4" })
    );
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);

    expect(replica.getSnapshot().conflicts.map(({ mutationId }) => mutationId)).toEqual([
      conflict.mutationId
    ]);
    expect(queued(replica)).toEqual([]);
    replica.close();
  });
});
