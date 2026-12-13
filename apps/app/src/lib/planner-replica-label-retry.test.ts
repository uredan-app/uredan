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
 * Conflict Retry for label edits (`CONFLICT_RETRY_REBUILDERS`, ADR 0055, Track B step B2): the
 * real replica against a scripted `/api/sync` that serves labels and Lists. Retry must queue the
 * owner's same change again over the label this device shows now, instead of resolving the
 * conflict and dropping it, and must keep a change it cannot rebuild for Discard.
 */

const [deep, errands, home] = [1, 2, 3].map(
  (suffix) => `b0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string];
const work = "a0000000-0000-4000-8000-000000000001";

const advertised = [
  "v1",
  "entity:list",
  "entity:label",
  "mutation:label-create",
  "mutation:label-update",
  "mutation:label-move",
  "mutation:label-set-archived"
].join(", ");

type Label = SyncEntityPayloads["label"];
type List = SyncEntityPayloads["list"];

function label(id: string, name: string, overrides: Partial<Label> = {}): Label {
  return {
    id,
    listId: null,
    name,
    normalizedName: name.toLowerCase(),
    icon: null,
    colorToken: "teal",
    sortKey: null,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: instant,
    updatedAt: instant,
    ...overrides
  };
}

function list(overrides: Partial<List> = {}): List {
  return {
    id: work,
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

function snapshot(entityKind: "label" | "list", entities: (Label | List)[]) {
  return {
    entityKind,
    revision: "5",
    entities: entities.map((entity) => ({ entityId: entity.id, revision: "3", entity })),
    next: null
  };
}

/**
 * A replica whose server serves `labels` and `lists` at revision 3, and answers an upload with
 * `conflict`.
 */
async function labelReplica(labels: Label[], lists: List[] = [list()]) {
  let conflict: Conflict | null = null;
  const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as PlannerSyncRequest;
    const headers = init?.headers as Record<string, string>;
    const snapshots = headers["x-uredan-sync-entity-snapshot"]
      ? { entitySnapshots: [snapshot("list", lists), snapshot("label", labels)] }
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
        : body(snapshots);
    return new Response(JSON.stringify(reply), {
      headers: { "content-type": "application/json", "x-uredan-sync-features": advertised }
    });
  });
  const databaseName = `replica-label-retry-${crypto.randomUUID()}`;
  databases.push(databaseName);
  const replica = createPlannerReplica(
    options(databaseName, { fetch: fetcher as typeof fetch, syncLeadership: false } as never)
  );
  await replica.initialize();
  // The first sync learns the advertisement, the next bootstraps the labels and Lists.
  await replica.sync();
  await replica.sync();
  expect(await replica.readProjectedEntities("label")).toHaveLength(labels.length);
  return {
    replica,
    /** Queues `change` and uploads it, which the server answers with `next`. */
    async conflictOn(change: Record<string, unknown>, next: Conflict) {
      await replica.write((write) =>
        write.appendEntity({
          schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
          entityKind: "label",
          entityId: deep,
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

const upsert = (entityKind: "label" | "list", entity: Label | List, revision = "6") => ({
  kind: "entity-upsert",
  revision,
  entityKind,
  entityId: entity.id,
  entity
});

async function shownLabels(replica: PlannerReplica) {
  return (await replica.readProjectedEntities("label"))!
    .map(({ entity, pending }) => ({ name: entity.name, sortKey: entity.sortKey, pending }))
    .sort((left, right) => (left.sortKey ?? Infinity) - (right.sortKey ?? Infinity));
}

describe("conflict Retry for label edits (ADR 0055, Track B step B2)", () => {
  it("queues the same update again over the label's current values, never fewer fields", async () => {
    const { replica, conflictOn } = await labelReplica([label(deep, "Deep work")]);
    const conflict = await conflictOn(
      {
        kind: "label-update",
        values: { name: "Focus", colorToken: "rose" },
        expected: { name: "Deep work", colorToken: "teal" }
      },
      {
        reason: "changed-field",
        fields: ["name"],
        changes: [upsert("label", label(deep, "Studio", { version: 2 }))]
      }
    );

    // Review titles the change by the name it sets.
    expect(conflict.taskTitle).toBe("Focus");
    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);
    expect(replica.getSnapshot().conflicts).toEqual([]);
    const [retried] = queued(replica);
    expect(queued(replica)).toHaveLength(1);
    expect(retried).toMatchObject({
      kind: "label-update",
      entityId: deep,
      baseRevision: "6",
      values: { name: "Focus", colorToken: "rose" },
      expected: { name: "Studio", colorToken: "teal" }
    });
    expect(retried!.mutationId).not.toBe(conflict.mutationId);
    replica.close();
  });

  it("queues the same reorder again, keying a scope without keys as the server does", async () => {
    const { replica, conflictOn } = await labelReplica([
      label(deep, "Deep work"),
      label(errands, "Errands"),
      label(home, "Home")
    ]);
    // Deep work moved after Home; meanwhile another device renamed it.
    const conflict = await conflictOn(
      {
        kind: "label-move",
        afterId: home,
        beforeId: null,
        sortKey: 3072,
        previousSortKey: null
      },
      {
        reason: "changed-field",
        fields: ["name"],
        changes: [upsert("label", label(deep, "Deep focus", { version: 2 }))]
      }
    );

    await expect(replica.resolveConflict(conflict.mutationId, "retry")).resolves.toBe(true);
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "label-move",
        entityId: deep,
        baseRevision: "6",
        afterId: home,
        beforeId: null,
        sortKey: 3072,
        previousSortKey: null
      })
    ]);
    expect(await shownLabels(replica)).toEqual([
      { name: "Errands", sortKey: 1024, pending: false },
      { name: "Home", sortKey: 2048, pending: false },
      { name: "Deep focus", sortKey: 3072, pending: true }
    ]);
    replica.close();
  });

  it("queues the same archive again, and clears one the label already shows", async () => {
    const archive = { kind: "label-set-archived", archived: true, previousArchived: false };
    const { replica, conflictOn } = await labelReplica([label(deep, "Deep work")]);
    const renamed = await conflictOn(archive, {
      reason: "changed-field",
      fields: ["name"],
      changes: [upsert("label", label(deep, "Studio", { version: 2 }))]
    });
    await expect(replica.resolveConflict(renamed.mutationId, "retry")).resolves.toBe(true);
    expect(queued(replica)).toEqual([
      expect.objectContaining({
        kind: "label-set-archived",
        baseRevision: "6",
        archived: true,
        previousArchived: false
      })
    ]);
    replica.close();

    const second = await labelReplica([label(deep, "Deep work")]);
    const archived = await second.conflictOn(archive, {
      reason: "changed-field",
      fields: ["archivedAt"],
      changes: [upsert("label", label(deep, "Deep work", { archivedAt: instant, version: 2 }))]
    });
    await expect(second.replica.resolveConflict(archived.mutationId, "retry")).resolves.toBe(true);
    expect(second.replica.getSnapshot().conflicts).toEqual([]);
    expect(queued(second.replica)).toEqual([]);
    second.replica.close();
  });

  it("keeps a change to a label whose List was archived for Discard, queueing nothing", async () => {
    const { replica, conflictOn } = await labelReplica([
      label(deep, "Deep work", { listId: work })
    ]);
    const conflict = await conflictOn(
      { kind: "label-update", values: { name: "Focus" }, expected: { name: "Deep work" } },
      {
        reason: "changed-field",
        fields: ["listId"],
        changes: [upsert("list", list({ archivedAt: instant, version: 2 }))]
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

  it("keeps a change to a removed label, and never retries a create", async () => {
    const { replica, conflictOn } = await labelReplica([label(deep, "Deep work")]);
    const removed = await conflictOn(
      { kind: "label-update", values: { name: "Focus" }, expected: { name: "Deep work" } },
      {
        reason: "deleted",
        fields: [],
        changes: [{ kind: "entity-delete", revision: "6", entityKind: "label", entityId: deep }]
      }
    );
    await expect(replica.resolveConflict(removed.mutationId, "retry")).resolves.toBe(false);
    expect(queued(replica)).toEqual([]);
    expect(replica.getSnapshot().conflicts).toHaveLength(1);
    replica.close();

    const second = await labelReplica([]);
    const create = await second.conflictOn(
      {
        kind: "label-create",
        baseRevision: null,
        label: { listId: null, name: "Errands", icon: null, colorToken: "teal" }
      },
      { reason: "already-exists", fields: [], changes: [] }
    );
    // Review titles a create by the name it sets.
    expect(create.taskTitle).toBe("Errands");
    await expect(second.replica.resolveConflict(create.mutationId, "retry")).resolves.toBe(false);
    expect(queued(second.replica)).toEqual([]);
    expect(second.replica.getSnapshot().conflicts).toHaveLength(1);
    second.replica.close();
  });
});
