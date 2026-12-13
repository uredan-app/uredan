import type { ListMutation, SyncEntityMutation } from "../planner-sync-protocol";
import type { EntityMutationFold } from "./entity-projection";

/**
 * How a queued List mutation changes this device's projected List (ADR 0055, Track B step B1).
 * The stored row is the server's; these folds show the queued change over it until the server's
 * change at that revision replaces it. A fold never invents a List an edit addresses: with no
 * row (a List removed elsewhere) the edit has nothing to show, and the server settles it.
 */

function asList<Kind extends ListMutation["kind"]>(
  mutation: SyncEntityMutation
): Extract<ListMutation, { kind: Kind }> {
  return mutation as unknown as Extract<ListMutation, { kind: Kind }>;
}

/** A new List at its provisional key; a row that already exists is the server's and stays. */
const foldListCreate: EntityMutationFold<"list"> = (entity, raw, at) => {
  if (entity !== null) return entity;
  const mutation = asList<"list-create">(raw);
  return {
    id: mutation.entityId,
    name: mutation.list.name,
    icon: mutation.list.icon,
    colorToken: mutation.list.colorToken,
    parentListId: mutation.list.parentListId,
    sortKey: mutation.list.sortKey,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: at,
    updatedAt: at
  };
};

/** The attempted field values. */
const foldListUpdate: EntityMutationFold<"list"> = (entity, raw, at) => {
  if (entity === null) return null;
  const { values } = asList<"list-update">(raw);
  return { ...entity, ...values, updatedAt: at };
};

/** The destination parent and the browser's provisional key. */
const foldListMove: EntityMutationFold<"list"> = (entity, raw, at) => {
  if (entity === null) return null;
  const mutation = asList<"list-move">(raw);
  return {
    ...entity,
    parentListId: mutation.parentListId,
    sortKey: mutation.sortKey,
    updatedAt: at
  };
};

/** Archived since the queued change, or restored; the current state is kept as it is. */
const foldListSetArchived: EntityMutationFold<"list"> = (entity, raw, at) => {
  if (entity === null) return null;
  const { archived } = asList<"list-set-archived">(raw);
  if (archived === (entity.archivedAt !== null)) return entity;
  return { ...entity, archivedAt: archived ? at : null, updatedAt: at };
};

export const LIST_MUTATION_FOLDS: Readonly<Record<string, EntityMutationFold<"list">>> = {
  "list-create": foldListCreate,
  "list-update": foldListUpdate,
  "list-move": foldListMove,
  "list-set-archived": foldListSetArchived
};
