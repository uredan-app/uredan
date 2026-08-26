import { describe, expect, it } from "vitest";

import {
  MAX_LIST_NESTING_DEPTH,
  applyListPlacement,
  allowedParentListIds,
  canNestListUnder,
  descendantListIds,
  expandListIdsWithDescendants,
  moveListAmongSiblings,
  walkListHierarchy
} from "./task-list-hierarchy";

const lists = [
  { id: "work", parentListId: null },
  { id: "clients", parentListId: "work" },
  { id: "acme", parentListId: "clients" },
  { id: "home", parentListId: null }
];

describe("task list hierarchy", () => {
  it("walks nested Lists depth-first and expands descendants", () => {
    expect(walkListHierarchy(lists).map(({ id }) => id)).toEqual([
      "work",
      "clients",
      "acme",
      "home"
    ]);
    expect(descendantListIds(lists, "work")).toEqual(["clients", "acme"]);
    expect(expandListIdsWithDescendants(lists, ["home"])).toEqual(["home"]);
  });

  it("walks siblings in array order while persisted sortKey remains a display concern", () => {
    const inverted = [
      { id: "second", parentListId: null, sortKey: 2048 },
      { id: "first", parentListId: null, sortKey: 1024 }
    ];
    expect(walkListHierarchy(inverted).map(({ id }) => id)).toEqual(["second", "first"]);
  });

  it("moves a nested List among siblings without changing parents", () => {
    const withSibling = [
      { id: "work", parentListId: null, sortKey: 1024 },
      { id: "clients", parentListId: "work", sortKey: 1024 },
      { id: "admin", parentListId: "work", sortKey: 2048 },
      { id: "home", parentListId: null, sortKey: 2048 }
    ];
    expect(moveListAmongSiblings(withSibling, "clients", 1).map(({ id }) => id)).toEqual([
      "work",
      "admin",
      "clients",
      "home"
    ]);
  });

  it("allows nesting under a parent without creating a cycle or exceeding depth", () => {
    expect(canNestListUnder(lists, "home", "work")).toBe(true);
    expect(canNestListUnder(lists, "work", "acme")).toBe(false);
    expect(allowedParentListIds(lists, "home")).toEqual(["work", "clients", "acme"]);
    expect(MAX_LIST_NESTING_DEPTH).toBe(4);
    expect(applyListPlacement(lists, "home", "clients").map(({ id }) => id)).toEqual([
      "work",
      "clients",
      "acme",
      "home"
    ]);
  });
});
