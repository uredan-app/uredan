import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import { replaceChecklistInputSchema, type ReplaceChecklistInput } from "../advanced-task-inputs";
import { getDb } from "../client";
import { taskChecklistItems, tasks, type TaskChecklistItem } from "../schema";
import {
  AdvancedEntityConflictError,
  assertExactVersionMap,
  bumpOwnedTaskVersion,
  requireOwnedTask
} from "./advanced-task-helpers";
import { lockTaskOwner, runTaskTransaction, type TaskRepositoryDatabase } from "./task-helpers";

const taskIdSetSchema = z
  .array(z.uuid())
  .max(100)
  .refine((values) => new Set(values).size === values.length);
const checklistSearchQuerySchema = z.string().trim().min(1).max(500);

export type TaskChecklistProgress = {
  taskId: string;
  completed: number;
  total: number;
  plannedMinutes: number;
};

export function createTaskChecklistRepository<
  TQueryResult extends PgQueryResultHKT = PgQueryResultHKT
>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  async function list(
    checklistDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    taskId: string,
    lock = false
  ): Promise<TaskChecklistItem[]> {
    let query = checklistDatabase
      .select()
      .from(taskChecklistItems)
      .where(and(eq(taskChecklistItems.ownerId, ownerId), eq(taskChecklistItems.taskId, taskId)))
      .orderBy(asc(taskChecklistItems.sortKey), asc(taskChecklistItems.id));
    if (lock) query = query.for("update") as typeof query;
    return query;
  }

  return {
    async listForTask(ownerId: string, taskId: string): Promise<TaskChecklistItem[]> {
      await requireOwnedTask(database, ownerId, taskId);
      return list(database, ownerId, taskId);
    },

    async listForTasks(ownerId: string, taskIdsValue: string[]): Promise<TaskChecklistItem[]> {
      const taskIds = taskIdSetSchema.parse(taskIdsValue);
      if (taskIds.length === 0) return [];
      return database
        .select()
        .from(taskChecklistItems)
        .where(
          and(eq(taskChecklistItems.ownerId, ownerId), inArray(taskChecklistItems.taskId, taskIds))
        )
        .orderBy(
          asc(taskChecklistItems.taskId),
          asc(taskChecklistItems.sortKey),
          asc(taskChecklistItems.id)
        );
    },

    async getParentForLinkedTask(
      ownerId: string,
      linkedTaskId: string
    ): Promise<{ parentTaskId: string; itemId: string } | null> {
      const [row] = await database
        .select({ parentTaskId: taskChecklistItems.taskId, itemId: taskChecklistItems.id })
        .from(taskChecklistItems)
        .where(
          and(
            eq(taskChecklistItems.ownerId, ownerId),
            eq(taskChecklistItems.linkedTaskId, linkedTaskId)
          )
        )
        .limit(1);
      return row ?? null;
    },

    async getParentsForLinkedTasks(
      ownerId: string,
      linkedTaskIds: string[]
    ): Promise<Array<{ linkedTaskId: string; parentTaskId: string; itemId: string }>> {
      const taskIds = taskIdSetSchema.parse(linkedTaskIds);
      if (taskIds.length === 0) return [];
      return database
        .select({
          linkedTaskId: taskChecklistItems.linkedTaskId,
          parentTaskId: taskChecklistItems.taskId,
          itemId: taskChecklistItems.id
        })
        .from(taskChecklistItems)
        .where(
          and(
            eq(taskChecklistItems.ownerId, ownerId),
            inArray(taskChecklistItems.linkedTaskId, taskIds)
          )
        )
        .then((rows) =>
          rows.flatMap((row) =>
            row.linkedTaskId === null ? [] : [{ ...row, linkedTaskId: row.linkedTaskId }]
          )
        );
    },

    async listProgressForTasks(
      ownerId: string,
      taskIdsValue: string[]
    ): Promise<TaskChecklistProgress[]> {
      const taskIds = taskIdSetSchema.parse(taskIdsValue);
      if (taskIds.length === 0) return [];

      return database
        .select({
          taskId: taskChecklistItems.taskId,
          completed: sql<number>`count(*) filter (where ${taskChecklistItems.completed})`.mapWith(
            Number
          ),
          total: sql<number>`count(*)`.mapWith(Number),
          plannedMinutes: sql<number>`coalesce(sum(${tasks.plannedMinutes}), 0)`.mapWith(Number)
        })
        .from(taskChecklistItems)
        .leftJoin(
          tasks,
          and(
            eq(tasks.ownerId, taskChecklistItems.ownerId),
            eq(tasks.id, taskChecklistItems.linkedTaskId)
          )
        )
        .where(
          and(eq(taskChecklistItems.ownerId, ownerId), inArray(taskChecklistItems.taskId, taskIds))
        )
        .groupBy(taskChecklistItems.taskId)
        .orderBy(asc(taskChecklistItems.taskId));
    },

    async findTaskIdsByTitle(ownerId: string, queryValue: string): Promise<string[]> {
      const query = checklistSearchQuerySchema.parse(queryValue);
      const rows = await database
        .selectDistinct({ taskId: taskChecklistItems.taskId })
        .from(taskChecklistItems)
        .where(
          and(
            eq(taskChecklistItems.ownerId, ownerId),
            sql<boolean>`position(lower(${query}) in lower(${taskChecklistItems.title})) > 0`
          )
        )
        .orderBy(asc(taskChecklistItems.taskId));
      return rows.map(({ taskId }) => taskId);
    },

    async replace(
      ownerId: string,
      taskId: string,
      inputValue: ReplaceChecklistInput
    ): Promise<{ items: TaskChecklistItem[]; taskVersion: number }> {
      const input = replaceChecklistInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        await requireOwnedTask(transaction, ownerId, taskId, {
          activeOnly: true,
          forUpdate: true
        });
        const current = await list(transaction, ownerId, taskId, true);
        assertExactVersionMap(current, input.expectedItemVersions, "checklist item");
        const currentById = new Map(current.map((item) => [item.id, item]));
        for (const item of input.items) {
          const existing = currentById.get(item.id);
          if (
            existing &&
            item.version !== existing.version &&
            item.version !== existing.version + 1
          ) {
            throw new AdvancedEntityConflictError(
              "An existing checklist item must retain or advance one version."
            );
          }
          if (
            existing &&
            (item.title !== existing.title || item.completed !== existing.completed) &&
            item.version !== existing.version + 1
          ) {
            throw new AdvancedEntityConflictError(
              "A changed checklist item must advance its version."
            );
          }
        }

        const nextIds = input.items.map(({ id }) => id);
        if (nextIds.length === 0) {
          await transaction
            .delete(taskChecklistItems)
            .where(
              and(eq(taskChecklistItems.ownerId, ownerId), eq(taskChecklistItems.taskId, taskId))
            );
        } else {
          await transaction
            .delete(taskChecklistItems)
            .where(
              and(
                eq(taskChecklistItems.ownerId, ownerId),
                eq(taskChecklistItems.taskId, taskId),
                notInArray(taskChecklistItems.id, nextIds)
              )
            );
        }

        const updatedAt = new Date();
        for (const [index, item] of input.items.entries()) {
          const existing = currentById.get(item.id);
          if (existing) {
            const [updated] = await transaction
              .update(taskChecklistItems)
              .set({
                linkedTaskId: item.linkedTaskId ?? existing.linkedTaskId,
                title: item.title,
                completed: item.completed,
                sortKey: index + 1,
                version: item.version,
                updatedAt
              })
              .where(
                and(
                  eq(taskChecklistItems.ownerId, ownerId),
                  eq(taskChecklistItems.taskId, taskId),
                  eq(taskChecklistItems.id, item.id),
                  eq(taskChecklistItems.version, existing.version)
                )
              )
              .returning({ id: taskChecklistItems.id });
            if (!updated) {
              throw new AdvancedEntityConflictError("A checklist item changed while being saved.");
            }
          } else {
            await transaction.insert(taskChecklistItems).values({
              id: item.id,
              taskId,
              ownerId,
              linkedTaskId: item.linkedTaskId ?? null,
              title: item.title,
              completed: item.completed,
              sortKey: index + 1,
              version: item.version,
              updatedAt
            });
          }
        }

        const taskVersion = await bumpOwnedTaskVersion(
          transaction,
          ownerId,
          taskId,
          input.expectedTaskVersion
        );
        return {
          items: await list(transaction, ownerId, taskId),
          taskVersion
        };
      });
    }
  };
}

export type TaskChecklistRepository = ReturnType<typeof createTaskChecklistRepository>;
