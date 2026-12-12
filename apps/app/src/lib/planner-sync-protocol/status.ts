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
 * - a List with no row of its own, or an inheriting row, shows the global catalog's statuses and
 *   ID with the List row's own `enabled` and `assignByDefault` (both off without a row);
 * - otherwise the List's own row is the workflow.
 *
 * Null when the cache holds no global catalog yet: nothing can be resolved.
 */
export function effectiveStatusCatalog(
  catalogs: readonly StatusCatalogRecord[],
  listId: string | null
): EffectiveStatusCatalog | null {
  const global = catalogs.find(({ entity }) => entity.listId === null)?.entity;
  if (!global) return null;
  const row =
    listId === null ? global : catalogs.find(({ entity }) => entity.listId === listId)?.entity;
  if (listId !== null && (!row || row.inherited)) {
    return {
      catalogId: global.id,
      enabled: row?.enabled ?? false,
      assignByDefault: row?.assignByDefault ?? false,
      statuses: sortedStatuses(global.statuses)
    };
  }
  const catalog = row ?? global;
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
};

/**
 * What choosing `statusId` for a task means against the cached workflows, with the rules the
 * server applies, so neither the Status command nor conflict Retry queues a choice the server
 * would refuse:
 *
 * - `queue`: the `set-status` to queue, naming the resolved catalog (the global one for an
 *   inheriting List), the status the task shows as the previous one, and the definition as the
 *   workflow has it now;
 * - `unchanged`: the task already shows that status;
 * - `unresolved`: no global workflow is cached, so nothing can be resolved;
 * - `online-only`: a non-Complete status on a completed recurring occurrence would reopen it,
 *   trashing the generated next occurrence and rewriting the series, which sync refuses;
 * - `refused`: the server would refuse it, with the message the online path shows and the
 *   `reason`: Statuses are off for the List, the definition is gone, or a Complete status was
 *   chosen for an open recurring occurrence.
 */
export type StatusChoice =
  | { kind: "queue"; mutation: SetStatusMutationInput }
  | { kind: "unchanged" }
  | { kind: "unresolved" }
  | { kind: "online-only" }
  | { kind: "refused"; reason: StatusRefusal; message: string };

/** Why the server would refuse a status choice. */
export type StatusRefusal = "disabled" | "missing" | "recurring-complete";

export function resolveStatusChoice(
  task: StatusChoiceTask,
  statusId: string,
  catalogs: readonly StatusCatalogRecord[]
): StatusChoice {
  return resolveStatusChoiceIn(task, statusId, effectiveStatusCatalog(catalogs, task.listId));
}

/** `resolveStatusChoice` against an already resolved workflow, or null when none is known. */
export function resolveStatusChoiceIn(
  task: StatusChoiceTask,
  statusId: string,
  effective: EffectiveStatusCatalog | null
): StatusChoice {
  if (!effective) return { kind: "unresolved" };
  if (!effective.enabled) {
    return {
      kind: "refused",
      reason: "disabled",
      message: "Statuses are not enabled for this task's List."
    };
  }
  const status = effective.statuses.find(({ id }) => id === statusId);
  if (!status) return { kind: "refused", reason: "missing", message: "The status was not found." };
  if (task.status?.id === status.id) return { kind: "unchanged" };
  const completing = status.category === "complete";
  if (task.recurrenceStatus !== null && completing !== (task.completedAt !== null)) {
    // Completing a recurring occurrence generates the next one through its Complete action.
    return completing
      ? {
          kind: "refused",
          reason: "recurring-complete",
          message: "Complete this recurring task with its Complete action."
        }
      : { kind: "online-only" };
  }
  return { kind: "queue", mutation: statusMutation(task, effective, status) };
}

function statusMutation(
  task: StatusChoiceTask,
  effective: EffectiveStatusCatalog,
  status: SyncTaskStatus
): SetStatusMutationInput {
  return {
    schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
    taskId: task.id,
    baseRevision: task.revision,
    kind: "set-status",
    catalogId: effective.catalogId,
    statusId: status.id,
    previousStatusId: task.status?.id ?? null,
    expectedCategory: status.category,
    status
  };
}

/**
 * The status the server shows for a recurring occurrence once it is reopened, given the status
 * the owner last saw on it while it was open. The server shows the owner's stored non-Complete
 * choice again (`getForTasks`), which completing the occurrence leaves alone. Without one, it
 * shows the workflow's non-Complete default when the workflow assigns by default, and nothing
 * otherwise. A status changed on another device since then differs, and `set-status` conflicts
 * on it as it should.
 */
export function statusShownAfterReopen(
  previousStatusId: string | null,
  effective: EffectiveStatusCatalog
): SyncTaskStatus | null {
  const previous = effective.statuses.find(({ id }) => id === previousStatusId);
  if (previous && previous.category !== "complete") return previous;
  if (!effective.assignByDefault) return null;
  return (
    effective.statuses.find(({ category, isDefault }) => category !== "complete" && isDefault) ??
    null
  );
}

/**
 * Conflict Retry for a `set-status` change: what Retry queues for the task as it stands now.
 * The rebuild runs it against the cached workflow, and Review against the workflow the server
 * task carries, so Review offers Retry exactly where the rebuild queues.
 *
 * - `queue`: the `set-status` to queue. With `reopen`, the task is a completed recurring
 *   occurrence that Retry first reopens through `set-completion`, which owns recurrence, and the
 *   change expects the status the server shows after that reopen (`statusShownAfterReopen`).
 *   A reopen always queues the status, even one the reopen already shows, so the row shows it
 *   before the next pull.
 * - `unchanged`, `unresolved`, and `refused`: as `resolveStatusChoice`.
 */
export type StatusRetryPlan =
  | { kind: "queue"; reopen: boolean; mutation: SetStatusMutationInput }
  | Exclude<StatusChoice, { kind: "queue" } | { kind: "online-only" }>;

export function planStatusRetry(
  task: StatusChoiceTask,
  change: { statusId: string; previousStatusId: string | null },
  effective: EffectiveStatusCatalog | null
): StatusRetryPlan {
  const choice = resolveStatusChoiceIn(task, change.statusId, effective);
  if (choice.kind === "queue") return { kind: "queue", reopen: false, mutation: choice.mutation };
  if (choice.kind !== "online-only") return choice;
  // `online-only` follows the workflow and definition checks, so both are known here.
  const status = effective!.statuses.find(({ id }) => id === change.statusId)!;
  const reopened = {
    ...task,
    completedAt: null,
    status: statusShownAfterReopen(change.previousStatusId, effective!)
  };
  return { kind: "queue", reopen: true, mutation: statusMutation(reopened, effective!, status) };
}
