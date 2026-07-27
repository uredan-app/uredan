import { and, asc, between, desc, eq, isNull, or } from "drizzle-orm";

import type { Database } from "../client";
import { getDb } from "../client";
import { addCalendarDays } from "../date";
import { tasks, type Task } from "../schema";
import {
  createTaskInputSchema,
  moveTaskInputSchema,
  plannerRangeInputSchema,
  updateTaskInputSchema,
  type CreateTaskInput,
  type MoveTaskInput,
  type PlannerRangeInput,
  type UpdateTaskInput
} from "../task-inputs";

const SORT_KEY_STEP = 1024;

export class TaskNotFoundError extends Error {
  constructor(taskId: string) {
    super(`Task ${taskId} was not found.`);
    this.name = "TaskNotFoundError";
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

export function createTaskRepository(database: Database = getDb()) {
  async function nextSortKey(ownerId: string, plannedDate: string | null): Promise<number> {
    const [lastTask] = await database
      .select({ sortKey: tasks.sortKey })
      .from(tasks)
      .where(listCondition(ownerId, plannedDate))
      .orderBy(desc(tasks.sortKey))
      .limit(1);

    return (lastTask?.sortKey ?? 0) + SORT_KEY_STEP;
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
      const sortKey = parsed.sortKey ?? (await nextSortKey(ownerId, parsed.plannedDate));
      const [created] = await database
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
    },

    async update(ownerId: string, taskId: string, input: UpdateTaskInput): Promise<Task> {
      const parsed = updateTaskInputSchema.parse(input);
      const [updated] = await database
        .update(tasks)
        .set({ ...parsed, updatedAt: new Date() })
        .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
        .returning();

      return requireTask(updated, taskId);
    },

    async move(ownerId: string, taskId: string, input: MoveTaskInput): Promise<Task> {
      const parsed = moveTaskInputSchema.parse(input);
      const sortKey = parsed.sortKey ?? (await nextSortKey(ownerId, parsed.plannedDate));
      const [updated] = await database
        .update(tasks)
        .set({
          plannedDate: parsed.plannedDate,
          sortKey,
          updatedAt: new Date()
        })
        .where(and(eq(tasks.id, taskId), eq(tasks.ownerId, ownerId)))
        .returning();

      return requireTask(updated, taskId);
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
