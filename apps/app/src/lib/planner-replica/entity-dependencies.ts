import {
  SYNC_MUTATION_GATES,
  syncMutationRecordKeys,
  type SyncMutationGates
} from "../planner-sync-protocol";
import { outboxEntityKey, type PlannerReplicaConflict, type ReplicaOutboxRecord } from "./storage";

/**
 * ADR 0055, "Ordering and dependencies", on the client: a queued mutation that references an
 * entity whose create needs attention is held back and not uploaded, and so is every later
 * mutation of a held record. Queue review lists it under that create; removing the create from
 * the queue sets its dependents aside too.
 */

type MutationShape = {
  kind: string;
  taskId?: unknown;
  entityKind?: unknown;
  entityId?: unknown;
  listId?: unknown;
  labels?: unknown;
  label?: unknown;
  view?: unknown;
  values?: unknown;
};

/**
 * The records a mutation references besides the one it addresses: a task's List and labels,
 * a List-scoped label's List, and the Lists and labels a saved-view definition's filters name.
 */
export function referencedEntityKeys(mutation: MutationShape): string[] {
  if (mutation.kind === "assign-list" && typeof mutation.listId === "string") {
    return [`list:${mutation.listId}`];
  }
  if (mutation.kind === "set-labels" && Array.isArray(mutation.labels)) {
    return mutation.labels.flatMap((label: unknown) =>
      typeof label === "object" &&
      label !== null &&
      typeof (label as { id?: unknown }).id === "string"
        ? [`label:${(label as { id: string }).id}`]
        : []
    );
  }
  if (mutation.kind === "set-list-labels") return listLabelReferences(mutation);
  if (mutation.kind === "label-create") return labelScopeReference(mutation);
  if (mutation.kind === "saved-view-create" || mutation.kind === "saved-view-update") {
    return definitionReferences(mutation);
  }
  return [];
}

/**
 * Track B: a saved-view create or definition update names the Lists and labels in its `list` and
 * `label` filters (`ids`). A rename carries no definition, so it references nothing.
 */
function definitionReferences(mutation: MutationShape): string[] {
  const holder = (mutation.view ?? mutation.values) as { definition?: unknown } | undefined;
  const filters = (holder?.definition as { filters?: unknown } | undefined)?.filters;
  if (!Array.isArray(filters)) return [];
  return filters.flatMap((filter: unknown) => {
    const { field, ids } = (filter ?? {}) as { field?: unknown; ids?: unknown };
    if ((field !== "list" && field !== "label") || !Array.isArray(ids)) return [];
    return ids.filter((id): id is string => typeof id === "string").map((id) => `${field}:${id}`);
  });
}

/** Track B: a List-scoped label's create names its List. */
function labelScopeReference(mutation: MutationShape): string[] {
  const label = mutation.label;
  if (typeof label !== "object" || label === null) return [];
  const listId = (label as { listId?: unknown }).listId;
  return typeof listId === "string" ? [`list:${listId}`] : [];
}

/** Track C: a List-label assignment names its List and that List's labels. */
function listLabelReferences(mutation: MutationShape): string[] {
  const list = typeof mutation.listId === "string" ? [`list:${mutation.listId}`] : [];
  const labels = Array.isArray(mutation.labels)
    ? referencedEntityKeys({ kind: "set-labels", labels: mutation.labels })
    : [];
  return [...list, ...labels];
}

/** An entity-addressed create, such as Track B's `list-create`. */
export function isEntityCreate(mutation: MutationShape): boolean {
  return typeof mutation.entityKind === "string" && mutation.kind.endsWith("-create");
}

function conflictEntityKey(conflict: PlannerReplicaConflict): string {
  const mutation = conflict.mutation as unknown as MutationShape;
  if (conflict.entityKey) return conflict.entityKey;
  if (typeof mutation.entityKind === "string" && typeof mutation.entityId === "string") {
    return `${mutation.entityKind}:${mutation.entityId}`;
  }
  return `task:${conflict.taskId}`;
}

/**
 * Queued records held back from upload, each mapped to the mutation IDs of every entity create it
 * waits for, each once, in the order the record names them: the records it writes, then the
 * records it references. A create needs attention while it is a conflict, a rejection, or set
 * aside. A record waits for each create it references or writes, and for every create that
 * an earlier held record writing one of the same records waits for (its own record, plus the
 * records its gate's `recordKeys` declare), so discarding any one of them sets it aside.
 */
export function heldOutboxRecords(
  outbox: readonly ReplicaOutboxRecord[],
  conflicts: readonly PlannerReplicaConflict[],
  gates: SyncMutationGates = SYNC_MUTATION_GATES
): Map<string, readonly string[]> {
  const blockers = new Map<string, readonly string[]>();
  for (const conflict of conflicts) {
    if (!isEntityCreate(conflict.mutation as unknown as MutationShape)) continue;
    const key = conflictEntityKey(conflict);
    blockers.set(key, [...(blockers.get(key) ?? []), conflict.mutationId]);
  }
  const held = new Map<string, readonly string[]>();
  if (blockers.size === 0) return held;
  const ordered = [...outbox].sort((left, right) =>
    left.sequenceKey.localeCompare(right.sequenceKey)
  );
  for (const record of ordered) {
    const raw = record.mutation as unknown as Record<string, unknown>;
    const writes = [...new Set([outboxEntityKey(record), ...syncMutationRecordKeys(raw, gates)])];
    const keys = [...writes, ...referencedEntityKeys(record.mutation as unknown as MutationShape)];
    const waitsFor = [...new Set(keys.flatMap((key) => blockers.get(key) ?? []))];
    if (waitsFor.length === 0) continue;
    held.set(record.mutationId, waitsFor);
    // Later mutations of any record a held record writes wait for everything it waits for.
    for (const key of writes) blockers.set(key, waitsFor);
  }
  return held;
}

/**
 * Queued records a closed gate holds in this sync (ADR 0055, "Rollback"): those the server
 * answered with `deferred`, and every later record that writes or references a record one of
 * them writes. The server holds the same records, so the client skips them and uploads the
 * records behind them instead of resending the held ones.
 */
export function gateHeldOutboxRecords(
  outbox: readonly ReplicaOutboxRecord[],
  deferredMutationIds: ReadonlySet<string>,
  gates: SyncMutationGates = SYNC_MUTATION_GATES
): Set<string> {
  const held = new Set<string>();
  if (deferredMutationIds.size === 0) return held;
  const heldKeys = new Set<string>();
  const ordered = [...outbox].sort((left, right) =>
    left.sequenceKey.localeCompare(right.sequenceKey)
  );
  for (const record of ordered) {
    const raw = record.mutation as unknown as Record<string, unknown>;
    const writes = [...new Set([outboxEntityKey(record), ...syncMutationRecordKeys(raw, gates)])];
    const reads = referencedEntityKeys(record.mutation as unknown as MutationShape);
    if (
      !deferredMutationIds.has(record.mutationId) &&
      !writes.some((key) => heldKeys.has(key)) &&
      !reads.some((key) => heldKeys.has(key))
    ) {
      continue;
    }
    held.add(record.mutationId);
    for (const key of writes) heldKeys.add(key);
  }
  return held;
}

/**
 * Queued records a sync may upload now (ADR 0055 and ADR 0056, "Gating"): every record except
 * those held for an entity create needing attention, and every record of a file still waiting to
 * upload. An `add-attachment` waits until its upload records `pathname`, and so does any later
 * record of the same attachment; the task's other records are not held.
 */
export function uploadableOutboxRecords(
  outbox: readonly ReplicaOutboxRecord[],
  conflicts: readonly PlannerReplicaConflict[]
): ReplicaOutboxRecord[] {
  const held = heldOutboxRecords(outbox, conflicts);
  const waiting = new Set<unknown>();
  for (const { mutation } of outbox) {
    if (mutation.kind === "add-attachment" && mutation.pathname === null) {
      waiting.add(mutation.attachmentId);
    }
  }
  return outbox.filter(
    ({ mutationId, mutation }) =>
      !held.has(mutationId) && !waiting.has((mutation as { attachmentId?: unknown }).attachmentId)
  );
}
