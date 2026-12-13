import { describe, expect, it } from "vitest";

import {
  ANCHORED_ORDER_STEP,
  anchoredIndex,
  labelAlreadyAt,
  labelMoveSortKeys,
  labelSortOrder,
  listSortOrder,
  provisionalListSortKey,
  type OrderedLabel
} from "./anchored-order";

/**
 * The device's copy of the server's anchored ordering (`packages/db/src/repositories/
 * anchored-order.ts` and the label repository's move), which the app cannot import.
 */

function labels(...keys: (number | null)[]): OrderedLabel[] {
  return keys.map((sortKey, index) => ({
    id: `label-${index}`,
    sortKey,
    normalizedName: `name ${index}`
  }));
}

describe("anchoredIndex", () => {
  const siblings = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("places after afterId, else before beforeId, else the start or the end", () => {
    expect(anchoredIndex(siblings, { afterId: "a", beforeId: "b" })).toBe(1);
    expect(anchoredIndex(siblings, { afterId: "gone", beforeId: "c" })).toBe(2);
    expect(anchoredIndex(siblings, { afterId: null, beforeId: "gone" })).toBe(0);
    expect(anchoredIndex(siblings, { afterId: "gone", beforeId: "gone" })).toBe(3);
    expect(anchoredIndex(siblings, { afterId: null, beforeId: null })).toBe(3);
  });
});

describe("List order", () => {
  it("keeps the List commands' fractional provisional key", () => {
    expect(provisionalListSortKey(undefined, undefined)).toBe(ANCHORED_ORDER_STEP);
    expect(provisionalListSortKey(undefined, 1024)).toBe(0);
    expect(provisionalListSortKey(1024, undefined)).toBe(2048);
    expect(provisionalListSortKey(1024, 1025)).toBe(1024.5);
  });

  it("orders by key, then creation, then ID", () => {
    const list = (id: string, sortKey: number, createdAt: string) => ({ id, sortKey, createdAt });
    const sorted = [
      list("c", 2, "2026-01-01T00:00:00.000Z"),
      list("b", 1, "2026-01-02T00:00:00.000Z"),
      list("a", 1, "2026-01-02T00:00:00.000Z"),
      list("d", 1, "2026-01-01T00:00:00.000Z")
    ].sort(listSortOrder);
    expect(sorted.map(({ id }) => id)).toEqual(["d", "a", "b", "c"]);
  });
});

describe("label order", () => {
  it("sorts keyed labels first by key, then by normalized name, then by ID", () => {
    const sorted = [
      { id: "z", sortKey: null, normalizedName: "apple" },
      { id: "y", sortKey: 2048, normalizedName: "zebra" },
      { id: "x", sortKey: null, normalizedName: "apple" },
      { id: "w", sortKey: 1024, normalizedName: "mango" },
      { id: "v", sortKey: null, normalizedName: "banana" }
    ].sort(labelSortOrder);
    expect(sorted.map(({ id }) => id)).toEqual(["w", "y", "x", "z", "v"]);
  });

  it("takes the integer midpoint when every sibling has a key and one fits", () => {
    expect([...labelMoveSortKeys(labels(1024, 2048), "moved", 1)]).toEqual([["moved", 1536]]);
    expect([...labelMoveSortKeys(labels(1024, 2047), "moved", 1)]).toEqual([["moved", 1535]]);
  });

  it("keys the edges one step out, and an empty scope at the first step", () => {
    expect([...labelMoveSortKeys(labels(1024, 2048), "moved", 0)]).toEqual([["moved", 0]]);
    expect([...labelMoveSortKeys(labels(1024, 2048), "moved", 2)]).toEqual([["moved", 3072]]);
    expect([...labelMoveSortKeys([], "moved", 0)]).toEqual([["moved", ANCHORED_ORDER_STEP]]);
  });

  it("renumbers the scope when no integer fits between the neighbours", () => {
    expect([...labelMoveSortKeys(labels(1024, 1025), "moved", 1)]).toEqual([
      ["label-0", 1024],
      ["moved", 2048],
      ["label-1", 3072]
    ]);
  });

  it("renumbers the scope when a sibling has no key", () => {
    expect([...labelMoveSortKeys(labels(1024, null, null), "moved", 0)]).toEqual([
      ["moved", 1024],
      ["label-0", 2048],
      ["label-1", 3072],
      ["label-2", 4096]
    ]);
  });

  it("leaves an active label already at the index where it is, and moves an archived one", () => {
    const siblings = labels(1024, 3072);
    const label = { id: "moved", sortKey: 2048, normalizedName: "moved", archived: false };
    expect(labelAlreadyAt(label, siblings, 1)).toBe(true);
    expect(labelAlreadyAt(label, siblings, 0)).toBe(false);
    expect(labelAlreadyAt({ ...label, archived: true }, siblings, 1)).toBe(false);
  });
});
