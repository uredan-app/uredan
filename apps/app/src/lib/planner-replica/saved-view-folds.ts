import type { SavedViewMutation, SyncEntityMutation } from "../planner-sync-protocol";
import type { EntityMutationFold } from "./entity-projection";

/**
 * How a queued saved-view mutation changes this device's projected view (ADR 0055, Track B step
 * B3). The stored row is the server's; these folds show the queued change over it until the
 * server's change at that revision replaces it. A fold never invents a view an edit addresses:
 * with no row the edit has nothing to show, and the server settles it. They stay apart from the
 * List folds they resemble: sharing them costs more compressed worker bytes than it saves.
 */

function asView<Kind extends SavedViewMutation["kind"]>(
  mutation: SyncEntityMutation
): Extract<SavedViewMutation, { kind: Kind }> {
  return mutation as unknown as Extract<SavedViewMutation, { kind: Kind }>;
}

/** A new view at its provisional key; a row that already exists is the server's and stays. */
const foldSavedViewCreate: EntityMutationFold<"saved-view"> = (entity, raw, at) => {
  if (entity !== null) return entity;
  const mutation = asView<"saved-view-create">(raw);
  return {
    id: mutation.entityId,
    name: mutation.view.name,
    definition: mutation.view.definition,
    sortKey: mutation.view.sortKey,
    archivedAt: null,
    version: 1,
    createdAt: at,
    updatedAt: at
  };
};

/** The attempted name or definition. */
const foldSavedViewUpdate: EntityMutationFold<"saved-view"> = (entity, raw, at) => {
  if (entity === null) return null;
  const { values } = asView<"saved-view-update">(raw);
  return { ...entity, ...values, updatedAt: at };
};

/** The browser's provisional key between the move's anchors. */
const foldSavedViewMove: EntityMutationFold<"saved-view"> = (entity, raw, at) => {
  if (entity === null) return null;
  const { sortKey } = asView<"saved-view-move">(raw);
  return { ...entity, sortKey, updatedAt: at };
};

/** Archived since the queued change, or restored; the current state is kept as it is. */
const foldSavedViewSetArchived: EntityMutationFold<"saved-view"> = (entity, raw, at) => {
  if (entity === null) return null;
  const { archived } = asView<"saved-view-set-archived">(raw);
  if (archived === (entity.archivedAt !== null)) return entity;
  return { ...entity, archivedAt: archived ? at : null, updatedAt: at };
};

export const SAVED_VIEW_MUTATION_FOLDS: Readonly<Record<string, EntityMutationFold<"saved-view">>> =
  {
    "saved-view-create": foldSavedViewCreate,
    "saved-view-update": foldSavedViewUpdate,
    "saved-view-move": foldSavedViewMove,
    "saved-view-set-archived": foldSavedViewSetArchived
  };
