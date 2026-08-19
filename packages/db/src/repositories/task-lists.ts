import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import { getDb } from "../client";
import {
  taskDue,
  taskLabels,
  taskListCustomIcons,
  taskLists,
  taskOrganization,
  taskRecurrenceSeries,
  taskSavedViews,
  tasks,
  type TaskList,
  type TaskListCustomIcon
} from "../schema";
import {
  assignTasksToListInputSchema,
  createTaskListInputSchema,
  removeTaskListInputSchema,
  renameTaskListInputSchema,
  reorderTaskListsInputSchema,
  reorderTaskOrganizationInputSchema,
  taskListMutationOptionsSchema,
  taskVersionsOptionsSchema,
  type AssignTasksToListInput,
  type CreateTaskListInput,
  type RemoveTaskListInput,
  type RenameTaskListInput,
  type ReorderTaskListsInput,
  type ReorderTaskOrganizationInput,
  type TaskListMutationOptions,
  type TaskVersionsOptions
} from "../task-system-inputs";
import { bumpOwnedTaskVersion } from "./advanced-task-helpers";
import {
  activeTaskCondition,
  getActiveTaskViews,
  lockTaskOwner,
  runTaskTransaction,
  SORT_KEY_STEP,
  taskViewSelection,
  TaskConflictError,
  TaskNotFoundError,
  TaskVersionConflictError,
  type TaskRepositoryDatabase,
  type TaskView
} from "./task-helpers";

export class TaskListNotFoundError extends TaskNotFoundError {
  constructor(listId: string) {
    super(listId);
    this.message = `List ${listId} was not found.`;
    this.name = "TaskListNotFoundError";
  }
}

export class TaskListConflictError extends TaskConflictError {
  constructor(message = "The List changed while it was being saved. Refresh and try again.") {
    super(message);
    this.name = "TaskListConflictError";
  }
}

export class TaskListNotEmptyError extends TaskListConflictError {
  readonly taskCount: number;

  constructor(taskCount: number) {
    super("The List still contains tasks. Confirm that every task should have no List.");
    this.name = "TaskListNotEmptyError";
    this.taskCount = taskCount;
  }
}

export interface RemoveTaskListResult {
  unassignedTaskCount: number;
}

function expectedListVersionCondition(expectedVersion?: number) {
  return expectedVersion === undefined ? undefined : eq(taskLists.version, expectedVersion);
}

function organizationListCondition(listId: string | null) {
  return listId === null ? isNull(taskOrganization.listId) : eq(taskOrganization.listId, listId);
}

function assertExactIds(
  currentIds: readonly string[],
  requestedIds: readonly string[],
  error: () => TaskConflictError
): void {
  const current = new Set(currentIds);
  if (current.size !== requestedIds.length || requestedIds.some((id) => !current.has(id))) {
    throw error();
  }
}

export function plannerSortKeysForListOrder(
  current: readonly Pick<TaskView, "id" | "plannedDate" | "sortKey">[],
  taskIds: readonly string[]
): ReadonlyMap<string, number> {
  const currentById = new Map(current.map((task) => [task.id, task]));
  const slotsByDate = new Map<string, number[]>();
  for (const task of current) {
    if (task.plannedDate === null) continue;
    const slots = slotsByDate.get(task.plannedDate) ?? [];
    slots.push(task.sortKey);
    slotsByDate.set(task.plannedDate, slots);
  }
  for (const slots of slotsByDate.values()) slots.sort((left, right) => left - right);
  const nextSlotByDate = new Map<string, number>();
  const sortKeys = new Map<string, number>();
  for (const taskId of taskIds) {
    const task = currentById.get(taskId);
    if (!task?.plannedDate) continue;
    const slotIndex = nextSlotByDate.get(task.plannedDate) ?? 0;
    const sortKey = slotsByDate.get(task.plannedDate)?.[slotIndex];
    if (sortKey !== undefined) sortKeys.set(taskId, sortKey);
    nextSlotByDate.set(task.plannedDate, slotIndex + 1);
  }
  return sortKeys;
}

const customListIconSchema = z
  .object({
    contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
    contentBase64: z.string().min(1).max(180_000),
    byteSize: z.number().int().min(1).max(131_072)
  })
  .strict()
  .refine(
    ({ contentBase64, byteSize }) => Buffer.from(contentBase64, "base64").byteLength === byteSize,
    { message: "The custom List icon size did not match its content." }
  );

export function createTaskListRepository<TQueryResult extends PgQueryResultHKT = PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  async function requireList(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    listId: string,
    options: { activeOnly?: boolean; forUpdate?: boolean } = {}
  ): Promise<TaskList> {
    let query = taskDatabase
      .select()
      .from(taskLists)
      .where(
        and(
          eq(taskLists.id, listId),
          eq(taskLists.ownerId, ownerId),
          options.activeOnly ? isNull(taskLists.archivedAt) : undefined
        )
      );
    if (options.forUpdate) {
      query = query.for("update") as typeof query;
    }
    const [list] = await query.limit(1);
    if (!list) throw new TaskListNotFoundError(listId);
    return list;
  }

  function requireListVersion(list: TaskList, expectedVersion: number | undefined): void {
    if (expectedVersion !== undefined && list.version !== expectedVersion) {
      throw new TaskListConflictError("The List version did not match the current version.");
    }
  }

  async function nextListSortKey(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string
  ): Promise<number> {
    const [lastList] = await taskDatabase
      .select({ sortKey: taskLists.sortKey })
      .from(taskLists)
      .where(and(eq(taskLists.ownerId, ownerId), isNull(taskLists.archivedAt)))
      .orderBy(desc(taskLists.sortKey))
      .limit(1);
    return (lastList?.sortKey ?? 0) + SORT_KEY_STEP;
  }

  async function nextOrganizationSortKey(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    listId: string | null
  ): Promise<number> {
    const effectiveSortKey = sql<number>`coalesce(${taskOrganization.sortKey}, ${tasks.sortKey})`;
    const [lastTask] = await taskDatabase
      .select({ sortKey: effectiveSortKey })
      .from(tasks)
      .leftJoin(
        taskOrganization,
        and(eq(taskOrganization.taskId, tasks.id), eq(taskOrganization.ownerId, tasks.ownerId))
      )
      .where(and(activeTaskCondition(ownerId), organizationListCondition(listId)))
      .orderBy(desc(effectiveSortKey))
      .limit(1);
    return (lastTask?.sortKey ?? 0) + SORT_KEY_STEP;
  }

  async function getTasksInScope(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    listId: string | null,
    lock = false
  ): Promise<TaskView[]> {
    let query = taskDatabase
      .select(taskViewSelection)
      .from(tasks)
      .leftJoin(
        taskOrganization,
        and(eq(taskOrganization.taskId, tasks.id), eq(taskOrganization.ownerId, tasks.ownerId))
      )
      .leftJoin(taskDue, and(eq(taskDue.taskId, tasks.id), eq(taskDue.ownerId, tasks.ownerId)))
      .where(and(activeTaskCondition(ownerId), organizationListCondition(listId)))
      .orderBy(
        asc(sql`coalesce(${taskOrganization.sortKey}, ${tasks.sortKey})`),
        asc(tasks.createdAt),
        asc(tasks.id)
      );
    if (lock) {
      query = query.for("update", { of: tasks }) as typeof query;
    }
    return query;
  }

  async function bumpTaskVersion(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    taskId: string,
    expectedVersion?: number,
    includeTrashed = false
  ): Promise<void> {
    await bumpOwnedTaskVersion(taskDatabase, ownerId, taskId, expectedVersion, {
      activeOnly: !includeTrashed
    });
  }

  return {
    async list(ownerId: string, options: { archived?: boolean } = {}): Promise<TaskList[]> {
      return database
        .select()
        .from(taskLists)
        .where(
          and(
            eq(taskLists.ownerId, ownerId),
            options.archived ? isNotNull(taskLists.archivedAt) : isNull(taskLists.archivedAt)
          )
        )
        .orderBy(asc(taskLists.sortKey), asc(taskLists.createdAt), asc(taskLists.id));
    },

    async getById(ownerId: string, listId: string): Promise<TaskList | null> {
      const [list] = await database
        .select()
        .from(taskLists)
        .where(and(eq(taskLists.id, listId), eq(taskLists.ownerId, ownerId)))
        .limit(1);
      return list ?? null;
    },

    async getCustomIcon(ownerId: string, listId: string): Promise<TaskListCustomIcon | null> {
      await requireList(database, ownerId, listId);
      const [icon] = await database
        .select()
        .from(taskListCustomIcons)
        .where(
          and(eq(taskListCustomIcons.ownerId, ownerId), eq(taskListCustomIcons.listId, listId))
        )
        .limit(1);
      return icon ?? null;
    },

    async setCustomIcon(
      ownerId: string,
      listId: string,
      iconValue: z.input<typeof customListIconSchema> | null,
      expectedVersion: number
    ): Promise<{ listVersion: number; icon: TaskListCustomIcon | null }> {
      const icon = iconValue === null ? null : customListIconSchema.parse(iconValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const list = await requireList(transaction, ownerId, listId, {
          activeOnly: true,
          forUpdate: true
        });
        requireListVersion(list, expectedVersion);
        const now = new Date();
        let storedIcon: TaskListCustomIcon | null = null;
        if (icon === null) {
          await transaction
            .delete(taskListCustomIcons)
            .where(
              and(eq(taskListCustomIcons.ownerId, ownerId), eq(taskListCustomIcons.listId, listId))
            );
        } else {
          const [stored] = await transaction
            .insert(taskListCustomIcons)
            .values({ ownerId, listId, ...icon, updatedAt: now })
            .onConflictDoUpdate({
              target: [taskListCustomIcons.ownerId, taskListCustomIcons.listId],
              set: { ...icon, updatedAt: now }
            })
            .returning();
          storedIcon = stored ?? null;
        }
        const [updatedList] = await transaction
          .update(taskLists)
          .set({ version: sql`${taskLists.version} + 1`, updatedAt: now })
          .where(
            and(
              eq(taskLists.ownerId, ownerId),
              eq(taskLists.id, listId),
              eq(taskLists.version, expectedVersion)
            )
          )
          .returning({ version: taskLists.version });
        if (!updatedList) throw new TaskListConflictError();
        return { listVersion: updatedList.version, icon: storedIcon };
      });
    },

    async getTasks(ownerId: string, listId: string | null): Promise<TaskView[]> {
      if (listId !== null) {
        await requireList(database, ownerId, listId);
      }
      return getTasksInScope(database, ownerId, listId);
    },

    async create(ownerId: string, input: CreateTaskListInput): Promise<TaskList> {
      const parsed = createTaskListInputSchema.parse(input);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskOwner(taskDatabase, ownerId);
        const sortKey = parsed.sortKey ?? (await nextListSortKey(taskDatabase, ownerId));
        const [created] = await taskDatabase
          .insert(taskLists)
          .values({
            id: parsed.id,
            ownerId,
            name: parsed.name,
            icon: parsed.icon,
            colorToken: parsed.colorToken,
            sortKey,
            version: 1
          })
          .onConflictDoNothing()
          .returning();
        if (!created && parsed.id !== undefined) {
          const [existing] = await taskDatabase
            .select()
            .from(taskLists)
            .where(and(eq(taskLists.id, parsed.id), eq(taskLists.ownerId, ownerId)))
            .limit(1);
          if (
            existing?.name === parsed.name &&
            existing.icon === parsed.icon &&
            existing.colorToken === parsed.colorToken &&
            existing.sortKey === sortKey
          ) {
            return existing;
          }
        }
        if (!created) throw new TaskListConflictError("The List could not be created.");
        return created;
      });
    },

    async rename(
      ownerId: string,
      listId: string,
      input: RenameTaskListInput,
      options: TaskListMutationOptions = {}
    ): Promise<TaskList> {
      const parsed = renameTaskListInputSchema.parse(input);
      const parsedOptions = taskListMutationOptionsSchema.parse(options);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskOwner(taskDatabase, ownerId);
        const current = await requireList(taskDatabase, ownerId, listId, {
          forUpdate: true
        });
        requireListVersion(current, parsedOptions.expectedVersion);
        const nextIcon = parsed.icon === undefined ? current.icon : parsed.icon;
        const nextColorToken =
          parsed.colorToken === undefined ? current.colorToken : parsed.colorToken;
        if (
          current.name === parsed.name &&
          current.icon === nextIcon &&
          current.colorToken === nextColorToken
        ) {
          return current;
        }

        const [updated] = await taskDatabase
          .update(taskLists)
          .set({
            name: parsed.name,
            icon: nextIcon,
            colorToken: nextColorToken,
            version: sql`${taskLists.version} + 1`,
            updatedAt: new Date()
          })
          .where(
            and(
              eq(taskLists.id, listId),
              eq(taskLists.ownerId, ownerId),
              expectedListVersionCondition(parsedOptions.expectedVersion)
            )
          )
          .returning();
        if (!updated) throw new TaskListConflictError();
        return updated;
      });
    },

    async archive(
      ownerId: string,
      listId: string,
      options: TaskListMutationOptions = {},
      now = new Date()
    ): Promise<TaskList> {
      const parsedOptions = taskListMutationOptionsSchema.parse(options);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskOwner(taskDatabase, ownerId);
        const current = await requireList(taskDatabase, ownerId, listId, {
          forUpdate: true
        });
        requireListVersion(current, parsedOptions.expectedVersion);
        if (current.archivedAt !== null) return current;

        const [updated] = await taskDatabase
          .update(taskLists)
          .set({
            archivedAt: now,
            version: sql`${taskLists.version} + 1`,
            updatedAt: now
          })
          .where(
            and(
              eq(taskLists.id, listId),
              eq(taskLists.ownerId, ownerId),
              expectedListVersionCondition(parsedOptions.expectedVersion)
            )
          )
          .returning();
        if (!updated) throw new TaskListConflictError();
        return updated;
      });
    },

    async restore(
      ownerId: string,
      listId: string,
      options: TaskListMutationOptions = {},
      now = new Date()
    ): Promise<TaskList> {
      const parsedOptions = taskListMutationOptionsSchema.parse(options);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskOwner(taskDatabase, ownerId);
        const current = await requireList(taskDatabase, ownerId, listId, {
          forUpdate: true
        });
        requireListVersion(current, parsedOptions.expectedVersion);
        if (current.archivedAt === null) return current;

        const [updated] = await taskDatabase
          .update(taskLists)
          .set({
            archivedAt: null,
            version: sql`${taskLists.version} + 1`,
            updatedAt: now
          })
          .where(
            and(
              eq(taskLists.id, listId),
              eq(taskLists.ownerId, ownerId),
              expectedListVersionCondition(parsedOptions.expectedVersion)
            )
          )
          .returning();
        if (!updated) throw new TaskListConflictError();
        return updated;
      });
    },

    async reorder(
      ownerId: string,
      input: ReorderTaskListsInput,
      options: TaskVersionsOptions = {}
    ): Promise<TaskList[]> {
      const parsed = reorderTaskListsInputSchema.parse(input);
      const parsedOptions = taskVersionsOptionsSchema.parse(options);
      for (const version of Object.values(parsedOptions.expectedVersions ?? {})) {
        z.number().int().min(1).parse(version);
      }

      return runTaskTransaction(
        database,
        async (taskDatabase) => {
          await lockTaskOwner(taskDatabase, ownerId);
          const current = await taskDatabase
            .select()
            .from(taskLists)
            .where(and(eq(taskLists.ownerId, ownerId), isNull(taskLists.archivedAt)))
            .for("update");
          assertExactIds(
            current.map(({ id }) => id),
            parsed.listIds,
            () => new TaskListConflictError("The active Lists changed during reorder.")
          );
          const currentById = new Map(current.map((list) => [list.id, list]));
          const updated: TaskList[] = [];
          const updatedAt = new Date();
          for (const [index, listId] of parsed.listIds.entries()) {
            const expectedVersion = parsedOptions.expectedVersions?.[listId];
            const existing = currentById.get(listId);
            if (!existing) throw new TaskListConflictError();
            requireListVersion(existing, expectedVersion);
            const [list] = await taskDatabase
              .update(taskLists)
              .set({
                sortKey: (index + 1) * SORT_KEY_STEP,
                version: sql`${taskLists.version} + 1`,
                updatedAt
              })
              .where(
                and(
                  eq(taskLists.id, listId),
                  eq(taskLists.ownerId, ownerId),
                  expectedListVersionCondition(expectedVersion)
                )
              )
              .returning();
            if (!list) throw new TaskListConflictError();
            updated.push(list);
          }
          return updated;
        },
        () => new TaskListConflictError("The active Lists changed during reorder.")
      );
    },

    async assignTasks(
      ownerId: string,
      input: AssignTasksToListInput,
      options: TaskVersionsOptions = {}
    ): Promise<TaskView[]> {
      const parsed = assignTasksToListInputSchema.parse(input);
      const parsedOptions = taskVersionsOptionsSchema.parse(options);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskOwner(taskDatabase, ownerId);
        if (parsed.listId !== null) {
          await requireList(taskDatabase, ownerId, parsed.listId, {
            activeOnly: true,
            forUpdate: true
          });
        }

        const current = await getActiveTaskViews(taskDatabase, ownerId, parsed.taskIds);
        const currentById = new Map(current.map((task) => [task.id, task]));
        const missing = parsed.taskIds.find((taskId) => !currentById.has(taskId));
        if (missing) throw new TaskNotFoundError(missing);

        const firstSortKey =
          parsed.organizationSortKey ??
          (await nextOrganizationSortKey(taskDatabase, ownerId, parsed.listId));
        const updatedAt = new Date();
        for (const [index, taskId] of parsed.taskIds.entries()) {
          const currentTask = currentById.get(taskId);
          if (!currentTask) throw new TaskNotFoundError(taskId);
          const expectedVersion = parsedOptions.expectedVersions?.[taskId];
          if (expectedVersion !== undefined && currentTask.version !== expectedVersion) {
            throw new TaskVersionConflictError(expectedVersion, currentTask);
          }
          const sortKey = firstSortKey + index * SORT_KEY_STEP;
          await taskDatabase
            .insert(taskOrganization)
            .values({
              taskId,
              ownerId,
              listId: parsed.listId,
              sortKey,
              createdAt: updatedAt,
              updatedAt
            })
            .onConflictDoUpdate({
              target: taskOrganization.taskId,
              set: {
                ownerId,
                listId: parsed.listId,
                sortKey,
                updatedAt
              }
            });
          await bumpTaskVersion(taskDatabase, ownerId, taskId, expectedVersion);
        }

        const updated = await getActiveTaskViews(taskDatabase, ownerId, parsed.taskIds);
        const updatedById = new Map(updated.map((task) => [task.id, task]));
        return parsed.taskIds.map((taskId) => {
          const task = updatedById.get(taskId);
          if (!task) throw new TaskNotFoundError(taskId);
          return task;
        });
      });
    },

    async reorderTasks(
      ownerId: string,
      input: ReorderTaskOrganizationInput,
      options: TaskVersionsOptions = {}
    ): Promise<TaskView[]> {
      const parsed = reorderTaskOrganizationInputSchema.parse(input);
      const parsedOptions = taskVersionsOptionsSchema.parse(options);
      return runTaskTransaction(
        database,
        async (taskDatabase) => {
          await lockTaskOwner(taskDatabase, ownerId);
          if (parsed.listId !== null) {
            await requireList(taskDatabase, ownerId, parsed.listId, {
              activeOnly: true,
              forUpdate: true
            });
          }
          const current = await getTasksInScope(taskDatabase, ownerId, parsed.listId, true);
          assertExactIds(
            current.map(({ id }) => id),
            parsed.taskIds,
            () =>
              new TaskListConflictError("The affected organization order changed during reorder.")
          );
          const currentById = new Map(current.map((task) => [task.id, task]));
          const updatedAt = new Date();
          for (const [index, taskId] of parsed.taskIds.entries()) {
            const currentTask = currentById.get(taskId);
            if (!currentTask) throw new TaskNotFoundError(taskId);
            const expectedVersion = parsedOptions.expectedVersions?.[taskId];
            if (expectedVersion !== undefined && currentTask.version !== expectedVersion) {
              throw new TaskVersionConflictError(expectedVersion, currentTask);
            }
            await taskDatabase
              .insert(taskOrganization)
              .values({
                taskId,
                ownerId,
                listId: parsed.listId,
                sortKey: (index + 1) * SORT_KEY_STEP,
                createdAt: updatedAt,
                updatedAt
              })
              .onConflictDoUpdate({
                target: taskOrganization.taskId,
                set: {
                  ownerId,
                  listId: parsed.listId,
                  sortKey: (index + 1) * SORT_KEY_STEP,
                  updatedAt
                }
              });
            await bumpTaskVersion(taskDatabase, ownerId, taskId, expectedVersion);
          }

          const updated = await getActiveTaskViews(taskDatabase, ownerId, parsed.taskIds);
          const updatedById = new Map(updated.map((task) => [task.id, task]));
          return parsed.taskIds.map((taskId) => {
            const task = updatedById.get(taskId);
            if (!task) throw new TaskNotFoundError(taskId);
            return task;
          });
        },
        () => new TaskListConflictError("The affected organization order changed during reorder.")
      );
    },

    async reorderTasksWithPlannerDays(
      ownerId: string,
      input: ReorderTaskOrganizationInput,
      options: TaskVersionsOptions = {}
    ): Promise<TaskView[]> {
      const parsed = reorderTaskOrganizationInputSchema.parse(input);
      const parsedOptions = taskVersionsOptionsSchema.parse(options);
      if (parsed.listId === null) {
        throw new TaskListConflictError("List-view ordering requires an active List.");
      }
      return runTaskTransaction(
        database,
        async (taskDatabase) => {
          await lockTaskOwner(taskDatabase, ownerId);
          await requireList(taskDatabase, ownerId, parsed.listId!, {
            activeOnly: true,
            forUpdate: true
          });
          const current = await getTasksInScope(taskDatabase, ownerId, parsed.listId, true);
          assertExactIds(
            current.map(({ id }) => id),
            parsed.taskIds,
            () =>
              new TaskListConflictError("The affected organization order changed during reorder.")
          );
          const currentById = new Map(current.map((task) => [task.id, task]));
          const plannerSortKeys = plannerSortKeysForListOrder(current, parsed.taskIds);
          const updatedAt = new Date();
          for (const [index, taskId] of parsed.taskIds.entries()) {
            const currentTask = currentById.get(taskId);
            if (!currentTask) throw new TaskNotFoundError(taskId);
            const expectedVersion = parsedOptions.expectedVersions?.[taskId];
            if (expectedVersion !== undefined && currentTask.version !== expectedVersion) {
              throw new TaskVersionConflictError(expectedVersion, currentTask);
            }
            await taskDatabase
              .insert(taskOrganization)
              .values({
                taskId,
                ownerId,
                listId: parsed.listId,
                sortKey: (index + 1) * SORT_KEY_STEP,
                createdAt: updatedAt,
                updatedAt
              })
              .onConflictDoUpdate({
                target: taskOrganization.taskId,
                set: {
                  ownerId,
                  listId: parsed.listId,
                  sortKey: (index + 1) * SORT_KEY_STEP,
                  updatedAt
                }
              });
            const nextSortKey = plannerSortKeys.get(taskId);
            if (nextSortKey !== undefined && nextSortKey !== currentTask.sortKey) {
              await taskDatabase
                .update(tasks)
                .set({ sortKey: nextSortKey })
                .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, taskId)));
            }
            await bumpTaskVersion(taskDatabase, ownerId, taskId, expectedVersion);
          }

          const updated = await getActiveTaskViews(taskDatabase, ownerId, parsed.taskIds);
          const updatedById = new Map(updated.map((task) => [task.id, task]));
          return parsed.taskIds.map((taskId) => {
            const task = updatedById.get(taskId);
            if (!task) throw new TaskNotFoundError(taskId);
            return task;
          });
        },
        () => new TaskListConflictError("The affected organization order changed during reorder.")
      );
    },

    async remove(
      ownerId: string,
      listId: string,
      input: RemoveTaskListInput = {}
    ): Promise<RemoveTaskListResult> {
      const parsed = removeTaskListInputSchema.parse(input);
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskOwner(taskDatabase, ownerId);
        const list = await requireList(taskDatabase, ownerId, listId, {
          forUpdate: true
        });
        requireListVersion(list, parsed.expectedVersion);

        const savedViews = await taskDatabase
          .select({ definition: taskSavedViews.definition })
          .from(taskSavedViews)
          .where(eq(taskSavedViews.ownerId, ownerId))
          .for("update");
        const savedViewReferencesList = savedViews.some(({ definition }) =>
          definition.filters.some(
            (filter) => filter.field === "list" && filter.ids.includes(listId)
          )
        );
        if (savedViewReferencesList) {
          throw new TaskListConflictError(
            "Remove this List from every active or archived saved view before deleting it."
          );
        }

        const memberships = await taskDatabase
          .select({
            taskId: taskOrganization.taskId,
            sortKey: taskOrganization.sortKey
          })
          .from(taskOrganization)
          .where(and(eq(taskOrganization.ownerId, ownerId), eq(taskOrganization.listId, listId)))
          .orderBy(asc(taskOrganization.sortKey), asc(taskOrganization.taskId))
          .for("update");
        if (memberships.length > 0 && !parsed.unassignTasks) {
          throw new TaskListNotEmptyError(memberships.length);
        }

        let sortKey = await nextOrganizationSortKey(taskDatabase, ownerId, null);
        for (const membership of memberships) {
          await taskDatabase
            .update(taskOrganization)
            .set({
              listId: null,
              sortKey,
              updatedAt: new Date()
            })
            .where(
              and(
                eq(taskOrganization.taskId, membership.taskId),
                eq(taskOrganization.ownerId, ownerId),
                eq(taskOrganization.listId, listId)
              )
            );
          await bumpTaskVersion(taskDatabase, ownerId, membership.taskId, undefined, true);
          sortKey += SORT_KEY_STEP;
        }

        const now = new Date();
        await taskDatabase
          .update(taskRecurrenceSeries)
          .set({
            template: sql`jsonb_set(
              ${taskRecurrenceSeries.template},
              '{organization}',
              '{"kind":"braindump"}'::jsonb,
              true
            )`,
            version: sql`${taskRecurrenceSeries.version} + 1`,
            updatedAt: now
          })
          .where(
            and(
              eq(taskRecurrenceSeries.ownerId, ownerId),
              sql`${taskRecurrenceSeries.template}->'organization'->>'kind' = 'list'`,
              sql`${taskRecurrenceSeries.template}->'organization'->>'listId' = ${listId}`
            )
          );

        const scopedLabels = await taskDatabase
          .select({ id: taskLabels.id })
          .from(taskLabels)
          .where(and(eq(taskLabels.ownerId, ownerId), eq(taskLabels.listId, listId)))
          .for("update");
        for (const { id: labelId } of scopedLabels) {
          await taskDatabase
            .update(taskRecurrenceSeries)
            .set({
              template: sql`jsonb_set(
                ${taskRecurrenceSeries.template},
                '{labelIds}',
                (${taskRecurrenceSeries.template}->'labelIds') - ${labelId}::text,
                true
              )`,
              version: sql`${taskRecurrenceSeries.version} + 1`,
              updatedAt: now
            })
            .where(
              and(
                eq(taskRecurrenceSeries.ownerId, ownerId),
                sql`jsonb_exists(${taskRecurrenceSeries.template}->'labelIds', ${labelId})`
              )
            );
        }
        if (scopedLabels.length > 0) {
          await taskDatabase
            .delete(taskLabels)
            .where(and(eq(taskLabels.ownerId, ownerId), eq(taskLabels.listId, listId)));
        }

        const [removed] = await taskDatabase
          .delete(taskLists)
          .where(
            and(
              eq(taskLists.id, listId),
              eq(taskLists.ownerId, ownerId),
              expectedListVersionCondition(parsed.expectedVersion)
            )
          )
          .returning({ id: taskLists.id });
        if (!removed) throw new TaskListConflictError();
        return { unassignedTaskCount: memberships.length };
      });
    }
  };
}

export type TaskListRepository = ReturnType<typeof createTaskListRepository>;
