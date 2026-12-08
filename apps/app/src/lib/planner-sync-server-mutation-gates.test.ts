import { describe, expect, it, vi } from "vitest";

import { PLANNER_SYNC_SERVER_ACCEPTED_REVISION } from "./planner-sync-protocol";
import {
  syncPlanner,
  type PlannerSyncContext,
  type PlannerSyncPersistence
} from "./planner-sync-server";
import {
  advertisedSyncMutationKinds,
  enabledSyncMutationKinds,
  SYNC_MUTATION_KINDS_VARIABLE
} from "./planner-sync-server/mutation-gates";

/**
 * The server half of mutation-kind gates (ADR 0055, "Rollback"). Every registered kind is
 * revision 2 today, so this registry gates some of them as later kinds would be: `set-labels` by
 * `UREDAN_SYNC_MUTATION_KINDS`, and `assign-list` by the `list` entity kind. It also registers
 * two kinds the parser does not know yet: Track D's `split-duration`, which writes the task it
 * creates too, and Track B's `label-create`.
 */
vi.mock("./planner-sync-protocol/registry", async (importOriginal) => {
  const original = await importOriginal<typeof import("./planner-sync-protocol/registry")>();
  const gates = await import("./planner-sync-protocol/gates");
  return {
    ...original,
    SYNC_MUTATION_GATES: {
      ...original.SYNC_MUTATION_GATES,
      "set-labels": gates.SWITCHED_SYNC_MUTATION_GATE,
      "assign-list": gates.entitySyncMutationGate("list"),
      "split-duration": gates.switchedSyncMutationGate({
        recordKeys: (raw) => [typeof raw.newTaskId === "string" ? `task:${raw.newTaskId}` : null]
      }),
      "label-create": gates.entitySyncMutationGate("label")
    }
  };
});

const ownerId = "11111111-1111-4111-8111-111111111111";
const taskA = "22222222-2222-4222-8222-222222222221";
const taskB = "22222222-2222-4222-8222-222222222222";
const taskC = "22222222-2222-4222-8222-222222222223";
const listId = "44444444-4444-4444-8444-444444444444";
const labelId = "55555555-5555-4555-8555-555555555555";
const now = new Date("2026-12-08T10:00:00.000Z");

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

const setLabels = {
  ...base(taskA, "a0000000-0000-4000-8000-000000000001", "1"),
  kind: "set-labels",
  labels: [{ id: labelId, name: "Calls" }],
  previousLabelIds: []
};
const laterOfA = {
  ...base(taskA, "a0000000-0000-4000-8000-000000000002", "2"),
  kind: "patch",
  values: { title: "After labels" },
  expected: { title: "Before" }
};
const assignList = {
  ...base(taskB, "a0000000-0000-4000-8000-000000000003", "3"),
  kind: "assign-list",
  listId,
  previousListId: null,
  expectedListVersion: 1
};
const unrelated = {
  ...base(taskC, "a0000000-0000-4000-8000-000000000004", "4"),
  kind: "patch",
  values: { title: "Elsewhere" },
  expected: { title: "Before" }
};
/** A gated kind that fails validation: invalid once its gate is open, unsettled until then. */
const malformedSetLabels = {
  ...base(taskC, "a0000000-0000-4000-8000-000000000005", "5"),
  kind: "set-labels",
  labels: "not a list"
};

const deferred = (mutationId: string) => ({
  mutationId,
  status: "deferred",
  reason: "gate-closed"
});

function persistence() {
  const applyMutation = vi.fn<PlannerSyncPersistence["applyMutation"]>(async (input) => ({
    mutationId: input.mutation.mutationId,
    status: "applied",
    revision: "9"
  }));
  const settleInvalidMutation = vi.fn<PlannerSyncPersistence["settleInvalidMutation"]>(
    async ({ rawMutation }) => ({
      mutationId: rawMutation.mutationId,
      status: "rejected",
      reason: "invalid"
    })
  );
  const value: PlannerSyncPersistence = {
    applyMutation,
    settleInvalidMutation,
    pullChanges: vi.fn().mockResolvedValue({
      changes: [],
      cursor: "9",
      continuation: null,
      hasMore: false
    })
  };
  return { applyMutation, settleInvalidMutation, value };
}

async function sync(
  mutations: ({ mutationId: unknown } & Record<string, unknown>)[],
  switches: Pick<PlannerSyncContext, "enabledMutationKinds" | "enabledEntityKinds">,
  clientRevision = PLANNER_SYNC_SERVER_ACCEPTED_REVISION
) {
  const fake = persistence();
  const { response, gateHeldMutationIndexes } = await syncPlanner(
    {
      ownerId,
      entitlement: { state: "active", canWrite: true, writeEndsAt: null },
      now,
      localToday: "2026-12-08",
      clientRevision,
      ...switches
    },
    {
      schemaVersion: 1,
      scopeToken: "a".repeat(64),
      cursor: "8",
      continuation: null,
      mutations: mutations as never
    },
    fake.value
  );
  return { ...fake, response, gateHeldMutationIndexes };
}

describe("mutation-kind gates in syncPlanner", () => {
  it("holds a switched-off kind and its record's later changes, without a receipt, and says so", async () => {
    const { applyMutation, settleInvalidMutation, response, gateHeldMutationIndexes } = await sync(
      [setLabels, laterOfA, assignList, unrelated, malformedSetLabels],
      { enabledMutationKinds: [], enabledEntityKinds: [] }
    );

    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      unrelated.mutationId
    ]);
    // Neither the parsed nor the malformed gated mutation reaches a receipt writer.
    expect(settleInvalidMutation).not.toHaveBeenCalled();
    // A revision-3 client learns each held change is deferred, not failed.
    expect(response.results).toEqual([
      deferred(setLabels.mutationId),
      deferred(laterOfA.mutationId),
      deferred(assignList.mutationId),
      { mutationId: unrelated.mutationId, status: "applied", revision: "9" },
      deferred(malformedSetLabels.mutationId)
    ]);
    expect(gateHeldMutationIndexes).toEqual([0, 1, 2, 4]);
  });

  it("holds a closed kind from a revision-2 client without a result, as before", async () => {
    const { applyMutation, response, gateHeldMutationIndexes } = await sync(
      [setLabels, laterOfA, unrelated],
      {},
      2
    );
    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      unrelated.mutationId
    ]);
    expect(response.results).toEqual([
      { mutationId: unrelated.mutationId, status: "applied", revision: "9" }
    ]);
    expect(gateHeldMutationIndexes).toEqual([0, 1]);
  });

  it("holds every record a held multi-record kind writes, including the task it creates", async () => {
    const split = {
      ...base(taskA, "a0000000-0000-4000-8000-000000000011", "11"),
      kind: "split-duration",
      newTaskId: taskB,
      minutes: 30
    };
    const editB = {
      ...base(taskB, "a0000000-0000-4000-8000-000000000012", "12"),
      kind: "patch",
      values: { title: "Second half" },
      expected: { title: "Original" }
    };
    const { applyMutation, response } = await sync([split, editB, unrelated], {
      enabledMutationKinds: [],
      enabledEntityKinds: []
    });
    // The edit of the created task never overtakes the split that creates it.
    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      unrelated.mutationId
    ]);
    expect(response.results.slice(0, 2)).toEqual([
      deferred(split.mutationId),
      deferred(editB.mutationId)
    ]);
  });

  it("holds a change that references an entity a closed gate holds", async () => {
    const labelCreate = {
      schemaVersion: 1,
      mutationId: "a0000000-0000-4000-8000-000000000021",
      clientId: "33333333-3333-4333-8333-333333333333",
      clientSequence: "21",
      entityKind: "label",
      entityId: labelId,
      baseRevision: null,
      kind: "label-create",
      label: { id: labelId, name: "Calls" }
    };
    const { applyMutation, response } = await sync([labelCreate, setLabels, unrelated], {
      // `set-labels` is open; the label it names is not created yet.
      enabledMutationKinds: ["set-labels"],
      enabledEntityKinds: ["label"]
    });
    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      unrelated.mutationId
    ]);
    expect(response.results.slice(0, 2)).toEqual([
      deferred(labelCreate.mutationId),
      deferred(setLabels.mutationId)
    ]);
  });

  it("holds an ID it cannot report without a result", async () => {
    const { response, gateHeldMutationIndexes } = await sync(
      [{ ...malformedSetLabels, mutationId: "not-a-uuid" }],
      { enabledMutationKinds: [], enabledEntityKinds: [] }
    );
    expect(response.results).toEqual([]);
    expect(gateHeldMutationIndexes).toEqual([0]);
  });

  it("holds an entity-gated kind until both its entity kind and the kind itself are on", async () => {
    const closed: Pick<PlannerSyncContext, "enabledMutationKinds" | "enabledEntityKinds">[] = [
      { enabledMutationKinds: ["assign-list", "set-labels"], enabledEntityKinds: ["label"] },
      // Reads on alone never turn on a write kind.
      { enabledMutationKinds: ["set-labels"], enabledEntityKinds: ["list"] }
    ];
    for (const switches of closed) {
      const { applyMutation, response } = await sync([assignList], switches);
      expect(applyMutation).not.toHaveBeenCalled();
      expect(response.results).toEqual([deferred(assignList.mutationId)]);
    }
    const { applyMutation } = await sync([assignList], {
      enabledMutationKinds: ["assign-list"],
      enabledEntityKinds: ["list"]
    });
    expect(applyMutation).toHaveBeenCalledTimes(1);
  });

  it("applies the same queue in order once both gates are turned on", async () => {
    const { applyMutation, settleInvalidMutation, response } = await sync(
      [setLabels, laterOfA, assignList, unrelated, malformedSetLabels],
      { enabledMutationKinds: ["set-labels", "assign-list"], enabledEntityKinds: ["list"] }
    );

    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      setLabels.mutationId,
      laterOfA.mutationId,
      assignList.mutationId,
      unrelated.mutationId
    ]);
    expect(settleInvalidMutation.mock.calls.map(([input]) => input.rawMutation.mutationId)).toEqual(
      [malformedSetLabels.mutationId]
    );
    expect(response.results.map(({ mutationId }) => mutationId)).toEqual([
      setLabels.mutationId,
      laterOfA.mutationId,
      assignList.mutationId,
      unrelated.mutationId,
      malformedSetLabels.mutationId
    ]);
  });

  it("treats a missing switch list as everything later switched off", async () => {
    const { applyMutation } = await sync([setLabels, assignList, unrelated], {});
    expect(applyMutation.mock.calls.map(([input]) => input.mutation.mutationId)).toEqual([
      unrelated.mutationId
    ]);
  });

  it("advertises exactly the kinds it applies under the same switches", () => {
    const advertised = (variable: string, entityKinds: ("list" | "label")[]) =>
      advertisedSyncMutationKinds({
        mutationKinds: enabledSyncMutationKinds({ [SYNC_MUTATION_KINDS_VARIABLE]: variable }),
        entityKinds
      });
    expect(advertised("", [])).not.toContain("set-labels");
    expect(advertised("", [])).not.toContain("assign-list");
    expect(advertised("set-labels", [])).toContain("set-labels");
    expect(advertised("set-labels", [])).not.toContain("assign-list");
    expect(advertised("", ["list"])).not.toContain("assign-list");
    expect(advertised("assign-list", [])).not.toContain("assign-list");
    expect(advertised("assign-list", ["list"])).toContain("assign-list");
    expect(advertised("assign-list", ["label"])).not.toContain("assign-list");
    expect(advertised("", [])).toEqual(
      expect.arrayContaining(["create", "patch", "place", "delete"])
    );
  });
});
