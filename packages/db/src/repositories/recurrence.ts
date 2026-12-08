import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";

import {
  type RecurrenceTemplate,
  type RecurrenceRule,
  createRecurrenceSeriesInputSchema,
  persistRecurrenceTransitionInputSchema,
  type CreateRecurrenceSeriesInput,
  type PersistRecurrenceTransitionInput
} from "../advanced-task-inputs";
import { getDb } from "../client";
import {
  taskLabels,
  taskLists,
  taskRecurrenceExceptions,
  taskRecurrenceOccurrences,
  taskRecurrenceSeries,
  tasks,
  type TaskRecurrenceOccurrence,
  type TaskRecurrenceSeries
} from "../schema";
import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  AdvancedEntityVersionConflictError,
  bumpOwnedTaskVersion,
  requireOwnedTask
} from "./advanced-task-helpers";
import { lockTaskOwner, runTaskTransaction, type TaskRepositoryDatabase } from "./task-helpers";

const MAX_RECURRENCE_EXCEPTIONS = 366;

export type TaskRecurrenceSeriesView = TaskRecurrenceSeries & {
  currentOccurrence: TaskRecurrenceOccurrence | null;
  exceptionDates: string[];
};

export type TaskRecurrenceStatusByTask = {
  taskId: string;
  status: "active" | "paused";
};

export type TaskRecurrencePreviewSourceByTask = {
  taskId: string;
  status: "active" | "paused";
  timezone: string;
  anchorKind: "planned_date" | "due_date";
  rule: RecurrenceRule;
  template: RecurrenceTemplate;
  exceptionDates: string[];
  currentOccurrence: {
    id: string;
    sequence: number;
    anchorDate: string;
  };
};

type PersistRecurrenceTransitionResolver<TQueryResult extends PgQueryResultHKT> = (
  transaction: TaskRepositoryDatabase<TQueryResult>,
  current: TaskRecurrenceSeriesView
) => PersistRecurrenceTransitionInput | Promise<PersistRecurrenceTransitionInput>;

async function currentOccurrence<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  seriesId: string,
  lock = false
): Promise<TaskRecurrenceOccurrence | null> {
  let query = database
    .select()
    .from(taskRecurrenceOccurrences)
    .where(
      and(
        eq(taskRecurrenceOccurrences.ownerId, ownerId),
        eq(taskRecurrenceOccurrences.seriesId, seriesId),
        eq(taskRecurrenceOccurrences.status, "active")
      )
    );
  if (lock) query = query.for("update") as typeof query;
  const [occurrence] = await query.limit(1);
  return occurrence ?? null;
}

async function recurrenceExceptionDates<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  seriesId: string
): Promise<string[]> {
  const rows = await database
    .select({ exceptionDate: taskRecurrenceExceptions.exceptionDate })
    .from(taskRecurrenceExceptions)
    .where(
      and(
        eq(taskRecurrenceExceptions.ownerId, ownerId),
        eq(taskRecurrenceExceptions.seriesId, seriesId)
      )
    )
    .orderBy(asc(taskRecurrenceExceptions.exceptionDate));
  return rows.map(({ exceptionDate }) => exceptionDate);
}

async function requireSeries<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  seriesId: string,
  lock = false
): Promise<TaskRecurrenceSeries> {
  let query = database
    .select()
    .from(taskRecurrenceSeries)
    .where(and(eq(taskRecurrenceSeries.ownerId, ownerId), eq(taskRecurrenceSeries.id, seriesId)));
  if (lock) query = query.for("update") as typeof query;
  const [series] = await query.limit(1);
  if (!series) throw new AdvancedEntityNotFoundError("recurrence series");
  return series;
}

async function assertOwnedTemplateReferences<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  template: RecurrenceTemplate,
  previousTemplate?: RecurrenceTemplate
): Promise<void> {
  if (template.organization.kind === "list") {
    const [list] = await database
      .select({ archivedAt: taskLists.archivedAt, id: taskLists.id })
      .from(taskLists)
      .where(and(eq(taskLists.ownerId, ownerId), eq(taskLists.id, template.organization.listId)))
      .limit(1);
    const retainedArchivedList =
      previousTemplate?.organization.kind === "list" &&
      previousTemplate.organization.listId === template.organization.listId;
    if (!list || (list.archivedAt !== null && !retainedArchivedList)) {
      throw new AdvancedEntityConflictError("The recurrence template List is unavailable.");
    }
  }

  if (template.labelIds.length > 0) {
    const labels = await database
      .select({ archivedAt: taskLabels.archivedAt, id: taskLabels.id })
      .from(taskLabels)
      .where(and(eq(taskLabels.ownerId, ownerId), inArray(taskLabels.id, template.labelIds)));
    const retainedLabelIds = new Set(previousTemplate?.labelIds ?? []);
    if (
      labels.length !== template.labelIds.length ||
      labels.some((label) => label.archivedAt !== null && !retainedLabelIds.has(label.id))
    ) {
      throw new AdvancedEntityConflictError("The recurrence template contains unavailable labels.");
    }
  }
}

export function createTaskRecurrenceRepository<
  TQueryResult extends PgQueryResultHKT = PgQueryResultHKT
>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  async function view(
    recurrenceDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    series: TaskRecurrenceSeries
  ): Promise<TaskRecurrenceSeriesView> {
    const [current, exceptionDates] = await Promise.all([
      currentOccurrence(recurrenceDatabase, ownerId, series.id),
      recurrenceExceptionDates(recurrenceDatabase, ownerId, series.id)
    ]);
    return {
      ...series,
      currentOccurrence: current,
      exceptionDates
    };
  }

  async function taskVersionsOf(
    recurrenceDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    candidates: readonly (string | null | undefined)[]
  ): Promise<Record<string, number>> {
    const taskIds = [...new Set(candidates.filter((id): id is string => Boolean(id)))];
    if (taskIds.length === 0) return {};
    const rows = await recurrenceDatabase
      .select({ id: tasks.id, version: tasks.version })
      .from(tasks)
      .where(and(eq(tasks.ownerId, ownerId), inArray(tasks.id, taskIds)));
    return Object.fromEntries(
      rows.flatMap(({ id, version }) => (version === null ? [] : [[id, version] as const]))
    );
  }

  return {
    async list(
      ownerId: string,
      options: { status?: TaskRecurrenceSeries["status"] } = {}
    ): Promise<TaskRecurrenceSeriesView[]> {
      const series = await database
        .select()
        .from(taskRecurrenceSeries)
        .where(
          and(
            eq(taskRecurrenceSeries.ownerId, ownerId),
            options.status ? eq(taskRecurrenceSeries.status, options.status) : undefined
          )
        )
        .orderBy(asc(taskRecurrenceSeries.createdAt), asc(taskRecurrenceSeries.id));
      return Promise.all(series.map((record) => view(database, ownerId, record)));
    },

    async getById(ownerId: string, seriesId: string): Promise<TaskRecurrenceSeriesView | null> {
      const [series] = await database
        .select()
        .from(taskRecurrenceSeries)
        .where(
          and(eq(taskRecurrenceSeries.ownerId, ownerId), eq(taskRecurrenceSeries.id, seriesId))
        )
        .limit(1);
      return series ? view(database, ownerId, series) : null;
    },

    async getByTask(ownerId: string, taskId: string): Promise<TaskRecurrenceSeriesView | null> {
      const [occurrence] = await database
        .select({ seriesId: taskRecurrenceOccurrences.seriesId })
        .from(taskRecurrenceOccurrences)
        .where(
          and(
            eq(taskRecurrenceOccurrences.ownerId, ownerId),
            eq(taskRecurrenceOccurrences.taskId, taskId)
          )
        )
        .limit(1);
      if (!occurrence) return null;
      const series = await requireSeries(database, ownerId, occurrence.seriesId);
      return view(database, ownerId, series);
    },

    async listExceptionDates(ownerId: string, seriesId: string): Promise<string[]> {
      return recurrenceExceptionDates(database, ownerId, seriesId);
    },

    async getOccurrenceByTask(
      ownerId: string,
      taskId: string
    ): Promise<TaskRecurrenceOccurrence | null> {
      const [occurrence] = await database
        .select()
        .from(taskRecurrenceOccurrences)
        .where(
          and(
            eq(taskRecurrenceOccurrences.ownerId, ownerId),
            eq(taskRecurrenceOccurrences.taskId, taskId)
          )
        )
        .limit(1);
      return occurrence ?? null;
    },

    async getOccurrencesByTasks(
      ownerId: string,
      taskIds: readonly string[]
    ): Promise<TaskRecurrenceOccurrence[]> {
      const uniqueTaskIds = [...new Set(taskIds)];
      if (uniqueTaskIds.length === 0) return [];
      return database
        .select()
        .from(taskRecurrenceOccurrences)
        .where(
          and(
            eq(taskRecurrenceOccurrences.ownerId, ownerId),
            inArray(taskRecurrenceOccurrences.taskId, uniqueTaskIds)
          )
        );
    },

    async getStatusesByTasks(
      ownerId: string,
      taskIds: readonly string[]
    ): Promise<TaskRecurrenceStatusByTask[]> {
      const uniqueTaskIds = [...new Set(taskIds)];
      if (uniqueTaskIds.length === 0) return [];
      const rows = await database
        .select({
          taskId: taskRecurrenceOccurrences.taskId,
          status: taskRecurrenceSeries.status
        })
        .from(taskRecurrenceOccurrences)
        .innerJoin(
          taskRecurrenceSeries,
          and(
            eq(taskRecurrenceSeries.ownerId, taskRecurrenceOccurrences.ownerId),
            eq(taskRecurrenceSeries.id, taskRecurrenceOccurrences.seriesId)
          )
        )
        .where(
          and(
            eq(taskRecurrenceOccurrences.ownerId, ownerId),
            eq(taskRecurrenceSeries.ownerId, ownerId),
            inArray(taskRecurrenceOccurrences.taskId, uniqueTaskIds),
            inArray(taskRecurrenceSeries.status, ["active", "paused"])
          )
        );

      return rows.flatMap((row) =>
        row.status === "active" || row.status === "paused"
          ? [{ taskId: row.taskId, status: row.status }]
          : []
      );
    },

    async getPreviewSourcesByTasks(
      ownerId: string,
      taskIds: readonly string[]
    ): Promise<TaskRecurrencePreviewSourceByTask[]> {
      const uniqueTaskIds = [...new Set(taskIds)];
      if (uniqueTaskIds.length === 0) return [];
      const rows = await database
        .select({
          taskId: taskRecurrenceOccurrences.taskId,
          seriesId: taskRecurrenceSeries.id,
          status: taskRecurrenceSeries.status,
          timezone: taskRecurrenceSeries.timezone,
          anchorKind: taskRecurrenceSeries.anchorKind,
          rule: taskRecurrenceSeries.rule,
          template: taskRecurrenceSeries.template,
          occurrenceId: taskRecurrenceOccurrences.taskId,
          sequence: taskRecurrenceOccurrences.sequence,
          anchorDate: taskRecurrenceOccurrences.anchorDate
        })
        .from(taskRecurrenceOccurrences)
        .innerJoin(
          taskRecurrenceSeries,
          and(
            eq(taskRecurrenceSeries.ownerId, taskRecurrenceOccurrences.ownerId),
            eq(taskRecurrenceSeries.id, taskRecurrenceOccurrences.seriesId)
          )
        )
        .where(
          and(
            eq(taskRecurrenceOccurrences.ownerId, ownerId),
            eq(taskRecurrenceOccurrences.status, "active"),
            eq(taskRecurrenceSeries.ownerId, ownerId),
            inArray(taskRecurrenceOccurrences.taskId, uniqueTaskIds),
            inArray(taskRecurrenceSeries.status, ["active", "paused"])
          )
        );

      const seriesIds = [...new Set(rows.map(({ seriesId }) => seriesId))];
      const exceptionRows =
        seriesIds.length === 0
          ? []
          : await database
              .select({
                seriesId: taskRecurrenceExceptions.seriesId,
                exceptionDate: taskRecurrenceExceptions.exceptionDate
              })
              .from(taskRecurrenceExceptions)
              .where(
                and(
                  eq(taskRecurrenceExceptions.ownerId, ownerId),
                  inArray(taskRecurrenceExceptions.seriesId, seriesIds)
                )
              )
              .orderBy(
                asc(taskRecurrenceExceptions.seriesId),
                asc(taskRecurrenceExceptions.exceptionDate)
              );
      const exceptionDatesBySeries = new Map<string, string[]>();
      for (const { seriesId, exceptionDate } of exceptionRows) {
        const dates = exceptionDatesBySeries.get(seriesId) ?? [];
        dates.push(exceptionDate);
        exceptionDatesBySeries.set(seriesId, dates);
      }

      return rows.flatMap((row) =>
        row.status === "active" || row.status === "paused"
          ? [
              {
                taskId: row.taskId,
                status: row.status,
                timezone: row.timezone,
                anchorKind: row.anchorKind,
                rule: row.rule,
                template: row.template,
                exceptionDates: exceptionDatesBySeries.get(row.seriesId) ?? [],
                currentOccurrence: {
                  id: row.occurrenceId,
                  sequence: row.sequence,
                  anchorDate: row.anchorDate
                }
              }
            ]
          : []
      );
    },

    async setPreviewVisibility(
      ownerId: string,
      input: {
        seriesId: string;
        taskId: string;
        date: string;
        visible: boolean;
        expectedVersion: number;
      }
    ): Promise<TaskRecurrenceSeriesView> {
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const series = await requireSeries(transaction, ownerId, input.seriesId, true);
        if (series.version !== input.expectedVersion) {
          throw new AdvancedEntityVersionConflictError(
            "recurrence series",
            input.expectedVersion,
            series.version
          );
        }
        const current = await currentOccurrence(transaction, ownerId, input.seriesId, true);
        if (
          series.status !== "active" ||
          series.anchorKind !== "planned_date" ||
          !current ||
          current.taskId !== input.taskId
        ) {
          throw new AdvancedEntityConflictError(
            "The planned repeat is no longer available for this date."
          );
        }

        if (input.visible) {
          const [restored] = await transaction
            .delete(taskRecurrenceExceptions)
            .where(
              and(
                eq(taskRecurrenceExceptions.ownerId, ownerId),
                eq(taskRecurrenceExceptions.seriesId, input.seriesId),
                eq(taskRecurrenceExceptions.exceptionDate, input.date)
              )
            )
            .returning({ exceptionDate: taskRecurrenceExceptions.exceptionDate });
          if (!restored) {
            throw new AdvancedEntityConflictError("The planned repeat date is already visible.");
          }
        } else {
          const [exceptionCount] = await transaction
            .select({ value: count() })
            .from(taskRecurrenceExceptions)
            .where(
              and(
                eq(taskRecurrenceExceptions.ownerId, ownerId),
                eq(taskRecurrenceExceptions.seriesId, input.seriesId)
              )
            );
          if (Number(exceptionCount?.value ?? 0) >= MAX_RECURRENCE_EXCEPTIONS) {
            throw new AdvancedEntityConflictError(
              "This repeating task has too many future date exceptions."
            );
          }
          await transaction.insert(taskRecurrenceExceptions).values({
            ownerId,
            seriesId: input.seriesId,
            exceptionDate: input.date
          });
        }

        const now = new Date();
        const [updated] = await transaction
          .update(taskRecurrenceSeries)
          .set({
            version: sql`${taskRecurrenceSeries.version} + 1`,
            updatedAt: now
          })
          .where(
            and(
              eq(taskRecurrenceSeries.ownerId, ownerId),
              eq(taskRecurrenceSeries.id, input.seriesId),
              eq(taskRecurrenceSeries.version, input.expectedVersion)
            )
          )
          .returning();
        if (!updated) {
          throw new AdvancedEntityConflictError("The recurrence series changed during update.");
        }
        await bumpOwnedTaskVersion(transaction, ownerId, current.taskId);
        return view(transaction, ownerId, updated);
      });
    },

    async create(
      ownerId: string,
      inputValue: CreateRecurrenceSeriesInput,
      materialize?: (transaction: TaskRepositoryDatabase<TQueryResult>) => Promise<void>,
      /** Receives the occurrence task's committed version, inside the transaction. */
      onTaskVersions?: (taskVersions: Record<string, number>) => void
    ): Promise<TaskRecurrenceSeriesView> {
      const input = createRecurrenceSeriesInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        await assertOwnedTemplateReferences(transaction, ownerId, input.template);
        if (materialize) await materialize(transaction);
        await requireOwnedTask(transaction, ownerId, input.occurrence.taskId, {
          activeOnly: true,
          forUpdate: true
        });
        const [series] = await transaction
          .insert(taskRecurrenceSeries)
          .values({
            id: input.id,
            ownerId,
            status: input.status,
            timezone: input.timezone,
            anchorKind: input.anchorKind,
            rule: input.rule,
            template: input.template,
            version: 1
          })
          .returning();
        if (!series) {
          throw new AdvancedEntityConflictError("The recurrence series could not be created.");
        }
        await transaction.insert(taskRecurrenceOccurrences).values({
          taskId: input.occurrence.taskId,
          ownerId,
          seriesId: input.id,
          sequence: input.occurrence.sequence,
          anchorDate: input.occurrence.anchorDate,
          status: "active",
          version: 1
        });
        const taskVersion = await bumpOwnedTaskVersion(
          transaction,
          ownerId,
          input.occurrence.taskId
        );
        onTaskVersions?.({ [input.occurrence.taskId]: taskVersion });
        return view(transaction, ownerId, series);
      });
    },

    async persistTransition(
      ownerId: string,
      seriesId: string,
      inputValue:
        PersistRecurrenceTransitionInput | PersistRecurrenceTransitionResolver<TQueryResult>,
      applyEffects?: (transaction: TaskRepositoryDatabase<TQueryResult>) => Promise<void>,
      /**
       * Receives, inside the transaction and after every write, the version of each task the
       * transition involves: the occurrence before and after it, and the task whose metadata
       * it changed.
       */
      onTaskVersions?: (taskVersions: Record<string, number>) => void
    ): Promise<TaskRecurrenceSeriesView> {
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const series = await requireSeries(transaction, ownerId, seriesId, true);
        const current = await currentOccurrence(transaction, ownerId, seriesId, true);
        const exceptionDates = await recurrenceExceptionDates(transaction, ownerId, seriesId);
        const resolvedInput =
          typeof inputValue === "function"
            ? await inputValue(transaction, {
                ...series,
                currentOccurrence: current,
                exceptionDates
              })
            : inputValue;
        const input = persistRecurrenceTransitionInputSchema.parse(resolvedInput);
        if (series.version !== input.expectedVersion) {
          throw new AdvancedEntityVersionConflictError(
            "recurrence series",
            input.expectedVersion,
            series.version
          );
        }
        await assertOwnedTemplateReferences(transaction, ownerId, input.template, series.template);
        const now = new Date();
        const metadataTaskId =
          input.occurrence.kind === "preserve"
            ? series.status === input.status
              ? null
              : current?.taskId
            : input.occurrence.kind === "close" || input.occurrence.kind === "detach"
              ? current?.taskId
              : input.occurrence.kind === "reattach"
                ? input.occurrence.occurrence.taskId
                : input.occurrence.kind === "reopen_completed"
                  ? null
                  : input.occurrence.previous.taskId;

        if (input.occurrence.kind === "preserve") {
          if (input.status !== "stopped" && !current) {
            throw new AdvancedEntityConflictError(
              "An active or paused series requires a current occurrence."
            );
          }
          if (input.status === "stopped" && current) {
            throw new AdvancedEntityConflictError(
              "Stopping recurrence requires detaching the current occurrence."
            );
          }
        } else if (input.occurrence.kind === "close") {
          if (!current || current.taskId !== input.occurrence.taskId) {
            throw new AdvancedEntityConflictError(
              "The recurrence occurrence is no longer current."
            );
          }
          if (
            (input.occurrence.next === null && input.status !== "stopped") ||
            (input.occurrence.next !== null && input.status !== "active")
          ) {
            throw new AdvancedEntityConflictError(
              "The recurrence status does not match its next occurrence."
            );
          }
          await transaction
            .update(taskRecurrenceOccurrences)
            .set({
              ...(input.occurrence.anchorDate ? { anchorDate: input.occurrence.anchorDate } : {}),
              status: input.occurrence.status,
              version: sql`${taskRecurrenceOccurrences.version} + 1`,
              closedAt: now,
              updatedAt: now
            })
            .where(
              and(
                eq(taskRecurrenceOccurrences.ownerId, ownerId),
                eq(taskRecurrenceOccurrences.seriesId, seriesId),
                eq(taskRecurrenceOccurrences.taskId, current.taskId),
                eq(taskRecurrenceOccurrences.status, "active"),
                eq(taskRecurrenceOccurrences.version, current.version)
              )
            );
        } else if (input.occurrence.kind === "detach") {
          if (!current || current.taskId !== input.occurrence.taskId) {
            throw new AdvancedEntityConflictError(
              "The recurrence occurrence is no longer current."
            );
          }
          if (input.status !== "stopped") {
            throw new AdvancedEntityConflictError(
              "Detaching the current occurrence must stop the recurrence series."
            );
          }
          await transaction
            .update(taskRecurrenceOccurrences)
            .set({
              status: "detached",
              version: sql`${taskRecurrenceOccurrences.version} + 1`,
              closedAt: now,
              updatedAt: now
            })
            .where(
              and(
                eq(taskRecurrenceOccurrences.ownerId, ownerId),
                eq(taskRecurrenceOccurrences.seriesId, seriesId),
                eq(taskRecurrenceOccurrences.taskId, current.taskId),
                eq(taskRecurrenceOccurrences.status, "active"),
                eq(taskRecurrenceOccurrences.version, current.version)
              )
            );
        } else {
          const previous =
            input.occurrence.kind === "reattach"
              ? input.occurrence.occurrence
              : input.occurrence.previous;
          const invalidCompletedReopen =
            input.occurrence.kind === "reopen_completed" &&
            ((series.status !== "active" && series.status !== "paused") ||
              input.status !== series.status ||
              !current ||
              current.taskId !== input.occurrence.generatedTaskId ||
              previous.sequence + 1 !== current.sequence);
          if (
            (input.occurrence.kind !== "reopen_completed" && input.status !== "active") ||
            (input.occurrence.kind === "reattach" && current) ||
            (input.occurrence.kind === "undo_close" &&
              ((input.occurrence.generatedTaskId === null && current) ||
                (input.occurrence.generatedTaskId !== null &&
                  current?.taskId !== input.occurrence.generatedTaskId))) ||
            invalidCompletedReopen
          ) {
            throw new AdvancedEntityConflictError(
              "The recurrence occurrence cannot be restored from its current state."
            );
          }
          const expectedPreviousStatus =
            input.occurrence.kind === "reattach"
              ? "detached"
              : input.occurrence.kind === "reopen_completed"
                ? "completed"
                : "skipped";
          const [previousRow] = await transaction
            .select()
            .from(taskRecurrenceOccurrences)
            .where(
              and(
                eq(taskRecurrenceOccurrences.ownerId, ownerId),
                eq(taskRecurrenceOccurrences.seriesId, seriesId),
                eq(taskRecurrenceOccurrences.taskId, previous.taskId),
                eq(taskRecurrenceOccurrences.sequence, previous.sequence),
                eq(taskRecurrenceOccurrences.anchorDate, previous.anchorDate),
                eq(taskRecurrenceOccurrences.status, expectedPreviousStatus)
              )
            )
            .for("update")
            .limit(1);
          if (!previousRow) {
            throw new AdvancedEntityConflictError(
              "The previous recurrence occurrence is no longer restorable."
            );
          }
          if (
            input.occurrence.kind === "undo_close" &&
            input.occurrence.generatedTaskId !== null &&
            current
          ) {
            await transaction
              .update(taskRecurrenceOccurrences)
              .set({
                status: "detached",
                version: sql`${taskRecurrenceOccurrences.version} + 1`,
                closedAt: now,
                updatedAt: now
              })
              .where(
                and(
                  eq(taskRecurrenceOccurrences.ownerId, ownerId),
                  eq(taskRecurrenceOccurrences.seriesId, seriesId),
                  eq(taskRecurrenceOccurrences.taskId, current.taskId),
                  eq(taskRecurrenceOccurrences.status, "active"),
                  eq(taskRecurrenceOccurrences.version, current.version)
                )
              );
          } else if (input.occurrence.kind === "reopen_completed" && current) {
            const [removed] = await transaction
              .delete(taskRecurrenceOccurrences)
              .where(
                and(
                  eq(taskRecurrenceOccurrences.ownerId, ownerId),
                  eq(taskRecurrenceOccurrences.seriesId, seriesId),
                  eq(taskRecurrenceOccurrences.taskId, current.taskId),
                  eq(taskRecurrenceOccurrences.status, "active"),
                  eq(taskRecurrenceOccurrences.version, current.version)
                )
              )
              .returning({ taskId: taskRecurrenceOccurrences.taskId });
            if (!removed) {
              throw new AdvancedEntityConflictError(
                "The generated recurrence occurrence changed during reopening."
              );
            }
          }
        }

        if (applyEffects) await applyEffects(transaction);

        if (input.occurrence.kind === "close" && input.occurrence.next) {
          if (input.occurrence.next.sequence !== current!.sequence + 1) {
            throw new AdvancedEntityConflictError(
              "The next recurrence sequence was not contiguous."
            );
          }
          await requireOwnedTask(transaction, ownerId, input.occurrence.next.taskId, {
            activeOnly: true,
            forUpdate: true
          });
          await transaction.insert(taskRecurrenceOccurrences).values({
            taskId: input.occurrence.next.taskId,
            ownerId,
            seriesId,
            sequence: input.occurrence.next.sequence,
            anchorDate: input.occurrence.next.anchorDate,
            status: "active",
            version: 1
          });
        } else if (
          input.occurrence.kind === "reattach" ||
          input.occurrence.kind === "undo_close" ||
          input.occurrence.kind === "reopen_completed"
        ) {
          const previous =
            input.occurrence.kind === "reattach"
              ? input.occurrence.occurrence
              : input.occurrence.previous;
          await requireOwnedTask(transaction, ownerId, previous.taskId, {
            activeOnly: true,
            forUpdate: true
          });
          const [restored] = await transaction
            .update(taskRecurrenceOccurrences)
            .set({
              status: "active",
              version: sql`${taskRecurrenceOccurrences.version} + 1`,
              closedAt: null,
              updatedAt: now
            })
            .where(
              and(
                eq(taskRecurrenceOccurrences.ownerId, ownerId),
                eq(taskRecurrenceOccurrences.seriesId, seriesId),
                eq(taskRecurrenceOccurrences.taskId, previous.taskId),
                eq(taskRecurrenceOccurrences.sequence, previous.sequence),
                eq(taskRecurrenceOccurrences.anchorDate, previous.anchorDate),
                eq(
                  taskRecurrenceOccurrences.status,
                  input.occurrence.kind === "reattach"
                    ? "detached"
                    : input.occurrence.kind === "reopen_completed"
                      ? "completed"
                      : "skipped"
                )
              )
            )
            .returning({ taskId: taskRecurrenceOccurrences.taskId });
          if (!restored) {
            throw new AdvancedEntityConflictError(
              "The previous recurrence occurrence changed during restoration."
            );
          }
        }

        const [updated] = await transaction
          .update(taskRecurrenceSeries)
          .set({
            status: input.status,
            timezone: input.timezone,
            anchorKind: input.anchorKind,
            rule: input.rule,
            template: input.template,
            version: sql`${taskRecurrenceSeries.version} + 1`,
            updatedAt: now
          })
          .where(
            and(
              eq(taskRecurrenceSeries.ownerId, ownerId),
              eq(taskRecurrenceSeries.id, seriesId),
              eq(taskRecurrenceSeries.version, input.expectedVersion)
            )
          )
          .returning();
        if (!updated) {
          throw new AdvancedEntityConflictError("The recurrence series changed during transition.");
        }
        if (metadataTaskId) {
          await bumpOwnedTaskVersion(transaction, ownerId, metadataTaskId, undefined, {
            activeOnly: false
          });
        }
        const next = await view(transaction, ownerId, updated);
        if (onTaskVersions) {
          const taskIds = [current?.taskId, metadataTaskId, next.currentOccurrence?.taskId];
          onTaskVersions(await taskVersionsOf(transaction, ownerId, taskIds));
        }
        return next;
      });
    }
  };
}

export type TaskRecurrenceRepository = ReturnType<typeof createTaskRecurrenceRepository>;
