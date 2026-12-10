import { and, asc, count, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import {
  advancedEntityIdSchema,
  advancedEntityVersionSchema,
  advancedLabelColorTokenSchema,
  advancedLabelIconSchema,
  advancedNameSchema
} from "../advanced-task-inputs";
import { getDb } from "../client";
import {
  taskLabelAssignments,
  taskLabelCustomIcons,
  taskLabels,
  taskLists,
  taskOrganization,
  taskRecurrenceSeries,
  taskSavedViews,
  tasks,
  taskTrash,
  type TaskLabel,
  type TaskLabelCustomIcon
} from "../schema";
import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  AdvancedEntityVersionConflictError,
  bumpOwnedTaskVersion,
  normalizeAdvancedName,
  requireOwnedTask
} from "./advanced-task-helpers";
import { allocateOwnerRevision, recordOwnerEntityWrite } from "../task-sync";
import { lockTaskOwner, runTaskTransaction, type TaskRepositoryDatabase } from "./task-helpers";

/**
 * A task's label assignment named a label that does not exist for the owner in the task's
 * scope. The sync adapter settles it as a `deleted` conflict on `labels` (ADR 0055, "Delete
 * wins"); other callers keep treating it as a missing entity.
 */
export class TaskLabelReferenceNotFoundError extends AdvancedEntityNotFoundError {
  constructor() {
    super("label");
    this.name = "TaskLabelReferenceNotFoundError";
  }
}

/** A task's label assignment added an archived label (ADR 0055, "Archive and restore"). */
export class TaskLabelReferenceArchivedError extends AdvancedEntityConflictError {
  constructor() {
    super("Archived labels cannot receive new task assignments.");
    this.name = "TaskLabelReferenceArchivedError";
  }
}

const createLabelInputSchema = z
  .object({
    id: advancedEntityIdSchema,
    listId: advancedEntityIdSchema.nullable().optional().default(null),
    name: advancedNameSchema,
    colorToken: advancedLabelColorTokenSchema.default("stone"),
    icon: advancedLabelIconSchema.nullable().optional().default(null),
    expectedCount: z.number().int().nonnegative().max(500)
  })
  .strict();

const removeLabelInputSchema = z
  .object({
    expectedVersion: advancedEntityVersionSchema
  })
  .strict();

const assignLabelsInputSchema = z
  .object({
    expectedTaskVersion: z.number().int().min(0),
    labelIds: z
      .array(advancedEntityIdSchema)
      .max(100)
      .refine((values) => new Set(values).size === values.length)
  })
  .strict();

const reorderLabelsInputSchema = z
  .object({
    labelIds: z
      .array(advancedEntityIdSchema)
      .min(1)
      .max(500)
      .refine((values) => new Set(values).size === values.length),
    expectedVersions: z.record(advancedEntityIdSchema, advancedEntityVersionSchema)
  })
  .strict()
  .superRefine((input, context) => {
    const expectedIds = Object.keys(input.expectedVersions);
    if (
      expectedIds.length !== input.labelIds.length ||
      input.labelIds.some((labelId) => !(labelId in input.expectedVersions))
    ) {
      context.addIssue({
        code: "custom",
        message: "Expected versions must exactly match the label IDs.",
        path: ["expectedVersions"]
      });
    }
  });

const customLabelIconSchema = z
  .object({
    contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
    contentBase64: z.string().min(1).max(180_000),
    byteSize: z.number().int().min(1).max(131_072)
  })
  .strict()
  .refine(
    ({ contentBase64, byteSize }) => Buffer.from(contentBase64, "base64").byteLength === byteSize,
    { message: "The custom label icon size did not match its content." }
  );

const taskIdSetSchema = z
  .array(advancedEntityIdSchema)
  .max(100)
  .refine((values) => new Set(values).size === values.length);

const labelMatchInputSchema = z
  .object({
    labelIds: z
      .array(advancedEntityIdSchema)
      .min(1)
      .max(100)
      .refine((values) => new Set(values).size === values.length),
    match: z.enum(["any", "all"])
  })
  .strict();
const labelSearchQuerySchema = z.string().trim().min(1).max(500);

export type TaskLabelForTask = {
  taskId: string;
  label: TaskLabel;
};

type LabelScope = string | null | "all";

function labelScopeCondition(scope: LabelScope = null) {
  return scope === "all"
    ? undefined
    : scope === null
      ? isNull(taskLabels.listId)
      : eq(taskLabels.listId, scope);
}

async function requireLabel<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  labelId: string,
  lock = false
): Promise<TaskLabel> {
  let query = database
    .select()
    .from(taskLabels)
    .where(and(eq(taskLabels.ownerId, ownerId), eq(taskLabels.id, labelId)));
  if (lock) query = query.for("update") as typeof query;
  const [label] = await query.limit(1);
  if (!label) throw new AdvancedEntityNotFoundError("label");
  return label;
}

export function createTaskLabelRepository<TQueryResult extends PgQueryResultHKT = PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  return {
    async list(
      ownerId: string,
      options: { archived?: boolean | "all"; listId?: LabelScope } = {}
    ): Promise<TaskLabel[]> {
      return database
        .select()
        .from(taskLabels)
        .where(
          and(
            eq(taskLabels.ownerId, ownerId),
            labelScopeCondition(options.listId),
            options.archived === "all"
              ? undefined
              : options.archived
                ? isNotNull(taskLabels.archivedAt)
                : isNull(taskLabels.archivedAt)
          )
        )
        .orderBy(asc(taskLabels.sortKey), asc(taskLabels.normalizedName), asc(taskLabels.id));
    },

    async getById(ownerId: string, labelId: string): Promise<TaskLabel | null> {
      const [label] = await database
        .select()
        .from(taskLabels)
        .where(and(eq(taskLabels.ownerId, ownerId), eq(taskLabels.id, labelId)))
        .limit(1);
      return label ?? null;
    },

    async listCustomIconLabelIds(ownerId: string): Promise<string[]> {
      const rows = await database
        .select({ labelId: taskLabelCustomIcons.labelId })
        .from(taskLabelCustomIcons)
        .where(eq(taskLabelCustomIcons.ownerId, ownerId));
      return rows.map(({ labelId }) => labelId);
    },

    async getCustomIcon(ownerId: string, labelId: string): Promise<TaskLabelCustomIcon | null> {
      await requireLabel(database, ownerId, labelId);
      const [icon] = await database
        .select()
        .from(taskLabelCustomIcons)
        .where(
          and(eq(taskLabelCustomIcons.ownerId, ownerId), eq(taskLabelCustomIcons.labelId, labelId))
        )
        .limit(1);
      return icon ?? null;
    },

    async setCustomIcon(
      ownerId: string,
      labelId: string,
      iconValue: z.input<typeof customLabelIconSchema> | null,
      expectedVersionValue: number
    ): Promise<{ labelVersion: number; icon: TaskLabelCustomIcon | null }> {
      const icon = iconValue === null ? null : customLabelIconSchema.parse(iconValue);
      const expectedVersion = advancedEntityVersionSchema.parse(expectedVersionValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireLabel(transaction, ownerId, labelId, true);
        if (current.archivedAt !== null) {
          throw new AdvancedEntityConflictError("An archived label cannot change its icon.");
        }
        if (current.version !== expectedVersion) {
          throw new AdvancedEntityVersionConflictError("label", expectedVersion, current.version);
        }
        const now = new Date();
        let storedIcon: TaskLabelCustomIcon | null = null;
        if (icon === null) {
          await transaction
            .delete(taskLabelCustomIcons)
            .where(
              and(
                eq(taskLabelCustomIcons.ownerId, ownerId),
                eq(taskLabelCustomIcons.labelId, labelId)
              )
            );
        } else {
          const [stored] = await transaction
            .insert(taskLabelCustomIcons)
            .values({ ownerId, labelId, ...icon, updatedAt: now })
            .onConflictDoUpdate({
              target: [taskLabelCustomIcons.ownerId, taskLabelCustomIcons.labelId],
              set: { ...icon, updatedAt: now }
            })
            .returning();
          storedIcon = stored ?? null;
        }
        const [updated] = await transaction
          .update(taskLabels)
          .set({ version: sql`${taskLabels.version} + 1`, updatedAt: now })
          .where(
            and(
              eq(taskLabels.ownerId, ownerId),
              eq(taskLabels.id, labelId),
              eq(taskLabels.version, expectedVersion)
            )
          )
          .returning({ version: taskLabels.version });
        if (!updated) {
          throw new AdvancedEntityConflictError("The label changed while its icon was saved.");
        }
        await recordOwnerEntityWrite(transaction, ownerId, [
          { entityKind: "label", entityId: labelId, changeKind: "upsert" }
        ]);
        return { labelVersion: updated.version, icon: storedIcon };
      });
    },

    async countActiveTaskAssignments(ownerId: string, labelId: string): Promise<number> {
      const [{ value }] = await database
        .select({ value: count() })
        .from(taskLabelAssignments)
        .innerJoin(
          tasks,
          and(
            eq(tasks.ownerId, taskLabelAssignments.ownerId),
            eq(tasks.id, taskLabelAssignments.taskId)
          )
        )
        .leftJoin(
          taskTrash,
          and(
            eq(taskTrash.ownerId, taskLabelAssignments.ownerId),
            eq(taskTrash.taskId, taskLabelAssignments.taskId)
          )
        )
        .where(
          and(
            eq(taskLabelAssignments.ownerId, ownerId),
            eq(taskLabelAssignments.labelId, labelId),
            eq(tasks.ownerId, ownerId),
            isNull(taskTrash.taskId)
          )
        );
      return value;
    },

    async getForTask(
      ownerId: string,
      taskId: string,
      options: { listId?: LabelScope } = {}
    ): Promise<TaskLabel[]> {
      await requireOwnedTask(database, ownerId, taskId);
      return database
        .select({
          id: taskLabels.id,
          ownerId: taskLabels.ownerId,
          listId: taskLabels.listId,
          name: taskLabels.name,
          normalizedName: taskLabels.normalizedName,
          colorToken: taskLabels.colorToken,
          icon: taskLabels.icon,
          sortKey: taskLabels.sortKey,
          archivedAt: taskLabels.archivedAt,
          version: taskLabels.version,
          createdAt: taskLabels.createdAt,
          updatedAt: taskLabels.updatedAt
        })
        .from(taskLabelAssignments)
        .innerJoin(
          taskLabels,
          and(
            eq(taskLabels.ownerId, taskLabelAssignments.ownerId),
            eq(taskLabels.id, taskLabelAssignments.labelId)
          )
        )
        .where(
          and(
            eq(taskLabelAssignments.ownerId, ownerId),
            eq(taskLabelAssignments.taskId, taskId),
            labelScopeCondition(options.listId)
          )
        )
        .orderBy(asc(taskLabels.sortKey), asc(taskLabels.normalizedName), asc(taskLabels.id));
    },

    async listForTasks(ownerId: string, taskIdsValue: string[]): Promise<TaskLabelForTask[]> {
      const taskIds = taskIdSetSchema.parse(taskIdsValue);
      if (taskIds.length === 0) return [];

      const rows = await database
        .select({
          taskId: taskLabelAssignments.taskId,
          id: taskLabels.id,
          ownerId: taskLabels.ownerId,
          listId: taskLabels.listId,
          name: taskLabels.name,
          normalizedName: taskLabels.normalizedName,
          colorToken: taskLabels.colorToken,
          icon: taskLabels.icon,
          sortKey: taskLabels.sortKey,
          archivedAt: taskLabels.archivedAt,
          version: taskLabels.version,
          createdAt: taskLabels.createdAt,
          updatedAt: taskLabels.updatedAt
        })
        .from(taskLabelAssignments)
        .innerJoin(
          taskLabels,
          and(
            eq(taskLabels.ownerId, taskLabelAssignments.ownerId),
            eq(taskLabels.id, taskLabelAssignments.labelId)
          )
        )
        .leftJoin(
          taskOrganization,
          and(
            eq(taskOrganization.ownerId, taskLabelAssignments.ownerId),
            eq(taskOrganization.taskId, taskLabelAssignments.taskId)
          )
        )
        .where(
          and(
            eq(taskLabelAssignments.ownerId, ownerId),
            inArray(taskLabelAssignments.taskId, taskIds),
            or(isNull(taskLabels.listId), eq(taskLabels.listId, taskOrganization.listId))
          )
        )
        .orderBy(
          asc(taskLabelAssignments.taskId),
          asc(taskLabels.sortKey),
          asc(taskLabels.normalizedName),
          asc(taskLabels.id)
        );

      return rows.map(({ taskId, ...label }) => ({ taskId, label }));
    },

    async findMatchingTaskIds(
      ownerId: string,
      inputValue: z.input<typeof labelMatchInputSchema>
    ): Promise<string[]> {
      const input = labelMatchInputSchema.parse(inputValue);
      const rows = await database
        .select({
          taskId: taskLabelAssignments.taskId,
          labelId: taskLabelAssignments.labelId
        })
        .from(taskLabelAssignments)
        .innerJoin(
          taskLabels,
          and(
            eq(taskLabels.ownerId, taskLabelAssignments.ownerId),
            eq(taskLabels.id, taskLabelAssignments.labelId)
          )
        )
        .where(
          and(
            eq(taskLabelAssignments.ownerId, ownerId),
            eq(taskLabels.ownerId, ownerId),
            inArray(taskLabelAssignments.labelId, input.labelIds),
            isNull(taskLabels.listId)
          )
        )
        .orderBy(asc(taskLabelAssignments.taskId), asc(taskLabelAssignments.labelId));

      const labelsByTask = new Map<string, Set<string>>();
      for (const { taskId, labelId } of rows) {
        const labelIds = labelsByTask.get(taskId) ?? new Set<string>();
        labelIds.add(labelId);
        labelsByTask.set(taskId, labelIds);
      }
      return [...labelsByTask]
        .filter(([, labelIds]) => input.match === "any" || labelIds.size === input.labelIds.length)
        .map(([taskId]) => taskId);
    },

    async findTaskIdsByName(ownerId: string, queryValue: string): Promise<string[]> {
      const query = labelSearchQuerySchema.parse(queryValue);
      const rows = await database
        .selectDistinct({ taskId: taskLabelAssignments.taskId })
        .from(taskLabelAssignments)
        .innerJoin(
          taskLabels,
          and(
            eq(taskLabels.ownerId, taskLabelAssignments.ownerId),
            eq(taskLabels.id, taskLabelAssignments.labelId)
          )
        )
        .leftJoin(
          taskOrganization,
          and(
            eq(taskOrganization.ownerId, taskLabelAssignments.ownerId),
            eq(taskOrganization.taskId, taskLabelAssignments.taskId)
          )
        )
        .where(
          and(
            eq(taskLabelAssignments.ownerId, ownerId),
            eq(taskLabels.ownerId, ownerId),
            or(isNull(taskLabels.listId), eq(taskLabels.listId, taskOrganization.listId)),
            sql<boolean>`position(lower(${query}) in lower(${taskLabels.name})) > 0`
          )
        )
        .orderBy(asc(taskLabelAssignments.taskId));
      return rows.map(({ taskId }) => taskId);
    },

    async create(
      ownerId: string,
      inputValue: z.input<typeof createLabelInputSchema>
    ): Promise<TaskLabel> {
      const input = createLabelInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        if (input.listId !== null) {
          const [list] = await transaction
            .select({ id: taskLists.id })
            .from(taskLists)
            .where(
              and(
                eq(taskLists.ownerId, ownerId),
                eq(taskLists.id, input.listId),
                isNull(taskLists.archivedAt)
              )
            )
            .limit(1);
          if (!list) throw new AdvancedEntityNotFoundError("list");
        }
        const [{ value: currentCount }] = await transaction
          .select({ value: count() })
          .from(taskLabels)
          .where(and(eq(taskLabels.ownerId, ownerId), labelScopeCondition(input.listId)));
        if (currentCount !== input.expectedCount) {
          throw new AdvancedEntityConflictError("The label set changed.");
        }
        if (currentCount >= 500) {
          throw new AdvancedEntityConflictError("The label limit was reached.");
        }
        const normalizedName = normalizeAdvancedName(input.name);
        const [matchingName] = await transaction
          .select({ id: taskLabels.id })
          .from(taskLabels)
          .where(
            and(eq(taskLabels.ownerId, ownerId), eq(taskLabels.normalizedName, normalizedName))
          )
          .limit(1);
        if (matchingName) {
          throw new AdvancedEntityConflictError("A label with that name already exists.");
        }
        const [created] = await transaction
          .insert(taskLabels)
          .values({
            id: input.id,
            ownerId,
            listId: input.listId,
            name: input.name,
            normalizedName,
            colorToken: input.colorToken,
            icon: input.icon,
            version: 1
          })
          .returning();
        if (!created) throw new AdvancedEntityConflictError("The label could not be created.");
        await recordOwnerEntityWrite(transaction, ownerId, [
          { entityKind: "label", entityId: created.id, changeKind: "upsert" }
        ]);
        return created;
      });
    },

    async reorder(
      ownerId: string,
      inputValue: z.input<typeof reorderLabelsInputSchema>
    ): Promise<TaskLabel[]> {
      const input = reorderLabelsInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await transaction
          .select()
          .from(taskLabels)
          .where(
            and(
              eq(taskLabels.ownerId, ownerId),
              isNull(taskLabels.listId),
              isNull(taskLabels.archivedAt)
            )
          )
          .orderBy(asc(taskLabels.sortKey), asc(taskLabels.normalizedName), asc(taskLabels.id))
          .for("update");
        const currentById = new Map(current.map((label) => [label.id, label]));
        if (
          current.length !== input.labelIds.length ||
          input.labelIds.some((labelId) => !currentById.has(labelId))
        ) {
          throw new AdvancedEntityConflictError("The active label set changed.");
        }
        for (const labelId of input.labelIds) {
          const label = currentById.get(labelId)!;
          const expectedVersion = input.expectedVersions[labelId];
          if (expectedVersion !== label.version) {
            throw new AdvancedEntityVersionConflictError(
              "label",
              expectedVersion ?? 0,
              label.version
            );
          }
        }

        const now = new Date();
        const reordered: TaskLabel[] = [];
        for (const [index, labelId] of input.labelIds.entries()) {
          const currentLabel = currentById.get(labelId)!;
          const [updated] = await transaction
            .update(taskLabels)
            .set({
              sortKey: (index + 1) * 1024,
              version: currentLabel.version + 1,
              updatedAt: now
            })
            .where(
              and(
                eq(taskLabels.ownerId, ownerId),
                eq(taskLabels.id, labelId),
                eq(taskLabels.version, currentLabel.version)
              )
            )
            .returning();
          if (!updated) {
            throw new AdvancedEntityConflictError("A label changed during reorder.");
          }
          reordered.push(updated);
        }
        await recordOwnerEntityWrite(
          transaction,
          ownerId,
          reordered.map(({ id }) => ({ entityKind: "label", entityId: id, changeKind: "upsert" }))
        );
        return reordered;
      });
    },

    async rename(
      ownerId: string,
      labelId: string,
      nameValue: string,
      expectedVersionValue: number
    ): Promise<TaskLabel> {
      const name = advancedNameSchema.parse(nameValue);
      const expectedVersion = advancedEntityVersionSchema.parse(expectedVersionValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireLabel(transaction, ownerId, labelId, true);
        if (current.version !== expectedVersion) {
          throw new AdvancedEntityVersionConflictError("label", expectedVersion, current.version);
        }
        const normalizedName = normalizeAdvancedName(name);
        const [matchingName] = await transaction
          .select({ id: taskLabels.id })
          .from(taskLabels)
          .where(
            and(eq(taskLabels.ownerId, ownerId), eq(taskLabels.normalizedName, normalizedName))
          )
          .limit(1);
        if (matchingName && matchingName.id !== labelId) {
          throw new AdvancedEntityConflictError("A label with that name already exists.");
        }
        const assignments = await transaction
          .select({ taskId: taskLabelAssignments.taskId })
          .from(taskLabelAssignments)
          .where(
            and(
              eq(taskLabelAssignments.ownerId, ownerId),
              eq(taskLabelAssignments.labelId, labelId)
            )
          )
          .for("update");
        const [updated] = await transaction
          .update(taskLabels)
          .set({
            name,
            normalizedName,
            version: current.version + 1,
            updatedAt: new Date()
          })
          .where(
            and(
              eq(taskLabels.ownerId, ownerId),
              eq(taskLabels.id, labelId),
              eq(taskLabels.version, expectedVersion)
            )
          )
          .returning();
        if (!updated) throw new AdvancedEntityConflictError("The label changed during rename.");
        // The label and every task that shows it are one revision group (ADR 0055 D2).
        const revision = await allocateOwnerRevision(transaction, ownerId);
        for (const { taskId } of assignments) {
          await bumpOwnedTaskVersion(transaction, ownerId, taskId, undefined, {
            activeOnly: false,
            revision
          });
        }
        await recordOwnerEntityWrite(
          transaction,
          ownerId,
          [{ entityKind: "label", entityId: updated.id, changeKind: "upsert" }],
          { revision }
        );
        return updated;
      });
    },

    async setColor(
      ownerId: string,
      labelId: string,
      colorTokenValue: string,
      expectedVersionValue: number
    ): Promise<TaskLabel> {
      const colorToken = advancedLabelColorTokenSchema.parse(colorTokenValue);
      const expectedVersion = advancedEntityVersionSchema.parse(expectedVersionValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireLabel(transaction, ownerId, labelId, true);
        if (current.version !== expectedVersion) {
          throw new AdvancedEntityVersionConflictError("label", expectedVersion, current.version);
        }
        if (current.colorToken === colorToken) {
          throw new AdvancedEntityConflictError("The label already uses that color.");
        }
        const assignments = await transaction
          .select({ taskId: taskLabelAssignments.taskId })
          .from(taskLabelAssignments)
          .where(
            and(
              eq(taskLabelAssignments.ownerId, ownerId),
              eq(taskLabelAssignments.labelId, labelId)
            )
          )
          .for("update");
        const [updated] = await transaction
          .update(taskLabels)
          .set({
            colorToken,
            version: current.version + 1,
            updatedAt: new Date()
          })
          .where(
            and(
              eq(taskLabels.ownerId, ownerId),
              eq(taskLabels.id, labelId),
              eq(taskLabels.version, expectedVersion)
            )
          )
          .returning();
        if (!updated) throw new AdvancedEntityConflictError("The label changed during recolor.");
        // The label and every task that shows it are one revision group (ADR 0055 D2).
        const revision = await allocateOwnerRevision(transaction, ownerId);
        for (const { taskId } of assignments) {
          await bumpOwnedTaskVersion(transaction, ownerId, taskId, undefined, {
            activeOnly: false,
            revision
          });
        }
        await recordOwnerEntityWrite(
          transaction,
          ownerId,
          [{ entityKind: "label", entityId: updated.id, changeKind: "upsert" }],
          { revision }
        );
        return updated;
      });
    },

    async setIcon(
      ownerId: string,
      labelId: string,
      iconValue: string | null,
      expectedVersionValue: number
    ): Promise<TaskLabel> {
      const icon = advancedLabelIconSchema.nullable().parse(iconValue);
      const expectedVersion = advancedEntityVersionSchema.parse(expectedVersionValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireLabel(transaction, ownerId, labelId, true);
        if (current.version !== expectedVersion) {
          throw new AdvancedEntityVersionConflictError("label", expectedVersion, current.version);
        }
        if (current.icon === icon) {
          throw new AdvancedEntityConflictError("The label already uses that icon.");
        }
        const assignments = await transaction
          .select({ taskId: taskLabelAssignments.taskId })
          .from(taskLabelAssignments)
          .where(
            and(
              eq(taskLabelAssignments.ownerId, ownerId),
              eq(taskLabelAssignments.labelId, labelId)
            )
          )
          .for("update");
        const [updated] = await transaction
          .update(taskLabels)
          .set({
            icon,
            version: current.version + 1,
            updatedAt: new Date()
          })
          .where(
            and(
              eq(taskLabels.ownerId, ownerId),
              eq(taskLabels.id, labelId),
              eq(taskLabels.version, expectedVersion)
            )
          )
          .returning();
        if (!updated) throw new AdvancedEntityConflictError("The label changed during update.");
        // The label and every task that shows it are one revision group (ADR 0055 D2).
        const revision = await allocateOwnerRevision(transaction, ownerId);
        for (const { taskId } of assignments) {
          await bumpOwnedTaskVersion(transaction, ownerId, taskId, undefined, {
            activeOnly: false,
            revision
          });
        }
        await recordOwnerEntityWrite(
          transaction,
          ownerId,
          [{ entityKind: "label", entityId: updated.id, changeKind: "upsert" }],
          { revision }
        );
        return updated;
      });
    },

    async setArchived(
      ownerId: string,
      labelId: string,
      archived: boolean,
      expectedVersionValue: number
    ): Promise<TaskLabel> {
      const expectedVersion = advancedEntityVersionSchema.parse(expectedVersionValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireLabel(transaction, ownerId, labelId, true);
        if (current.version !== expectedVersion) {
          throw new AdvancedEntityVersionConflictError("label", expectedVersion, current.version);
        }
        if ((current.archivedAt !== null) === archived) {
          throw new AdvancedEntityConflictError(
            archived ? "The label is already archived." : "The label is already active."
          );
        }
        const now = new Date();
        const [updated] = await transaction
          .update(taskLabels)
          .set({
            archivedAt: archived ? now : null,
            version: current.version + 1,
            updatedAt: now
          })
          .where(
            and(
              eq(taskLabels.ownerId, ownerId),
              eq(taskLabels.id, labelId),
              eq(taskLabels.version, expectedVersion)
            )
          )
          .returning();
        if (!updated) throw new AdvancedEntityConflictError("The label lifecycle changed.");
        await recordOwnerEntityWrite(transaction, ownerId, [
          { entityKind: "label", entityId: updated.id, changeKind: "upsert" }
        ]);
        return updated;
      });
    },

    async remove(
      ownerId: string,
      labelId: string,
      inputValue: z.input<typeof removeLabelInputSchema>
    ): Promise<{
      labelId: string;
      version: number;
      unassignedTaskCount: number;
      invalidatedSavedViewIds: string[];
    }> {
      const input = removeLabelInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireLabel(transaction, ownerId, labelId, true);
        if (current.version !== input.expectedVersion) {
          throw new AdvancedEntityVersionConflictError(
            "label",
            input.expectedVersion,
            current.version
          );
        }
        if (current.archivedAt === null) {
          throw new AdvancedEntityConflictError(
            "Archive the label before permanently deleting it."
          );
        }

        const assignments = await transaction
          .select({ taskId: taskLabelAssignments.taskId })
          .from(taskLabelAssignments)
          .where(
            and(
              eq(taskLabelAssignments.ownerId, ownerId),
              eq(taskLabelAssignments.labelId, labelId)
            )
          )
          .orderBy(asc(taskLabelAssignments.taskId))
          .for("update");
        const savedViews = await transaction
          .select({
            id: taskSavedViews.id,
            definition: taskSavedViews.definition
          })
          .from(taskSavedViews)
          .where(eq(taskSavedViews.ownerId, ownerId))
          .orderBy(asc(taskSavedViews.id));
        const invalidatedSavedViewIds = savedViews
          .filter(({ definition }) =>
            definition.filters.some(
              (filter) => filter.field === "label" && filter.ids.includes(labelId)
            )
          )
          .map(({ id }) => id);

        // The removal and every task it unassigns are one revision group (ADR 0055 D2).
        const revision = await allocateOwnerRevision(transaction, ownerId);
        for (const { taskId } of assignments) {
          await bumpOwnedTaskVersion(transaction, ownerId, taskId, undefined, {
            activeOnly: false,
            revision
          });
        }
        const now = new Date();
        await transaction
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
        const [removed] = await transaction
          .delete(taskLabels)
          .where(
            and(
              eq(taskLabels.ownerId, ownerId),
              eq(taskLabels.id, labelId),
              eq(taskLabels.version, input.expectedVersion)
            )
          )
          .returning({ id: taskLabels.id });
        if (!removed) throw new AdvancedEntityConflictError("The label changed during deletion.");
        await recordOwnerEntityWrite(
          transaction,
          ownerId,
          [{ entityKind: "label", entityId: removed.id, changeKind: "delete" }],
          { revision }
        );
        return {
          labelId: removed.id,
          version: current.version,
          unassignedTaskCount: assignments.length,
          invalidatedSavedViewIds
        };
      });
    },

    async setTaskLabels(
      ownerId: string,
      taskId: string,
      inputValue: z.input<typeof assignLabelsInputSchema>,
      options: { listId?: string | null } = {}
    ): Promise<{ labels: TaskLabel[]; taskVersion: number }> {
      const input = assignLabelsInputSchema.parse(inputValue);
      const listId = options.listId ?? null;
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        await requireOwnedTask(transaction, ownerId, taskId, {
          activeOnly: true,
          forUpdate: true
        });
        if (listId !== null) {
          const [organization] = await transaction
            .select({ listId: taskOrganization.listId, archivedAt: taskLists.archivedAt })
            .from(taskOrganization)
            .innerJoin(
              taskLists,
              and(
                eq(taskLists.ownerId, taskOrganization.ownerId),
                eq(taskLists.id, taskOrganization.listId)
              )
            )
            .where(and(eq(taskOrganization.ownerId, ownerId), eq(taskOrganization.taskId, taskId)))
            .limit(1);
          if (organization?.listId !== listId) {
            throw new AdvancedEntityConflictError(
              "List labels can be assigned only while the task belongs to that List."
            );
          }
          if (organization.archivedAt !== null) {
            throw new AdvancedEntityConflictError("Restore the List before changing its labels.");
          }
        }
        const currentAssignments = await transaction
          .select({ labelId: taskLabelAssignments.labelId })
          .from(taskLabelAssignments)
          .innerJoin(
            taskLabels,
            and(
              eq(taskLabels.ownerId, taskLabelAssignments.ownerId),
              eq(taskLabels.id, taskLabelAssignments.labelId)
            )
          )
          .where(
            and(
              eq(taskLabelAssignments.ownerId, ownerId),
              eq(taskLabelAssignments.taskId, taskId),
              labelScopeCondition(listId)
            )
          )
          .for("update");
        const currentIds = new Set(currentAssignments.map(({ labelId }) => labelId));
        const labels =
          input.labelIds.length === 0
            ? []
            : await transaction
                .select()
                .from(taskLabels)
                .where(
                  and(
                    eq(taskLabels.ownerId, ownerId),
                    inArray(taskLabels.id, input.labelIds),
                    labelScopeCondition(listId)
                  )
                );
        if (labels.length !== input.labelIds.length) {
          throw new TaskLabelReferenceNotFoundError();
        }
        if (labels.some((label) => label.archivedAt !== null && !currentIds.has(label.id))) {
          throw new TaskLabelReferenceArchivedError();
        }
        const nextIds = new Set(input.labelIds);
        const removed = [...currentIds].filter((labelId) => !nextIds.has(labelId));
        const added = input.labelIds.filter((labelId) => !currentIds.has(labelId));
        if (removed.length > 0) {
          await transaction
            .delete(taskLabelAssignments)
            .where(
              and(
                eq(taskLabelAssignments.ownerId, ownerId),
                eq(taskLabelAssignments.taskId, taskId),
                inArray(taskLabelAssignments.labelId, removed)
              )
            );
        }
        if (added.length > 0) {
          await transaction.insert(taskLabelAssignments).values(
            added.map((labelId) => ({
              ownerId,
              taskId,
              labelId
            }))
          );
        }
        const taskVersion = await bumpOwnedTaskVersion(
          transaction,
          ownerId,
          taskId,
          input.expectedTaskVersion
        );
        const labelsById = new Map(labels.map((label) => [label.id, label]));
        return {
          labels: input.labelIds.map((labelId) => labelsById.get(labelId)!),
          taskVersion
        };
      });
    }
  };
}

export type TaskLabelRepository = ReturnType<typeof createTaskLabelRepository>;
