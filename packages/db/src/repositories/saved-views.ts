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
import {
  alreadyAtIndex,
  anchoredIndex,
  anchoredSortKeys,
  type OrderAnchors
} from "./anchored-order";
import { lockTaskOwner, runTaskTransaction, type TaskRepositoryDatabase } from "./task-helpers";

const SAVED_VIEW_LIMIT = 100;

/**
 * A caller-generated saved-view ID, or a name, that is already taken (ADR 0055, "Create" and
 * "Saved views"). An ID held by any owner is taken; so is a name another of the owner's views
 * uses without regard to case, archived ones included. The message never says whose view holds
 * the ID.
 */
export class TaskSavedViewAlreadyExistsError extends AdvancedEntityConflictError {
  readonly field: "id" | "name";

  constructor(field: "id" | "name") {
    super(
      field === "id"
        ? "A saved view with this identity already exists."
        : "A saved view with that name already exists."
    );
    this.name = "TaskSavedViewAlreadyExistsError";
    this.field = field;
  }
}

/**
 * A field-level compare-and-set failure (ADR 0055, "Field updates"): each named field holds
 * neither the expected base value nor the attempted value.
 */
export class TaskSavedViewFieldConflictError extends AdvancedEntityConflictError {
  readonly fields: readonly string[];

  constructor(fields: readonly string[]) {
    super("The saved view changed while it was being saved. Refresh and try again.");
    this.name = "TaskSavedViewFieldConflictError";
    this.fields = fields;
  }
}

/** The owner already has 100 saved views, active or archived (ADR 0055, "Saved views"). */
export class TaskSavedViewLimitError extends AdvancedEntityConflictError {
  constructor() {
    super("At most 100 saved views can be active or archived.");
    this.name = "TaskSavedViewLimitError";
  }
}

/** The definition names a List or label the owner does not have (ADR 0055, "Saved views"). */
export class TaskSavedViewReferenceMissingError extends AdvancedEntityConflictError {
  constructor() {
    super("The saved view references a List or label that is unavailable.");
    this.name = "TaskSavedViewReferenceMissingError";
  }
}

/** The saved-view fields a field-level update (ADR 0055) may change. */
export type TaskSavedViewFieldValues = {
  name?: string;
  definition?: SavedTaskViewDefinition;
};

const taskSavedViewFieldValuesSchema = z
  .object({
    name: advancedNameSchema.optional(),
    definition: savedTaskViewDefinitionSchema.optional()
  })
  .strict();

/** The fields in the order an update checks them. */
const TASK_SAVED_VIEW_FIELDS = ["name", "definition"] as const;

/** A JSON value with object keys sorted, so two definitions compare by content. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map(
        (key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`
      )
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function sameFieldValue(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right);
}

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
    throw new TaskSavedViewReferenceMissingError();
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
    },

    /**
     * Creates a saved view with a caller-generated ID (ADR 0055, `saved_views.apply_v2`
     * `create`), after the active views. The 100-view bound is counted here under the owner
     * lock, so no caller count is needed. An ID or name that is taken is
     * `TaskSavedViewAlreadyExistsError`, a full catalog `TaskSavedViewLimitError`, and a List or
     * label the definition names that the owner does not have
     * `TaskSavedViewReferenceMissingError`.
     */
    async createWithId(
      ownerId: string,
      inputValue: { id: string; name: string; definition: SavedTaskViewDefinition },
      now = new Date()
    ): Promise<TaskSavedView> {
      const input = createSavedViewInputSchema.omit({ expectedCount: true }).parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const [existing] = await transaction
          .select({ id: taskSavedViews.id })
          .from(taskSavedViews)
          .where(and(eq(taskSavedViews.ownerId, ownerId), eq(taskSavedViews.id, input.id)))
          .limit(1);
        if (existing) throw new TaskSavedViewAlreadyExistsError("id");
        const [{ value: currentCount }] = await transaction
          .select({ value: count() })
          .from(taskSavedViews)
          .where(eq(taskSavedViews.ownerId, ownerId));
        if (currentCount >= SAVED_VIEW_LIMIT) throw new TaskSavedViewLimitError();
        const normalizedName = normalizeAdvancedName(input.name);
        const [matchingName] = await transaction
          .select({ id: taskSavedViews.id })
          .from(taskSavedViews)
          .where(
            and(
              eq(taskSavedViews.ownerId, ownerId),
              eq(taskSavedViews.normalizedName, normalizedName)
            )
          )
          .limit(1);
        if (matchingName) throw new TaskSavedViewAlreadyExistsError("name");
        await validateReferences(transaction, ownerId, input.definition);
        const active = await list(transaction, ownerId);
        const [created] = await transaction
          .insert(taskSavedViews)
          .values({
            id: input.id,
            ownerId,
            name: input.name,
            normalizedName,
            definition: input.definition,
            sortKey: (active.at(-1)?.sortKey ?? 0) + 1024,
            version: 1,
            createdAt: now,
            updatedAt: now
          })
          .onConflictDoNothing()
          .returning();
        // Another owner's view holds the ID.
        if (!created) throw new TaskSavedViewAlreadyExistsError("id");
        await recordOwnerEntityWrite(transaction, ownerId, [
          { entityKind: "saved-view", entityId: created.id, changeKind: "upsert" }
        ]);
        return created;
      });
    },

    /**
     * Sets a saved view's name or definition with field-level compare-and-set (ADR 0055,
     * `saved_views.apply_v2` `update`). A field that already has the attempted value is left
     * alone; one that has neither the expected nor the attempted value fails the whole update
     * with `TaskSavedViewFieldConflictError`. Definitions compare by content. Fields without an
     * expected value are written as given. An update that changes nothing keeps the version.
     */
    async updateFields(
      ownerId: string,
      viewId: string,
      input: { values: TaskSavedViewFieldValues; expected?: TaskSavedViewFieldValues },
      now = new Date()
    ): Promise<TaskSavedView> {
      const values = taskSavedViewFieldValuesSchema.parse(input.values);
      const expected = taskSavedViewFieldValuesSchema.parse(input.expected ?? {});
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireSavedView(transaction, ownerId, viewId, true);
        const changes: Partial<Pick<TaskSavedView, "name" | "normalizedName" | "definition">> = {};
        const conflicts: string[] = [];
        for (const field of TASK_SAVED_VIEW_FIELDS) {
          if (!(field in values)) continue;
          const attempted = values[field];
          if (sameFieldValue(current[field], attempted)) continue;
          if (field in expected && !sameFieldValue(expected[field], current[field])) {
            conflicts.push(field);
            continue;
          }
          (changes as Record<string, unknown>)[field] = attempted;
        }
        if (conflicts.length > 0) throw new TaskSavedViewFieldConflictError(conflicts);
        if (Object.keys(changes).length === 0) return current;
        if (changes.name !== undefined) {
          const normalizedName = normalizeAdvancedName(changes.name);
          const [matchingName] = await transaction
            .select({ id: taskSavedViews.id })
            .from(taskSavedViews)
            .where(
              and(
                eq(taskSavedViews.ownerId, ownerId),
                eq(taskSavedViews.normalizedName, normalizedName)
              )
            )
            .limit(1);
          if (matchingName && matchingName.id !== viewId) {
            throw new TaskSavedViewAlreadyExistsError("name");
          }
          changes.normalizedName = normalizedName;
        }
        if (changes.definition !== undefined) {
          await validateReferences(transaction, ownerId, changes.definition);
        }
        const [updated] = await transaction
          .update(taskSavedViews)
          .set({ ...changes, version: current.version + 1, updatedAt: now })
          .where(
            and(
              eq(taskSavedViews.ownerId, ownerId),
              eq(taskSavedViews.id, viewId),
              eq(taskSavedViews.version, current.version)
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

    /**
     * Moves one saved view among the views in its archive state (ADR 0055,
     * `saved_views.apply_v2` `move`), between the current positions of its anchors with the
     * LF-39 fallbacks. Its key is the anchors' midpoint; when no midpoint fits, the views in its
     * archive state are renumbered in the same revision. The latest accepted move wins, so there
     * is no expected position. A move that changes nothing keeps every version.
     */
    async moveAnchored(
      ownerId: string,
      viewId: string,
      anchors: OrderAnchors,
      now = new Date()
    ): Promise<TaskSavedView> {
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireSavedView(transaction, ownerId, viewId, true);
        const views = await list(
          transaction,
          ownerId,
          { archived: current.archivedAt !== null },
          true
        );
        const siblings = views.filter(({ id }) => id !== viewId);
        const index = anchoredIndex(siblings, anchors);
        if (alreadyAtIndex(siblings, index, current.sortKey)) return current;
        const keys = anchoredSortKeys(siblings, viewId, index);
        const changedIds: string[] = [];
        let moved: TaskSavedView | null = null;
        for (const [id, sortKey] of keys) {
          const isMoved = id === viewId;
          const view = isMoved ? current : siblings.find((sibling) => sibling.id === id)!;
          if (!isMoved && view.sortKey === sortKey) continue;
          const [updated] = await transaction
            .update(taskSavedViews)
            .set({ sortKey, version: view.version + 1, updatedAt: now })
            .where(and(eq(taskSavedViews.ownerId, ownerId), eq(taskSavedViews.id, id)))
            .returning();
          if (!updated) {
            throw new AdvancedEntityConflictError("A saved view changed during the move.");
          }
          if (isMoved) moved = updated;
          changedIds.push(id);
        }
        // The move and any renumbered siblings share one revision (ADR 0055 D2).
        await recordOwnerEntityWrite(
          transaction,
          ownerId,
          changedIds.map((id) => ({ entityKind: "saved-view", entityId: id, changeKind: "upsert" }))
        );
        if (!moved)
          throw new AdvancedEntityConflictError("The saved view changed during the move.");
        return moved;
      });
    }
  };
}

export type TaskSavedViewRepository = ReturnType<typeof createTaskSavedViewRepository>;
