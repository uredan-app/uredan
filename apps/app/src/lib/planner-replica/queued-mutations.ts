import {
  isSyncEntityMutation,
  syncEntityMutationShapeSchema,
  syncMutationSchema,
  type PlannerSyncMutation,
  type SyncEntityKind,
  type SyncEntityMutation,
  type SyncTask
} from "../planner-sync-protocol";
import { readEntity } from "./entities";
import type { ReplicaTransactionTables } from "./storage";
import { applyMutationToRow, mutationFields, mutationRowIds } from "./task-materialization";

/**
 * The outbox holds task-addressed and entity-addressed mutations (ADR 0055). These helpers read
 * either kind, so code that rebuilds task rows from the queue never needs to tell them apart.
 */

/**
 * Wire form of queued intent. A valid task mutation is uploaded in its parsed v1 form,
 * byte-for-byte what earlier builds sent, so its receipt hash matches across client versions.
 * One this build cannot parse goes up as stored for the server to settle on its own instead of
 * blocking the queue here.
 *
 * An entity mutation (ADR 0055) is always uploaded exactly as stored: it was stored in its
 * parsed form when queued, and re-parsing it with a later build's schema could add a defaulted
 * field, so a retry of an applied mutation would no longer match its receipt.
 */
export function uploadedMutation(mutation: PlannerSyncMutation): PlannerSyncMutation {
  if (isSyncEntityMutation(mutation)) return mutation;
  const parsed = syncMutationSchema.safeParse(mutation);
  return parsed.success ? parsed.data : mutation;
}

/** Task rows a queued mutation writes; an entity mutation writes none. */
export function queuedRowIds(mutation: PlannerSyncMutation): readonly string[] {
  return isSyncEntityMutation(mutation) ? [] : mutationRowIds(mutation);
}

/** A queued mutation applied to one task row; an entity mutation leaves every row unchanged. */
export function applyQueuedToRow(
  task: SyncTask | null,
  mutation: PlannerSyncMutation,
  at: string,
  rowId: string
): SyncTask | null {
  return isSyncEntityMutation(mutation) ? task : applyMutationToRow(task, mutation, at, rowId);
}

/** The task fields a queued mutation changes; an entity mutation changes none. */
export function queuedFields(mutation: PlannerSyncMutation): string[] {
  return isSyncEntityMutation(mutation) ? [] : mutationFields(mutation);
}

/** Validates a queued mutation restored from Set aside, by its address. */
export function parseQueuedMutation(mutation: PlannerSyncMutation): void {
  if (isSyncEntityMutation(mutation)) syncEntityMutationShapeSchema.parse(mutation);
  else syncMutationSchema.parse(mutation);
}

/** How queue review names a record of each entity kind when it has no name of its own. */
export const SYNC_ENTITY_KIND_LABELS: Readonly<Record<SyncEntityKind, string>> = {
  list: "List",
  label: "Label",
  "saved-view": "Saved view",
  "planner-preferences": "Planner preferences",
  "trashed-task": "Task in Trash",
  attachment: "Attachment",
  "status-catalog": "Status workflow"
};

/** The kind label of a mutation's entity, or a generic one for a kind this build does not know. */
export function entityKindLabel(kind: string): string {
  return SYNC_ENTITY_KIND_LABELS[kind as SyncEntityKind] ?? "Planner item";
}

function nameOf(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const { name, task, list, label, view, values } = value as {
    name?: unknown;
    task?: unknown;
    list?: unknown;
    label?: unknown;
    view?: unknown;
    values?: unknown;
  };
  if (typeof name === "string" && name.trim()) return name;
  if (typeof task === "object" && task !== null) {
    const title = (task as { title?: unknown }).title;
    if (typeof title === "string" && title.trim()) return title;
  }
  // A `list-create` sets its name in `list`, a `label-create` in `label`, a
  // `saved-view-create` in `view`, and an update in `values` (Track B).
  for (const nested of [list, label, view, values]) {
    const nestedName = (nested as { name?: unknown } | null | undefined)?.name;
    if (typeof nestedName === "string" && nestedName.trim()) return nestedName;
  }
  return null;
}

/**
 * The title queue review shows for an entity mutation: the name the mutation sets, else the name
 * stored for the entity, else its kind label.
 */
export function entityMutationTitle(mutation: SyncEntityMutation, stored: unknown): string {
  return nameOf(mutation) ?? nameOf(stored) ?? entityKindLabel(mutation.entityKind);
}

/**
 * Reads the stored entity a mutation addresses and returns its queue-review title. The
 * transaction must include the entity stores.
 */
export async function storedEntityMutationTitle(
  tables: ReplicaTransactionTables,
  ownerId: string,
  mutation: SyncEntityMutation
): Promise<string> {
  const record = await readEntity(tables, ownerId, mutation.entityKind, mutation.entityId);
  return entityMutationTitle(mutation, record?.entity);
}
