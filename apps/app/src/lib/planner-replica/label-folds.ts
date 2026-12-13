import type { LabelMutation, SyncEntityMutation } from "../planner-sync-protocol";
import {
  anchoredIndex,
  labelMoveSortKeys,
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
 * A move that renumbers its scope keys the whole scope, as the server's renumbering does in the
 * move's revision: evenly spaced keys in the scope's new order. The server renumbers when a label
 * in the scope has no key yet (every label created online has none), or when no integer midpoint
 * fits between the new neighbours' keys. Without it only the moved label would have a new key,
 * and it would show out of place until the server's keys arrive. The moved label takes its key
 * from the same renumbering. A move that takes a midpoint changes only the moved label, through
 * its own fold.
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
  const index = anchoredIndex(siblings, move);
  // As on the server, a move to where an active label already is changes nothing.
  if (moved.archivedAt === null && [...siblings, moved].sort(labelSortOrder)[index] === moved) {
    return [];
  }
  const keys = labelMoveSortKeys(siblings, moved.id, index);
  // A midpoint keys the moved label alone; only a renumbering keys its siblings.
  if (siblings.length === 0 || keys.size === 1) return [];
  return [moved, ...siblings].flatMap((label) => {
    const sortKey = keys.get(label.id)!;
    return label !== moved && sortKey === label.sortKey
      ? []
      : [{ id: label.id, entity: { ...label, sortKey, updatedAt: at } }];
  });
};

export const LABEL_SIBLING_FOLDS: Readonly<Record<string, EntitySiblingFold<"label">>> = {
  "label-move": labelMoveSiblings
};
