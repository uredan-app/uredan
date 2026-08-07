import { describe, expect, it } from "vitest";

import { taskCardInsertionIndex } from "./task-card-insertion";

describe("taskCardInsertionIndex", () => {
  it("selects the boundary before a card from its upper half", () => {
    expect(
      taskCardInsertionIndex({
        pointerY: 119,
        cardTop: 100,
        cardHeight: 40,
        cardIndex: 3
      })
    ).toBe(3);
  });

  it("selects the boundary after a card from its midpoint and lower half", () => {
    expect(
      taskCardInsertionIndex({
        pointerY: 120,
        cardTop: 100,
        cardHeight: 40,
        cardIndex: 3
      })
    ).toBe(4);
    expect(
      taskCardInsertionIndex({
        pointerY: 139,
        cardTop: 100,
        cardHeight: 40,
        cardIndex: 3
      })
    ).toBe(4);
  });

  it("uses the measured midpoint for multiline cards", () => {
    expect(
      taskCardInsertionIndex({
        pointerY: 159,
        cardTop: 100,
        cardHeight: 120,
        cardIndex: 1
      })
    ).toBe(1);
    expect(
      taskCardInsertionIndex({
        pointerY: 160,
        cardTop: 100,
        cardHeight: 120,
        cardIndex: 1
      })
    ).toBe(2);
  });
});
