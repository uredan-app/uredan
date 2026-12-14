import type { Task, TaskChange } from "@uredan/db";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  entityMutationBase,
  entitySyncMutationGate,
  syncMutationRecordKeys,
  SYNC_ENTITY_MUTATION_KINDS,
  SYNC_MUTATION_GATES,
  SYNC_MUTATION_KINDS,
  type SyncEntityMutation,
  type SyncMutation
} from "../planner-sync-protocol";
import {
  entityMutationSchema,
  SYNC_ENTITY_MUTATION_SCHEMA_FAMILIES,
  syncEntityMutationSchema
} from "../planner-sync-protocol/entity-schemas";
import {
  entityMutationRegistry,
  SYNC_ENTITY_MUTATION_FAMILIES,
  SYNC_MUTATION_SCHEMA_FAMILIES
} from "../planner-sync-protocol/registry";
import type {
  EntityChangeHead,
  EntityMutationContext,
  SyncEntityMutationHandlers,
  TaskMutationContext
} from "./context";
import {
  dispatchSyncEntityMutation,
  dispatchSyncMutation,
  legacyReceiptMutationKind,
  SYNC_ENTITY_MUTATION_HANDLER_FAMILIES,
  SYNC_ENTITY_MUTATION_HANDLERS,
  SYNC_MUTATION_HANDLER_FAMILIES,
  SYNC_MUTATION_HANDLERS
} from "./registry";

const taskId = "22222222-2222-4222-8222-222222222222";

describe("sync mutation handler registry", () => {
  it("has one handler per protocol kind, in the protocol's families", () => {
    expect(Object.keys(SYNC_MUTATION_HANDLERS).sort()).toEqual([...SYNC_MUTATION_KINDS].sort());
    expect(
      Object.fromEntries(
        Object.entries(SYNC_MUTATION_HANDLER_FAMILIES).map(([family, handlers]) => [
          family,
          Object.keys(handlers)
        ])
      )
    ).toEqual(
      Object.fromEntries(
        Object.entries(SYNC_MUTATION_SCHEMA_FAMILIES).map(([family, schemas]) => [
          family,
          schemas.map((schema) => schema.shape.kind.value)
        ])
      )
    );
  });

  it("keeps the receipt kinds a rollback build's CHECK accepts", () => {
    expect(
      Object.fromEntries(SYNC_MUTATION_KINDS.map((kind) => [kind, legacyReceiptMutationKind(kind)]))
    ).toEqual({
      create: "create",
      patch: "patch",
      "set-completion": "set-completion",
      "correct-completed-timeline": "patch",
      place: "place",
      "assign-list": "patch",
      "set-labels": "patch",
      delete: "delete",
      "set-status": "patch",
      "set-list-labels": "patch",
      "checklist-add": "patch",
      "checklist-reorder": "patch",
      "checklist-remove": "patch",
      "checklist-restore": "patch",
      "split-duration": "patch",
      "group-as-checklist": "patch",
      "add-attachment": "patch",
      "remove-attachment": "patch",
      restore: "patch",
      "set-organization-order": "patch"
    });
  });
});

describe("sync mutation dispatch targets", () => {
  it("pins each kind's target and its missing-task handling", () => {
    expect(
      Object.fromEntries(
        SYNC_MUTATION_KINDS.map((kind) => {
          const handler = SYNC_MUTATION_HANDLERS[kind];
          return [
            kind,
            handler.target === "active-task" && handler.whenMissing
              ? `${handler.target}, settles a missing task`
              : handler.target
          ];
        })
      )
    ).toEqual({
      create: "new-task",
      patch: "active-task",
      "set-completion": "active-task",
      "correct-completed-timeline": "active-task",
      place: "active-task",
      "assign-list": "active-task",
      "set-labels": "active-task",
      delete: "active-task, settles a missing task",
      "set-status": "active-task",
      "set-list-labels": "active-task",
      "checklist-add": "active-task",
      "checklist-reorder": "active-task",
      "checklist-remove": "active-task",
      "checklist-restore": "active-task",
      "split-duration": "active-task",
      "group-as-checklist": "new-task",
      // A task in Trash keeps its attachments and takes more (ADR 0056, "Task in Trash").
      "add-attachment": "active-task, settles a missing task",
      "remove-attachment": "active-task, settles a missing task",
      // Restores a task in Trash; an active one is a no-op (ADR 0055, "Task restore").
      restore: "active-task, settles a missing task",
      // Moves the task inside its List; a task deleted forever is settled by the generic path.
      "set-organization-order": "active-task"
    });
  });
});

describe("sync mutation dispatch", () => {
  function contextFor(input: { task: Task | null; latestChange: TaskChange | null }) {
    const storeResult = vi.fn<TaskMutationContext["storeResult"]>(async (result) => result);
    const context = {
      loadTask: vi.fn(async () => input.task),
      latestTaskChange: vi.fn(async () => input.latestChange),
      storeResult
    } as unknown as TaskMutationContext;
    return { context, storeResult };
  }
  const task = { id: taskId, revision: 5n, version: 2 } as Task;
  const deletion = { revision: 6n, taskId, changeKind: "delete" } as TaskChange;
  const mutation = (kind: "patch" | "delete", baseRevision: string | null) =>
    ({
      schemaVersion: 1,
      mutationId: "11111111-1111-4111-8111-111111111111",
      clientId: "33333333-3333-4333-8333-333333333333",
      clientSequence: "1",
      taskId,
      baseRevision,
      kind,
      ...(kind === "patch" ? { values: { title: "New" }, expected: { title: "Old" } } : {})
    }) as SyncMutation;

  it("rejects an edit without a base revision before reading the task", async () => {
    const { context } = contextFor({ task, latestChange: null });
    await expect(dispatchSyncMutation(context, mutation("patch", null))).resolves.toEqual({
      mutationId: "11111111-1111-4111-8111-111111111111",
      status: "rejected",
      reason: "invalid"
    });
    expect(context.loadTask).not.toHaveBeenCalled();
  });

  it("settles a missing task as deleted after a deletion and not-found otherwise", async () => {
    await expect(
      dispatchSyncMutation(
        contextFor({ task: null, latestChange: deletion }).context,
        mutation("patch", "4")
      )
    ).resolves.toMatchObject({
      status: "conflict",
      reason: "deleted",
      fields: [],
      serverTask: null
    });
    await expect(
      dispatchSyncMutation(
        contextFor({ task: null, latestChange: null }).context,
        mutation("patch", "4")
      )
    ).resolves.toMatchObject({ status: "rejected", reason: "not-found" });
  });

  it("answers a repeated Trash of a deleted task with the earlier deletion", async () => {
    await expect(
      dispatchSyncMutation(
        contextFor({ task: null, latestChange: deletion }).context,
        mutation("delete", "4")
      )
    ).resolves.toEqual({
      mutationId: "11111111-1111-4111-8111-111111111111",
      status: "applied",
      revision: "6"
    });
  });

  it("rejects a base revision above the task's own", async () => {
    await expect(
      dispatchSyncMutation(contextFor({ task, latestChange: null }).context, mutation("patch", "6"))
    ).resolves.toMatchObject({ status: "rejected", reason: "invalid" });
  });
});

describe("entity mutation registry (ADR 0055)", () => {
  function kindOf(schema: unknown): string {
    return (schema as { shape: { kind: { value: string } } }).shape.kind.value;
  }

  it("has one entity handler per protocol entity kind, in the protocol's families", () => {
    expect(Object.keys(SYNC_ENTITY_MUTATION_HANDLERS).sort()).toEqual(
      [...SYNC_ENTITY_MUTATION_KINDS].sort()
    );
    expect(
      Object.fromEntries(
        Object.entries(SYNC_ENTITY_MUTATION_HANDLER_FAMILIES).map(([family, handlers]) => [
          family,
          Object.keys(handlers)
        ])
      )
    ).toEqual(
      Object.fromEntries(
        Object.entries(SYNC_ENTITY_MUTATION_FAMILIES).map(([family, registrations]) => [
          family,
          registrations.map(({ kind }) => kind)
        ])
      )
    );
    for (const handler of Object.values(SYNC_ENTITY_MUTATION_HANDLERS)) {
      expect(handler.target).toBe("entity");
    }
  });

  it("registers each kind under its own schema, prefixed by its entity kind, and gates it by that kind", () => {
    // The schema registry has the same families and kinds, in the same order, as the kinds the
    // Background Sync worker gates without the schemas.
    expect(
      Object.fromEntries(
        Object.entries(SYNC_ENTITY_MUTATION_SCHEMA_FAMILIES).map(([family, schemas]) => [
          family,
          Object.keys(schemas)
        ])
      )
    ).toEqual(
      Object.fromEntries(
        Object.entries(SYNC_ENTITY_MUTATION_FAMILIES).map(([family, registrations]) => [
          family,
          registrations.map(({ kind }) => kind)
        ])
      )
    );
    for (const [family, registrations] of Object.entries(SYNC_ENTITY_MUTATION_FAMILIES)) {
      for (const registration of registrations) {
        const schema = SYNC_ENTITY_MUTATION_SCHEMA_FAMILIES[family]![registration.kind]!;
        expect(kindOf(schema)).toBe(registration.kind);
      }
    }
    for (const registration of Object.values(SYNC_ENTITY_MUTATION_FAMILIES).flat()) {
      expect(registration.kind.startsWith(`${registration.entityKind}-`)).toBe(true);
      expect(SYNC_MUTATION_GATES[registration.kind]).toEqual(
        entitySyncMutationGate(registration.entityKind)
      );
    }
    expect(Object.keys(SYNC_MUTATION_GATES)).toEqual([
      ...SYNC_MUTATION_KINDS,
      ...SYNC_ENTITY_MUTATION_KINDS
    ]);
  });

  it("derives the kinds and an entity gate per kind from the families, and one schema from theirs", () => {
    const registry = entityMutationRegistry({
      catalog: [{ kind: "list-set-archived", entityKind: "list" }]
    });
    expect(registry.kinds).toEqual(["list-set-archived"]);
    expect(registry.gates).toEqual({ "list-set-archived": entitySyncMutationGate("list") });
    const schema = entityMutationSchema({
      catalog: {
        "list-set-archived": z.object({
          ...entityMutationBase,
          entityKind: z.literal("list"),
          kind: z.literal("list-set-archived"),
          archived: z.boolean()
        }) as unknown as z.ZodType<SyncEntityMutation>
      }
    });
    const mutation = {
      schemaVersion: 1,
      mutationId: "11111111-1111-4111-8111-111111111111",
      clientId: "55555555-5555-4555-8555-555555555555",
      clientSequence: "1",
      entityKind: "list",
      entityId: taskId,
      baseRevision: "3",
      kind: "list-set-archived",
      archived: true
    };
    expect(schema.safeParse(mutation).success).toBe(true);
    expect(schema.safeParse({ ...mutation, archived: "yes" }).success).toBe(false);
    expect(entityMutationSchema({}).safeParse(mutation).success).toBe(false);
  });

  it("passes a registration's recordKeys to its entity gate", () => {
    const recordKeys = (raw: Readonly<Record<string, unknown>>) => [`list:${String(raw.listId)}`];
    const registry = entityMutationRegistry({
      catalog: [{ kind: "label-create", entityKind: "label", recordKeys }]
    });
    expect(registry.gates).toEqual({
      "label-create": entitySyncMutationGate("label", { recordKeys })
    });
    expect(
      syncMutationRecordKeys(
        { entityKind: "label", entityId: "label-one", kind: "label-create", listId: "list-a" },
        registry.gates
      )
    ).toEqual(["label:label-one", "list:list-a"]);
  });

  it("parses the registered List, label, and saved-view kinds (Track B steps B1 to B3) and no other entity kind", () => {
    expect(SYNC_ENTITY_MUTATION_KINDS).toEqual([
      "list-create",
      "list-update",
      "list-move",
      "list-set-archived",
      "label-create",
      "label-update",
      "label-move",
      "label-set-archived",
      "saved-view-create",
      "saved-view-update",
      "saved-view-move",
      "saved-view-set-archived"
    ]);
    const create = {
      schemaVersion: 1,
      mutationId: "11111111-1111-4111-8111-111111111111",
      clientId: "55555555-5555-4555-8555-555555555555",
      clientSequence: "1",
      entityKind: "list",
      entityId: taskId,
      baseRevision: null,
      kind: "list-create",
      list: { name: "Errands", icon: null, colorToken: null, parentListId: null, sortKey: 2048 }
    };
    expect(syncEntityMutationSchema.safeParse(create).success).toBe(true);
    // A create carries no base revision, and its List cannot be its own parent.
    expect(syncEntityMutationSchema.safeParse({ ...create, baseRevision: "1" }).success).toBe(
      false
    );
    expect(
      syncEntityMutationSchema.safeParse({
        ...create,
        list: { ...create.list, parentListId: taskId }
      }).success
    ).toBe(false);

    const labelCreate = {
      ...create,
      entityKind: "label",
      kind: "label-create",
      list: undefined,
      label: { listId: null, name: "Deep work", icon: null, colorToken: "stone" }
    };
    delete (labelCreate as { list?: unknown }).list;
    expect(syncEntityMutationSchema.safeParse(labelCreate).success).toBe(true);
    // A label carries no key at creation, and its name is required.
    expect(
      syncEntityMutationSchema.safeParse({
        ...labelCreate,
        label: { ...labelCreate.label, sortKey: 1024 }
      }).success
    ).toBe(false);
    expect(
      syncEntityMutationSchema.safeParse({
        ...labelCreate,
        label: { ...labelCreate.label, name: " " }
      }).success
    ).toBe(false);
    const update = {
      ...labelCreate,
      kind: "label-update",
      baseRevision: "4",
      values: { name: "Focus" },
      expected: { name: "Deep work" }
    };
    delete (update as { label?: unknown }).label;
    expect(syncEntityMutationSchema.safeParse(update).success).toBe(true);
    // Every changed field carries its expected base value, and a label's List never changes.
    expect(syncEntityMutationSchema.safeParse({ ...update, expected: {} }).success).toBe(false);
    expect(
      syncEntityMutationSchema.safeParse({
        ...update,
        values: { listId: taskId },
        expected: { listId: null }
      }).success
    ).toBe(false);
    const move = {
      ...update,
      kind: "label-move",
      afterId: null,
      beforeId: "33333333-3333-4333-8333-333333333333",
      sortKey: 512,
      previousSortKey: null
    };
    delete (move as { values?: unknown }).values;
    delete (move as { expected?: unknown }).expected;
    expect(syncEntityMutationSchema.safeParse(move).success).toBe(true);
    // A label is never its own anchor.
    expect(syncEntityMutationSchema.safeParse({ ...move, beforeId: taskId }).success).toBe(false);
    const definition = { base: "all", filters: [], sort: "due_asc" };
    const viewCreate = {
      ...create,
      entityKind: "saved-view",
      kind: "saved-view-create",
      list: undefined,
      view: { name: "Due soon", definition, sortKey: 2048 }
    };
    delete (viewCreate as { list?: unknown }).list;
    expect(syncEntityMutationSchema.safeParse(viewCreate).success).toBe(true);
    // A view carries its definition and a provisional key, and never a List's fields.
    expect(
      syncEntityMutationSchema.safeParse({
        ...viewCreate,
        view: { name: "Due soon", sortKey: 2048 }
      }).success
    ).toBe(false);
    expect(
      syncEntityMutationSchema.safeParse({
        ...viewCreate,
        view: { ...viewCreate.view, icon: null }
      }).success
    ).toBe(false);
    const viewUpdate = {
      ...viewCreate,
      kind: "saved-view-update",
      baseRevision: "4",
      values: { definition: { ...definition, sort: "title_asc" } },
      expected: { definition }
    };
    delete (viewUpdate as { view?: unknown }).view;
    expect(syncEntityMutationSchema.safeParse(viewUpdate).success).toBe(true);
    expect(syncEntityMutationSchema.safeParse({ ...viewUpdate, expected: {} }).success).toBe(false);
    const viewMove = {
      ...viewUpdate,
      kind: "saved-view-move",
      afterId: "33333333-3333-4333-8333-333333333333",
      beforeId: null,
      sortKey: 3072,
      previousSortKey: 1024
    };
    delete (viewMove as { values?: unknown }).values;
    delete (viewMove as { expected?: unknown }).expected;
    expect(syncEntityMutationSchema.safeParse(viewMove).success).toBe(true);
    // A view is never its own anchor, and always has a key.
    expect(syncEntityMutationSchema.safeParse({ ...viewMove, afterId: taskId }).success).toBe(
      false
    );
    expect(syncEntityMutationSchema.safeParse({ ...viewMove, previousSortKey: null }).success).toBe(
      false
    );
    // Another entity kind is not registered.
    expect(
      syncEntityMutationSchema.safeParse({
        ...viewCreate,
        entityKind: "planner-preferences",
        kind: "planner-preferences-update"
      }).success
    ).toBe(false);
  });
});

describe("entity mutation dispatch (ADR 0055)", () => {
  const entityId = "33333333-3333-4333-8333-333333333333";

  function entityMutation(kind: SyncEntityMutation["kind"], baseRevision: string | null) {
    return {
      schemaVersion: 1 as const,
      mutationId: "11111111-1111-4111-8111-111111111111",
      clientId: "55555555-5555-4555-8555-555555555555",
      clientSequence: "1",
      entityKind: "list" as const,
      entityId,
      baseRevision,
      kind
    };
  }

  function setup(latest: EntityChangeHead | null) {
    const applied = { mutationId: "applied", status: "applied" as const, revision: "9" };
    const apply = vi.fn(async () => applied);
    const handlers: SyncEntityMutationHandlers = {
      "list-create": { target: "entity", creates: true, apply },
      "list-update": { target: "entity", creates: false, apply }
    };
    const storeResult = vi.fn<EntityMutationContext["storeResult"]>(async (result) => result);
    const context = {
      transaction: {},
      ownerId: "66666666-6666-4666-8666-666666666666",
      canonical: {},
      advanced: {},
      latestEntityChange: vi.fn(async () => latest),
      storeResult
    } as unknown as EntityMutationContext;
    return { handlers, apply, storeResult, context, applied };
  }

  it("applies a create, unless its ID belonged to a removed entity", async () => {
    const fresh = setup(null);
    await expect(
      dispatchSyncEntityMutation(fresh.context, entityMutation("list-create", null), fresh.handlers)
    ).resolves.toBe(fresh.applied);

    const removed = setup({ revision: 4n, changeKind: "delete" });
    await dispatchSyncEntityMutation(
      removed.context,
      entityMutation("list-create", null),
      removed.handlers
    );
    expect(removed.apply).not.toHaveBeenCalled();
    expect(removed.storeResult.mock.calls[0]![0]).toMatchObject({
      status: "conflict",
      reason: "already-exists",
      fields: [],
      serverTask: null
    });
  });

  it.each([
    [
      "no base revision",
      null,
      { revision: 4n, changeKind: "upsert" },
      { status: "rejected", reason: "invalid" }
    ],
    [
      "a removed entity",
      "4",
      { revision: 5n, changeKind: "delete" },
      { status: "conflict", reason: "deleted" }
    ],
    [
      "a base above the entity's head",
      "6",
      { revision: 5n, changeKind: "upsert" },
      { status: "rejected", reason: "invalid" }
    ],
    ["a base on an entity with no change yet", "1", null, { status: "rejected", reason: "invalid" }]
  ] as const)("settles an edit with %s before its handler", async (_, base, latest, outcome) => {
    const edit = setup(latest);
    await dispatchSyncEntityMutation(
      edit.context,
      entityMutation("list-update", base),
      edit.handlers
    );
    expect(edit.apply).not.toHaveBeenCalled();
    expect(edit.storeResult.mock.calls[0]![0]).toMatchObject(outcome);
  });

  it("hands a current edit to its handler, including an entity older than the entity log", async () => {
    for (const [base, latest] of [
      ["5", { revision: 5n, changeKind: "upsert" }],
      ["0", null]
    ] as const) {
      const edit = setup(latest);
      await expect(
        dispatchSyncEntityMutation(edit.context, entityMutation("list-update", base), edit.handlers)
      ).resolves.toBe(edit.applied);
    }
  });

  it("rejects a kind without a handler", async () => {
    const unknown = setup(null);
    await dispatchSyncEntityMutation(
      unknown.context,
      entityMutation("list-move", "1"),
      unknown.handlers
    );
    expect(unknown.storeResult.mock.calls[0]![0]).toMatchObject({
      status: "rejected",
      reason: "invalid"
    });
  });
});
