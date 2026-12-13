import { afterEach, describe, expect, it } from "vitest";

import { IDBKeyRange, indexedDB } from "./planner-replica-test-support";
import type { SyncEntityMutation, SyncEntityPayloads } from "./planner-sync-protocol";
import {
  ENTITY_SIBLING_FOLDS,
  foldSettledEntityMutation,
  projectEntities
} from "./planner-replica/entity-projection";
import { LABEL_SIBLING_FOLDS } from "./planner-replica/label-folds";
import {
  ReplicaDatabase,
  type ReplicaEntityRecord,
  type ReplicaOutboxRecord
} from "./planner-replica/storage";

/**
 * Track B step B2 (ADR 0055): a label move that renumbers its scope keys the whole scope on this
 * device, as the server's renumbering does in the move's revision. The server renumbers when a
 * label in the scope has no key yet, which every label created online lacks, so the first reorder
 * of such a scope is the common case; it also renumbers a keyed scope when no integer midpoint
 * fits between the new neighbours.
 */

const ownerId = "11111111-1111-4111-8111-111111111111";
const listId = "33333333-3333-4333-8333-333333333333";
const createdAt = "2026-12-01T09:00:00.000Z";
const at = "2026-12-13T10:00:00.000Z";

function labelId(n: number): string {
  return `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;
}

function label(
  n: number,
  name: string,
  values: Partial<SyncEntityPayloads["label"]> = {}
): SyncEntityPayloads["label"] {
  return {
    id: labelId(n),
    listId: null,
    name,
    normalizedName: name.toLowerCase(),
    icon: null,
    colorToken: "stone",
    sortKey: null,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt,
    updatedAt: createdAt,
    ...values
  };
}

function row(entity: SyncEntityPayloads["label"], revision = "7"): ReplicaEntityRecord<"label"> {
  return { ownerId, id: entity.id, entity, revision };
}

let sequence = 0;
function move(
  n: number,
  anchors: { afterId: string | null; beforeId: string | null },
  sortKey: number,
  previousSortKey: number | null = null
): ReplicaOutboxRecord {
  sequence += 1;
  const mutation = {
    schemaVersion: 1,
    mutationId: `55555555-5555-4555-8555-${String(sequence).padStart(12, "0")}`,
    clientId: "66666666-6666-4666-8666-666666666666",
    clientSequence: String(sequence),
    entityKind: "label",
    entityId: labelId(n),
    baseRevision: "7",
    kind: "label-move",
    ...anchors,
    sortKey,
    previousSortKey
  } as unknown as SyncEntityMutation;
  return {
    ownerId,
    mutationId: mutation.mutationId,
    taskId: labelId(n),
    entityKey: `label:${labelId(n)}`,
    sequenceKey: String(sequence).padStart(20, "0"),
    mutation: mutation as unknown as ReplicaOutboxRecord["mutation"],
    createdAt: at,
    attempts: 0
  };
}

/** The projected labels of one scope in the order the Tasks sidebar shows them. */
function shown(records: ReturnType<typeof projectEntities<"label">>, scope: string | null = null) {
  return records
    .filter(({ entity }) => entity.listId === scope && entity.archivedAt === null)
    .sort((left, right) => {
      const a = left.entity;
      const b = right.entity;
      if (a.sortKey !== b.sortKey) {
        if (a.sortKey === null) return 1;
        if (b.sortKey === null) return -1;
        return a.sortKey - b.sortKey;
      }
      return a.normalizedName < b.normalizedName ? -1 : 1;
    })
    .map(({ entity, pending }) => [entity.name, entity.sortKey, pending]);
}

describe("a label move in a scope without keys (ADR 0055, Track B step B2)", () => {
  it("registers the scope fold for label moves only", () => {
    expect(ENTITY_SIBLING_FOLDS.label).toBe(LABEL_SIBLING_FOLDS);
    expect(Object.keys(LABEL_SIBLING_FOLDS)).toEqual(["label-move"]);
  });

  it("keys the whole scope in its new order, as the server renumbers it", () => {
    const stored = [label(1, "Apple"), label(2, "Banana"), label(3, "Cherry")].map((entity) =>
      row(entity)
    );
    // Cherry moves to the top: the command's provisional key is the renumbered position.
    const records = projectEntities("label", stored, [
      move(3, { afterId: null, beforeId: labelId(1) }, 1024)
    ]);

    expect(shown(records)).toEqual([
      ["Cherry", 1024, true],
      ["Apple", 2048, false],
      ["Banana", 3072, false]
    ]);
    expect(records.find(({ id }) => id === labelId(1))?.entity.updatedAt).toBe(at);
  });

  it("takes the moved label's key from the renumbering, whatever the queued key", () => {
    const stored = [label(1, "Apple"), label(2, "Banana"), label(3, "Cherry")].map((entity) =>
      row(entity)
    );
    const records = projectEntities("label", stored, [
      move(1, { afterId: labelId(2), beforeId: labelId(3) }, 9999)
    ]);

    expect(shown(records)).toEqual([
      ["Banana", 1024, false],
      ["Apple", 2048, true],
      ["Cherry", 3072, false]
    ]);
  });

  it("renumbers a scope with keyed and unkeyed labels, leaving keys that stay", () => {
    const stored = [
      label(1, "Apple", { sortKey: 1024 }),
      label(2, "Banana"),
      label(3, "Cherry")
    ].map((entity) => row(entity));
    const records = projectEntities("label", stored, [
      move(3, { afterId: labelId(1), beforeId: labelId(2) }, 2048)
    ]);

    expect(shown(records)).toEqual([
      ["Apple", 1024, false],
      ["Cherry", 2048, true],
      ["Banana", 3072, false]
    ]);
    expect(records.find(({ id }) => id === labelId(1))?.entity.updatedAt).toBe(createdAt);
  });

  it("changes only the moved label in a keyed scope", () => {
    const stored = [
      label(1, "Apple", { sortKey: 1024 }),
      label(2, "Banana", { sortKey: 2048 }),
      label(3, "Cherry", { sortKey: 3072 })
    ].map((entity) => row(entity));
    const records = projectEntities("label", stored, [
      move(3, { afterId: labelId(1), beforeId: labelId(2) }, 1536, 3072)
    ]);

    expect(shown(records)).toEqual([
      ["Apple", 1024, false],
      ["Cherry", 1536, true],
      ["Banana", 2048, false]
    ]);
  });

  it("renumbers a keyed scope when no integer midpoint fits, as the server does", () => {
    const stored = [
      label(1, "Apple", { sortKey: 1024 }),
      label(2, "Banana", { sortKey: 1025 }),
      label(3, "Cherry", { sortKey: 2048 }),
      label(4, "Damson", { sortKey: 3072 })
    ].map((entity) => row(entity));
    // Damson moves between Apple and Banana, whose keys are adjacent: the server renumbers.
    const records = projectEntities("label", stored, [
      move(4, { afterId: labelId(1), beforeId: labelId(2) }, 2048, 3072)
    ]);

    expect(shown(records)).toEqual([
      ["Apple", 1024, false],
      ["Damson", 2048, true],
      ["Banana", 3072, false],
      ["Cherry", 4096, false]
    ]);
    // Apple keeps its key, so it keeps its row as the server sent it.
    expect(records.find(({ id }) => id === labelId(1))?.entity.updatedAt).toBe(createdAt);
    expect(records.find(({ id }) => id === labelId(2))?.entity.updatedAt).toBe(at);
  });

  it("keys only the moved label's scope, and never an archived label", () => {
    const stored = [
      label(1, "Apple", { listId }),
      label(2, "Banana", { listId }),
      label(3, "Cherry", { listId, archivedAt: createdAt }),
      label(4, "Global")
    ].map((entity) => row(entity));
    const records = projectEntities("label", stored, [
      move(2, { afterId: null, beforeId: labelId(1) }, 1024)
    ]);

    expect(shown(records, listId)).toEqual([
      ["Banana", 1024, true],
      ["Apple", 2048, false]
    ]);
    expect(records.find(({ id }) => id === labelId(3))?.entity.sortKey).toBeNull();
    expect(records.find(({ id }) => id === labelId(4))?.entity.sortKey).toBeNull();
  });

  it("keys the scope around an archived label that moves, as the server does", () => {
    const stored = [
      label(1, "Apple"),
      label(2, "Banana"),
      label(3, "Cherry", { archivedAt: createdAt })
    ].map((entity) => row(entity));
    const records = projectEntities("label", stored, [
      move(3, { afterId: labelId(1), beforeId: labelId(2) }, 2048)
    ]);

    expect(records.map(({ entity }) => [entity.name, entity.sortKey])).toEqual([
      ["Apple", 1024],
      ["Banana", 3072],
      ["Cherry", 2048]
    ]);
  });

  it("changes nothing when the label already sits where the move puts it", () => {
    const stored = [label(1, "Apple"), label(2, "Banana")].map((entity) => row(entity));
    const records = projectEntities("label", stored, [
      move(1, { afterId: null, beforeId: labelId(2) }, 1024)
    ]);

    expect(records.find(({ id }) => id === labelId(2))?.entity.sortKey).toBeNull();
  });

  it("applies a later move over the keys an earlier one gave the scope", () => {
    const stored = [label(1, "Apple"), label(2, "Banana"), label(3, "Cherry")].map((entity) =>
      row(entity)
    );
    const records = projectEntities("label", stored, [
      move(3, { afterId: null, beforeId: labelId(1) }, 1024),
      // Now every label has a key: Banana takes the integer midpoint between Cherry and Apple.
      move(2, { afterId: labelId(3), beforeId: labelId(1) }, 1536, 3072)
    ]);

    expect(shown(records)).toEqual([
      ["Cherry", 1024, true],
      ["Banana", 1536, true],
      ["Apple", 2048, false]
    ]);
  });
});

describe("a settled label move in a scope without keys", () => {
  const databases: string[] = [];
  afterEach(async () => {
    for (const name of databases.splice(0)) await indexedDB.deleteDatabase(name);
  });

  async function database(rows: ReplicaEntityRecord<"label">[]) {
    const name = `label-move-scope-${crypto.randomUUID()}`;
    databases.push(name);
    const replica = new ReplicaDatabase(name, indexedDB, IDBKeyRange);
    for (const stored of rows) {
      await replica.labels.put({ ...stored, listId: stored.entity.listId ?? "" });
    }
    return replica;
  }

  async function settle(replica: ReplicaDatabase, record: ReplicaOutboxRecord, revision: string) {
    const folded = new Set<string>();
    await replica.transaction("rw", replica.labels, (transaction) =>
      foldSettledEntityMutation(
        { labels: transaction.table("labels") } as never,
        ownerId,
        record,
        revision,
        "5",
        folded
      )
    );
    return folded;
  }

  it("writes the renumbered scope as of the move's revision, as the server keys it", async () => {
    const replica = await database([
      row(label(1, "Apple")),
      row(label(2, "Banana")),
      row(label(3, "Cherry"))
    ]);

    const folded = await settle(
      replica,
      move(3, { afterId: null, beforeId: labelId(1) }, 1024),
      "9"
    );

    const rows = await replica.labels.where("ownerId").equals(ownerId).sortBy("id");
    expect(rows.map(({ entity, revision }) => [entity.name, entity.sortKey, revision])).toEqual([
      ["Apple", 2048, "9"],
      ["Banana", 3072, "9"],
      ["Cherry", 1024, "9"]
    ]);
    expect([...folded].sort()).toEqual(
      [labelId(1), labelId(2), labelId(3)].map((id) => `label:${id}`)
    );
    replica.close();
  });

  it("writes a keyed scope's renumbering when no integer midpoint fits", async () => {
    const replica = await database([
      row(label(1, "Apple", { sortKey: 1024 })),
      row(label(2, "Banana", { sortKey: 1025 })),
      row(label(3, "Cherry", { sortKey: 2048 })),
      row(label(4, "Damson", { sortKey: 3072 }))
    ]);

    const folded = await settle(
      replica,
      move(4, { afterId: labelId(1), beforeId: labelId(2) }, 2048, 3072),
      "9"
    );

    const rows = await replica.labels.where("ownerId").equals(ownerId).sortBy("id");
    expect(rows.map(({ entity, revision }) => [entity.name, entity.sortKey, revision])).toEqual([
      ["Apple", 1024, "7"],
      ["Banana", 3072, "9"],
      ["Cherry", 4096, "9"],
      ["Damson", 2048, "9"]
    ]);
    expect([...folded].sort()).toEqual(
      [labelId(2), labelId(3), labelId(4)].map((id) => `label:${id}`)
    );
    replica.close();
  });

  it("keeps a sibling the server already sent at the move's revision or later", async () => {
    const replica = await database([
      row(label(1, "Apple", { sortKey: 2048 }), "9"),
      row(label(2, "Banana")),
      row(label(3, "Cherry"))
    ]);

    await settle(replica, move(3, { afterId: null, beforeId: labelId(1) }, 1024), "9");

    const apple = await replica.labels.get([ownerId, labelId(1)]);
    expect(apple?.entity.updatedAt).toBe(createdAt);
    expect((await replica.labels.get([ownerId, labelId(2)]))?.entity.sortKey).toBe(3072);
    replica.close();
  });
});
