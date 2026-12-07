import { describe, expect, it } from "vitest";

import {
  addChecklistItems,
  checklistAddViolation,
  checklistAnchorAt,
  checklistAnchorIndex,
  checklistListCascade,
  checklistProgressOf,
  groupSourceChanges,
  groupSourceViolation,
  groupedSourceFields,
  planChecklistGroup,
  removeChecklistItem,
  reorderChecklistItem,
  restoreChecklistItem,
  splitCreatedStartMinutes,
  splitSourceViolation,
  type ChecklistRuleItem,
  type ChecklistRuleTask
} from "./checklist-rules";

function item(taskId: string | null, id = `item-${taskId}`, version = 1): ChecklistRuleItem {
  return { id, taskId, title: `Title ${taskId ?? id}`, completed: false, version };
}

const items = [item("a"), item("b"), item(null, "legacy"), item("c")];

function task(values: Partial<ChecklistRuleTask> = {}): ChecklistRuleTask {
  return {
    id: "task",
    title: "Task",
    listId: null,
    plannedDate: null,
    backlogWeekStart: null,
    plannedStartMinutes: null,
    plannedMinutes: 30,
    completed: false,
    parentTaskId: null,
    hasChecklist: false,
    recurring: false,
    calendarEvent: false,
    ...values
  };
}

const order = (rows: readonly ChecklistRuleItem[]) => rows.map(({ id }) => id);

describe("checklist anchors (LF-39)", () => {
  it("prefers the predecessor, then the successor, then the original edge, then the end", () => {
    expect(checklistAnchorIndex(items, { afterTaskId: "b", beforeTaskId: "a" })).toBe(2);
    expect(checklistAnchorIndex(items, { afterTaskId: "gone", beforeTaskId: "c" })).toBe(3);
    expect(checklistAnchorIndex(items, { afterTaskId: null, beforeTaskId: "gone" })).toBe(0);
    expect(checklistAnchorIndex(items, { afterTaskId: "gone", beforeTaskId: "gone" })).toBe(4);
    expect(checklistAnchorIndex(items, { afterTaskId: null, beforeTaskId: null })).toBe(4);
    expect(checklistAnchorIndex([], { afterTaskId: null, beforeTaskId: "a" })).toBe(0);
  });

  it("reads an anchor back from the neighbours at an index", () => {
    expect(checklistAnchorAt(items, 0)).toEqual({ afterTaskId: null, beforeTaskId: "a" });
    expect(checklistAnchorAt(items, 2)).toEqual({ afterTaskId: "b", beforeTaskId: null });
    expect(checklistAnchorAt(items, 4)).toEqual({ afterTaskId: "c", beforeTaskId: null });
  });
});

describe("checklist commands", () => {
  it("adds linked items at the anchor, appending by default", () => {
    const added = [
      { itemId: "new-1", taskId: "x", title: "First" },
      { itemId: "new-2", taskId: "y", title: "Second" }
    ];
    expect(
      order(addChecklistItems(items, added, { afterTaskId: null, beforeTaskId: null }))
    ).toEqual(["item-a", "item-b", "legacy", "item-c", "new-1", "new-2"]);
    const between = addChecklistItems(items, added, { afterTaskId: "a", beforeTaskId: "b" });
    expect(order(between)).toEqual(["item-a", "new-1", "new-2", "item-b", "legacy", "item-c"]);
    expect(between[1]).toEqual({
      id: "new-1",
      taskId: "x",
      title: "First",
      completed: false,
      version: 1
    });
  });

  it("refuses a child or recurring parent and more than 100 items", () => {
    expect(checklistAddViolation(task(), 98, 2)).toBeNull();
    expect(checklistAddViolation(task(), 99, 2)).toBe("item-limit");
    expect(checklistAddViolation(task({ parentTaskId: "p" }), 0, 1)).toBe("nested-parent");
    expect(checklistAddViolation(task({ recurring: true }), 0, 1)).toBe("recurring-parent");
  });

  it("reorders a linked child to its anchor and advances its version", () => {
    const moved = reorderChecklistItem(items, "c", { afterTaskId: null, beforeTaskId: "a" });
    expect(order(moved!)).toEqual(["item-c", "item-a", "item-b", "legacy"]);
    expect(moved![0]!.version).toBe(2);
    expect(
      order(reorderChecklistItem(items, "a", { afterTaskId: "c", beforeTaskId: null })!)
    ).toEqual(["item-b", "legacy", "item-c", "item-a"]);
    // The moving item is never its own anchor.
    expect(
      order(reorderChecklistItem(items, "b", { afterTaskId: "b", beforeTaskId: "c" })!)
    ).toEqual(["item-a", "legacy", "item-b", "item-c"]);
    expect(reorderChecklistItem(items, "missing", { afterTaskId: null, beforeTaskId: null })).toBe(
      null
    );
  });

  it("removes a linked child and remembers its neighbours for Undo", () => {
    const removal = removeChecklistItem(items, "b")!;
    expect(order(removal.items)).toEqual(["item-a", "legacy", "item-c"]);
    expect(removal.removed.id).toBe("item-b");
    expect(removal.anchor).toEqual({ afterTaskId: "a", beforeTaskId: null });
    expect(removeChecklistItem(items, "missing")).toBeNull();

    const restored = restoreChecklistItem(removal.items, removal.removed, removal.anchor);
    expect(order(restored)).toEqual(order(items));
    // The predecessor is gone: it goes before the successor.
    expect(
      order(restoreChecklistItem([item("c")], item("b"), { afterTaskId: "a", beforeTaskId: "c" }))
    ).toEqual(["item-b", "item-c"]);
  });

  it("projects progress as the server does", () => {
    expect(checklistProgressOf([])).toBeNull();
    expect(checklistProgressOf([{ completed: true }, { completed: false }])).toEqual({
      completed: 1,
      total: 2
    });
  });

  it("cascades a parent's List to every child in another List", () => {
    const children = [task({ id: "a", listId: "old" }), task({ id: "b", listId: "new" })];
    expect(checklistListCascade("new", children).map(({ id }) => id)).toEqual(["a"]);
    expect(checklistListCascade(null, children).map(({ id }) => id)).toEqual(["a", "b"]);
  });
});

describe("group as checklist", () => {
  it("refuses a child, a checklist parent, and a recurring source in that order", () => {
    expect(groupSourceViolation(task())).toBeNull();
    expect(
      groupSourceViolation(task({ parentTaskId: "p", hasChecklist: true, recurring: true }))
    ).toBe("nested-source");
    expect(groupSourceViolation(task({ hasChecklist: true, recurring: true }))).toBe(
      "source-has-checklist"
    );
    expect(groupSourceViolation(task({ recurring: true }))).toBe("recurring-source");
  });

  it("moves a shared placement and List to the parent", () => {
    const sources = [
      task({ id: "a", listId: "l", plannedDate: "2026-12-07" }),
      task({ id: "b", listId: "l", plannedDate: "2026-12-07" })
    ];
    expect(planChecklistGroup(sources)).toEqual({
      placement: { plannedDate: "2026-12-07", backlogWeekStart: null },
      listId: "l",
      sharesList: true
    });
  });

  it("leaves the parent unplaced and in no List when sources differ", () => {
    const sources = [
      task({ id: "a", listId: "l", plannedDate: "2026-12-07" }),
      task({ id: "b", listId: "m", backlogWeekStart: "2026-12-07" })
    ];
    const plan = planChecklistGroup(sources);
    expect(plan).toEqual({ placement: null, listId: null, sharesList: false });
    expect(groupedSourceFields("parent", plan)).toEqual({
      parentTaskId: "parent",
      listId: null,
      plannedDate: null,
      backlogWeekStart: null,
      plannedStartMinutes: null
    });
    // Shared unplaced sources share the null placement.
    expect(planChecklistGroup([task(), task()]).placement).toEqual({
      plannedDate: null,
      backlogWeekStart: null
    });
  });

  it("reports every expected field a source no longer matches", () => {
    const expected = { listId: "l", plannedDate: "2026-12-07", backlogWeekStart: null };
    expect(groupSourceChanges(task({ listId: "l", plannedDate: "2026-12-07" }), expected)).toEqual(
      []
    );
    expect(
      groupSourceChanges(
        task({
          listId: "m",
          plannedDate: null,
          parentTaskId: "p",
          hasChecklist: true,
          recurring: true
        }),
        expected
      )
    ).toEqual(["listId", "placement", "parentTaskId", "checklist", "recurrence"]);
  });
});

describe("split duration", () => {
  it("refuses in the server's order", () => {
    expect(splitSourceViolation(task())).toBeNull();
    expect(
      splitSourceViolation(
        task({
          completed: true,
          plannedMinutes: null,
          calendarEvent: true,
          recurring: true,
          parentTaskId: "p"
        })
      )
    ).toBe("split-completed");
    expect(splitSourceViolation(task({ plannedMinutes: null, calendarEvent: true }))).toBe(
      "split-without-duration"
    );
    expect(splitSourceViolation(task({ calendarEvent: true, recurring: true }))).toBe(
      "split-calendar-event"
    );
    expect(splitSourceViolation(task({ recurring: true, parentTaskId: "p" }))).toBe(
      "split-recurring"
    );
    expect(splitSourceViolation(task({ parentTaskId: "p" }))).toBe("split-checklist-task");
  });

  it("starts the new task right after the remaining time while it stays inside the day", () => {
    expect(splitCreatedStartMinutes(null, 30)).toBeNull();
    expect(splitCreatedStartMinutes(600, 30)).toBe(630);
    expect(splitCreatedStartMinutes(1400, 39)).toBe(1439);
    expect(splitCreatedStartMinutes(1400, 40)).toBeNull();
  });
});
