import { describe, expect, it } from "vitest";

import {
  applyChecklistCommand,
  checklistProgress,
  materializeChecklistTemplate
} from "../src/tasks/advanced/checklists";
import {
  applyLabelCommand,
  applyListLabelCommand,
  applySavedTaskViewCommand,
  inspectSavedTaskViewReferences,
  labelCommandV2Schema,
  labelIconSchema,
  labelSchema,
  savedTaskViewCommandV2Schema,
  savedTaskViewDefinitionSchema,
  validateLabelRemoval,
  validateListLabelRemoval
} from "../src/tasks/advanced/labels-saved-views";

const firstId = "11111111-1111-4111-8111-111111111111";
const secondId = "22222222-2222-4222-8222-222222222222";
const thirdId = "33333333-3333-4333-8333-333333333333";
const listId = "44444444-4444-4444-8444-444444444444";
const missingListId = "55555555-5555-4555-8555-555555555555";
const missingLabelId = "66666666-6666-4666-8666-666666666666";

describe("advanced checklist domain", () => {
  it("materializes recurring templates incomplete and keeps parent progress derived", () => {
    const items = materializeChecklistTemplate(
      ["Read notes", "Choose priorities"],
      [firstId, secondId]
    );
    expect(items).toEqual([
      {
        id: firstId,
        title: "Read notes",
        completed: false,
        version: 1
      },
      {
        id: secondId,
        title: "Choose priorities",
        completed: false,
        version: 1
      }
    ]);

    const completed = applyChecklistCommand(items, {
      kind: "set_completed",
      itemId: firstId,
      expectedVersion: 1,
      idempotencyKey: "checklist-command-0001",
      completed: true
    });
    expect(completed).toMatchObject({
      ok: true,
      value: {
        event: "item_completed_changed"
      }
    });
    if (!completed.ok) throw new Error("Expected checklist completion success.");
    expect(checklistProgress(completed.value.items)).toEqual({ completed: 1, total: 2 });
  });

  it("adds, reorders, deletes, and restores items with exact local order", () => {
    const added = applyChecklistCommand([], {
      kind: "add_many",
      expectedItemCount: 0,
      idempotencyKey: "checklist-command-0002",
      items: [
        { id: firstId, title: "One" },
        { id: secondId, title: "Two" },
        { id: thirdId, title: "Three" }
      ]
    });
    if (!added.ok) throw new Error("Expected checklist add success.");

    const reordered = applyChecklistCommand(added.value.items, {
      kind: "reorder",
      itemId: thirdId,
      expectedVersion: 1,
      idempotencyKey: "checklist-command-0003",
      targetIndex: 0
    });
    expect(reordered).toMatchObject({
      ok: true,
      value: {
        items: [{ id: thirdId, version: 2 }, { id: firstId }, { id: secondId }]
      }
    });
    if (!reordered.ok) throw new Error("Expected checklist reorder success.");

    const deleted = applyChecklistCommand(reordered.value.items, {
      kind: "delete",
      itemId: firstId,
      expectedVersion: 1,
      idempotencyKey: "checklist-command-0004"
    });
    expect(deleted).toMatchObject({
      ok: true,
      value: {
        event: "item_deleted",
        undo: { item: { id: firstId }, index: 1 }
      }
    });
    if (!deleted.ok || !deleted.value.undo) throw new Error("Expected checklist delete success.");

    const restored = applyChecklistCommand(deleted.value.items, {
      kind: "restore",
      expectedItemCount: 2,
      idempotencyKey: "checklist-command-0005",
      undo: deleted.value.undo
    });
    expect(restored).toMatchObject({
      ok: true,
      value: {
        items: [{ id: thirdId }, { id: firstId, version: 2 }, { id: secondId }]
      }
    });
  });

  it("rejects stale versions and the 100-item boundary without partial change", () => {
    const items = materializeChecklistTemplate(
      Array.from({ length: 100 }, (_, index) => `Item ${index + 1}`),
      Array.from(
        { length: 100 },
        (_, index) =>
          `${(index + 1).toString(16).padStart(8, "0")}-0000-4000-8000-${(index + 1)
            .toString(16)
            .padStart(12, "0")}`
      )
    );
    expect(
      applyChecklistCommand(items, {
        kind: "add_many",
        expectedItemCount: 100,
        idempotencyKey: "checklist-command-0006",
        items: [{ id: firstId, title: "Too many" }]
      })
    ).toMatchObject({ ok: false, error: { code: "LIMIT_REACHED" } });
    expect(
      applyChecklistCommand(items, {
        kind: "rename",
        itemId: items[0]!.id,
        expectedVersion: 2,
        idempotencyKey: "checklist-command-0007",
        title: "Stale"
      })
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });
});

describe("advanced label domain", () => {
  it("enforces owner-local case-insensitive names and reversible archive state", () => {
    const created = applyLabelCommand([], {
      kind: "create",
      expectedCount: 0,
      idempotencyKey: "label-command-0001",
      id: firstId,
      name: "Errands"
    });
    expect(created).toMatchObject({
      ok: true,
      value: {
        label: {
          name: "Errands",
          normalizedName: "errands",
          colorToken: "stone",
          archived: false
        }
      }
    });
    if (!created.ok) throw new Error("Expected label creation success.");

    expect(
      applyLabelCommand(created.value.labels, {
        kind: "create",
        expectedCount: 1,
        idempotencyKey: "label-command-0002",
        id: secondId,
        name: " errands "
      })
    ).toMatchObject({ ok: false, error: { code: "DUPLICATE" } });

    const archived = applyLabelCommand(created.value.labels, {
      kind: "archive",
      idempotencyKey: "label-command-0003",
      labelId: firstId,
      expectedVersion: 1
    });
    expect(archived).toMatchObject({
      ok: true,
      value: { label: { id: firstId, archived: true, version: 2 } }
    });
  });

  it("uses bounded color tokens and requires archived exact-version permanent deletion", () => {
    const created = applyLabelCommand([], {
      kind: "create",
      expectedCount: 0,
      idempotencyKey: "label-command-0004",
      id: firstId,
      name: "Deep work",
      colorToken: "blue"
    });
    if (!created.ok) throw new Error("Expected label creation success.");
    expect(created.value.label.colorToken).toBe("blue");

    const recolored = applyLabelCommand(created.value.labels, {
      kind: "set_color",
      idempotencyKey: "label-command-0005",
      labelId: firstId,
      expectedVersion: 1,
      colorToken: "violet"
    });
    expect(recolored).toMatchObject({
      ok: true,
      value: {
        event: "color_changed",
        label: { colorToken: "violet", version: 2 }
      }
    });
    if (!recolored.ok) throw new Error("Expected label recolor success.");

    expect(
      validateLabelRemoval(recolored.value.labels, {
        idempotencyKey: "label-command-0006",
        labelId: firstId,
        expectedVersion: 2
      })
    ).toMatchObject({ ok: false, error: { code: "INVALID_STATE" } });

    const archived = applyLabelCommand(recolored.value.labels, {
      kind: "archive",
      idempotencyKey: "label-command-0007",
      labelId: firstId,
      expectedVersion: 2
    });
    if (!archived.ok) throw new Error("Expected label archive success.");
    expect(
      validateLabelRemoval(archived.value.labels, {
        idempotencyKey: "label-command-0008",
        labelId: firstId,
        expectedVersion: 2
      })
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(
      validateLabelRemoval(archived.value.labels, {
        idempotencyKey: "label-command-0009",
        labelId: firstId,
        expectedVersion: 3
      })
    ).toMatchObject({ ok: true, value: { id: firstId, colorToken: "violet" } });
  });

  it("stores a bounded custom icon choice for global and List labels", () => {
    const globalCreated = applyLabelCommand([], {
      kind: "create",
      expectedCount: 0,
      idempotencyKey: "label-icon-command-0001",
      id: firstId,
      name: "Garden",
      icon: "leaf"
    });
    expect(globalCreated).toMatchObject({
      ok: true,
      value: { label: { icon: "leaf", version: 1 } }
    });
    if (!globalCreated.ok) throw new Error("Expected label creation success.");

    const globalChanged = applyLabelCommand(globalCreated.value.labels, {
      kind: "set_icon",
      idempotencyKey: "label-icon-command-0002",
      labelId: firstId,
      expectedVersion: 1,
      icon: "star"
    });
    expect(globalChanged).toMatchObject({
      ok: true,
      value: { event: "icon_changed", label: { icon: "star", version: 2 } }
    });

    const listCreated = applyListLabelCommand(listId, [], {
      kind: "create",
      expectedCount: 0,
      idempotencyKey: "list-label-icon-command-0001",
      id: secondId,
      name: "Client",
      icon: "briefcase"
    });
    expect(listCreated).toMatchObject({
      ok: true,
      value: { label: { listId, icon: "briefcase", version: 1 } }
    });
  });

  it("keeps the label icon vocabulary bounded while it recognises more subjects", () => {
    // Every icon accepted before the vocabulary widened must still parse.
    for (const icon of ["bookmark", "flag", "star", "heart", "leaf", "briefcase", "hash"]) {
      expect(labelIconSchema.safeParse(icon).success).toBe(true);
    }
    expect(labelIconSchema.safeParse("alarm-clock").success).toBe(true);
    expect(labelIconSchema.safeParse("graduation-cap").success).toBe(true);
    expect(labelIconSchema.safeParse("not-a-lucide-icon").success).toBe(false);
    expect(labelIconSchema.options.length).toBe(new Set(labelIconSchema.options).size);
  });

  it("treats a label without reported custom-icon state as unresolved rather than absent", () => {
    const base = {
      id: firstId,
      name: "Deep work",
      normalizedName: "deep work",
      colorToken: "blue",
      icon: "brain",
      archived: false,
      version: 3
    } as const;

    expect(labelSchema.parse(base).hasCustomIcon).toBeUndefined();
    expect(labelSchema.parse({ ...base, hasCustomIcon: true }).hasCustomIcon).toBe(true);
    expect(labelSchema.safeParse({ ...base, hasCustomIcon: "yes" }).success).toBe(false);
  });

  it("keeps List-label catalogs scoped and validates removal in the same List", () => {
    const created = applyListLabelCommand(listId, [], {
      kind: "create",
      expectedCount: 0,
      idempotencyKey: "list-label-command-0001",
      id: firstId,
      name: "Client follow-up",
      colorToken: "teal"
    });
    expect(created).toMatchObject({
      ok: true,
      value: {
        label: { id: firstId, listId, name: "Client follow-up", colorToken: "teal" }
      }
    });
    if (!created.ok) throw new Error("Expected List-label creation success.");

    expect(
      applyListLabelCommand(missingListId, created.value.labels, {
        kind: "set_color",
        idempotencyKey: "list-label-command-0002",
        labelId: firstId,
        expectedVersion: 1,
        colorToken: "blue"
      })
    ).toMatchObject({ ok: false, error: { code: "INVALID_STATE" } });

    const archived = applyListLabelCommand(listId, created.value.labels, {
      kind: "archive",
      idempotencyKey: "list-label-command-0003",
      labelId: firstId,
      expectedVersion: 1
    });
    if (!archived.ok) throw new Error("Expected List-label archive success.");
    expect(
      validateListLabelRemoval(listId, archived.value.labels, {
        idempotencyKey: "list-label-command-0004",
        labelId: firstId,
        expectedVersion: 2
      })
    ).toMatchObject({ ok: true, value: { id: firstId, listId } });
  });
});

describe("advanced saved-view domain", () => {
  const definition = {
    base: "all",
    filters: [
      {
        field: "list",
        operator: "is_any_of",
        ids: [listId, missingListId]
      },
      {
        field: "label",
        operator: "has_all",
        ids: [missingLabelId]
      },
      {
        field: "due_date",
        operator: "between",
        date: "2026-07-29",
        through: "2026-08-05"
      },
      {
        field: "placement",
        value: "planned"
      },
      {
        field: "due_state",
        value: "upcoming"
      }
    ],
    sort: "due_asc"
  } as const;

  it("stores only allowlisted structured queries", () => {
    expect(savedTaskViewDefinitionSchema.safeParse(definition).success).toBe(true);
    expect(
      savedTaskViewDefinitionSchema.safeParse({
        base: "all",
        filters: [{ field: "raw_query", query: "label:x & execute:y" }],
        sort: "default"
      }).success
    ).toBe(false);
    expect(
      savedTaskViewDefinitionSchema.safeParse({
        base: "all",
        filters: [
          {
            field: "due_date",
            operator: "between",
            date: "2026-08-05",
            through: "2026-07-29"
          }
        ],
        sort: "due_asc"
      }).success
    ).toBe(false);
  });

  it("preserves invalid references instead of silently broadening a saved view", () => {
    const inspected = inspectSavedTaskViewReferences(definition, {
      listIds: new Set([listId]),
      labelIds: new Set()
    });
    expect(inspected).toMatchObject({
      valid: false,
      issues: [
        {
          filterIndex: 0,
          field: "list",
          missingIds: [missingListId]
        },
        {
          filterIndex: 1,
          field: "label",
          missingIds: [missingLabelId]
        }
      ],
      definition
    });
  });

  it("creates and reorders saved views with versioned state", () => {
    const first = applySavedTaskViewCommand([], {
      kind: "create",
      expectedCount: 0,
      idempotencyKey: "saved-view-command-0001",
      id: firstId,
      name: "Soon",
      definition
    });
    if (!first.ok) throw new Error("Expected saved-view creation success.");
    const second = applySavedTaskViewCommand(first.value.views, {
      kind: "create",
      expectedCount: 1,
      idempotencyKey: "saved-view-command-0002",
      id: secondId,
      name: "Later",
      definition: { base: "upcoming", filters: [], sort: "planned_asc" }
    });
    if (!second.ok) throw new Error("Expected saved-view creation success.");

    expect(
      applySavedTaskViewCommand(second.value.views, {
        kind: "reorder",
        idempotencyKey: "saved-view-command-0003",
        viewId: secondId,
        expectedVersion: 1,
        targetIndex: 0
      })
    ).toMatchObject({
      ok: true,
      value: {
        views: [{ id: secondId, version: 2 }, { id: firstId }],
        event: "reordered"
      }
    });
  });
});

describe("label v2 commands (ADR 0055)", () => {
  const idempotencyKey = "label-v2-command-0001";
  const labelId = "00000000-0000-4000-8000-000000000001";
  const otherId = "00000000-0000-4000-8000-000000000002";

  it("creates with a caller ID and no expected count, defaulting the colour and icon", () => {
    expect(
      labelCommandV2Schema.parse({ kind: "create", idempotencyKey, id: labelId, name: " Calls " })
    ).toEqual({
      kind: "create",
      idempotencyKey,
      id: labelId,
      name: "Calls",
      colorToken: "stone",
      icon: null
    });
    expect(
      labelCommandV2Schema.safeParse({
        kind: "create",
        idempotencyKey,
        id: labelId,
        name: "Calls",
        expectedCount: 0
      }).success
    ).toBe(false);
  });

  it("updates at least one field, and only expects a value for a field it changes", () => {
    const update = { kind: "update", idempotencyKey, labelId } as const;
    expect(
      labelCommandV2Schema.safeParse({
        ...update,
        values: { name: "Phone", colorToken: "rose" },
        expected: { name: "Calls" }
      }).success
    ).toBe(true);
    expect(labelCommandV2Schema.safeParse({ ...update, values: {} }).success).toBe(false);
    expect(
      labelCommandV2Schema.safeParse({
        ...update,
        values: { name: "Phone" },
        expected: { colorToken: "teal" }
      }).success
    ).toBe(false);
    // A label's List is fixed at creation.
    expect(labelCommandV2Schema.safeParse({ ...update, values: { listId: otherId } }).success).toBe(
      false
    );
  });

  it("moves between anchors, never its own and never the same one twice", () => {
    const move = { kind: "move", idempotencyKey, labelId } as const;
    expect(
      labelCommandV2Schema.safeParse({ ...move, afterId: null, beforeId: otherId }).success
    ).toBe(true);
    expect(
      labelCommandV2Schema.safeParse({ ...move, afterId: labelId, beforeId: null }).success
    ).toBe(false);
    expect(
      labelCommandV2Schema.safeParse({ ...move, afterId: otherId, beforeId: otherId }).success
    ).toBe(false);
  });

  it("leaves archive and restore to v1", () => {
    expect(
      labelCommandV2Schema.safeParse({ kind: "archive", idempotencyKey, labelId }).success
    ).toBe(false);
  });
});

describe("saved-view v2 commands (ADR 0055)", () => {
  const idempotencyKey = "saved-view-v2-command-0001";
  const viewId = "00000000-0000-4000-8000-000000000011";
  const otherId = "00000000-0000-4000-8000-000000000012";
  const definition = { base: "all", filters: [], sort: "due_asc" };

  it("creates with a caller ID and no expected count, validating the definition", () => {
    expect(
      savedTaskViewCommandV2Schema.parse({
        kind: "create",
        idempotencyKey,
        id: viewId,
        name: " Due soon ",
        definition
      })
    ).toEqual({ kind: "create", idempotencyKey, id: viewId, name: "Due soon", definition });
    for (const extra of [
      { expectedCount: 0 },
      { definition: { ...definition, base: "nowhere" } }
    ]) {
      expect(
        savedTaskViewCommandV2Schema.safeParse({
          kind: "create",
          idempotencyKey,
          id: viewId,
          name: "Due soon",
          definition,
          ...extra
        }).success
      ).toBe(false);
    }
  });

  it("updates the name or definition, and only expects a value for a field it changes", () => {
    const update = { kind: "update", idempotencyKey, viewId } as const;
    expect(
      savedTaskViewCommandV2Schema.safeParse({
        ...update,
        values: { name: "Focus", definition },
        expected: { name: "Due soon" }
      }).success
    ).toBe(true);
    expect(savedTaskViewCommandV2Schema.safeParse({ ...update, values: {} }).success).toBe(false);
    expect(
      savedTaskViewCommandV2Schema.safeParse({
        ...update,
        values: { name: "Focus" },
        expected: { definition }
      }).success
    ).toBe(false);
    // Its order is a move, and its archive state stays on v1.
    expect(
      savedTaskViewCommandV2Schema.safeParse({ ...update, values: { sortKey: 1024 } }).success
    ).toBe(false);
  });

  it("moves between anchors, never its own and never the same one twice", () => {
    const move = { kind: "move", idempotencyKey, viewId } as const;
    expect(
      savedTaskViewCommandV2Schema.safeParse({ ...move, afterId: null, beforeId: otherId }).success
    ).toBe(true);
    expect(
      savedTaskViewCommandV2Schema.safeParse({ ...move, afterId: viewId, beforeId: null }).success
    ).toBe(false);
    expect(
      savedTaskViewCommandV2Schema.safeParse({ ...move, afterId: otherId, beforeId: otherId })
        .success
    ).toBe(false);
  });

  it("leaves archive and restore to v1", () => {
    expect(
      savedTaskViewCommandV2Schema.safeParse({ kind: "archive", idempotencyKey, viewId }).success
    ).toBe(false);
  });
});
