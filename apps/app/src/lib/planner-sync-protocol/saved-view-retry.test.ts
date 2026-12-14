import { describe, expect, it, vi } from "vitest";

import { CONFLICT_RETRY_REBUILDERS } from "../planner-replica/conflict-retry";
import type { SyncEntityMutation, SyncEntityPayloads } from "../planner-sync-protocol";
import {
  parseSavedViewEdit,
  planSavedViewRetry,
  sameSavedViewValue,
  savedViewMove,
  savedViewRetryViews,
  type SavedViewEdit,
  type SavedViewRetryView
} from "./saved-view-retry";

/**
 * Retry for saved-view edits (ADR 0055, Track B step B3): the plan Review and the replica's
 * rebuilder share, over the views this device shows.
 */

const [a, b, c, d] = [
  "10000000-0000-4000-8000-00000000000a",
  "10000000-0000-4000-8000-00000000000b",
  "10000000-0000-4000-8000-00000000000c",
  "10000000-0000-4000-8000-00000000000d"
];
const definition = { base: "all", filters: [], sort: "due_asc" };

function view(id: string, sortKey: number, fields: Partial<SavedViewRetryView> = {}) {
  return {
    id,
    name: `View ${id.slice(-1)}`,
    normalizedName: `view ${id.slice(-1)}`,
    definition,
    sortKey,
    createdAt: "2026-12-01T09:00:00.000Z",
    archived: false,
    revision: "8",
    ...fields
  } satisfies SavedViewRetryView;
}

function views(...entries: SavedViewRetryView[]) {
  return new Map(entries.map((entry) => [entry.id, entry]));
}

function edit(kind: string, fields: Record<string, unknown>): SavedViewEdit {
  const parsed = parseSavedViewEdit({
    schemaVersion: 1,
    mutationId: "20000000-0000-4000-8000-000000000001",
    clientId: "20000000-0000-4000-8000-000000000002",
    clientSequence: "4",
    entityKind: "saved-view",
    entityId: a,
    baseRevision: "3",
    kind,
    ...fields
  });
  if (!parsed) throw new Error(`Expected a valid ${kind}.`);
  return parsed;
}

const base = { schemaVersion: 1, entityKind: "saved-view", entityId: a, baseRevision: "8" };

describe("planSavedViewRetry (ADR 0055, Track B step B3)", () => {
  it("parses only the three edit kinds, and never a create", () => {
    expect(parseSavedViewEdit({ kind: "saved-view-create" })).toBeNull();
    expect(parseSavedViewEdit({ kind: "label-update" })).toBeNull();
    expect(edit("saved-view-set-archived", { archived: true, previousArchived: false }).kind).toBe(
      "saved-view-set-archived"
    );
  });

  it("sends the same values, expecting the view's current ones", () => {
    const rename = edit("saved-view-update", {
      values: { name: "Focus", definition: { ...definition, sort: "title_asc" } },
      expected: { name: "Old", definition }
    });
    expect(planSavedViewRetry(rename, views(view(a, 1024, { name: "Newer" })))).toEqual({
      kind: "queue",
      mutation: {
        ...base,
        kind: "saved-view-update",
        values: { name: "Focus", definition: { ...definition, sort: "title_asc" } },
        expected: { name: "Newer", definition }
      }
    });
  });

  it("clears a change the view already shows, comparing definitions by content", () => {
    const refilter = edit("saved-view-update", {
      values: { definition: { sort: "due_asc", filters: [], base: "all" } },
      expected: { definition: { ...definition, sort: "default" } }
    });
    expect(planSavedViewRetry(refilter, views(view(a, 1024)))).toEqual({ kind: "unchanged" });
    expect(sameSavedViewValue({ x: [1, 2] }, { x: [2, 1] })).toBe(false);
  });

  it("refuses a removed or unsynced view, and a name another view has, archived included", () => {
    const rename = edit("saved-view-update", {
      values: { name: "VIEW B" },
      expected: { name: "View a" }
    });
    expect(planSavedViewRetry(rename, views(view(b, 1024)))).toEqual({
      kind: "refused",
      reason: "removed"
    });
    expect(planSavedViewRetry(rename, views(view(a, 1024, { revision: null })))).toEqual({
      kind: "refused",
      reason: "not-synced"
    });
    expect(
      planSavedViewRetry(rename, views(view(a, 1024), view(b, 2048, { archived: true })))
    ).toEqual({ kind: "refused", reason: "name-taken" });
  });

  it("sends the same neighbours among the views in its archive state, at the midpoint key", () => {
    const move = edit("saved-view-move", {
      afterId: b,
      beforeId: c,
      sortKey: 1,
      previousSortKey: 1024
    });
    const shown = views(
      view(a, 1024),
      view(b, 2048),
      view(c, 3072),
      view(d, 2560, { archived: true })
    );
    expect(planSavedViewRetry(move, shown)).toEqual({
      kind: "queue",
      mutation: {
        ...base,
        kind: "saved-view-move",
        afterId: b,
        beforeId: c,
        sortKey: 2560,
        previousSortKey: 1024
      }
    });
    // Already between them, or at the start for a gone `afterId` with no `beforeId`... at the end.
    expect(planSavedViewRetry(move, views(view(a, 2500), view(b, 2048), view(c, 3072)))).toEqual({
      kind: "unchanged"
    });
    expect(
      savedViewMove([view(a, 1024), view(b, 2048)], view(a, 1024), { afterId: d, beforeId: null })
    ).toEqual({ sortKey: 3072 });
    expect(
      savedViewMove([view(a, 1024), view(b, 2048)], view(b, 2048), { afterId: null, beforeId: a })
    ).toEqual({ sortKey: 0 });
  });

  it("sends the same archived state, and clears it when the view already has it", () => {
    const archive = edit("saved-view-set-archived", { archived: true, previousArchived: false });
    expect(planSavedViewRetry(archive, views(view(a, 1024)))).toEqual({
      kind: "queue",
      mutation: {
        ...base,
        kind: "saved-view-set-archived",
        archived: true,
        previousArchived: false
      }
    });
    expect(planSavedViewRetry(archive, views(view(a, 1024, { archived: true })))).toEqual({
      kind: "unchanged"
    });
  });

  it("reads projected views with the server's name rule", () => {
    const entity: SyncEntityPayloads["saved-view"] = {
      id: a,
      name: " Ｆocus ",
      definition,
      sortKey: 1024,
      archivedAt: "2026-12-02T09:00:00.000Z",
      version: 2,
      createdAt: "2026-12-01T09:00:00.000Z",
      updatedAt: "2026-12-02T09:00:00.000Z"
    };
    expect(savedViewRetryViews([{ id: a, entity, revision: null }]).get(a)).toMatchObject({
      normalizedName: "focus",
      archived: true,
      revision: null
    });
  });
});

describe("saved-view rebuilder (ADR 0055, Track B step B3)", () => {
  function replica(records: { id: string; entity: SyncEntityPayloads["saved-view"] }[] | null) {
    const appendEntity = vi.fn();
    return {
      appendEntity,
      replica: {
        readProjectedEntities: vi.fn(async () =>
          records?.map((record) => ({ ...record, revision: "8", pending: false }))
        ),
        write: vi.fn(async (command: (write: unknown) => unknown) => command({ appendEntity }))
      } as never
    };
  }
  const entity = (fields: Partial<SyncEntityPayloads["saved-view"]> = {}) => ({
    id: a,
    entity: {
      id: a,
      name: "Due soon",
      definition,
      sortKey: 1024,
      archivedAt: null,
      version: 2,
      createdAt: "2026-12-01T09:00:00.000Z",
      updatedAt: "2026-12-01T09:00:00.000Z",
      ...fields
    }
  });
  const rename = {
    ...base,
    mutationId: "20000000-0000-4000-8000-000000000001",
    clientId: "20000000-0000-4000-8000-000000000002",
    clientSequence: "4",
    baseRevision: "3",
    kind: "saved-view-update",
    values: { name: "Focus" },
    expected: { name: "Old" }
  } as unknown as SyncEntityMutation;

  it("registers the three edit kinds and no create", () => {
    expect(CONFLICT_RETRY_REBUILDERS["saved-view-update"]).toBeDefined();
    expect(CONFLICT_RETRY_REBUILDERS["saved-view-move"]).toBe(
      CONFLICT_RETRY_REBUILDERS["saved-view-update"]
    );
    expect(CONFLICT_RETRY_REBUILDERS["saved-view-set-archived"]).toBe(
      CONFLICT_RETRY_REBUILDERS["saved-view-update"]
    );
    expect(CONFLICT_RETRY_REBUILDERS["saved-view-create"]).toBeUndefined();
  });

  it("queues the rebuilt edit at the view's current revision", async () => {
    const { appendEntity, replica: shown } = replica([entity()]);
    await expect(CONFLICT_RETRY_REBUILDERS["saved-view-update"]!(rename, shown)).resolves.toBe(
      "queued"
    );
    expect(appendEntity).toHaveBeenCalledWith({
      ...base,
      kind: "saved-view-update",
      values: { name: "Focus" },
      expected: { name: "Due soon" }
    });
  });

  it("clears an applied change, and keeps the conflict while views are not served", async () => {
    const applied = replica([entity({ name: "Focus" })]);
    await expect(
      CONFLICT_RETRY_REBUILDERS["saved-view-update"]!(rename, applied.replica)
    ).resolves.toBe("unchanged");
    expect(applied.appendEntity).not.toHaveBeenCalled();
    const unserved = replica(null);
    await expect(
      CONFLICT_RETRY_REBUILDERS["saved-view-update"]!(rename, unserved.replica)
    ).resolves.toBe("unavailable");
  });
});
