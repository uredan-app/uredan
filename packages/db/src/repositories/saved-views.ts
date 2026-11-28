import { and, asc, count, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import {
  advancedEntityIdSchema,
  advancedEntityVersionSchema,
  advancedNameSchema,
  savedTaskViewDefinitionSchema,
  type SavedTaskViewDefinition
} from "../advanced-task-inputs";
import { getDb } from "../client";
import { taskLabels, taskLists, taskSavedViews, type TaskSavedView } from "../schema";
import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  AdvancedEntityVersionConflictError,
  normalizeAdvancedName
} from "./advanced-task-helpers";
import { recordOwnerEntityWrite } from "../task-sync";
import { lockTaskOwner, runTaskTransaction, type TaskRepositoryDatabase } from "./task-helpers";

const createSavedViewInputSchema = z
  .object({
    id: advancedEntityIdSchema,
    name: advancedNameSchema,
    definition: savedTaskViewDefinitionSchema,
    expectedCount: z.number().int().nonnegative().max(100)
  })
  .strict();

async function requireSavedView<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  viewId: string,
  lock = false
): Promise<TaskSavedView> {
  let query = database
    .select()
    .from(taskSavedViews)
    .where(and(eq(taskSavedViews.ownerId, ownerId), eq(taskSavedViews.id, viewId)));
  if (lock) query = query.for("update") as typeof query;
  const [view] = await query.limit(1);
  if (!view) throw new AdvancedEntityNotFoundError("saved view");
  return view;
}

async function validateReferences<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  definition: SavedTaskViewDefinition
): Promise<void> {
  const listIds = definition.filters.flatMap((filter) =>
    filter.field === "list" ? filter.ids : []
  );
  const labelIds = definition.filters.flatMap((filter) =>
    filter.field === "label" ? filter.ids : []
  );
  const [lists, labels] = await Promise.all([
    listIds.length === 0
      ? Promise.resolve([])
      : database
          .select({ id: taskLists.id })
          .from(taskLists)
          .where(and(eq(taskLists.ownerId, ownerId), inArray(taskLists.id, listIds))),
    labelIds.length === 0
      ? Promise.resolve([])
      : database
          .select({ id: taskLabels.id })
          .from(taskLabels)
          .where(and(eq(taskLabels.ownerId, ownerId), inArray(taskLabels.id, labelIds)))
  ]);
  if (lists.length !== new Set(listIds).size || labels.length !== new Set(labelIds).size) {
    throw new AdvancedEntityConflictError(
      "The saved view references a List or label that is unavailable."
    );
  }
}

export function createTaskSavedViewRepository<
  TQueryResult extends PgQueryResultHKT = PgQueryResultHKT
>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  async function list(
    viewDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    options: { archived?: boolean | "all" } = {},
    lock = false
  ): Promise<TaskSavedView[]> {
    let query = viewDatabase
      .select()
      .from(taskSavedViews)
      .where(
        and(
          eq(taskSavedViews.ownerId, ownerId),
          options.archived === "all"
            ? undefined
            : options.archived
              ? isNotNull(taskSavedViews.archivedAt)
              : isNull(taskSavedViews.archivedAt)
        )
      )
      .orderBy(asc(taskSavedViews.sortKey), asc(taskSavedViews.createdAt), asc(taskSavedViews.id));
    if (lock) query = query.for("update") as typeof query;
    return query;
  }

  return {
    async list(
      ownerId: string,
      options: { archived?: boolean | "all" } = {}
    ): Promise<TaskSavedView[]> {
      return list(database, ownerId, options);
    },

    async getById(ownerId: string, viewId: string): Promise<TaskSavedView | null> {
      const [view] = await database
        .select()
        .from(taskSavedViews)
        .where(and(eq(taskSavedViews.ownerId, ownerId), eq(taskSavedViews.id, viewId)))
        .limit(1);
      return view ?? null;
    },

    async create(
      ownerId: string,
      inputValue: z.input<typeof createSavedViewInputSchema>
    ): Promise<TaskSavedView> {
      const input = createSavedViewInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const [{ value: currentCount }] = await transaction
          .select({ value: count() })
          .from(taskSavedViews)
          .where(eq(taskSavedViews.ownerId, ownerId));
        if (currentCount !== input.expectedCount) {
          throw new AdvancedEntityConflictError("The saved-view set changed.");
        }
        if (currentCount >= 100) {
          throw new AdvancedEntityConflictError("The saved-view limit was reached.");
        }
        await validateReferences(transaction, ownerId, input.definition);
        const active = await list(transaction, ownerId);
        const [created] = await transaction
          .insert(taskSavedViews)
          .values({
            id: input.id,
            ownerId,
            name: input.name,
            normalizedName: normalizeAdvancedName(input.name),
            definition: input.definition,
            sortKey: (active.at(-1)?.sortKey ?? 0) + 1024,
            version: 1
          })
          .returning();
        if (!created) {
          throw new AdvancedEntityConflictError("The saved view could not be created.");
        }
        await recordOwnerEntityWrite(transaction, ownerId, [
          { entityKind: "saved-view", entityId: created.id, changeKind: "upsert" }
        ]);
        return created;
      });
    },

    async update(
      ownerId: string,
      viewId: string,
      inputValue: { name?: string; definition?: SavedTaskViewDefinition },
      expectedVersionValue: number
    ): Promise<TaskSavedView> {
      const input = z
        .object({
          name: advancedNameSchema.optional(),
          definition: savedTaskViewDefinitionSchema.optional()
        })
        .strict()
        .refine((value) => Object.keys(value).length > 0)
        .parse(inputValue);
      const expectedVersion = advancedEntityVersionSchema.parse(expectedVersionValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireSavedView(transaction, ownerId, viewId, true);
        if (current.version !== expectedVersion) {
          throw new AdvancedEntityVersionConflictError(
            "saved view",
            expectedVersion,
            current.version
          );
        }
        if (input.definition) {
          await validateReferences(transaction, ownerId, input.definition);
        }
        const [updated] = await transaction
          .update(taskSavedViews)
          .set({
            name: input.name,
            normalizedName:
              input.name === undefined ? undefined : normalizeAdvancedName(input.name),
            definition: input.definition,
            version: current.version + 1,
            updatedAt: new Date()
          })
          .where(
            and(
              eq(taskSavedViews.ownerId, ownerId),
              eq(taskSavedViews.id, viewId),
              eq(taskSavedViews.version, expectedVersion)
            )
          )
          .returning();
        if (!updated) {
          throw new AdvancedEntityConflictError("The saved view changed while being saved.");
        }
        await recordOwnerEntityWrite(transaction, ownerId, [
          { entityKind: "saved-view", entityId: updated.id, changeKind: "upsert" }
        ]);
        return updated;
      });
    },

    async setArchived(
      ownerId: string,
      viewId: string,
      archived: boolean,
      expectedVersionValue: number
    ): Promise<TaskSavedView> {
      const expectedVersion = advancedEntityVersionSchema.parse(expectedVersionValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireSavedView(transaction, ownerId, viewId, true);
        if (current.version !== expectedVersion) {
          throw new AdvancedEntityVersionConflictError(
            "saved view",
            expectedVersion,
            current.version
          );
        }
        if ((current.archivedAt !== null) === archived) {
          throw new AdvancedEntityConflictError(
            archived ? "The saved view is already archived." : "The saved view is already active."
          );
        }
        const destination = await list(transaction, ownerId, {
          archived
        });
        const now = new Date();
        const [updated] = await transaction
          .update(taskSavedViews)
          .set({
            archivedAt: archived ? now : null,
            sortKey: (destination.at(-1)?.sortKey ?? 0) + 1024,
            version: current.version + 1,
            updatedAt: now
          })
          .where(
            and(
              eq(taskSavedViews.ownerId, ownerId),
              eq(taskSavedViews.id, viewId),
              eq(taskSavedViews.version, expectedVersion)
            )
          )
          .returning();
        if (!updated) {
          throw new AdvancedEntityConflictError("The saved-view lifecycle changed.");
        }
        await recordOwnerEntityWrite(transaction, ownerId, [
          { entityKind: "saved-view", entityId: updated.id, changeKind: "upsert" }
        ]);
        return updated;
      });
    },

    async move(
      ownerId: string,
      viewId: string,
      targetIndexValue: number,
      expectedVersionValue: number
    ): Promise<TaskSavedView[]> {
      const targetIndex = z.number().int().nonnegative().max(99).parse(targetIndexValue);
      const expectedVersion = advancedEntityVersionSchema.parse(expectedVersionValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireSavedView(transaction, ownerId, viewId, true);
        if (current.version !== expectedVersion) {
          throw new AdvancedEntityVersionConflictError(
            "saved view",
            expectedVersion,
            current.version
          );
        }
        const views = await list(
          transaction,
          ownerId,
          { archived: current.archivedAt !== null },
          true
        );
        const currentIndex = views.findIndex(({ id }) => id === viewId);
        if (currentIndex < 0) throw new AdvancedEntityNotFoundError("saved view");
        const [moving] = views.splice(currentIndex, 1);
        views.splice(Math.min(targetIndex, views.length), 0, moving!);
        const now = new Date();
        for (const [index, view] of views.entries()) {
          await transaction
            .update(taskSavedViews)
            .set({
              sortKey: (index + 1) * 1024,
              version: view.id === viewId ? view.version + 1 : view.version,
              updatedAt: view.id === viewId ? now : view.updatedAt
            })
            .where(
              and(
                eq(taskSavedViews.ownerId, ownerId),
                eq(taskSavedViews.id, view.id),
                eq(taskSavedViews.version, view.version)
              )
            );
        }
        // Every sibling's sort key moved, so each one changed.
        await recordOwnerEntityWrite(
          transaction,
          ownerId,
          views.map(({ id }) => ({ entityKind: "saved-view", entityId: id, changeKind: "upsert" }))
        );
        return list(transaction, ownerId, {
          archived: current.archivedAt !== null
        });
      });
    }
  };
}

export type TaskSavedViewRepository = ReturnType<typeof createTaskSavedViewRepository>;
