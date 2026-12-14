import { describe, expect, it } from "vitest";

import { legacySortKeyFromPositionKey, positionKeyFromLegacySortKey } from "../src/position";
import { plannerSlotsForListMove } from "../src/repositories/task-lists";

function clean(sortKey: number) {
  return { sortKey, positionKey: positionKeyFromLegacySortKey(sortKey) };
}

/** A deep midpoint near sort key 20,000, where a double cannot hold every position key. */
function deep(offset: bigint) {
  const positionKey = (20_000n * 1_000_000_000_000n + offset).toString().padStart(40, "0");
  return { sortKey: legacySortKeyFromPositionKey(positionKey), positionKey };
}

describe("single-task List move Planner mirroring (ADR 0055, Track B step B5)", () => {
  it("re-slots only the List tasks on the moved task's day, in the List's new order", () => {
    // The List's new order after "third" moved to the start.
    const listOrder = [
      { id: "third", plannedDate: "2026-08-19", ...clean(3072) },
      { id: "first", plannedDate: "2026-08-19", ...clean(1024) },
      { id: "other-day", plannedDate: "2026-08-20", ...clean(512) },
      { id: "second", plannedDate: "2026-08-19", ...clean(2048) },
      { id: "unplanned", plannedDate: null, ...clean(5120) }
    ];

    expect(Object.fromEntries(plannerSlotsForListMove(listOrder, "third"))).toEqual({
      third: clean(1024),
      first: clean(2048),
      second: clean(3072)
    });
  });

  it("moves each position whole, keeping a deep midpoint's exact digits", () => {
    const [a, b, c] = [deep(1n), deep(3n), deep(6n)];
    // These keys do not survive a round trip through a double.
    for (const slot of [a, b, c]) {
      expect(positionKeyFromLegacySortKey(slot.sortKey)).not.toBe(slot.positionKey);
    }
    const listOrder = [
      { id: "c", plannedDate: "2026-08-19", ...c },
      { id: "a", plannedDate: "2026-08-19", ...a },
      { id: "b", plannedDate: "2026-08-19", ...b }
    ];

    expect(Object.fromEntries(plannerSlotsForListMove(listOrder, "c"))).toEqual({
      c: a,
      a: b,
      b: c
    });
  });

  it("orders positions as the server does, by sort key and then position key", () => {
    // Equal sort keys, told apart only by their position keys.
    const [low, high] = [deep(1n), deep(2n)];
    expect(low.sortKey).toBe(high.sortKey);
    const listOrder = [
      { id: "moved", plannedDate: "2026-08-19", ...high },
      { id: "other", plannedDate: "2026-08-19", ...low }
    ];
    expect(Object.fromEntries(plannerSlotsForListMove(listOrder, "moved"))).toEqual({
      moved: low,
      other: high
    });
  });

  it("gives a task with no position key the one sync reconciliation would", () => {
    const listOrder = [
      { id: "moved", plannedDate: "2026-08-19", sortKey: 2048, positionKey: null },
      { id: "other", plannedDate: "2026-08-19", sortKey: 1024, positionKey: null }
    ];
    expect(Object.fromEntries(plannerSlotsForListMove(listOrder, "moved"))).toEqual({
      moved: clean(1024),
      other: clean(2048)
    });
  });

  it("changes nothing when the day already follows the List's order", () => {
    const listOrder = [
      { id: "first", plannedDate: "2026-08-19", ...clean(100) },
      { id: "moved", plannedDate: "2026-08-19", ...clean(200) },
      { id: "second", plannedDate: "2026-08-19", ...clean(300) }
    ];
    expect(plannerSlotsForListMove(listOrder, "moved").size).toBe(0);
  });

  it("leaves the Planner alone for an unplanned task, and for a task not in the order", () => {
    const listOrder = [
      { id: "planned", plannedDate: "2026-08-19", ...clean(2048) },
      { id: "unplanned", plannedDate: null, ...clean(1024) },
      { id: "also-planned", plannedDate: "2026-08-19", ...clean(1024) }
    ];
    expect(plannerSlotsForListMove(listOrder, "unplanned").size).toBe(0);
    expect(plannerSlotsForListMove(listOrder, "missing").size).toBe(0);
  });
});
