import { z } from "zod";

import { dateOnlySchema, taskPrioritySchema } from "./task-inputs";

export const advancedEntityVersionSchema = z.number().int().positive();
export const advancedEntityIdSchema = z.uuid();
export const advancedIdempotencyKeySchema = z.string().trim().min(16).max(200);
export const advancedOperationFingerprintSchema = z.string().regex(/^[A-Za-z0-9_-]{16,256}$/);
export const advancedOperationNameSchema = z
  .string()
  .trim()
  .min(3)
  .max(100)
  .regex(/^[a-z][a-z0-9_.-]*$/);
export const advancedLocalTimeSchema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const advancedTimeZoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^(?:UTC|[A-Za-z0-9._+-]+(?:\/[A-Za-z0-9._+-]+)+)$/);
export const advancedNameSchema = z.string().trim().min(1).max(100);
export const advancedNormalizedNameSchema = z.string().min(1).max(200);
export const advancedLabelColorTokenSchema = z.enum([
  "stone",
  "blue",
  "teal",
  "green",
  "amber",
  "orange",
  "rose",
  "violet"
]);
export const advancedLabelIconSchema = z.enum([
  "bookmark",
  "flag",
  "star",
  "heart",
  "leaf",
  "briefcase",
  "hash",
  "alarm-clock",
  "zap",
  "target",
  "sparkles",
  "lightbulb",
  "brain",
  "bug",
  "code-2",
  "laptop",
  "book-open",
  "graduation-cap",
  "palette",
  "music",
  "camera",
  "gamepad-2",
  "dumbbell",
  "heart-pulse",
  "utensils",
  "coffee",
  "shopping-cart",
  "home",
  "users",
  "message-circle",
  "plane",
  "calendar-days"
]);

const recurrenceEndSchema = dateOnlySchema.nullable().optional().default(null);
const recurrenceOccurrenceCountSchema = z
  .number()
  .int()
  .min(1)
  .max(10_000)
  .nullable()
  .optional()
  .default(null);

export const recurrenceRuleSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("daily"),
      interval: z.number().int().min(1).max(365),
      endsOn: recurrenceEndSchema,
      occurrenceCount: recurrenceOccurrenceCountSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("weekly"),
      interval: z.number().int().min(1).max(52),
      weekdays: z
        .array(z.number().int().min(1).max(7))
        .min(1)
        .max(7)
        .refine((values) => new Set(values).size === values.length),
      endsOn: recurrenceEndSchema,
      occurrenceCount: recurrenceOccurrenceCountSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("monthly"),
      interval: z.number().int().min(1).max(120),
      dayOfMonth: z.number().int().min(1).max(31),
      endsOn: recurrenceEndSchema,
      occurrenceCount: recurrenceOccurrenceCountSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("yearly"),
      interval: z.number().int().min(1).max(100),
      month: z.number().int().min(1).max(12),
      dayOfMonth: z.number().int().min(1).max(31),
      endsOn: recurrenceEndSchema,
      occurrenceCount: recurrenceOccurrenceCountSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("after_completion"),
      intervalDays: z.number().int().min(1).max(3650),
      endsOn: recurrenceEndSchema,
      occurrenceCount: recurrenceOccurrenceCountSchema
    })
    .strict()
]);

export const recurrenceAnchorKindSchema = z.enum(["planned_date", "due_date"]);
export const recurrenceSeriesStatusSchema = z.enum(["active", "paused", "stopped"]);
export const recurrenceOccurrenceStatusSchema = z.enum([
  "active",
  "completed",
  "skipped",
  "trashed",
  "detached"
]);

const recurrenceOrganizationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("braindump") }).strict(),
  z.object({ kind: z.literal("list"), listId: advancedEntityIdSchema }).strict()
]);

export const recurrenceTemplateSchema = z
  .object({
    title: z.string().trim().min(1).max(500),
    notes: z.string().max(10_000).nullable(),
    plannedMinutes: z.number().int().min(1).max(1440).nullable(),
    plannedStartMinutes: z.number().int().min(0).max(1439).nullable().optional(),
    priority: taskPrioritySchema,
    organization: recurrenceOrganizationSchema,
    labelIds: z
      .array(advancedEntityIdSchema)
      .max(100)
      .refine((values) => new Set(values).size === values.length),
    checklistTitles: z.array(z.string().trim().min(1).max(500)).max(100),
    reminder: z
      .object({
        dayOffsetFromAnchor: z.number().int().min(-365).max(365),
        localTime: advancedLocalTimeSchema
      })
      .strict()
      .nullable()
  })
  .strict();

export const createRecurrenceSeriesInputSchema = z
  .object({
    id: advancedEntityIdSchema,
    status: recurrenceSeriesStatusSchema.exclude(["stopped"]).default("active"),
    timezone: advancedTimeZoneSchema,
    anchorKind: recurrenceAnchorKindSchema,
    rule: recurrenceRuleSchema,
    template: recurrenceTemplateSchema,
    occurrence: z
      .object({
        taskId: advancedEntityIdSchema,
        sequence: z.number().int().positive(),
        anchorDate: dateOnlySchema
      })
      .strict()
  })
  .strict();

const nextRecurrenceOccurrenceSchema = z
  .object({
    taskId: advancedEntityIdSchema,
    sequence: z.number().int().positive(),
    anchorDate: dateOnlySchema
  })
  .strict();

const previousRecurrenceOccurrenceSchema = z
  .object({
    taskId: advancedEntityIdSchema,
    sequence: z.number().int().positive(),
    anchorDate: dateOnlySchema
  })
  .strict();

export const persistRecurrenceTransitionInputSchema = z
  .object({
    expectedVersion: advancedEntityVersionSchema,
    status: recurrenceSeriesStatusSchema,
    timezone: advancedTimeZoneSchema,
    anchorKind: recurrenceAnchorKindSchema,
    rule: recurrenceRuleSchema,
    template: recurrenceTemplateSchema,
    occurrence: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("preserve") }).strict(),
      z
        .object({
          kind: z.literal("detach"),
          taskId: advancedEntityIdSchema
        })
        .strict(),
      z
        .object({
          kind: z.literal("close"),
          taskId: advancedEntityIdSchema,
          anchorDate: dateOnlySchema.optional(),
          status: recurrenceOccurrenceStatusSchema.exclude(["active", "detached"]),
          next: nextRecurrenceOccurrenceSchema.nullable()
        })
        .strict(),
      z
        .object({
          kind: z.literal("reattach"),
          occurrence: previousRecurrenceOccurrenceSchema
        })
        .strict(),
      z
        .object({
          kind: z.literal("undo_close"),
          previous: previousRecurrenceOccurrenceSchema,
          generatedTaskId: advancedEntityIdSchema.nullable()
        })
        .strict(),
      z
        .object({
          kind: z.literal("reopen_completed"),
          previous: previousRecurrenceOccurrenceSchema,
          generatedTaskId: advancedEntityIdSchema
        })
        .strict()
    ])
  })
  .strict();

export const reminderResolutionSchema = z.enum([
  "exact",
  "first_valid_after_gap",
  "earlier_ambiguous"
]);
export const reminderStatusSchema = z.enum(["scheduled", "suspended", "delivered", "cancelled"]);
export const reminderCancellationReasonSchema = z.enum([
  "expired",
  "reminder_removed",
  "reminder_dismissed",
  "due_removed",
  "planned_time_removed",
  "task_completed",
  "task_trashed",
  "series_skipped",
  "series_stopped",
  "rescheduled"
]);

export const persistTaskReminderInputSchema = z
  .object({
    id: advancedEntityIdSchema,
    taskId: advancedEntityIdSchema,
    version: advancedEntityVersionSchema,
    scheduleVersion: advancedEntityVersionSchema,
    localDate: dateOnlySchema,
    localTime: advancedLocalTimeSchema,
    timezone: advancedTimeZoneSchema,
    scheduleKind: z.enum(["exact", "relative_to_due"]).optional().default("exact"),
    dueOffsetMinutes: z.number().int().min(0).max(40_320).nullable().optional().default(null),
    plannedStartOffsetMinutes: z
      .number()
      .int()
      .min(0)
      .max(40_320)
      .nullable()
      .optional()
      .default(null),
    resolvedAt: z.date(),
    resolution: reminderResolutionSchema,
    status: reminderStatusSchema,
    deliveryKey: z.string().min(16).max(256),
    deliveredAt: z.date().nullable(),
    suspensionReason: z.literal("read_only").nullable(),
    cancellationReason: reminderCancellationReasonSchema.nullable()
  })
  .strict()
  .superRefine((reminder, context) => {
    if (reminder.scheduleVersion !== reminder.version) {
      context.addIssue({
        code: "custom",
        message: "The reminder schedule version must match its entity version.",
        path: ["scheduleVersion"]
      });
    }
    if ((reminder.scheduleKind === "relative_to_due") !== (reminder.dueOffsetMinutes !== null)) {
      context.addIssue({
        code: "custom",
        message: "Only due-relative reminders carry a due offset.",
        path: ["dueOffsetMinutes"]
      });
    }
    if (
      reminder.plannedStartOffsetMinutes !== null &&
      (reminder.scheduleKind !== "exact" || reminder.dueOffsetMinutes !== null)
    ) {
      context.addIssue({
        code: "custom",
        message: "Only exact storage rows may carry a planned-start offset.",
        path: ["plannedStartOffsetMinutes"]
      });
    }
    if ((reminder.status === "delivered") !== (reminder.deliveredAt !== null)) {
      context.addIssue({
        code: "custom",
        message: "Delivered reminders require a delivery timestamp.",
        path: ["deliveredAt"]
      });
    }
    if ((reminder.status === "suspended") !== (reminder.suspensionReason !== null)) {
      context.addIssue({
        code: "custom",
        message: "Only suspended reminders carry a suspension reason.",
        path: ["suspensionReason"]
      });
    }
    if ((reminder.status === "cancelled") !== (reminder.cancellationReason !== null)) {
      context.addIssue({
        code: "custom",
        message: "Only cancelled reminders carry a cancellation reason.",
        path: ["cancellationReason"]
      });
    }
  });

export const checklistItemRecordSchema = z
  .object({
    id: advancedEntityIdSchema,
    linkedTaskId: advancedEntityIdSchema.nullable().optional(),
    title: z.string().trim().min(1).max(500),
    completed: z.boolean(),
    version: advancedEntityVersionSchema
  })
  .strict();

export const replaceChecklistInputSchema = z
  .object({
    expectedTaskVersion: z.number().int().min(0),
    expectedItemVersions: z.record(advancedEntityIdSchema, advancedEntityVersionSchema),
    items: z
      .array(checklistItemRecordSchema)
      .max(100)
      .refine((items) => new Set(items.map(({ id }) => id)).size === items.length)
  })
  .strict();

const savedViewDateFilterSchema = z
  .object({
    field: z.enum(["planned_date", "due_date"]),
    operator: z.enum(["before", "on", "after", "between"]),
    date: dateOnlySchema,
    through: dateOnlySchema.optional()
  })
  .strict()
  .superRefine((filter, context) => {
    if (
      (filter.operator === "between" &&
        (!filter.through || filter.through.localeCompare(filter.date) < 0)) ||
      (filter.operator !== "between" && filter.through !== undefined)
    ) {
      context.addIssue({
        code: "custom",
        message: "The date-filter range is invalid.",
        path: ["through"]
      });
    }
  });

export const savedTaskViewDefinitionSchema = z
  .object({
    base: z.enum(["today", "upcoming", "all", "important", "overdue", "completed"]),
    filters: z
      .array(
        z.discriminatedUnion("field", [
          z
            .object({
              field: z.literal("search"),
              query: z.string().trim().min(1).max(500)
            })
            .strict(),
          z
            .object({
              field: z.literal("list"),
              operator: z.literal("is_any_of"),
              ids: z
                .array(advancedEntityIdSchema)
                .min(1)
                .max(100)
                .refine((values) => new Set(values).size === values.length),
              includeDescendants: z.boolean().optional()
            })
            .strict(),
          z
            .object({
              field: z.literal("label"),
              operator: z.enum(["has_any", "has_all"]),
              ids: z
                .array(advancedEntityIdSchema)
                .min(1)
                .max(100)
                .refine((values) => new Set(values).size === values.length)
            })
            .strict(),
          z
            .object({
              field: z.literal("placement"),
              value: z.enum(["unscheduled", "planned", "backlog"])
            })
            .strict(),
          z
            .object({
              field: z.literal("due_state"),
              value: z.enum(["none", "overdue", "today", "upcoming"])
            })
            .strict(),
          savedViewDateFilterSchema,
          z
            .object({
              field: z.literal("priority"),
              values: z
                .array(taskPrioritySchema)
                .min(1)
                .max(4)
                .refine((values) => new Set(values).size === values.length)
            })
            .strict(),
          z
            .object({
              field: z.literal("completion"),
              value: z.enum(["active", "completed"])
            })
            .strict()
        ])
      )
      .max(9)
      .refine((filters) => new Set(filters.map(({ field }) => field)).size === filters.length),
    sort: z.enum([
      "default",
      "title_asc",
      "planned_asc",
      "due_asc",
      "priority_desc",
      "status_asc",
      "completed_desc",
      "created_desc"
    ])
  })
  .strict();

export const importSourceSchema = z.enum(["generic_csv", "uredan_csv", "todoist_csv"]);
export const importBatchStatusSchema = z.enum([
  "preview_ready",
  "committing",
  "committed",
  "cancelled",
  "rolling_back",
  "rolled_back"
]);
export const importRowStatusSchema = z.enum(["valid", "invalid"]);
export const importCreatedEntityKindSchema = z.enum(["list", "label"]);
export const importRollbackDispositionSchema = z.enum([
  "pending",
  "trashed",
  "archived",
  "retained_in_use",
  "edited_exception",
  "missing"
]);

const boundedImportPayloadSchema = z
  .json()
  .refine((value) => JSON.stringify(value).length <= 256_000, {
    message: "An import preview row is too large."
  });

export const stageImportBatchInputSchema = z
  .object({
    id: advancedEntityIdSchema,
    source: importSourceSchema,
    sourceFingerprint: advancedOperationFingerprintSchema,
    mappingVersion: z.string().regex(/^v[1-9]\d{0,5}$/),
    timezone: advancedTimeZoneSchema,
    previewVersion: advancedEntityVersionSchema,
    previewFingerprint: advancedOperationFingerprintSchema,
    taskCount: z.number().int().nonnegative().max(5000),
    blockingErrorCount: z.number().int().nonnegative().max(5000),
    expiresAt: z.date(),
    rows: z
      .array(
        z
          .object({
            sourceRow: z.number().int().positive().max(5_000_000),
            sourceId: z.string().trim().min(1).max(256).nullable(),
            status: importRowStatusSchema,
            payload: boundedImportPayloadSchema
          })
          .strict()
      )
      .min(1)
      .max(5000)
  })
  .strict()
  .superRefine((batch, context) => {
    if (new Set(batch.rows.map(({ sourceRow }) => sourceRow)).size !== batch.rows.length) {
      context.addIssue({
        code: "custom",
        message: "Source row numbers must be unique.",
        path: ["rows"]
      });
    }
    const sourceIds = batch.rows
      .map(({ sourceId }) => sourceId)
      .filter((value): value is string => value !== null);
    if (new Set(sourceIds).size !== sourceIds.length) {
      context.addIssue({
        code: "custom",
        message: "Source IDs must be unique.",
        path: ["rows"]
      });
    }
  });

export const beginImportAttemptInputSchema = z
  .object({
    expectedVersion: advancedEntityVersionSchema,
    idempotencyKey: advancedIdempotencyKeySchema,
    fingerprint: advancedOperationFingerprintSchema
  })
  .strict();

export const importCommitProvenanceSchema = z
  .object({
    tasks: z
      .array(
        z
          .object({
            taskId: advancedEntityIdSchema,
            sourceRow: z.number().int().positive().max(5_000_000),
            initialVersion: advancedEntityVersionSchema
          })
          .strict()
      )
      .max(5000)
      .refine((values) => new Set(values.map(({ taskId }) => taskId)).size === values.length),
    createdEntities: z
      .array(
        z
          .object({
            kind: importCreatedEntityKindSchema,
            id: advancedEntityIdSchema
          })
          .strict()
      )
      .max(1000)
      .refine(
        (values) => new Set(values.map(({ kind, id }) => `${kind}:${id}`)).size === values.length
      )
  })
  .strict();

export const importRollbackResultSchema = z
  .object({
    taskDispositions: z
      .array(
        z
          .object({
            taskId: advancedEntityIdSchema,
            disposition: importRollbackDispositionSchema,
            taskVersion: z.number().int().min(0).nullable()
          })
          .strict()
      )
      .max(5000)
      .refine((values) => new Set(values.map(({ taskId }) => taskId)).size === values.length),
    entityDispositions: z
      .array(
        z
          .object({
            kind: importCreatedEntityKindSchema,
            id: advancedEntityIdSchema,
            disposition: importRollbackDispositionSchema
          })
          .strict()
      )
      .max(1000)
      .refine(
        (values) => new Set(values.map(({ kind, id }) => `${kind}:${id}`)).size === values.length
      )
  })
  .strict();

export const advancedMutationResultSchema = z
  .object({
    resources: z
      .array(
        z
          .object({
            kind: z.string().regex(/^[a-z][a-z0-9_.-]{1,49}$/),
            id: advancedEntityIdSchema,
            version: z.number().int().min(0)
          })
          .strict()
      )
      .max(10_000)
      .refine(
        (resources) =>
          new Set(resources.map(({ kind, id }) => `${kind}:${id}`)).size === resources.length
      )
  })
  .strict();

export type RecurrenceRule = z.output<typeof recurrenceRuleSchema>;
export type AdvancedLabelColorToken = z.output<typeof advancedLabelColorTokenSchema>;
export type AdvancedLabelIcon = z.output<typeof advancedLabelIconSchema>;
export type RecurrenceTemplate = z.output<typeof recurrenceTemplateSchema>;
export type CreateRecurrenceSeriesInput = z.input<typeof createRecurrenceSeriesInputSchema>;
export type PersistRecurrenceTransitionInput = z.input<
  typeof persistRecurrenceTransitionInputSchema
>;
export type PersistTaskReminderInput = z.input<typeof persistTaskReminderInputSchema>;
export type ChecklistItemRecord = z.output<typeof checklistItemRecordSchema>;
export type ReplaceChecklistInput = z.output<typeof replaceChecklistInputSchema>;
export type SavedTaskViewDefinition = z.output<typeof savedTaskViewDefinitionSchema>;
export type StageImportBatchInput = z.output<typeof stageImportBatchInputSchema>;
export type BeginImportAttemptInput = z.output<typeof beginImportAttemptInputSchema>;
export type ImportCommitProvenance = z.output<typeof importCommitProvenanceSchema>;
export type ImportRollbackResult = z.output<typeof importRollbackResultSchema>;
export type AdvancedMutationResult = z.output<typeof advancedMutationResultSchema>;
