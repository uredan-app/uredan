import { describe, expect, it } from "vitest";

import { task } from "../planner-replica-test-support";
import { syncMutationSchema } from "../planner-sync-protocol/registry";
import { applyMutationToRow, mutationRowIds } from "./task-materialization";

/**
 * A move inside a List on the replica's rows (ADR 0055, Track B step B5): the moved task's List
 * key and its day's traded Planner positions, from the change alone, whenever the replica replays
 * it over the server's rows.
 */

const LIST = "c0000000-0000-4000-8000-000000000001";
const OTHER_LIST = "c0000000-0000-4000-8000-000000000002";
const MOVED = "c0000000-0000-4000-8000-000000000003";
const SLOT = "c0000000-0000-4000-8000-000000000004";
const at = "2026-12-14T12:00:00.000Z";
const key = (digit: string) => digit.repeat(40);

const move = syncMutationSchema.parse({
  schemaVersion: 1,
  mutationId: "c0000000-0000-4000-8000-000000000010",
  clientId: "c0000000-0000-4000-8000-000000000011",
  clientSequence: "1",
  taskId: MOVED,
  baseRevision: "4",
  kind: "set-organization-order",
  listId: LIST,
  afterId: null,
  beforeId: SLOT,
  organizationSortKey: 512,
  previousOrganizationSortKey: 2048,
  previousAfterId: SLOT,
  previousBeforeId: null,
  plannerSlots: [
    { taskId: MOVED, positionKey: key("1") },
    { taskId: SLOT, positionKey: key("2") }
  ]
});

describe("set-organization-order on the replica", () => {
  it("writes the moved task and each slot's task, once each", () => {
    expect(mutationRowIds(move)).toEqual([MOVED, SLOT]);
  });

  it("gives the moved task its List key and position, and a slot's task its position", () => {
    const moved = task({
      id: MOVED,
      listId: LIST,
      organizationSortKey: 2048,
      positionKey: key("2")
    });
    const slot = task({ id: SLOT, listId: LIST, organizationSortKey: 1024, positionKey: key("1") });
    expect(applyMutationToRow(moved, move, at, MOVED)).toEqual({
      ...moved,
      organizationSortKey: 512,
      positionKey: key("1"),
      updatedAt: at
    });
    expect(applyMutationToRow(slot, move, at, SLOT)).toEqual({
      ...slot,
      positionKey: key("2"),
      updatedAt: at
    });
  });

  it("keeps the server's other fields when it replays over a newer row", () => {
    const newer = task({
      id: SLOT,
      title: "Renamed on another device",
      listId: LIST,
      positionKey: key("1"),
      revision: "9"
    });
    expect(applyMutationToRow(newer, move, at, SLOT)).toEqual({
      ...newer,
      positionKey: key("2"),
      updatedAt: at
    });
  });

  it("leaves a row whose task left the List, an unplanned one, and a missing one as they are", () => {
    const left = task({ id: SLOT, listId: OTHER_LIST, positionKey: key("1") });
    expect(applyMutationToRow(left, move, at, SLOT)).toBe(left);
    const unplanned = task({ id: SLOT, listId: LIST, plannedDate: null, positionKey: key("1") });
    expect(applyMutationToRow(unplanned, move, at, SLOT)).toBe(unplanned);
    expect(applyMutationToRow(null, move, at, SLOT)).toBeNull();
  });
});
