import { ApplicationError, catalogConflictError } from "@uredan/application";
import { describe, expect, it, vi } from "vitest";

import type { SyncEntityMutation } from "../planner-sync-protocol";
import type { EntityChangeHead, EntityMutationContext } from "./context";
import { savedViewEntityMutationHandlers } from "./entities";

type StoredView = { version: number; archivedAt: Date | null };

const { getSavedViewById } = vi.hoisted(() => ({
  getSavedViewById: vi.fn<(ownerId: string, viewId: string) => Promise<StoredView | null>>()
}));

// An archive or restore reads the owner's view under the owner lock for its current version.
vi.mock("@uredan/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/db")>()),
  createTaskSavedViewRepository: () => ({ getById: getSavedViewById })
}));

/**
 * The saved-view family's server handlers (ADR 0055, Track B step B3): create, update, and move
 * call `saved_views.apply_v2`; archive and restore call v1 `saved_views.apply` at the current
 * version. Errors settle as the "Merge and conflict rules" require.
 */

const viewId = "33333333-3333-4333-8333-333333333333";
const siblingId = "55555555-5555-4555-8555-555555555555";
const mutationId = "11111111-1111-4111-8111-111111111111";
const definition = {
  base: "all",
  filters: [{ field: "list", operator: "is_any_of", ids: [siblingId] }],
  sort: "due_asc"
};

function mutation(kind: string, fields: Record<string, unknown>): SyncEntityMutation {
  return {
    schemaVersion: 1,
    mutationId,
    clientId: "66666666-6666-4666-8666-666666666666",
    clientSequence: "3",
    entityKind: "saved-view",
    entityId: viewId,
    baseRevision: kind === "saved-view-create" ? null : "7",
    kind,
    ...fields
  } as SyncEntityMutation;
}

const create = mutation("saved-view-create", {
  view: { name: "Due soon", definition, sortKey: 4096 }
});
const update = mutation("saved-view-update", {
  values: { name: "Focus" },
  expected: { name: "Due soon" }
});
const move = mutation("saved-view-move", {
  afterId: siblingId,
  beforeId: null,
  sortKey: 5120,
  previousSortKey: 1024
});
const archive = mutation("saved-view-set-archived", { archived: true, previousArchived: false });
const restore = mutation("saved-view-set-archived", { archived: false, previousArchived: true });

function setup(
  stored: StoredView | null = { version: 4, archivedAt: null },
  latest: EntityChangeHead | null = { revision: 9n, changeKind: "upsert" }
) {
  getSavedViewById.mockReset();
  getSavedViewById.mockResolvedValue(stored);
  const application = {
    applySavedViewV2: vi.fn(async () => ({})),
    applySavedView: vi.fn(async () => ({}))
  };
  const principal = { kind: "browser" };
  const storeResult = vi.fn<EntityMutationContext["storeResult"]>(async (result) => result);
  const context = {
    transaction: {},
    ownerId: "77777777-7777-4777-8777-777777777777",
    canonical: {},
    advanced: { application, principal },
    latestEntityChange: vi.fn(async () => latest),
    storeResult
  } as unknown as EntityMutationContext;
  return { application, principal, context, storeResult };
}

function handler(kind: string) {
  return savedViewEntityMutationHandlers[kind]!;
}

describe("saved-view mutation handlers (ADR 0055, Track B step B3)", () => {
  it("registers the four saved-view kinds against the entity, with only the create creating", () => {
    expect(
      Object.entries(savedViewEntityMutationHandlers).map(([kind, { target, creates }]) => [
        kind,
        target,
        creates
      ])
    ).toEqual([
      ["saved-view-create", "entity", true],
      ["saved-view-update", "entity", false],
      ["saved-view-move", "entity", false],
      ["saved-view-set-archived", "entity", false]
    ]);
  });

  it.each([
    [
      "a create",
      create,
      {
        kind: "create",
        idempotencyKey: mutationId,
        id: viewId,
        name: "Due soon",
        definition
      }
    ],
    [
      "an update",
      update,
      {
        kind: "update",
        idempotencyKey: mutationId,
        viewId,
        values: { name: "Focus" },
        expected: { name: "Due soon" }
      }
    ],
    [
      "a move",
      move,
      { kind: "move", idempotencyKey: mutationId, viewId, afterId: siblingId, beforeId: null }
    ]
  ])(
    "sends %s to saved_views.apply_v2 and is applied at the view's latest revision",
    async (_, raw, command) => {
      const { application, principal, context } = setup();
      await expect(handler(raw.kind).apply(context, raw)).resolves.toEqual({
        mutationId,
        status: "applied",
        revision: "9"
      });
      expect(application.applySavedViewV2).toHaveBeenCalledWith(principal, { command });
      expect(application.applySavedView).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["archive", archive, "archive"],
    ["restore", restore, "restore"]
  ])("sends %s to v1 saved_views.apply at the current version", async (_, raw, kind) => {
    const { application, principal, context } = setup(
      { version: 6, archivedAt: kind === "restore" ? new Date() : null },
      { revision: 12n, changeKind: "upsert" }
    );
    await expect(handler(raw.kind).apply(context, raw)).resolves.toMatchObject({
      status: "applied",
      revision: "12"
    });
    expect(application.applySavedView).toHaveBeenCalledWith(principal, {
      command: { kind, idempotencyKey: mutationId, viewId, expectedVersion: 6 }
    });
  });

  it("applies an archive of an archived view without writing", async () => {
    const { application, context } = setup({ version: 6, archivedAt: new Date() });
    await expect(handler(archive.kind).apply(context, archive)).resolves.toMatchObject({
      status: "applied"
    });
    expect(application.applySavedView).not.toHaveBeenCalled();
  });

  it("refuses an archive of a view the owner never had as not found", async () => {
    const { application, context } = setup(null);
    await expect(handler(archive.kind).apply(context, archive)).resolves.toEqual({
      mutationId,
      status: "rejected",
      reason: "not-found"
    });
    expect(application.applySavedView).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a taken ID or name",
      create,
      catalogConflictError({ reason: "already-exists" }, "taken"),
      { status: "conflict", reason: "already-exists", fields: [] }
    ],
    [
      "a field holding neither value",
      update,
      catalogConflictError({ reason: "changed-field", fields: ["name"] }, "changed"),
      { status: "conflict", reason: "changed-field", fields: ["name"] }
    ],
    [
      "a missing List or label",
      create,
      catalogConflictError({ reason: "reference-missing", fields: ["definition"] }, "missing"),
      { status: "rejected", reason: "invalid" }
    ],
    [
      "a full catalog",
      create,
      catalogConflictError({ reason: "limit-reached" }, "full"),
      { status: "rejected", reason: "invalid" }
    ],
    [
      "an invalid definition",
      update,
      new ApplicationError("INVALID_INPUT", "invalid"),
      { status: "rejected", reason: "invalid" }
    ],
    [
      "a view the owner never had",
      move,
      new ApplicationError("NOT_FOUND", "missing"),
      { status: "rejected", reason: "not-found" }
    ],
    [
      "a plain conflict on a move",
      move,
      new ApplicationError("CONFLICT", "changed"),
      { status: "conflict", reason: "changed-field", fields: ["sortKey"] }
    ]
  ])("settles %s", async (_, raw, error, outcome) => {
    const { application, context } = setup();
    application.applySavedViewV2.mockRejectedValueOnce(error);
    await expect(handler(raw.kind).apply(context, raw)).resolves.toMatchObject({
      mutationId,
      ...outcome
    });
  });

  it("settles a plain conflict on an archive on archivedAt", async () => {
    const { application, context } = setup();
    application.applySavedView.mockRejectedValueOnce(new ApplicationError("CONFLICT", "changed"));
    await expect(handler(archive.kind).apply(context, archive)).resolves.toMatchObject({
      status: "conflict",
      reason: "changed-field",
      fields: ["archivedAt"]
    });
  });

  it("propagates an error that is not a known outcome", async () => {
    const { application, context } = setup();
    application.applySavedViewV2.mockRejectedValueOnce(new Error("database is down"));
    await expect(handler(create.kind).apply(context, create)).rejects.toThrow("database is down");
  });
});
