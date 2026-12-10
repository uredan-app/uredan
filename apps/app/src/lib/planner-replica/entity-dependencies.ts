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
};

/**
 * The records a mutation references besides the one it addresses. Tracks B to D extend this
 * with `set-list-labels`, a List-scoped `label-create`, and saved-view definitions.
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
  return [];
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
 * Queued records held back from upload, each mapped to the mutation ID of the entity create it
 * waits for. A create needs attention while it is a conflict, a rejection, or set aside.
 */
export function heldOutboxRecords(
  outbox: readonly ReplicaOutboxRecord[],
  conflicts: readonly PlannerReplicaConflict[]
): Map<string, string> {
  const blockers = new Map<string, string>();
  for (const conflict of conflicts) {
    if (!isEntityCreate(conflict.mutation as unknown as MutationShape)) continue;
    blockers.set(conflictEntityKey(conflict), conflict.mutationId);
  }
  const held = new Map<string, string>();
  if (blockers.size === 0) return held;
  const ordered = [...outbox].sort((left, right) =>
    left.sequenceKey.localeCompare(right.sequenceKey)
  );
  for (const record of ordered) {
    const own = outboxEntityKey(record);
    const keys = [own, ...referencedEntityKeys(record.mutation as unknown as MutationShape)];
    const blocker = keys.map((key) => blockers.get(key)).find((value) => value !== undefined);
    if (blocker === undefined) continue;
    held.set(record.mutationId, blocker);
    // Later mutations of a held record's own entity wait with it.
    if (!blockers.has(own)) blockers.set(own, blocker);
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
