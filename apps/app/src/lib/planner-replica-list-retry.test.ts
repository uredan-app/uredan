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
  vi,
  type PlannerSyncRequest
} from "./planner-replica-test-support";
import type { PlannerReplica } from "./planner-replica";
import {
  PLANNER_SYNC_SCHEMA_VERSION,
  type SyncEntityMutation,
  type SyncEntityPayloads
} from "./planner-sync-protocol";

/**
 * Conflict Retry for List edits (`CONFLICT_RETRY_REBUILDERS`, ADR 0055, Track B): the real
 * replica against a scripted `/api/sync` that serves Lists. Retry must queue the owner's same
 * change again over the List this device shows now, instead of resolving the conflict and
 * dropping it, and must keep a change it cannot rebuild for Discard.
 */

const [work, home, launch, docs] = [1, 2, 3, 4].map(
  (suffix) => `a0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string, string];

const advertised = [
  "v1",
  "entity:list",
  "mutation:list-create",
  "mutation:list-update",
  "mutation:list-move",
  "mutation:list-set-archived"
].join(", ");

type List = SyncEntityPayloads["list"];

function list(id: string, overrides: Partial<List> = {}): List {
  return {
    id,
    name: "Work",
    icon: null,
    colorToken: "teal",
    parentListId: null,
    sortKey: 1024,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: instant,
    updatedAt: instant,
    ...overrides
  };
}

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

type Conflict = {
  reason: string;
  fields: string[];
  /** The server's change that arrives with the conflict. */
  changes: Record<string, unknown>[];
};

/** A replica whose server serves `lists` at revision 3, and answers an upload with `conflict`. */
async function listReplica(lists: List[]) {
  let conflict: Conflict | null = null;
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const headers = init?.headers as Record<string, string>;
    const snapshot = headers["x-uredan-sync-entity-snapshot"]
      ? {
          entitySnapshots: [
            {
              entityKind: "list",
              revision: "5",
              entities: lists.map((entity) => ({ entityId: entity.id, revision: "3", entity })),
              next: null
            }
          ]
        }
      : {};
    const reply =
      request.mutations.length > 0 && conflict
        ? body({
            cursor: "6",
            results: request.mutations.map(({ mutationId }) => ({
              mutationId,
              status: "conflict",
              reason: conflict!.reason,
              fields: conflict!.fields,
              serverTask: null
            })),
            changes: conflict.changes
          })
        : body(snapshot);
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `replica-list-retry-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, { fetch: fetcher as typeof fetch, syncLeadership: false } as never)
  );
  await replica.initialize();
  // The first sync learns the advertisement, the next bootstraps the Lists.
  await replica.sync();
  await replica.sync();
  expect(await replica.readProjectedEntities("list")).toHaveLength(lists.length);
  return {
    replica,
    /** Queues `change` and uploads it, which the server answers with `next`. */
    async conflictOn(change: Record<string, unknown>, next: Conflict) {
      await replica.write((write) =>
        write.appendEntity({
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          entityKind: "list",
          entityId: work,
          baseRevision: "3",
          ...change
        } as never)
      );
      conflict = next;
      await replica.sync();
      conflict = null;
      const conflicts = replica.getSnapshot().conflicts;
      expect(conflicts).toHaveLength(1);
      expect(queued(replica)).toEqual([]);
      return conflicts[0]!;
    }
  };
}

function queued(replica: PlannerReplica): SyncEntityMutation[] {
  return replica
    .getSnapshot()
    .queuedChanges.map(({ mutation }) => mutation as unknown as SyncEntityMutation);
}

const upsert = (entity: List, revision = "6") => ({
  kind: "entity-upsert",
  revision,
  entityKind: "list",
  entityId: entity.id,
  entity
});

async function shown(replica: PlannerReplica, id = work) {
  return (await replica.readProjectedEntities("list"))!.find((record) => record.id === id);
}

describe("conflict Retry for List edits (ADR 0055, Track B)", () => {
  it("queues the same update again over the List's current values, never fewer fields", async () => {
    const { replica, conflictOn } = await listReplica([list(work)]);
    // Another device renamed the List; the color it already shows still matches the change.
    const conflict = await conflictOn(
      {
        kind: "list-update",
        values: { name: "Office", colorToken: "teal" },
        expected: { name: "Work", colorToken: null }
      },
      {
        reason: "changed-field",
        fields: ["name", "colorToken"],
        changes: [upsert(list(work, { name: "Studio", version: 2 }))]
      }
    );

    // Review titles the change by the name it sets.
    expect(conflict.taskTitle).toBe("Office");
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);
    expect(replica.getSnapshot().conflicts).toEqual([]);
    const [retried] = queued(replica);
    expect(queued(replica)).toHaveLength(1);
    expect(retried).toMatchObject({
      kind: "list-update",
      entityId: work,
      baseRevision: "6",
      values: { name: "Office", colorToken: "teal" },
      expected: { name: "Studio", colorToken: "teal" }
    });
    expect(retried!.mutationId).not.toBe(conflict.mutationId);
    expect(await shown(replica)).toMatchObject({
      entity: { name: "Office" },
      revision: "6",
      pending: true
    });
    replica.close();
  });

  it("queues the same move again, between the same neighbours, from where the List is now", async () => {
    const { replica, conflictOn } = await listReplica([
      list(work, { sortKey: 1024 }),
      list(home, { name: "Home", sortKey: 2048 }),
      list(launch, { name: "Launch", parentListId: home, sortKey: 1024 }),
      list(docs, { name: "Docs", parentListId: home, sortKey: 2048 })
    ]);
    const conflict = await conflictOn(
      {
        kind: "list-move",
        parentListId: home,
        previousParentListId: null,
        afterId: launch,
        beforeId: docs,
        sortKey: 1536,
        previousSortKey: 1024
      },
      {
        reason: "changed-field",
        fields: ["sortKey"],
        // Another device reordered the List among the top-level Lists.
        changes: [upsert(list(work, { sortKey: 4096, version: 2 }))]
      }
    );

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "list-move",
        entityId: work,
        baseRevision: "6",
        parentListId: home,
        previousParentListId: null,
        afterId: launch,
        beforeId: docs,
        sortKey: 1536,
        previousSortKey: 4096
      })
    ]);
    expect(await shown(replica)).toMatchObject({
      entity: { parentListId: home, sortKey: 1536 },
      pending: true
    });
    replica.close();
  });

  it("queues the same archive again, and clears one the List already shows", async () => {
    const { replica, conflictOn } = await listReplica([list(work)]);
    const archive = { kind: "list-set-archived", archived: true, previousArchived: false };
    const renamed = await conflictOn(archive, {
      reason: "changed-field",
      fields: ["name"],
      changes: [upsert(list(work, { name: "Studio", version: 2 }))]
    });
    await expect(replica.resolveConflict(renamed.mutationId, "retry")).resolves.toBe(true);
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "list-set-archived",
        baseRevision: "6",
        archived: true,
        previousArchived: false
      })
    ]);
    replica.close();

    const second = await listReplica([list(work)]);
    const archived = await second.conflictOn(archive, {
      reason: "changed-field",
      fields: ["archivedAt"],
      changes: [upsert(list(work, { archivedAt: instant, version: 2 }))]
    });
    await expect(second.replica.resolveConflict(archived.mutationId, "retry")).resolves.toBe(true);
    expect(second.replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(second.replica)).toEqual([]);
    second.replica.close();
  });

  it("keeps a move into an archived List for Discard, queueing nothing", async () => {
    const { replica, conflictOn } = await listReplica([
      list(work),
      list(home, { name: "Home", sortKey: 2048 })
    ]);
    const conflict = await conflictOn(
      {
        kind: "list-move",
        parentListId: home,
        previousParentListId: null,
        afterId: null,
        beforeId: null,
        sortKey: 1024,
        previousSortKey: 1024
      },
      {
        reason: "changed-field",
        fields: ["parentListId"],
        changes: [upsert(list(home, { name: "Home", sortKey: 2048, archivedAt: instant }))]
      }
    );

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(false);
    expect(replica.getSnapshot().conflicts.map(({ mutationId }) => mutationId)).toEqual([
      conflict.mutationId
    ]);
    expect(queued(replica)).toEqual([]);
    await expect(replica.resolveConflict(conflict.mutationId, "discard")).resolves.toBe(true);
    expect(replica.getSnapshot().conflicts).toEqual([]);
    replica.close();
  });

  it("keeps a change to a removed List, and never retries a create", async () => {
    const { replica, conflictOn } = await listReplica([list(work)]);
    const removed = await conflictOn(
      { kind: "list-update", values: { name: "Office" }, expected: { name: "Work" } },
      {
        reason: "deleted",
        fields: [],
        changes: [{ kind: "entity-delete", revision: "6", entityKind: "list", entityId: work }]
      }
    );
    await expect(replica.resolveConflict(removed.mutationId, "retry")).resolves.toBe(false);
    expect(queued(replica)).toEqual([]);
    expect(replica.getSnapshot().conflicts).toHaveLength(1);
    replica.close();

    const second = await listReplica([]);
    const create = await second.conflictOn(
      {
        kind: "list-create",
        baseRevision: null,
        list: { name: "Work", icon: null, colorToken: null, parentListId: null, sortKey: 1024 }
      },
      { reason: "already-exists", fields: [], changes: [] }
    );
    expect(create.taskTitle).toBe("Work");
    await expect(second.replica.resolveConflict(create.mutationId, "retry")).resolves.toBe(false);
    expect(queued(second.replica)).toEqual([]);
    expect(second.replica.getSnapshot().conflicts).toHaveLength(1);
    second.replica.close();
  });
});
