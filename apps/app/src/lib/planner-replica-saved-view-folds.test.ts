import { describe, expect, it } from "vitest";

import type { SyncEntityMutation, SyncEntityPayloads } from "./planner-sync-protocol";
import { heldOutboxRecords, referencedEntityKeys } from "./planner-replica/entity-dependencies";
import { ENTITY_MUTATION_FOLDS, projectEntities } from "./planner-replica/entity-projection";
import { entityMutationTitle } from "./planner-replica/queued-mutations";
import { SAVED_VIEW_MUTATION_FOLDS } from "./planner-replica/saved-view-folds";
import type {
  PlannerReplicaConflict,
  ReplicaEntityRecord,
  ReplicaOutboxRecord
} from "./planner-replica/storage";

/**
 * Track B step B3 (ADR 0055): this device's queued saved-view changes folded over the server's
 * rows until the server's change replaces them, and the Lists and labels a definition names held
 * behind a create that needs attention.
 */

const ownerId = "11111111-1111-4111-8111-111111111111";
const viewId = "22222222-2222-4222-8222-222222222222";
const listId = "33333333-3333-4333-8333-333333333333";
const newViewId = "44444444-4444-4444-8444-444444444444";
const labelId = "77777777-7777-4777-8777-777777777777";
const createdAt = "2026-12-01T09:00:00.000Z";
const at = "2026-12-14T10:00:00.000Z";
const definition = { base: "all", filters: [], sort: "due_asc" };
const named = {
  base: "upcoming",
  filters: [
    { field: "list", operator: "is_any_of", ids: [listId] },
    { field: "label", operator: "has_any", ids: [labelId] },
    { field: "priority", values: ["high"] }
  ],
  sort: "default"
};

const stored: SyncEntityPayloads["saved-view"] = {
  id: viewId,
  name: "Due soon",
  definition,
  sortKey: 1024,
  archivedAt: null,
  version: 3,
  createdAt,
  updatedAt: createdAt
};

let sequence = 0;
function queued(
  entityId: string,
  kind: string,
  fields: Record<string, unknown>,
  entityKind = "saved-view"
): ReplicaOutboxRecord {
  sequence += 1;
  const mutation = {
    schemaVersion: 1,
    mutationId: `55555555-5555-4555-8555-${String(sequence).padStart(12, "0")}`,
    clientId: "66666666-6666-4666-8666-666666666666",
    clientSequence: String(sequence),
    entityKind,
    entityId,
    baseRevision: kind.endsWith("-create") ? null : "7",
    kind,
    ...fields
  } as SyncEntityMutation;
  return {
    ownerId,
    mutationId: mutation.mutationId,
    taskId: entityId,
    entityKey: `${entityKind}:${entityId}`,
    sequenceKey: String(sequence).padStart(20, "0"),
    mutation: mutation as unknown as ReplicaOutboxRecord["mutation"],
    createdAt: at,
    attempts: 0
  };
}

const row: ReplicaEntityRecord<"saved-view"> = {
  ownerId,
  id: viewId,
  entity: stored,
  revision: "7"
};

function project(...outbox: ReplicaOutboxRecord[]) {
  return projectEntities("saved-view", [row], outbox);
}

describe("saved-view folds (ADR 0055, Track B step B3)", () => {
  it("registers a fold for every saved-view kind", () => {
    expect(ENTITY_MUTATION_FOLDS["saved-view"]).toBe(SAVED_VIEW_MUTATION_FOLDS);
    expect(Object.keys(SAVED_VIEW_MUTATION_FOLDS)).toEqual([
      "saved-view-create",
      "saved-view-update",
      "saved-view-move",
      "saved-view-set-archived"
    ]);
  });

  it("shows a queued create at its provisional key, pending and without a revision", () => {
    const create = queued(newViewId, "saved-view-create", {
      view: { name: "Work focus", definition: named, sortKey: 2048 }
    });
    expect(project(create)).toEqual([
      { id: viewId, entity: stored, revision: "7", pending: false },
      {
        id: newViewId,
        entity: {
          id: newViewId,
          name: "Work focus",
          definition: named,
          sortKey: 2048,
          archivedAt: null,
          version: 1,
          createdAt: at,
          updatedAt: at
        },
        revision: null,
        pending: true
      }
    ]);
  });

  it("keeps the server's row when a create's view already arrived", () => {
    const create = queued(viewId, "saved-view-create", {
      view: { name: "Other", definition: named, sortKey: 9216 }
    });
    expect(project(create)[0]).toMatchObject({ entity: stored, pending: true });
  });

  it("shows a rename, a new definition, a move, and an archive over the server's row", () => {
    const rename = queued(viewId, "saved-view-update", {
      values: { name: "Due this week" },
      expected: { name: "Due soon" }
    });
    const refilter = queued(viewId, "saved-view-update", {
      values: { definition: named },
      expected: { definition }
    });
    const move = queued(viewId, "saved-view-move", {
      afterId: null,
      beforeId: newViewId,
      sortKey: 0,
      previousSortKey: 1024
    });
    const archive = queued(viewId, "saved-view-set-archived", {
      archived: true,
      previousArchived: false
    });
    expect(project(rename, refilter, move, archive)).toEqual([
      {
        id: viewId,
        entity: {
          ...stored,
          name: "Due this week",
          definition: named,
          sortKey: 0,
          archivedAt: at,
          updatedAt: at
        },
        revision: "7",
        pending: true
      }
    ]);
  });

  it("keeps an archive's time when the view is already archived, and restores it", () => {
    const archived = { ...row, entity: { ...stored, archivedAt: createdAt } };
    const archive = queued(viewId, "saved-view-set-archived", {
      archived: true,
      previousArchived: false
    });
    expect(projectEntities("saved-view", [archived], [archive])[0]?.entity.archivedAt).toBe(
      createdAt
    );
    const restore = queued(viewId, "saved-view-set-archived", {
      archived: false,
      previousArchived: true
    });
    expect(projectEntities("saved-view", [archived], [restore])[0]?.entity).toMatchObject({
      archivedAt: null,
      updatedAt: at
    });
  });

  it("never invents a view an edit addresses", () => {
    const rename = queued(newViewId, "saved-view-update", {
      values: { name: "Gone" },
      expected: { name: "Was" }
    });
    expect(project(rename).map(({ id }) => id)).toEqual([viewId]);
  });

  it("names a queued create by its view's name", () => {
    const create = queued(newViewId, "saved-view-create", {
      view: { name: "Work focus", definition, sortKey: 2048 }
    });
    expect(entityMutationTitle(create.mutation as unknown as SyncEntityMutation, null)).toBe(
      "Work focus"
    );
  });
});

describe("saved-view references (ADR 0055, Track B step B3)", () => {
  it("references the Lists and labels a create's or definition update's filters name", () => {
    const create = queued(newViewId, "saved-view-create", {
      view: { name: "Work focus", definition: named, sortKey: 2048 }
    });
    const refilter = queued(viewId, "saved-view-update", {
      values: { definition: named },
      expected: { definition }
    });
    const rename = queued(viewId, "saved-view-update", {
      values: { name: "Later" },
      expected: { name: "Due soon" }
    });
    for (const record of [create, refilter]) {
      expect(referencedEntityKeys(record.mutation as never)).toEqual([
        `list:${listId}`,
        `label:${labelId}`
      ]);
    }
    expect(referencedEntityKeys(rename.mutation as never)).toEqual([]);
  });

  it("holds a view behind a List create that needs attention, and uploads the rest", () => {
    const listCreate = queued(
      listId,
      "list-create",
      {
        list: { name: "Work", icon: null, colorToken: null, parentListId: null, sortKey: 1024 }
      },
      "list"
    );
    const conflict = {
      ownerId,
      mutationId: listCreate.mutationId,
      taskId: listId,
      entityKey: `list:${listId}`,
      mutation: listCreate.mutation,
      status: "conflict",
      reason: "already-exists",
      fields: [],
      serverTask: null,
      createdAt: at
    } as unknown as PlannerReplicaConflict;
    const view = queued(newViewId, "saved-view-create", {
      view: { name: "Work focus", definition: named, sortKey: 2048 }
    });
    const plain = queued(viewId, "saved-view-update", {
      values: { definition: { ...definition, sort: "title_asc" } },
      expected: { definition }
    });
    const later = queued(newViewId, "saved-view-update", {
      values: { name: "Work" },
      expected: { name: "Work focus" }
    });
    const held = heldOutboxRecords([view, plain, later], [conflict]);
    expect([...held.keys()]).toEqual([view.mutationId, later.mutationId]);
    expect(held.get(view.mutationId)).toEqual([listCreate.mutationId]);
  });
});
