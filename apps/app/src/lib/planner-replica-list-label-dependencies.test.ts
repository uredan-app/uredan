import { describe, expect, it } from "vitest";

import type { SyncMutation } from "./planner-sync-protocol";
import { heldOutboxRecords, referencedEntityKeys } from "./planner-replica/entity-dependencies";
import type { PlannerReplicaConflict, ReplicaOutboxRecord } from "./planner-replica/storage";

/**
 * Track C on the client (ADR 0055, "Ordering and dependencies"): a queued List-label assignment
 * names its List and that List's labels, so it waits while either one's create needs attention.
 */

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskId = "22222222-2222-4222-8222-222222222222";
const listId = "33333333-3333-4333-8333-333333333333";
const labelId = "44444444-4444-4444-8444-444444444444";
const readyLabelId = "55555555-5555-4555-8555-555555555555";

function setListLabels(
  mutationId: string,
  sequence: string,
  labels: { id: string; name: string }[]
): SyncMutation {
  return {
    schemaVersion: 1,
    mutationId,
    clientId: "66666666-6666-4666-8666-666666666666",
    clientSequence: sequence,
    taskId,
    baseRevision: "4",
    kind: "set-list-labels",
    listId,
    labels,
    previousLabelIds: []
  } as SyncMutation;
}

function record(mutation: SyncMutation, sequenceKey: string): ReplicaOutboxRecord {
  return {
    ownerId,
    mutationId: mutation.mutationId,
    taskId,
    entityKey: `task:${taskId}`,
    sequenceKey,
    mutation,
    createdAt: "2026-12-08T10:00:00.000Z",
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

describe("List-label dependencies in queue review", () => {
  it("references the task's List and each List label", () => {
    expect(
      referencedEntityKeys(
        setListLabels("m1", "1", [
          { id: readyLabelId, name: "Design" },
          { id: labelId, name: "Calls" }
        ])
      )
    ).toEqual([`list:${listId}`, `label:${readyLabelId}`, `label:${labelId}`]);
    expect(referencedEntityKeys(setListLabels("m2", "2", []))).toEqual([`list:${listId}`]);
  });

  it("holds an assignment, and the task's later changes, behind a label create that needs attention", () => {
    const assignment = record(
      setListLabels("m1", "1", [{ id: labelId, name: "Calls" }]),
      "0000000001"
    );
    const later = record(setListLabels("m2", "2", []), "0000000002");
    const conflicts = [createConflict("label", labelId)];

    const held = heldOutboxRecords([later, assignment], conflicts);

    expect([...held]).toEqual([
      ["m1", [`create-${labelId}`]],
      ["m2", [`create-${labelId}`]]
    ]);
  });

  it("holds an assignment behind its List's create and lets an unrelated one through", () => {
    const assignment = record(setListLabels("m1", "1", []), "0000000001");
    expect([...heldOutboxRecords([assignment], [createConflict("list", listId)])]).toEqual([
      ["m1", [`create-${listId}`]]
    ]);
    expect(heldOutboxRecords([assignment], [createConflict("label", labelId)]).size).toBe(0);
  });

  it("holds an assignment behind both its List's and a label's create, and loses neither", () => {
    const assignment = record(
      setListLabels("m1", "1", [
        { id: readyLabelId, name: "Design" },
        { id: labelId, name: "Calls" }
      ]),
      "0000000001"
    );
    const later = record(setListLabels("m2", "2", []), "0000000002");
    const conflicts = [createConflict("label", labelId), createConflict("list", listId)];

    // Each record maps to the flat list of every create it waits for, in the order it names
    // them: its List, then its labels. The task's later change inherits both through the task.
    expect([...heldOutboxRecords([later, assignment], conflicts)]).toEqual([
      ["m1", [`create-${listId}`, `create-${labelId}`]],
      ["m2", [`create-${listId}`, `create-${labelId}`]]
    ]);
  });
});
