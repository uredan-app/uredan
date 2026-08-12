import { describe, expect, it } from "vitest";

import { sharedTaskListId } from "./task-label-context";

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
