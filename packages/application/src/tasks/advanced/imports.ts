import { z } from "zod";

import { ApplicationError } from "../../errors";
import { taskPlacementSchema, taskPrioritySchema } from "../schemas";
import {
  fingerprintOperation,
  operationFingerprintSchema,
  type IdempotencyDigestPort
} from "./idempotency";
import { labelNameSchema } from "./labels-saved-views";
import { recurrenceRuleSchema } from "./recurrence";
import {
  advancedEntityIdSchema,
  dateOnlySchema,
  domainFailure,
  domainSuccess,
  entityVersionSchema,
  idempotencyKeySchema,
  localTimeSchema,
  normalizePersonalName,
  normalizedShortNameSchema,
  normalizedTaskTitleSchema,
  timeZoneIdSchema,
  uniqueValues,
  type AdvancedDomainResult
} from "./shared";

export const importSourceSchema = z.enum(["generic_csv", "uredan_csv", "todoist_csv"]);
export const importMappingVersionSchema = z.string().regex(/^v[1-9]\d{0,5}$/);
export const TASK_IMPORT_MAX_PREVIEW_BYTES = 4 * 1024 * 1024;

export const importWarningSchema = z
  .object({
    code: z.string().regex(/^[a-z][a-z0-9_]{2,79}$/),
    message: z.string().min(1).max(500),
    field: z.string().min(1).max(100).optional()
  })
  .strict();

export const importCandidateRowSchema = z
  .object({
    sourceRow: z.number().int().positive().max(5_000_000),
    sourceId: z.string().trim().min(1).max(256).nullable().optional().default(null),
    title: normalizedTaskTitleSchema,
    notes: z.string().max(10_000).nullable().optional().default(null),
    listName: normalizedShortNameSchema.nullable().optional().default(null),
    placement: taskPlacementSchema.optional().default({ kind: "none" }),
    dueDate: dateOnlySchema.nullable().optional().default(null),
    dueTime: localTimeSchema.nullable().optional().default(null),
    priority: taskPrioritySchema.optional().default("none"),
    completed: z.boolean().optional().default(false),
    labelNames: z
      .array(labelNameSchema)
      .max(100)
      .refine(
        (names) => uniqueValues(names.map(normalizePersonalName)),
        "Label names must be unique without regard to case."
      )
      .optional()
      .default([]),
    checklistTitles: z.array(z.string().trim().min(1).max(500)).max(100).optional().default([]),
    recurrence: recurrenceRuleSchema.nullable().optional().default(null),
    warnings: z.array(importWarningSchema).max(100).optional().default([])
  })
  .strict()
  .superRefine((row, context) => {
    if (row.dueTime && !row.dueDate) {
      context.addIssue({
        code: "custom",
        message: "An imported due time requires a due date.",
        path: ["dueTime"]
      });
    }
    if (row.completed && row.recurrence) {
      context.addIssue({
        code: "custom",
        message:
          "A completed imported task cannot also start an active recurrence. Import it as incomplete or remove the recurrence rule.",
        path: ["recurrence"]
      });
    }
  });

const existingNamedEntitySchema = z
  .object({
    id: advancedEntityIdSchema,
    name: normalizedShortNameSchema
  })
  .strict();

const existingNamedEntitiesSchema = z
  .array(existingNamedEntitySchema)
  .max(500)
  .superRefine((entities, context) => {
    if (!uniqueValues(entities.map(({ id }) => id))) {
      context.addIssue({ code: "custom", message: "Existing entity IDs must be unique." });
    }
    if (!uniqueValues(entities.map(({ name }) => normalizePersonalName(name)))) {
      context.addIssue({
        code: "custom",
        message: "Existing entity names must be unique without regard to case."
      });
    }
  });

export const importPreviewRequestSchema = z
  .object({
    batchId: advancedEntityIdSchema,
    source: importSourceSchema,
    sourceFingerprint: operationFingerprintSchema,
    mappingVersion: importMappingVersionSchema,
    timezone: timeZoneIdSchema,
    fileSizeBytes: z
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024),
    rows: z.array(z.unknown()).min(1).max(5000),
    existingLists: existingNamedEntitiesSchema,
    existingLabels: existingNamedEntitiesSchema
  })
  .strict();

export const importFieldIssueSchema = z
  .object({
    path: z.string(),
    message: z.string().min(1).max(500)
  })
  .strict();

const importNameMappingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new"), name: normalizedShortNameSchema }).strict(),
  z
    .object({
      kind: z.literal("matched"),
      id: advancedEntityIdSchema,
      name: normalizedShortNameSchema
    })
    .strict()
]);

export const importPreviewRowSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("valid"),
      sourceRow: z.number().int().positive(),
      row: importCandidateRowSchema,
      list: importNameMappingSchema.nullable(),
      labels: z.array(importNameMappingSchema).max(100),
      warnings: z.array(importWarningSchema).max(100)
    })
    .strict(),
  z
    .object({
      status: z.literal("invalid"),
      sourceRow: z.number().int().positive(),
      issues: z.array(importFieldIssueSchema).min(1)
    })
    .strict()
]);

export const importPreviewSchema = z
  .object({
    batchId: advancedEntityIdSchema,
    source: importSourceSchema,
    sourceFingerprint: operationFingerprintSchema,
    mappingVersion: importMappingVersionSchema,
    timezone: timeZoneIdSchema,
    previewFingerprint: operationFingerprintSchema,
    rows: z.array(importPreviewRowSchema).min(1).max(5000),
    totals: z
      .object({
        tasks: z.number().int().nonnegative().max(5000),
        invalidRows: z.number().int().nonnegative().max(5000),
        completedTasks: z.number().int().nonnegative().max(5000),
        checklistItems: z.number().int().nonnegative().max(500_000),
        newLists: z.number().int().nonnegative().max(500),
        matchedLists: z.number().int().nonnegative().max(500),
        newLabels: z.number().int().nonnegative().max(500),
        matchedLabels: z.number().int().nonnegative().max(500)
      })
      .strict(),
    hasBlockingErrors: z.boolean()
  })
  .strict();

export type ImportCandidateRow = z.output<typeof importCandidateRowSchema>;
export type ImportPreview = z.output<typeof importPreviewSchema>;

function namedEntityMap(
  values: readonly z.output<typeof existingNamedEntitySchema>[]
): ReadonlyMap<string, z.output<typeof existingNamedEntitySchema>> {
  return new Map(values.map((value) => [normalizePersonalName(value.name), value]));
}

function issuePath(path: PropertyKey[]): string {
  return path.length === 0 ? "row" : path.map(String).join(".");
}

export function buildImportPreview(
  requestValue: unknown,
  digest: IdempotencyDigestPort
): ImportPreview {
  const request = importPreviewRequestSchema.parse(requestValue);
  const lists = namedEntityMap(request.existingLists);
  const labels = namedEntityMap(request.existingLabels);
  const seenSourceRows = new Set<number>();
  const seenSourceIds = new Set<string>();
  const rows: z.output<typeof importPreviewRowSchema>[] = [];

  request.rows.forEach((candidate, index) => {
    const result = importCandidateRowSchema.safeParse(candidate);
    const fallbackRow =
      typeof candidate === "object" &&
      candidate !== null &&
      Number.isInteger((candidate as { sourceRow?: unknown }).sourceRow) &&
      Number((candidate as { sourceRow: number }).sourceRow) > 0
        ? Number((candidate as { sourceRow: number }).sourceRow)
        : index + 1;
    if (!result.success) {
      rows.push({
        status: "invalid",
        sourceRow: fallbackRow,
        issues: result.error.issues.map((issue) => ({
          path: issuePath(issue.path),
          message: issue.message
        }))
      });
      return;
    }

    const duplicateIssues: z.output<typeof importFieldIssueSchema>[] = [];
    if (seenSourceRows.has(result.data.sourceRow)) {
      duplicateIssues.push({
        path: "sourceRow",
        message: "Source row numbers must be unique within an import batch."
      });
    }
    if (result.data.sourceId && seenSourceIds.has(result.data.sourceId)) {
      duplicateIssues.push({
        path: "sourceId",
        message: "Source IDs must be unique within an import batch."
      });
    }
    seenSourceRows.add(result.data.sourceRow);
    if (result.data.sourceId) seenSourceIds.add(result.data.sourceId);
    if (duplicateIssues.length > 0) {
      rows.push({
        status: "invalid",
        sourceRow: result.data.sourceRow,
        issues: duplicateIssues
      });
      return;
    }

    const list = result.data.listName
      ? (() => {
          const match = lists.get(normalizePersonalName(result.data.listName!));
          return match
            ? ({ kind: "matched", ...match } as const)
            : ({ kind: "new", name: result.data.listName! } as const);
        })()
      : null;
    const rowLabels = result.data.labelNames.map((name) => {
      const match = labels.get(normalizePersonalName(name));
      return match ? ({ kind: "matched", ...match } as const) : ({ kind: "new", name } as const);
    });
    rows.push({
      status: "valid",
      sourceRow: result.data.sourceRow,
      row: result.data,
      list,
      labels: rowLabels,
      warnings: result.data.warnings
    });
  });

  const validRows = rows.filter(
    (row): row is Extract<(typeof rows)[number], { status: "valid" }> => row.status === "valid"
  );
  const mappedLists = new Map<string, z.output<typeof importNameMappingSchema>>();
  const mappedLabels = new Map<string, z.output<typeof importNameMappingSchema>>();
  validRows.forEach((row) => {
    if (row.list) mappedLists.set(normalizePersonalName(row.list.name), row.list);
    row.labels.forEach((label) => mappedLabels.set(normalizePersonalName(label.name), label));
  });
  const semanticPreview = {
    batchId: request.batchId,
    source: request.source,
    sourceFingerprint: request.sourceFingerprint,
    mappingVersion: request.mappingVersion,
    timezone: request.timezone,
    rows
  };
  const previewFingerprint = fingerprintOperation("tasks.import.preview", semanticPreview, digest);
  const invalidRows = rows.length - validRows.length;

  const preview = importPreviewSchema.parse({
    ...semanticPreview,
    previewFingerprint,
    totals: {
      tasks: validRows.length,
      invalidRows,
      completedTasks: validRows.filter(({ row }) => row.completed).length,
      checklistItems: validRows.reduce((total, { row }) => total + row.checklistTitles.length, 0),
      newLists: [...mappedLists.values()].filter(({ kind }) => kind === "new").length,
      matchedLists: [...mappedLists.values()].filter(({ kind }) => kind === "matched").length,
      newLabels: [...mappedLabels.values()].filter(({ kind }) => kind === "new").length,
      matchedLabels: [...mappedLabels.values()].filter(({ kind }) => kind === "matched").length
    },
    hasBlockingErrors: invalidRows > 0
  });
  if (
    new TextEncoder().encode(JSON.stringify(preview)).byteLength > TASK_IMPORT_MAX_PREVIEW_BYTES
  ) {
    throw new ApplicationError(
      "INVALID_INPUT",
      "The mapped import preview exceeds the secure 4 MiB response limit. Split the import into smaller files.",
      { reason: "import_preview_too_large" }
    );
  }
  return preview;
}

const importCommitAttemptSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    fingerprint: operationFingerprintSchema
  })
  .strict();

const importedTaskRecordSchema = z
  .object({
    taskId: advancedEntityIdSchema,
    initialVersion: entityVersionSchema
  })
  .strict();

const committedImportSchema = z
  .object({
    tasks: z
      .array(importedTaskRecordSchema)
      .max(5000)
      .refine(
        (tasks) => uniqueValues(tasks.map(({ taskId }) => taskId)),
        "Task IDs must be unique."
      ),
    createdListIds: z
      .array(advancedEntityIdSchema)
      .max(500)
      .refine(uniqueValues, "Created List IDs must be unique."),
    createdLabelIds: z
      .array(advancedEntityIdSchema)
      .max(500)
      .refine(uniqueValues, "Created label IDs must be unique.")
  })
  .strict();

export const importBatchStateSchema = z
  .object({
    id: advancedEntityIdSchema,
    source: importSourceSchema,
    sourceFingerprint: operationFingerprintSchema,
    mappingVersion: importMappingVersionSchema,
    previewVersion: entityVersionSchema,
    previewFingerprint: operationFingerprintSchema,
    taskCount: z.number().int().nonnegative().max(5000),
    blockingErrorCount: z.number().int().nonnegative().max(5000),
    status: z.enum([
      "preview_ready",
      "committing",
      "committed",
      "cancelled",
      "rolling_back",
      "rolled_back"
    ]),
    commitAttempt: importCommitAttemptSchema.nullable(),
    committed: committedImportSchema.nullable(),
    rollbackAttempt: importCommitAttemptSchema.nullable()
  })
  .strict()
  .superRefine((batch, context) => {
    if (
      ["committed", "rolling_back", "rolled_back"].includes(batch.status) !==
      Boolean(batch.committed)
    ) {
      context.addIssue({
        code: "custom",
        message: "Committed import data must match the batch status.",
        path: ["committed"]
      });
    }
    if (batch.status === "committing" && !batch.commitAttempt) {
      context.addIssue({
        code: "custom",
        message: "A committing batch requires a commit attempt.",
        path: ["commitAttempt"]
      });
    }
    if (batch.status === "rolling_back" && !batch.rollbackAttempt) {
      context.addIssue({
        code: "custom",
        message: "A rolling-back batch requires a rollback attempt.",
        path: ["rollbackAttempt"]
      });
    }
  });

export type ImportBatchState = z.output<typeof importBatchStateSchema>;

export function createImportBatchState(
  previewValue: unknown,
  previewVersion = 1
): ImportBatchState {
  const preview = importPreviewSchema.parse(previewValue);
  return importBatchStateSchema.parse({
    id: preview.batchId,
    source: preview.source,
    sourceFingerprint: preview.sourceFingerprint,
    mappingVersion: preview.mappingVersion,
    previewVersion,
    previewFingerprint: preview.previewFingerprint,
    taskCount: preview.totals.tasks,
    blockingErrorCount: preview.totals.invalidRows,
    status: "preview_ready",
    commitAttempt: null,
    committed: null,
    rollbackAttempt: null
  });
}

export const prepareImportCommitCommandSchema = z
  .object({
    expectedPreviewVersion: entityVersionSchema,
    idempotencyKey: idempotencyKeySchema
  })
  .strict();

export type PreparedImportCommit = Readonly<{
  batch: ImportBatchState;
  replayed: boolean;
  plan: {
    batchId: string;
    previewFingerprint: string;
    taskCount: number;
    visibility: "publish_atomically";
    idempotencyKey: string;
  };
}>;

export function prepareImportCommit(
  batchValue: unknown,
  commandValue: unknown,
  digest: IdempotencyDigestPort
): AdvancedDomainResult<PreparedImportCommit> {
  const batch = importBatchStateSchema.parse(batchValue);
  const command = prepareImportCommitCommandSchema.parse(commandValue);
  const fingerprint = fingerprintOperation(
    "tasks.import.commit",
    {
      batchId: batch.id,
      previewVersion: command.expectedPreviewVersion,
      previewFingerprint: batch.previewFingerprint
    },
    digest
  );
  const attempt = {
    idempotencyKey: command.idempotencyKey,
    fingerprint
  };

  if (
    batch.commitAttempt &&
    (batch.commitAttempt.idempotencyKey !== attempt.idempotencyKey ||
      batch.commitAttempt.fingerprint !== attempt.fingerprint)
  ) {
    return domainFailure("REPLAY_CONFLICT", "The import commit key was already used.");
  }
  if (batch.status === "committing" || batch.status === "committed") {
    return domainSuccess({
      batch,
      replayed: true,
      plan: {
        batchId: batch.id,
        previewFingerprint: batch.previewFingerprint,
        taskCount: batch.taskCount,
        visibility: "publish_atomically",
        idempotencyKey: command.idempotencyKey
      }
    });
  }
  if (batch.status !== "preview_ready") {
    return domainFailure("INVALID_STATE", "This import batch cannot be committed.");
  }
  if (batch.previewVersion !== command.expectedPreviewVersion) {
    return domainFailure("CONFLICT", "The import preview has changed.");
  }
  if (batch.blockingErrorCount > 0) {
    return domainFailure("INVALID_STATE", "Blocking import errors must be resolved first.");
  }

  const next = importBatchStateSchema.parse({
    ...batch,
    status: "committing",
    commitAttempt: attempt
  });
  return domainSuccess({
    batch: next,
    replayed: false,
    plan: {
      batchId: batch.id,
      previewFingerprint: batch.previewFingerprint,
      taskCount: batch.taskCount,
      visibility: "publish_atomically",
      idempotencyKey: command.idempotencyKey
    }
  });
}

export const recordImportCommitSuccessCommandSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    committed: committedImportSchema
  })
  .strict();

export function recordImportCommitSuccess(
  batchValue: unknown,
  commandValue: unknown
): AdvancedDomainResult<Readonly<{ batch: ImportBatchState; replayed: boolean }>> {
  const batch = importBatchStateSchema.parse(batchValue);
  const command = recordImportCommitSuccessCommandSchema.parse(commandValue);
  if (!batch.commitAttempt || batch.commitAttempt.idempotencyKey !== command.idempotencyKey) {
    return domainFailure("REPLAY_CONFLICT", "The import commit key does not match.");
  }
  if (batch.status === "committed") return domainSuccess({ batch, replayed: true });
  if (batch.status !== "committing") {
    return domainFailure("INVALID_STATE", "The import batch is not committing.");
  }
  if (command.committed.tasks.length !== batch.taskCount) {
    return domainFailure("CONFLICT", "The committed task count does not match the preview.");
  }
  return domainSuccess({
    batch: importBatchStateSchema.parse({
      ...batch,
      status: "committed",
      committed: command.committed
    }),
    replayed: false
  });
}

export function recordImportCommitFailure(
  batchValue: unknown,
  idempotencyKeyValue: unknown
): AdvancedDomainResult<ImportBatchState> {
  const batch = importBatchStateSchema.parse(batchValue);
  const idempotencyKey = idempotencyKeySchema.parse(idempotencyKeyValue);
  if (batch.status !== "committing" || batch.commitAttempt?.idempotencyKey !== idempotencyKey) {
    return domainFailure("CONFLICT", "The import commit attempt is not current.");
  }
  return domainSuccess(
    importBatchStateSchema.parse({
      ...batch,
      status: "preview_ready"
    })
  );
}

export function cancelImportBatch(batchValue: unknown): AdvancedDomainResult<ImportBatchState> {
  const batch = importBatchStateSchema.parse(batchValue);
  if (batch.status !== "preview_ready" || batch.commitAttempt) {
    return domainFailure("INVALID_STATE", "Only an uncommitted preview can be cancelled.");
  }
  return domainSuccess(importBatchStateSchema.parse({ ...batch, status: "cancelled" }));
}

export const prepareImportRollbackCommandSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    confirmEditedTasks: z.boolean(),
    currentTaskVersions: z
      .array(importedTaskRecordSchema)
      .max(5000)
      .refine(
        (tasks) => uniqueValues(tasks.map(({ taskId }) => taskId)),
        "Current task IDs must be unique."
      )
  })
  .strict();

export type ImportRollbackPreparation =
  | Readonly<{
      kind: "needs_confirmation";
      batch: ImportBatchState;
      editedTaskIds: readonly string[];
    }>
  | Readonly<{
      kind: "prepared";
      batch: ImportBatchState;
      replayed: boolean;
      plan: {
        taskIdsToTrash: readonly string[];
        editedTaskIds: readonly string[];
        createdListIdsToArchiveIfUnused: readonly string[];
        createdLabelIdsToArchiveIfUnused: readonly string[];
        idempotencyKey: string;
      };
    }>;

export function prepareImportRollback(
  batchValue: unknown,
  commandValue: unknown,
  digest: IdempotencyDigestPort
): AdvancedDomainResult<ImportRollbackPreparation> {
  const batch = importBatchStateSchema.parse(batchValue);
  const command = prepareImportRollbackCommandSchema.parse(commandValue);
  if (!batch.committed || (batch.status !== "committed" && batch.status !== "rolling_back")) {
    return domainFailure("INVALID_STATE", "Only a committed import can be rolled back.");
  }
  const currentVersions = new Map(
    command.currentTaskVersions.map(({ taskId, initialVersion }) => [taskId, initialVersion])
  );
  const editedTaskIds = batch.committed.tasks
    .filter(
      ({ taskId, initialVersion }) =>
        !currentVersions.has(taskId) || currentVersions.get(taskId) !== initialVersion
    )
    .map(({ taskId }) => taskId);
  if (editedTaskIds.length > 0 && !command.confirmEditedTasks) {
    return domainSuccess({ kind: "needs_confirmation", batch, editedTaskIds });
  }

  const fingerprint = fingerprintOperation(
    "tasks.import.rollback",
    {
      batchId: batch.id,
      taskIds: batch.committed.tasks.map(({ taskId }) => taskId),
      editedTaskIds
    },
    digest
  );
  const attempt = { idempotencyKey: command.idempotencyKey, fingerprint };
  if (
    batch.rollbackAttempt &&
    (batch.rollbackAttempt.idempotencyKey !== attempt.idempotencyKey ||
      batch.rollbackAttempt.fingerprint !== attempt.fingerprint)
  ) {
    return domainFailure("REPLAY_CONFLICT", "The import rollback key was already used.");
  }
  const next =
    batch.status === "rolling_back"
      ? batch
      : importBatchStateSchema.parse({
          ...batch,
          status: "rolling_back",
          rollbackAttempt: attempt
        });
  return domainSuccess({
    kind: "prepared",
    batch: next,
    replayed: batch.status === "rolling_back",
    plan: {
      taskIdsToTrash: batch.committed.tasks.map(({ taskId }) => taskId),
      editedTaskIds,
      createdListIdsToArchiveIfUnused: batch.committed.createdListIds,
      createdLabelIdsToArchiveIfUnused: batch.committed.createdLabelIds,
      idempotencyKey: command.idempotencyKey
    }
  });
}

export function recordImportRollbackSuccess(
  batchValue: unknown,
  idempotencyKeyValue: unknown
): AdvancedDomainResult<Readonly<{ batch: ImportBatchState; replayed: boolean }>> {
  const batch = importBatchStateSchema.parse(batchValue);
  const idempotencyKey = idempotencyKeySchema.parse(idempotencyKeyValue);
  if (batch.status === "rolled_back" && batch.rollbackAttempt?.idempotencyKey === idempotencyKey) {
    return domainSuccess({ batch, replayed: true });
  }
  if (batch.status !== "rolling_back" || batch.rollbackAttempt?.idempotencyKey !== idempotencyKey) {
    return domainFailure("CONFLICT", "The import rollback attempt is not current.");
  }
  return domainSuccess({
    batch: importBatchStateSchema.parse({ ...batch, status: "rolled_back" }),
    replayed: false
  });
}
