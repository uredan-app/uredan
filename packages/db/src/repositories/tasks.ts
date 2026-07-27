import { and, asc, between, desc, eq, isNull, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { getDb } from "../client";
import { addCalendarDays } from "../date";
import type * as schema from "../schema";
import { tasks, type Task } from "../schema";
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
  PgDatabase<TQueryResult, typeof schema>;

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

function listCondition(ownerId: string, plannedDate: string | null) {
  return plannedDate === null
    ? and(eq(tasks.ownerId, ownerId), isNull(tasks.plannedDate))
    : and(eq(tasks.ownerId, ownerId), eq(tasks.plannedDate, plannedDate));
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
  const affectedDates = or(
    ...lists.map(({ plannedDate }) =>
      plannedDate === null ? isNull(tasks.plannedDate) : eq(tasks.plannedDate, plannedDate)
    )
  );
  return and(eq(tasks.ownerId, ownerId), affectedDates);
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
    plannedDate: string | null
  ): Promise<number> {
    const [lastTask] = await taskDatabase
      .select({ sortKey: tasks.sortKey })
      .from(tasks)
      .where(listCondition(ownerId, plannedDate))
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
        isolationLevel: "serializable",
        accessMode: "read write"
      });
    } catch (error) {
      if (error instanceof TaskConflictError || error instanceof TaskNotFoundError) throw error;
      if (TRANSACTION_CONFLICT_CODES.has(errorCode(error) ?? "")) throw conflict();
      throw error;
    }
  }

  async function lockOwner(
    taskDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string
  ): Promise<void> {
    await taskDatabase.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 0))`
    );
  }

  return {
    async getPlannerRange(ownerId: string, input: PlannerRangeInput): Promise<Task[]> {
      const range = plannerRangeInputSchema.parse(input);
      const endDate = addCalendarDays(range.startDate, range.days - 1);

      return database
        .select()
        .from(tasks)
        .where(
          and(
            eq(tasks.ownerId, ownerId),
            or(isNull(tasks.plannedDate), between(tasks.plannedDate, range.startDate, endDate))
          )
        )
        .orderBy(asc(tasks.plannedDate), asc(tasks.sortKey), asc(tasks.createdAt), asc(tasks.id));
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
        await lockOwner(taskDatabase, ownerId);
        const sortKey =
          parsed.sortKey ?? (await nextSortKey(taskDatabase, ownerId, parsed.plannedDate));
        const [created] = await taskDatabase
          .insert(tasks)
          .values({
            ownerId,
            title: parsed.title,
            notes: parsed.notes,
            plannedMinutes: parsed.plannedMinutes,
            priority: parsed.priority,
            plannedDate: parsed.plannedDate,
            sortKey
          })
          .returning();

        return requireTask(created, "new");
      });
    },

    async update(ownerId: string, taskId: string, input: UpdateTaskInput): Promise<Task> {
      const parsed = updateTaskInputSchema.parse(input);
      return runPlacementTransaction(async (taskDatabase) => {
        await lockOwner(taskDatabase, ownerId);
        const [current] = await taskDatabase
          .select()
          .from(tasks)
          .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
          .for("update")
          .limit(1);
        const existing = requireTask(current, taskId);
        const movesToAnotherList =
          Object.prototype.hasOwnProperty.call(parsed, "plannedDate") &&
          parsed.plannedDate !== existing.plannedDate;
        const sortKey = movesToAnotherList
          ? await nextSortKey(taskDatabase, ownerId, parsed.plannedDate ?? null)
          : existing.sortKey;
        const [updated] = await taskDatabase
          .update(tasks)
          .set({ ...parsed, sortKey, updatedAt: new Date() })
          .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
          .returning();

        return requireTask(updated, taskId);
      });
    },

    async move(ownerId: string, taskId: string, input: MoveTaskInput): Promise<Task> {
      const parsed = moveTaskInputSchema.parse(input);
      return runPlacementTransaction(async (taskDatabase) => {
        await lockOwner(taskDatabase, ownerId);
        const sortKey =
          parsed.sortKey ?? (await nextSortKey(taskDatabase, ownerId, parsed.plannedDate));
        const [updated] = await taskDatabase
          .update(tasks)
          .set({
            plannedDate: parsed.plannedDate,
            sortKey,
            updatedAt: new Date()
          })
          .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
          .returning();

        return requireTask(updated, taskId);
      });
    },

    async reorder(ownerId: string, input: ReorderTasksInput): Promise<Task[]> {
      const parsed = reorderTasksInputSchema.parse(input);
      return runPlacementTransaction(
        async (taskDatabase) => {
          await lockOwner(taskDatabase, ownerId);
          const currentTasks = await taskDatabase
            .select()
            .from(tasks)
            .where(affectedListsCondition(ownerId, parsed.lists))
            .for("update");
          assertExactAffectedTaskUnion(currentTasks, parsed.lists);

          const updatedTasks: Task[] = [];
          const updatedAt = new Date();
          for (const list of parsed.lists) {
            for (const [index, taskId] of list.taskIds.entries()) {
              const [updated] = await taskDatabase
                .update(tasks)
                .set({
                  plannedDate: list.plannedDate,
                  sortKey: (index + 1) * SORT_KEY_STEP,
                  updatedAt
                })
                .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
                .returning();
              if (!updated) throw new TaskReorderConflictError();
              updatedTasks.push(updated);
            }
          }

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
      const [updated] = await database
        .update(tasks)
        .set({
          completedAt: completed ? now : null,
          updatedAt: now
        })
        .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
        .returning();

      return requireTask(updated, taskId);
    },

    async delete(ownerId: string, taskId: string): Promise<void> {
      const [deleted] = await database
        .delete(tasks)
        .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
        .returning({ id: tasks.id });

      if (!deleted) {
        throw new TaskNotFoundError(taskId);
      }
    }
  };
}

export type TaskRepository = ReturnType<typeof createTaskRepository>;
