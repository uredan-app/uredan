import { describe, expect, it } from "vitest";

import { sharedTaskListId, taskLabelSelectionState } from "./task-label-context";

describe("task context label scope", () => {
  it("returns the List shared by every selected task", () => {
    expect(sharedTaskListId([{ listId: "list-a" }, { listId: "list-a" }])).toBe("list-a");
  });

  it("keeps List-scoped labels out of mixed-List selections", () => {
    expect(sharedTaskListId([{ listId: "list-a" }, { listId: "list-b" }])).toBeNull();
  });

  it("keeps List-scoped labels out of no-List selections", () => {
    expect(sharedTaskListId([{ listId: null }, { listId: null }])).toBeNull();
  });
});

describe("task context label assignment state", () => {
  const labelId = "label-a";

  it("returns none when no selected task has the label", () => {
    expect(taskLabelSelectionState([{ labelIds: [] }, { labelIds: ["label-b"] }], labelId)).toBe(
      "none"
    );
  });

  it("returns mixed when only some selected tasks have the label", () => {
    expect(taskLabelSelectionState([{ labelIds: [labelId] }, { labelIds: [] }], labelId)).toBe(
      "mixed"
    );
  });

  it("returns all when every selected task has the label", () => {
    expect(
      taskLabelSelectionState([{ labelIds: [labelId] }, { labelIds: [labelId] }], labelId)
    ).toBe("all");
  });
});
