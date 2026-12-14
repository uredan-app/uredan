import {
  anchoredIndex,
  listSortOrder,
  normalizedLabelName,
  provisionalListSortKey,
  type OrderAnchors
} from "./anchored-order";
import {
  savedViewMoveMutationSchema,
  savedViewSetArchivedMutationSchema,
  savedViewUpdateMutationSchema,
  type SavedViewMutation
} from "./entities";
import type { SyncEntityPayloads } from "./entity-sync";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./primitives";

/**
 * Conflict Retry for saved-view edits (ADR 0055, Track B step B3). The replica's rebuilder
 * (`CONFLICT_RETRY_REBUILDERS`) and Review both run `planSavedViewRetry` over the saved views this
 * device shows (the server's with this device's queued changes folded in), so Review offers Retry
 * exactly where the rebuild queues. As for labels, a rebuild sends the owner's same intent with
 * the view's current revision and values as its base, and a `saved-view-create` is not retried.
 * The Tasks commands use the same order rules, so a move shows where the server puts it.
 */

/** What a saved-view Retry reads of one view. */
export type SavedViewRetryView = {
  id: string;
  name: string;
  /** The server's uniqueness rule: trimmed, NFKC, and lower case. */
  normalizedName: string;
  definition: Record<string, unknown>;
  sortKey: number;
  createdAt: string;
  archived: boolean;
  /** The view's latest entity revision, or null while its create is still queued. */
  revision: string | null;
};

/** A saved-view edit Retry can rebuild. */
export type SavedViewEdit = Exclude<SavedViewMutation, { kind: "saved-view-create" }>;

/** A rebuilt saved-view edit, ready for the replica to queue with its own IDs and sequence. */
export type SavedViewRetryMutation = SavedViewEdit extends infer Edit
  ? Edit extends SavedViewEdit
    ? Omit<Edit, "mutationId" | "clientId" | "clientSequence">
    : never
  : never;

/**
 * Why a saved-view edit cannot be rebuilt: the view is gone (`removed`), its create is still
 * queued (`not-synced`), or another view already has the name a rename sets (`name-taken`;
 * names are unique across every view, archived ones included).
 */
export type SavedViewRetryRefusal = "removed" | "not-synced" | "name-taken";

export type SavedViewRetryPlan =
  | { kind: "queue"; mutation: SavedViewRetryMutation }
  | { kind: "unchanged" }
  | { kind: "refused"; reason: SavedViewRetryRefusal };

const SAVED_VIEW_EDIT_SCHEMAS = {
  "saved-view-update": savedViewUpdateMutationSchema,
  "saved-view-move": savedViewMoveMutationSchema,
  "saved-view-set-archived": savedViewSetArchivedMutationSchema
} as const;

/** The saved-view edit a stored mutation holds, or null for any other kind or a malformed one. */
export function parseSavedViewEdit(mutation: unknown): SavedViewEdit | null {
  const kind = (mutation as { kind?: unknown } | null)?.kind;
  if (typeof kind !== "string" || !Object.hasOwn(SAVED_VIEW_EDIT_SCHEMAS, kind)) return null;
  const parsed =
    SAVED_VIEW_EDIT_SCHEMAS[kind as keyof typeof SAVED_VIEW_EDIT_SCHEMAS].safeParse(mutation);
  return parsed.success ? (parsed.data as SavedViewEdit) : null;
}

/** The saved views a Retry reads, by ID, from projected saved-view entities. */
export function savedViewRetryViews(
  records: readonly {
    id: string;
    entity: SyncEntityPayloads["saved-view"];
    revision: string | null;
  }[]
): Map<string, SavedViewRetryView> {
  return new Map(
    records.map(({ id, entity, revision }) => [
      id,
      {
        id,
        name: entity.name,
        normalizedName: normalizedLabelName(entity.name),
        definition: entity.definition,
        sortKey: entity.sortKey,
        createdAt: entity.createdAt,
        archived: entity.archivedAt !== null,
        revision
      }
    ])
  );
}

/** A JSON value with object keys sorted, so two definitions compare by content, as the server does. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Whether two saved-view field values are the same, comparing definitions by content. */
export function sameSavedViewValue(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

/** Whether another view than `viewId` already has `name`, archived views included. */
export function savedViewNameTaken(
  views: Iterable<Pick<SavedViewRetryView, "id" | "normalizedName">>,
  name: string,
  viewId: string
): boolean {
  const normalized = normalizedLabelName(name);
  return [...views].some((view) => view.id !== viewId && view.normalizedName === normalized);
}

/**
 * Where a move between `anchors` puts `view` among the other views in its archive state, as the
 * server places it, with the provisional key that shows it there until the server's arrives; or
 * null when the view already sits there.
 */
export function savedViewMove(
  views: Iterable<SavedViewRetryView>,
  view: SavedViewRetryView,
  anchors: OrderAnchors
): { sortKey: number } | null {
  const siblings = [...views]
    .filter((candidate) => candidate.id !== view.id && candidate.archived === view.archived)
    .sort(listSortOrder);
  const index = anchoredIndex(siblings, anchors);
  const previous = siblings[index - 1]?.sortKey;
  const next = siblings[index]?.sortKey;
  if (
    (previous === undefined || previous < view.sortKey) &&
    (next === undefined || view.sortKey < next)
  ) {
    return null;
  }
  return { sortKey: provisionalListSortKey(previous, next) };
}

/** Rebuilds one conflicted saved-view edit over the views this device shows now. */
export function planSavedViewRetry(
  change: SavedViewEdit,
  views: ReadonlyMap<string, SavedViewRetryView>
): SavedViewRetryPlan {
  const view = views.get(change.entityId);
  if (!view) return { kind: "refused", reason: "removed" };
  if (view.revision === null) return { kind: "refused", reason: "not-synced" };
  const base = {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    entityKind: "saved-view" as const,
    entityId: view.id,
    baseRevision: view.revision
  };
  switch (change.kind) {
    case "saved-view-update": {
      const fields = Object.keys(change.values) as (keyof typeof change.values)[];
      if (fields.every((field) => sameSavedViewValue(view[field], change.values[field]))) {
        return { kind: "unchanged" };
      }
      const name = change.values.name;
      if (name !== undefined && savedViewNameTaken(views.values(), name, view.id)) {
        return { kind: "refused", reason: "name-taken" };
      }
      return {
        kind: "queue",
        mutation: {
          ...base,
          kind: "saved-view-update",
          values: { ...change.values },
          expected: Object.fromEntries(fields.map((field) => [field, view[field]]))
        }
      };
    }
    case "saved-view-move": {
      const move = savedViewMove(views.values(), view, change);
      if (!move) return { kind: "unchanged" };
      return {
        kind: "queue",
        mutation: {
          ...base,
          kind: "saved-view-move",
          afterId: change.afterId,
          beforeId: change.beforeId,
          sortKey: move.sortKey,
          previousSortKey: view.sortKey
        }
      };
    }
    case "saved-view-set-archived": {
      if (view.archived === change.archived) return { kind: "unchanged" };
      return {
        kind: "queue",
        mutation: {
          ...base,
          kind: "saved-view-set-archived",
          archived: change.archived,
          previousArchived: view.archived
        }
      };
    }
  }
}
