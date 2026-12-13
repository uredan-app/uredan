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
import {
  applyCaptureListLabels,
  captureTask,
  duplicateTask,
  retryCaptureDetails
} from "./task-commands/capture";
import { TaskListLabelsChoiceError } from "./task-commands/labels";

/**
 * A capture's List labels on the real replica against a scripted `/api/sync` (ADR 0026,
 * 2026-11-08 amendment; Track C, C4). While `set-list-labels` is queueable and the label cache is
 * served, they are queued in the create's own write after its List, so the server applies the
 * create, the List, and the labels in that order. Otherwise the capture keeps its request after
 * the create is acknowledged, as before.
 */

const listA = "a0000000-0000-4000-8000-00000000000a";
const globalLabel = "c0000000-0000-4000-8000-000000000001";
const client = "c0000000-0000-4000-8000-000000000011";
const waiting = "c0000000-0000-4000-8000-000000000012";
const archived = "c0000000-0000-4000-8000-000000000013";

function label(id: string, listId: string | null, name: string, archivedAt: string | null = null) {
  return {
    id,
    listId,
    name,
    normalizedName: name.toLowerCase(),
    icon: null,
    colorToken: "stone",
    sortKey: 1024,
    archivedAt,
    hasCustomIcon: false,
    version: 1,
    createdAt: instant,
    updatedAt: instant
  };
}

const labelsById = new Map([
  [globalLabel, { id: globalLabel, name: "Focus", listId: null }],
  [client, { id: client, name: "Client", listId: listA }],
  [waiting, { id: waiting, name: "Waiting", listId: listA }],
  [archived, { id: archived, name: "Old", listId: listA }]
]);

const ADVERTISED = ["v1", "entity:label", "mutation:create", "mutation:set-list-labels"];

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
        label(archived, listA, "Old", instant)
      ].map((entity) => ({ entityId: entity.id, revision: "3", entity })),
      next: null
    }
  ]
};

const databases: string[] = [];
afterEach(async () => {
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

type ServerTask = { listId: string | null; listLabels: string[] };

/**
 * A replica whose server advertises `features`, sends the label cache while `entity:label` is
 * among them, and applies each uploaded change in order the way the server checks it: a List or
 * List labels for a task it has not created, labels for a task outside their List, or List labels
 * whose `previousLabelIds` are not the task's, conflict.
 */
async function replicaWithServer(features: readonly string[]) {
  const server = { tasks: new Map<string, ServerTask>(), revision: 10 };
  const applied: string[] = [];
  const uploads: SyncMutation[] = [];
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const results = request.mutations.map((raw) => {
      const mutation = raw as SyncMutation;
      uploads.push(mutation);
      const conflict = {
        mutationId: mutation.mutationId,
        status: "conflict" as const,
        reason: "changed-field" as const,
        fields: ["listLabels"],
        serverTask: task({ id: mutation.taskId, revision: String(server.revision) })
      };
      const current = server.tasks.get(mutation.taskId);
      switch (mutation.kind) {
        case "create":
          server.tasks.set(mutation.taskId, { listId: null, listLabels: [] });
          break;
        case "assign-list":
          if (!current) return conflict;
          current.listId = mutation.listId;
          break;
        case "set-list-labels":
          if (
            !current ||
            current.listId !== mutation.listId ||
            current.listLabels.join() !== mutation.previousLabelIds.join()
          ) {
            return conflict;
          }
          current.listLabels = mutation.labels.map(({ id }) => id);
          break;
        default:
          break;
      }
      applied.push(mutation.kind);
      server.revision += 1;
      return {
        mutationId: mutation.mutationId,
        status: "applied" as const,
        revision: String(server.revision)
      };
    });
    const serveLabels = features.includes("entity:label") && fetcher.mock.calls.length === 2;
    const reply =
      request.mutations.length > 0
        ? body({ cursor: String(server.revision), results })
        : body(serveLabels ? labelSnapshot : {});
    return new Response(JSON.stringify(reply), {
      headers: {
        "content-type": "application/json",
        "x-uredan-sync-features": features.join(", ")
      }
    });
  });
  const databaseName = `replica-capture-list-labels-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, {
      initialTasks: [],
      fetch: fetcher as typeof fetch,
      syncLeadership: false
    } as never)
  );
  await replica.initialize();
  // The first sync learns the advertisement; the second receives the label cache, when served.
  await replica.sync();
  await replica.sync();
  return { replica, server, applied, uploads };
}

const catalog = {
  labelsById,
  listAvailable: (listId: string) => listId === listA,
  listVersion: () => 4
};

function capture(labelIds: readonly string[]) {
  return {
    title: "Send invoice",
    plannedMinutes: null,
    priority: "none" as const,
    plannedDate: null,
    backlogWeekStart: null,
    dueDate: null,
    dueTime: null,
    listId: listA,
    labelIds
  };
}

describe("a capture's List labels on the replica (ADR 0026, 2026-11-08 amendment)", () => {
  it("queues them with the create, and the server applies the create, its List, and its labels in order", async () => {
    const { replica, server, applied, uploads } = await replicaWithServer(ADVERTISED);

    const result = await captureTask({ replica }, capture([globalLabel, client, waiting]), catalog);

    // Nothing is left for the request after the create, and the row shows every label at once.
    expect(result.listLabelsQueued).toBe(true);
    expect(result.listLabels).toEqual([]);
    expect(result.task.labelIds).toEqual([globalLabel, client, waiting]);

    await replica.sync();

    expect(applied).toEqual(["create", "assign-list", "set-labels", "set-list-labels"]);
    const listLabels = uploads.find((mutation) => mutation.kind === "set-list-labels");
    expect(listLabels).toMatchObject({
      taskId: result.task.id,
      listId: listA,
      labels: [
        { id: client, name: "Client" },
        { id: waiting, name: "Waiting" }
      ],
      previousLabelIds: []
    });
    expect(server.tasks.get(result.task.id)).toEqual({
      listId: listA,
      listLabels: [client, waiting]
    });
    expect(replica.getSnapshot().conflicts).toEqual([]);
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    replica.close();
  });

  it("rolls the whole capture back when the server would refuse a List label", async () => {
    const { replica, uploads } = await replicaWithServer(ADVERTISED);

    await expect(captureTask({ replica }, capture([client, archived]), catalog)).rejects.toThrow(
      new TaskListLabelsChoiceError("Restore the archived label before assigning it.")
    );

    // Nothing was written: no task, nothing queued, nothing to upload.
    expect(replica.getSnapshot().tasks).toEqual([]);
    expect(replica.getSnapshot().queuedChanges).toEqual([]);
    expect(replica.getSnapshot().pendingCreates).toEqual([]);
    await replica.sync();
    expect(uploads).toEqual([]);
    replica.close();
  });

  it.each([
    [
      "only set-list-labels is advertised, without the label cache",
      ["v1", "mutation:create", "mutation:set-list-labels"]
    ],
    [
      "the label cache is served without set-list-labels",
      ["v1", "entity:label", "mutation:create"]
    ],
    ["neither is advertised", ["v1", "mutation:create"]]
  ])("keeps the request after the create when %s", async (_case, features) => {
    const { replica, applied } = await replicaWithServer(features);
    const read = vi.spyOn(replica, "readProjectedEntities");

    const result = await captureTask({ replica }, capture([globalLabel, client]), catalog);

    expect(result.listLabelsQueued).toBe(false);
    expect(result.listLabels).toEqual([{ id: client, name: "Client", listId: listA }]);
    expect(result.task.labelIds).toEqual([globalLabel]);
    // Without the kind, the capture reads nothing more than before.
    expect(read).toHaveBeenCalledTimes(features.includes("mutation:set-list-labels") ? 1 : 0);
    await replica.sync();
    expect(applied).toEqual(["create", "assign-list", "set-labels"]);
    replica.close();
  });

  it("reports them with a List left out, and its retry queues them after the List", async () => {
    const { replica, applied, server } = await replicaWithServer(ADVERTISED);
    let version: number | null = null;

    const result = await captureTask({ replica }, capture([client]), {
      ...catalog,
      listVersion: () => version
    });

    expect(result.failures).toEqual(["List", "List labels"]);
    expect(result.listLabelsQueued).toBe(false);
    expect(result.listLabels).toEqual([{ id: client, name: "Client", listId: listA }]);
    await replica.sync();
    expect(applied).toEqual(["create"]);

    version = 4;
    const retry = retryCaptureDetails("Send invoice", result.retry!, undefined, () =>
      applyCaptureListLabels(replica, {
        taskId: result.task.id,
        listId: listA,
        labels: result.listLabels,
        idempotencyKey: "labels-key"
      })
    );
    await retry();
    await replica.sync();

    // Offline-capable: queued on the device, and applied after the List, with nothing replaced.
    expect(applied).toEqual(["create", "assign-list", "set-list-labels"]);
    expect(server.tasks.get(result.task.id)).toEqual({ listId: listA, listLabels: [client] });
    expect(replica.getSnapshot().conflicts).toEqual([]);
    replica.close();
  });
});

describe("a Duplicate's List labels on the replica", () => {
  const source = {
    ...task({
      id: "d0000000-0000-4000-8000-00000000000d",
      listId: listA,
      labels: [
        { id: globalLabel, name: "Focus" },
        { id: client, name: "Client" }
      ]
    }),
    labelIds: [globalLabel, client],
    // No checklist, so only List labels could need the request after the copy.
    checklistProgress: null
  };

  it("queues them with the copy, leaving nothing for the request after it", async () => {
    const { replica, applied, server } = await replicaWithServer(ADVERTISED);

    const result = await duplicateTask(
      { replica },
      {
        source: source as never,
        id: "e0000000-0000-4000-8000-00000000000e",
        labelsById,
        listVersion: () => 4
      }
    );

    expect(result.task.labelIds).toEqual([globalLabel, client]);
    expect(result.failures).toEqual([]);
    expect(result.needsServerDetails).toBe(false);
    await replica.sync();
    expect(applied).toEqual(["create", "assign-list", "set-labels", "set-list-labels"]);
    expect(server.tasks.get(result.task.id)?.listLabels).toEqual([client]);
    replica.close();
  });

  it("keeps the copy and its request after the create when a List label is archived", async () => {
    const { replica, applied } = await replicaWithServer(ADVERTISED);

    const result = await duplicateTask(
      { replica },
      {
        source: { ...source, labelIds: [globalLabel, client, archived] } as never,
        id: "e0000000-0000-4000-8000-00000000000f",
        labelsById,
        listVersion: () => 4
      }
    );

    // The copy exists; its List labels follow the existing request, which reports any it cannot copy.
    expect(result.task.labelIds).toEqual([globalLabel]);
    expect(result.needsServerDetails).toBe(true);
    await replica.sync();
    expect(applied).toEqual(["create", "assign-list", "set-labels"]);
    replica.close();
  });
});
