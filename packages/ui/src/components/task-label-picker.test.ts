import { describe, expect, it } from "vitest";

import { taskLabelIdsForList, type TaskLabelOption } from "./task-label-picker";

const labels: TaskLabelOption[] = [
  { id: "global", name: "Global", version: 1 },
  { id: "planning", name: "Planning", version: 1, listId: "list-planning" },
  { id: "personal", name: "Personal", version: 1, listId: "list-personal" }
];

describe("task label scope changes", () => {
  it("keeps global and newly applicable List labels", () => {
    expect(
      taskLabelIdsForList(labels, ["global", "planning", "personal"], "list-planning")
    ).toEqual(["global", "planning"]);
  });

  it("removes known List labels when returning to no List", () => {
    expect(taskLabelIdsForList(labels, ["global", "planning"], null)).toEqual(["global"]);
  });

  it("preserves a not-yet-hydrated label until its scope is known", () => {
    expect(taskLabelIdsForList(labels, ["global", "pending-metadata"], "list-planning")).toEqual([
      "global",
      "pending-metadata"
    ]);
  });
});
