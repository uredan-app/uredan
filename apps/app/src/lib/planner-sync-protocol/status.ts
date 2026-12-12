import { z } from "zod";

import type { SyncEntityPayloads } from "./entity-sync";
import { mutationBase } from "./mutation-base";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./primitives";
import { syncTaskStatusSchema } from "./task";

/**
 * Status: the task's Status in its effective workflow (ADR 0032, 2026-11-08
 * amendment). The server calls `statuses.assign_v4` with these expected
 * values; a rename or colour change still applies, while a different catalog,
 * a disabled scope, a removed definition, or a changed category conflicts.
 */
export const setStatusMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("set-status"),
    /** The effective catalog the client resolved for the task. */
    catalogId: z.uuid(),
    statusId: z.uuid(),
    /** The status the task showed in that catalog when the owner chose, or null for none. */
    previousStatusId: z.uuid().nullable(),
    /** The chosen definition's progress category as the client knows it. */
    expectedCategory: z.enum(["not_started", "in_progress", "complete"]),
    /** The chosen definition, so the replica can show it before the next pull. */
    status: syncTaskStatusSchema
  })
  .strict()
  .refine(
    ({ statusId, expectedCategory, status }) =>
      status.id === statusId && status.category === expectedCategory,
    "The status must be the chosen definition."
  );

/** The status family, in registry order. */
export const statusMutationSchemas = [setStatusMutationSchema] as const;

/** A status definition in a task's shape. */
export type SyncTaskStatus = z.output<typeof syncTaskStatusSchema>;
/** A cached `status-catalog` entity, as the replica's projected rows carry it. */
export type StatusCatalogRecord = { id: string; entity: SyncEntityPayloads["status-catalog"] };

/** The workflow a task uses, resolved from the cached catalogs as the server resolves it. */
export type EffectiveStatusCatalog = {
  /** The catalog `set-status` names: the global catalog's for a List that inherits it. */
  catalogId: string;
  enabled: boolean;
  assignByDefault: boolean;
  statuses: readonly SyncTaskStatus[];
};

/**
 * The effective workflow for a task in `listId` (null for a task without a List), following the
 * server's `readEffectiveCatalog`:
 *
 * - a task without a List uses the global catalog;
 * - an inheriting List row shows the global catalog's statuses and ID with the List row's own
 *   `enabled` and `assignByDefault`;
 * - otherwise the List's own row is the workflow.
 *
 * Null when the cache holds no global catalog yet, or no row for the List: nothing can be
 * resolved, so a choice takes the online path while online. The server gives a List without a
 * row Statuses off, but a missing cached row may only be one this device has not pulled yet.
 */
export function effectiveStatusCatalog(
  catalogs: readonly StatusCatalogRecord[],
  listId: string | null
): EffectiveStatusCatalog | null {
  const global = catalogs.find(({ entity }) => entity.listId === null)?.entity;
  if (!global) return null;
  const row =
    listId === null ? global : catalogs.find(({ entity }) => entity.listId === listId)?.entity;
  if (!row) return null;
  if (listId !== null && row.inherited) {
    return {
      catalogId: global.id,
      enabled: row.enabled,
      assignByDefault: row.assignByDefault,
      statuses: sortedStatuses(global.statuses)
    };
  }
  const catalog = row;
  return {
    catalogId: catalog.id,
    enabled: catalog.enabled,
    assignByDefault: catalog.assignByDefault,
    statuses: sortedStatuses(catalog.statuses)
  };
}

function sortedStatuses(statuses: readonly SyncTaskStatus[]): SyncTaskStatus[] {
  return [...statuses].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
}

/** A `set-status` mutation before the replica assigns its identity. */
export type SetStatusMutationInput = Omit<
  z.output<typeof setStatusMutationSchema>,
  "mutationId" | "clientId" | "clientSequence"
>;

/** The task fields a status choice reads. */
export type StatusChoiceTask = {
  id: string;
  revision: string | null;
  listId: string | null;
  completedAt: string | null;
  recurrenceStatus: string | null;
  status?: SyncTaskStatus | null;
  /**
   * The outbox holds a change after which only the server's row can say which status the task
   * shows (`queuedShownStatusChange`), so `shownStatus` treats it as unknown.
   */
  shownStatusPending?: boolean;
};

/**
 * What choosing `statusId` for a task means against the cached workflows, with the rules the
 * server applies, so neither the Status command nor conflict Retry queues a choice the server
 * would refuse:
 *
 * - `queue`: the `set-status` to queue, naming the resolved catalog (the global one for an
 *   inheriting List), the status the task shows in that workflow as the previous one
 *   (`shownStatus`), and the definition as the workflow has it now;
 * - `unchanged`: the task already shows that status;
 * - `unresolved`: the cache holds no workflow for the task yet, or the status the server shows
 *   for it cannot be known before sync (`shownStatus`), so nothing can be resolved;
 * - `online-only`: a non-Complete status on a completed recurring occurrence would reopen it,
 *   trashing the generated next occurrence and rewriting the series, which sync refuses;
 * - `refused`: the server would refuse it, with the message the online path shows.
 */
export type StatusChoice =
  | { kind: "queue"; mutation: SetStatusMutationInput }
  | { kind: "unchanged" }
  | { kind: "unresolved" }
  | { kind: "online-only" }
  | { kind: "refused"; message: string };

export function resolveStatusChoice(
  task: StatusChoiceTask,
  statusId: string,
  catalogs: readonly StatusCatalogRecord[]
): StatusChoice {
  const effective = effectiveStatusCatalog(catalogs, task.listId);
  if (!effective) return { kind: "unresolved" };
  if (!effective.enabled) {
    return { kind: "refused", message: "Statuses are not enabled for this task's List." };
  }
  const status = effective.statuses.find(({ id }) => id === statusId);
  if (!status) return { kind: "refused", message: "The status was not found." };
  const completing = status.category === "complete";
  if (task.recurrenceStatus !== null && completing !== (task.completedAt !== null)) {
    // Completing a recurring occurrence generates the next one through its Complete action.
    return completing
      ? { kind: "refused", message: "Complete this recurring task with its Complete action." }
      : { kind: "online-only" };
  }
  const shown = shownStatus(task, effective);
  if (shown.kind === "unknown") return { kind: "unresolved" };
  // Only a status the row already shows is skipped. The server stores a choice of a status it
  // shows only as a default, so a derived one is still queued.
  if (shown.kind === "row" && shown.status.id === status.id) return { kind: "unchanged" };
  return {
    kind: "queue",
    mutation: {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId: task.id,
      baseRevision: task.revision,
      kind: "set-status",
      catalogId: effective.catalogId,
      statusId: status.id,
      previousStatusId: shown.status?.id ?? null,
      expectedCategory: status.category,
      status
    }
  };
}

/**
 * Whether the outbox holds a change after which only the server's row can say which status the
 * task shows (`shownStatusPending`). The server keeps one selection per task and effective
 * catalog, plus the task's last non-Complete choice, and the replica holds neither:
 *
 * - for a task the server already has, a queued List move (`assign-list`) or completion change
 *   (`set-completion`). After a move, the task shows any selection it kept in the target's
 *   workflow; after completing or reopening, a selection whose category matches again, or the
 *   last non-Complete choice;
 * - for a capture (its create still queued), a List move queued after a status choice. The
 *   replica's move clears the status, while the server keeps that choice in a shared workflow.
 *   Every other capture state is known: its row starts with no status, and each status it shows
 *   came from a queued choice the server will store.
 */
export function queuedShownStatusChange(
  taskId: string,
  queued: ReadonlyArray<{ mutation: { kind: string; taskId?: string } }>,
  pendingCreates: ReadonlyArray<{ taskId: string }>
): boolean {
  const capture = pendingCreates.some((create) => create.taskId === taskId);
  let chosen = false;
  for (const { mutation } of queued) {
    if (mutation.taskId !== taskId) continue;
    if (mutation.kind === "set-status") chosen = true;
    if (mutation.kind === "assign-list" && (!capture || chosen)) return true;
    if (mutation.kind === "set-completion" && !capture) return true;
  }
  return false;
}

/**
 * What the server shows for a task in `effective`, its current workflow, as far as the replica
 * can know it (`getForTasks`):
 *
 * - `row`: the row's own status, which the workflow has and whose category matches the task's
 *   completion;
 * - `derived`: what the server shows instead for a capture, whose state the replica knows. With
 *   no status yet, the default for its completion when the workflow assigns by default, and
 *   nothing otherwise. Completed while still showing a non-Complete status it chose, the
 *   Complete default, whatever the assignment setting, because the server stores that choice;
 * - `unknown`: the server's answer depends on a selection the replica does not hold. That is
 *   the case after a queued List move or completion change (`shownStatusPending`), for a status
 *   the workflow does not have, and for a Complete status on an open task, where the server
 *   shows the task's last non-Complete choice.
 */
export type ShownStatus =
  | { kind: "row"; status: SyncTaskStatus }
  | { kind: "derived"; status: SyncTaskStatus | null }
  | { kind: "unknown" };

export function shownStatus(
  task: Pick<StatusChoiceTask, "completedAt" | "status" | "shownStatusPending">,
  effective: EffectiveStatusCatalog
): ShownStatus {
  if (task.shownStatusPending) return { kind: "unknown" };
  const completed = task.completedAt !== null;
  if (task.status) {
    const own = effective.statuses.find(({ id }) => id === task.status!.id);
    if (!own) return { kind: "unknown" };
    if ((own.category === "complete") === completed) return { kind: "row", status: own };
    if (!completed) return { kind: "unknown" };
    // A completed capture still showing the non-Complete status it chose: the server stores that
    // choice, and shows the Complete default for a selection whose category no longer matches.
    return { kind: "derived", status: lifecycleDefault(effective, true) };
  }
  if (!effective.assignByDefault) return { kind: "derived", status: null };
  return { kind: "derived", status: lifecycleDefault(effective, completed) };
}

/** The workflow's default for a completed or open task; every workflow has one of each. */
function lifecycleDefault(
  effective: EffectiveStatusCatalog,
  completed: boolean
): SyncTaskStatus | null {
  return (
    effective.statuses.find(
      ({ category, isDefault }) => isDefault && (category === "complete") === completed
    ) ?? null
  );
}
