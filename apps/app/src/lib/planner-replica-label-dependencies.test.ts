import { describe, expect, it } from "vitest";

import type { SyncEntityMutation } from "./planner-sync-protocol";
import { heldOutboxRecords, referencedEntityKeys } from "./planner-replica/entity-dependencies";
import type { PlannerReplicaConflict, ReplicaOutboxRecord } from "./planner-replica/storage";

/**
 * Track B step B2 on the client (ADR 0055, "Ordering and dependencies"): a queued List-scoped
 * label's create names its List, so it waits while that List's create needs attention, and so
 * does every later change of the label. A global label references nothing.
 */

const ownerId = "11111111-1111-4111-8111-111111111111";
const listId = "33333333-3333-4333-8333-333333333333";
const labelId = "44444444-4444-4444-8444-444444444444";

function labelMutation(
  mutationId: string,
  sequence: string,
  kind: string,
  fields: Record<string, unknown>
): SyncEntityMutation {
  return {
    schemaVersion: 1,
    mutationId,
    clientId: "66666666-6666-4666-8666-666666666666",
    clientSequence: sequence,
    entityKind: "label",
    entityId: labelId,
    baseRevision: kind === "label-create" ? null : "4",
    kind,
    ...fields
  } as SyncEntityMutation;
}

function record(mutation: SyncEntityMutation, sequenceKey: string): ReplicaOutboxRecord {
  return {
    ownerId,
    mutationId: mutation.mutationId,
    taskId: labelId,
    entityKey: `label:${labelId}`,
    sequenceKey,
    mutation: mutation as unknown as ReplicaOutboxRecord["mutation"],
    createdAt: "2026-12-13T10:00:00.000Z",
    attempts: 0
  };
}

function createConflict(entityKind: string, entityId: string): PlannerReplicaConflict {
  return {
    mutationId: `create-${entityId}`,
    taskId: entityId,
    entityKey: `${entityKind}:${entityId}`,
    mutation: {
      mutationId: `create-${entityId}`,
      entityKind,
      entityId,
      kind: `${entityKind}-create`
    }
  } as unknown as PlannerReplicaConflict;
}

const scopedCreate = labelMutation("m1", "1", "label-create", {
  label: { listId, name: "Waiting", icon: null, colorToken: "stone" }
});
const globalCreate = labelMutation("m1", "1", "label-create", {
  label: { listId: null, name: "Waiting", icon: null, colorToken: "stone" }
});
const rename = labelMutation("m2", "2", "label-update", {
  values: { name: "On hold" },
  expected: { name: "Waiting" }
});

describe("label dependencies in queue review", () => {
  it("references a List-scoped label's List, and nothing for a global label or a later edit", () => {
    expect(referencedEntityKeys(scopedCreate)).toEqual([`list:${listId}`]);
    expect(referencedEntityKeys(globalCreate)).toEqual([]);
    expect(referencedEntityKeys(rename)).toEqual([]);
  });

  it("holds a List-scoped create, and the label's later changes, behind its List's create", () => {
    const held = heldOutboxRecords(
      [record(rename, "0000000002"), record(scopedCreate, "0000000001")],
      [createConflict("list", listId)]
    );
    expect([...held]).toEqual([
      ["m1", [`create-${listId}`]],
      ["m2", [`create-${listId}`]]
    ]);
  });

  it("lets a global label's create through while a List's create needs attention", () => {
    expect(
      heldOutboxRecords([record(globalCreate, "0000000001")], [createConflict("list", listId)]).size
    ).toBe(0);
  });
});
