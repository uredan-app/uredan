import { z } from "zod";

import { dateOnlySchema, taskPrioritySchema } from "../schemas";

/**
 * Portable account export, format `uredan.account-export` schema version 1.
 *
 * The document is a stable public contract described in
 * docs/account-data-export.md. Every object is strict: an adapter that tries
 * to add an unlisted field (a credential, payment identifier, push key, blob
 * path, or sync revision) fails validation instead of leaking it. A breaking
 * change adds a new schema version and capability instead of editing v1.
 * Envelope fields come first so a reader sees the format before the data.
 */
export const ACCOUNT_EXPORT_FORMAT = "uredan.account-export";
export const ACCOUNT_EXPORT_SCHEMA_VERSION = 1;

const timestampSchema = z.iso.datetime({ offset: true });
const idSchema = z.uuid();
const localTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const storedTextSchema = z.string().min(1).max(64);
const iconNameSchema = z.string().min(1).max(200);
const nameSchema = z.string().min(1).max(500);

const customIconSchema = z
  .object({
    contentType: z.string().min(1).max(100),
    contentBase64: z.string().max(1_000_000)
  })
  .strict();

const placementSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("braindump") }).strict(),
  z.object({ kind: z.literal("date"), plannedDate: dateOnlySchema }).strict(),
  z.object({ kind: z.literal("backlog"), backlogWeekStart: dateOnlySchema }).strict()
]);

const taskSourceSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("calendar_event"),
      externalUrl: z.string().max(4096).nullable()
    })
    .strict(),
  z
    .object({
      kind: z.literal("external_work"),
      provider: storedTextSchema,
      resourceType: storedTextSchema.nullable(),
      itemKind: storedTextSchema,
      repositoryOwner: z.string().min(1).max(256),
      repositoryName: z.string().min(1).max(256),
      itemNumber: z.number().int().positive(),
      title: z.string().max(1024),
      externalUrl: z.string().max(4096),
      state: storedTextSchema.nullable(),
      linkedAt: timestampSchema,
      detachedAt: timestampSchema.nullable()
    })
    .strict(),
  z
    .object({
      kind: z.literal("integration_source"),
      provider: storedTextSchema,
      resourceType: storedTextSchema,
      state: storedTextSchema,
      linkedAt: timestampSchema,
      detachedAt: timestampSchema.nullable()
    })
    .strict()
]);

export const accountExportTaskSchemaV1 = z
  .object({
    id: idSchema,
    title: nameSchema,
    notes: z.string().nullable(),
    priority: taskPrioritySchema,
    placement: placementSchema,
    placementPosition: z.number().int().positive().nullable(),
    listId: idSchema.nullable(),
    listPosition: z.number().int().positive().nullable(),
    plannedMinutes: z.number().int().min(1).max(1440).nullable(),
    plannedStartMinutes: z.number().int().min(0).max(1439).nullable(),
    due: z.object({ date: dateOnlySchema, time: localTimeSchema.nullable() }).strict().nullable(),
    statusId: idSchema.nullable(),
    labelIds: z.array(idSchema),
    completedAt: timestampSchema.nullable(),
    rolloverCount: z.number().int().min(0),
    trashedAt: timestampSchema.nullable(),
    createdAt: timestampSchema,
    updatedAt: timestampSchema,
    recurrence: z.object({ seriesId: idSchema, anchorDate: dateOnlySchema }).strict().nullable(),
    checklist: z.array(
      z
        .object({
          id: idSchema,
          title: nameSchema,
          completed: z.boolean(),
          position: z.number().int().positive(),
          linkedTaskId: idSchema.nullable()
        })
        .strict()
    ),
    reminders: z.array(
      z
        .object({
          localDate: dateOnlySchema,
          localTime: localTimeSchema,
          timezone: z.string().min(1).max(100),
          scheduleKind: storedTextSchema.nullable(),
          dueOffsetMinutes: z.number().int().nullable(),
          plannedStartOffsetMinutes: z.number().int().nullable(),
          status: storedTextSchema,
          resolution: storedTextSchema.nullable(),
          resolvedAt: timestampSchema.nullable(),
          deliveredAt: timestampSchema.nullable(),
          createdAt: timestampSchema
        })
        .strict()
    ),
    attachments: z.array(
      z
        .object({
          id: idSchema,
          filename: z.string().min(1).max(512),
          contentType: z.string().min(1).max(255),
          sizeBytes: z.number().int().min(0),
          createdAt: timestampSchema
        })
        .strict()
    ),
    workSessions: z.array(
      z
        .object({
          provider: storedTextSchema,
          clientName: z.string().min(1).max(200),
          role: storedTextSchema,
          status: storedTextSchema,
          referenceUrl: z.string().max(4096).nullable(),
          startedAt: timestampSchema,
          finishedAt: timestampSchema.nullable()
        })
        .strict()
    ),
    sources: z.array(taskSourceSchema)
  })
  .strict();

const profileSchema = z
  .object({
    timezone: z.string().min(1).max(100),
    locale: z.string().min(1).max(35),
    colorMode: storedTextSchema.nullable(),
    visualTheme: storedTextSchema.nullable(),
    workingHoursStartMinutes: z.number().int().nullable(),
    workingHoursEndMinutes: z.number().int().nullable(),
    planningIncrementMinutes: z.number().int().nullable(),
    dailyCapacityMinutes: z.number().int().nullable(),
    automaticDurationEnabled: z.boolean().nullable(),
    weeklyReviewCompletedWeekStart: dateOnlySchema.nullable(),
    trialStartedAt: timestampSchema.nullable(),
    trialEndsAt: timestampSchema.nullable(),
    createdAt: timestampSchema
  })
  .strict();

/** Owner records read by the persistence adapter, before the export envelope. */
export const accountExportSnapshotSchemaV1 = z
  .object({
    profile: profileSchema.nullable(),
    subscription: z
      .object({
        plan: z.enum(["weekly_eur", "annual_eur"]).nullable(),
        status: storedTextSchema,
        currentPeriodEnd: timestampSchema.nullable(),
        cancelAtPeriodEnd: z.boolean(),
        pastDueSince: timestampSchema.nullable()
      })
      .strict()
      .nullable(),
    dailyPlanningSessions: z.array(
      z
        .object({
          localDate: dateOnlySchema,
          currentStep: storedTextSchema,
          completedAt: timestampSchema.nullable()
        })
        .strict()
    ),
    lists: z.array(
      z
        .object({
          id: idSchema,
          name: nameSchema,
          icon: iconNameSchema.nullable(),
          colorToken: storedTextSchema.nullable(),
          parentListId: idSchema.nullable(),
          position: z.number().int().positive(),
          archivedAt: timestampSchema.nullable(),
          createdAt: timestampSchema,
          updatedAt: timestampSchema,
          customIcon: customIconSchema.nullable()
        })
        .strict()
    ),
    labels: z.array(
      z
        .object({
          id: idSchema,
          listId: idSchema.nullable(),
          name: nameSchema,
          colorToken: storedTextSchema.nullable(),
          icon: iconNameSchema.nullable(),
          position: z.number().int().positive(),
          archivedAt: timestampSchema.nullable(),
          createdAt: timestampSchema,
          updatedAt: timestampSchema,
          customIcon: customIconSchema.nullable()
        })
        .strict()
    ),
    statusCatalogs: z.array(
      z
        .object({
          id: idSchema,
          listId: idSchema.nullable(),
          inherited: z.boolean(),
          enabled: z.boolean().nullable(),
          assignByDefault: z.boolean().nullable(),
          statuses: z.array(
            z
              .object({
                id: idSchema,
                name: nameSchema,
                colorToken: storedTextSchema.nullable(),
                category: storedTextSchema,
                isDefault: z.boolean(),
                position: z.number().int().min(0)
              })
              .strict()
          )
        })
        .strict()
    ),
    savedViews: z.array(
      z
        .object({
          id: idSchema,
          name: nameSchema,
          definition: z.json(),
          position: z.number().int().positive(),
          archivedAt: timestampSchema.nullable(),
          createdAt: timestampSchema,
          updatedAt: timestampSchema
        })
        .strict()
    ),
    recurrenceSeries: z.array(
      z
        .object({
          id: idSchema,
          status: storedTextSchema,
          timezone: z.string().min(1).max(100),
          anchorKind: storedTextSchema,
          rule: z.json(),
          template: z.json(),
          exceptionDates: z.array(dateOnlySchema),
          createdAt: timestampSchema,
          updatedAt: timestampSchema
        })
        .strict()
    ),
    tasks: z.array(accountExportTaskSchemaV1)
  })
  .strict();

export const accountExportInputSchemaV1 = z.object({}).strict();

export const accountExportOutputSchemaV1 = z
  .object({
    format: z.literal(ACCOUNT_EXPORT_FORMAT),
    schemaVersion: z.literal(ACCOUNT_EXPORT_SCHEMA_VERSION),
    exportedAt: timestampSchema,
    access: z
      .object({
        canWrite: z.boolean(),
        entitlementState: z.enum([
          "trialing",
          "active",
          "canceling",
          "past_due_grace",
          "read_only"
        ]),
        entitlementReason: z.enum([
          "alpha",
          "trial",
          "paid",
          "canceling",
          "payment_grace",
          "trial_expired",
          "subscription_inactive"
        ]),
        expiresAt: timestampSchema.nullable()
      })
      .strict(),
    ...accountExportSnapshotSchemaV1.shape,
    profile: profileSchema
  })
  .strict();

export type AccountExportSnapshot = z.input<typeof accountExportSnapshotSchemaV1>;
export type AccountExportInput = z.output<typeof accountExportInputSchemaV1>;
export type AccountExportOutput = z.output<typeof accountExportOutputSchemaV1>;

export const accountExportCapabilitySchemasById = {
  "account.export_v1": {
    input: accountExportInputSchemaV1,
    output: accountExportOutputSchemaV1
  }
} as const;

export type AccountExportCapabilityId = keyof typeof accountExportCapabilitySchemasById;
