import type { SyncEntityKind, SyncMutation } from "../planner-sync-protocol";
import { rebuildListLabelAssignment } from "../planner-sync-protocol/list-labels";
import { resolveStatusChoice } from "../planner-sync-protocol/status";
import type { ProjectedEntityRecord } from "./entity-projection";
import type {
  PlannerReplicaMutationInput,
  PlannerReplicaWrite,
  PlannerReplicaWriteResult
} from "./task-operations";

/** What a conflict Retry reads and writes on the replica. */
export type ConflictRetryReplica = {
  readProjectedEntities<Kind extends SyncEntityKind>(
    kind: Kind
  ): Promise<ProjectedEntityRecord<Kind>[] | null>;
  write<T>(
    command: (write: PlannerReplicaWrite) => Promise<T> | T
  ): Promise<PlannerReplicaWriteResult<T>>;
};

/**
 * How a Retry ended:
 *
 * - `queued`: the rebuilt change is queued, so the conflict resolves;
 * - `unchanged`: the task already shows the change, so nothing is queued and the conflict
 *   resolves;
 * - `unavailable`: the change cannot be rebuilt on this device, so the conflict stays in Review,
 *   where Discard still removes it.
 */
export type ConflictRetryOutcome = "queued" | "unchanged" | "unavailable";

type RetryKind = SyncMutation["kind"];

/** Rebuilds one conflicted change over the task as this device shows it now, in one write. */
export type ConflictRetryRebuilder<Kind extends RetryKind = RetryKind> = (
  mutation: Extract<SyncMutation, { kind: Kind }>,
  replica: ConflictRetryReplica
) => Promise<ConflictRetryOutcome>;

/**
 * Conflict Retry for mutation kinds the replica has no command of its own for. `resolveConflict`
 * consults this before its built-in kinds; a kind without an entry keeps the built-in path. Each
 * entry rebuilds the change from the owner's intent and the replica's current state, like the
 * built-in kinds do, rather than resending the rejected expectations.
 *
 * Later protocol tracks register their kinds here (append-only), keeping each rebuild pure in
 * their protocol module.
 */
export const CONFLICT_RETRY_REBUILDERS: {
  readonly [Kind in RetryKind]?: ConflictRetryRebuilder<Kind>;
} = {
  // ADR 0032, 2026-11-08 amendment: the same status definition, resolved again against the
  // cached workflow, with the catalog, category, and previous status the task has now.
  "set-status": async (mutation, replica) => {
    const catalogs = await replica.readProjectedEntities("status-catalog");
    if (!catalogs) return "unavailable";
    const { result } = await replica.write(async (write): Promise<ConflictRetryOutcome> => {
      const task = await write.get(mutation.taskId);
      if (!task) return "unavailable";
      let choice = resolveStatusChoice(task, mutation.statusId, catalogs);
      let reopened = false;
      if (choice.kind === "online-only") {
        // A non-Complete status on a completed recurring occurrence reopens it. Sync refuses
        // that through `set-status` (the `completion` conflict), so Retry reopens through
        // `set-completion`, which owns recurrence, and then chooses the status, in one write.
        // The workflow checks already passed, so the second choice queues or is unchanged.
        choice = resolveStatusChoice(
          await write.setCompletion(task.id, false),
          mutation.statusId,
          catalogs
        );
        reopened = true;
      }
      if (choice.kind === "queue") {
        await write.append(choice.mutation as PlannerReplicaMutationInput);
        return "queued";
      }
      if (reopened) return "queued";
      return choice.kind === "unchanged" ? "unchanged" : "unavailable";
    });
    return result;
  },
  // ADR 0026, 2026-11-08 amendment: the same labels for the same List, from the task's current
  // assignments from that List.
  "set-list-labels": async (mutation, replica) => {
    const labels = await replica.readProjectedEntities("label");
    if (!labels) return "unavailable";
    const { result } = await replica.write(async (write): Promise<ConflictRetryOutcome> => {
      const task = await write.get(mutation.taskId);
      if (!task) return "unavailable";
      const rebuilt = rebuildListLabelAssignment(task, mutation, labels);
      if (rebuilt.kind !== "queue") return rebuilt.kind;
      await write.append(rebuilt.mutation as PlannerReplicaMutationInput);
      return "queued";
    });
    return result;
  }
};

/**
 * Retries a conflicted change through its `CONFLICT_RETRY_REBUILDERS` entry, or returns null when
 * its kind has none.
 */
export async function retryRegisteredConflict(
  mutation: { kind: string },
  replica: ConflictRetryReplica
): Promise<ConflictRetryOutcome | null> {
  if (!Object.hasOwn(CONFLICT_RETRY_REBUILDERS, mutation.kind)) return null;
  const rebuild = (CONFLICT_RETRY_REBUILDERS as Record<string, ConflictRetryRebuilder>)[
    mutation.kind
  ]!;
  return await rebuild(mutation as SyncMutation, replica);
}
