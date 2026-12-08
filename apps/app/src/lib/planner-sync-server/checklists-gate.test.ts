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
 * listed on its own.
 */

const ownerId = "11111111-1111-4111-8111-111111111111";
const parentId = "22222222-2222-4222-8222-222222222221";
const otherId = "22222222-2222-4222-8222-222222222222";
const childId = "77777777-7777-4777-8777-777777777777";
const itemId = "88888888-8888-4888-8888-888888888888";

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
  it("leaves a checklist change and its record's later changes unsettled while its kind is off", async () => {
    const { applyMutation, settleInvalidMutation, response } = await sync(
      [checklistAdd, laterOfParent, unrelated],
      // Another checklist kind being on does not open this one.
      ["split-duration"]
    );
    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      unrelated.mutationId
    ]);
    expect(settleInvalidMutation).not.toHaveBeenCalled();
    expect(response.results.map(({ mutationId }) => mutationId)).toEqual([unrelated.mutationId]);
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
