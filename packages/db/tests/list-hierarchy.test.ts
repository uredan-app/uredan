import { describe, expect, it } from "vitest";

import {
  MAX_LIST_NESTING_DEPTH,
  applyListPlacement,
  assertListParentMove,
  descendantListIds,
  expandListIdsWithDescendants,
  listDepth,
  subtreeDepth,
  walkListHierarchy,
  wouldCreateListCycle
} from "../src/list-hierarchy";

const lists = [
  { id: "work", parentListId: null },
  { id: "clients", parentListId: "work" },
  { id: "acme", parentListId: "clients" },
  { id: "home", parentListId: null }
];

describe("List hierarchy helpers", () => {
  it("walks parents before their children and keeps sibling order", () => {
    expect(walkListHierarchy(lists).map(({ id }) => id)).toEqual([
      "work",
      "clients",
      "acme",
      "home"
    ]);
  });

  it("expands a parent to itself and every descendant", () => {
    expect(descendantListIds(lists, "work")).toEqual(["clients", "acme"]);
    expect(expandListIdsWithDescendants(lists, ["work", "home"])).toEqual([
      "work",
      "clients",
      "acme",
      "home"
    ]);
  });

  it("rejects cycles and depth beyond four", () => {
    expect(wouldCreateListCycle(lists, "work", "acme")).toBe(true);
    expect(() => assertListParentMove(lists, "home", "acme")).not.toThrow();
    const chain = [
      { id: "a", parentListId: null },
      { id: "b", parentListId: "a" },
      { id: "c", parentListId: "b" },
      { id: "d", parentListId: "c" },
      { id: "e", parentListId: "d" },
      { id: "f", parentListId: null }
    ];
    expect(listDepth(chain, "e")).toBe(MAX_LIST_NESTING_DEPTH);
    expect(subtreeDepth(chain, "a")).toBe(4);
    expect(() => assertListParentMove(chain, "f", "e")).toThrow(/four levels/);
  });

  it("nests a List as the last child of its parent", () => {
    expect(
      applyListPlacement(lists, "home", "work").map(({ id, parentListId }) => [id, parentListId])
    ).toEqual([
      ["work", null],
      ["clients", "work"],
      ["acme", "clients"],
      ["home", "work"]
    ]);
  });
});
