import { and, asc, eq, gt, inArray, sql, type SQL } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";

import { getDb } from "../client";
import {
  ownerEntityChanges,
  profiles,
  taskAttachments,
  taskDue,
  taskLabelCustomIcons,
  taskLabels,
  taskListCustomIcons,
  taskLists,
  taskOrganization,
  taskSavedViews,
  taskStatusCatalogs,
  taskStatusDefinitions,
  taskTrash,
  tasks,
  type TaskAttachment,
  type TaskLabel,
  type TaskList,
  type TaskSavedView,
  type TaskStatusCatalog,
  type TaskStatusDefinition
} from "../schema";
import { PLANNER_PREFERENCES_ENTITY_ID, type OwnerEntityKind } from "../task-sync";
import { taskViewSelection, type TaskRepositoryDatabase, type TaskView } from "./task-helpers";

/**
 * Read side of the replicated entity kinds (ADR 0055, Release B): the current
 * rows a pull serializes for entity changes and the pages an entity snapshot
 * serves. Every query is owner-scoped. It writes nothing and takes no lock.
 */

export type SyncEntityRows = {
  list: TaskList & { hasCustomIcon: boolean };
  label: TaskLabel & { hasCustomIcon: boolean };
  "saved-view": TaskSavedView;
  "planner-preferences": {
    dailyCapacityMinutes: number | null;
    workingHoursStartMinutes: number | null;
    workingHoursEndMinutes: number | null;
    planningIncrementMinutes: number | null;
  };
  "trashed-task": TaskView & { deletedAt: Date };
  /** The attachment descriptor (ADR 0056); its storage pathname stays on the server. */
  attachment: Pick<
    TaskAttachment,
    "id" | "taskId" | "filename" | "contentType" | "sizeBytes" | "createdAt"
  >;
  /**
   * The global catalog or one List's (ADR 0032, 2026-11-08 amendment), with its own definitions in
   * order. An inheriting List catalog keeps the definitions it had, if any; the global catalog's
   * definitions apply to it.
   */
  "status-catalog": TaskStatusCatalog & { statuses: TaskStatusDefinition[] };
};
export type SyncEntityRowKind = keyof SyncEntityRows & OwnerEntityKind;

export function createSyncEntityRepository<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as never
) {
  async function lists(ownerId: string, where: SQL | undefined, limit?: number) {
    const query = database
      .select({
        list: taskLists,
        hasCustomIcon: sql<boolean>`${taskListCustomIcons.listId} is not null`
      })
      .from(taskLists)
      .leftJoin(
        taskListCustomIcons,
        and(
          eq(taskListCustomIcons.ownerId, taskLists.ownerId),
          eq(taskListCustomIcons.listId, taskLists.id)
        )
      )
      .where(and(eq(taskLists.ownerId, ownerId), where))
      .orderBy(asc(taskLists.id));
    const rows = limit === undefined ? await query : await query.limit(limit);
    return rows.map(({ list, hasCustomIcon }) => ({ ...list, hasCustomIcon }));
  }

  async function labels(ownerId: string, where: SQL | undefined, limit?: number) {
    const query = database
      .select({
        label: taskLabels,
        hasCustomIcon: sql<boolean>`${taskLabelCustomIcons.labelId} is not null`
      })
      .from(taskLabels)
      .leftJoin(
        taskLabelCustomIcons,
        and(
          eq(taskLabelCustomIcons.ownerId, taskLabels.ownerId),
          eq(taskLabelCustomIcons.labelId, taskLabels.id)
        )
      )
      .where(and(eq(taskLabels.ownerId, ownerId), where))
      .orderBy(asc(taskLabels.id));
    const rows = limit === undefined ? await query : await query.limit(limit);
    return rows.map(({ label, hasCustomIcon }) => ({ ...label, hasCustomIcon }));
  }

  async function savedViews(ownerId: string, where: SQL | undefined, limit?: number) {
    const query = database
      .select()
      .from(taskSavedViews)
      .where(and(eq(taskSavedViews.ownerId, ownerId), where))
      .orderBy(asc(taskSavedViews.id));
    return limit === undefined ? await query : await query.limit(limit);
  }

  async function plannerPreferences(ownerId: string) {
    const rows = await database
      .select({
        dailyCapacityMinutes: profiles.dailyCapacityMinutes,
        workingHoursStartMinutes: profiles.workingHoursStartMinutes,
        workingHoursEndMinutes: profiles.workingHoursEndMinutes,
        planningIncrementMinutes: profiles.planningIncrementMinutes
      })
      .from(profiles)
      .where(eq(profiles.userId, ownerId))
      .limit(1);
    return rows.map((row) => ({ id: PLANNER_PREFERENCES_ENTITY_ID, ...row }));
  }

  async function trashedTasks(ownerId: string, where: SQL | undefined, limit?: number) {
    const query = database
      .select({ ...taskViewSelection, deletedAt: taskTrash.deletedAt })
      .from(tasks)
      .leftJoin(
        taskOrganization,
        and(eq(taskOrganization.taskId, tasks.id), eq(taskOrganization.ownerId, tasks.ownerId))
      )
      .leftJoin(taskDue, and(eq(taskDue.taskId, tasks.id), eq(taskDue.ownerId, tasks.ownerId)))
      .innerJoin(
        taskTrash,
        and(eq(taskTrash.taskId, tasks.id), eq(taskTrash.ownerId, tasks.ownerId))
      )
      .where(and(eq(tasks.ownerId, ownerId), where))
      .orderBy(asc(tasks.id));
    return (limit === undefined ? await query : await query.limit(limit)) as Array<
      TaskView & { deletedAt: Date }
    >;
  }

  async function attachments(ownerId: string, where: SQL | undefined, limit?: number) {
    const query = database
      .select({
        id: taskAttachments.id,
        taskId: taskAttachments.taskId,
        filename: taskAttachments.filename,
        contentType: taskAttachments.contentType,
        sizeBytes: taskAttachments.sizeBytes,
        createdAt: taskAttachments.createdAt
      })
      .from(taskAttachments)
      .where(and(eq(taskAttachments.ownerId, ownerId), where))
      .orderBy(asc(taskAttachments.id));
    return limit === undefined ? await query : await query.limit(limit);
  }

  async function statusCatalogs(ownerId: string, where: SQL | undefined, limit?: number) {
    const query = database
      .select()
      .from(taskStatusCatalogs)
      .where(and(eq(taskStatusCatalogs.ownerId, ownerId), where))
      .orderBy(asc(taskStatusCatalogs.id));
    const catalogs = limit === undefined ? await query : await query.limit(limit);
    if (catalogs.length === 0) return [];
    const definitions = await database
      .select()
      .from(taskStatusDefinitions)
      .where(
        and(
          eq(taskStatusDefinitions.ownerId, ownerId),
          inArray(
            taskStatusDefinitions.catalogId,
            catalogs.map(({ id }) => id)
          )
        )
      )
      .orderBy(asc(taskStatusDefinitions.position), asc(taskStatusDefinitions.id));
    return catalogs.map((catalog) => ({
      ...catalog,
      statuses: definitions.filter(({ catalogId }) => catalogId === catalog.id)
    }));
  }

  return {
    /** Current rows of one kind by ID, in ID order; IDs with no row are absent. */
    async getMany<Kind extends SyncEntityRowKind>(
      ownerId: string,
      kind: Kind,
      ids: readonly string[]
    ): Promise<Array<SyncEntityRows[Kind] & { id: string }>> {
      if (ids.length === 0) return [];
      const unique = [...new Set(ids)];
      switch (kind) {
        case "list":
          return (await lists(ownerId, inArray(taskLists.id, unique))) as never;
        case "label":
          return (await labels(ownerId, inArray(taskLabels.id, unique))) as never;
        case "saved-view":
          return (await savedViews(ownerId, inArray(taskSavedViews.id, unique))) as never;
        case "planner-preferences":
          return (
            unique.includes(PLANNER_PREFERENCES_ENTITY_ID) ? await plannerPreferences(ownerId) : []
          ) as never;
        case "trashed-task":
          return (await trashedTasks(ownerId, inArray(tasks.id, unique))) as never;
        case "attachment":
          return (await attachments(ownerId, inArray(taskAttachments.id, unique))) as never;
        case "status-catalog":
          return (await statusCatalogs(ownerId, inArray(taskStatusCatalogs.id, unique))) as never;
      }
      throw new Error("Unknown sync entity kind.");
    },

    /**
     * Each entity's latest recorded change revision. An entity that predates
     * the entity log has none and is absent.
     */
    async latestRevisions(
      ownerId: string,
      kind: SyncEntityRowKind,
      ids: readonly string[]
    ): Promise<Map<string, bigint>> {
      if (ids.length === 0) return new Map();
      const rows = await database
        .select({
          entityId: ownerEntityChanges.entityId,
          revision: sql<string>`max(${ownerEntityChanges.revision})::text`
        })
        .from(ownerEntityChanges)
        .where(
          and(
            eq(ownerEntityChanges.ownerId, ownerId),
            eq(ownerEntityChanges.entityKind, kind),
            inArray(ownerEntityChanges.entityId, [...new Set(ids)])
          )
        )
        .groupBy(ownerEntityChanges.entityId);
      return new Map(rows.map(({ entityId, revision }) => [entityId, BigInt(revision)]));
    },

    /** The next page of one kind's live rows after an ID, in ID order. */
    async listAfter<Kind extends SyncEntityRowKind>(
      ownerId: string,
      kind: Kind,
      afterId: string | null,
      limit: number
    ): Promise<Array<SyncEntityRows[Kind] & { id: string }>> {
      switch (kind) {
        case "list":
          return (await lists(
            ownerId,
            afterId === null ? undefined : gt(taskLists.id, afterId),
            limit
          )) as never;
        case "label":
          return (await labels(
            ownerId,
            afterId === null ? undefined : gt(taskLabels.id, afterId),
            limit
          )) as never;
        case "saved-view":
          return (await savedViews(
            ownerId,
            afterId === null ? undefined : gt(taskSavedViews.id, afterId),
            limit
          )) as never;
        case "planner-preferences":
          return (
            afterId === null || afterId < PLANNER_PREFERENCES_ENTITY_ID
              ? (await plannerPreferences(ownerId)).slice(0, limit)
              : []
          ) as never;
        case "trashed-task":
          return (await trashedTasks(
            ownerId,
            afterId === null ? undefined : gt(tasks.id, afterId),
            limit
          )) as never;
        case "attachment":
          return (await attachments(
            ownerId,
            afterId === null ? undefined : gt(taskAttachments.id, afterId),
            limit
          )) as never;
        case "status-catalog":
          return (await statusCatalogs(
            ownerId,
            afterId === null ? undefined : gt(taskStatusCatalogs.id, afterId),
            limit
          )) as never;
      }
      throw new Error("Unknown sync entity kind.");
    }
  };
}

export type SyncEntityRepository = ReturnType<typeof createSyncEntityRepository>;
