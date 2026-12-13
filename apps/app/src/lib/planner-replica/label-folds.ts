import type { LabelMutation, SyncEntityMutation } from "../planner-sync-protocol";
import type { EntityMutationFold } from "./entity-projection";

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

/** The server's rule for name uniqueness: trimmed, NFKC, and lower case. */
function normalizedLabelName(name: string): string {
  return name.trim().normalize("NFKC").toLocaleLowerCase("en-US");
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
