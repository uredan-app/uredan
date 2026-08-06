import { describe, expect, it } from "vitest";

import { changeTaskSelection, selectionForContextMenu } from "./task-selection";

const visible = ["one", "two", "three", "four"];

describe("task selection", () => {
  it("toggles non-adjacent tasks with the platform modifier", () => {
    const first = changeTaskSelection(new Set(), "one", visible, null, { metaKey: true });
    const second = changeTaskSelection(first.selectedIds, "three", visible, first.anchorId, {
      ctrlKey: true
    });

    expect([...second.selectedIds]).toEqual(["one", "three"]);
  });

  it("selects a visible range from the last anchor", () => {
    const selection = changeTaskSelection(new Set(["one"]), "three", visible, "one", {
      shiftKey: true
    });

    expect([...selection.selectedIds]).toEqual(["one", "two", "three"]);
    expect(selection.anchorId).toBe("one");
  });

  it("adds a shifted range when a platform modifier is also held", () => {
    const selection = changeTaskSelection(new Set(["four"]), "three", visible, "one", {
      shiftKey: true,
      metaKey: true
    });

    expect([...selection.selectedIds]).toEqual(["four", "one", "two", "three"]);
  });

  it("keeps an existing group when its task opens a context menu", () => {
    const selection = selectionForContextMenu(new Set(["one", "three"]), "three");
    expect([...selection.selectedIds]).toEqual(["one", "three"]);
  });

  it("replaces the group when an unselected task opens a context menu", () => {
    const selection = selectionForContextMenu(new Set(["one", "three"]), "two");
    expect([...selection.selectedIds]).toEqual(["two"]);
  });
});
