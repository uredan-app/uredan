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
  ownerEntityChanges,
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
import {
  anchoredIndex,
  anchoredSortKeys,
  renumberedSortKeys,
  type OrderAnchors
} from "./anchored-order";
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

/**
 * A caller-generated label ID, or a name, that is already taken (ADR 0055, "Create" and
 * "Labels"). An ID held by any owner, or one this owner's label held before it was removed, is
 * taken; so is a name another of the owner's labels uses without regard to case. The message
 * never says whose label holds the ID.
 */
export class TaskLabelAlreadyExistsError extends AdvancedEntityConflictError {
  readonly field: "id" | "name";

  constructor(field: "id" | "name") {
    super(
      field === "id"
        ? "A label with this identity already exists."
        : "A label with that name already exists."
    );
    this.name = "TaskLabelAlreadyExistsError";
    this.field = field;
  }
}

/**
 * A field-level compare-and-set failure (ADR 0055, "Field updates"): each named field holds
 * neither the expected base value nor the attempted value.
 */
export class TaskLabelFieldConflictError extends AdvancedEntityConflictError {
  readonly fields: readonly string[];

  constructor(fields: readonly string[]) {
    super("The label changed while it was being saved. Refresh and try again.");
    this.name = "TaskLabelFieldConflictError";
    this.fields = fields;
  }
}

/**
 * The List a List-scoped label belongs to is unusable: `missing` when the owner has no such
 * List, `archived` when it was archived (ADR 0026: restore the List before changing its labels).
 */
export class TaskLabelScopeError extends AdvancedEntityConflictError {
  readonly reason: "missing" | "archived";

  constructor(reason: "missing" | "archived") {
    super(
      reason === "missing"
        ? "The List was not found."
        : "Restore the List before changing its labels."
    );
    this.name = "TaskLabelScopeError";
    this.reason = reason;
  }
}

/** The label's scope already holds 500 labels, active or archived (ADR 0055, "Labels"). */
export class TaskLabelLimitError extends AdvancedEntityConflictError {
  constructor() {
    super("At most 500 labels can be active or archived.");
    this.name = "TaskLabelLimitError";
  }
}

/** The label fields a field-level update (ADR 0055) may change. */
export type TaskLabelFieldValues = {
  name?: string;
  icon?: string | null;
  colorToken?: string;
};

const taskLabelFieldValuesSchema = z
  .object({
    name: advancedNameSchema.optional(),
    icon: advancedLabelIconSchema.nullable().optional(),
    colorToken: advancedLabelColorTokenSchema.optional()
  })
  .strict();

const TASK_LABEL_FIELDS = ["name", "icon", "colorToken"] as const;

const LABEL_LIMIT = 500;

/** The catalog order `list` returns: keyed labels first by key, then by name, then by ID. */
function labelSortsBefore(left: TaskLabel, right: TaskLabel): boolean {
  if (left.sortKey !== right.sortKey) {
    if (left.sortKey === null) return false;
    if (right.sortKey === null) return true;
    return left.sortKey < right.sortKey;
  }
  if (left.normalizedName !== right.normalizedName) {
    return left.normalizedName < right.normalizedName;
  }
  return left.id < right.id;
}

function sortLabels(labels: readonly TaskLabel[]): TaskLabel[] {
  return [...labels].sort((left, right) => (labelSortsBefore(left, right) ? -1 : 1));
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
    },

    /**
     * Creates a label with a caller-generated ID (ADR 0055, `labels.apply_v2` and
     * `list_labels.apply_v2` `create`), global when `listId` is null and List-scoped otherwise.
     * The 500-label bound is counted here under the owner lock, so no caller count is needed. An
     * ID or name that is taken is `TaskLabelAlreadyExistsError`, an unusable List is
     * `TaskLabelScopeError`, and a full scope is `TaskLabelLimitError`. Like a v1 create, the
     * label has no key yet, so it sorts by name after the keyed labels.
     */
    async createWithId(
      ownerId: string,
      inputValue: {
        id: string;
        listId: string | null;
        name: string;
        colorToken?: string;
        icon?: string | null;
      },
      now = new Date()
    ): Promise<TaskLabel> {
      const input = createLabelInputSchema.omit({ expectedCount: true }).parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        // This owner's label with the ID, live or removed, is checked first. A removal stays in
        // the entity change log, so a removed ID never returns and a stale offline edit to it
        // stays a `deleted` conflict. Another owner's label with the ID fails the insert below.
        const [existing] = await transaction
          .select({ id: taskLabels.id })
          .from(taskLabels)
          .where(and(eq(taskLabels.ownerId, ownerId), eq(taskLabels.id, input.id)))
          .limit(1);
        if (existing) throw new TaskLabelAlreadyExistsError("id");
        const [removed] = await transaction
          .select({ revision: ownerEntityChanges.revision })
          .from(ownerEntityChanges)
          .where(
            and(
              eq(ownerEntityChanges.ownerId, ownerId),
              eq(ownerEntityChanges.entityKind, "label"),
              eq(ownerEntityChanges.entityId, input.id),
              eq(ownerEntityChanges.changeKind, "delete")
            )
          )
          .limit(1);
        if (removed) throw new TaskLabelAlreadyExistsError("id");
        await requireUsableScope(transaction, ownerId, input.listId);
        const [{ value: currentCount }] = await transaction
          .select({ value: count() })
          .from(taskLabels)
          .where(and(eq(taskLabels.ownerId, ownerId), labelScopeCondition(input.listId)));
        if (currentCount >= LABEL_LIMIT) throw new TaskLabelLimitError();
        const normalizedName = normalizeAdvancedName(input.name);
        const [matchingName] = await transaction
          .select({ id: taskLabels.id })
          .from(taskLabels)
          .where(
            and(eq(taskLabels.ownerId, ownerId), eq(taskLabels.normalizedName, normalizedName))
          )
          .limit(1);
        if (matchingName) throw new TaskLabelAlreadyExistsError("name");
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
            version: 1,
            createdAt: now,
            updatedAt: now
          })
          .onConflictDoNothing()
          .returning();
        if (!created) throw new TaskLabelAlreadyExistsError("id");
        await recordOwnerEntityWrite(transaction, ownerId, [
          { entityKind: "label", entityId: created.id, changeKind: "upsert" }
        ]);
        return created;
      });
    },

    /**
     * Sets a label's name, icon, or colour with field-level compare-and-set (ADR 0055,
     * `labels.apply_v2` and `list_labels.apply_v2` `update`), for a label in `scope`: the global
     * catalog when null, else that List's. A field that already has the attempted value is left
     * alone; one that has neither the expected nor the attempted value fails the whole update
     * with `TaskLabelFieldConflictError`. Fields without an expected value are written as given.
     * An update that changes nothing keeps the version. A change and every task showing the
     * label share one revision (ADR 0055 D2).
     */
    async updateFields(
      ownerId: string,
      labelId: string,
      input: { values: TaskLabelFieldValues; expected?: TaskLabelFieldValues },
      scope: { listId: string | null },
      now = new Date()
    ): Promise<TaskLabel> {
      const values = taskLabelFieldValuesSchema.parse(input.values);
      const expected = taskLabelFieldValuesSchema.parse(input.expected ?? {});
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireScopedLabel(transaction, ownerId, labelId, scope.listId);
        const changes: Partial<Pick<TaskLabel, "name" | "normalizedName" | "icon" | "colorToken">> =
          {};
        const conflicts: string[] = [];
        for (const field of TASK_LABEL_FIELDS) {
          if (!(field in values)) continue;
          const attempted = values[field];
          if (current[field] === attempted) continue;
          if (field in expected && expected[field] !== current[field]) {
            conflicts.push(field);
            continue;
          }
          (changes as Record<string, unknown>)[field] = attempted;
        }
        if (conflicts.length > 0) throw new TaskLabelFieldConflictError(conflicts);
        if (Object.keys(changes).length === 0) return current;
        if (changes.name !== undefined) {
          const normalizedName = normalizeAdvancedName(changes.name);
          const [matchingName] = await transaction
            .select({ id: taskLabels.id })
            .from(taskLabels)
            .where(
              and(eq(taskLabels.ownerId, ownerId), eq(taskLabels.normalizedName, normalizedName))
            )
            .limit(1);
          if (matchingName && matchingName.id !== labelId) {
            throw new TaskLabelAlreadyExistsError("name");
          }
          changes.normalizedName = normalizedName;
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
        const [updated] = await transaction
          .update(taskLabels)
          .set({ ...changes, version: sql`${taskLabels.version} + 1`, updatedAt: now })
          .where(and(eq(taskLabels.ownerId, ownerId), eq(taskLabels.id, labelId)))
          .returning();
        if (!updated) throw new AdvancedEntityConflictError("The label changed during update.");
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

    /**
     * Moves one label among the active labels of its scope (ADR 0055, `labels.apply_v2` and
     * `list_labels.apply_v2` `move`). The label goes between the current positions of its
     * anchors, with the LF-39 fallbacks; its key is the anchors' integer midpoint. When no
     * midpoint fits, or a sibling has no key yet, the scope's active labels are renumbered in the
     * same revision. The latest accepted move wins, so there is no expected position. A move that
     * changes nothing keeps every version.
     */
    async move(
      ownerId: string,
      labelId: string,
      anchors: OrderAnchors,
      scope: { listId: string | null },
      now = new Date()
    ): Promise<TaskLabel> {
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireScopedLabel(transaction, ownerId, labelId, scope.listId);
        const active = sortLabels(
          await transaction
            .select()
            .from(taskLabels)
            .where(
              and(
                eq(taskLabels.ownerId, ownerId),
                labelScopeCondition(scope.listId),
                isNull(taskLabels.archivedAt)
              )
            )
            .for("update")
        );
        const siblings = active.filter(({ id }) => id !== labelId);
        const index = anchoredIndex(siblings, anchors);
        if (active.findIndex(({ id }) => id === labelId) === index) return current;
        const keyed = siblings.every(({ sortKey }) => sortKey !== null);
        const keys = keyed
          ? anchoredSortKeys(
              siblings.map(({ id, sortKey }) => ({ id, sortKey: sortKey! })),
              labelId,
              index,
              { integer: true }
            )
          : renumberedSortKeys(
              [...siblings.slice(0, index), current, ...siblings.slice(index)].map(({ id }) => id)
            );
        const changedIds: string[] = [];
        let moved: TaskLabel | null = null;
        for (const [id, sortKey] of keys) {
          const isMoved = id === labelId;
          const label = isMoved ? current : siblings.find((sibling) => sibling.id === id)!;
          if (!isMoved && label.sortKey === sortKey) continue;
          const [updated] = await transaction
            .update(taskLabels)
            .set({ sortKey, version: sql`${taskLabels.version} + 1`, updatedAt: now })
            .where(and(eq(taskLabels.ownerId, ownerId), eq(taskLabels.id, id)))
            .returning();
          if (!updated) throw new AdvancedEntityConflictError("A label changed during the move.");
          if (isMoved) moved = updated;
          changedIds.push(id);
        }
        // The move and any renumbered siblings share one revision (ADR 0055 D2).
        await recordOwnerEntityWrite(
          transaction,
          ownerId,
          changedIds.map((id) => ({ entityKind: "label", entityId: id, changeKind: "upsert" }))
        );
        if (!moved) throw new AdvancedEntityConflictError("The label changed during the move.");
        return moved;
      });
    }
  };
}

/**
 * The owner's label in `listId`'s scope (global when null), locked, or not found. A label of
 * another scope or owner is not found, so a scoped command never reaches it. A List-scoped
 * label also needs its List active.
 */
async function requireScopedLabel<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  labelId: string,
  listId: string | null
): Promise<TaskLabel> {
  const label = await requireLabel(database, ownerId, labelId, true);
  if ((label.listId ?? null) !== listId) throw new AdvancedEntityNotFoundError("label");
  await requireUsableScope(database, ownerId, listId);
  return label;
}

/** A List-scoped label's List, which must exist for the owner and be active. */
async function requireUsableScope<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  listId: string | null
): Promise<void> {
  if (listId === null) return;
  const [list] = await database
    .select({ archivedAt: taskLists.archivedAt })
    .from(taskLists)
    .where(and(eq(taskLists.ownerId, ownerId), eq(taskLists.id, listId)))
    .limit(1);
  if (!list) throw new TaskLabelScopeError("missing");
  if (list.archivedAt !== null) throw new TaskLabelScopeError("archived");
}

export type TaskLabelRepository = ReturnType<typeof createTaskLabelRepository>;
