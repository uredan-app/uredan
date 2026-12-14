import { and, asc, desc, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import { getDb } from "../client";
import {
  ownerEntityChanges,
  taskDue,
  taskLabels,
  taskListCustomIcons,
  taskLists,
  taskOrganization,
  taskRecurrenceSeries,
  taskSavedViews,
  taskStatusCatalogs,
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
import {
  assertListParentMove,
  listDepth,
  MAX_LIST_NESTING_DEPTH,
  ListHierarchyError,
  type ListHierarchyNode
} from "../list-hierarchy";
import { positionKeyFromLegacySortKey } from "../position";
import { allocateOwnerRevision, recordOwnerEntityWrite } from "../task-sync";
import { alreadyAtIndex, anchoredIndex, anchoredSortKeys } from "./anchored-order";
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

/**
 * A caller-generated List ID that already exists (ADR 0055, "Create"). The message never says
 * whose List holds the ID.
 */
export class TaskListAlreadyExistsError extends TaskListConflictError {
  constructor() {
    super("A List with this identity already exists.");
    this.name = "TaskListAlreadyExistsError";
  }
}

/**
 * A field-level compare-and-set failure (ADR 0055, "Field updates"): each named field holds
 * neither the expected base value nor the attempted value.
 */
export class TaskListFieldConflictError extends TaskListConflictError {
  readonly fields: readonly string[];

  constructor(fields: readonly string[]) {
    super("The List changed while it was being saved. Refresh and try again.");
    this.name = "TaskListFieldConflictError";
    this.fields = fields;
  }
}

/**
 * A parent List that a create or move names is unusable: `missing` when it does not exist for
 * the owner, `archived` when it was archived, and `hierarchy` when the result would be a cycle
 * or deeper than four levels (ADR 0046).
 */
export class TaskListParentError extends TaskListConflictError {
  readonly reason: "missing" | "archived" | "hierarchy";

  constructor(reason: "missing" | "archived" | "hierarchy", message: string) {
    super(message);
    this.name = "TaskListParentError";
    this.reason = reason;
  }
}

export interface RemoveTaskListResult {
  unassignedTaskCount: number;
}

/** The List fields a field-level update (ADR 0055) may change; a parent change is a move. */
export type TaskListFieldValues = {
  name?: string;
  icon?: string | null;
  colorToken?: string | null;
};

const taskListFieldValuesSchema = z
  .object({
    name: renameTaskListInputSchema.shape.name.optional(),
    icon: renameTaskListInputSchema.shape.icon,
    colorToken: renameTaskListInputSchema.shape.colorToken
  })
  .strict();

const TASK_LIST_FIELDS = ["name", "icon", "colorToken"] as const;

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

/**
 * Authority for mirroring a List order into each Planner day: every task keeps its day and
 * reuses one of the sort-key slots that day already occupies. `mirrorListOrderIntoPlannerDays`
 * in `apps/app/src/components/tasks-client.tsx` mirrors this optimistically for the browser
 * (it cannot import this server-only package) and must be changed together with it.
 */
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

/** One Planner position on a day: the server orders by `sort_key`, the device by `position_key`. */
export type PlannerSlot = { sortKey: number; positionKey: string };

/**
 * The Planner positions after one task moves inside its List (ADR 0055, "The Planner mirror is
 * preserved"): the List's tasks on the moved task's planned day trade the positions they already
 * hold, each a `sort_key` and `position_key` pair, in the List's new relative order
 * (`listOrder`). A pair moves whole, so no key goes through a float: a deep midpoint
 * `position_key` that a double cannot hold keeps its exact digits. The day's List tasks hold the
 * same pairs before and after, so a task outside the List keeps its keys and its place among
 * them, and no other day is touched. Slots sort as the server orders a day, by `sort_key` and
 * then `position_key`; a task with no `position_key` yet takes the one sync reconciliation would
 * give it. Returns only the tasks whose pair changes. `plannerSortKeysForListOrder` (the
 * whole-set reorder) is left as it is.
 */
export function plannerSlotsForListMove(
  listOrder: readonly Pick<TaskView, "id" | "plannedDate" | "sortKey" | "positionKey">[],
  movedTaskId: string
): ReadonlyMap<string, PlannerSlot> {
  const moved = listOrder.find(({ id }) => id === movedTaskId);
  if (!moved?.plannedDate) return new Map();
  const day = listOrder.filter(({ plannedDate }) => plannedDate === moved.plannedDate);
  const slotOf = (task: (typeof day)[number]): PlannerSlot => ({
    sortKey: task.sortKey,
    positionKey: task.positionKey ?? positionKeyFromLegacySortKey(task.sortKey)
  });
  const slots = day
    .map(slotOf)
    .sort(
      (left, right) =>
        left.sortKey - right.sortKey ||
        (left.positionKey < right.positionKey ? -1 : left.positionKey > right.positionKey ? 1 : 0)
    );
  const changes = new Map<string, PlannerSlot>();
  for (const [index, task] of day.entries()) {
    const slot = slots[index]!;
    if (slot.sortKey !== task.sortKey || slot.positionKey !== task.positionKey) {
      changes.set(task.id, slot);
    }
  }
  return changes;
}

/** The most tasks a List may hold for a single-task move, as for a whole-set reorder. */
const MOVE_IN_LIST_MAX_TASKS = 10_000;

const moveTaskInListInputSchema = z
  .object({
    taskId: z.uuid(),
    listId: z.uuid(),
    beforeId: z.uuid().nullable(),
    afterId: z.uuid().nullable()
  })
  .strict()
  .refine(
    ({ taskId, beforeId, afterId }) => beforeId !== taskId && afterId !== taskId,
    "A task cannot be placed next to itself."
  );

export type MoveTaskInListInput = z.infer<typeof moveTaskInListInputSchema>;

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

  function listSortsBefore(left: TaskList, right: TaskList): boolean {
    if (left.sortKey !== right.sortKey) return left.sortKey < right.sortKey;
    const leftCreated = left.createdAt.getTime();
    const rightCreated = right.createdAt.getTime();
    if (leftCreated !== rightCreated) return leftCreated < rightCreated;
    return left.id < right.id;
  }

  function hierarchyNodes(lists: readonly TaskList[]): ListHierarchyNode[] {
    return lists.map((list) => ({ id: list.id, parentListId: list.parentListId }));
  }

  async function requireActiveParent(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    parentListId: string | null,
    currentLists: readonly TaskList[],
    movingListId?: string
  ): Promise<void> {
    if (parentListId === null) return;
    const parent = currentLists.find((list) => list.id === parentListId);
    if (!parent || parent.archivedAt !== null) {
      await requireList(taskDatabase, ownerId, parentListId, {
        activeOnly: true,
        forUpdate: true
      });
    }
    if (movingListId) {
      try {
        assertListParentMove(hierarchyNodes(currentLists), movingListId, parentListId);
      } catch (error) {
        if (error instanceof ListHierarchyError) {
          throw new TaskListConflictError(error.message);
        }
        throw error;
      }
      return;
    }
    if (listDepth(hierarchyNodes(currentLists), parentListId) + 1 > MAX_LIST_NESTING_DEPTH) {
      throw new TaskListConflictError("A List can be nested at most four levels deep.");
    }
  }

  async function nextListSortKey(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    parentListId: string | null
  ): Promise<number> {
    const [lastList] = await taskDatabase
      .select({ sortKey: taskLists.sortKey })
      .from(taskLists)
      .where(
        and(
          eq(taskLists.ownerId, ownerId),
          isNull(taskLists.archivedAt),
          parentListId === null
            ? isNull(taskLists.parentListId)
            : eq(taskLists.parentListId, parentListId)
        )
      )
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

  // Both List-ordering entry points share one transaction. `mirrorPlannerDays` additionally
  // rewrites each task's Planner `sortKey` into the slots that day already occupies, so the
  // relative List order shows up in the Planner without moving a task to another day.
  async function reorderTasksInScope(
    ownerId: string,
    input: ReorderTaskOrganizationInput,
    options: TaskVersionsOptions,
    mirrorPlannerDays: boolean
  ): Promise<TaskView[]> {
    const parsed = reorderTaskOrganizationInputSchema.parse(input);
    const parsedOptions = taskVersionsOptionsSchema.parse(options);
    if (mirrorPlannerDays && parsed.listId === null) {
      throw new TaskListConflictError("List-view ordering requires an active List.");
    }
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
          () => new TaskListConflictError("The affected organization order changed during reorder.")
        );
        const currentById = new Map(current.map((task) => [task.id, task]));
        const plannerSortKeys = mirrorPlannerDays
          ? plannerSortKeysForListOrder(current, parsed.taskIds)
          : null;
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
          const nextSortKey = plannerSortKeys?.get(taskId);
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
  }

  async function bumpTaskVersion(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    taskId: string,
    expectedVersion?: number,
    includeTrashed = false,
    revision?: bigint
  ): Promise<void> {
    await bumpOwnedTaskVersion(taskDatabase, ownerId, taskId, expectedVersion, {
      activeOnly: !includeTrashed,
      ...(revision === undefined ? {} : { revision })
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

    async listCustomIconListIds(ownerId: string): Promise<string[]> {
      const rows = await database
        .select({ listId: taskListCustomIcons.listId })
        .from(taskListCustomIcons)
        .where(eq(taskListCustomIcons.ownerId, ownerId));
      return rows.map(({ listId }) => listId);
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
        await recordOwnerEntityWrite(transaction, ownerId, [
          { entityKind: "list", entityId: listId, changeKind: "upsert" }
        ]);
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
        const parentListId = parsed.parentListId ?? null;
        const current = await taskDatabase
          .select()
          .from(taskLists)
          .where(and(eq(taskLists.ownerId, ownerId), isNull(taskLists.archivedAt)))
          .for("update");
        await requireActiveParent(taskDatabase, ownerId, parentListId, current);
        const sortKey =
          parsed.sortKey ?? (await nextListSortKey(taskDatabase, ownerId, parentListId));
        const [created] = await taskDatabase
          .insert(taskLists)
          .values({
            id: parsed.id,
            ownerId,
            name: parsed.name,
            icon: parsed.icon,
            colorToken: parsed.colorToken,
            parentListId,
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
            existing.parentListId === parentListId &&
            existing.sortKey === sortKey
          ) {
            return existing;
          }
        }
        if (!created) throw new TaskListConflictError("The List could not be created.");
        await recordOwnerEntityWrite(taskDatabase, ownerId, [
          { entityKind: "list", entityId: created.id, changeKind: "upsert" }
        ]);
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
        const nextParentListId =
          parsed.parentListId === undefined ? current.parentListId : parsed.parentListId;
        if (
          current.name === parsed.name &&
          current.icon === nextIcon &&
          current.colorToken === nextColorToken &&
          current.parentListId === nextParentListId
        ) {
          return current;
        }

        if (nextParentListId !== current.parentListId) {
          const siblings = await taskDatabase
            .select()
            .from(taskLists)
            .where(and(eq(taskLists.ownerId, ownerId), isNull(taskLists.archivedAt)))
            .for("update");
          await requireActiveParent(taskDatabase, ownerId, nextParentListId, siblings, listId);
        }

        const nextSortKey =
          nextParentListId === current.parentListId
            ? current.sortKey
            : await nextListSortKey(taskDatabase, ownerId, nextParentListId);

        const [updated] = await taskDatabase
          .update(taskLists)
          .set({
            name: parsed.name,
            icon: nextIcon,
            colorToken: nextColorToken,
            parentListId: nextParentListId,
            sortKey: nextSortKey,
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
        await recordOwnerEntityWrite(taskDatabase, ownerId, [
          { entityKind: "list", entityId: updated.id, changeKind: "upsert" }
        ]);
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
        await recordOwnerEntityWrite(taskDatabase, ownerId, [
          { entityKind: "list", entityId: updated.id, changeKind: "upsert" }
        ]);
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
        await recordOwnerEntityWrite(taskDatabase, ownerId, [
          { entityKind: "list", entityId: updated.id, changeKind: "upsert" }
        ]);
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
          if (parsed.parentByListId) {
            const proposed = current.map((list) => ({
              id: list.id,
              parentListId: parsed.parentByListId?.[list.id] ?? list.parentListId
            }));
            for (const listId of parsed.listIds) {
              const parentListId = parsed.parentByListId[listId] ?? null;
              if (parentListId !== null && !currentById.has(parentListId)) {
                throw new TaskListConflictError("The parent List was not found.");
              }
              try {
                assertListParentMove(proposed, listId, parentListId);
              } catch (error) {
                if (error instanceof ListHierarchyError) {
                  throw new TaskListConflictError(error.message);
                }
                throw error;
              }
            }
          }
          const siblingIndex = new Map<string | null, number>();
          const updated: TaskList[] = [];
          const updatedAt = new Date();
          for (const listId of parsed.listIds) {
            const expectedVersion = parsedOptions.expectedVersions?.[listId];
            const existing = currentById.get(listId);
            if (!existing) throw new TaskListConflictError();
            requireListVersion(existing, expectedVersion);
            const parentListId = parsed.parentByListId
              ? (parsed.parentByListId[listId] ?? null)
              : existing.parentListId;
            const index = siblingIndex.get(parentListId) ?? 0;
            siblingIndex.set(parentListId, index + 1);
            const [list] = await taskDatabase
              .update(taskLists)
              .set({
                parentListId,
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
          await recordOwnerEntityWrite(
            taskDatabase,
            ownerId,
            updated.map(({ id }) => ({ entityKind: "list", entityId: id, changeKind: "upsert" }))
          );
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
      return reorderTasksInScope(ownerId, input, options, false);
    },

    async reorderTasksWithPlannerDays(
      ownerId: string,
      input: ReorderTaskOrganizationInput,
      options: TaskVersionsOptions = {}
    ): Promise<TaskView[]> {
      return reorderTasksInScope(ownerId, input, options, true);
    },

    /**
     * Moves one task inside its List between sibling anchors (ADR 0055, `set-organization-order`,
     * `tasks.move_in_list`), under the owner lock. The task takes the midpoint of its new
     * neighbours' List keys; when none fits, the whole List is renumbered in the same
     * transaction. The List's tasks on the task's planned day then trade the Planner positions
     * they hold (`sort_key` and `position_key` pairs) in the new order, all in one revision. Returns the changed tasks, the moved one first; a move that changes nothing
     * returns the task as it is.
     */
    async moveTaskInList(
      ownerId: string,
      input: MoveTaskInListInput,
      options: { expectedVersion?: number } = {}
    ): Promise<TaskView[]> {
      const parsed = moveTaskInListInputSchema.parse(input);
      const conflict = () => new TaskListConflictError("The List order changed during the move.");
      return runTaskTransaction(
        database,
        async (taskDatabase) => {
          await lockTaskOwner(taskDatabase, ownerId);
          await requireList(taskDatabase, ownerId, parsed.listId, {
            activeOnly: true,
            forUpdate: true
          });
          const current = await getTasksInScope(taskDatabase, ownerId, parsed.listId, true);
          if (current.length > MOVE_IN_LIST_MAX_TASKS) throw conflict();
          const moving = current.find(({ id }) => id === parsed.taskId);
          if (!moving) {
            throw new TaskListConflictError("The task is no longer in this List.");
          }
          if (options.expectedVersion !== undefined && moving.version !== options.expectedVersion) {
            throw new TaskVersionConflictError(options.expectedVersion, moving);
          }
          const siblings = current
            .filter(({ id }) => id !== parsed.taskId)
            .map((task) => ({ id: task.id, sortKey: task.organizationSortKey }));
          const index = anchoredIndex(siblings, {
            afterId: parsed.afterId,
            beforeId: parsed.beforeId
          });
          if (alreadyAtIndex(siblings, index, moving.organizationSortKey)) return [moving];

          const organizationKeys = anchoredSortKeys(siblings, parsed.taskId, index);
          const listOrder = current.filter(({ id }) => id !== parsed.taskId);
          listOrder.splice(index, 0, moving);
          const plannerSlots = plannerSlotsForListMove(listOrder, parsed.taskId);
          const changed = listOrder
            .map(({ id }) => id)
            .filter((id) => organizationKeys.has(id) || plannerSlots.has(id))
            .sort((left, right) => (left === parsed.taskId ? -1 : right === parsed.taskId ? 1 : 0));
          const updatedAt = new Date();
          // The move, a renumbered List, and the re-slotted day are one revision group, so a
          // device never sees half a renumber (ADR 0055, "Ordering keys").
          const revision = await allocateOwnerRevision(taskDatabase, ownerId);
          for (const taskId of changed) {
            const organizationKey = organizationKeys.get(taskId);
            if (organizationKey !== undefined) {
              await taskDatabase
                .insert(taskOrganization)
                .values({
                  taskId,
                  ownerId,
                  listId: parsed.listId,
                  sortKey: organizationKey,
                  createdAt: updatedAt,
                  updatedAt
                })
                .onConflictDoUpdate({
                  target: taskOrganization.taskId,
                  set: { ownerId, listId: parsed.listId, sortKey: organizationKey, updatedAt }
                });
            }
            const plannerSlot = plannerSlots.get(taskId);
            if (plannerSlot !== undefined) {
              await taskDatabase
                .update(tasks)
                .set({ sortKey: plannerSlot.sortKey, positionKey: plannerSlot.positionKey })
                .where(and(eq(tasks.ownerId, ownerId), eq(tasks.id, taskId)));
            }
            await bumpTaskVersion(
              taskDatabase,
              ownerId,
              taskId,
              taskId === parsed.taskId ? options.expectedVersion : undefined,
              false,
              revision
            );
          }
          const updated = await getActiveTaskViews(taskDatabase, ownerId, changed);
          const updatedById = new Map(updated.map((task) => [task.id, task]));
          return changed.map((taskId) => {
            const task = updatedById.get(taskId);
            if (!task) throw new TaskNotFoundError(taskId);
            return task;
          });
        },
        conflict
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
        // The removal, its promoted children, its List labels, and every task
        // it unassigns are one revision group (ADR 0055 D2).
        const revision = await allocateOwnerRevision(taskDatabase, ownerId);

        const movedListIds: string[] = [];
        const children = await taskDatabase
          .select()
          .from(taskLists)
          .where(and(eq(taskLists.ownerId, ownerId), eq(taskLists.parentListId, listId)))
          .orderBy(asc(taskLists.sortKey), asc(taskLists.createdAt), asc(taskLists.id))
          .for("update");
        if (children.length > 0) {
          const promotedParentId = list.parentListId;
          const destinationSiblings = await taskDatabase
            .select()
            .from(taskLists)
            .where(
              and(
                eq(taskLists.ownerId, ownerId),
                ne(taskLists.id, listId),
                promotedParentId === null
                  ? isNull(taskLists.parentListId)
                  : eq(taskLists.parentListId, promotedParentId)
              )
            )
            .orderBy(asc(taskLists.sortKey), asc(taskLists.createdAt), asc(taskLists.id))
            .for("update");
          const insertionIndex = destinationSiblings.filter((sibling) =>
            listSortsBefore(sibling, list)
          ).length;
          const ordered = [
            ...destinationSiblings.slice(0, insertionIndex),
            ...children,
            ...destinationSiblings.slice(insertionIndex)
          ];
          const now = new Date();
          for (const [index, sibling] of ordered.entries()) {
            await taskDatabase
              .update(taskLists)
              .set({
                parentListId: promotedParentId,
                sortKey: (index + 1) * SORT_KEY_STEP,
                version: sql`${taskLists.version} + 1`,
                updatedAt: now
              })
              .where(and(eq(taskLists.id, sibling.id), eq(taskLists.ownerId, ownerId)));
            movedListIds.push(sibling.id);
          }
        }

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
          await bumpTaskVersion(
            taskDatabase,
            ownerId,
            membership.taskId,
            undefined,
            true,
            revision
          );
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

        // The List's own status catalog goes with it through the foreign-key cascade, so its
        // removal is recorded here (ADR 0032, 2026-11-08 amendment).
        const listCatalogs = await taskDatabase
          .select({ id: taskStatusCatalogs.id })
          .from(taskStatusCatalogs)
          .where(
            and(eq(taskStatusCatalogs.ownerId, ownerId), eq(taskStatusCatalogs.listId, listId))
          );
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
        await recordOwnerEntityWrite(
          taskDatabase,
          ownerId,
          [
            ...movedListIds.map((id) => ({
              entityKind: "list" as const,
              entityId: id,
              changeKind: "upsert" as const
            })),
            ...scopedLabels.map(({ id }) => ({
              entityKind: "label" as const,
              entityId: id,
              changeKind: "delete" as const
            })),
            { entityKind: "list", entityId: listId, changeKind: "delete" },
            ...listCatalogs.map(({ id }) => ({
              entityKind: "status-catalog" as const,
              entityId: id,
              changeKind: "delete" as const
            }))
          ],
          { revision }
        );
        return { unassignedTaskCount: memberships.length };
      });
    },

    /**
     * Creates a List with a caller-generated ID (ADR 0055, `lists.create_v5`) at the end of its
     * parent's active children. An entity ID is final: an ID held by any owner, or one this
     * owner's List held before it was removed, is `TaskListAlreadyExistsError`. A missing or
     * archived parent and a too-deep nesting are `TaskListParentError`.
     */
    async createWithId(
      ownerId: string,
      input: {
        id: string;
        name: string;
        icon?: string | null;
        colorToken?: string | null;
        parentListId?: string | null;
      },
      now = new Date()
    ): Promise<TaskList> {
      const parsed = createTaskListInputSchema.parse({
        id: input.id,
        name: input.name,
        icon: input.icon ?? null,
        colorToken: input.colorToken ?? null,
        parentListId: input.parentListId ?? null
      });
      const id = parsed.id!;
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskOwner(taskDatabase, ownerId);
        // This owner's List with the ID, live or removed, is checked before the parent. A
        // removal stays in the entity change log, which retention never prunes, so a removed
        // ID never returns and a stale offline edit to it stays a `deleted` conflict. Another
        // owner's List with the ID fails the insert below.
        const [existing] = await taskDatabase
          .select({ id: taskLists.id })
          .from(taskLists)
          .where(and(eq(taskLists.id, id), eq(taskLists.ownerId, ownerId)))
          .limit(1);
        if (existing) throw new TaskListAlreadyExistsError();
        const [removed] = await taskDatabase
          .select({ revision: ownerEntityChanges.revision })
          .from(ownerEntityChanges)
          .where(
            and(
              eq(ownerEntityChanges.ownerId, ownerId),
              eq(ownerEntityChanges.entityKind, "list"),
              eq(ownerEntityChanges.entityId, id),
              eq(ownerEntityChanges.changeKind, "delete")
            )
          )
          .limit(1);
        if (removed) throw new TaskListAlreadyExistsError();
        const parentListId = parsed.parentListId ?? null;
        const active = await taskDatabase
          .select()
          .from(taskLists)
          .where(and(eq(taskLists.ownerId, ownerId), isNull(taskLists.archivedAt)))
          .for("update");
        await requireUsableParent(taskDatabase, ownerId, parentListId, active, null);
        const [created] = await taskDatabase
          .insert(taskLists)
          .values({
            id,
            ownerId,
            name: parsed.name,
            icon: parsed.icon,
            colorToken: parsed.colorToken,
            parentListId,
            sortKey: await nextListSortKey(taskDatabase, ownerId, parentListId),
            version: 1,
            createdAt: now,
            updatedAt: now
          })
          .onConflictDoNothing()
          .returning();
        if (!created) throw new TaskListAlreadyExistsError();
        await recordOwnerEntityWrite(taskDatabase, ownerId, [
          { entityKind: "list", entityId: created.id, changeKind: "upsert" }
        ]);
        return created;
      });
    },

    /**
     * Sets a List's name, icon, or colour with field-level compare-and-set (ADR 0055,
     * `lists.update_v5`). A field that already has the attempted value is left alone; one that
     * has neither the expected nor the attempted value fails the whole update with
     * `TaskListFieldConflictError`. Fields without an expected value are written as given. An
     * update that changes nothing keeps the version.
     */
    async updateFields(
      ownerId: string,
      listId: string,
      input: { values: TaskListFieldValues; expected?: TaskListFieldValues },
      now = new Date()
    ): Promise<TaskList> {
      const values = taskListFieldValuesSchema.parse(input.values);
      const expected = taskListFieldValuesSchema.parse(input.expected ?? {});
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskOwner(taskDatabase, ownerId);
        const current = await requireList(taskDatabase, ownerId, listId, { forUpdate: true });
        const changes: Partial<Pick<TaskList, (typeof TASK_LIST_FIELDS)[number]>> = {};
        const conflicts: string[] = [];
        for (const field of TASK_LIST_FIELDS) {
          if (!(field in values)) continue;
          const attempted = values[field] as TaskList[typeof field];
          if (current[field] === attempted) continue;
          if (field in expected && expected[field] !== current[field]) {
            conflicts.push(field);
            continue;
          }
          (changes as Record<string, unknown>)[field] = attempted;
        }
        if (conflicts.length > 0) throw new TaskListFieldConflictError(conflicts);
        if (Object.keys(changes).length === 0) return current;
        const [updated] = await taskDatabase
          .update(taskLists)
          .set({ ...changes, version: sql`${taskLists.version} + 1`, updatedAt: now })
          .where(and(eq(taskLists.id, listId), eq(taskLists.ownerId, ownerId)))
          .returning();
        if (!updated) throw new TaskListConflictError();
        await recordOwnerEntityWrite(taskDatabase, ownerId, [
          { entityKind: "list", entityId: updated.id, changeKind: "upsert" }
        ]);
        return updated;
      });
    },

    /**
     * Moves one List among its siblings, and to another parent when `parentListId` differs
     * (ADR 0055, `lists.move`). The List goes between the current positions of its anchors,
     * with the LF-39 fallbacks; its key is the anchors' midpoint, and the destination's active
     * children are renumbered in the same revision when no midpoint fits. The latest accepted
     * move wins, so there is no expected position. A move that changes nothing keeps every
     * version.
     */
    async move(
      ownerId: string,
      listId: string,
      input: { parentListId: string | null; afterId: string | null; beforeId: string | null },
      now = new Date()
    ): Promise<TaskList> {
      return runTaskTransaction(database, async (taskDatabase) => {
        await lockTaskOwner(taskDatabase, ownerId);
        const current = await requireList(taskDatabase, ownerId, listId, { forUpdate: true });
        const active = await taskDatabase
          .select()
          .from(taskLists)
          .where(and(eq(taskLists.ownerId, ownerId), isNull(taskLists.archivedAt)))
          .for("update");
        // An archived List can still be moved; its own node keeps the cycle check exact.
        const nodes = active.some((list) => list.id === listId) ? active : [...active, current];
        await requireUsableParent(taskDatabase, ownerId, input.parentListId, nodes, listId);
        const siblings = active
          .filter(
            (list) => list.id !== listId && (list.parentListId ?? null) === input.parentListId
          )
          .sort((left, right) => (listSortsBefore(left, right) ? -1 : 1));
        const index = anchoredIndex(siblings, input);
        if (
          (current.parentListId ?? null) === input.parentListId &&
          alreadyAtIndex(siblings, index, current.sortKey)
        ) {
          return current;
        }
        const keys = anchoredSortKeys(siblings, listId, index);
        const changedIds: string[] = [];
        let moved: TaskList | null = null;
        for (const [id, sortKey] of keys) {
          const isMoved = id === listId;
          const sibling = isMoved ? current : siblings.find((list) => list.id === id)!;
          if (!isMoved && sibling.sortKey === sortKey) continue;
          const [updated] = await taskDatabase
            .update(taskLists)
            .set({
              ...(isMoved ? { parentListId: input.parentListId } : {}),
              sortKey,
              version: sql`${taskLists.version} + 1`,
              updatedAt: now
            })
            .where(and(eq(taskLists.id, id), eq(taskLists.ownerId, ownerId)))
            .returning();
          if (!updated) throw new TaskListConflictError();
          if (isMoved) moved = updated;
          changedIds.push(id);
        }
        // The move and any renumbered siblings share one revision (ADR 0055 D2).
        await recordOwnerEntityWrite(
          taskDatabase,
          ownerId,
          changedIds.map((id) => ({ entityKind: "list", entityId: id, changeKind: "upsert" }))
        );
        if (!moved) throw new TaskListConflictError();
        return moved;
      });
    }
  };

  /**
   * The parent a v5 create or move names, checked against the owner's active Lists: absent is
   * `missing`, archived is `archived`, and a cycle or a nesting deeper than four levels is
   * `hierarchy`. `movingListId` is the List being moved, or null for a create.
   */
  async function requireUsableParent(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    parentListId: string | null,
    active: readonly TaskList[],
    movingListId: string | null
  ): Promise<void> {
    if (parentListId === null) return;
    if (!active.some((list) => list.id === parentListId && list.archivedAt === null)) {
      const [stored] = await taskDatabase
        .select({ archivedAt: taskLists.archivedAt })
        .from(taskLists)
        .where(and(eq(taskLists.id, parentListId), eq(taskLists.ownerId, ownerId)))
        .limit(1);
      throw stored
        ? new TaskListParentError("archived", "The parent List is archived.")
        : new TaskListParentError("missing", "The parent List was not found.");
    }
    try {
      if (movingListId !== null) {
        assertListParentMove(hierarchyNodes(active), movingListId, parentListId);
      } else if (listDepth(hierarchyNodes(active), parentListId) + 1 > MAX_LIST_NESTING_DEPTH) {
        throw new ListHierarchyError("A List can be nested at most four levels deep.");
      }
    } catch (error) {
      if (error instanceof ListHierarchyError) {
        throw new TaskListParentError("hierarchy", error.message);
      }
      throw error;
    }
  }
}

export type TaskListRepository = ReturnType<typeof createTaskListRepository>;
