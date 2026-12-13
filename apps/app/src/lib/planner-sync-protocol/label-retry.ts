import {
  anchoredIndex,
  labelAlreadyAt,
  labelMoveSortKeys,
  labelSortOrder,
  normalizedLabelName
} from "./anchored-order";
import {
  labelMoveMutationSchema,
  labelSetArchivedMutationSchema,
  labelUpdateMutationSchema,
  type LabelMutation
} from "./entities";
import type { SyncEntityPayloads } from "./entity-sync";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./primitives";

/**
 * Conflict Retry for label edits (ADR 0055, Track B step B2), global and List-scoped. The
 * replica's rebuilder (`CONFLICT_RETRY_REBUILDERS`) and Review both run `planLabelRetry` over the
 * labels and Lists this device shows (the server's with this device's queued changes folded in),
 * so Review offers Retry exactly where the rebuild queues.
 *
 * A rebuild sends the owner's same intent with the label's current revision and values as its
 * base: every field the owner changed, the same neighbours, the same archived state. It never
 * sends less. A change it cannot rebuild stays for Discard. A `label-create` is not retried: the
 * changes waiting for it were queued before it, so a create queued again would upload after them.
 */

/** What a label Retry reads of one label. */
export type LabelRetryLabel = {
  id: string;
  /** A List-scoped label's List; null for a global label. Fixed at creation. */
  listId: string | null;
  name: string;
  normalizedName: string;
  icon: string | null;
  colorToken: string;
  sortKey: number | null;
  archived: boolean;
  /** The label's latest entity revision, or null while its create is still queued. */
  revision: string | null;
};

/** What a label Retry reads of the label's List. */
export type LabelRetryList = { archived: boolean };

/** A label edit Retry can rebuild. */
export type LabelEdit = Exclude<LabelMutation, { kind: "label-create" }>;

/** A rebuilt label edit, ready for the replica to queue with its own IDs and sequence. */
export type LabelRetryMutation = LabelEdit extends infer Edit
  ? Edit extends LabelEdit
    ? Omit<Edit, "mutationId" | "clientId" | "clientSequence">
    : never
  : never;

/**
 * Why a label edit cannot be rebuilt:
 *
 * - `removed`: the label is gone;
 * - `not-synced`: the label's create is still queued, so there is no revision to base a change on;
 * - `list-missing`: a List-scoped label's List is gone, so the server refuses every change to it;
 * - `list-archived`: its List is archived, which also refuses every change until it is restored;
 * - `name-taken`: another label already has the name a rename sets. Names are unique across all
 *   of the owner's labels, archived ones included.
 */
export type LabelRetryRefusal =
  "removed" | "not-synced" | "list-missing" | "list-archived" | "name-taken";

export type LabelRetryPlan =
  | { kind: "queue"; mutation: LabelRetryMutation }
  | { kind: "unchanged" }
  | { kind: "refused"; reason: LabelRetryRefusal };

const LABEL_EDIT_SCHEMAS = {
  "label-update": labelUpdateMutationSchema,
  "label-move": labelMoveMutationSchema,
  "label-set-archived": labelSetArchivedMutationSchema
} as const;

/** The label edit a stored mutation holds, or null for any other kind or a malformed one. */
export function parseLabelEdit(mutation: unknown): LabelEdit | null {
  const kind = (mutation as { kind?: unknown } | null)?.kind;
  if (typeof kind !== "string" || !Object.hasOwn(LABEL_EDIT_SCHEMAS, kind)) return null;
  const parsed = LABEL_EDIT_SCHEMAS[kind as keyof typeof LABEL_EDIT_SCHEMAS].safeParse(mutation);
  return parsed.success ? (parsed.data as LabelEdit) : null;
}

/** The labels a Retry reads, by ID, from projected label entities. */
export function labelRetryLabels(
  records: readonly {
    id: string;
    entity: SyncEntityPayloads["label"];
    revision: string | null;
  }[]
): Map<string, LabelRetryLabel> {
  return new Map(
    records.map(({ id, entity, revision }) => [
      id,
      {
        id,
        listId: entity.listId,
        name: entity.name,
        normalizedName: entity.normalizedName,
        icon: entity.icon,
        colorToken: entity.colorToken,
        sortKey: entity.sortKey,
        archived: entity.archivedAt !== null,
        revision
      }
    ])
  );
}

/**
 * Rebuilds one conflicted label edit over the labels this device shows now. `lists` holds the
 * Lists this device shows; without them a List-scoped label's List is left for the server to
 * check.
 */
export function planLabelRetry(
  change: LabelEdit,
  labels: ReadonlyMap<string, LabelRetryLabel>,
  lists: ReadonlyMap<string, LabelRetryList> | null
): LabelRetryPlan {
  const label = labels.get(change.entityId);
  if (!label) return { kind: "refused", reason: "removed" };
  if (label.revision === null) return { kind: "refused", reason: "not-synced" };
  if (label.listId !== null && lists) {
    const list = lists.get(label.listId);
    if (!list) return { kind: "refused", reason: "list-missing" };
    if (list.archived) return { kind: "refused", reason: "list-archived" };
  }
  const base = {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    entityKind: "label" as const,
    entityId: label.id,
    baseRevision: label.revision
  };
  switch (change.kind) {
    case "label-update": {
      const fields = Object.keys(change.values) as (keyof typeof change.values)[];
      if (fields.every((field) => label[field] === change.values[field])) {
        return { kind: "unchanged" };
      }
      const name = change.values.name;
      if (name !== undefined) {
        const normalized = normalizedLabelName(name);
        const taken = [...labels.values()].some(
          (other) => other.id !== label.id && other.normalizedName === normalized
        );
        if (taken) return { kind: "refused", reason: "name-taken" };
      }
      return {
        kind: "queue",
        mutation: {
          ...base,
          kind: "label-update",
          values: { ...change.values },
          expected: Object.fromEntries(fields.map((field) => [field, label[field]]))
        }
      };
    }
    case "label-move": {
      const siblings = [...labels.values()]
        .filter(
          (candidate) =>
            candidate.id !== label.id && !candidate.archived && candidate.listId === label.listId
        )
        .sort(labelSortOrder);
      const index = anchoredIndex(siblings, change);
      if (labelAlreadyAt(label, siblings, index)) return { kind: "unchanged" };
      return {
        kind: "queue",
        mutation: {
          ...base,
          kind: "label-move",
          afterId: change.afterId,
          beforeId: change.beforeId,
          // Provisional, as the server keys it: it places the label in this device's projection
          // until the server's key, computed from the same anchors, arrives.
          sortKey: labelMoveSortKeys(siblings, label.id, index).get(label.id)!,
          previousSortKey: label.sortKey
        }
      };
    }
    case "label-set-archived": {
      if (label.archived === change.archived) return { kind: "unchanged" };
      return {
        kind: "queue",
        mutation: {
          ...base,
          kind: "label-set-archived",
          archived: change.archived,
          previousArchived: label.archived
        }
      };
    }
  }
}
