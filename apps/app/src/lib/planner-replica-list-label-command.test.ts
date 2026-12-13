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
import { PLANNER_SYNC_SCHEMA_VERSION, type SyncMutation } from "./planner-sync-protocol";
import { assignTaskListLabels } from "./task-commands/labels";

/**
 * `assignTaskListLabels` on the real replica against a scripted `/api/sync` that checks each
 * change's `previousLabelIds` as `list_labels.assign_v2` does (ADR 0026, 2026-11-08 amendment):
 * a change queued behind another unsynced one must expect that change's result, so both apply.
 */

const listA = "a0000000-0000-4000-8000-00000000000a";
const globalLabel = "c0000000-0000-4000-8000-000000000001";
const client = "c0000000-0000-4000-8000-000000000011";
const waiting = "c0000000-0000-4000-8000-000000000012";
const billing = "c0000000-0000-4000-8000-000000000013";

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

const advertised = ["v1", "entity:label", "mutation:create", "mutation:set-list-labels"].join(", ");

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

const labelSnapshot = {
  entitySnapshots: [
    {
      entityKind: "label",
      revision: "5",
      entities: [
        label(globalLabel, null, "Focus"),
        label(client, listA, "Client"),
        label(waiting, listA, "Waiting"),
        label(billing, listA, "Billing")
      ].map((entity) => ({ entityId: entity.id, revision: "3", entity })),
      next: null
    }
  ]
};

const sameIds = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && [...left].sort().join() === [...right].sort().join();

const databases: string[] = [];
afterEach(async () => {
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

/**
 * A replica whose server advertises `set-list-labels`, serves the label cache, and applies each
 * uploaded change in order against its own List assignments, as `assign_v2` checks them.
 */
async function replicaWithServer(assigned: string[]) {
  const server = { assigned: [...assigned], revision: 10 };
  const uploads: SyncMutation[] = [];
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const results = request.mutations.map((raw) => {
      const mutation = raw as SyncMutation;
      uploads.push(mutation);
      if (mutation.kind !== "set-list-labels") throw new Error(`Unexpected ${mutation.kind}`);
      const labelIds = mutation.labels.map(({ id }) => id);
      if (
        !sameIds(server.assigned, labelIds) &&
        !sameIds(server.assigned, mutation.previousLabelIds)
      ) {
        return {
          mutationId: mutation.mutationId,
          status: "conflict" as const,
          reason: "changed-field" as const,
          fields: ["listLabels"],
          serverTask: task({ listId: listA, revision: String(server.revision) })
        };
      }
      server.assigned = labelIds;
      server.revision += 1;
      return {
        mutationId: mutation.mutationId,
        status: "applied" as const,
        revision: String(server.revision)
      };
    });
    const reply =
      request.mutations.length > 0
        ? body({ cursor: String(server.revision), results })
        : body(fetcher.mock.calls.length === 2 ? labelSnapshot : {});
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `replica-list-label-command-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const seed = task({
    listId: listA,
    labels: [
      { id: globalLabel, name: "Focus" },
      ...assigned.map((id) => ({ id, name: id === client ? "Client" : "Waiting" }))
    ]
  });
  const replica = createPlannerReplica(
    options(databaseName, {
      initialTasks: [seed],
      fetch: fetcher as typeof fetch,
      syncLeadership: false
    } as never)
  );
  await replica.initialize();
  // The first sync learns the advertisement; the second receives the label cache.
  await replica.sync();
  await replica.sync();
  expect(await replica.readProjectedEntities("label")).not.toBeNull();
  return { replica, server, uploads, seed };
}

describe("assignTaskListLabels on the replica (ADR 0026, 2026-11-08 amendment)", () => {
  it("applies a second change queued offline behind an unsynced first one, without a conflict", async () => {
    const { replica, server, uploads, seed } = await replicaWithServer([client]);
    const context = { replica, online: false };

    await assignTaskListLabels(context, {
      taskId: seed.id,
      listId: listA,
      labels: [
        { id: client, name: "Client" },
        { id: waiting, name: "Waiting" }
      ]
    });
    await assignTaskListLabels(context, {
      taskId: seed.id,
      listId: listA,
      labels: [
        { id: waiting, name: "Waiting" },
        { id: billing, name: "Billing" }
      ]
    });
    // The row shows both changes before either syncs, the global label untouched.
    expect(replica.getSnapshot().tasks.find(({ id }) => id === seed.id)?.labelIds).toEqual([
      globalLabel,
      waiting,
      billing
    ]);

    await replica.sync();

    expect(
      uploads.map((mutation) =>
        mutation.kind === "set-list-labels"
          ? { labels: mutation.labels.map(({ id }) => id), previous: mutation.previousLabelIds }
          : null
      )
    ).toEqual([
      { labels: [client, waiting], previous: [client] },
      { labels: [waiting, billing], previous: [client, waiting] }
    ]);
    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    expect(server.assigned).toEqual([waiting, billing]);
    replica.close();
  });

  it("conflicts when the List assignments changed on the server since the change was queued", async () => {
    const { replica, server, seed } = await replicaWithServer([client]);
    await assignTaskListLabels(
      { replica, online: false },
      {
        taskId: seed.id,
        listId: listA,
        labels: [
          { id: client, name: "Client" },
          { id: waiting, name: "Waiting" }
        ]
      }
    );
    // Another device added "Billing" first.
    server.assigned = [client, billing];

    await replica.sync();

    expect(replica.getSnapshot().conflicts).toEqual([
      expect.objectContaining({ status: "conflict", fields: ["listLabels"] })
    ]);
    expect(server.assigned).toEqual([client, billing]);
    replica.close();
  });
});
