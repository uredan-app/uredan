import { randomUUID } from "node:crypto";

import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import {
  advancedEntityIdSchema,
  advancedEntityVersionSchema,
  advancedLabelColorTokenSchema,
  advancedNameSchema
} from "../advanced-task-inputs";
import { getDb } from "../client";
import {
  taskLists,
  taskOrganization,
  taskStatusCatalogs,
  taskStatusDefinitions,
  taskStatusSelections,
  tasks,
  type TaskStatusCatalog,
  type TaskStatusDefinition
} from "../schema";
import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  AdvancedEntityVersionConflictError,
  bumpOwnedTaskVersion,
  normalizeAdvancedName,
  requireOwnedTask
} from "./advanced-task-helpers";
import {
  allocateOwnerTaskRevision,
  recordOwnerEntityWrite,
  recordOwnerTaskChanges
} from "../task-sync";
import {
  activeTaskCondition,
  lockTaskOwner,
  runTaskTransaction,
  taskVersion,
  type TaskRepositoryDatabase
} from "./task-helpers";

export const DEFAULT_TASK_STATUSES = [
  { name: "New", colorToken: "blue", category: "not_started", isDefault: true },
  { name: "To Do", colorToken: "stone", category: "not_started", isDefault: false },
  { name: "Doing", colorToken: "amber", category: "in_progress", isDefault: false },
  { name: "Done", colorToken: "green", category: "complete", isDefault: true }
] as const;

const statusCategorySchema = z.enum(["not_started", "in_progress", "complete"]);
const statusDraftSchema = z
  .object({
    id: advancedEntityIdSchema,
    name: advancedNameSchema,
    colorToken: advancedLabelColorTokenSchema,
    category: statusCategorySchema,
    isDefault: z.boolean()
  })
  .strict();
const statusDraftsSchema = z
  .array(statusDraftSchema)
  .min(2)
  .max(20)
  .superRefine((statuses, context) => {
    if (new Set(statuses.map(({ id }) => id)).size !== statuses.length) {
      context.addIssue({ code: "custom", message: "Status IDs must be unique." });
    }
    if (new Set(statuses.map(({ name }) => normalizeAdvancedName(name))).size !== statuses.length) {
      context.addIssue({
        code: "custom",
        message: "Status names must be unique without regard to case."
      });
    }
    if (
      statuses.filter(({ category, isDefault }) => category !== "complete" && isDefault).length !==
      1
    ) {
      context.addIssue({
        code: "custom",
        message: "Exactly one non-complete status must be the default."
      });
    }
    if (
      statuses.filter(({ category, isDefault }) => category === "complete" && isDefault).length !==
      1
    ) {
      context.addIssue({
        code: "custom",
        message: "Exactly one complete status must be the default."
      });
    }
  });

async function listDefinitions<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  catalogId: string
): Promise<TaskStatusDefinition[]> {
  return database
    .select()
    .from(taskStatusDefinitions)
    .where(
      and(
        eq(taskStatusDefinitions.ownerId, ownerId),
        eq(taskStatusDefinitions.catalogId, catalogId)
      )
    )
    .orderBy(asc(taskStatusDefinitions.position), asc(taskStatusDefinitions.id));
}

async function requireOwnedList<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  listId: string,
  lock = false
) {
  let query = database
    .select()
    .from(taskLists)
    .where(and(eq(taskLists.ownerId, ownerId), eq(taskLists.id, listId)));
  if (lock) query = query.for("update") as typeof query;
  const [list] = await query.limit(1);
  if (!list) throw new AdvancedEntityNotFoundError("List");
  return list;
}

async function loadOwnCatalog<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  listId: string | null,
  lock = false
): Promise<TaskStatusCatalog | null> {
  let query = database
    .select()
    .from(taskStatusCatalogs)
    .where(
      and(
        eq(taskStatusCatalogs.ownerId, ownerId),
        listId === null ? isNull(taskStatusCatalogs.listId) : eq(taskStatusCatalogs.listId, listId)
      )
    );
  if (lock) query = query.for("update") as typeof query;
  const [catalog] = await query.limit(1);
  return catalog ?? null;
}

async function createDefaultGlobalCatalog<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string
): Promise<TaskStatusCatalog> {
  const now = new Date();
  const id = randomUUID();
  await database
    .insert(taskStatusCatalogs)
    .values({
      id,
      ownerId,
      listId: null,
      inherited: false,
      enabled: false,
      assignByDefault: false,
      version: 1,
      createdAt: now,
      updatedAt: now
    })
    .onConflictDoNothing();
  const catalog = await loadOwnCatalog(database, ownerId, null, true);
  if (!catalog)
    throw new AdvancedEntityConflictError("The default status catalog was not created.");
  const existing = await listDefinitions(database, ownerId, catalog.id);
  if (existing.length === 0) {
    await database
      .insert(taskStatusDefinitions)
      .values(
        DEFAULT_TASK_STATUSES.map((status, position) => ({
          id: randomUUID(),
          ownerId,
          catalogId: catalog.id,
          name: status.name,
          normalizedName: normalizeAdvancedName(status.name),
          colorToken: status.colorToken,
          category: status.category,
          isDefault: status.isDefault,
          position,
          createdAt: now,
          updatedAt: now
        }))
      )
      .onConflictDoNothing();
  }
  // ADR 0032 (2026-11-08 amendment): creating the default catalog is a `status-catalog` write.
  // Only an owner without a global catalog gets here, under the owner lock.
  await recordOwnerEntityWrite(database, ownerId, [
    { entityKind: "status-catalog", entityId: catalog.id, changeKind: "upsert" }
  ]);
  return catalog;
}

/**
 * The tasks whose rows a workflow write changes: Braindump tasks, and tasks in the given Lists.
 * Only scopes with Statuses on before or after the write belong here, because a task whose
 * workflow is off shows no status and carries no options. `defaultShownIn` narrows them to the
 * tasks that show that catalog's default, or nothing, because no stored choice applies: the only
 * rows an automatic-assignment change alters.
 */
type StatusRowScope = {
  braindump: boolean;
  listIds: readonly string[];
  defaultShownIn?: string;
};

/** Task changes per insert, well under PostgreSQL's limit of 65,535 bound parameters. */
const STATUS_ROW_CHANGE_CHUNK = 5_000;

/**
 * A task row a pull sends embeds the status the task shows and its workflow's options
 * (`getForTasks`), which a workflow write changes without touching the task. So that a pull,
 * and the offline replica after it, gets the new projection (ADR 0032, 2026-11-08 amendment), the
 * write moves each affected active task to one new owner revision and records a task change
 * there, and the caller records its `status-catalog` change at the same revision, one revision
 * group. The task's `version` stays: nothing the owner edited changed, so an online edit already
 * in flight still applies, and a queued change's base revision stays valid because conflicts
 * compare the values a change expects. Returns that revision, or undefined when no task is in
 * scope.
 */
async function refreshStatusRows<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  scope: StatusRowScope
): Promise<bigint | undefined> {
  const conditions = [];
  if (scope.braindump) {
    conditions.push(sql`not exists (
      select 1
      from ${taskOrganization}
      where ${taskOrganization.taskId} = ${tasks.id}
        and ${taskOrganization.ownerId} = ${ownerId}
        and ${taskOrganization.listId} is not null
    )`);
  }
  if (scope.listIds.length > 0) {
    conditions.push(sql`exists (
      select 1
      from ${taskOrganization}
      where ${taskOrganization.taskId} = ${tasks.id}
        and ${taskOrganization.ownerId} = ${ownerId}
        and ${inArray(taskOrganization.listId, [...scope.listIds])}
    )`);
  }
  if (conditions.length === 0) return undefined;
  // `getForTasks` shows a stored choice, or the task's last non-Complete one while a Complete
  // choice is stored on an open task; only without one does the setting decide.
  const showsDefault =
    scope.defaultShownIn === undefined
      ? undefined
      : sql`not exists (
          select 1
          from ${taskStatusSelections}
          inner join ${taskStatusDefinitions}
            on ${taskStatusDefinitions.id} = ${taskStatusSelections.statusId}
            and ${taskStatusDefinitions.ownerId} = ${taskStatusSelections.ownerId}
          where ${taskStatusSelections.ownerId} = ${ownerId}
            and ${taskStatusSelections.taskId} = ${tasks.id}
            and ${taskStatusSelections.catalogId} = ${scope.defaultShownIn}
            and (
              ${tasks.completedAt} is not null
              or ${taskStatusDefinitions.category} <> 'complete'
              or ${taskStatusSelections.lastNonCompleteStatusId} is not null
            )
        )`;
  const revision = await allocateOwnerTaskRevision(database, ownerId);
  const changedAt = new Date();
  // One set-based update, then the change rows in bulk.
  const refreshed = await database
    .update(tasks)
    .set({ revision })
    .where(and(activeTaskCondition(ownerId), or(...conditions), showsDefault))
    .returning({ id: tasks.id });
  if (refreshed.length === 0) return undefined;
  for (let offset = 0; offset < refreshed.length; offset += STATUS_ROW_CHANGE_CHUNK) {
    await recordOwnerTaskChanges(
      database,
      ownerId,
      revision,
      refreshed
        .slice(offset, offset + STATUS_ROW_CHANGE_CHUNK)
        .map(({ id }) => ({ taskId: id, changeKind: "upsert" as const, changedAt }))
    );
  }
  return revision;
}

/**
 * Which of a scope's tasks new Statuses settings change: all of them when Statuses turn on or
 * off; only those showing the default, or nothing, when automatic assignment changes, which a
 * write stores as off whenever Statuses are off; none otherwise.
 */
function statusSettingsRowChange(
  before: Pick<TaskStatusCatalog, "enabled" | "assignByDefault">,
  after: Pick<TaskStatusCatalog, "enabled" | "assignByDefault">
): "all" | "default-shown" | "none" {
  if ((before.enabled ?? false) !== (after.enabled ?? false)) return "all";
  if ((before.assignByDefault ?? false) !== (after.assignByDefault ?? false)) {
    return "default-shown";
  }
  return "none";
}

/** Whether a replacement leaves every definition as it was, in the same order. */
function sameDefinitions(
  current: readonly TaskStatusDefinition[],
  next: ReadonlyArray<z.infer<typeof statusDraftSchema>>
): boolean {
  return (
    current.length === next.length &&
    current.every((definition, index) => {
      const draft = next[index]!;
      return (
        definition.id === draft.id &&
        definition.name === draft.name &&
        definition.colorToken === draft.colorToken &&
        definition.category === draft.category &&
        definition.isDefault === draft.isDefault
      );
    })
  );
}

/** The Lists that show the global workflow with Statuses on: inheriting, and enabled. */
async function enabledInheritingListIds<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string
): Promise<string[]> {
  const rows = await database
    .select({ listId: taskStatusCatalogs.listId })
    .from(taskStatusCatalogs)
    .where(
      and(
        eq(taskStatusCatalogs.ownerId, ownerId),
        eq(taskStatusCatalogs.inherited, true),
        eq(taskStatusCatalogs.enabled, true)
      )
    );
  return rows.flatMap(({ listId }) => (listId === null ? [] : [listId]));
}

async function requireGlobalCatalog<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string
): Promise<TaskStatusCatalog> {
  return (
    (await loadOwnCatalog(database, ownerId, null, true)) ??
    createDefaultGlobalCatalog(database, ownerId)
  );
}

async function effectiveCatalog<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  listId: string | null
): Promise<{
  catalog: TaskStatusCatalog;
  privateCatalog: TaskStatusCatalog | null;
  definitions: TaskStatusDefinition[];
  inherited: boolean;
  enabled: boolean;
  assignByDefault: boolean;
}> {
  const global = await requireGlobalCatalog(database, ownerId);
  if (listId === null) {
    return {
      catalog: global,
      privateCatalog: global,
      definitions: await listDefinitions(database, ownerId, global.id),
      inherited: false,
      enabled: global.enabled ?? false,
      assignByDefault: global.assignByDefault ?? false
    };
  }
  await requireOwnedList(database, ownerId, listId);
  const privateCatalog = await loadOwnCatalog(database, ownerId, listId);
  if (!privateCatalog || privateCatalog.inherited) {
    return {
      catalog: global,
      privateCatalog,
      definitions: await listDefinitions(database, ownerId, global.id),
      inherited: true,
      enabled: privateCatalog?.enabled ?? false,
      assignByDefault: privateCatalog?.assignByDefault ?? false
    };
  }
  return {
    catalog: privateCatalog,
    privateCatalog,
    definitions: await listDefinitions(database, ownerId, privateCatalog.id),
    inherited: false,
    enabled: privateCatalog.enabled ?? false,
    assignByDefault: privateCatalog.assignByDefault ?? false
  };
}

const statusTaskIdsSchema = z
  .array(advancedEntityIdSchema)
  .min(1)
  .max(10_000)
  .refine((values) => new Set(values).size === values.length);

type EffectiveStatusCatalog = {
  catalog: TaskStatusCatalog;
  privateCatalog: TaskStatusCatalog | null;
  definitions: TaskStatusDefinition[];
  inherited: boolean;
  enabled: boolean;
  assignByDefault: boolean;
};

/**
 * The effective catalog as `effectiveCatalog` resolves it, read without locks
 * and without creating anything. A List that disappeared resolves like a List
 * without its own catalog.
 */
async function readEffectiveCatalog<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  listId: string | null,
  global: TaskStatusCatalog
): Promise<EffectiveStatusCatalog> {
  const privateCatalog = listId === null ? global : await loadOwnCatalog(database, ownerId, listId);
  if (listId !== null && (!privateCatalog || privateCatalog.inherited)) {
    return {
      catalog: global,
      privateCatalog,
      definitions: await listDefinitions(database, ownerId, global.id),
      inherited: true,
      enabled: privateCatalog?.enabled ?? false,
      assignByDefault: privateCatalog?.assignByDefault ?? false
    };
  }
  const catalog = privateCatalog ?? global;
  return {
    catalog,
    privateCatalog: catalog,
    definitions: await listDefinitions(database, ownerId, catalog.id),
    inherited: false,
    enabled: catalog.enabled ?? false,
    assignByDefault: catalog.assignByDefault ?? false
  };
}

async function statusTaskRows<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  taskIds: readonly string[]
) {
  return database
    .select({
      id: tasks.id,
      completedAt: tasks.completedAt,
      version: tasks.version,
      listId: taskOrganization.listId
    })
    .from(tasks)
    .leftJoin(
      taskOrganization,
      and(eq(taskOrganization.ownerId, tasks.ownerId), eq(taskOrganization.taskId, tasks.id))
    )
    .where(and(eq(tasks.ownerId, ownerId), inArray(tasks.id, [...taskIds])));
}

/** Resolves each found task's status; tasks missing from `rows` are skipped. */
async function projectTaskStatuses<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  taskIds: readonly string[],
  rows: Awaited<ReturnType<typeof statusTaskRows<TQueryResult>>>,
  catalogFor: (listId: string | null) => Promise<EffectiveStatusCatalog>
) {
  const tasksById = new Map(rows.map((task) => [task.id, task]));
  const effectiveByList = new Map<string, EffectiveStatusCatalog>();
  for (const listId of new Set(rows.map(({ listId }) => listId ?? ""))) {
    effectiveByList.set(listId, await catalogFor(listId || null));
  }
  const storedSelections =
    rows.length === 0
      ? []
      : await database
          .select({
            taskId: taskStatusSelections.taskId,
            catalogId: taskStatusSelections.catalogId,
            statusId: taskStatusSelections.statusId,
            lastNonCompleteStatusId: taskStatusSelections.lastNonCompleteStatusId
          })
          .from(taskStatusSelections)
          .where(
            and(
              eq(taskStatusSelections.ownerId, ownerId),
              inArray(
                taskStatusSelections.taskId,
                rows.map(({ id }) => id)
              )
            )
          );
  const selectionsByTaskCatalog = new Map(
    storedSelections.map((selection) => [`${selection.taskId}:${selection.catalogId}`, selection])
  );
  const result = [];
  for (const taskId of taskIds) {
    const task = tasksById.get(taskId);
    if (!task) continue;
    const effective = effectiveByList.get(task.listId ?? "")!;
    if (!effective.enabled) continue;
    const stored = selectionsByTaskCatalog.get(`${task.id}:${effective.catalog.id}`);
    const completed = task.completedAt !== null;
    const selectedId =
      !completed &&
      effective.definitions.find(({ id }) => id === stored?.statusId)?.category === "complete"
        ? stored?.lastNonCompleteStatusId
        : stored?.statusId;
    const selected = effective.definitions.find(({ id }) => id === selectedId);
    const status = selected
      ? (selected.category === "complete") === completed
        ? selected
        : defaultDefinition(effective.definitions, completed)
      : effective.assignByDefault
        ? defaultDefinition(effective.definitions, completed)
        : null;
    result.push({
      taskId: task.id,
      taskVersion: taskVersion(task),
      catalog: {
        id: effective.catalog.id,
        listId: task.listId ?? null,
        inherited: effective.inherited,
        enabled: effective.enabled,
        assignByDefault: effective.assignByDefault,
        version: effective.inherited
          ? (effective.privateCatalog?.version ?? effective.catalog.version)
          : effective.catalog.version,
        privateVersion: effective.privateCatalog?.version ?? null,
        statuses: effective.definitions
      },
      status,
      // The definition the owner chose in this catalog, or null when nothing was chosen. `status`
      // is what the task shows, which may instead be a default.
      selectedStatusId: stored?.statusId ?? null
    });
  }
  return result;
}

async function taskListId<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  taskId: string
): Promise<string | null> {
  const [organization] = await database
    .select({ listId: taskOrganization.listId })
    .from(taskOrganization)
    .where(and(eq(taskOrganization.ownerId, ownerId), eq(taskOrganization.taskId, taskId)))
    .limit(1);
  return organization?.listId ?? null;
}

function defaultDefinition(definitions: readonly TaskStatusDefinition[], completed: boolean) {
  const status = definitions.find(
    ({ category, isDefault }) => (category === "complete") === completed && isDefault
  );
  if (!status)
    throw new AdvancedEntityConflictError("The status catalog is missing a lifecycle default.");
  return status;
}

export function createTaskStatusRepository<
  TQueryResult extends PgQueryResultHKT = PgQueryResultHKT
>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  return {
    async listCatalog(ownerId: string, listId: string | null = null) {
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const effective = await effectiveCatalog(transaction, ownerId, listId);
        return {
          id: effective.catalog.id,
          listId,
          inherited: effective.inherited,
          enabled: effective.enabled,
          assignByDefault: effective.assignByDefault,
          version: effective.inherited
            ? (effective.privateCatalog?.version ?? effective.catalog.version)
            : effective.catalog.version,
          privateVersion: effective.privateCatalog?.version ?? null,
          statuses: effective.definitions
        };
      });
    },

    async replaceCatalog(
      ownerId: string,
      listId: string | null,
      expectedVersion: number,
      statusesValue: unknown
    ) {
      const statuses = statusDraftsSchema.parse(statusesValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        if (listId !== null) await requireOwnedList(transaction, ownerId, listId, true);
        const catalog =
          listId === null
            ? await requireGlobalCatalog(transaction, ownerId)
            : await loadOwnCatalog(transaction, ownerId, listId, true);
        if (!catalog) throw new AdvancedEntityNotFoundError("status catalog");
        if (catalog.version !== expectedVersion) {
          throw new AdvancedEntityVersionConflictError(
            "status catalog",
            expectedVersion,
            catalog.version
          );
        }
        if (catalog.inherited) {
          throw new AdvancedEntityConflictError(
            "Enable custom statuses before editing this List workflow."
          );
        }
        const current = await listDefinitions(transaction, ownerId, catalog.id);
        const nextIds = new Set(statuses.map(({ id }) => id));
        const removedIds = current.filter(({ id }) => !nextIds.has(id)).map(({ id }) => id);
        if (removedIds.length > 0) {
          const [selection] = await transaction
            .select({ statusId: taskStatusSelections.statusId })
            .from(taskStatusSelections)
            .where(
              and(
                eq(taskStatusSelections.ownerId, ownerId),
                or(
                  inArray(taskStatusSelections.statusId, removedIds),
                  inArray(taskStatusSelections.lastNonCompleteStatusId, removedIds)
                )
              )
            )
            .limit(1);
          if (selection) {
            throw new AdvancedEntityConflictError(
              "Reassign tasks before removing an assigned status."
            );
          }
          await transaction
            .delete(taskStatusDefinitions)
            .where(
              and(
                eq(taskStatusDefinitions.ownerId, ownerId),
                eq(taskStatusDefinitions.catalogId, catalog.id),
                inArray(taskStatusDefinitions.id, removedIds)
              )
            );
        }
        const now = new Date();
        const currentIds = new Set(current.map(({ id }) => id));
        for (const [position, status] of statuses.entries()) {
          const values = {
            name: status.name,
            normalizedName: normalizeAdvancedName(status.name),
            colorToken: status.colorToken,
            category: status.category,
            isDefault: status.isDefault,
            position,
            updatedAt: now
          };
          if (currentIds.has(status.id)) {
            const [updatedDefinition] = await transaction
              .update(taskStatusDefinitions)
              .set(values)
              .where(
                and(
                  eq(taskStatusDefinitions.ownerId, ownerId),
                  eq(taskStatusDefinitions.catalogId, catalog.id),
                  eq(taskStatusDefinitions.id, status.id)
                )
              )
              .returning({ id: taskStatusDefinitions.id });
            if (!updatedDefinition) {
              throw new AdvancedEntityConflictError("The status catalog changed.");
            }
          } else {
            const [createdDefinition] = await transaction
              .insert(taskStatusDefinitions)
              .values({
                id: status.id,
                ownerId,
                catalogId: catalog.id,
                ...values,
                createdAt: now
              })
              .onConflictDoNothing()
              .returning({ id: taskStatusDefinitions.id });
            if (!createdDefinition) {
              throw new AdvancedEntityConflictError("The status could not be added.");
            }
          }
        }
        const [updated] = await transaction
          .update(taskStatusCatalogs)
          .set({ version: sql`${taskStatusCatalogs.version} + 1`, updatedAt: now })
          .where(
            and(
              eq(taskStatusCatalogs.ownerId, ownerId),
              eq(taskStatusCatalogs.id, catalog.id),
              eq(taskStatusCatalogs.version, expectedVersion)
            )
          )
          .returning();
        if (!updated) throw new AdvancedEntityConflictError("The status catalog changed.");
        // Every task in this workflow's scope embeds its statuses as options, unless the
        // replacement changed none of them.
        const revision = sameDefinitions(current, statuses)
          ? undefined
          : await refreshStatusRows(
              transaction,
              ownerId,
              listId === null
                ? {
                    braindump: updated.enabled ?? false,
                    listIds: await enabledInheritingListIds(transaction, ownerId)
                  }
                : { braindump: false, listIds: updated.enabled ? [listId] : [] }
            );
        await recordOwnerEntityWrite(
          transaction,
          ownerId,
          [{ entityKind: "status-catalog", entityId: updated.id, changeKind: "upsert" }],
          { revision }
        );
        return {
          id: updated.id,
          listId,
          inherited: false,
          enabled: updated.enabled ?? false,
          assignByDefault: updated.assignByDefault ?? false,
          version: updated.version,
          privateVersion: updated.version,
          statuses: await listDefinitions(transaction, ownerId, updated.id)
        };
      });
    },

    async setListMode(
      ownerId: string,
      listId: string,
      inherited: boolean,
      expectedVersion: number
    ) {
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        await requireOwnedList(transaction, ownerId, listId, true);
        const global = await requireGlobalCatalog(transaction, ownerId);
        let catalog = await loadOwnCatalog(transaction, ownerId, listId, true);
        const now = new Date();
        if (!catalog) {
          if (expectedVersion !== global.version) {
            throw new AdvancedEntityConflictError("The inherited status catalog changed.");
          }
          const [created] = await transaction
            .insert(taskStatusCatalogs)
            .values({
              id: randomUUID(),
              ownerId,
              listId,
              inherited,
              enabled: false,
              assignByDefault: false,
              version: 1,
              createdAt: now,
              updatedAt: now
            })
            .returning();
          catalog = created!;
          if (!inherited) {
            const globalDefinitions = await listDefinitions(transaction, ownerId, global.id);
            await transaction.insert(taskStatusDefinitions).values(
              globalDefinitions.map((status) => ({
                ...status,
                id: randomUUID(),
                catalogId: catalog!.id,
                createdAt: now,
                updatedAt: now
              }))
            );
          }
        } else {
          if (catalog.version !== expectedVersion) {
            throw new AdvancedEntityVersionConflictError(
              "status catalog",
              expectedVersion,
              catalog.version
            );
          }
          if (catalog.inherited === inherited) {
            throw new AdvancedEntityConflictError(
              inherited
                ? "This List already uses global statuses."
                : "This List already uses custom statuses."
            );
          }
          const hasDefinitions =
            (await listDefinitions(transaction, ownerId, catalog.id)).length > 0;
          if (!inherited && !hasDefinitions) {
            const globalDefinitions = await listDefinitions(transaction, ownerId, global.id);
            await transaction.insert(taskStatusDefinitions).values(
              globalDefinitions.map((status) => ({
                ...status,
                id: randomUUID(),
                catalogId: catalog!.id,
                createdAt: now,
                updatedAt: now
              }))
            );
          }
          const [updated] = await transaction
            .update(taskStatusCatalogs)
            .set({
              inherited,
              version: sql`${taskStatusCatalogs.version} + 1`,
              updatedAt: now
            })
            .where(
              and(
                eq(taskStatusCatalogs.ownerId, ownerId),
                eq(taskStatusCatalogs.id, catalog.id),
                eq(taskStatusCatalogs.version, expectedVersion)
              )
            )
            .returning();
          catalog = updated!;
        }
        // The List's tasks now show the other workflow, when its Statuses are on.
        const revision = await refreshStatusRows(transaction, ownerId, {
          braindump: false,
          listIds: catalog.enabled ? [listId] : []
        });
        await recordOwnerEntityWrite(
          transaction,
          ownerId,
          [{ entityKind: "status-catalog", entityId: catalog.id, changeKind: "upsert" }],
          { revision }
        );
        const effective = inherited ? global : catalog;
        return {
          id: effective.id,
          listId,
          inherited,
          enabled: catalog.enabled ?? false,
          assignByDefault: catalog.assignByDefault ?? false,
          version: catalog.version,
          privateVersion: catalog.version,
          statuses: await listDefinitions(transaction, ownerId, effective.id)
        };
      });
    },

    async setListSettings(
      ownerId: string,
      listId: string | null,
      settings: { enabled: boolean; assignByDefault: boolean },
      expectedVersion: number
    ) {
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        if (listId === null) {
          const catalog = await requireGlobalCatalog(transaction, ownerId);
          if (catalog.version !== expectedVersion) {
            throw new AdvancedEntityVersionConflictError(
              "status catalog",
              expectedVersion,
              catalog.version
            );
          }
          const now = new Date();
          const [updated] = await transaction
            .update(taskStatusCatalogs)
            .set({
              enabled: settings.enabled,
              assignByDefault: settings.enabled && settings.assignByDefault,
              version: sql`${taskStatusCatalogs.version} + 1`,
              updatedAt: now
            })
            .where(
              and(
                eq(taskStatusCatalogs.ownerId, ownerId),
                eq(taskStatusCatalogs.id, catalog.id),
                eq(taskStatusCatalogs.version, expectedVersion)
              )
            )
            .returning();
          if (!updated) throw new AdvancedEntityConflictError("The status catalog changed.");
          // Only Braindump uses the global settings; an inheriting List keeps its own.
          const change = statusSettingsRowChange(catalog, updated);
          const revision = await refreshStatusRows(transaction, ownerId, {
            braindump: change !== "none",
            listIds: [],
            ...(change === "default-shown" ? { defaultShownIn: updated.id } : {})
          });
          await recordOwnerEntityWrite(
            transaction,
            ownerId,
            [{ entityKind: "status-catalog", entityId: updated.id, changeKind: "upsert" }],
            { revision }
          );
          return {
            id: updated.id,
            listId: null,
            inherited: false,
            enabled: updated.enabled ?? false,
            assignByDefault: updated.assignByDefault ?? false,
            version: updated.version,
            privateVersion: updated.version,
            statuses: await listDefinitions(transaction, ownerId, updated.id)
          };
        }
        await requireOwnedList(transaction, ownerId, listId, true);
        const global = await requireGlobalCatalog(transaction, ownerId);
        let catalog = await loadOwnCatalog(transaction, ownerId, listId, true);
        // A List without its own row has Statuses off.
        const before = catalog ?? { enabled: false, assignByDefault: false };
        const now = new Date();
        if (!catalog) {
          if (expectedVersion !== global.version) {
            throw new AdvancedEntityConflictError("The inherited status catalog changed.");
          }
          const [created] = await transaction
            .insert(taskStatusCatalogs)
            .values({
              id: randomUUID(),
              ownerId,
              listId,
              inherited: true,
              enabled: settings.enabled,
              assignByDefault: settings.enabled && settings.assignByDefault,
              version: 1,
              createdAt: now,
              updatedAt: now
            })
            .returning();
          catalog = created!;
        } else {
          if (catalog.version !== expectedVersion) {
            throw new AdvancedEntityVersionConflictError(
              "status catalog",
              expectedVersion,
              catalog.version
            );
          }
          const [updated] = await transaction
            .update(taskStatusCatalogs)
            .set({
              enabled: settings.enabled,
              assignByDefault: settings.enabled && settings.assignByDefault,
              version: sql`${taskStatusCatalogs.version} + 1`,
              updatedAt: now
            })
            .where(
              and(
                eq(taskStatusCatalogs.ownerId, ownerId),
                eq(taskStatusCatalogs.id, catalog.id),
                eq(taskStatusCatalogs.version, expectedVersion)
              )
            )
            .returning();
          if (!updated) throw new AdvancedEntityConflictError("The status catalog changed.");
          catalog = updated;
        }
        const change = statusSettingsRowChange(before, catalog);
        const revision = await refreshStatusRows(transaction, ownerId, {
          braindump: false,
          listIds: change === "none" ? [] : [listId],
          ...(change === "default-shown"
            ? { defaultShownIn: catalog.inherited ? global.id : catalog.id }
            : {})
        });
        await recordOwnerEntityWrite(
          transaction,
          ownerId,
          [{ entityKind: "status-catalog", entityId: catalog.id, changeKind: "upsert" }],
          { revision }
        );
        const effective = catalog.inherited ? global : catalog;
        return {
          id: effective.id,
          listId,
          inherited: catalog.inherited,
          enabled: catalog.enabled ?? false,
          assignByDefault: catalog.assignByDefault ?? false,
          version: catalog.version,
          privateVersion: catalog.version,
          statuses: await listDefinitions(transaction, ownerId, effective.id)
        };
      });
    },

    async getForTasks(ownerId: string, taskIdsValue: unknown) {
      const taskIds = statusTaskIdsSchema.parse(taskIdsValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const rows = await statusTaskRows(transaction, ownerId, taskIds);
        if (rows.length !== taskIds.length) throw new AdvancedEntityNotFoundError("task");
        return projectTaskStatuses(transaction, ownerId, taskIds, rows, (listId) =>
          effectiveCatalog(transaction, ownerId, listId)
        );
      });
    },

    /**
     * Status metadata for serializing tasks a caller already read without the
     * owner lock, such as a sync pull. It takes no lock, creates no default
     * catalog, and omits tasks that no longer exist instead of failing, so a
     * concurrent hard delete cannot fail the read. Without a global catalog
     * statuses were never enabled, so it returns nothing.
     */
    async readForTasks(ownerId: string, taskIdsValue: unknown) {
      const taskIds = statusTaskIdsSchema.parse(taskIdsValue);
      const global = await loadOwnCatalog(database, ownerId, null);
      if (!global) return [];
      const rows = await statusTaskRows(database, ownerId, taskIds);
      return projectTaskStatuses(database, ownerId, taskIds, rows, (listId) =>
        readEffectiveCatalog(database, ownerId, listId, global)
      );
    },

    async assign(ownerId: string, taskId: string, statusId: string, expectedTaskVersion: number) {
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const task = await requireOwnedTask(transaction, ownerId, taskId, {
          activeOnly: true,
          forUpdate: true
        });
        if (task.version !== expectedTaskVersion) {
          throw new AdvancedEntityVersionConflictError("task", expectedTaskVersion, task.version);
        }
        const listId = await taskListId(transaction, ownerId, taskId);
        const effective = await effectiveCatalog(transaction, ownerId, listId);
        if (!effective.enabled) {
          throw new AdvancedEntityConflictError("Statuses are not enabled for this task.");
        }
        const status = effective.definitions.find(({ id }) => id === statusId);
        if (!status) throw new AdvancedEntityNotFoundError("status");
        const [previousSelection] = await transaction
          .select({
            statusId: taskStatusSelections.statusId,
            lastNonCompleteStatusId: taskStatusSelections.lastNonCompleteStatusId
          })
          .from(taskStatusSelections)
          .where(
            and(
              eq(taskStatusSelections.ownerId, ownerId),
              eq(taskStatusSelections.taskId, taskId),
              eq(taskStatusSelections.catalogId, effective.catalog.id)
            )
          )
          .limit(1);
        const previousStatus = effective.definitions.find(
          ({ id }) => id === previousSelection?.statusId
        );
        const lastNonCompleteStatusId =
          status.category !== "complete"
            ? status.id
            : previousStatus?.category !== "complete"
              ? previousStatus?.id
              : previousSelection?.lastNonCompleteStatusId;
        const taskVersion = await bumpOwnedTaskVersion(
          transaction,
          ownerId,
          taskId,
          expectedTaskVersion
        );
        const now = new Date();
        await transaction
          .insert(taskStatusSelections)
          .values({
            ownerId,
            taskId,
            catalogId: effective.catalog.id,
            statusId,
            lastNonCompleteStatusId,
            createdAt: now,
            updatedAt: now
          })
          .onConflictDoUpdate({
            target: [
              taskStatusSelections.ownerId,
              taskStatusSelections.taskId,
              taskStatusSelections.catalogId
            ],
            set: { statusId, lastNonCompleteStatusId, updatedAt: now }
          });
        return {
          taskId,
          taskVersion,
          catalog: {
            id: effective.catalog.id,
            listId,
            inherited: effective.inherited,
            enabled: effective.enabled,
            assignByDefault: effective.assignByDefault,
            version: effective.inherited
              ? (effective.privateCatalog?.version ?? effective.catalog.version)
              : effective.catalog.version,
            privateVersion: effective.privateCatalog?.version ?? null,
            statuses: effective.definitions
          },
          status,
          selectedStatusId: statusId
        };
      });
    }
  };
}

export type TaskStatusRepository = ReturnType<typeof createTaskStatusRepository>;
