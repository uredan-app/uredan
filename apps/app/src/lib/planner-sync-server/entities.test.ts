import { ApplicationError, catalogConflictError } from "@uredan/application";
import { TaskListConflictError, TaskListNotFoundError } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import type { SyncEntityMutation } from "../planner-sync-protocol";
import type { EntityChangeHead, EntityMutationContext } from "./context";
import { listEntityMutationHandlers } from "./entities";

const { getListById } = vi.hoisted(() => ({
  getListById: vi.fn<(ownerId: string, listId: string) => Promise<{ version: number } | null>>()
}));

// The archive and restore handler reads the List's current version under the owner lock.
vi.mock("@uredan/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/db")>()),
  createTaskListRepository: () => ({ getById: getListById })
}));

/**
 * The List family's server handlers (ADR 0055, Track B step B1): each kind calls its one
 * canonical capability, and its errors settle as the "Merge and conflict rules" require.
 */

const listId = "33333333-3333-4333-8333-333333333333";
const parentId = "44444444-4444-4444-8444-444444444444";
const siblingId = "55555555-5555-4555-8555-555555555555";
const mutationId = "11111111-1111-4111-8111-111111111111";

function mutation(kind: string, fields: Record<string, unknown>): SyncEntityMutation {
  return {
    schemaVersion: 1,
    mutationId,
    clientId: "66666666-6666-4666-8666-666666666666",
    clientSequence: "3",
    entityKind: "list",
    entityId: listId,
    baseRevision: kind === "list-create" ? null : "7",
    kind,
    ...fields
  } as SyncEntityMutation;
}

const create = mutation("list-create", {
  list: { name: "Errands", icon: "cart", colorToken: "teal", parentListId: parentId, sortKey: 3072 }
});
const update = mutation("list-update", {
  values: { name: "Weekend errands", colorToken: null },
  expected: { name: "Errands", colorToken: "teal" }
});
const move = mutation("list-move", {
  parentListId: null,
  previousParentListId: parentId,
  afterId: siblingId,
  beforeId: null,
  sortKey: 5120,
  previousSortKey: 1024
});
const archive = mutation("list-set-archived", { archived: true, previousArchived: false });
const restore = mutation("list-set-archived", { archived: false, previousArchived: true });

function setup(latest: EntityChangeHead | null = { revision: 9n, changeKind: "upsert" }) {
  getListById.mockReset();
  getListById.mockResolvedValue({ version: 4 });
  const application = {
    createListV5: vi.fn(async () => ({})),
    updateListV5: vi.fn(async () => ({})),
    moveList: vi.fn(async () => ({})),
    archiveListV4: vi.fn(async () => ({})),
    restoreListV4: vi.fn(async () => ({}))
  };
  const principal = { kind: "browser" };
  const storeResult = vi.fn<EntityMutationContext["storeResult"]>(async (result) => result);
  const context = {
    transaction: {},
    ownerId: "77777777-7777-4777-8777-777777777777",
    canonical: { application, principal },
    advanced: {},
    latestEntityChange: vi.fn(async () => latest),
    storeResult
  } as unknown as EntityMutationContext;
  return { application, principal, context, storeResult };
}

function handler(kind: string) {
  return listEntityMutationHandlers[kind]!;
}

describe("List mutation handlers (ADR 0055, Track B step B1)", () => {
  it("registers the four List kinds against the entity, with only the create creating", () => {
    expect(
      Object.entries(listEntityMutationHandlers).map(([kind, { target, creates }]) => [
        kind,
        target,
        creates
      ])
    ).toEqual([
      ["list-create", "entity", true],
      ["list-update", "entity", false],
      ["list-move", "entity", false],
      ["list-set-archived", "entity", false]
    ]);
  });

  it.each([
    [
      "list-create",
      create,
      "createListV5",
      {
        mutationId,
        listId,
        name: "Errands",
        icon: "cart",
        colorToken: "teal",
        parentListId: parentId
      }
    ],
    [
      "list-update",
      update,
      "updateListV5",
      {
        mutationId,
        listId,
        values: { name: "Weekend errands", colorToken: null },
        expected: { name: "Errands", colorToken: "teal" }
      }
    ],
    [
      "list-move",
      move,
      "moveList",
      { mutationId, listId, parentListId: null, afterId: siblingId, beforeId: null }
    ],
    ["list-set-archived", archive, "archiveListV4", { mutationId, listId, expectedVersion: 4 }],
    ["list-set-archived", restore, "restoreListV4", { mutationId, listId, expectedVersion: 4 }]
  ] as const)(
    "applies %s through its canonical capability, at the List's latest revision",
    async (kind, queued, capability, input) => {
      const { application, principal, context, storeResult } = setup();
      await expect(handler(kind).apply(context, queued)).resolves.toEqual({
        mutationId,
        status: "applied",
        revision: "9"
      });
      expect(application[capability]).toHaveBeenCalledWith(principal, input);
      // The browser's provisional keys and previous values never reach the capability.
      for (const other of Object.keys(application)) {
        if (other !== capability) {
          expect(application[other as keyof typeof application]).not.toHaveBeenCalled();
        }
      }
      expect(storeResult).toHaveBeenCalledTimes(1);
    }
  );

  it("archives or restores at the List's current version, and settles a missing List as not-found", async () => {
    const { application, context, storeResult } = setup();
    await handler("list-set-archived").apply(context, archive);
    expect(getListById).toHaveBeenCalledWith(context.ownerId, listId);

    getListById.mockResolvedValue(null);
    await expect(handler("list-set-archived").apply(context, restore)).resolves.toEqual({
      mutationId,
      status: "rejected",
      reason: "not-found"
    });
    expect(application.restoreListV4).not.toHaveBeenCalled();
    expect(storeResult).toHaveBeenCalledTimes(2);
  });

  it("applies a change to a List older than the entity log without a revision", async () => {
    const { context } = setup(null);
    await expect(handler("list-update").apply(context, update)).resolves.toEqual({
      mutationId,
      status: "applied",
      revision: null
    });
  });

  it.each([
    [
      "a taken ID",
      "list-create",
      create,
      catalogConflictError({ reason: "already-exists" }, "taken"),
      { status: "conflict", reason: "already-exists", fields: [], serverTask: null }
    ],
    [
      "a field changed elsewhere",
      "list-update",
      update,
      catalogConflictError({ reason: "changed-field", fields: ["name"] }, "changed"),
      { status: "conflict", reason: "changed-field", fields: ["name"], serverTask: null }
    ],
    [
      "an archived parent",
      "list-create",
      create,
      catalogConflictError({ reason: "reference-archived", fields: ["parentListId"] }, "archived"),
      { status: "conflict", reason: "changed-field", fields: ["parentListId"], serverTask: null }
    ],
    [
      "an archived destination parent",
      "list-move",
      move,
      catalogConflictError({ reason: "reference-archived", fields: ["parentListId"] }, "archived"),
      { status: "conflict", reason: "changed-field", fields: ["parentListId"], serverTask: null }
    ],
    [
      "a missing parent",
      "list-move",
      move,
      catalogConflictError({ reason: "reference-missing", fields: ["parentListId"] }, "missing"),
      { status: "rejected", reason: "invalid" }
    ],
    [
      "a cycle or a fifth level",
      "list-move",
      move,
      catalogConflictError({ reason: "invalid-hierarchy" }, "too deep"),
      { status: "rejected", reason: "invalid" }
    ],
    [
      "input the capability refuses",
      "list-create",
      create,
      new ApplicationError("INVALID_INPUT", "bad token"),
      { status: "rejected", reason: "invalid" }
    ],
    [
      "a List that never existed",
      "list-update",
      update,
      new ApplicationError("NOT_FOUND", "missing"),
      { status: "rejected", reason: "not-found" }
    ],
    [
      "a List the repository cannot find",
      "list-set-archived",
      archive,
      new TaskListNotFoundError(listId),
      { status: "rejected", reason: "not-found" }
    ],
    [
      "a plain conflict",
      "list-set-archived",
      restore,
      new ApplicationError("CONFLICT", "raced"),
      { status: "conflict", reason: "changed-field", fields: ["archivedAt"], serverTask: null }
    ],
    [
      "a raced repository write",
      "list-move",
      move,
      new TaskListConflictError(),
      {
        status: "conflict",
        reason: "changed-field",
        fields: ["parentListId", "sortKey"],
        serverTask: null
      }
    ]
  ] as const)("settles %s", async (_, kind, queued, error, outcome) => {
    const { application, context, storeResult } = setup();
    for (const capability of Object.values(application)) capability.mockRejectedValue(error);
    await expect(handler(kind).apply(context, queued)).resolves.toEqual({
      mutationId,
      ...outcome
    });
    expect(storeResult).toHaveBeenCalledTimes(1);
    expect(context.latestEntityChange).not.toHaveBeenCalled();
  });

  it("propagates an error that is not a known outcome, storing nothing", async () => {
    const { application, context, storeResult } = setup();
    application.createListV5.mockRejectedValue(new Error("connection reset"));
    await expect(handler("list-create").apply(context, create)).rejects.toThrow("connection reset");
    application.updateListV5.mockRejectedValue(new ApplicationError("PERMISSION_DENIED", "scope"));
    await expect(handler("list-update").apply(context, update)).rejects.toThrow("scope");
    expect(storeResult).not.toHaveBeenCalled();
  });
});
