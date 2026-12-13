import { canNestListUnder } from "../task-list-hierarchy";
import {
  listMoveMutationSchema,
  listSetArchivedMutationSchema,
  listUpdateMutationSchema,
  type ListMutation
} from "./entities";
import type { SyncEntityPayloads } from "./entity-sync";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./primitives";

/**
 * Conflict Retry for List edits (ADR 0055, Track B). The replica's rebuilder
 * (`CONFLICT_RETRY_REBUILDERS`) and Review both run `planListRetry` over the Lists this device
 * shows, the server's Lists with this device's queued changes folded in, so Review offers Retry
 * exactly where the rebuild queues.
 *
 * A rebuild sends the owner's same intent with the List's current revision and values as its base:
 * every field the owner changed, the same destination and neighbours, the same archived state. It
 * never sends less. A change it cannot rebuild stays for Discard. A `list-create` is not retried:
 * the changes waiting for it were queued before it, so a create queued again would upload after
 * them.
 */

/** What a List Retry reads of one List. */
export type ListRetryList = {
  id: string;
  name: string;
  icon: string | null;
  colorToken: string | null;
  parentListId: string | null;
  sortKey: number;
  /** When the List was created: the server's order among equal sort keys. */
  createdAt: string;
  archived: boolean;
  /** The List's latest entity revision, or null while its create is still queued. */
  revision: string | null;
};

/** A List edit Retry can rebuild. */
export type ListEdit = Exclude<ListMutation, { kind: "list-create" }>;

/** A rebuilt List edit, ready for the replica to queue with its own IDs and sequence. */
export type ListRetryMutation = ListEdit extends infer Edit
  ? Edit extends ListEdit
    ? Omit<Edit, "mutationId" | "clientId" | "clientSequence">
    : never
  : never;

/**
 * Why a List edit cannot be rebuilt:
 *
 * - `removed`: the List is gone;
 * - `not-synced`: the List's create is still queued, so there is no revision to base a change on;
 * - `destination-missing`: a move's destination List is gone;
 * - `destination-archived`: a move's destination List is archived;
 * - `destination-nesting`: the move would put the List inside itself, or nest Lists more than
 *   four levels deep.
 */
export type ListRetryRefusal =
  "removed" | "not-synced" | "destination-missing" | "destination-archived" | "destination-nesting";

export type ListRetryPlan =
  | { kind: "queue"; mutation: ListRetryMutation }
  | { kind: "unchanged" }
  | { kind: "refused"; reason: ListRetryRefusal };

const LIST_EDIT_SCHEMAS = {
  "list-update": listUpdateMutationSchema,
  "list-move": listMoveMutationSchema,
  "list-set-archived": listSetArchivedMutationSchema
} as const;

/** The List edit a stored mutation holds, or null for any other kind or a malformed one. */
export function parseListEdit(mutation: unknown): ListEdit | null {
  const kind = (mutation as { kind?: unknown } | null)?.kind;
  if (typeof kind !== "string" || !Object.hasOwn(LIST_EDIT_SCHEMAS, kind)) return null;
  const parsed = LIST_EDIT_SCHEMAS[kind as keyof typeof LIST_EDIT_SCHEMAS].safeParse(mutation);
  return parsed.success ? (parsed.data as ListEdit) : null;
}

/** The Lists a Retry reads, by ID, from projected List entities. */
export function listRetryLists(
  records: readonly {
    id: string;
    entity: SyncEntityPayloads["list"];
    revision: string | null;
  }[]
): Map<string, ListRetryList> {
  return new Map(
    records.map(({ id, entity, revision }) => [
      id,
      {
        id,
        name: entity.name,
        icon: entity.icon,
        colorToken: entity.colorToken,
        parentListId: entity.parentListId,
        sortKey: entity.sortKey,
        createdAt: entity.createdAt,
        archived: entity.archivedAt !== null,
        revision
      }
    ])
  );
}

/** Rebuilds one conflicted List edit over the Lists this device shows now. */
export function planListRetry(
  change: ListEdit,
  lists: ReadonlyMap<string, ListRetryList>
): ListRetryPlan {
  const list = lists.get(change.entityId);
  if (!list) return { kind: "refused", reason: "removed" };
  if (list.revision === null) return { kind: "refused", reason: "not-synced" };
  const base = {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    entityKind: "list" as const,
    entityId: list.id,
    baseRevision: list.revision
  };
  switch (change.kind) {
    case "list-update": {
      const fields = Object.keys(change.values) as (keyof typeof change.values)[];
      if (fields.every((field) => list[field] === change.values[field])) {
        return { kind: "unchanged" };
      }
      return {
        kind: "queue",
        mutation: {
          ...base,
          kind: "list-update",
          values: { ...change.values },
          expected: Object.fromEntries(fields.map((field) => [field, list[field]]))
        }
      };
    }
    case "list-move": {
      const destination = change.parentListId;
      if (destination !== null) {
        const parent = lists.get(destination);
        if (!parent) return { kind: "refused", reason: "destination-missing" };
        if (parent.archived) return { kind: "refused", reason: "destination-archived" };
        // The server checks the active Lists and the moving List itself.
        const nodes = [...lists.values()].filter(
          (candidate) => !candidate.archived || candidate.id === list.id
        );
        if (!canNestListUnder(nodes, list.id, destination)) {
          return { kind: "refused", reason: "destination-nesting" };
        }
      }
      const siblings = [...lists.values()]
        .filter(
          (candidate) =>
            candidate.id !== list.id &&
            !candidate.archived &&
            candidate.parentListId === destination
        )
        .sort(listSortOrder);
      const index = anchoredIndex(siblings, change);
      const previous = siblings[index - 1]?.sortKey;
      const next = siblings[index]?.sortKey;
      if (
        list.parentListId === destination &&
        (previous === undefined || previous < list.sortKey) &&
        (next === undefined || list.sortKey < next)
      ) {
        return { kind: "unchanged" };
      }
      return {
        kind: "queue",
        mutation: {
          ...base,
          kind: "list-move",
          parentListId: destination,
          previousParentListId: list.parentListId,
          afterId: change.afterId,
          beforeId: change.beforeId,
          // Provisional: it places the List in this device's projection until the server's key,
          // computed from the same anchors, arrives.
          sortKey:
            previous === undefined && next === undefined
              ? ANCHORED_ORDER_STEP
              : previous === undefined
                ? next! - ANCHORED_ORDER_STEP
                : next === undefined
                  ? previous + ANCHORED_ORDER_STEP
                  : previous + (next - previous) / 2,
          previousSortKey: list.sortKey
        }
      };
    }
    case "list-set-archived": {
      if (list.archived === change.archived) return { kind: "unchanged" };
      return {
        kind: "queue",
        mutation: {
          ...base,
          kind: "list-set-archived",
          archived: change.archived,
          previousArchived: list.archived
        }
      };
    }
  }
}

/** The server's order of sibling Lists: by sort key, then creation, then ID. */
function listSortOrder(left: ListRetryList, right: ListRetryList): number {
  if (left.sortKey !== right.sortKey) return left.sortKey - right.sortKey;
  const created = Date.parse(left.createdAt) - Date.parse(right.createdAt);
  if (created !== 0) return created;
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

/** The key step of an anchored sibling set, as the server uses it. */
const ANCHORED_ORDER_STEP = 1024;

/**
 * Where a moved List goes among its destination's siblings, with the server's fallbacks: after
 * `afterId` while it is a sibling, else before `beforeId`, else the start when the move named no
 * `afterId`, else the end.
 */
function anchoredIndex(
  siblings: readonly { id: string }[],
  anchors: { afterId: string | null; beforeId: string | null }
): number {
  if (anchors.afterId !== null) {
    const after = siblings.findIndex(({ id }) => id === anchors.afterId);
    if (after >= 0) return after + 1;
  }
  if (anchors.beforeId !== null) {
    const before = siblings.findIndex(({ id }) => id === anchors.beforeId);
    if (before >= 0) return before;
  }
  if (anchors.afterId === null && anchors.beforeId !== null) return 0;
  return siblings.length;
}
