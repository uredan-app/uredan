import { z } from "zod";

import {
  backlogWeekStartSchema,
  dateOnlySchema,
  degradable,
  dueTimeSchema,
  hasExclusivePlacement,
  instantSchema,
  nullableMinutesSchema,
  nullableNotesSchema,
  objectSchema,
  plannedStartMinutesSchema,
  positionKeySchema,
  recordDegradation,
  revisionSchema,
  taskPrioritySchema,
  type SchemaMode
} from "./primitives";

/** The synchronized task projection, shared by changes, conflicts, and the create mutation. */

export function syncTaskLabelSchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    id: z.uuid(),
    name: z.string().trim().min(1).max(100)
  });
}

/** The colour tokens of a status definition (ADR 0032). */
export const syncStatusColorTokenSchema = z.enum([
  "stone",
  "blue",
  "teal",
  "green",
  "amber",
  "orange",
  "rose",
  "violet"
]);

function syncTaskStatusSchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    id: z.uuid(),
    name: z.string().trim().min(1).max(100),
    colorToken: syncStatusColorTokenSchema,
    category: z.enum(["not_started", "in_progress", "complete"]),
    isDefault: z.boolean(),
    position: z.number().int().min(0).max(19)
  });
}

function syncTaskReminderSchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    localDate: dateOnlySchema,
    localTime: dueTimeSchema,
    timezone: z.string().trim().min(1).max(100),
    status: z.enum(["scheduled", "suspended"])
  });
}

function syncChecklistTaskItemSchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    id: z.uuid(),
    taskId: z.uuid().nullable(),
    title: z.string().trim().min(1).max(500),
    completed: z.boolean(),
    version: z.number().int().nonnegative()
  });
}

function syncRecurrencePreviewTemplateSchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    title: z.string().trim().min(1).max(500),
    notes: nullableNotesSchema,
    plannedMinutes: nullableMinutesSchema,
    priority: taskPrioritySchema,
    listId: z.uuid().nullable(),
    labelIds: z.array(z.uuid()).max(100),
    checklistTotal: z.number().int().min(0).max(100),
    reminder: objectSchema(mode, {
      dayOffsetFromAnchor: z.number().int().min(-365).max(365),
      localTime: dueTimeSchema,
      timezone: z.string().trim().min(1).max(100)
    }).nullable()
  });
}

function syncTaskAttachmentPreviewSchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    id: z.uuid(),
    filename: z.string().trim().min(1).max(240),
    contentType: z.string().trim().min(1).max(200)
  });
}

function syncTaskOriginSchemaFor(mode: SchemaMode) {
  return z.discriminatedUnion("kind", [
    objectSchema(mode, {
      kind: z.literal("google_calendar"),
      externalHref: z.url().max(4_096).nullable()
    }),
    objectSchema(mode, {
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
    }),
    objectSchema(mode, {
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
  ]);
}

const syncTaskWorkSessionReferenceUrlSchema = z
  .url()
  .max(2_048)
  .refine((value) => {
    const url = new URL(value);
    return ["https:", "codex:"].includes(url.protocol) && !url.username && !url.password;
  }, "Work-session links must use HTTPS or the Codex app scheme without credentials.");

function syncTaskWorkSessionSchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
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
  });
}

function syncTaskWorkSessionsSchemaFor(mode: SchemaMode) {
  const session = syncTaskWorkSessionSchemaFor(mode);
  const strict = z.array(session).max(100).default([]);
  if (mode === "strict") return strict;
  // One unknown session role or status must not hide the task or its siblings.
  return z
    .array(z.unknown())
    .max(100)
    .transform((items) =>
      items.flatMap((item) => {
        const parsed = session.safeParse(item);
        if (parsed.success) return [parsed.data];
        recordDegradation("task.workSessions");
        return [];
      })
    )
    .default([]) as unknown as typeof strict;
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

function syncTaskObjectSchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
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
    checklistProgress: objectSchema(mode, {
      completed: z.number().int().nonnegative(),
      total: z.number().int().positive().max(100)
    })
      .refine(({ completed, total }) => completed <= total)
      .nullable()
      .default(null),
    checklistPlannedMinutes: z.number().int().nonnegative().max(144_000).nullable().default(null),
    checklistItems: z.array(syncChecklistTaskItemSchemaFor(mode)).max(100).optional(),
    labels: z.array(syncTaskLabelSchemaFor(mode)).max(100).default([]),
    status: degradable(mode, syncTaskStatusSchemaFor(mode).optional(), undefined, "task.status"),
    statusOptions: degradable(
      mode,
      z.array(syncTaskStatusSchemaFor(mode)).min(2).max(20).optional(),
      undefined,
      "task.statusOptions"
    ),
    workSessions: syncTaskWorkSessionsSchemaFor(mode),
    recurrenceStatus: degradable(
      mode,
      z.enum(["active", "paused"]).nullable().default(null),
      null,
      "task.recurrenceStatus"
    ),
    recurrenceFutureDates: degradable(
      mode,
      z.array(dateOnlySchema).max(28).optional(),
      undefined,
      "task.recurrenceFutureDates"
    ),
    recurrencePreviewTemplate: degradable(
      mode,
      syncRecurrencePreviewTemplateSchemaFor(mode).optional(),
      undefined,
      "task.recurrencePreviewTemplate"
    ),
    reminder: degradable(
      mode,
      syncTaskReminderSchemaFor(mode).nullable().default(null),
      null,
      "task.reminder"
    ),
    attachmentPreview: degradable(
      mode,
      syncTaskAttachmentPreviewSchemaFor(mode).nullable().optional(),
      undefined,
      "task.attachmentPreview"
    ),
    origin: degradable(
      mode,
      syncTaskOriginSchemaFor(mode).nullable().optional(),
      null,
      "task.origin"
    ),
    revision: revisionSchema,
    createdAt: instantSchema,
    updatedAt: instantSchema
  });
}

export const syncTaskObjectSchema = syncTaskObjectSchemaFor("strict");

export function syncTaskSchemaFor(mode: SchemaMode) {
  return syncTaskObjectSchemaFor(mode).refine(hasExclusivePlacement, {
    message: "A task cannot have both a planned day and a weekly backlog.",
    path: ["backlogWeekStart"]
  });
}

export const syncTaskSchema = syncTaskSchemaFor("strict");

/**
 * A status definition as the task projection carries it. `set-status`
 * (ADR 0032, 2026-11-08 amendment) sends the chosen definition in this shape,
 * so a replica can show it before the next pull.
 */
export const syncTaskStatusSchema = syncTaskStatusSchemaFor("strict");
