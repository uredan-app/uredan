import { describe, expect, it, vi } from "vitest";

import { PLANNER_SYNC_SERVER_ACCEPTED_REVISION } from "../planner-sync-protocol";
import { CHECKLIST_MUTATION_KINDS } from "../planner-sync-protocol/checklists";
import { syncPlanner, type PlannerSyncPersistence } from "../planner-sync-server";
import {
  advertisedSyncMutationKinds,
  enabledSyncMutationKinds,
  SYNC_MUTATION_KINDS_VARIABLE
} from "./mutation-gates";

/**
 * The checklist family behind the real mutation-kind switch (ADR 0034, 2026-11-08 amendment;
 * ADR 0055, "Rollout"). Each kind is off until `UREDAN_SYNC_MUTATION_KINDS` lists it, and each is
 * listed on its own. A held change also holds every task its `affectedTaskIds` names.
 */

const ownerId = "11111111-1111-4111-8111-111111111111";
const parentId = "22222222-2222-4222-8222-222222222221";
const otherId = "22222222-2222-4222-8222-222222222222";
const childId = "77777777-7777-4777-8777-777777777777";
const itemId = "88888888-8888-4888-8888-888888888888";
const copyId = "99999999-9999-4999-8999-999999999991";
const groupId = "99999999-9999-4999-8999-999999999992";
const sourceA = "99999999-9999-4999-8999-999999999993";
const sourceB = "99999999-9999-4999-8999-999999999994";
const elsewhereId = "99999999-9999-4999-8999-999999999995";

const deferred = (mutationId: string) => ({
  mutationId,
  status: "deferred",
  reason: "gate-closed"
});

function base(taskId: string, mutationId: string, clientSequence: string) {
  return {
    schemaVersion: 1,
    mutationId,
    clientId: "33333333-3333-4333-8333-333333333333",
    clientSequence,
    taskId,
    baseRevision: "4"
  };
}

const checklistAdd = {
  ...base(parentId, "a0000000-0000-4000-8000-000000000001", "1"),
  kind: "checklist-add",
  items: [{ itemId, taskId: childId, title: "Passport" }],
  afterId: null,
  beforeId: null,
  childListId: null,
  affectedTaskIds: [childId]
};
const laterOfParent = {
  ...base(parentId, "a0000000-0000-4000-8000-000000000002", "2"),
  kind: "patch",
  values: { title: "Trip" },
  expected: { title: "Before" }
};
const unrelated = {
  ...base(otherId, "a0000000-0000-4000-8000-000000000003", "3"),
  kind: "patch",
  values: { title: "Elsewhere" },
  expected: { title: "Before" }
};

async function sync(
  mutations: ({ mutationId: string } & Record<string, unknown>)[],
  enabledMutationKinds: string[]
) {
  const applyMutation = vi.fn<PlannerSyncPersistence["applyMutation"]>(async (input) => ({
    mutationId: input.mutation.mutationId,
    status: "applied",
    revision: "9"
  }));
  const settleInvalidMutation = vi.fn<PlannerSyncPersistence["settleInvalidMutation"]>();
  const { response } = await syncPlanner(
    {
      ownerId,
      entitlement: { state: "active", canWrite: true, writeEndsAt: null },
      now: new Date("2026-12-08T10:00:00.000Z"),
      localToday: "2026-12-08",
      clientRevision: PLANNER_SYNC_SERVER_ACCEPTED_REVISION,
      enabledMutationKinds,
      enabledEntityKinds: []
    },
    {
      schemaVersion: 1,
      scopeToken: "a".repeat(64),
      cursor: "8",
      continuation: null,
      mutations
    },
    {
      applyMutation,
      settleInvalidMutation,
      pullChanges: vi.fn().mockResolvedValue({
        changes: [],
        cursor: "9",
        continuation: null,
        hasMore: false
      })
    }
  );
  return { applyMutation, settleInvalidMutation, response };
}

describe("checklist kinds behind the mutation-kind switch", () => {
  it("holds a checklist change and its record's later changes while its kind is off", async () => {
    const { applyMutation, settleInvalidMutation, response } = await sync(
      [checklistAdd, laterOfParent, unrelated],
      // Another checklist kind being on does not open this one.
      ["split-duration"]
    );
    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      unrelated.mutationId
    ]);
    expect(settleInvalidMutation).not.toHaveBeenCalled();
    expect(response.results).toEqual([
      deferred(checklistAdd.mutationId),
      deferred(laterOfParent.mutationId),
      { mutationId: unrelated.mutationId, status: "applied", revision: "9" }
    ]);
  });

  it("also holds later changes of every other task a held split, add, or group writes", async () => {
    const split = {
      ...base(otherId, "b0000000-0000-4000-8000-000000000001", "1"),
      kind: "split-duration",
      createdTaskId: copyId,
      affectedTaskIds: [copyId]
    };
    const group = {
      ...base(groupId, "b0000000-0000-4000-8000-000000000002", "2"),
      baseRevision: null,
      kind: "group-as-checklist",
      affectedTaskIds: [sourceA, sourceB]
    };
    const editOf = (taskId: string, mutationId: string, clientSequence: string) => ({
      ...base(taskId, mutationId, clientSequence),
      kind: "patch",
      values: { title: "Later" },
      expected: { title: "Before" }
    });
    const editCopy = editOf(copyId, "b0000000-0000-4000-8000-000000000003", "3");
    const editSource = editOf(sourceB, "b0000000-0000-4000-8000-000000000004", "4");
    const editChild = editOf(childId, "b0000000-0000-4000-8000-000000000005", "5");
    const editElsewhere = editOf(elsewhereId, "b0000000-0000-4000-8000-000000000006", "6");

    // Only these raw fields matter to the hold, which runs before parsing.
    const { applyMutation, response } = await sync(
      [split, group, checklistAdd, editCopy, editSource, editChild, editElsewhere],
      []
    );
    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      editElsewhere.mutationId
    ]);
    expect(response.results.map(({ mutationId, status }) => [mutationId, status])).toEqual([
      [split.mutationId, "deferred"],
      [group.mutationId, "deferred"],
      [checklistAdd.mutationId, "deferred"],
      [editCopy.mutationId, "deferred"],
      [editSource.mutationId, "deferred"],
      [editChild.mutationId, "deferred"],
      [editElsewhere.mutationId, "applied"]
    ]);
  });

  it("applies the queue in order once the kind is listed", async () => {
    const { applyMutation } = await sync(
      [checklistAdd, laterOfParent, unrelated],
      ["checklist-add"]
    );
    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      checklistAdd.mutationId,
      laterOfParent.mutationId,
      unrelated.mutationId
    ]);
  });

  it("advertises each checklist kind only while it is listed", () => {
    const advertised = (variable: string) =>
      advertisedSyncMutationKinds({
        mutationKinds: enabledSyncMutationKinds({ [SYNC_MUTATION_KINDS_VARIABLE]: variable }),
        entityKinds: []
      });
    for (const kind of CHECKLIST_MUTATION_KINDS) expect(advertised("")).not.toContain(kind);
    expect(advertised("checklist-add,group-as-checklist")).toEqual(
      expect.arrayContaining(["checklist-add", "group-as-checklist"])
    );
    expect(advertised("checklist-add,group-as-checklist")).not.toContain("split-duration");
  });
});
