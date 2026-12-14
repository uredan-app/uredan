import { checklistPosition } from "../checklist-rules";
import type {
  PlannerSyncMutation,
  SyncEntityKind,
  SyncEntityMutation,
  SyncMutation,
  SyncTask
} from "../planner-sync-protocol";
import {
  compareInServerOrder,
  groupAsChecklistMutation,
  groupRetryDestination,
  groupRetryRefusal,
  planChecklistAddRetry,
  planChecklistRemoveRetry,
  planChecklistReorderRetry
} from "../planner-sync-protocol/checklists";
import type { SyncEntityMutationKind } from "../planner-sync-protocol/entity-sync";
import { rebuildListLabelAssignment } from "../planner-sync-protocol/list-labels";
import { listRetryLists, parseListEdit, planListRetry } from "../planner-sync-protocol/list-retry";
import { restoredCopy, restoredCopyTaskId } from "../planner-sync-protocol/restore-retry";
import {
  labelRetryLabels,
  parseLabelEdit,
  planLabelRetry
} from "../planner-sync-protocol/label-retry";
import {
  parseSavedViewEdit,
  planSavedViewRetry,
  savedViewRetryViews
} from "../planner-sync-protocol/saved-view-retry";
import {
  effectiveStatusCatalog,
  planStatusRetry,
  queuedShownStatusChange
} from "../planner-sync-protocol/status";
import { appendAttachmentAdd, attachmentChangeBaseRevision } from "./attachment-blobs";
import type { ProjectedEntityRecord } from "./entity-projection";
import { ReplicaAttachmentFileMissingError, type PlannerReplicaSnapshot } from "./storage";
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
  getSnapshot(): Pick<PlannerReplicaSnapshot, "queuedChanges" | "pendingCreates">;
  /** The tasks of one placement, as Group again reads the unplaced tasks for its parent. */
  getGroupTasks(placement: {
    plannedDate: string | null;
    backlogWeekStart: string | null;
  }): readonly { id: string }[];
  /** The tasks of one List, as Group again reads the tasks in no List for its parent. */
  getListTasks(listId: string | null): readonly { id: string }[];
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

/** A task- or entity-addressed mutation kind (ADR 0055). */
type RetryKind = SyncMutation["kind"] | SyncEntityMutationKind;

/**
 * The mutation a kind's rebuilder receives: a task kind's own shape, or the entity-addressed
 * shape, whose kind's own schema validates the rest.
 */
type RetryMutation<Kind extends RetryKind> = Kind extends SyncMutation["kind"]
  ? Extract<SyncMutation, { kind: Kind }>
  : SyncEntityMutation;

/** Rebuilds one conflicted change over what this device shows now, in one write. */
export type ConflictRetryRebuilder<Kind extends RetryKind = RetryKind> = (
  mutation: RetryMutation<Kind>,
  replica: ConflictRetryReplica
) => Promise<ConflictRetryOutcome>;

/**
 * Conflict Retry for mutation kinds the replica has no command of its own for, task- or
 * entity-addressed. `resolveConflict` consults this first, before it needs a task row, and a
 * registered kind never reaches the built-in kinds, so no change is applied twice. A kind
 * without an entry keeps the built-in path. Each entry rebuilds the change from the owner's
 * intent and the replica's current state, like the built-in kinds do, rather than resending the
 * rejected expectations.
 *
 * Later protocol tracks register their kinds here (append-only), keeping each rebuild pure in
 * their protocol module.
 */
export const CONFLICT_RETRY_REBUILDERS: {
  readonly [Kind in RetryKind]?: ConflictRetryRebuilder<Kind>;
} = {
  // ADR 0032, 2026-11-08 amendment: the same status definition, resolved again against the
  // cached workflow, with the catalog, category, and previous status the task has now
  // (`planStatusRetry`, which Review also runs).
  "set-status": async (mutation, replica) => {
    const catalogs = await replica.readProjectedEntities("status-catalog");
    if (!catalogs) return "unavailable";
    const { result } = await replica.write(async (write): Promise<ConflictRetryOutcome> => {
      const task = await write.get(mutation.taskId);
      if (!task) return "unavailable";
      // After a queued List move or completion change, only the server's row can say which
      // status the task shows (`queuedShownStatusChange`).
      const { queuedChanges, pendingCreates } = replica.getSnapshot();
      const shownStatusPending = queuedShownStatusChange(task.id, queuedChanges, pendingCreates);
      const plan = planStatusRetry(
        { ...task, shownStatusPending },
        mutation,
        effectiveStatusCatalog(catalogs, task.listId)
      );
      if (plan.kind === "unchanged") return "unchanged";
      if (plan.kind !== "queue") return "unavailable";
      // A non-Complete status on a completed recurring occurrence reopens it. Sync refuses that
      // through `set-status` (the `completion` conflict), so Retry reopens through
      // `set-completion`, which owns recurrence, and then chooses the status, in one write.
      if (plan.reopen) await write.setCompletion(task.id, false);
      await write.append(plan.mutation as PlannerReplicaMutationInput);
      return "queued";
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
  },
  // ADR 0034, 2026-11-08 amendment: the same items between the same neighbours, under the parent
  // this device shows now (`planChecklistAddRetry`, which Review also runs). A rule the parent
  // now breaks keeps the conflict for Discard rather than adding fewer items.
  "checklist-add": async (mutation, replica) => {
    const { result } = await replica.write(async (write): Promise<ConflictRetryOutcome> => {
      const parent = await write.get(mutation.taskId);
      if (!parent) return "unavailable";
      const plan = planChecklistAddRetry(parent, mutation);
      if (plan.kind === "unchanged") return "unchanged";
      if (plan.kind !== "queue") return "unavailable";
      await write.append(plan.mutation as PlannerReplicaMutationInput);
      return "queued";
    });
    return result;
  },
  // ADR 0034, 2026-11-08 amendment: the same item between the same neighbours, under the parent
  // this device shows now (`planChecklistReorderRetry`, which Review also runs). An item that
  // left the checklist, or is already in place, resolves with nothing to move.
  "checklist-reorder": async (mutation, replica) => {
    const { result } = await replica.write(async (write): Promise<ConflictRetryOutcome> => {
      const parent = await write.get(mutation.taskId);
      if (!parent) return "unavailable";
      const plan = planChecklistReorderRetry(parent, mutation);
      if (plan.kind === "unchanged") return "unchanged";
      await write.append(plan.mutation as PlannerReplicaMutationInput);
      return "queued";
    });
    return result;
  },
  // ADR 0034, 2026-11-08 amendment: the same item removed again, under the parent this device
  // shows now (`planChecklistRemoveRetry`, which Review also runs). An item that left the
  // checklist resolves with nothing to remove.
  "checklist-remove": async (mutation, replica) => {
    const { result } = await replica.write(async (write): Promise<ConflictRetryOutcome> => {
      const parent = await write.get(mutation.taskId);
      if (!parent) return "unavailable";
      const plan = planChecklistRemoveRetry(parent, mutation);
      if (plan.kind === "unchanged") return "unchanged";
      await write.append(plan.mutation as PlannerReplicaMutationInput);
      return "queued";
    });
    return result;
  },
  // ADR 0034, 2026-11-08 amendment: Group again. The same tasks, in the same order, under the same
  // title, parent, and item IDs, grouped as this device shows them now: the parent takes their
  // current placement and List, as a first group would (`groupAsChecklistMutation`, which the
  // command also runs). A source this device no longer holds, or one a grouping rule now
  // refuses, keeps the conflict for Discard (`groupRetryRefusal`): Group again never groups
  // fewer tasks than the owner chose. So do sources that no longer share the day or List they
  // shared when grouped (`groupRetryDestination`, which Review also runs): grouping them would
  // pull them out of where another device put them.
  "group-as-checklist": async (mutation, replica) => {
    const { result } = await replica.write(async (write): Promise<ConflictRetryOutcome> => {
      if (await write.get(mutation.taskId)) return "unavailable";
      const rows = await Promise.all(mutation.sources.map(({ taskId }) => write.get(taskId)));
      if (groupRetryRefusal(rows) !== null) return "unavailable";
      const sources = rows as SyncTask[];
      const destination = groupRetryDestination(mutation.sources, sources);
      if (destination.kind === "apart") return "unavailable";
      const plan = destination.plan;
      const inOrder = async (
        tasks: readonly { id: string }[],
        key: (task: SyncTask) => string | number
      ) =>
        (await Promise.all(tasks.map(({ id }) => write.get(id))))
          .filter((row): row is SyncTask => row !== null)
          .sort((left, right) => compareInServerOrder(left, right, key));
      const rebuilt = groupAsChecklistMutation({
        parentId: mutation.taskId,
        title: mutation.title,
        sources,
        itemIds: mutation.sources.map(({ itemId }) => itemId),
        plan,
        unplacedOrder: plan.placement
          ? []
          : await inOrder(
              replica.getGroupTasks({ plannedDate: null, backlogWeekStart: null }),
              (row) => row.positionKey
            ),
        braindumpOrder: plan.sharesList
          ? []
          : await inOrder(
              replica.getListTasks(null),
              (row) => checklistPosition(row).organizationSortKey
            )
      });
      await write.append(rebuilt as PlannerReplicaMutationInput);
      return "queued";
    });
    return result;
  },
  // ADR 0056, "Conflicts and recovery": Upload again. The same file is queued again, and the write
  // resets its upload, so the transfer uploads it from this device before the add is sent; an
  // object the server refused, or queued for deletion, is never sent again. With the task or the
  // file gone from this device, the add stays in Review for Discard. A task in Trash counts while
  // `trashed-task` is served, as for a new add: `appendAttachmentAdd` bases it on the stored Trash
  // row's revision. When the server's rows already show the attachment, nothing is queued, and the
  // sweep deletes the device copy.
  "add-attachment": async (mutation, replica) => {
    const attachments = await replica.readProjectedEntities("attachment");
    if (attachments?.some(({ id }) => id === mutation.attachmentId)) return "unchanged";
    try {
      const { result } = await replica.write(async (write): Promise<ConflictRetryOutcome> => {
        if ((await attachmentChangeBaseRevision(write, mutation.taskId)) === undefined) {
          return "unavailable";
        }
        await appendAttachmentAdd(write, mutation);
        return "queued";
      });
      return result;
    } catch (error) {
      if (error instanceof ReplicaAttachmentFileMissingError) return "unavailable";
      throw error;
    }
  },
  // ADR 0056: the same attachment removed again, based on the task's current revision, or a task
  // in Trash's while `trashed-task` is served (`attachmentChangeBaseRevision`). When the server's
  // rows show it gone, nothing is queued; on another task, or with the task gone from this device,
  // the removal stays in Review.
  "remove-attachment": async (mutation, replica) => {
    const attachments = await replica.readProjectedEntities("attachment");
    const current = attachments?.find(({ id }) => id === mutation.attachmentId);
    if (attachments && !current) return "unchanged";
    if (current && current.entity.taskId !== mutation.taskId) return "unavailable";
    const { result } = await replica.write(async (write): Promise<ConflictRetryOutcome> => {
      const baseRevision = await attachmentChangeBaseRevision(write, mutation.taskId);
      if (baseRevision === undefined) return "unavailable";
      const { schemaVersion, kind, taskId, attachmentId } = mutation;
      const removal = { schemaVersion, kind, taskId, attachmentId, baseRevision };
      await write.append(removal as PlannerReplicaMutationInput);
      return "queued";
    });
    return result;
  },
  // ADR 0055, Track B: the same List edit over the List this device shows now (`planListRetry`,
  // which Review also runs). A `list-create` has no entry: its waiting changes were queued
  // before it, so it stays for Discard.
  "list-update": retryListEdit,
  "list-move": retryListEdit,
  "list-set-archived": retryListEdit,
  // Track B step B2: the same label edit over the label and its List as this device shows them
  // now (`planLabelRetry`, which Review also runs). A `label-create` has no entry, as for Lists.
  "label-update": retryLabelEdit,
  "label-move": retryLabelEdit,
  "label-set-archived": retryLabelEdit,
  // ADR 0055, "Task restore" (Track B steps B4b1 and B4b2): Restore from Trash conflicts when the
  // task was deleted forever on another device. Sending the same restore again would conflict
  // again, so Review's Restore as new task re-creates it from the conflict's snapshot instead.
  restore: retryRestoreAsNewTask,
  // Track B step B3: the same saved-view edit over the views as this device shows them now
  // (`planSavedViewRetry`, which Review also runs). A `saved-view-create` has no entry.
  "saved-view-update": retrySavedViewEdit,
  "saved-view-move": retrySavedViewEdit,
  "saved-view-set-archived": retrySavedViewEdit
};

/** Rebuilds a conflicted List edit over the projected Lists and queues it in one write. */
async function retryListEdit(
  mutation: SyncEntityMutation,
  replica: ConflictRetryReplica
): Promise<ConflictRetryOutcome> {
  const change = parseListEdit(mutation);
  const records = await replica.readProjectedEntities("list");
  if (!change || !records) return "unavailable";
  const plan = planListRetry(change, listRetryLists(records));
  if (plan.kind === "unchanged") return "unchanged";
  if (plan.kind !== "queue") return "unavailable";
  await replica.write((write) => write.appendEntity(plan.mutation));
  return "queued";
}

/** Rebuilds a conflicted saved-view edit over the projected views and queues it. */
async function retrySavedViewEdit(
  mutation: SyncEntityMutation,
  replica: ConflictRetryReplica
): Promise<ConflictRetryOutcome> {
  const change = parseSavedViewEdit(mutation);
  const records = await replica.readProjectedEntities("saved-view");
  if (!change || !records) return "unavailable";
  const plan = planSavedViewRetry(change, savedViewRetryViews(records));
  if (plan.kind === "unchanged") return "unchanged";
  if (plan.kind !== "queue") return "unavailable";
  await replica.write((write) => write.appendEntity(plan.mutation));
  return "queued";
}

/** Rebuilds a conflicted label edit over the projected labels and Lists and queues it. */
async function retryLabelEdit(
  mutation: SyncEntityMutation,
  replica: ConflictRetryReplica
): Promise<ConflictRetryOutcome> {
  const change = parseLabelEdit(mutation);
  const records = await replica.readProjectedEntities("label");
  if (!change || !records) return "unavailable";
  const lists = await replica.readProjectedEntities("list");
  const plan = planLabelRetry(change, labelRetryLabels(records), lists && listRetryLists(lists));
  if (plan.kind === "unchanged") return "unchanged";
  if (plan.kind !== "queue") return "unavailable";
  await replica.write((write) => write.appendEntity(plan.mutation));
  return "queued";
}

/**
 * Kinds whose conflict Review resolves only by Discard (ADR 0034, 2026-11-08 amendment): no
 * rebuild keeps what the owner did. Retry keeps their conflict, never sending it down the
 * built-in path, which would drop it. A kind is in this list, has a rebuilder, or is still
 * waiting for its turn-on change, never two of these.
 *
 * - `checklist-restore`, an item's Undo: it conflicts when the child was deleted forever, or
 *   joined another checklist or gained items of its own. Discard leaves the item removed.
 * - `split-duration`: it conflicts when the estimate changed, or a split rule now refuses the
 *   task (completed, recurring, or a checklist item). The owner chose both durations against
 *   the estimate they saw, so no rebuild, and no second split, keeps their choice. Discard
 *   leaves the task as the server has it, with no new task.
 */
export const CONFLICT_DISCARD_ONLY_KINDS: readonly string[] = [
  "checklist-restore",
  "split-duration"
];

/**
 * Retries a conflicted change through its `CONFLICT_RETRY_REBUILDERS` entry, or returns null when
 * its kind has none. A `CONFLICT_DISCARD_ONLY_KINDS` change is "unavailable", so its conflict
 * stays for Discard.
 */
export async function retryRegisteredConflict(
  mutation: PlannerSyncMutation,
  replica: ConflictRetryReplica
): Promise<ConflictRetryOutcome | null> {
  if (CONFLICT_DISCARD_ONLY_KINDS.includes(mutation.kind)) return "unavailable";
  if (!Object.hasOwn(CONFLICT_RETRY_REBUILDERS, mutation.kind)) return null;
  const rebuild = (
    CONFLICT_RETRY_REBUILDERS as Record<
      string,
      (
        mutation: PlannerSyncMutation,
        replica: ConflictRetryReplica
      ) => Promise<ConflictRetryOutcome>
    >
  )[mutation.kind]!;
  return await rebuild(mutation, replica);
}

/**
 * Restore as new task (Track B step B4b2): a copy of the task deleted forever, from the snapshot
 * the `restore` kept, under an ID derived from that restore (`restoredCopyTaskId`), so a second
 * Retry finds the copy instead of making another. It answers `unavailable` while this device
 * cannot tell the task is gone: its Trash not served, or the task still in it.
 */
async function retryRestoreAsNewTask(
  mutation: RetryMutation<"restore">,
  replica: ConflictRetryReplica
): Promise<ConflictRetryOutcome> {
  const trash = await replica.readProjectedEntities("trashed-task");
  if (!trash || trash.some(({ id }) => id === mutation.taskId)) return "unavailable";
  // The copy re-applies only a List and labels this device shows active, as Review names them.
  const [lists, labels] = await Promise.all([
    replica.readProjectedEntities("list"),
    replica.readProjectedEntities("label")
  ]);
  const copyId = await restoredCopyTaskId(mutation.mutationId);
  const copy = restoredCopy(mutation.task, {
    lists: lists && listRetryLists(lists),
    labels: labels && labelRetryLabels(labels)
  });
  const { result } = await replica.write(async (write): Promise<ConflictRetryOutcome> => {
    if ((await write.get(mutation.taskId)) || (await write.get(copyId))) return "unchanged";
    await write.create({ id: copyId, ...copy.create });
    if (copy.listId !== null) await write.assignList(copyId, copy.listId);
    if (copy.labels.length > 0) await write.setLabels(copyId, copy.labels);
    if (copy.completed) await write.setCompletion(copyId, true);
    return "queued";
  });
  return result;
}
