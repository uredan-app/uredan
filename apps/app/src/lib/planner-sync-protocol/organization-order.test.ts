import { describe, expect, it } from "vitest";

import {
  SYNC_MUTATION_GATES,
  syncMutationKindOpen,
  syncMutationRecordKeys,
  syncMutationSchema
} from "../planner-sync-protocol";
import { taskRecordKey } from "./gates";
import { SET_ORGANIZATION_ORDER_MAX_PLANNER_SLOTS } from "./organization-order";

const taskId = "22222222-2222-4222-8222-222222222222";
const listId = "66666666-6666-4666-8666-666666666666";
const afterId = "33333333-3333-4333-8333-333333333333";
const beforeId = "44444444-4444-4444-8444-444444444444";
const positionKey = `${"0".repeat(36)}1024`;

function slotId(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

const order = {
  schemaVersion: 1,
  mutationId: "11111111-1111-4111-8111-111111111111",
  clientId: "55555555-5555-4555-8555-555555555555",
  clientSequence: "1",
  taskId,
  baseRevision: "5",
  kind: "set-organization-order",
  listId,
  beforeId,
  afterId,
  organizationSortKey: 1536,
  previousOrganizationSortKey: 4096,
  previousBeforeId: null,
  previousAfterId: beforeId,
  plannerSlots: [
    { taskId: afterId, positionKey },
    { taskId, positionKey: `${"0".repeat(36)}2048` }
  ]
};

describe("set-organization-order schema (ADR 0055, Track B step B5)", () => {
  it("accepts a move between anchors, to either end, and one with no Planner slots", () => {
    expect(syncMutationSchema.parse(order)).toEqual(order);
    for (const ends of [
      { beforeId: null, afterId },
      { beforeId, afterId: null },
      { beforeId: null, afterId: null }
    ]) {
      expect(syncMutationSchema.safeParse({ ...order, ...ends }).success).toBe(true);
    }
    expect(syncMutationSchema.safeParse({ ...order, plannerSlots: [] }).success).toBe(true);
  });

  it.each([
    ["anchored on itself", { beforeId: taskId }],
    ["following itself", { afterId: taskId }],
    ["between one task twice", { beforeId, afterId: beforeId }],
    ["in no List", { listId: null }],
    ["at a key that is not finite", { organizationSortKey: Number.POSITIVE_INFINITY }],
    [
      "with a slot for a task twice",
      { plannerSlots: [order.plannerSlots[0], order.plannerSlots[0]] }
    ],
    [
      "with a slot that is not a task ID",
      { plannerSlots: [{ taskId: "not-a-task", positionKey }] }
    ],
    ["with a slot that is not a position key", { plannerSlots: [{ taskId, positionKey: "1024" }] }],
    ["with a slot that carries more", { plannerSlots: [{ taskId, positionKey, sortKey: 1 }] }],
    ["with a field the kind does not have", { taskIds: [taskId] }]
  ])("refuses a move %s", (_, change) => {
    expect(syncMutationSchema.safeParse({ ...order, ...change }).success).toBe(false);
  });

  it("bounds the Planner mirror", () => {
    const slots = (count: number) =>
      Array.from({ length: count }, (_unused, index) => ({ taskId: slotId(index), positionKey }));
    expect(
      syncMutationSchema.safeParse({
        ...order,
        plannerSlots: slots(SET_ORGANIZATION_ORDER_MAX_PLANNER_SLOTS)
      }).success
    ).toBe(true);
    expect(
      syncMutationSchema.safeParse({
        ...order,
        plannerSlots: slots(SET_ORGANIZATION_ORDER_MAX_PLANNER_SLOTS + 1)
      }).success
    ).toBe(false);
  });
});

describe("set-organization-order gate", () => {
  it("opens only while the deployment lists the kind", () => {
    const kind = "set-organization-order";
    expect(
      syncMutationKindOpen(kind, { entityKinds: [], mutationKinds: [] }, SYNC_MUTATION_GATES)
    ).toBe(false);
    expect(
      syncMutationKindOpen(kind, { entityKinds: ["list"], mutationKinds: [] }, SYNC_MUTATION_GATES)
    ).toBe(false);
    expect(
      syncMutationKindOpen(kind, { entityKinds: [], mutationKinds: [kind] }, SYNC_MUTATION_GATES)
    ).toBe(true);
  });

  it("holds the task and every task its Planner mirror moves", () => {
    expect(syncMutationRecordKeys(order, SYNC_MUTATION_GATES)).toEqual([
      taskRecordKey(taskId),
      taskRecordKey(afterId)
    ]);
    expect(syncMutationRecordKeys({ ...order, plannerSlots: [] }, SYNC_MUTATION_GATES)).toEqual([
      taskRecordKey(taskId)
    ]);
    // Malformed input still holds its task, and every slot that names one.
    expect(
      syncMutationRecordKeys(
        { ...order, plannerSlots: [null, { taskId: 7 }, { taskId: beforeId }] },
        SYNC_MUTATION_GATES
      )
    ).toEqual([taskRecordKey(taskId), taskRecordKey(beforeId)]);
    expect(
      syncMutationRecordKeys({ ...order, plannerSlots: "slots" }, SYNC_MUTATION_GATES)
    ).toEqual([taskRecordKey(taskId)]);
  });
});
