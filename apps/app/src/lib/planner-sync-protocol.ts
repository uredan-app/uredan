import { z } from "zod";

import { POSITION_KEY_PATTERN } from "./planner-position";

export const PLANNER_SYNC_SCHEMA_VERSION = 1 as const;
export const PLANNER_SYNC_BATCH_LIMIT = 25;
export const PLANNER_SYNC_CHANGE_LIMIT = 100;
export const PLANNER_SYNC_MAX_REQUEST_BYTES = 384 * 1024;

/** Optional error detail; never a receipt or proof that earlier changes rolled back. */
export const plannerSyncFailureSchema = z
  .object({ phase: z.literal("mutation"), mutationId: z.uuid() })
  .strict();
const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;

const revisionSchema = z
  .string()
  .regex(/^(0|[1-9]\d*)$/)
  .max(19)
  .refine((value) => BigInt(value) <= POSTGRES_BIGINT_MAX, "Revision exceeds BIGINT.");
const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year!, month! - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month! - 1 &&
      date.getUTCDate() === day
    );
  }, "Expected a valid date in YYYY-MM-DD format.");
const backlogWeekStartSchema = dateOnlySchema.refine(
  (value) => new Date(`${value}T00:00:00.000Z`).getUTCDay() === 1,
  "A weekly backlog must start on Monday."
);
const instantSchema = z.iso.datetime({ offset: true });
const nullableNotesSchema = z.string().max(10_000).nullable();
const nullableMinutesSchema = z.number().int().min(1).max(1_440).nullable();
const plannedStartMinutesSchema = z.number().int().min(0).max(1439);
const taskPrioritySchema = z.enum(["none", "low", "medium", "high"]);
const positionKeySchema = z.string().regex(POSITION_KEY_PATTERN);
const dueTimeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const syncTaskLabelSchema = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(100)
  })
  .strict();
const syncTaskStatusSchema = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(100),
    colorToken: z.enum(["stone", "blue", "teal", "green", "amber", "orange", "rose", "violet"]),
    category: z.enum(["not_started", "in_progress", "complete"]),
    isDefault: z.boolean(),
    position: z.number().int().min(0).max(19)
  })
  .strict();
const syncTaskReminderSchema = z
  .object({
    localDate: dateOnlySchema,
    localTime: dueTimeSchema,
    timezone: z.string().trim().min(1).max(100),
    status: z.enum(["scheduled", "suspended"])
  })
  .strict();
const syncChecklistTaskItemSchema = z
  .object({
    id: z.uuid(),
    taskId: z.uuid().nullable(),
    title: z.string().trim().min(1).max(500),
    completed: z.boolean(),
    version: z.number().int().nonnegative()
  })
  .strict();
const syncRecurrencePreviewTemplateSchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    notes: nullableNotesSchema,
    plannedMinutes: nullableMinutesSchema,
    priority: taskPrioritySchema,
    listId: z.uuid().nullable(),
    labelIds: z.array(z.uuid()).max(100),
    checklistTotal: z.number().int().min(0).max(100),
    reminder: z
      .object({
        dayOffsetFromAnchor: z.number().int().min(-365).max(365),
        localTime: dueTimeSchema,
        timezone: z.string().trim().min(1).max(100)
      })
      .strict()
      .nullable()
  })
  .strict();
const syncTaskAttachmentPreviewSchema = z
  .object({
    id: z.uuid(),
    filename: z.string().trim().min(1).max(240),
    contentType: z.string().trim().min(1).max(200)
  })
  .strict();
const syncTaskOriginSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("google_calendar"),
      externalHref: z.url().max(4_096).nullable()
    })
    .strict(),
  z
    .object({
      kind: z.literal("github"),
      externalHref: z.url().max(2_048),
      repositoryOwner: z.string().trim().min(1).max(100),
      repositoryName: z.string().trim().min(1).max(100),
      itemNumber: z.number().int().positive(),
      itemKind: z.enum(["issue", "pull_request", "discussion"]),
      lifecycleState: z.enum(["open", "draft", "closed", "merged"]),
      relationship: z.enum(["none", "assigned", "review_requested", "author"]),
      stale: z.boolean(),
      linkVersion: z.number().int().positive()
    })
    .strict(),
  z
    .object({
      kind: z.literal("gmail"),
      linkId: z.uuid(),
      externalHref: z.url().max(4_096).nullable(),
      accountLabel: z.string().trim().min(1).max(100).nullable(),
      connectionState: z.enum(["connected", "disconnected"]),
      sourceState: z.enum(["available", "unavailable"]),
      draftThreadAvailable: z.boolean(),
      capturedAt: instantSchema,
      lastConfirmedAt: instantSchema,
      linkVersion: z.number().int().positive()
    })
    .strict()
]);
const syncTaskWorkSessionReferenceUrlSchema = z
  .url()
  .max(2_048)
  .refine((value) => {
    const url = new URL(value);
    return ["https:", "codex:"].includes(url.protocol) && !url.username && !url.password;
  }, "Work-session links must use HTTPS or the Codex app scheme without credentials.");
const syncContinuationSchema = z
  .object({
    revision: revisionSchema,
    afterTaskId: z.uuid()
  })
  .strict();

function hasExclusivePlacement(value: {
  plannedDate: string | null;
  backlogWeekStart: string | null;
}): boolean {
  return !(value.plannedDate && value.backlogWeekStart);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeLegacyTimelinePatch(value: unknown): unknown {
  if (!isRecord(value) || value.kind !== "patch") return value;
  const values = value.values;
  const expected = value.expected;
  if (
    !isRecord(values) ||
    !Object.prototype.hasOwnProperty.call(values, "plannedStartMinutes") ||
    !isRecord(expected) ||
    (Object.prototype.hasOwnProperty.call(expected, "plannedStartMinutes") &&
      expected.plannedStartMinutes !== undefined)
  ) {
    return value;
  }
  return {
    ...value,
    expected: { ...expected, plannedStartMinutes: null }
  };
}

export const syncTaskPlacementSchema = z
  .object({
    plannedDate: dateOnlySchema.nullable(),
    backlogWeekStart: backlogWeekStartSchema.nullable()
  })
  .strict()
  .refine(hasExclusivePlacement, {
    message: "A task cannot have both a planned day and a weekly backlog.",
    path: ["backlogWeekStart"]
  });

const syncTaskObjectSchema = z
  .object({
    id: z.uuid(),
    parentTaskId: z.uuid().nullable().optional(),
    title: z.string().trim().min(1).max(500),
    notes: nullableNotesSchema,
    plannedMinutes: nullableMinutesSchema,
    plannedStartMinutes: plannedStartMinutesSchema.nullable().optional(),
    priority: taskPrioritySchema,
    plannedDate: dateOnlySchema.nullable(),
    backlogWeekStart: backlogWeekStartSchema.nullable(),
    positionKey: positionKeySchema,
    completedAt: instantSchema.nullable(),
    rolloverCount: z.number().int().nonnegative(),
    version: z.number().int().nonnegative().default(0),
    listId: z.uuid().nullable().default(null),
    organizationSortKey: z.number().finite().nullable().default(null),
    dueDate: dateOnlySchema.nullable().default(null),
    dueTime: dueTimeSchema.nullable().default(null),
    checklistProgress: z
      .object({
        completed: z.number().int().nonnegative(),
        total: z.number().int().positive().max(100)
      })
      .strict()
      .refine(({ completed, total }) => completed <= total)
      .nullable()
      .default(null),
    checklistPlannedMinutes: z.number().int().nonnegative().max(144_000).nullable().default(null),
    checklistItems: z.array(syncChecklistTaskItemSchema).max(100).optional(),
    labels: z.array(syncTaskLabelSchema).max(100).default([]),
    status: syncTaskStatusSchema.optional(),
    statusOptions: z.array(syncTaskStatusSchema).min(2).max(20).optional(),
    workSessions: z
      .array(
        z
          .object({
            id: z.uuid(),
            taskId: z.uuid(),
            provider: z
              .string()
              .trim()
              .min(1)
              .max(50)
              .regex(/^[a-z][a-z0-9-]*$/),
            clientName: z.string().trim().min(1).max(80),
            role: z.enum(["worker", "reviewer", "verifier"]),
            status: z.enum(["working", "waiting", "completed", "failed", "cancelled"]),
            referenceId: z.string().trim().min(1).max(500).nullable(),
            referenceUrl: syncTaskWorkSessionReferenceUrlSchema.nullable(),
            version: z.number().int().positive(),
            startedAt: instantSchema,
            updatedAt: instantSchema,
            finishedAt: instantSchema.nullable()
          })
          .strict()
      )
      .max(100)
      .default([]),
    recurrenceStatus: z.enum(["active", "paused"]).nullable().default(null),
    recurrenceFutureDates: z.array(dateOnlySchema).max(28).optional(),
    recurrencePreviewTemplate: syncRecurrencePreviewTemplateSchema.optional(),
    reminder: syncTaskReminderSchema.nullable().default(null),
    attachmentPreview: syncTaskAttachmentPreviewSchema.nullable().optional(),
    origin: syncTaskOriginSchema.nullable().optional(),
    revision: revisionSchema,
    createdAt: instantSchema,
    updatedAt: instantSchema
  })
  .strict();

export const syncTaskSchema = syncTaskObjectSchema.refine(hasExclusivePlacement, {
  message: "A task cannot have both a planned day and a weekly backlog.",
  path: ["backlogWeekStart"]
});

const syncTaskCreateSchema = syncTaskObjectSchema
  .pick({
    id: true,
    title: true,
    notes: true,
    plannedMinutes: true,
    plannedStartMinutes: true,
    priority: true,
    plannedDate: true,
    backlogWeekStart: true,
    dueDate: true,
    dueTime: true,
    positionKey: true
  })
  .strict()
  .refine(hasExclusivePlacement, {
    message: "A task cannot have both a planned day and a weekly backlog.",
    path: ["backlogWeekStart"]
  })
  .refine(({ dueDate, dueTime }) => dueDate !== null || dueTime === null, {
    message: "A due time requires a due date.",
    path: ["dueTime"]
  });

const taskPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(500).optional(),
    notes: nullableNotesSchema.optional(),
    plannedMinutes: nullableMinutesSchema.optional(),
    plannedStartMinutes: plannedStartMinutesSchema.nullable().optional(),
    priority: taskPrioritySchema.optional(),
    dueDate: dateOnlySchema.nullable().optional(),
    dueTime: dueTimeSchema.nullable().optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "At least one task field is required.")
  .refine(
    (value) =>
      value.dueDate === undefined && value.dueTime === undefined
        ? true
        : value.dueDate !== undefined &&
          value.dueTime !== undefined &&
          (value.dueDate !== null || value.dueTime === null),
    "A due-date patch requires a valid date and time pair."
  )
  .refine(
    (value) =>
      value.dueDate === undefined ||
      Object.keys(value).every((field) => field === "dueDate" || field === "dueTime"),
    "A due date must be synchronized independently."
  )
  .refine(
    (value) => value.plannedStartMinutes === undefined || Object.keys(value).length === 1,
    "A timeline placement must be synchronized independently."
  );

const taskPatchBaseSchema = z
  .object({
    title: z.string().trim().min(1).max(500).optional(),
    notes: nullableNotesSchema.optional(),
    plannedMinutes: nullableMinutesSchema.optional(),
    plannedStartMinutes: plannedStartMinutesSchema.nullable().optional(),
    priority: taskPrioritySchema.optional(),
    dueDate: dateOnlySchema.nullable().optional(),
    dueTime: dueTimeSchema.nullable().optional()
  })
  .strict();

const mutationBase = {
  schemaVersion: z.literal(PLANNER_SYNC_SCHEMA_VERSION),
  mutationId: z.uuid(),
  clientId: z.uuid(),
  clientSequence: revisionSchema,
  taskId: z.uuid(),
  baseRevision: revisionSchema.nullable()
} as const;

const strictSyncMutationSchema = z.discriminatedUnion("kind", [
  z
    .object({
      ...mutationBase,
      kind: z.literal("create"),
      baseRevision: z.null(),
      task: syncTaskCreateSchema
    })
    .strict(),
  z
    .object({
      ...mutationBase,
      kind: z.literal("patch"),
      values: taskPatchSchema,
      expected: taskPatchBaseSchema
    })
    .strict()
    .refine(
      ({ values, expected }) =>
        Object.keys(values).every((field) => Object.prototype.hasOwnProperty.call(expected, field)),
      "Every changed field requires its expected base value."
    ),
  z
    .object({
      ...mutationBase,
      kind: z.literal("set-completion"),
      completed: z.boolean()
    })
    .strict(),
  z
    .object({
      ...mutationBase,
      kind: z.literal("correct-completed-timeline"),
      plannedStartMinutes: plannedStartMinutesSchema,
      plannedMinutes: z.number().int().min(1).max(1440),
      completedAt: instantSchema,
      previousPlannedStartMinutes: plannedStartMinutesSchema.nullable(),
      previousPlannedMinutes: nullableMinutesSchema,
      previousCompletedAt: instantSchema
    })
    .strict()
    .refine(
      ({ plannedStartMinutes, plannedMinutes }) => plannedStartMinutes + plannedMinutes <= 1440,
      "A completed Timeline correction must remain within its planned local day."
    ),
  z
    .object({
      ...mutationBase,
      kind: z.literal("place"),
      plannedDate: dateOnlySchema.nullable(),
      backlogWeekStart: backlogWeekStartSchema.nullable(),
      positionKey: positionKeySchema,
      previousPlannedDate: dateOnlySchema.nullable(),
      previousBacklogWeekStart: backlogWeekStartSchema.nullable(),
      previousPositionKey: positionKeySchema,
      beforeId: z.uuid().nullable(),
      afterId: z.uuid().nullable()
    })
    .strict()
    .refine(hasExclusivePlacement, {
      message: "A task cannot have both a planned day and a weekly backlog.",
      path: ["backlogWeekStart"]
    })
    .refine(
      ({ previousPlannedDate, previousBacklogWeekStart }) =>
        hasExclusivePlacement({
          plannedDate: previousPlannedDate,
          backlogWeekStart: previousBacklogWeekStart
        }),
      {
        message: "A task cannot previously have both a planned day and a weekly backlog.",
        path: ["previousBacklogWeekStart"]
      }
    ),
  z
    .object({
      ...mutationBase,
      kind: z.literal("assign-list"),
      listId: z.uuid().nullable(),
      previousListId: z.uuid().nullable(),
      expectedListVersion: z.number().int().nonnegative().optional()
    })
    .strict()
    .refine(
      ({ listId, expectedListVersion }) =>
        listId === null ? expectedListVersion === undefined : expectedListVersion !== undefined,
      "A target List version is required only for List assignment."
    ),
  z
    .object({
      ...mutationBase,
      kind: z.literal("set-labels"),
      labels: z.array(syncTaskLabelSchema).max(100),
      previousLabelIds: z.array(z.uuid()).max(100)
    })
    .strict()
    .refine(
      ({ labels }) => new Set(labels.map(({ id }) => id)).size === labels.length,
      "Label IDs must be unique."
    )
    .refine(
      ({ previousLabelIds }) => new Set(previousLabelIds).size === previousLabelIds.length,
      "Previous label IDs must be unique."
    ),
  z
    .object({
      ...mutationBase,
      kind: z.literal("delete")
    })
    .strict()
]);

export const syncMutationSchema = z.preprocess(
  normalizeLegacyTimelinePatch,
  strictSyncMutationSchema
);

export const plannerSyncRequestSchema = z
  .object({
    schemaVersion: z.literal(PLANNER_SYNC_SCHEMA_VERSION),
    scopeToken: z.string().regex(/^[a-f0-9]{64}$/),
    cursor: revisionSchema.nullable(),
    continuation: syncContinuationSchema.nullable(),
    mutations: z.array(syncMutationSchema).max(PLANNER_SYNC_BATCH_LIMIT)
  })
  .strict()
  .refine(
    ({ continuation, mutations }) => continuation === null || mutations.length === 0,
    "A continued pull cannot upload mutations."
  );

export const syncChangeSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("upsert"),
      revision: revisionSchema,
      task: syncTaskSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("delete"),
      revision: revisionSchema,
      taskId: z.uuid()
    })
    .strict()
]);

export const syncMutationResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      mutationId: z.uuid(),
      status: z.enum(["applied", "duplicate"]),
      revision: revisionSchema.nullable()
    })
    .strict(),
  z
    .object({
      mutationId: z.uuid(),
      status: z.literal("conflict"),
      reason: z.enum(["changed-field", "deleted", "already-exists"]),
      fields: z.array(z.string().min(1).max(50)).max(10),
      serverTask: syncTaskSchema.nullable()
    })
    .strict(),
  z
    .object({
      mutationId: z.uuid(),
      status: z.literal("rejected"),
      reason: z.enum(["read-only", "not-found", "invalid"])
    })
    .strict()
]);

export const plannerSyncResponseSchema = z
  .object({
    schemaVersion: z.literal(PLANNER_SYNC_SCHEMA_VERSION),
    results: z.array(syncMutationResultSchema),
    changes: z.array(syncChangeSchema).max(PLANNER_SYNC_CHANGE_LIMIT),
    cursor: revisionSchema,
    continuation: syncContinuationSchema.nullable(),
    hasMore: z.boolean(),
    serverNow: instantSchema,
    entitlement: z
      .object({
        state: z.enum(["trialing", "active", "past_due", "expired", "read_only"]),
        canWrite: z.boolean(),
        writeEndsAt: instantSchema.nullable()
      })
      .strict()
  })
  .strict();

export type SyncTask = z.infer<typeof syncTaskSchema>;
export type SyncMutation = z.infer<typeof syncMutationSchema>;
export type PlannerSyncRequest = z.infer<typeof plannerSyncRequestSchema>;
export type SyncChange = z.infer<typeof syncChangeSchema>;
export type SyncMutationResult = z.infer<typeof syncMutationResultSchema>;
export type PlannerSyncResponse = z.infer<typeof plannerSyncResponseSchema>;
export type SyncContinuation = z.infer<typeof syncContinuationSchema>;
export type SyncRevision = z.infer<typeof revisionSchema>;
