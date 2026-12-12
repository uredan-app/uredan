import { z } from "zod";

import type { SyncEntityPayloads } from "./entity-sync";
import { mutationBase } from "./mutation-base";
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
