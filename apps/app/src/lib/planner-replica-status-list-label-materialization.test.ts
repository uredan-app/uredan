import { describe, expect, it } from "vitest";

import { task } from "./planner-replica-test-support";
import { applyMutation, mutationFields } from "./planner-replica/task-materialization";
import { syncMutationSchema, type SyncMutation, type SyncTask } from "./planner-sync-protocol";

/**
 * Track C on the replica: `set-status` (ADR 0032, 2026-11-08 amendment) and `set-list-labels`
 * (ADR 0026, 2026-11-08 amendment) materialize locally before the server answers.
 */

const at = "2026-12-08T10:00:00.000Z";
const earlier = "2026-12-07T09:00:00.000Z";
const listId = "33333333-3333-4333-8333-333333333333";
const otherListId = "33333333-3333-4333-8333-333333333334";
const catalogId = "44444444-4444-4444-8444-444444444444";
const globalLabel = { id: "55555555-5555-4555-8555-555555555551", name: "Calls" };
const design = { id: "55555555-5555-4555-8555-555555555552", name: "Design" };
const review = { id: "55555555-5555-4555-8555-555555555553", name: "Review" };

const statuses = {
  todo: {
    id: "66666666-6666-4666-8666-666666666661",
    name: "To do",
    colorToken: "stone",
    category: "not_started",
    isDefault: true,
    position: 0
  },
  doing: {
    id: "66666666-6666-4666-8666-666666666662",
    name: "Doing",
    colorToken: "amber",
    category: "in_progress",
    isDefault: true,
    position: 1
  },
  shipped: {
    id: "66666666-6666-4666-8666-666666666663",
    name: "Shipped",
    colorToken: "green",
    category: "complete",
    isDefault: false,
    position: 2
  }
} as const;

function mutation(kind: string, fields: Record<string, unknown>): SyncMutation {
  return syncMutationSchema.parse({
    schemaVersion: 1,
    mutationId: "11111111-1111-4111-8111-111111111111",
    clientId: "22222222-2222-4222-8222-222222222222",
    clientSequence: "1",
    taskId: task().id,
    baseRevision: "1",
    kind,
    ...fields
  });
}

function setStatus(status: (typeof statuses)[keyof typeof statuses], previous: string | null) {
  return mutation("set-status", {
    catalogId,
    statusId: status.id,
    previousStatusId: previous,
    expectedCategory: status.category,
    status
  });
}

function setListLabels(labels: { id: string; name: string }[], previousLabelIds: string[]) {
  return mutation("set-list-labels", { listId, labels, previousLabelIds });
}

describe("set-status on the replica", () => {
  it("shows the chosen status and leaves an open task open", () => {
    const current = task({ status: statuses.todo });
    expect(applyMutation(current, setStatus(statuses.doing, statuses.todo.id), at)).toEqual({
      ...current,
      status: statuses.doing,
      completedAt: null,
      updatedAt: at
    });
  });

  it("completes an open task with a Complete-category status", () => {
    const next = applyMutation(task(), setStatus(statuses.shipped, null), at);
    expect(next).toMatchObject({ status: statuses.shipped, completedAt: at });
  });

  it("keeps an existing completion time and reopens a completed task", () => {
    const completed = task({ status: statuses.shipped, completedAt: earlier });
    expect(applyMutation(completed, setStatus(statuses.shipped, null), at)?.completedAt).toBe(
      earlier
    );
    expect(
      applyMutation(completed, setStatus(statuses.doing, statuses.shipped.id), at)
    ).toMatchObject({ status: statuses.doing, completedAt: null });
  });

  it("reports the status field and leaves a missing row missing", () => {
    expect(mutationFields(setStatus(statuses.doing, null))).toEqual(["status"]);
    expect(applyMutation(null, setStatus(statuses.doing, null), at)).toBeNull();
  });
});

describe("set-list-labels on the replica", () => {
  it("replaces only the List partition and keeps global labels", () => {
    const current = task({ listId, labels: [globalLabel, design] });
    expect(applyMutation(current, setListLabels([review], [design.id]), at)).toEqual({
      ...current,
      labels: [globalLabel, review],
      updatedAt: at
    });
  });

  it("adds to an empty partition and clears a partition", () => {
    const current = task({ listId, labels: [globalLabel] });
    expect(applyMutation(current, setListLabels([design, review], []), at)?.labels).toEqual([
      globalLabel,
      design,
      review
    ]);
    const labelled = task({ listId, labels: [design, globalLabel, review] });
    expect(applyMutation(labelled, setListLabels([], [design.id, review.id]), at)?.labels).toEqual([
      globalLabel
    ]);
  });

  it("never duplicates a label it assigns again", () => {
    const current = task({ listId, labels: [design] });
    expect(applyMutation(current, setListLabels([design], []), at)?.labels).toEqual([design]);
  });

  it("leaves a task in another List unchanged", () => {
    const current: SyncTask = task({ listId: otherListId, labels: [design] });
    expect(applyMutation(current, setListLabels([review], [design.id]), at)).toBe(current);
  });

  it("follows a Quick Add write: create, List, global labels, then List labels", () => {
    const created = applyMutation(
      null,
      mutation("create", {
        baseRevision: null,
        task: {
          id: task().id,
          title: "Capture",
          notes: null,
          plannedMinutes: null,
          plannedStartMinutes: null,
          priority: "none",
          plannedDate: null,
          backlogWeekStart: null,
          dueDate: null,
          dueTime: null,
          positionKey: task().positionKey
        }
      }),
      at
    );
    const inList = applyMutation(
      created,
      mutation("assign-list", { listId, previousListId: null, expectedListVersion: 1 }),
      at
    );
    const withGlobal = applyMutation(
      inList,
      mutation("set-labels", { labels: [globalLabel], previousLabelIds: [] }),
      at
    );
    const captured = applyMutation(withGlobal, setListLabels([design], []), at);
    expect(captured).toMatchObject({ listId, labels: [globalLabel, design] });
    expect(mutationFields(setListLabels([design], []))).toEqual(["listLabels"]);
  });
});
