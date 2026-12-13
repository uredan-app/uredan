import { ApplicationError, catalogConflictError } from "@uredan/application";
import { AdvancedEntityConflictError, AdvancedEntityNotFoundError } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import type { SyncEntityMutation } from "../planner-sync-protocol";
import type { EntityChangeHead, EntityMutationContext } from "./context";
import { labelEntityMutationHandlers } from "./entities";

type StoredLabel = { listId: string | null; version: number; archivedAt: string | null };

const { getLabelById, getListById } = vi.hoisted(() => ({
  getLabelById: vi.fn<(ownerId: string, labelId: string) => Promise<StoredLabel | null>>(),
  getListById:
    vi.fn<(ownerId: string, listId: string) => Promise<{ archivedAt: string | null } | null>>()
}));

// Every handler but the create reads the owner's label under the owner lock, and an archive or
// restore of a List-scoped label reads its List.
vi.mock("@uredan/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@uredan/db")>()),
  createTaskLabelRepository: () => ({ getById: getLabelById }),
  createTaskListRepository: () => ({ getById: getListById })
}));

/**
 * The label family's server handlers (ADR 0055, Track B step B2): a global label calls
 * `labels.apply_v2` and a List-scoped one `list_labels.apply_v2`; archive and restore call v1
 * `labels.apply` and `list_labels.apply` at the current version. Errors settle as the "Merge and
 * conflict rules" require.
 */

const labelId = "33333333-3333-4333-8333-333333333333";
const listId = "44444444-4444-4444-8444-444444444444";
const siblingId = "55555555-5555-4555-8555-555555555555";
const mutationId = "11111111-1111-4111-8111-111111111111";

function mutation(kind: string, fields: Record<string, unknown>): SyncEntityMutation {
  return {
    schemaVersion: 1,
    mutationId,
    clientId: "66666666-6666-4666-8666-666666666666",
    clientSequence: "3",
    entityKind: "label",
    entityId: labelId,
    baseRevision: kind === "label-create" ? null : "7",
    kind,
    ...fields
  } as SyncEntityMutation;
}

const globalCreate = mutation("label-create", {
  label: { listId: null, name: "Deep work", icon: "brain", colorToken: "teal" }
});
const scopedCreate = mutation("label-create", {
  label: { listId, name: "Waiting", icon: null, colorToken: "rose" }
});
const update = mutation("label-update", {
  values: { name: "Focus", icon: null },
  expected: { name: "Deep work", icon: "brain" }
});
const move = mutation("label-move", {
  afterId: siblingId,
  beforeId: null,
  sortKey: 5120,
  previousSortKey: null
});
const archive = mutation("label-set-archived", { archived: true, previousArchived: false });
const restore = mutation("label-set-archived", { archived: false, previousArchived: true });

function setup(
  stored: StoredLabel | null = { listId: null, version: 4, archivedAt: null },
  latest: EntityChangeHead | null = { revision: 9n, changeKind: "upsert" }
) {
  getLabelById.mockReset();
  getLabelById.mockResolvedValue(stored);
  getListById.mockReset();
  getListById.mockResolvedValue({ archivedAt: null });
  const application = {
    applyLabelV2: vi.fn(async () => ({})),
    applyListLabelV2: vi.fn(async () => ({})),
    applyLabel: vi.fn(async () => ({})),
    applyListLabel: vi.fn(async () => ({}))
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
  return labelEntityMutationHandlers[kind]!;
}

const scoped: StoredLabel = { listId, version: 4, archivedAt: null };

describe("label mutation handlers (ADR 0055, Track B step B2)", () => {
  it("registers the four label kinds against the entity, with only the create creating", () => {
    expect(
      Object.entries(labelEntityMutationHandlers).map(([kind, { target, creates }]) => [
        kind,
        target,
        creates
      ])
    ).toEqual([
      ["label-create", "entity", true],
      ["label-update", "entity", false],
      ["label-move", "entity", false],
      ["label-set-archived", "entity", false]
    ]);
  });

  it.each([
    [
      "a global create",
      globalCreate,
      null,
      "applyLabelV2",
      {
        command: {
          kind: "create",
          idempotencyKey: mutationId,
          id: labelId,
          name: "Deep work",
          colorToken: "teal",
          icon: "brain"
        }
      }
    ],
    [
      "a List-scoped create",
      scopedCreate,
      null,
      "applyListLabelV2",
      {
        listId,
        command: {
          kind: "create",
          idempotencyKey: mutationId,
          id: labelId,
          name: "Waiting",
          colorToken: "rose",
          icon: null
        }
      }
    ],
    [
      "a global update",
      update,
      undefined,
      "applyLabelV2",
      {
        command: {
          kind: "update",
          idempotencyKey: mutationId,
          labelId,
          values: { name: "Focus", icon: null },
          expected: { name: "Deep work", icon: "brain" }
        }
      }
    ],
    [
      "a List-scoped update",
      update,
      scoped,
      "applyListLabelV2",
      {
        listId,
        command: {
          kind: "update",
          idempotencyKey: mutationId,
          labelId,
          values: { name: "Focus", icon: null },
          expected: { name: "Deep work", icon: "brain" }
        }
      }
    ],
    [
      "a global move",
      move,
      undefined,
      "applyLabelV2",
      {
        command: {
          kind: "move",
          idempotencyKey: mutationId,
          labelId,
          afterId: siblingId,
          beforeId: null
        }
      }
    ],
    [
      "a List-scoped move",
      move,
      scoped,
      "applyListLabelV2",
      {
        listId,
        command: {
          kind: "move",
          idempotencyKey: mutationId,
          labelId,
          afterId: siblingId,
          beforeId: null
        }
      }
    ],
    [
      "a global archive",
      archive,
      undefined,
      "applyLabel",
      { command: { kind: "archive", idempotencyKey: mutationId, labelId, expectedVersion: 4 } }
    ],
    [
      "a List-scoped restore",
      restore,
      { ...scoped, archivedAt: "2026-12-01T09:00:00.000Z" },
      "applyListLabel",
      {
        listId,
        command: { kind: "restore", idempotencyKey: mutationId, labelId, expectedVersion: 4 }
      }
    ]
  ] as const)(
    "applies %s through its canonical capability, at the label's latest revision",
    async (_, queued, stored, capability, input) => {
      const { application, principal, context, storeResult } = setup(stored ?? undefined);
      await expect(handler(queued.kind).apply(context, queued)).resolves.toEqual({
        mutationId,
        status: "applied",
        revision: "9"
      });
      expect(application[capability]).toHaveBeenCalledWith(principal, input);
      // The browser's provisional key and previous values never reach the capability.
      for (const other of Object.keys(application)) {
        if (other !== capability) {
          expect(application[other as keyof typeof application]).not.toHaveBeenCalled();
        }
      }
      expect(storeResult).toHaveBeenCalledTimes(1);
    }
  );

  it("reads the addressed label for the owner, and never for a create", async () => {
    const { context } = setup();
    await handler("label-create").apply(context, globalCreate);
    expect(getLabelById).not.toHaveBeenCalled();
    await handler("label-move").apply(context, move);
    expect(getLabelById).toHaveBeenCalledWith(context.ownerId, labelId);
  });

  it.each([
    ["label-update", update],
    ["label-move", move],
    ["label-set-archived", archive]
  ] as const)(
    "settles %s of a label the owner does not have, another owner's included, as not-found",
    async (kind, queued) => {
      const { application, context } = setup(null);
      await expect(handler(kind).apply(context, queued)).resolves.toEqual({
        mutationId,
        status: "rejected",
        reason: "not-found"
      });
      for (const capability of Object.values(application)) {
        expect(capability).not.toHaveBeenCalled();
      }
    }
  );

  it("applies an archive or restore that asks for the label's current state without a write", async () => {
    const { application, context } = setup({
      listId: null,
      version: 4,
      archivedAt: "2026-12-01T09:00:00.000Z"
    });
    await expect(handler("label-set-archived").apply(context, archive)).resolves.toEqual({
      mutationId,
      status: "applied",
      revision: "9"
    });
    expect(application.applyLabel).not.toHaveBeenCalled();
  });

  it("settles an archive or restore of a label whose List is archived or gone", async () => {
    const { application, context } = setup(scoped);
    getListById.mockResolvedValue({ archivedAt: "2026-12-02T09:00:00.000Z" });
    await expect(handler("label-set-archived").apply(context, archive)).resolves.toEqual({
      mutationId,
      status: "conflict",
      reason: "changed-field",
      fields: ["listId"],
      serverTask: null
    });
    expect(getListById).toHaveBeenCalledWith(context.ownerId, listId);

    getListById.mockResolvedValue(null);
    await expect(handler("label-set-archived").apply(context, archive)).resolves.toEqual({
      mutationId,
      status: "rejected",
      reason: "invalid"
    });
    expect(application.applyListLabel).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a taken ID",
      globalCreate,
      catalogConflictError({ reason: "already-exists" }, "taken"),
      { status: "conflict", reason: "already-exists", fields: [], serverTask: null }
    ],
    [
      "a name another label uses",
      update,
      catalogConflictError({ reason: "already-exists" }, "name taken"),
      { status: "conflict", reason: "already-exists", fields: [], serverTask: null }
    ],
    [
      "a field changed elsewhere",
      update,
      catalogConflictError({ reason: "changed-field", fields: ["name"] }, "changed"),
      { status: "conflict", reason: "changed-field", fields: ["name"], serverTask: null }
    ],
    [
      "an archived List",
      scopedCreate,
      catalogConflictError({ reason: "reference-archived", fields: ["listId"] }, "archived"),
      { status: "conflict", reason: "changed-field", fields: ["listId"], serverTask: null }
    ],
    [
      "a missing or another owner's List",
      scopedCreate,
      catalogConflictError({ reason: "reference-missing", fields: ["listId"] }, "missing"),
      { status: "rejected", reason: "invalid" }
    ],
    [
      "a full catalog",
      globalCreate,
      catalogConflictError({ reason: "limit-reached" }, "500"),
      { status: "rejected", reason: "invalid" }
    ],
    [
      "input the capability refuses",
      globalCreate,
      new ApplicationError("INVALID_INPUT", "bad token"),
      { status: "rejected", reason: "invalid" }
    ],
    [
      "a label outside the scope",
      move,
      new ApplicationError("NOT_FOUND", "missing"),
      { status: "rejected", reason: "not-found" }
    ],
    [
      "a label the repository cannot find",
      update,
      new AdvancedEntityNotFoundError("label"),
      { status: "rejected", reason: "not-found" }
    ],
    [
      "a plain conflict",
      restore,
      new ApplicationError("CONFLICT", "raced"),
      { status: "conflict", reason: "changed-field", fields: ["archivedAt"], serverTask: null }
    ],
    [
      "a raced repository write",
      move,
      new AdvancedEntityConflictError("label"),
      { status: "conflict", reason: "changed-field", fields: ["sortKey"], serverTask: null }
    ]
  ] as const)("settles %s", async (_, queued, error, outcome) => {
    const stored =
      queued === restore ? { ...scoped, archivedAt: "2026-12-01T09:00:00.000Z" } : undefined;
    const { application, context, storeResult } = setup(stored);
    for (const capability of Object.values(application)) capability.mockRejectedValue(error);
    await expect(handler(queued.kind).apply(context, queued)).resolves.toEqual({
      mutationId,
      ...outcome
    });
    expect(storeResult).toHaveBeenCalledTimes(1);
    expect(context.latestEntityChange).not.toHaveBeenCalled();
  });

  it("propagates an error that is not a known outcome, storing nothing", async () => {
    const { application, context, storeResult } = setup();
    application.applyLabelV2.mockRejectedValue(new Error("connection reset"));
    await expect(handler("label-create").apply(context, globalCreate)).rejects.toThrow(
      "connection reset"
    );
    expect(storeResult).not.toHaveBeenCalled();
  });
});
