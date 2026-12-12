import { describe, expect, it } from "vitest";

import {
  addChecklistItems,
  groupChecklistItems,
  removeChecklistItem,
  reorderChecklistItem,
  restoreChecklistItem,
  type ChecklistRuleItem
} from "./checklist-rules";
import { positionKeyFromLegacySortKey } from "./planner-position";
import { task } from "./planner-replica-test-support";
import {
  applyMutationToRow,
  mutationFields,
  mutationRowIds
} from "./planner-replica/task-materialization";
import { syncMutationSchema, type SyncMutation, type SyncTask } from "./planner-sync-protocol";

/**
 * Track D on the replica (ADR 0034, 2026-11-08 amendment): each checklist, split, and grouping
 * kind projects onto every row it writes through `MULTI_ROW_MUTATION_EFFECTS`, with the rules the
 * server's v3 capabilities apply (`checklist-rules.ts`).
 */

const at = "2026-12-12T10:00:00.000Z";
const day = "2026-12-14";
const id = (suffix: number) => `00000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;
const parentId = id(10);
const listId = id(90);

function mutation(kind: string, fields: Record<string, unknown>): SyncMutation {
  return syncMutationSchema.parse({
    schemaVersion: 1,
    mutationId: id(1),
    clientId: id(2),
    clientSequence: "1",
    taskId: parentId,
    baseRevision: "4",
    kind,
    ...fields
  });
}

function item(suffix: number, child: number | null, overrides: Partial<ChecklistRuleItem> = {}) {
  return {
    id: id(suffix),
    taskId: child === null ? null : id(child),
    title: `Item ${suffix}`,
    completed: false,
    version: 1,
    ...overrides
  };
}

/** A parent with a legacy row (20) and linked children 30 and 31 (items 21 and 22). */
function parent(overrides: Partial<SyncTask> = {}): SyncTask {
  const checklistItems = [item(20, null), item(21, 30, { completed: true }), item(22, 31)];
  return task({
    id: parentId,
    title: "Parent",
    listId,
    checklistItems,
    checklistProgress: { completed: 1, total: 3 },
    ...overrides
  });
}

function child(suffix: number, overrides: Partial<SyncTask> = {}): SyncTask {
  return task({
    id: id(suffix),
    title: `Child ${suffix}`,
    plannedDate: null,
    parentTaskId: parentId,
    listId,
    ...overrides
  });
}

/** Applies a mutation to each row it writes, as the replica's outbox does. */
function applyAll(
  value: SyncMutation,
  rows: ReadonlyMap<string, SyncTask | null>
): Map<string, SyncTask | null> {
  return new Map(
    mutationRowIds(value).map((rowId) => [
      rowId,
      applyMutationToRow(rows.get(rowId) ?? null, value, at, rowId)
    ])
  );
}

const addition = (itemSuffix: number, childSuffix: number, title: string) => ({
  itemId: id(itemSuffix),
  taskId: id(childSuffix),
  title
});

const add = (anchor: { afterId: string | null; beforeId: string | null }) =>
  mutation("checklist-add", {
    items: [addition(23, 32, "  Pack  "), addition(24, 33, "Book")],
    ...anchor,
    childListId: listId,
    affectedTaskIds: [id(32), id(33)]
  });

describe("checklist-add on the replica", () => {
  it("writes the parent and each new child", () => {
    expect(mutationRowIds(add({ afterId: null, beforeId: null }))).toEqual([
      parentId,
      id(32),
      id(33)
    ]);
    expect(mutationFields(add({ afterId: null, beforeId: null }))).toEqual(["checklist"]);
  });

  it("inserts the items at their anchor with the module's rule and updates progress", () => {
    const value = add({ afterId: id(20), beforeId: id(21) });
    const rows = applyAll(value, new Map([[parentId, parent()]]));
    const expected = addChecklistItems(
      parent().checklistItems!,
      [addition(23, 32, "  Pack  "), addition(24, 33, "Book")],
      { afterItemId: id(20), beforeItemId: id(21) }
    );
    expect(rows.get(parentId)).toEqual({
      ...parent(),
      checklistItems: expected,
      checklistProgress: { completed: 1, total: 5 },
      updatedAt: at
    });
    expect(expected.map(({ id: itemId }) => itemId)).toEqual([
      id(20),
      id(23),
      id(24),
      id(21),
      id(22)
    ]);
  });

  it("creates each child under the parent, in the List the client saw, with a trimmed title", () => {
    const rows = applyAll(add({ afterId: null, beforeId: null }), new Map([[parentId, parent()]]));
    expect(rows.get(id(32))).toMatchObject({
      id: id(32),
      title: "Pack",
      parentTaskId: parentId,
      listId,
      plannedDate: null,
      backlogWeekStart: null,
      completedAt: null,
      revision: "0",
      createdAt: at
    });
    expect(rows.get(id(33))?.title).toBe("Book");
  });

  it("changes nothing when replayed over the server's result", () => {
    const value = add({ afterId: null, beforeId: null });
    const once = applyAll(value, new Map([[parentId, parent()]]));
    const pulledChild = child(32, { title: "Pack", version: 3, revision: "9" });
    const server = new Map([
      [parentId, once.get(parentId)!],
      [id(32), pulledChild],
      [id(33), once.get(id(33))!]
    ]);
    const again = applyAll(value, server);
    expect(again.get(parentId)?.checklistItems).toEqual(once.get(parentId)?.checklistItems);
    expect(again.get(id(32))).toBe(pulledChild);
  });

  it("leaves a parent the replica does not hold missing", () => {
    expect(applyAll(add({ afterId: null, beforeId: null }), new Map()).get(parentId)).toBeNull();
  });
});

describe("checklist-reorder on the replica", () => {
  const reorder = (childTaskId: string) =>
    mutation("checklist-reorder", {
      childTaskId,
      afterId: id(22),
      beforeId: null,
      previousAfterId: id(20),
      previousBeforeId: id(22),
      affectedTaskIds: []
    });

  it("moves the child's item with the module's rule and writes only the parent", () => {
    const value = reorder(id(30));
    expect(mutationRowIds(value)).toEqual([parentId]);
    const next = applyAll(value, new Map([[parentId, parent()]])).get(parentId);
    expect(next?.checklistItems).toEqual(
      reorderChecklistItem(parent().checklistItems!, id(30), {
        afterItemId: id(22),
        beforeItemId: null
      })
    );
    expect(next?.checklistItems?.map(({ id: itemId }) => itemId)).toEqual([id(20), id(22), id(21)]);
    expect(next?.checklistItems?.[2]?.version).toBe(2);
  });

  it("leaves the parent unchanged for a child no longer linked there", () => {
    const current = parent();
    expect(applyAll(reorder(id(39)), new Map([[parentId, current]])).get(parentId)).toBe(current);
  });
});

describe("checklist-remove on the replica", () => {
  const remove = (childSuffix: number) =>
    mutation("checklist-remove", {
      childTaskId: id(childSuffix),
      affectedTaskIds: [id(childSuffix)]
    });

  it("unlinks the item and takes the child's row out of the replica", () => {
    const rows = applyAll(
      remove(30),
      new Map([
        [parentId, parent()],
        [id(30), child(30)]
      ])
    );
    expect(rows.get(parentId)).toMatchObject({
      checklistItems: removeChecklistItem(parent().checklistItems!, id(30))!.items,
      checklistProgress: { completed: 0, total: 2 },
      updatedAt: at
    });
    expect(rows.get(id(30))).toBeNull();
  });

  it("clears progress when the last item leaves", () => {
    const only = parent({ checklistItems: [item(21, 30)], checklistProgress: null });
    const next = applyAll(
      remove(30),
      new Map([
        [parentId, only],
        [id(30), child(30)]
      ])
    ).get(parentId);
    expect(next).toMatchObject({ checklistItems: [], checklistProgress: null });
  });

  it("keeps a child that is linked to another parent, as the server does", () => {
    const elsewhere = child(30, { parentTaskId: id(11) });
    expect(
      applyAll(
        remove(30),
        new Map([
          [parentId, parent()],
          [id(30), elsewhere]
        ])
      ).get(id(30))
    ).toBe(elsewhere);
  });
});

describe("checklist-restore on the replica", () => {
  const restore = mutation("checklist-restore", {
    childTaskId: id(30),
    itemId: id(21),
    itemVersion: 2,
    title: "Item 21",
    completed: true,
    afterId: id(20),
    beforeId: id(22),
    affectedTaskIds: [id(30)]
  });
  const removed = () =>
    parent({
      checklistItems: [item(20, null), item(22, 31)],
      checklistProgress: { completed: 0, total: 2 }
    });

  it("puts the item back between its neighbours at the next version", () => {
    expect(mutationRowIds(restore)).toEqual([parentId, id(30)]);
    const next = applyAll(restore, new Map([[parentId, removed()]])).get(parentId);
    expect(next?.checklistItems).toEqual(
      restoreChecklistItem(
        removed().checklistItems!,
        item(21, 30, { title: "Item 21", completed: true, version: 2 }),
        { afterItemId: id(20), beforeItemId: id(22) }
      )
    );
    expect(next?.checklistItems?.[1]).toEqual(
      item(21, 30, { title: "Item 21", completed: true, version: 3 })
    );
    expect(next?.checklistProgress).toEqual({ completed: 1, total: 3 });
  });

  it("shows the child from the item's projection until the pull brings it back", () => {
    expect(applyAll(restore, new Map([[parentId, removed()]])).get(id(30))).toMatchObject({
      id: id(30),
      title: "Item 21",
      completedAt: at,
      parentTaskId: parentId,
      plannedDate: null
    });
  });

  it("relinks a child row the replica still holds and changes nothing on a replay", () => {
    const held = child(30, { parentTaskId: undefined });
    const rows = applyAll(
      restore,
      new Map([
        [parentId, parent()],
        [id(30), held]
      ])
    );
    expect(rows.get(id(30))).toEqual({ ...held, parentTaskId: parentId, updatedAt: at });
    expect(rows.get(parentId)?.checklistItems).toEqual(parent().checklistItems);
  });

  it("leaves a child that joined another checklist or gained its own items as it is", () => {
    // The server answers both restores with a conflict, which rolls the parent back.
    for (const held of [
      child(30, { parentTaskId: id(77) }),
      child(30, { parentTaskId: undefined, checklistItems: [item(90, null)] })
    ]) {
      const rows = applyAll(
        restore,
        new Map([
          [parentId, removed()],
          [id(30), held]
        ])
      );
      expect(rows.get(id(30))).toEqual(held);
    }
  });
});

describe("split-duration on the replica", () => {
  const positionKey = positionKeyFromLegacySortKey(2048);
  const split = mutation("split-duration", {
    createdTaskId: id(40),
    originalPlannedMinutes: 40,
    createdPlannedMinutes: 20,
    expectedPlannedMinutes: 60,
    created: {
      title: "Write report",
      notes: "Draft",
      priority: "high",
      plannedDate: day,
      backlogWeekStart: null,
      plannedStartMinutes: 640,
      positionKey,
      organizationSortKey: 1536,
      listId,
      dueDate: "2026-12-20",
      dueTime: null,
      labels: [{ id: id(80), name: "Writing" }]
    },
    affectedTaskIds: [id(40)]
  });

  it("shortens the source and creates the copy the client planned", () => {
    expect(mutationRowIds(split)).toEqual([parentId, id(40)]);
    expect(mutationFields(split)).toEqual(["plannedMinutes"]);
    const source = task({ id: parentId, title: "Write report", plannedMinutes: 60 });
    const rows = applyAll(split, new Map([[parentId, source]]));
    expect(rows.get(parentId)).toEqual({ ...source, plannedMinutes: 40, updatedAt: at });
    expect(rows.get(id(40))).toMatchObject({
      id: id(40),
      title: "Write report",
      notes: "Draft",
      priority: "high",
      plannedDate: day,
      plannedStartMinutes: 640,
      plannedMinutes: 20,
      positionKey,
      organizationSortKey: 1536,
      listId,
      dueDate: "2026-12-20",
      labels: [{ id: id(80), name: "Writing" }],
      completedAt: null,
      revision: "0"
    });
  });

  it("keeps a copy the pull already brought", () => {
    const pulled = task({ id: id(40), title: "Write report", plannedMinutes: 20, version: 4 });
    expect(
      applyAll(
        split,
        new Map([
          [parentId, task({ id: parentId })],
          [id(40), pulled]
        ])
      ).get(id(40))
    ).toBe(pulled);
  });
});

describe("group-as-checklist on the replica", () => {
  const positionKey = positionKeyFromLegacySortKey(3072);
  const source = (taskSuffix: number, itemSuffix: number, overrides: Record<string, unknown>) => ({
    taskId: id(taskSuffix),
    baseRevision: "3",
    itemId: id(itemSuffix),
    title: `Errand ${taskSuffix}`,
    completed: false,
    listId,
    plannedDate: day,
    backlogWeekStart: null,
    ...overrides
  });
  const group = (sources: ReturnType<typeof source>[], parentPlacement: Record<string, unknown>) =>
    mutation("group-as-checklist", {
      baseRevision: null,
      title: "  Errands  ",
      parent: {
        listId,
        plannedDate: day,
        backlogWeekStart: null,
        positionKey,
        organizationSortKey: 2048,
        ...parentPlacement
      },
      sources,
      affectedTaskIds: sources.map(({ taskId }) => taskId)
    });

  it("creates the parent where the client planned it, with one item per source", () => {
    const value = group([source(50, 60, {}), source(51, 61, { completed: true })], {});
    expect(mutationRowIds(value)).toEqual([parentId, id(50), id(51)]);
    expect(mutationFields(value)).toEqual(["checklist"]);
    const created = applyAll(value, new Map()).get(parentId);
    expect(created).toMatchObject({
      id: parentId,
      title: "Errands",
      listId,
      plannedDate: day,
      backlogWeekStart: null,
      positionKey,
      organizationSortKey: 2048,
      checklistItems: groupChecklistItems(
        [
          { id: id(50), title: "Errand 50", completed: false },
          { id: id(51), title: "Errand 51", completed: true }
        ],
        [id(60), id(61)]
      ),
      checklistProgress: { completed: 1, total: 2 },
      revision: "0"
    });
  });

  it("moves each source inside the parent, unplaced, in the shared List", () => {
    const value = group([source(50, 60, {}), source(51, 61, {})], {});
    const first = task({ id: id(50), listId, plannedDate: day, plannedStartMinutes: 540 });
    const next = applyAll(value, new Map([[id(50), first]])).get(id(50));
    expect(next).toEqual({
      ...first,
      parentTaskId: parentId,
      listId,
      plannedDate: null,
      backlogWeekStart: null,
      plannedStartMinutes: null,
      updatedAt: at
    });
  });

  it("moves sources from different Lists to the parent's null List", () => {
    const value = group([source(50, 60, {}), source(51, 61, { listId: id(91) })], {
      listId: null
    });
    const second = task({ id: id(51), listId: id(91) });
    expect(applyAll(value, new Map([[id(51), second]])).get(id(51))?.listId).toBeNull();
  });

  it("keeps a parent the pull already brought and leaves a missing source missing", () => {
    const value = group([source(50, 60, {}), source(51, 61, {})], {});
    const pulled = task({ id: parentId, title: "Errands", version: 2 });
    const rows = applyAll(value, new Map([[parentId, pulled]]));
    expect(rows.get(parentId)).toBe(pulled);
    expect(rows.get(id(50))).toBeNull();
  });
});
