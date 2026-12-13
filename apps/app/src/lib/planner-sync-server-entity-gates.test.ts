import { describe, expect, it, vi } from "vitest";

vi.mock("./planner-sync-protocol/registry", async (importOriginal) => {
  const { withTestEntityMutations } = await import("./planner-sync-entity-test-registry");
  return withTestEntityMutations(await importOriginal());
});
vi.mock("./planner-sync-protocol/entity-schemas", async (importOriginal) => {
  const { withTestEntityMutationSchemas } = await import("./planner-sync-entity-test-registry");
  return withTestEntityMutationSchemas(await importOriginal());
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

/** Every test kind of the `list` entity kind. */
const LIST_KINDS = ["list-create", "list-rename", "list-move", "list-set-archived"];

async function sync(
  mutations: unknown[],
  enabledEntityKinds: ("list" | "label")[],
  enabledMutationKinds: string[] = LIST_KINDS
) {
  const store = persistence();
  const { response } = await syncPlanner(
    {
      ownerId,
      entitlement: { state: "active", canWrite: true, writeEndsAt: null },
      now,
      localToday: "2026-07-28",
      clientRevision: 3,
      enabledEntityKinds,
      enabledMutationKinds,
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

const deferred = (sequence: string) => ({
  mutationId: entityMutation(sequence).mutationId,
  status: "deferred",
  reason: "gate-closed"
});

describe("entity mutation kinds behind the two-switch entity gate (ADR 0055)", () => {
  it("holds a parsed entity mutation and the later ones of its entity while its entity kind is off", async () => {
    const { store, response } = await sync(
      [entityMutation("1"), entityMutation("2", { archived: false })],
      []
    );
    expect(store.applyMutation).not.toHaveBeenCalled();
    expect(store.settleInvalidMutation).not.toHaveBeenCalled();
    expect(response.results).toEqual([deferred("1"), deferred("2")]);
  });

  it("holds it while its entity kind is on but the mutation kind is not", async () => {
    const { store, response } = await sync([entityMutation("1")], ["list"], ["list-create"]);
    expect(store.applyMutation).not.toHaveBeenCalled();
    expect(response.results).toEqual([deferred("1")]);
  });

  it("holds a malformed mutation of a switched-off kind too, without a receipt", async () => {
    const { store, response } = await sync([entityMutation("1", { archived: "yes" })], []);
    expect(store.applyMutation).not.toHaveBeenCalled();
    expect(store.settleInvalidMutation).not.toHaveBeenCalled();
    expect(response.results).toEqual([deferred("1")]);
  });

  it("applies a parsed entity mutation once both switches are on, in its parsed form", async () => {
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

  it("settles a malformed mutation of an open kind as invalid", async () => {
    const { store, response } = await sync([entityMutation("1", { archived: "yes" })], ["list"]);
    expect(store.applyMutation).not.toHaveBeenCalled();
    expect(response.results).toEqual([
      expect.objectContaining({ status: "rejected", reason: "invalid" })
    ]);
  });

  it("never parses an entity-addressed mutation against the task schemas", async () => {
    // Routed by its shape to the registered entity schemas, never to the task kinds.
    const { store, response } = await sync(
      [entityMutation("1", { kind: "list-move", baseRevision: "3" })],
      ["list"]
    );
    expect(store.applyMutation.mock.calls[0]![0].mutation).toMatchObject({
      entityKind: "list",
      kind: "list-move"
    });
    expect(response.results).toEqual([
      { mutationId: entityMutation("1").mutationId, status: "applied", revision: "9" }
    ]);
  });

  it("advertises and routes an entity kind's mutations only while both switches are on", () => {
    expect(advertisedSyncMutationKinds({ mutationKinds: LIST_KINDS, entityKinds: [] })).toEqual(
      expect.not.arrayContaining(["list-create"])
    );
    expect(
      advertisedSyncMutationKinds({ mutationKinds: ["label-create"], entityKinds: ["list"] })
    ).toEqual(expect.not.arrayContaining(["list-create", "label-create"]));
    const advertised = advertisedSyncMutationKinds({
      mutationKinds: [...LIST_KINDS, "label-create"],
      entityKinds: ["list"]
    });
    expect(advertised).toEqual(expect.arrayContaining(LIST_KINDS));
    expect(advertised).not.toContain("label-create");

    const state = (online: boolean) => ({
      features: { entityKinds: ["list"], mutationKinds: advertised },
      online,
      queuedRecordKeys: new Set<string>()
    });
    expect(taskCommandRoute("list-create", state(false), [`list:${listId}`])).toBe("outbox");
    expect(taskCommandRoute("label-create", state(false), [])).toBe("needs-connection");
    expect(taskCommandRoute("label-create", state(true), [])).toBe("online");
  });
});
