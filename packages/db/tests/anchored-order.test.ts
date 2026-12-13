import { describe, expect, it } from "vitest";

import {
  alreadyAtIndex,
  anchoredIndex,
  anchoredSortKeys,
  renumberedSortKeys,
  sortKeyAt
} from "../src/repositories/anchored-order";

const siblings = [
  { id: "a", sortKey: 1024 },
  { id: "b", sortKey: 2048 },
  { id: "c", sortKey: 3072 }
];

describe("anchored order (ADR 0055, LF-39)", () => {
  it("places after the sibling it follows, even when its successor moved", () => {
    expect(anchoredIndex(siblings, { afterId: "a", beforeId: "b" })).toBe(1);
    // The successor now precedes the predecessor: following `c` still wins.
    expect(anchoredIndex(siblings, { afterId: "c", beforeId: "a" })).toBe(3);
  });

  it("falls back to the other anchor, then to the named edge, then to the end", () => {
    expect(anchoredIndex(siblings, { afterId: "gone", beforeId: "c" })).toBe(2);
    expect(anchoredIndex(siblings, { afterId: null, beforeId: "gone" })).toBe(0);
    expect(anchoredIndex(siblings, { afterId: "gone", beforeId: null })).toBe(3);
    expect(anchoredIndex(siblings, { afterId: "gone", beforeId: "also-gone" })).toBe(3);
    expect(anchoredIndex(siblings, { afterId: null, beforeId: null })).toBe(3);
    expect(anchoredIndex([], { afterId: null, beforeId: null })).toBe(0);
  });

  it("takes the midpoint, or a step beyond an edge", () => {
    expect(sortKeyAt(siblings, 1)).toBe(1536);
    expect(sortKeyAt(siblings, 0)).toBe(0);
    expect(sortKeyAt(siblings, 3)).toBe(4096);
    expect(sortKeyAt([], 0)).toBe(1024);
  });

  it("reports an exhausted gap, and integer keys take integer midpoints", () => {
    expect(sortKeyAt([{ sortKey: 5 }, { sortKey: 5 }], 1)).toBeNull();
    expect(sortKeyAt([{ sortKey: 1 }, { sortKey: 1 + 1e-9 }], 1)).toBeNull();
    expect(sortKeyAt([{ sortKey: 4 }, { sortKey: 5 }], 1, { integer: true })).toBeNull();
    expect(sortKeyAt([{ sortKey: 4 }, { sortKey: 7 }], 1, { integer: true })).toBe(5);
  });

  it("renumbers the sibling set with the entity inserted when no key fits", () => {
    const crowded = [
      { id: "a", sortKey: 1 },
      { id: "b", sortKey: 1 }
    ];
    expect([...anchoredSortKeys(crowded, "x", 1)]).toEqual([
      ["a", 1024],
      ["x", 2048],
      ["b", 3072]
    ]);
    expect([...anchoredSortKeys(siblings, "x", 1)]).toEqual([["x", 1536]]);
    expect([...renumberedSortKeys(["p", "q"])]).toEqual([
      ["p", 1024],
      ["q", 2048]
    ]);
  });

  it("recognizes a move to where the entity already is", () => {
    expect(alreadyAtIndex(siblings, 1, 1500)).toBe(true);
    expect(alreadyAtIndex(siblings, 1, 2048)).toBe(false);
    expect(alreadyAtIndex(siblings, 3, 9000)).toBe(true);
    expect(alreadyAtIndex([], 0, 1)).toBe(true);
  });
});
