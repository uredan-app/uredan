import { describe, expect, it } from "vitest";

import { resolveBackgroundRefreshFocusTarget } from "./background-refresh-focus";

describe("background refresh focus fallback", () => {
  const snapshot = {
    itemId: "second",
    orderedItemIds: ["first", "second", "third", "fourth"]
  };

  it("keeps the same item when its keyed row remains", () => {
    expect(resolveBackgroundRefreshFocusTarget(snapshot, ["first", "second", "third"])).toBe(
      "second"
    );
  });

  it("prefers the next surviving row, then the previous row", () => {
    expect(resolveBackgroundRefreshFocusTarget(snapshot, ["first", "third", "fourth"])).toBe(
      "third"
    );
    expect(resolveBackgroundRefreshFocusTarget(snapshot, ["first"])).toBe("first");
  });

  it("returns no row when the surface should use its add control", () => {
    expect(resolveBackgroundRefreshFocusTarget(snapshot, [])).toBeNull();
  });

  it("does not treat the same task in another projection as the focused row", () => {
    expect(
      resolveBackgroundRefreshFocusTarget(
        {
          itemId: "today:task",
          orderedItemIds: ["today:previous", "today:task", "today:next"]
        },
        ["today:previous", "upcoming:task"]
      )
    ).toBe("today:previous");
  });
});
