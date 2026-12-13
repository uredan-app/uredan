import type { LabelMutation, SyncEntityMutation } from "../planner-sync-protocol";
import {
  ANCHORED_ORDER_STEP,
  anchoredIndex,
  labelSortOrder,
  normalizedLabelName
} from "../planner-sync-protocol/anchored-order";
import type { EntityMutationFold, EntitySiblingFold } from "./entity-projection";

/**
 * How a queued label mutation changes this device's projected label (ADR 0055, Track B step
 * B2), global or List-scoped. The stored row is the server's; these folds show the queued change
 * over it until the server's change at that revision replaces it. A fold never invents a label
 * an edit addresses: with no row (a label removed elsewhere) the edit has nothing to show, and the
 * server settles it.
 */

function asLabel<Kind extends LabelMutation["kind"]>(
  mutation: SyncEntityMutation
): Extract<LabelMutation, { kind: Kind }> {
  return mutation as unknown as Extract<LabelMutation, { kind: Kind }>;
}

/** A new label without a key, like one created online; an existing row is the server's. */
const foldLabelCreate: EntityMutationFold<"label"> = (entity, raw, at) => {
  if (entity !== null) return entity;
  const mutation = asLabel<"label-create">(raw);
  return {
    id: mutation.entityId,
    listId: mutation.label.listId,
    name: mutation.label.name,
    normalizedName: normalizedLabelName(mutation.label.name),
    icon: mutation.label.icon,
    colorToken: mutation.label.colorToken,
    sortKey: null,
    archivedAt: null,
    hasCustomIcon: false,
    version: 1,
    createdAt: at,
    updatedAt: at
  };
};

/** The attempted field values. */
const foldLabelUpdate: EntityMutationFold<"label"> = (entity, raw, at) => {
  if (entity === null) return null;
  const { values } = asLabel<"label-update">(raw);
  return {
    ...entity,
    ...values,
    ...(values.name === undefined ? {} : { normalizedName: normalizedLabelName(values.name) }),
    updatedAt: at
  };
};

/** The browser's provisional key. */
const foldLabelMove: EntityMutationFold<"label"> = (entity, raw, at) => {
  if (entity === null) return null;
  return { ...entity, sortKey: asLabel<"label-move">(raw).sortKey, updatedAt: at };
};

/** Archived since the queued change, or restored; the current state is kept as it is. */
const foldLabelSetArchived: EntityMutationFold<"label"> = (entity, raw, at) => {
  if (entity === null) return null;
  const { archived } = asLabel<"label-set-archived">(raw);
  if (archived === (entity.archivedAt !== null)) return entity;
  return { ...entity, archivedAt: archived ? at : null, updatedAt: at };
};

export const LABEL_MUTATION_FOLDS: Readonly<Record<string, EntityMutationFold<"label">>> = {
  "label-create": foldLabelCreate,
  "label-update": foldLabelUpdate,
  "label-move": foldLabelMove,
  "label-set-archived": foldLabelSetArchived
};

/**
 * A move in a scope where a label has no key yet (every label created online has none) keys the
 * whole scope, as the server's renumbering does in the move's revision: evenly spaced keys in the
 * scope's new order. Without it only the moved label would have a key, and it would show before
 * every unkeyed label until the server's keys arrive. The moved label takes its key from the same
 * renumbering. A move among keyed labels changes only the moved label, through its own fold.
 */
const labelMoveSiblings: EntitySiblingFold<"label"> = (labels, raw, at) => {
  const move = asLabel<"label-move">(raw);
  const moved = labels.find(({ id }) => id === move.entityId)?.entity;
  if (!moved) return [];
  const siblings = labels
    .map(({ entity }) => entity)
    .filter(
      (label) => label !== moved && label.listId === moved.listId && label.archivedAt === null
    )
    .sort(labelSortOrder);
  if (siblings.every(({ sortKey }) => sortKey !== null)) return [];
  const index = anchoredIndex(siblings, move);
  // As on the server, a move to where an active label already is changes nothing.
  if (moved.archivedAt === null && [...siblings, moved].sort(labelSortOrder)[index] === moved) {
    return [];
  }
  siblings.splice(index, 0, moved);
  return siblings.flatMap((label, position) => {
    const sortKey = (position + 1) * ANCHORED_ORDER_STEP;
    return label !== moved && sortKey === label.sortKey
      ? []
      : [{ id: label.id, entity: { ...label, sortKey, updatedAt: at } }];
  });
};

export const LABEL_SIBLING_FOLDS: Readonly<Record<string, EntitySiblingFold<"label">>> = {
  "label-move": labelMoveSiblings
};
