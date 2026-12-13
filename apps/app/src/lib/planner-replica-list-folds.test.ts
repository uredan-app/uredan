import { describe, expect, it } from "vitest";

import type { SyncEntityMutation, SyncEntityPayloads } from "./planner-sync-protocol";
import { ENTITY_MUTATION_FOLDS, projectEntities } from "./planner-replica/entity-projection";
import { LIST_MUTATION_FOLDS } from "./planner-replica/list-folds";
import type { ReplicaEntityRecord, ReplicaOutboxRecord } from "./planner-replica/storage";

/**
 * Track B step B1 (ADR 0055): this device's queued List changes, folded over the server's rows
 * until the server's change replaces them.
 */

const ownerId = "11111111-1111-4111-8111-111111111111";
const listId = "22222222-2222-4222-8222-222222222222";
const parentId = "33333333-3333-4333-8333-333333333333";
const newListId = "44444444-4444-4444-8444-444444444444";
const createdAt = "2026-12-01T09:00:00.000Z";
const at = "2026-12-12T10:00:00.000Z";

const stored: SyncEntityPayloads["list"] = {
  id: listId,
  name: "Errands",
  icon: "cart",
  colorToken: "teal",
  parentListId: null,
  sortKey: 1024,
  archivedAt: null,
  hasCustomIcon: false,
  version: 3,
  createdAt,
  updatedAt: createdAt
};

let sequence = 0;
function queued(
  entityId: string,
  kind: string,
  fields: Record<string, unknown>
): ReplicaOutboxRecord {
  sequence += 1;
  const mutation = {
    schemaVersion: 1,
    mutationId: `55555555-5555-4555-8555-${String(sequence).padStart(12, "0")}`,
    clientId: "66666666-6666-4666-8666-666666666666",
    clientSequence: String(sequence),
    entityKind: "list",
    entityId,
    baseRevision: kind === "list-create" ? null : "7",
    kind,
    ...fields
  } as SyncEntityMutation;
  return {
    ownerId,
    mutationId: mutation.mutationId,
    taskId: entityId,
    entityKey: `list:${entityId}`,
    sequenceKey: String(sequence).padStart(20, "0"),
    mutation: mutation as unknown as ReplicaOutboxRecord["mutation"],
    createdAt: at,
    attempts: 0
  };
}

const row: ReplicaEntityRecord<"list"> = { ownerId, id: listId, entity: stored, revision: "7" };

describe("List folds (ADR 0055, Track B step B1)", () => {
  it("registers a fold for every List kind", () => {
    expect(ENTITY_MUTATION_FOLDS.list).toBe(LIST_MUTATION_FOLDS);
    expect(Object.keys(LIST_MUTATION_FOLDS)).toEqual([
      "list-create",
      "list-update",
      "list-move",
      "list-set-archived"
    ]);
  });

  it("shows a queued create at its provisional key, pending and without a revision", () => {
    const create = queued(newListId, "list-create", {
      list: { name: "Home", icon: null, colorToken: "rose", parentListId: parentId, sortKey: 2048 }
    });
    expect(projectEntities("list", [row], [create])).toEqual([
      { id: listId, entity: stored, revision: "7", pending: false },
      {
        id: newListId,
        entity: {
          id: newListId,
          name: "Home",
          icon: null,
          colorToken: "rose",
          parentListId: parentId,
          sortKey: 2048,
          archivedAt: null,
          hasCustomIcon: false,
          version: 1,
          createdAt: at,
          updatedAt: at
        },
        revision: null,
        pending: true
      }
    ]);
  });

  it("keeps the server's row when a create's List already arrived", () => {
    const create = queued(listId, "list-create", {
      list: { name: "Other", icon: null, colorToken: null, parentListId: null, sortKey: 9 }
    });
    expect(projectEntities("list", [row], [create])[0]!.entity).toBe(stored);
  });

  it("applies field updates, moves, archive, and restore in client order", () => {
    const records = [
      queued(listId, "list-update", {
        values: { name: "Weekend errands", colorToken: null },
        expected: { name: "Errands", colorToken: "teal" }
      }),
      queued(listId, "list-move", {
        parentListId: parentId,
        previousParentListId: null,
        afterId: null,
        beforeId: null,
        sortKey: 4096,
        previousSortKey: 1024
      }),
      queued(listId, "list-set-archived", { archived: true, previousArchived: false })
    ];
    // Stored out of order: the projection follows the client sequence.
    const [projected] = projectEntities("list", [row], [records[2]!, records[0]!, records[1]!]);
    expect(projected).toEqual({
      id: listId,
      entity: {
        ...stored,
        name: "Weekend errands",
        colorToken: null,
        parentListId: parentId,
        sortKey: 4096,
        archivedAt: at,
        updatedAt: at
      },
      revision: "7",
      pending: true
    });

    const restored = projectEntities(
      "list",
      [{ ...row, entity: projected!.entity }],
      [queued(listId, "list-set-archived", { archived: false, previousArchived: true })]
    );
    expect(restored[0]!.entity.archivedAt).toBeNull();
  });

  it("leaves a List in the state an archive or restore asks for as it is", () => {
    const restore = queued(listId, "list-set-archived", {
      archived: false,
      previousArchived: true
    });
    expect(projectEntities("list", [row], [restore])[0]!.entity).toBe(stored);
  });

  it("never invents a List that an edit addresses", () => {
    const records = [
      queued(newListId, "list-update", { values: { name: "Gone" }, expected: { name: "Was" } }),
      queued(newListId, "list-move", {
        parentListId: null,
        previousParentListId: null,
        afterId: null,
        beforeId: null,
        sortKey: 1,
        previousSortKey: 2
      }),
      queued(newListId, "list-set-archived", { archived: true, previousArchived: false })
    ];
    expect(projectEntities("list", [row], records)).toEqual([
      { id: listId, entity: stored, revision: "7", pending: false }
    ]);
  });
});
