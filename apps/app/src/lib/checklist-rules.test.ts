import { describe, expect, it } from "vitest";

import {
  addChecklistItems,
  CHECKLIST_RULE_MESSAGES,
  checklistAddViolation,
  checklistAnchorAt,
  checklistAnchorIndex,
  checklistChildFields,
  checklistChildListChangeViolation,
  checklistChildListId,
  checklistListCascade,
  checklistPosition,
  checklistProgressOf,
  checklistRestoreChildChanged,
  checklistRuleTask,
  groupChecklistItems,
  groupParentPosition,
  groupSourceChanges,
  groupSourceViolation,
  groupedSourceFields,
  legacySortKeyOf,
  newChecklistAdditions,
  planChecklistGroup,
  removeChecklistItem,
  reorderChecklistItem,
  restoreChecklistItem,
  splitCreatedPosition,
  splitCreatedStartMinutes,
  splitSourceViolation,
  topOrganizationSortKey,
  topPositionKey,
  type ChecklistRuleItem,
  type ChecklistRuleTask
} from "./checklist-rules";
import { comparePositionKeys, positionKeyFromLegacySortKey } from "./planner-position";
import type { SyncTask } from "./planner-sync-protocol";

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

const order = (rows: readonly { id: string }[]) => rows.map(({ id }) => id);
const anchor = (afterItemId: string | null, beforeItemId: string | null) => ({
  afterItemId,
  beforeItemId
});
const key = (sortKey: number) => positionKeyFromLegacySortKey(sortKey);

describe("checklist anchors (LF-39)", () => {
  it("prefers the predecessor, then the successor, then the original edge, then the end", () => {
    expect(checklistAnchorIndex(items, anchor("item-b", "item-a"))).toBe(2);
    expect(checklistAnchorIndex(items, anchor("gone", "item-c"))).toBe(3);
    expect(checklistAnchorIndex(items, anchor(null, "gone"))).toBe(0);
    expect(checklistAnchorIndex(items, anchor("gone", "gone"))).toBe(4);
    expect(checklistAnchorIndex(items, anchor(null, null))).toBe(4);
    expect(checklistAnchorIndex([], anchor(null, "item-a"))).toBe(0);
  });

  it("anchors on legacy title-only rows by their item ID", () => {
    expect(checklistAnchorIndex(items, anchor("legacy", null))).toBe(3);
    expect(checklistAnchorIndex(items, anchor(null, "legacy"))).toBe(2);
    expect(checklistAnchorAt(items, 2)).toEqual(anchor("item-b", "legacy"));
    expect(checklistAnchorAt([item(null, "legacy"), item("a")], 0)).toEqual(anchor(null, "legacy"));
  });

  it("reads an anchor back from the neighbours at every index", () => {
    expect(checklistAnchorAt(items, 0)).toEqual(anchor(null, "item-a"));
    expect(checklistAnchorAt(items, 4)).toEqual(anchor("item-c", null));
    for (let index = 0; index <= items.length; index += 1) {
      expect(checklistAnchorIndex(items, checklistAnchorAt(items, index))).toBe(index);
    }
  });
});

describe("checklist commands", () => {
  const added = [
    { itemId: "new-1", taskId: "x", title: "First" },
    { itemId: "new-2", taskId: "y", title: "Second" }
  ];

  it("adds open linked items at the anchor, appending by default", () => {
    expect(order(addChecklistItems(items, added, anchor(null, null)))).toEqual([
      "item-a",
      "item-b",
      "legacy",
      "item-c",
      "new-1",
      "new-2"
    ]);
    const between = addChecklistItems(items, added, anchor("item-b", "legacy"));
    expect(order(between)).toEqual(["item-a", "item-b", "new-1", "new-2", "legacy", "item-c"]);
    expect(between[2]).toEqual({
      id: "new-1",
      taskId: "x",
      title: "First",
      completed: false,
      version: 1
    });
  });

  it("trims titles as the server stores them", () => {
    const [padded] = addChecklistItems(
      [],
      [{ itemId: "i", taskId: "t", title: "  Padded \n" }],
      anchor(null, null)
    );
    expect(padded!.title).toBe("Padded");
  });

  it("refuses a title that is empty after trimming, before any other rule", () => {
    const blank = [
      { itemId: "n1", taskId: "t1", title: "Pack" },
      { itemId: "n2", taskId: "t2", title: " \t\n " }
    ];
    expect(checklistAddViolation(task(), [], blank)).toBe("empty-title");
    expect(checklistAddViolation(task(), [], [{ itemId: "n", taskId: "t", title: "" }])).toBe(
      "empty-title"
    );
    // The server's input schema refuses it before reading the parent or its items.
    expect(checklistAddViolation(task({ recurring: true }), [], blank)).toBe("empty-title");
    expect(CHECKLIST_RULE_MESSAGES["empty-title"]).toBe("Enter a task title.");
  });

  it("skips additions it already holds, so a replayed add changes nothing", () => {
    const once = addChecklistItems(items, added, anchor("item-a", "item-b"));
    expect(addChecklistItems(once, added, anchor("item-a", "item-b"))).toEqual(once);
    expect(newChecklistAdditions(once, added)).toEqual([]);
    // A partly applied add creates only what is missing.
    const partial = addChecklistItems(items, added.slice(0, 1), anchor(null, null));
    expect(newChecklistAdditions(partial, added)).toEqual(added.slice(1));
    expect(order(addChecklistItems(partial, added, anchor(null, null))).slice(-2)).toEqual([
      "new-1",
      "new-2"
    ]);
  });

  it("refuses a child or recurring parent, a reused ID, and more than 100 items", () => {
    const one = [{ itemId: "n", taskId: "t", title: "New" }];
    const ninetyNine = Array.from({ length: 99 }, (_, index) => item(`t${index}`));
    expect(checklistAddViolation(task(), ninetyNine, one)).toBeNull();
    expect(checklistAddViolation(task(), [...ninetyNine, item("full")], one)).toBe("item-limit");
    // A replay costs nothing against the limit.
    const hundred = addChecklistItems(ninetyNine, one, anchor(null, null));
    expect(checklistAddViolation(task(), hundred, one)).toBeNull();
    expect(checklistAddViolation(task({ parentTaskId: "p" }), [], one)).toBe("nested-parent");
    expect(checklistAddViolation(task({ recurring: true }), [], one)).toBe("recurring-parent");
    // The parent is checked first, then IDs, then the limit.
    expect(
      checklistAddViolation(task({ recurring: true }), [...ninetyNine, item("full")], one)
    ).toBe("recurring-parent");
    expect(
      checklistAddViolation(task(), items, [{ itemId: "item-a", taskId: "other", title: "A" }])
    ).toBe("item-id-in-use");
    expect(
      checklistAddViolation(task(), items, [{ itemId: "fresh", taskId: "a", title: "A" }])
    ).toBe("item-id-in-use");
    expect(
      checklistAddViolation(
        task(),
        [],
        [
          { itemId: "same", taskId: "x", title: "X" },
          { itemId: "same", taskId: "y", title: "Y" }
        ]
      )
    ).toBe("item-id-in-use");
    expect(
      checklistAddViolation(
        task(),
        [],
        [
          { itemId: "one", taskId: "x", title: "X" },
          { itemId: "two", taskId: "x", title: "X" }
        ]
      )
    ).toBe("item-id-in-use");
  });

  it("reorders a linked child to its anchor and advances its version", () => {
    const moved = reorderChecklistItem(items, "c", anchor(null, "item-a"));
    expect(order(moved!)).toEqual(["item-c", "item-a", "item-b", "legacy"]);
    expect(moved![0]!.version).toBe(2);
    expect(order(reorderChecklistItem(items, "a", anchor("item-c", null))!)).toEqual([
      "item-b",
      "legacy",
      "item-c",
      "item-a"
    ]);
    // Next to a legacy row.
    expect(order(reorderChecklistItem(items, "c", anchor(null, "legacy"))!)).toEqual([
      "item-a",
      "item-b",
      "item-c",
      "legacy"
    ]);
    // The moving item is never its own anchor.
    expect(order(reorderChecklistItem(items, "b", anchor("item-b", "item-c"))!)).toEqual([
      "item-a",
      "legacy",
      "item-b",
      "item-c"
    ]);
    expect(reorderChecklistItem(items, "missing", anchor(null, null))).toBeNull();
  });

  it("removes a linked child and restores it between its neighbours at the next version", () => {
    const removal = removeChecklistItem(items, "b")!;
    expect(order(removal.items)).toEqual(["item-a", "legacy", "item-c"]);
    expect(removal.removed).toEqual(item("b"));
    expect(removal.anchor).toEqual(anchor("item-a", "legacy"));
    expect(removeChecklistItem(items, "missing")).toBeNull();

    const restored = restoreChecklistItem(removal.items, removal.removed, removal.anchor);
    expect(order(restored)).toEqual(order(items));
    expect(restored[1]).toEqual({ ...item("b"), version: 2 });
    // The predecessor is gone: it goes before the successor.
    expect(order(restoreChecklistItem([item("c")], item("b"), anchor("item-a", "item-c")))).toEqual(
      ["item-b", "item-c"]
    );
  });

  it("restores once: a replay, or a child linked again, changes nothing", () => {
    const removal = removeChecklistItem(items, "b")!;
    const once = restoreChecklistItem(removal.items, removal.removed, removal.anchor);
    expect(restoreChecklistItem(once, removal.removed, removal.anchor)).toEqual(once);
    const relinked = [...removal.items, item("b", "other-item")];
    expect(restoreChecklistItem(relinked, removal.removed, removal.anchor)).toEqual(relinked);
  });

  it("refuses to restore a child that joined another checklist or owns items since", () => {
    expect(checklistRestoreChildChanged({ parentTaskId: null, hasChecklist: false })).toBe(false);
    expect(checklistRestoreChildChanged({ parentTaskId: "other", hasChecklist: false })).toBe(true);
    expect(checklistRestoreChildChanged({ parentTaskId: null, hasChecklist: true })).toBe(true);
  });

  it("keeps every child in its parent's current List", () => {
    expect(checklistChildListId(task({ listId: "l" }))).toBe("l");
    expect(checklistChildFields(task({ listId: "l" })).listId).toBe("l");
    expect(checklistChildListChangeViolation(task())).toBeNull();
    expect(checklistChildListChangeViolation(task({ parentTaskId: "p" }))).toBe(
      "child-list-change"
    );
  });

  it("projects progress as the server does", () => {
    expect(checklistProgressOf([])).toBeNull();
    expect(checklistProgressOf([{ completed: true }, { completed: false }])).toEqual({
      completed: 1,
      total: 2
    });
  });

  it("cascades a parent's List to every child in checklist order, even one already there", () => {
    const children = [task({ id: "b", listId: "new" }), task({ id: "a", listId: "old" })];
    expect(checklistListCascade("new", children).map(({ id, listId }) => ({ id, listId }))).toEqual(
      [
        { id: "b", listId: "new" },
        { id: "a", listId: "new" }
      ]
    );
    expect(checklistListCascade(null, children).map(({ listId }) => listId)).toEqual([null, null]);
  });
});

describe("positions", () => {
  it("reads a synchronized task's position, falling back to its legacy sort key", () => {
    const synced = { id: "t", positionKey: key(2048), organizationSortKey: null } as SyncTask;
    expect(legacySortKeyOf(key(2048.5))).toBe(2048.5);
    expect(checklistPosition(synced)).toEqual({
      id: "t",
      positionKey: key(2048),
      organizationSortKey: 2048
    });
    expect(checklistPosition({ ...synced, organizationSortKey: 7 }).organizationSortKey).toBe(7);
  });

  it("puts a new task at the top as the replica's create and the server do", () => {
    expect(topPositionKey([])).toBe(key(1024));
    const top = topPositionKey([{ positionKey: key(1024) }]);
    expect(comparePositionKeys(top, key(1024))).toBe(-1);
    expect(topPositionKey([{ positionKey: "0".repeat(40) }])).toBe("0".repeat(40));
    expect(topOrganizationSortKey([])).toBe(1024);
    expect(topOrganizationSortKey([{ organizationSortKey: 512 }])).toBe(-512);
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

  it("takes two to one hundred sources", () => {
    expect(() => planChecklistGroup([task()])).toThrow(RangeError);
    expect(() => planChecklistGroup(Array.from({ length: 101 }, () => task()))).toThrow(RangeError);
    expect(planChecklistGroup(Array.from({ length: 100 }, () => task())).sharesList).toBe(true);
  });

  it("moves a shared placement and List to the parent at the first source's position", () => {
    const sources = [
      task({ id: "a", listId: "l", plannedDate: "2026-12-07" }),
      task({ id: "b", listId: "l", plannedDate: "2026-12-07" })
    ];
    const plan = planChecklistGroup(sources);
    expect(plan).toEqual({
      placement: { plannedDate: "2026-12-07", backlogWeekStart: null },
      listId: "l",
      sharesList: true
    });
    expect(
      groupParentPosition(
        { positionKey: key(3000.25), organizationSortKey: 77 },
        plan,
        [{ positionKey: key(5) }],
        [{ organizationSortKey: 5 }]
      )
    ).toEqual({ positionKey: key(3000.25), organizationSortKey: 77 });
  });

  it("leaves the parent unplaced in no List at the top when sources differ", () => {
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
    const unplaced = [{ positionKey: key(4096) }];
    const braindump = [{ organizationSortKey: 2048 }];
    expect(
      groupParentPosition(
        { positionKey: key(1), organizationSortKey: 1 },
        plan,
        unplaced,
        braindump
      )
    ).toEqual({ positionKey: topPositionKey(unplaced), organizationSortKey: 1024 });
    // Shared unplaced sources share the null placement.
    expect(planChecklistGroup([task(), task()]).placement).toEqual({
      plannedDate: null,
      backlogWeekStart: null
    });
  });

  it("gives each source an item carrying its title and completion", () => {
    const rows = groupChecklistItems(
      [task({ id: "done", title: "Done", completed: true }), task({ id: "open", title: "Open" })],
      ["i1", "i2"]
    );
    expect(rows).toEqual([
      { id: "i1", taskId: "done", title: "Done", completed: true, version: 1 },
      { id: "i2", taskId: "open", title: "Open", completed: false, version: 1 }
    ]);
    expect(checklistProgressOf(rows)).toEqual({ completed: 1, total: 2 });
    expect(() => groupChecklistItems([task()], [])).toThrow(RangeError);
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

  it("reads a calendar event from the synchronized origin", () => {
    const synced = {
      id: "t",
      title: "Event",
      listId: null,
      plannedDate: null,
      backlogWeekStart: null,
      plannedMinutes: 30,
      completedAt: null,
      origin: { kind: "google_calendar", externalHref: null }
    } as unknown as SyncTask;
    expect(checklistRuleTask(synced).calendarEvent).toBe(true);
    expect(checklistRuleTask({ ...synced, origin: null }).calendarEvent).toBe(false);
  });

  it("starts the new task right after the remaining time while it stays inside the day", () => {
    expect(splitCreatedStartMinutes(null, 30)).toBeNull();
    expect(splitCreatedStartMinutes(600, 30)).toBe(630);
    expect(splitCreatedStartMinutes(1400, 39)).toBe(1439);
    expect(splitCreatedStartMinutes(1400, 40)).toBeNull();
  });

  it("puts the copy directly after the source in Planner and List order", () => {
    const source = { id: "s", positionKey: key(1024), organizationSortKey: 2048 };
    const next = { id: "n", positionKey: key(1025), organizationSortKey: 3072 };
    const position = splitCreatedPosition(source, [source, next], [source, next]);
    expect(comparePositionKeys(source.positionKey, position.positionKey)).toBe(-1);
    expect(comparePositionKeys(position.positionKey, next.positionKey)).toBe(-1);
    expect(position.organizationSortKey).toBe(2560);
  });

  it("stays adjacent when the same source is split again", () => {
    const source = { id: "s", positionKey: key(1024), organizationSortKey: 1024 };
    const next = { id: "n", positionKey: key(2048), organizationSortKey: 2048 };
    const first = splitCreatedPosition(source, [source, next], [source, next]);
    const copy = { id: "c1", ...first };
    const second = splitCreatedPosition(source, [source, copy, next], [source, copy, next]);
    expect(comparePositionKeys(second.positionKey, first.positionKey)).toBe(-1);
    expect(comparePositionKeys(source.positionKey, second.positionKey)).toBe(-1);
    expect(second.organizationSortKey).toBeGreaterThan(source.organizationSortKey);
    expect(second.organizationSortKey).toBeLessThan(first.organizationSortKey);
  });

  it("appends after a last source and shares the key without a gap", () => {
    const source = { id: "s", positionKey: key(1024), organizationSortKey: 1024 };
    expect(splitCreatedPosition(source, [source], [source])).toEqual({
      positionKey: key(2048),
      organizationSortKey: 2048
    });
    const tight = { id: "n", positionKey: (BigInt(key(1024)) + 1n).toString().padStart(40, "0") };
    const tie = { id: "n", organizationSortKey: 1024 };
    expect(splitCreatedPosition(source, [source, tight], [source, tie])).toEqual({
      positionKey: source.positionKey,
      organizationSortKey: 1024
    });
  });
});
