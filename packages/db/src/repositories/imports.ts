import { and, asc, eq, inArray, lte } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import {
  advancedEntityVersionSchema,
  advancedIdempotencyKeySchema,
  beginImportAttemptInputSchema,
  importCommitProvenanceSchema,
  importRollbackResultSchema,
  stageImportBatchInputSchema,
  type BeginImportAttemptInput,
  type ImportCommitProvenance,
  type ImportRollbackResult,
  type StageImportBatchInput
} from "../advanced-task-inputs";
import { getDb } from "../client";
import {
  taskImportBatches,
  taskImportCreatedEntities,
  taskImportRows,
  taskImportTasks,
  taskLabels,
  taskLists,
  tasks,
  type TaskImportBatch,
  type TaskImportCreatedEntity,
  type TaskImportRow,
  type TaskImportTask
} from "../schema";
import {
  AdvancedEntityConflictError,
  AdvancedEntityNotFoundError,
  AdvancedEntityVersionConflictError
} from "./advanced-task-helpers";
import { lockTaskOwner, runTaskTransaction, type TaskRepositoryDatabase } from "./task-helpers";

const completeImportAttemptInputSchema = z
  .object({
    expectedVersion: advancedEntityVersionSchema,
    idempotencyKey: advancedIdempotencyKeySchema
  })
  .strict();

const completeImportRollbackInputSchema = z
  .object({
    expectedVersion: advancedEntityVersionSchema,
    idempotencyKey: advancedIdempotencyKeySchema
  })
  .strict();

export type TaskImportBatchView = {
  batch: TaskImportBatch;
  rows: TaskImportRow[];
  importedTasks: TaskImportTask[];
  createdEntities: TaskImportCreatedEntity[];
};

export type PurgeExpiredImportPreviewsOptions = {
  limit?: number;
  now?: Date;
};

export type PurgeExpiredOwnerImportPreviewsOptions = PurgeExpiredImportPreviewsOptions & {
  batchId?: string;
};

export type PurgeExpiredImportPreviewsSummary = {
  purged: number;
  hasMore: boolean;
};

async function requireBatch<TQueryResult extends PgQueryResultHKT>(
  database: TaskRepositoryDatabase<TQueryResult>,
  ownerId: string,
  batchId: string,
  lock = false
): Promise<TaskImportBatch> {
  let query = database
    .select()
    .from(taskImportBatches)
    .where(and(eq(taskImportBatches.ownerId, ownerId), eq(taskImportBatches.id, batchId)));
  if (lock) query = query.for("update") as typeof query;
  const [batch] = await query.limit(1);
  if (!batch) throw new AdvancedEntityNotFoundError("import batch");
  return batch;
}

function requireBatchVersion(batch: TaskImportBatch, expectedVersion: number): void {
  if (batch.version !== expectedVersion) {
    throw new AdvancedEntityVersionConflictError("import batch", expectedVersion, batch.version);
  }
}

export function createTaskImportRepository<
  TQueryResult extends PgQueryResultHKT = PgQueryResultHKT
>(
  database: TaskRepositoryDatabase<TQueryResult> = getDb() as unknown as TaskRepositoryDatabase<TQueryResult>
) {
  async function getView(
    importDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    batch: TaskImportBatch
  ): Promise<TaskImportBatchView> {
    const [rows, importedTasks, createdEntities] = await Promise.all([
      importDatabase
        .select()
        .from(taskImportRows)
        .where(and(eq(taskImportRows.ownerId, ownerId), eq(taskImportRows.batchId, batch.id)))
        .orderBy(asc(taskImportRows.sourceRow), asc(taskImportRows.id)),
      importDatabase
        .select()
        .from(taskImportTasks)
        .where(and(eq(taskImportTasks.ownerId, ownerId), eq(taskImportTasks.batchId, batch.id)))
        .orderBy(asc(taskImportTasks.sourceRow), asc(taskImportTasks.taskId)),
      importDatabase
        .select()
        .from(taskImportCreatedEntities)
        .where(
          and(
            eq(taskImportCreatedEntities.ownerId, ownerId),
            eq(taskImportCreatedEntities.batchId, batch.id)
          )
        )
        .orderBy(asc(taskImportCreatedEntities.entityKind), asc(taskImportCreatedEntities.entityId))
    ]);
    return { batch, rows, importedTasks, createdEntities };
  }

  async function validateCommitProvenance(
    importDatabase: TaskRepositoryDatabase<TQueryResult>,
    ownerId: string,
    batch: TaskImportBatch,
    provenance: ImportCommitProvenance
  ): Promise<void> {
    if (provenance.tasks.length !== batch.taskCount) {
      throw new AdvancedEntityConflictError(
        "The committed task count does not match the import preview."
      );
    }
    const validRows = await importDatabase
      .select({ sourceRow: taskImportRows.sourceRow })
      .from(taskImportRows)
      .where(
        and(
          eq(taskImportRows.ownerId, ownerId),
          eq(taskImportRows.batchId, batch.id),
          eq(taskImportRows.status, "valid")
        )
      );
    const validSourceRows = new Set(validRows.map(({ sourceRow }) => sourceRow));
    if (provenance.tasks.some(({ sourceRow }) => !validSourceRows.has(sourceRow))) {
      throw new AdvancedEntityConflictError(
        "Import provenance referenced a row outside the validated preview."
      );
    }

    const taskIds = provenance.tasks.map(({ taskId }) => taskId);
    const ownedTasks =
      taskIds.length === 0
        ? []
        : await importDatabase
            .select({ id: tasks.id })
            .from(tasks)
            .where(and(eq(tasks.ownerId, ownerId), inArray(tasks.id, taskIds)));
    if (ownedTasks.length !== taskIds.length) {
      throw new AdvancedEntityConflictError(
        "Import provenance referenced a task outside the owner."
      );
    }

    const listIds = provenance.createdEntities
      .filter(({ kind }) => kind === "list")
      .map(({ id }) => id);
    const labelIds = provenance.createdEntities
      .filter(({ kind }) => kind === "label")
      .map(({ id }) => id);
    const [ownedLists, ownedLabels] = await Promise.all([
      listIds.length === 0
        ? Promise.resolve([])
        : importDatabase
            .select({ id: taskLists.id })
            .from(taskLists)
            .where(and(eq(taskLists.ownerId, ownerId), inArray(taskLists.id, listIds))),
      labelIds.length === 0
        ? Promise.resolve([])
        : importDatabase
            .select({ id: taskLabels.id })
            .from(taskLabels)
            .where(and(eq(taskLabels.ownerId, ownerId), inArray(taskLabels.id, labelIds)))
    ]);
    if (ownedLists.length !== listIds.length || ownedLabels.length !== labelIds.length) {
      throw new AdvancedEntityConflictError(
        "Import provenance referenced a created entity outside the owner."
      );
    }
  }

  async function purgeExpiredPreviewsInScope(
    ownerId: string | null,
    options: PurgeExpiredOwnerImportPreviewsOptions = {}
  ): Promise<PurgeExpiredImportPreviewsSummary> {
    const limit = z
      .number()
      .int()
      .min(1)
      .max(500)
      .parse(options.limit ?? 100);
    const now = z.date().parse(options.now ?? new Date());
    const batchId = options.batchId === undefined ? undefined : z.uuid().parse(options.batchId);

    return runTaskTransaction(database, async (transaction) => {
      const candidateQuery = transaction
        .select({
          id: taskImportBatches.id,
          ownerId: taskImportBatches.ownerId,
          version: taskImportBatches.version
        })
        .from(taskImportBatches)
        .where(
          and(
            ownerId === null ? undefined : eq(taskImportBatches.ownerId, ownerId),
            batchId === undefined ? undefined : eq(taskImportBatches.id, batchId),
            eq(taskImportBatches.status, "preview_ready"),
            lte(taskImportBatches.expiresAt, now)
          )
        )
        .orderBy(
          asc(taskImportBatches.expiresAt),
          asc(taskImportBatches.ownerId),
          asc(taskImportBatches.id)
        )
        .limit(limit + 1);
      const candidates =
        batchId === undefined
          ? await candidateQuery.for("update", { skipLocked: true })
          : await candidateQuery.for("update");
      const selected = candidates.slice(0, limit);

      for (const candidate of selected) {
        await transaction
          .delete(taskImportRows)
          .where(
            and(
              eq(taskImportRows.ownerId, candidate.ownerId),
              eq(taskImportRows.batchId, candidate.id)
            )
          );
        const [updated] = await transaction
          .update(taskImportBatches)
          .set({
            status: "cancelled",
            cancelledAt: now,
            stagingPurgedAt: now,
            version: candidate.version + 1,
            updatedAt: now
          })
          .where(
            and(
              eq(taskImportBatches.ownerId, candidate.ownerId),
              eq(taskImportBatches.id, candidate.id),
              eq(taskImportBatches.version, candidate.version),
              eq(taskImportBatches.status, "preview_ready"),
              lte(taskImportBatches.expiresAt, now)
            )
          )
          .returning({ id: taskImportBatches.id });
        if (!updated) {
          throw new AdvancedEntityConflictError("The import batch changed during expiry cleanup.");
        }
      }

      return {
        purged: selected.length,
        hasMore: candidates.length > limit
      };
    });
  }

  return {
    async getById(ownerId: string, batchId: string): Promise<TaskImportBatchView | null> {
      const [batch] = await database
        .select()
        .from(taskImportBatches)
        .where(and(eq(taskImportBatches.ownerId, ownerId), eq(taskImportBatches.id, batchId)))
        .limit(1);
      return batch ? getView(database, ownerId, batch) : null;
    },

    async stagePreview(
      ownerId: string,
      inputValue: StageImportBatchInput,
      now = new Date()
    ): Promise<{ batch: TaskImportBatchView; replayed: boolean }> {
      const input = stageImportBatchInputSchema.parse(inputValue);
      const parsedNow = z.date().parse(now);
      const maximumExpiry = parsedNow.getTime() + 24 * 60 * 60 * 1000;
      if (
        input.expiresAt.getTime() <= parsedNow.getTime() ||
        input.expiresAt.getTime() > maximumExpiry
      ) {
        throw new AdvancedEntityConflictError(
          "Import staging must expire within the next 24 hours."
        );
      }
      if (
        input.rows.filter(({ status }) => status === "valid").length !== input.taskCount ||
        input.rows.filter(({ status }) => status === "invalid").length !== input.blockingErrorCount
      ) {
        throw new AdvancedEntityConflictError(
          "Import row totals do not match the validated preview."
        );
      }

      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const [existing] = await transaction
          .select()
          .from(taskImportBatches)
          .where(
            and(
              eq(taskImportBatches.ownerId, ownerId),
              eq(taskImportBatches.source, input.source),
              eq(taskImportBatches.sourceFingerprint, input.sourceFingerprint),
              eq(taskImportBatches.mappingVersion, input.mappingVersion)
            )
          )
          .for("update")
          .limit(1);
        if (existing) {
          if (
            existing.id !== input.id ||
            existing.previewFingerprint !== input.previewFingerprint
          ) {
            throw new AdvancedEntityConflictError(
              "This import source was already staged with different preview data."
            );
          }
          if (existing.status !== "preview_ready" || existing.stagingPurgedAt !== null) {
            throw new AdvancedEntityConflictError(
              "This import source no longer has an active preview."
            );
          }
          const existingView = await getView(transaction, ownerId, existing);
          if (existingView.rows.length !== input.rows.length) {
            throw new AdvancedEntityConflictError(
              "The staged import preview is no longer available."
            );
          }
          return {
            batch: existingView,
            replayed: true
          };
        }

        const [created] = await transaction
          .insert(taskImportBatches)
          .values({
            id: input.id,
            ownerId,
            source: input.source,
            sourceFingerprint: input.sourceFingerprint,
            mappingVersion: input.mappingVersion,
            timezone: input.timezone,
            previewVersion: input.previewVersion,
            previewFingerprint: input.previewFingerprint,
            taskCount: input.taskCount,
            blockingErrorCount: input.blockingErrorCount,
            status: "preview_ready",
            version: 1,
            expiresAt: input.expiresAt,
            createdAt: parsedNow,
            updatedAt: parsedNow
          })
          .returning();
        if (!created) {
          throw new AdvancedEntityConflictError("The import preview could not be staged.");
        }
        for (let offset = 0; offset < input.rows.length; offset += 500) {
          await transaction.insert(taskImportRows).values(
            input.rows.slice(offset, offset + 500).map((row) => ({
              ownerId,
              batchId: input.id,
              sourceRow: row.sourceRow,
              sourceId: row.sourceId,
              status: row.status,
              payload: row.payload,
              version: 1
            }))
          );
        }
        return {
          batch: await getView(transaction, ownerId, created),
          replayed: false
        };
      });
    },

    async beginCommit(
      ownerId: string,
      batchId: string,
      inputValue: BeginImportAttemptInput,
      now = new Date()
    ): Promise<{ batch: TaskImportBatchView; replayed: boolean }> {
      const input = beginImportAttemptInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireBatch(transaction, ownerId, batchId, true);
        if (
          (current.status === "committing" || current.status === "committed") &&
          current.commitIdempotencyKey === input.idempotencyKey &&
          current.commitFingerprint === input.fingerprint
        ) {
          return {
            batch: await getView(transaction, ownerId, current),
            replayed: true
          };
        }
        requireBatchVersion(current, input.expectedVersion);
        if (current.status !== "preview_ready") {
          throw new AdvancedEntityConflictError("The import batch cannot begin commit.");
        }
        if (current.blockingErrorCount > 0) {
          throw new AdvancedEntityConflictError(
            "Blocking import errors must be resolved before commit."
          );
        }
        if (current.expiresAt.getTime() <= now.getTime()) {
          throw new AdvancedEntityConflictError("The import preview has expired.");
        }
        if (
          current.commitIdempotencyKey !== null &&
          (current.commitIdempotencyKey !== input.idempotencyKey ||
            current.commitFingerprint !== input.fingerprint)
        ) {
          throw new AdvancedEntityConflictError("The import commit key was already used.");
        }
        const [updated] = await transaction
          .update(taskImportBatches)
          .set({
            status: "committing",
            commitIdempotencyKey: input.idempotencyKey,
            commitFingerprint: input.fingerprint,
            version: current.version + 1,
            updatedAt: now
          })
          .where(
            and(
              eq(taskImportBatches.ownerId, ownerId),
              eq(taskImportBatches.id, batchId),
              eq(taskImportBatches.version, input.expectedVersion)
            )
          )
          .returning();
        if (!updated) {
          throw new AdvancedEntityConflictError("The import batch changed during commit.");
        }
        return {
          batch: await getView(transaction, ownerId, updated),
          replayed: false
        };
      });
    },

    async completeCommit(
      ownerId: string,
      batchId: string,
      inputValue: z.input<typeof completeImportAttemptInputSchema>,
      commit?: (
        transaction: TaskRepositoryDatabase<TQueryResult>
      ) => Promise<ImportCommitProvenance>,
      now = new Date()
    ): Promise<{ batch: TaskImportBatchView; replayed: boolean }> {
      const input = completeImportAttemptInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireBatch(transaction, ownerId, batchId, true);
        if (
          current.status === "committed" &&
          current.commitIdempotencyKey === input.idempotencyKey
        ) {
          return {
            batch: await getView(transaction, ownerId, current),
            replayed: true
          };
        }
        requireBatchVersion(current, input.expectedVersion);
        if (
          current.status !== "committing" ||
          current.commitIdempotencyKey !== input.idempotencyKey
        ) {
          throw new AdvancedEntityConflictError("The import commit attempt is not current.");
        }
        if (!commit) {
          throw new AdvancedEntityConflictError(
            "A fresh import commit requires a transactional commit operation."
          );
        }
        const provenance = importCommitProvenanceSchema.parse(await commit(transaction));
        await validateCommitProvenance(transaction, ownerId, current, provenance);

        if (provenance.tasks.length > 0) {
          await transaction.insert(taskImportTasks).values(
            provenance.tasks.map((task) => ({
              ownerId,
              batchId,
              taskId: task.taskId,
              sourceRow: task.sourceRow,
              initialVersion: task.initialVersion
            }))
          );
        }
        if (provenance.createdEntities.length > 0) {
          await transaction.insert(taskImportCreatedEntities).values(
            provenance.createdEntities.map((entity) => ({
              ownerId,
              batchId,
              entityKind: entity.kind,
              entityId: entity.id
            }))
          );
        }
        await transaction
          .delete(taskImportRows)
          .where(and(eq(taskImportRows.ownerId, ownerId), eq(taskImportRows.batchId, batchId)));
        const [updated] = await transaction
          .update(taskImportBatches)
          .set({
            status: "committed",
            committedAt: now,
            stagingPurgedAt: now,
            version: current.version + 1,
            updatedAt: now
          })
          .where(
            and(
              eq(taskImportBatches.ownerId, ownerId),
              eq(taskImportBatches.id, batchId),
              eq(taskImportBatches.version, input.expectedVersion),
              eq(taskImportBatches.status, "committing")
            )
          )
          .returning();
        if (!updated) {
          throw new AdvancedEntityConflictError("The import batch changed during commit.");
        }
        return {
          batch: await getView(transaction, ownerId, updated),
          replayed: false
        };
      });
    },

    async resetCommit(
      ownerId: string,
      batchId: string,
      expectedVersionValue: number,
      idempotencyKeyValue: string
    ): Promise<TaskImportBatchView> {
      const expectedVersion = advancedEntityVersionSchema.parse(expectedVersionValue);
      const idempotencyKey = advancedIdempotencyKeySchema.parse(idempotencyKeyValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireBatch(transaction, ownerId, batchId, true);
        requireBatchVersion(current, expectedVersion);
        if (current.status !== "committing" || current.commitIdempotencyKey !== idempotencyKey) {
          throw new AdvancedEntityConflictError("The import commit attempt is not current.");
        }
        const [updated] = await transaction
          .update(taskImportBatches)
          .set({
            status: "preview_ready",
            version: current.version + 1,
            updatedAt: new Date()
          })
          .where(
            and(
              eq(taskImportBatches.ownerId, ownerId),
              eq(taskImportBatches.id, batchId),
              eq(taskImportBatches.version, expectedVersion)
            )
          )
          .returning();
        if (!updated) throw new AdvancedEntityConflictError("The import batch changed.");
        return getView(transaction, ownerId, updated);
      });
    },

    async cancelPreview(
      ownerId: string,
      batchId: string,
      expectedVersionValue: number,
      now = new Date()
    ): Promise<TaskImportBatchView> {
      const expectedVersion = advancedEntityVersionSchema.parse(expectedVersionValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireBatch(transaction, ownerId, batchId, true);
        requireBatchVersion(current, expectedVersion);
        if (current.status !== "preview_ready" || current.commitIdempotencyKey !== null) {
          throw new AdvancedEntityConflictError(
            "Only an uncommitted import preview can be cancelled."
          );
        }
        await transaction
          .delete(taskImportRows)
          .where(and(eq(taskImportRows.ownerId, ownerId), eq(taskImportRows.batchId, batchId)));
        const [updated] = await transaction
          .update(taskImportBatches)
          .set({
            status: "cancelled",
            cancelledAt: now,
            stagingPurgedAt: now,
            version: current.version + 1,
            updatedAt: now
          })
          .where(
            and(
              eq(taskImportBatches.ownerId, ownerId),
              eq(taskImportBatches.id, batchId),
              eq(taskImportBatches.version, expectedVersion)
            )
          )
          .returning();
        if (!updated) throw new AdvancedEntityConflictError("The import batch changed.");
        return getView(transaction, ownerId, updated);
      });
    },

    async purgeExpiredPreview(
      ownerId: string,
      batchId: string,
      expectedVersionValue: number,
      now = new Date()
    ): Promise<TaskImportBatchView> {
      const expectedVersion = advancedEntityVersionSchema.parse(expectedVersionValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireBatch(transaction, ownerId, batchId, true);
        requireBatchVersion(current, expectedVersion);
        if (current.status !== "preview_ready") {
          throw new AdvancedEntityConflictError("Only an import preview can expire from staging.");
        }
        if (current.expiresAt.getTime() > now.getTime()) {
          throw new AdvancedEntityConflictError("The import preview has not expired.");
        }
        await transaction
          .delete(taskImportRows)
          .where(and(eq(taskImportRows.ownerId, ownerId), eq(taskImportRows.batchId, batchId)));
        const [updated] = await transaction
          .update(taskImportBatches)
          .set({
            status: "cancelled",
            cancelledAt: now,
            stagingPurgedAt: now,
            version: current.version + 1,
            updatedAt: now
          })
          .where(
            and(
              eq(taskImportBatches.ownerId, ownerId),
              eq(taskImportBatches.id, batchId),
              eq(taskImportBatches.version, expectedVersion),
              eq(taskImportBatches.status, "preview_ready")
            )
          )
          .returning();
        if (!updated) throw new AdvancedEntityConflictError("The import batch changed.");
        return getView(transaction, ownerId, updated);
      });
    },

    async purgeExpiredPreviews(
      options: PurgeExpiredImportPreviewsOptions = {}
    ): Promise<PurgeExpiredImportPreviewsSummary> {
      return purgeExpiredPreviewsInScope(null, options);
    },

    async purgeExpiredPreviewsForOwner(
      ownerId: string,
      options: PurgeExpiredOwnerImportPreviewsOptions = {}
    ): Promise<PurgeExpiredImportPreviewsSummary> {
      return purgeExpiredPreviewsInScope(ownerId, options);
    },

    async beginRollback(
      ownerId: string,
      batchId: string,
      inputValue: BeginImportAttemptInput,
      now = new Date()
    ): Promise<{ batch: TaskImportBatchView; replayed: boolean }> {
      const input = beginImportAttemptInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireBatch(transaction, ownerId, batchId, true);
        if (
          (current.status === "rolling_back" || current.status === "rolled_back") &&
          current.rollbackIdempotencyKey === input.idempotencyKey &&
          current.rollbackFingerprint === input.fingerprint
        ) {
          return {
            batch: await getView(transaction, ownerId, current),
            replayed: true
          };
        }
        requireBatchVersion(current, input.expectedVersion);
        if (current.status !== "committed") {
          throw new AdvancedEntityConflictError("Only a committed import can begin rollback.");
        }
        const [updated] = await transaction
          .update(taskImportBatches)
          .set({
            status: "rolling_back",
            rollbackIdempotencyKey: input.idempotencyKey,
            rollbackFingerprint: input.fingerprint,
            version: current.version + 1,
            updatedAt: now
          })
          .where(
            and(
              eq(taskImportBatches.ownerId, ownerId),
              eq(taskImportBatches.id, batchId),
              eq(taskImportBatches.version, input.expectedVersion),
              eq(taskImportBatches.status, "committed")
            )
          )
          .returning();
        if (!updated) {
          throw new AdvancedEntityConflictError("The import batch changed during rollback.");
        }
        return {
          batch: await getView(transaction, ownerId, updated),
          replayed: false
        };
      });
    },

    async completeRollback(
      ownerId: string,
      batchId: string,
      inputValue: z.input<typeof completeImportRollbackInputSchema>,
      rollback?: (
        transaction: TaskRepositoryDatabase<TQueryResult>
      ) => Promise<ImportRollbackResult>,
      now = new Date()
    ): Promise<{ batch: TaskImportBatchView; replayed: boolean }> {
      const input = completeImportRollbackInputSchema.parse(inputValue);
      return runTaskTransaction(database, async (transaction) => {
        await lockTaskOwner(transaction, ownerId);
        const current = await requireBatch(transaction, ownerId, batchId, true);
        if (
          current.status === "rolled_back" &&
          current.rollbackIdempotencyKey === input.idempotencyKey
        ) {
          return {
            batch: await getView(transaction, ownerId, current),
            replayed: true
          };
        }
        requireBatchVersion(current, input.expectedVersion);
        if (
          current.status !== "rolling_back" ||
          current.rollbackIdempotencyKey !== input.idempotencyKey
        ) {
          throw new AdvancedEntityConflictError("The import rollback attempt is not current.");
        }
        const importedTasks = await transaction
          .select()
          .from(taskImportTasks)
          .where(and(eq(taskImportTasks.ownerId, ownerId), eq(taskImportTasks.batchId, batchId)))
          .for("update");
        const createdEntities = await transaction
          .select()
          .from(taskImportCreatedEntities)
          .where(
            and(
              eq(taskImportCreatedEntities.ownerId, ownerId),
              eq(taskImportCreatedEntities.batchId, batchId)
            )
          )
          .for("update");
        if (!rollback) {
          throw new AdvancedEntityConflictError(
            "A fresh import rollback requires a transactional rollback operation."
          );
        }
        const result = importRollbackResultSchema.parse(await rollback(transaction));
        if (
          new Set(result.taskDispositions.map(({ taskId }) => taskId)).size !==
            importedTasks.length ||
          importedTasks.some(
            ({ taskId }) =>
              !result.taskDispositions.some((disposition) => disposition.taskId === taskId)
          ) ||
          new Set(result.entityDispositions.map(({ kind, id }) => `${kind}:${id}`)).size !==
            createdEntities.length ||
          createdEntities.some(
            ({ entityKind, entityId }) =>
              !result.entityDispositions.some(
                (disposition) => disposition.kind === entityKind && disposition.id === entityId
              )
          )
        ) {
          throw new AdvancedEntityConflictError(
            "Rollback metadata must cover the exact committed import provenance."
          );
        }

        for (const disposition of result.taskDispositions) {
          if (
            disposition.disposition !== "trashed" &&
            disposition.disposition !== "edited_exception" &&
            disposition.disposition !== "missing"
          ) {
            throw new AdvancedEntityConflictError("The task rollback disposition was invalid.");
          }
          await transaction
            .update(taskImportTasks)
            .set({
              rollbackDisposition: disposition.disposition,
              rollbackTaskVersion: disposition.taskVersion,
              rolledBackAt: now
            })
            .where(
              and(
                eq(taskImportTasks.ownerId, ownerId),
                eq(taskImportTasks.batchId, batchId),
                eq(taskImportTasks.taskId, disposition.taskId)
              )
            );
        }
        for (const disposition of result.entityDispositions) {
          if (
            disposition.disposition !== "archived" &&
            disposition.disposition !== "retained_in_use" &&
            disposition.disposition !== "missing"
          ) {
            throw new AdvancedEntityConflictError("The entity rollback disposition was invalid.");
          }
          await transaction
            .update(taskImportCreatedEntities)
            .set({
              rollbackDisposition: disposition.disposition,
              rolledBackAt: now
            })
            .where(
              and(
                eq(taskImportCreatedEntities.ownerId, ownerId),
                eq(taskImportCreatedEntities.batchId, batchId),
                eq(taskImportCreatedEntities.entityKind, disposition.kind),
                eq(taskImportCreatedEntities.entityId, disposition.id)
              )
            );
        }
        const [updated] = await transaction
          .update(taskImportBatches)
          .set({
            status: "rolled_back",
            rolledBackAt: now,
            version: current.version + 1,
            updatedAt: now
          })
          .where(
            and(
              eq(taskImportBatches.ownerId, ownerId),
              eq(taskImportBatches.id, batchId),
              eq(taskImportBatches.version, input.expectedVersion),
              eq(taskImportBatches.status, "rolling_back")
            )
          )
          .returning();
        if (!updated) {
          throw new AdvancedEntityConflictError("The import batch changed during rollback.");
        }
        return {
          batch: await getView(transaction, ownerId, updated),
          replayed: false
        };
      });
    }
  };
}

export type TaskImportRepository = ReturnType<typeof createTaskImportRepository>;
