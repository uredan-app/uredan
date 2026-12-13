import { describe, expect, it } from "vitest";

import {
  listRetryLists,
  parseListEdit,
  planListRetry,
  type ListEdit,
  type ListRetryList
} from "./list-retry";

/**
 * Conflict Retry for List edits (ADR 0055, Track B): the same intent over the Lists this device
 * shows now, an already-applied change cleared, and a change that cannot be rebuilt refused,
 * never narrowed.
 */

const [work, home, launch, docs, deep, other, deepest] = [1, 2, 3, 4, 5, 6, 7].map(
  (suffix) => `a0000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`
) as [string, string, string, string, string, string, string];
const ids = {
  mutationId: "e0000000-0000-4000-8000-00000000000e",
  clientId: "c0000000-0000-4000-8000-00000000000c",
  clientSequence: "4"
};

function list(id: string, overrides: Partial<ListRetryList> = {}): ListRetryList {
  return {
    id,
    name: "Work",
    icon: "briefcase",
    colorToken: "blue",
    parentListId: null,
    sortKey: 1024,
    createdAt: "2026-12-01T00:00:00.000Z",
    archived: false,
    revision: "7",
    ...overrides
  };
}

function lists(...items: ListRetryList[]): Map<string, ListRetryList> {
  return new Map(items.map((item) => [item.id, item]));
}

function edit(kind: ListEdit["kind"], fields: Record<string, unknown>): ListEdit {
  const parsed = parseListEdit({
    schemaVersion: 1,
    ...ids,
    entityKind: "list",
    entityId: work,
    baseRevision: "3",
    kind,
    ...fields
  });
  if (!parsed) throw new Error(`Invalid ${kind} fixture.`);
  return parsed;
}

const rename = edit("list-update", {
  values: { name: "Office", colorToken: "teal" },
  expected: { name: "Work", colorToken: "blue" }
});

describe("planListRetry (ADR 0055, Track B)", () => {
  it("sends every changed field again, expecting the List's current values", () => {
    const plan = planListRetry(
      rename,
      lists(list(work, { name: "Studio", colorToken: "teal", revision: "9" }))
    );
    expect(plan).toEqual({
      kind: "queue",
      mutation: {
        schemaVersion: 1,
        entityKind: "list",
        entityId: work,
        baseRevision: "9",
        kind: "list-update",
        // The color already matches, and is still sent: Retry never narrows the change.
        values: { name: "Office", colorToken: "teal" },
        expected: { name: "Studio", colorToken: "teal" }
      }
    });
  });

  it("clears an update the List already shows, and refuses one for a removed List", () => {
    expect(
      planListRetry(rename, lists(list(work, { name: "Office", colorToken: "teal" })))
    ).toEqual({ kind: "unchanged" });
    expect(planListRetry(rename, lists(list(home)))).toEqual({
      kind: "refused",
      reason: "removed"
    });
    // A List whose create is still queued has no revision to base the change on.
    expect(planListRetry(rename, lists(list(work, { revision: null })))).toEqual({
      kind: "refused",
      reason: "not-synced"
    });
  });

  it("moves the List between the same neighbours, from where it is now", () => {
    const move = edit("list-move", {
      parentListId: home,
      previousParentListId: null,
      afterId: launch,
      beforeId: docs,
      sortKey: 1536,
      previousSortKey: 1024
    });
    const plan = planListRetry(
      move,
      lists(
        list(work, { sortKey: 3072, revision: "12" }),
        list(home, { name: "Home" }),
        list(launch, { parentListId: home, sortKey: 1024 }),
        list(docs, { parentListId: home, sortKey: 2048 })
      )
    );
    expect(plan).toEqual({
      kind: "queue",
      mutation: {
        schemaVersion: 1,
        entityKind: "list",
        entityId: work,
        baseRevision: "12",
        kind: "list-move",
        parentListId: home,
        previousParentListId: null,
        afterId: launch,
        beforeId: docs,
        sortKey: 1536,
        previousSortKey: 3072
      }
    });
  });

  it("places a move whose neighbours are gone as the server will, at the end", () => {
    const move = edit("list-move", {
      parentListId: null,
      previousParentListId: null,
      afterId: other,
      beforeId: deep,
      sortKey: 1536,
      previousSortKey: 1024
    });
    const plan = planListRetry(
      move,
      lists(list(work, { sortKey: 1024 }), list(home, { sortKey: 2048 }))
    );
    expect(plan).toMatchObject({ kind: "queue", mutation: { sortKey: 3072, afterId: other } });
  });

  it("orders siblings with equal keys as the server does: by creation, then ID", () => {
    const move = edit("list-move", {
      parentListId: null,
      previousParentListId: null,
      afterId: launch,
      beforeId: null,
      sortKey: 2048,
      previousSortKey: 1024
    });
    // Launch was created after Home, so it is the later of the two at 1024; Work is already
    // after it.
    const plan = planListRetry(
      move,
      lists(
        list(launch, { sortKey: 1024, createdAt: "2026-12-02T00:00:00.000Z" }),
        list(home, { sortKey: 1024, createdAt: "2026-12-01T00:00:00.000Z" }),
        list(work, { sortKey: 2048 })
      )
    );
    expect(plan).toEqual({ kind: "unchanged" });
  });

  it("clears a move the List already shows", () => {
    const move = edit("list-move", {
      parentListId: null,
      previousParentListId: null,
      afterId: home,
      beforeId: null,
      sortKey: 3072,
      previousSortKey: 1024
    });
    expect(
      planListRetry(move, lists(list(home, { sortKey: 1024 }), list(work, { sortKey: 2048 })))
    ).toEqual({ kind: "unchanged" });
  });

  it("refuses a move into a removed, archived, or too-deep destination, or into itself", () => {
    const into = (parentListId: string) =>
      edit("list-move", {
        parentListId,
        previousParentListId: null,
        afterId: null,
        beforeId: null,
        sortKey: 1024,
        previousSortKey: 1024
      });
    const chain = [
      list(home),
      list(launch, { parentListId: home }),
      list(docs, { parentListId: launch }),
      list(deep, { parentListId: docs }),
      list(deepest, { parentListId: deep })
    ];
    expect(planListRetry(into(other), lists(list(work), ...chain))).toEqual({
      kind: "refused",
      reason: "destination-missing"
    });
    expect(planListRetry(into(other), lists(list(work), list(other, { archived: true })))).toEqual({
      kind: "refused",
      reason: "destination-archived"
    });
    // `deepest` is the fourth nested level, so under it the List would be a fifth.
    expect(planListRetry(into(deepest), lists(list(work), ...chain))).toEqual({
      kind: "refused",
      reason: "destination-nesting"
    });
    // `home` now sits inside the List being moved.
    expect(
      planListRetry(into(home), lists(list(work), list(home, { parentListId: work })))
    ).toEqual({ kind: "refused", reason: "destination-nesting" });
  });

  it("sends the same archived state, and clears one the List already has", () => {
    const archive = edit("list-set-archived", { archived: true, previousArchived: false });
    expect(planListRetry(archive, lists(list(work, { revision: "8" })))).toEqual({
      kind: "queue",
      mutation: {
        schemaVersion: 1,
        entityKind: "list",
        entityId: work,
        baseRevision: "8",
        kind: "list-set-archived",
        archived: true,
        previousArchived: false
      }
    });
    expect(planListRetry(archive, lists(list(work, { archived: true })))).toEqual({
      kind: "unchanged"
    });
  });

  it("reads only List edits, never a create or another kind", () => {
    const base = { schemaVersion: 1, ...ids, entityKind: "list", entityId: work };
    expect(
      parseListEdit({
        ...base,
        baseRevision: null,
        kind: "list-create",
        list: { name: "Work", icon: null, colorToken: null, parentListId: null, sortKey: 0 }
      })
    ).toBeNull();
    expect(parseListEdit({ ...base, baseRevision: "1", kind: "label-update" })).toBeNull();
    expect(
      parseListEdit({ ...base, baseRevision: "1", kind: "list-update", values: {} })
    ).toBeNull();
  });

  it("reads projected List entities, with their revision", () => {
    expect(
      listRetryLists([
        {
          id: work,
          revision: null,
          entity: {
            id: work,
            name: "Work",
            icon: null,
            colorToken: "teal",
            parentListId: home,
            sortKey: 2048,
            archivedAt: "2026-12-01T00:00:00.000Z",
            hasCustomIcon: false,
            version: 3,
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z"
          }
        }
      ]).get(work)
    ).toEqual({
      id: work,
      name: "Work",
      icon: null,
      colorToken: "teal",
      parentListId: home,
      sortKey: 2048,
      createdAt: "2026-12-01T00:00:00.000Z",
      archived: true,
      revision: null
    });
  });
});
