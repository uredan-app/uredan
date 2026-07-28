import { describe, expect, it } from "vitest";

import {
  comparePositionKeys,
  formatPositionKey,
  positionKeyBetween,
  positionKeyFromLegacySortKey
} from "./planner-position";

describe("planner position keys", () => {
  it("formats lexicographically sortable fixed-width keys", () => {
    const first = formatPositionKey(1n);
    const second = formatPositionKey(2n);

    expect(first).toHaveLength(40);
    expect(comparePositionKeys(first, second)).toBeLessThan(0);
  });

  it("creates a key between two existing positions", () => {
    const previous = formatPositionKey(100n);
    const next = formatPositionKey(200n);
    const between = positionKeyBetween(previous, next);

    expect(between).not.toBeNull();
    expect(comparePositionKeys(previous, between!)).toBeLessThan(0);
    expect(comparePositionKeys(between!, next)).toBeLessThan(0);
  });

  it("supports beginning and end insertions", () => {
    const middle = formatPositionKey(100n);

    expect(comparePositionKeys(positionKeyBetween(null, middle)!, middle)).toBeLessThan(0);
    expect(comparePositionKeys(positionKeyBetween(middle, null)!, middle)).toBeGreaterThan(0);
  });

  it("keeps appends on the legacy numeric ordering scale", () => {
    const first = positionKeyFromLegacySortKey(1024);
    expect(positionKeyBetween(first, null)).toBe(positionKeyFromLegacySortKey(2048));
  });

  it("signals when adjacent positions need compaction", () => {
    expect(positionKeyBetween(formatPositionKey(100n), formatPositionKey(101n))).toBeNull();
  });

  it("maps legacy numeric keys deterministically", () => {
    expect(positionKeyFromLegacySortKey(1024)).toBe("0000000000000000000000001024000000000000");
    expect(positionKeyBetween(null, positionKeyFromLegacySortKey(0))).not.toBeNull();
    expect(positionKeyFromLegacySortKey(-2) < positionKeyFromLegacySortKey(-1)).toBe(true);
  });
});
