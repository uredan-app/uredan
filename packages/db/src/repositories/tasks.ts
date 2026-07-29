import { and, asc, between, desc, eq, isNull, or } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";

import { getDb } from "../client";
import { addCalendarDays } from "../date";
import { positionKeyFromLegacySortKey } from "../position";
import { tasks, type Task } from "../schema";
import {
  allocateOwnerTaskRevision,
  reconcileOwnerTaskChanges,
  recordOwnerTaskChanges,
  type TaskSyncDatabase
} from "../task-sync";
import {
  createTaskInputSchema,
  moveTaskInputSchema,
  plannerRangeInputSchema,
  reorderTasksInputSchema,
  updateTaskInputSchema,
  type CreateTaskInput,
  type MoveTaskInput,
  type PlannerRangeInput,
  type ReorderTaskList,
  type ReorderTasksInput,
  type UpdateTaskInput
} from "../task-inputs";

const SORT_KEY_STEP = 1024;
const TRANSACTION_CONFLICT_CODES = new Set(["40001", "40P01"]);

export type TaskRepositoryDatabase<TQueryResult extends PgQueryResultHKT = PgQueryResultHKT> =
  TaskSyncDatabase<TQueryResult>;

export class TaskNotFoundError extends Error {
  constructor(taskId: string) {
    super(`Task ${taskId} was not found.`);
    this.name = "TaskNotFoundError";
  }
}

export class TaskConflictError extends Error {
  constructor(message = "The task changed while it was being saved. Refresh and try again.") {
    super(message);
    this.name = "TaskConflictError";
  }
}

export class TaskReorderConflictError extends TaskConflictError {
  constructor() {
    super("The affected task lists changed. Refresh them and try the reorder again.");
    this.name = "TaskReorderConflictError";
  }
}

type TaskPlacement = {
  plannedDate: string | null;
  backlogWeekStart: string | null;
};

function listCondition(ownerId: string, placement: TaskPlacement) {
  return and(
    eq(tasks.ownerId, ownerId),
    placement.plannedDate === null
      ? isNull(tasks.plannedDate)
      : eq(tasks.plannedDate, placement.plannedDate),
    placement.backlogWeekStart === null
      ? isNull(tasks.backlogWeekStart)
      : eq(tasks.backlogWeekStart, placement.backlogWeekStart)
  );
}

function requireTask(task: Task | undefined, taskId: string): Task {
  if (!task) {
    throw new TaskNotFoundError(taskId);
  }

  return task;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  if ("cause" in error) return errorCode(error.cause);
  return undefined;
}

function affectedListsCondition(ownerId: string, lists: ReorderTaskList[]) {
  return or(
    ...lists.map(({ plannedDate, backlogWeekStart }) =>
      listCondition(ownerId, { plannedDate, backlogWeekStart })
    )
  );
}

export function assertExactAffectedTaskUnion(
  currentTasks: readonly Pick<Task, "id">[],
  lists: readonly ReorderTaskList[]
): void {
  const currentIds = new Set(currentTasks.map(({ id }) => id));
  const requestedIds = lists.flatMap(({ taskIds }) => taskIds);

  if (
    currentIds.size !== requestedIds.length ||
    requestedIds.some((taskId) => !currentIds.has(taskId))
  ) {
    throw new TaskReorderConflictError();
  }
}

export function createTaskRepository<TQueryResult extends PgQueryResultHKT = PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  async function nextSortKey(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    placement: TaskPlacement
  ): Promise<number> {
    const [lastTask] = await taskDatabase
      .select({ sortKey: tasks.sortKey })
      .from(tasks)
      .where(listCondition(ownerId, placement))
      .orderBy(desc(tasks.sortKey))
      .limit(1);

    return (lastTask?.sortKey ?? 0) + SORT_KEY_STEP;
  }

  async function runPlacementTransaction<T>(
    transaction: (taskDatabase: TaskRepositoryDatabase<TQueryResult>) => Promise<T>,
    conflict: () => TaskConflictError = () => new TaskConflictError()
  ): Promise<T> {
    try {
      return await database.transaction(transaction, {
        // The owner advisory lock serializes task writers. READ COMMITTED lets a
        // waiter see the predecessor that committed while it was acquiring the
        // lock instead of retaining a stale transaction snapshot.
        isolationLevel: "read committed",
        accessMode: "read write"
      });
    } catch (error) {
      if (error instanceof TaskConflictError || error instanceof TaskNotFoundError) throw error;
      if (TRANSACTION_CONFLICT_CODES.has(errorCode(error) ?? "")) throw conflict();
      throw error;
    }
  }

  return {
    async getAllForOwner(ownerId: string): Promise<Task[]> {
      return database
        .select()
        .from(tasks)
        .where(eq(tasks.ownerId, ownerId))
        .orderBy(
          asc(tasks.plannedDate),
          asc(tasks.backlogWeekStart),
          asc(tasks.sortKey),
          asc(tasks.positionKey),
          asc(tasks.createdAt),
          asc(tasks.id)
        );
    },

    async getPlacement(ownerId: string, placement: TaskPlacement): Promise<Task[]> {
      return database
        .select()
        .from(tasks)
        .where(listCondition(ownerId, placement))
        .orderBy(asc(tasks.sortKey), asc(tasks.positionKey), asc(tasks.createdAt), asc(tasks.id));
    },

    async getPlannerRange(ownerId: string, input: PlannerRangeInput): Promise<Task[]> {
      const range = plannerRangeInputSchema.parse(input);
      const endDate = addCalendarDays(range.startDate, range.days - 1);

      return database
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.ownerId, ownerId),
            or(
              and(isNull(tasks.plannedDate), isNull(tasks.backlogWeekStart)),
              between(tasks.plannedDate, range.startDate, endDate),
              between(tasks.backlogWeekStart, range.startDate, endDate)
            )
          )
        )
        .orderBy(
          asc(tasks.plannedDate),
          asc(tasks.backlogWeekStart),
          asc(tasks.sortKey),
          asc(tasks.positionKey),
          asc(tasks.createdAt),
          asc(tasks.id)
        );
    },

    async getById(ownerId: string, taskId: string): Promise<Task | null> {
      const [task] = await database
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
        .limit(1);

      return task ?? null;
    },

    async create(ownerId: string, input: CreateTaskInput): Promise<Task> {
      const parsed = createTaskInputSchema.parse(input);
      return runPlacementTransaction(async (taskDatabase) => {
        await reconcileOwnerTaskChanges(taskDatabase, ownerId);
        const sortKey =
          parsed.sortKey ??
          (await nextSortKey(taskDatabase, ownerId, {
            plannedDate: parsed.plannedDate,
            backlogWeekStart: parsed.backlogWeekStart
          }));
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const [created] = await taskDatabase
          .insert(tasks)
          .values({
            ownerId,
            title: parsed.title,
            notes: parsed.notes,
            plannedMinutes: parsed.plannedMinutes,
            priority: parsed.priority,
            plannedDate: parsed.plannedDate,
            backlogWeekStart: parsed.backlogWeekStart,
            sortKey,
            positionKey: positionKeyFromLegacySortKey(sortKey),
            revision
          })
          .returning();

        const task = requireTask(created, "new");
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId: task.id, changeKind: "upsert", changedAt: task.updatedAt }
        ]);
        return task;
      });
    },

    async update(ownerId: string, taskId: string, input: UpdateTaskInput): Promise<Task> {
      const parsed = updateTaskInputSchema.parse(input);
      return runPlacementTransaction(async (taskDatabase) => {
        await reconcileOwnerTaskChanges(taskDatabase, ownerId);
        const [current] = await taskDatabase
          .select()
          .from(tasks)
          .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
          .for("update")
          .limit(1);
        const existing = requireTask(current, taskId);
        const changesPlannedDate = Object.prototype.hasOwnProperty.call(parsed, "plannedDate");
        const changesBacklogWeek = Object.prototype.hasOwnProperty.call(parsed, "backlogWeekStart");
        const placementChanges = changesPlannedDate || changesBacklogWeek;
        const plannedDate = changesBacklogWeek
          ? (parsed.plannedDate ?? null)
          : changesPlannedDate
            ? (parsed.plannedDate ?? null)
            : existing.plannedDate;
        const backlogWeekStart = changesPlannedDate
          ? (parsed.backlogWeekStart ?? null)
          : changesBacklogWeek
            ? (parsed.backlogWeekStart ?? null)
            : existing.backlogWeekStart;
        const movesToAnotherList =
          placementChanges &&
          (plannedDate !== existing.plannedDate || backlogWeekStart !== existing.backlogWeekStart);
        const sortKey = movesToAnotherList
          ? await nextSortKey(taskDatabase, ownerId, { plannedDate, backlogWeekStart })
          : existing.sortKey;
        const placementUpdate = placementChanges ? { plannedDate, backlogWeekStart } : {};
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const [updated] = await taskDatabase
          .update(tasks)
          .set({
            ...parsed,
            ...placementUpdate,
            sortKey,
            positionKey:
              movesToAnotherList || existing.positionKey === null
                ? positionKeyFromLegacySortKey(sortKey)
                : existing.positionKey,
            revision,
            updatedAt: new Date()
          })
          .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
          .returning();

        const task = requireTask(updated, taskId);
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId, changeKind: "upsert", changedAt: task.updatedAt }
        ]);
        return task;
      });
    },

    async move(ownerId: string, taskId: string, input: MoveTaskInput): Promise<Task> {
      const parsed = moveTaskInputSchema.parse(input);
      return runPlacementTransaction(async (taskDatabase) => {
        await reconcileOwnerTaskChanges(taskDatabase, ownerId);
        const sortKey =
          parsed.sortKey ??
          (await nextSortKey(taskDatabase, ownerId, {
            plannedDate: parsed.plannedDate,
            backlogWeekStart: parsed.backlogWeekStart
          }));
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const [updated] = await taskDatabase
          .update(tasks)
          .set({
            plannedDate: parsed.plannedDate,
            backlogWeekStart: parsed.backlogWeekStart,
            sortKey,
            positionKey: positionKeyFromLegacySortKey(sortKey),
            revision,
            updatedAt: new Date()
          })
          .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
          .returning();

        const task = requireTask(updated, taskId);
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId, changeKind: "upsert", changedAt: task.updatedAt }
        ]);
        return task;
      });
    },

    async reorder(ownerId: string, input: ReorderTasksInput): Promise<Task[]> {
      const parsed = reorderTasksInputSchema.parse(input);
      return runPlacementTransaction(
        async (taskDatabase) => {
          await reconcileOwnerTaskChanges(taskDatabase, ownerId);
          const currentTasks = await taskDatabase
            .select()
            .from(tasks)
            .where(affectedListsCondition(ownerId, parsed.lists))
            .for("update");
          assertExactAffectedTaskUnion(currentTasks, parsed.lists);

          const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
          const updatedTasks: Task[] = [];
          const updatedAt = new Date();
          for (const list of parsed.lists) {
            for (const [index, taskId] of list.taskIds.entries()) {
              const [updated] = await taskDatabase
                .update(tasks)
                .set({
                  plannedDate: list.plannedDate,
                  backlogWeekStart: list.backlogWeekStart,
                  sortKey: (index + 1) * SORT_KEY_STEP,
                  positionKey: positionKeyFromLegacySortKey((index + 1) * SORT_KEY_STEP),
                  revision,
                  updatedAt
                })
                .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
                .returning();
              if (!updated) throw new TaskReorderConflictError();
              updatedTasks.push(updated);
            }
          }

          await recordOwnerTaskChanges(
            taskDatabase,
            ownerId,
            revision,
            updatedTasks.map((task) => ({
              taskId: task.id,
              changeKind: "upsert",
              changedAt: task.updatedAt
            }))
          );
          return updatedTasks;
        },
        () => new TaskReorderConflictError()
      );
    },

    async setCompletion(
      ownerId: string,
      taskId: string,
      completed: boolean,
      now = new Date()
    ): Promise<Task> {
      return runPlacementTransaction(async (taskDatabase) => {
        await reconcileOwnerTaskChanges(taskDatabase, ownerId);
        const [current] = await taskDatabase
          .select()
          .from(tasks)
          .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
          .for("update")
          .limit(1);
        const existing = requireTask(current, taskId);
        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        const [updated] = await taskDatabase
          .update(tasks)
          .set({
            completedAt: completed ? now : null,
            positionKey: existing.positionKey ?? positionKeyFromLegacySortKey(existing.sortKey),
            revision,
            updatedAt: now
          })
          .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
          .returning();

        const task = requireTask(updated, taskId);
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId, changeKind: "upsert", changedAt: task.updatedAt }
        ]);
        return task;
      });
    },

    async delete(ownerId: string, taskId: string): Promise<void> {
      await runPlacementTransaction(async (taskDatabase) => {
        await reconcileOwnerTaskChanges(taskDatabase, ownerId);
        const [deleted] = await taskDatabase
          .delete(tasks)
          .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
          .returning({ id: tasks.id });

        if (!deleted) {
          throw new TaskNotFoundError(taskId);
        }

        const revision = await allocateOwnerTaskRevision(taskDatabase, ownerId);
        await recordOwnerTaskChanges(taskDatabase, ownerId, revision, [
          { taskId, changeKind: "delete" }
        ]);
      });
    }
  };
}

export type TaskRepository = ReturnType<typeof createTaskRepository>;
