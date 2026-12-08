import { describe, expect, it, vi } from "vitest";

vi.mock("./planner-sync-protocol/registry", async (importOriginal) => {
  const { withTestEntityMutations } = await import("./planner-sync-entity-test-registry");
  return withTestEntityMutations(await importOriginal());
});

import { syncPlanner, type PlannerSyncPersistence } from "./planner-sync-server";
import { advertisedSyncMutationKinds } from "./planner-sync-server/mutation-gates";
import { taskCommandRoute } from "./task-commands/routing";

/**
 * ADR 0055 entity mutation kinds go through #801's gates (PR #806 review, finding 1): a
 * registered entity kind is gated by its entity kind wherever the gate is read, so a parsed
 * entity mutation is never applied while its entity kind is switched off.
 */

const ownerId = "11111111-1111-4111-8111-111111111111";
const listId = "40000000-0000-4000-8000-0000000000e1";
const now = new Date("2026-07-28T10:00:00.000Z");

function entityMutation(sequence: string, values: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    mutationId: `50000000-0000-4000-8000-00000000000${sequence}`,
    clientId: "33333333-3333-4333-8333-333333333333",
    clientSequence: sequence,
    entityKind: "list",
    entityId: listId,
    baseRevision: "3",
    kind: "list-set-archived",
    archived: true,
    ...values
  };
}

function persistence() {
  return {
    applyMutation: vi.fn<PlannerSyncPersistence["applyMutation"]>(async ({ mutation }) => ({
      mutationId: mutation.mutationId,
      status: "applied",
      revision: "9"
    })),
    settleInvalidMutation: vi.fn<PlannerSyncPersistence["settleInvalidMutation"]>(
      async ({ rawMutation, deferWithoutReceipt }) =>
        deferWithoutReceipt
          ? null
          : {
              mutationId: String((rawMutation as { mutationId: unknown }).mutationId),
              status: "rejected",
              reason: "invalid"
            }
    ),
    pullChanges: vi.fn().mockResolvedValue({
      changes: [],
      cursor: "9",
      continuation: null,
      hasMore: false
    })
  } satisfies PlannerSyncPersistence;
}

async function sync(mutations: unknown[], enabledEntityKinds: ("list" | "label")[]) {
  const store = persistence();
  const { response } = await syncPlanner(
    {
      ownerId,
      entitlement: { state: "active", canWrite: true, writeEndsAt: null },
      now,
      localToday: "2026-07-28",
      clientRevision: 3,
      enabledEntityKinds,
      entityKinds: enabledEntityKinds
    },
    {
      schemaVersion: 1,
      scopeToken: "a".repeat(64),
      cursor: "8",
      continuation: null,
      mutations: mutations as never
    },
    store
  );
  return { store, response };
}

describe("entity mutation kinds behind the entity-kind gate (ADR 0055)", () => {
  it("leaves a parsed entity mutation and the later ones of its entity unsettled while its entity kind is off", async () => {
    const { store, response } = await sync(
      [entityMutation("1"), entityMutation("2", { archived: false })],
      []
    );
    expect(store.applyMutation).not.toHaveBeenCalled();
    expect(store.settleInvalidMutation).not.toHaveBeenCalled();
    expect(response.results).toEqual([]);
  });

  it("leaves a malformed mutation of a switched-off kind unsettled too, without a receipt", async () => {
    const { store, response } = await sync([entityMutation("1", { archived: "yes" })], []);
    expect(store.applyMutation).not.toHaveBeenCalled();
    expect(store.settleInvalidMutation).not.toHaveBeenCalled();
    expect(response.results).toEqual([]);
  });

  it("applies a parsed entity mutation once its entity kind is on, in its parsed form", async () => {
    const { store, response } = await sync([entityMutation("1")], ["list"]);
    expect(store.applyMutation).toHaveBeenCalledTimes(1);
    // The registered schema parsed it: its defaulted field is present.
    expect(store.applyMutation.mock.calls[0]![0].mutation).toMatchObject({
      kind: "list-set-archived",
      reason: null
    });
    expect(response.results).toEqual([
      { mutationId: entityMutation("1").mutationId, status: "applied", revision: "9" }
    ]);
  });

  it("settles a malformed mutation of a switched-on kind as invalid", async () => {
    const { store, response } = await sync([entityMutation("1", { archived: "yes" })], ["list"]);
    expect(store.applyMutation).not.toHaveBeenCalled();
    expect(response.results).toEqual([
      expect.objectContaining({ status: "rejected", reason: "invalid" })
    ]);
  });

  it("advertises and routes an entity kind's mutations only while that entity kind is on", () => {
    expect(advertisedSyncMutationKinds({ mutationKinds: [], entityKinds: [] })).not.toContain(
      "list-create"
    );
    const advertised = advertisedSyncMutationKinds({ mutationKinds: [], entityKinds: ["list"] });
    expect(advertised).toEqual(
      expect.arrayContaining(["list-create", "list-rename", "list-move", "list-set-archived"])
    );
    expect(advertised).not.toContain("label-create");

    const features = { entityKinds: ["list"], mutationKinds: advertised };
    expect(taskCommandRoute("list-create", { features, online: false })).toBe("outbox");
    expect(taskCommandRoute("label-create", { features, online: false })).toBe("needs-connection");
    expect(taskCommandRoute("label-create", { features, online: true })).toBe("online");
  });
});
