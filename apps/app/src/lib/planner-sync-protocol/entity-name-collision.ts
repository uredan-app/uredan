import { normalizedLabelName } from "./anchored-order";

/**
 * Use existing and Rename for a label or saved-view create the server refused because its name
 * is taken (ADR 0055, "Ordering and dependencies"; Track B step B3b). Review and the page
 * replica decide with the same rules: Review over the catalog it shows, the replica again inside
 * its write. Neither runs in the Background Sync worker.
 */

/**
 * Why Use existing or Rename saved nothing, in words Review shows. `field` marks a refused name,
 * which Review shows at Rename's field.
 */
export class TakenNameResolutionError extends Error {
  constructor(
    message: string,
    readonly field: "name" | null = null
  ) {
    super(message);
    this.name = "TakenNameResolutionError";
  }
}

/** Review's decision for a create refused for a taken name. */
export type TakenNameDecision =
  { action: "use-existing"; existingId: string } | { action: "rename"; name: string };

/** What the rules read of one projected label or saved view. */
export type NameCollisionEntity = {
  id: string;
  name: string;
  normalizedName: string;
  archived: boolean;
  /** Null while this device's own create of it is still queued. */
  revision: string | null;
  /** A label's List, null outside any List; absent for a saved view. */
  listId?: string | null;
};

/**
 * How a refused create's name collides with another entity:
 * - `usable`: on the server, active, and (for a label) in the same scope, so Use existing can
 *   point the waiting changes at it;
 * - `archived`, `other-scope`, `queued`: only Rename can keep the create;
 * - null: no other entity has the name, so the create's identity is taken and only Discard is
 *   left.
 */
export type NameCollision = {
  kind: "usable" | "archived" | "other-scope" | "queued";
  existing: NameCollisionEntity;
};

/** A create Use existing and Rename apply to. */
export type TakenNameCreate = {
  kind: "label-create" | "saved-view-create";
  entityId: string;
  name: string;
  /** A label's List, null outside any List; absent for a saved view. */
  listId?: string | null;
};

/** The label or saved-view create in a refused mutation, or null for any other mutation. */
export function takenNameCreate(mutation: unknown): TakenNameCreate | null {
  const candidate = mutation as {
    kind?: unknown;
    entityId?: unknown;
    label?: { name?: unknown; listId?: unknown };
    view?: { name?: unknown };
  };
  if (typeof candidate.entityId !== "string") return null;
  if (candidate.kind === "label-create" && typeof candidate.label?.name === "string") {
    const listId = candidate.label.listId;
    return {
      kind: "label-create",
      entityId: candidate.entityId,
      name: candidate.label.name,
      listId: typeof listId === "string" ? listId : null
    };
  }
  if (candidate.kind === "saved-view-create" && typeof candidate.view?.name === "string") {
    return { kind: "saved-view-create", entityId: candidate.entityId, name: candidate.view.name };
  }
  return null;
}

/**
 * The entity whose name the refused create collides with, and whether Use existing may use it.
 * Names are unique across all of an owner's labels, and across all saved views, archived
 * included, so a match anywhere explains the refusal. The create's own entity is never projected
 * while its create is refused, and a match with its ID would be its identity, not its name.
 */
export function nameCollision(
  create: TakenNameCreate,
  catalog: Iterable<NameCollisionEntity>
): NameCollision | null {
  const normalized = normalizedLabelName(create.name);
  const existing = [...catalog].find(
    (entity) => entity.id !== create.entityId && entity.normalizedName === normalized
  );
  if (!existing) return null;
  if (existing.revision === null) return { kind: "queued", existing };
  if (existing.archived) return { kind: "archived", existing };
  if (create.kind === "label-create" && (existing.listId ?? null) !== (create.listId ?? null)) {
    return { kind: "other-scope", existing };
  }
  return { kind: "usable", existing };
}

const NAME_LENGTH = { min: 1, max: 100 };

/**
 * Why Rename cannot use `name`, in the commands' and the server's words, or null. Another entity
 * of the same kind anywhere in `catalog` takes the name.
 */
export function renameRefusal(
  create: TakenNameCreate,
  name: string,
  catalog: Iterable<NameCollisionEntity>
): string | null {
  const noun = create.kind === "label-create" ? "label" : "saved view";
  const trimmed = name.trim();
  if (trimmed.length < NAME_LENGTH.min || trimmed.length > NAME_LENGTH.max) {
    return `A ${noun} name must have 1 to 100 characters.`;
  }
  if (nameCollision({ ...create, name: trimmed }, catalog)) {
    return `A ${noun} with that name already exists.`;
  }
  return null;
}

/** The refused create again under `name`, without its identity fields. */
export function renamedCreate<Mutation extends Record<string, unknown>>(
  mutation: Mutation,
  name: string
): Mutation {
  const holder = mutation.kind === "label-create" ? "label" : "view";
  const entity = mutation[holder] as Record<string, unknown>;
  return { ...mutation, [holder]: { ...entity, name: name.trim() } };
}

/**
 * A queued rename of the new entity that expected the refused name, rebased on the new one, or
 * null when `mutation` is not one. The create carries the new name now, so the rename's expected
 * value would otherwise conflict with it.
 */
export function rebasedOwnRename<Mutation extends Record<string, unknown>>(
  mutation: Mutation,
  create: TakenNameCreate,
  name: string
): Mutation | null {
  const kind = create.kind === "label-create" ? "label-update" : "saved-view-update";
  if (mutation.kind !== kind || mutation.entityId !== create.entityId) return null;
  const expected = mutation.expected as Record<string, unknown> | undefined;
  if (expected?.name !== create.name) return null;
  return { ...mutation, expected: { ...expected, name: name.trim() } };
}

type Reference = { id: string; name: string };

/** `labels` with `from` replaced by `to`, once, keeping the order. */
function repointedLabels(labels: readonly Reference[], from: string, to: Reference): Reference[] {
  const result: Reference[] = [];
  for (const label of labels) {
    const next = label.id === from ? { ...label, id: to.id, name: to.name } : label;
    if (!result.some(({ id }) => id === next.id)) result.push(next);
  }
  return result;
}

/** `ids` with `from` replaced by `to`, once, keeping the order. */
function repointedIds(ids: readonly string[], from: string, to: string): string[] {
  return [...new Set(ids.map((id) => (id === from ? to : id)))];
}

/** A saved-view definition whose label filters name `to` in place of `from`. */
function repointedDefinition(definition: unknown, from: string, to: string): unknown {
  const filters = (definition as { filters?: unknown } | null)?.filters;
  if (!Array.isArray(filters)) return definition;
  return {
    ...(definition as Record<string, unknown>),
    filters: filters.map((filter: unknown) => {
      const { field, ids } = (filter ?? {}) as { field?: unknown; ids?: unknown };
      if (field !== "label" || !Array.isArray(ids) || !ids.includes(from)) return filter;
      return { ...(filter as Record<string, unknown>), ids: repointedIds(ids, from, to) };
    })
  };
}

function definitionNames(definition: unknown, id: string): boolean {
  const filters = (definition as { filters?: unknown } | null)?.filters;
  return (
    Array.isArray(filters) &&
    filters.some((filter: unknown) => {
      const { field, ids } = (filter ?? {}) as { field?: unknown; ids?: unknown };
      return field === "label" && Array.isArray(ids) && ids.includes(id);
    })
  );
}

/**
 * A queued change that names label `from` (task labels, List labels, a saved view's label
 * filter, a split copy's labels), naming label `to` instead, or null when it does not name
 * `from`. Use existing rewrites
 * a waiting change in place: the server never settled it, so it has no receipt to disagree with.
 * The base it expected (`previousLabelIds`, a view's expected definition) moves with it, since the
 * waiting change before it moved too.
 */
export function repointedLabelReferences<Mutation extends Record<string, unknown>>(
  mutation: Mutation,
  from: string,
  to: Reference
): Mutation | null {
  if (mutation.kind === "set-labels" || mutation.kind === "set-list-labels") {
    const labels = mutation.labels as Reference[];
    const previous = mutation.previousLabelIds as string[];
    if (!labels.some(({ id }) => id === from) && !previous.includes(from)) return null;
    return {
      ...mutation,
      labels: repointedLabels(labels, from, to),
      previousLabelIds: repointedIds(previous, from, to.id)
    };
  }
  if (mutation.kind === "saved-view-create") {
    const view = mutation.view as Record<string, unknown>;
    if (!definitionNames(view.definition, from)) return null;
    return {
      ...mutation,
      view: { ...view, definition: repointedDefinition(view.definition, from, to.id) }
    };
  }
  if (mutation.kind === "saved-view-update") {
    const values = mutation.values as Record<string, unknown>;
    const expected = mutation.expected as Record<string, unknown>;
    if (!definitionNames(values.definition, from) && !definitionNames(expected.definition, from)) {
      return null;
    }
    const repoint = (fields: Record<string, unknown>) =>
      "definition" in fields
        ? { ...fields, definition: repointedDefinition(fields.definition, from, to.id) }
        : fields;
    return { ...mutation, values: repoint(values), expected: repoint(expected) };
  }
  if (mutation.kind === "split-duration") {
    // The server copies the source's labels itself and ignores these; they are the copy's
    // labels on this device until the next pull, so they follow the source's re-pointed labels.
    const created = mutation.created as Record<string, unknown>;
    const labels = created.labels as Reference[];
    if (!labels.some(({ id }) => id === from)) return null;
    return { ...mutation, created: { ...created, labels: repointedLabels(labels, from, to) } };
  }
  return null;
}

/** The outbox's order key of a client sequence (`task-materialization`'s `sequenceKey`). */
const orderKey = (sequence: bigint) => sequence.toString().padStart(30, "0");

/**
 * Where Rename queues the create again: the last free position before the first change that
 * waits for it, so it uploads ahead of them all, whatever another tab queued after them; or
 * `fallback` when nothing waits. A position is taken by a queued record or by a set-aside one
 * that Restore to queue could put back. The refused create's own position is always free and
 * before its first waiting change, so one exists.
 */
export function renamedCreateOrderKey(
  firstWaitingKey: string | null,
  takenKeys: ReadonlySet<string>,
  fallback: string
): string {
  if (firstWaitingKey === null) return fallback;
  for (let sequence = BigInt(firstWaitingKey) - 1n; sequence > 0n; sequence -= 1n) {
    const key = orderKey(sequence);
    if (!takenKeys.has(key)) return key;
  }
  throw new Error("No queue position is free before the changes that wait for this create.");
}
