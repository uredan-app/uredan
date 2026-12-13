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
  vi
} from "./planner-replica-test-support";
import type { PlannerReplica } from "./planner-replica";
import { createPlannerReplica } from "./planner-replica/replica";
import type { PlannerReplicaEntityMutationInput } from "./planner-replica/task-operations";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./planner-sync-protocol";

/**
 * Entity parsing is injected (`parseEntityMutation`): the page-facing `createPlannerReplica`
 * supplies the registered schemas, and the Background Sync drain passes null so the worker leaves
 * them out. A replica without it must fail closed: an entity change is refused before it takes a
 * client sequence, so nothing unvalidated is queued and the next change takes the sequence it
 * would have taken anyway.
 */

const advertised = [
  "v1",
  "entity:list",
  "mutation:list-create",
  "mutation:list-update",
  "mutation:list-move",
  "mutation:list-set-archived"
].join(", ");

const listId = "00000000-0000-4000-8000-000000000101";

const listCreate: PlannerReplicaEntityMutationInput = {
  schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
  entityKind: "list",
  entityId: listId,
  baseRevision: null,
  kind: "list-create",
  list: { name: "Work", icon: null, colorToken: null, parentListId: null, sortKey: 1024 }
};

const databases: string[] = [];
afterEach(async () => {
  for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
});

/** A replica, built by `build`, whose server advertises the List kinds, after its first syncs. */
async function listReplica(build: "drain" | "page", databaseName: string) {
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    const reply = {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      results: [],
      changes: [],
      cursor: "5",
      continuation: null,
      hasMore: false,
      serverNow: instant,
      entitlement,
      ...(headers["x-uredan-sync-entity-snapshot"]
        ? {
            entitySnapshots: [{ entityKind: "list", revision: "5", entities: [], next: null }]
          }
        : {})
    };
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const replicaOptions = {
    ...options(databaseName, { fetch: fetcher as typeof fetch }),
    syncLeadership: false
  };
  const replica =
    build === "drain"
      ? createPlannerReplica({ ...replicaOptions, retryConflict: null, parseEntityMutation: null })
      : createPageReplica(replicaOptions);
  await replica.initialize();
  await replica.sync();
  await replica.sync();
  return replica;
}

function database(): string {
  const name = `replica-entity-parse-fail-closed-${crypto.randomUUID()}`;
  databases.push(name);
  return name;
}

async function queueListCreate(replica: PlannerReplica) {
  const { result } = await replica.write((write) => write.appendEntity(listCreate));
  return result;
}

describe("Queueing an entity change without its parser", () => {
  it("refuses the change, queues nothing, and leaves the client sequence where it was", async () => {
    // The sequence a List create takes on a replica that has queued nothing.
    const control = await listReplica("page", database());
    const expected = await queueListCreate(control);
    expect(expected.clientSequence).toEqual(expect.any(String));
    control.close();

    const databaseName = database();
    const drain = await listReplica("drain", databaseName);
    await expect(queueListCreate(drain)).rejects.toThrow(
      "This replica does not queue entity changes."
    );
    expect(drain.getSnapshot().queuedChanges).toEqual([]);
    drain.close();

    // The same device's next change, from a page, takes the sequence the refused one would have.
    const page = await listReplica("page", databaseName);
    expect(page.getSnapshot().queuedChanges).toEqual([]);
    const queued = await queueListCreate(page);
    expect(queued.clientSequence).toBe(expected.clientSequence);
    expect(page.getSnapshot().queuedChanges.map(({ mutation }) => mutation)).toEqual([queued]);
    page.close();
  });
});
