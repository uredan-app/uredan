import { describe, expect, it } from "vitest";

import type { SyncEntityMutation, SyncEntityPayloads } from "./planner-sync-protocol";
import { ENTITY_MUTATION_FOLDS, projectEntities } from "./planner-replica/entity-projection";
import { LABEL_MUTATION_FOLDS } from "./planner-replica/label-folds";
import type { ReplicaEntityRecord, ReplicaOutboxRecord } from "./planner-replica/storage";

/**
 * Track B step B2 (ADR 0055): this device's queued label changes, global and List-scoped, folded
 * over the server's rows until the server's change replaces them.
 */

const ownerId = "11111111-1111-4111-8111-111111111111";
const labelId = "22222222-2222-4222-8222-222222222222";
const listId = "33333333-3333-4333-8333-333333333333";
const newLabelId = "44444444-4444-4444-8444-444444444444";
const createdAt = "2026-12-01T09:00:00.000Z";
const at = "2026-12-13T10:00:00.000Z";

const stored: SyncEntityPayloads["label"] = {
  id: labelId,
  listId: null,
  name: "Deep work",
  normalizedName: "deep work",
  icon: "brain",
  colorToken: "teal",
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
    entityKind: "label",
    entityId,
    baseRevision: kind === "label-create" ? null : "7",
    kind,
    ...fields
  } as SyncEntityMutation;
  return {
    ownerId,
    mutationId: mutation.mutationId,
    taskId: entityId,
    entityKey: `label:${entityId}`,
    sequenceKey: String(sequence).padStart(20, "0"),
    mutation: mutation as unknown as ReplicaOutboxRecord["mutation"],
    createdAt: at,
    attempts: 0
  };
}

const row: ReplicaEntityRecord<"label"> = { ownerId, id: labelId, entity: stored, revision: "7" };

describe("label folds (ADR 0055, Track B step B2)", () => {
  it("registers a fold for every label kind", () => {
    expect(ENTITY_MUTATION_FOLDS.label).toBe(LABEL_MUTATION_FOLDS);
    expect(Object.keys(LABEL_MUTATION_FOLDS)).toEqual([
      "label-create",
      "label-update",
      "label-move",
      "label-set-archived"
    ]);
  });

  it("shows a queued List-scoped create without a key, pending and without a revision", () => {
    const create = queued(newLabelId, "label-create", {
      label: { listId, name: "Ｗaiting", icon: null, colorToken: "rose" }
    });
    expect(projectEntities("label", [row], [create])).toEqual([
      { id: labelId, entity: stored, revision: "7", pending: false },
      {
        id: newLabelId,
        entity: {
          id: newLabelId,
          listId,
          name: "Ｗaiting",
          // The server's normalization: NFKC and lower case.
          normalizedName: "waiting",
          icon: null,
          colorToken: "rose",
          sortKey: null,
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

  it("keeps the server's row when a create's label already arrived", () => {
    const create = queued(labelId, "label-create", {
      label: { listId: null, name: "Other", icon: null, colorToken: "stone" }
    });
    expect(projectEntities("label", [row], [create])[0]!.entity).toBe(stored);
  });

  it("applies field updates, moves, archive, and restore in client order", () => {
    const records = [
      queued(labelId, "label-update", {
        values: { name: "Focus", icon: null },
        expected: { name: "Deep work", icon: "brain" }
      }),
      queued(labelId, "label-move", {
        afterId: null,
        beforeId: null,
        sortKey: 4096,
        previousSortKey: 1024
      }),
      queued(labelId, "label-set-archived", { archived: true, previousArchived: false })
    ];
    // Stored out of order: the projection follows the client sequence.
    const [projected] = projectEntities("label", [row], [records[2]!, records[0]!, records[1]!]);
    expect(projected).toEqual({
      id: labelId,
      entity: {
        ...stored,
        name: "Focus",
        normalizedName: "focus",
        icon: null,
        sortKey: 4096,
        archivedAt: at,
        updatedAt: at
      },
      revision: "7",
      pending: true
    });

    const restored = projectEntities(
      "label",
      [{ ...row, entity: projected!.entity }],
      [queued(labelId, "label-set-archived", { archived: false, previousArchived: true })]
    );
    expect(restored[0]!.entity.archivedAt).toBeNull();
  });

  it("keeps the normalized name when an update leaves the name alone", () => {
    const update = queued(labelId, "label-update", {
      values: { colorToken: "rose" },
      expected: { colorToken: "teal" }
    });
    expect(projectEntities("label", [row], [update])[0]!.entity).toEqual({
      ...stored,
      colorToken: "rose",
      updatedAt: at
    });
  });

  it("leaves a label in the state an archive or restore asks for as it is", () => {
    const restore = queued(labelId, "label-set-archived", {
      archived: false,
      previousArchived: true
    });
    expect(projectEntities("label", [row], [restore])[0]!.entity).toBe(stored);
  });

  it("never invents a label that an edit addresses", () => {
    const records = [
      queued(newLabelId, "label-update", { values: { name: "Gone" }, expected: { name: "Was" } }),
      queued(newLabelId, "label-move", {
        afterId: null,
        beforeId: null,
        sortKey: 1,
        previousSortKey: null
      }),
      queued(newLabelId, "label-set-archived", { archived: true, previousArchived: false })
    ];
    expect(projectEntities("label", [row], records)).toEqual([
      { id: labelId, entity: stored, revision: "7", pending: false }
    ]);
  });
});
