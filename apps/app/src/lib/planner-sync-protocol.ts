import { z } from "zod";

import { POSITION_KEY_PATTERN } from "./planner-position";

export const PLANNER_SYNC_SCHEMA_VERSION = 1 as const;
export const PLANNER_SYNC_BATCH_LIMIT = 25;
export const PLANNER_SYNC_CHANGE_LIMIT = 100;
export const PLANNER_SYNC_MAX_REQUEST_BYTES = 384 * 1024;

/**
 * Additive protocol revision inside schema version 1. Revision 1 is every
 * browser that predates this header: it parses responses strictly and treats
 * any non-2xx answer as fatal. Revision 2 parses responses tolerantly, settles
 * per-mutation validation results, and understands typed recovery codes.
 */
export const PLANNER_SYNC_CLIENT_REVISION = 2;
/**
 * The first client revision that can receive entity changes and continuations
 * that page inside a revision group's entity rows (ADR 0055). A server sends
 * `afterEntity` only to clients at or above it, because the continuation
 * schema is strict in every earlier browser.
 */
export const PLANNER_SYNC_ENTITY_CLIENT_REVISION = 3;
/** The oldest client revision this server still serves. Raise only with a reload path. */
export const PLANNER_SYNC_MINIMUM_CLIENT_REVISION = 1;
export const PLANNER_SYNC_CLIENT_REVISION_HEADER = "x-uredan-sync-client";
export const PLANNER_SYNC_SERVER_REVISION_HEADER = "x-uredan-sync-server";
/**
 * Opaque identity of the change at the replica's cursor revision. A restored
 * database can reuse revision numbers; a different identity at the same
 * revision means the cursor belongs to another history and must reset.
 */
export const PLANNER_SYNC_CURSOR_ANCHOR_HEADER = "x-uredan-sync-cursor-anchor";
const CURSOR_ANCHOR_PATTERN = /^[a-f0-9]{32}$/;

export function parsePlannerSyncCursorAnchor(value: string | null | undefined): string | null {
  const anchor = value?.trim().toLowerCase() ?? "";
  return CURSOR_ANCHOR_PATTERN.test(anchor) ? anchor : null;
}
/** Typed, recoverable sync error codes carried in a non-2xx JSON body. */
export const PLANNER_SYNC_ERROR_CODES = {
  cursorReset: "cursor-reset",
  clientUpdateRequired: "client-update-required"
} as const;

const PROTOCOL_REVISION_PATTERN = /^[1-9]\d{0,5}$/;

/** A missing or malformed header identifies a legacy revision-1 browser. */
export function parsePlannerSyncProtocolRevision(value: string | null | undefined): number {
  return value && PROTOCOL_REVISION_PATTERN.test(value.trim()) ? Number(value.trim()) : 1;
}

/** Optional error detail; never a receipt or proof that earlier changes rolled back. */
export const plannerSyncFailureSchema = z
  .object({ phase: z.literal("mutation"), mutationId: z.uuid() })
  .strict();

/** Tolerant error envelope: newer servers may add fields and codes. */
export const plannerSyncErrorBodySchema = z.object({
  error: z.string().max(500).optional().catch(undefined),
  code: z.string().max(64).optional().catch(undefined),
  failure: z.unknown().optional()
});

const POSTGRES_BIGINT_MAX = 9_223_372_036_854_775_807n;

type SchemaMode = "strict" | "tolerant";

/**
 * Requests and server-authored responses stay strict. Browsers parse
 * responses tolerantly so an additive server field never blocks a deployed tab.
 */
function objectSchema<Shape extends z.ZodRawShape>(mode: SchemaMode, shape: Shape) {
  return (mode === "strict" ? z.strictObject(shape) : z.object(shape)) as z.ZodObject<Shape>;
}

/**
 * Collects presentation fields that a tolerant parse replaced with a safe
 * fallback. Only `parsePlannerSyncResponse` sets it, around a synchronous
 * parse, so parses can never interleave on it.
 */
let degradationSink: string[] | null = null;

/**
 * In tolerant mode, an unknown presentation value falls back instead of
 * rejecting the whole response. Structural fields never use this wrapper.
 */
function degradable<Schema extends z.ZodType>(
  mode: SchemaMode,
  schema: Schema,
  fallback: z.output<Schema>,
  label: string
): Schema {
  if (mode === "strict") return schema;
  return schema.catch(() => {
    degradationSink?.push(label);
    return fallback;
  }) as unknown as Schema;
}

const REVISION_PATTERN = /^(0|[1-9]\d*)$/;
// Zod runs every check, so the BigInt bound must not throw on a failed pattern.
const revisionSchema = z
  .string()
  .regex(REVISION_PATTERN)
  .max(19)
  .refine(
    (value) => !REVISION_PATTERN.test(value) || BigInt(value) <= POSTGRES_BIGINT_MAX,
    "Revision exceeds BIGINT."
  );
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

function syncTaskLabelSchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    id: z.uuid(),
    name: z.string().trim().min(1).max(100)
  });
}

function syncTaskStatusSchemaFor(mode: SchemaMode) {
  return objectSchema(mode, {
    id: z.uuid(),
    name: z.string().trim().min(1).max(100),
    colorToken: z.enum(["stone", "blue", "teal", "green", "amber", "orange", "rose", "violet"]),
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
        degradationSink?.push("task.workSessions");
        return [];
      })
    )
    .default([]) as unknown as typeof strict;
}

/** Entity kind tokens match the receipt token pattern (ADR 0055). */
export const SYNC_ENTITY_KIND_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
/**
 * `afterTaskId` of a continuation positioned inside a group's entity rows.
 * Those rows follow all of the group's task rows, so the task position is
 * complete and the server ignores it.
 */
export const SYNC_CONTINUATION_ENTITY_TASK_ID = "00000000-0000-0000-0000-000000000000";

const syncContinuationSchema = z
  .object({
    revision: revisionSchema,
    afterTaskId: z.uuid(),
    /**
     * Revision 3 and later: the last entity row served from this revision
     * group. Only clients at `PLANNER_SYNC_ENTITY_CLIENT_REVISION` or above
     * receive it; servers accept it from any request, so a rollback to a
     * release that serves no entities still continues the group.
     */
    afterEntity: z
      .object({
        kind: z.string().regex(SYNC_ENTITY_KIND_PATTERN),
        id: z.uuid()
      })
      .strict()
      .optional()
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

const syncTaskObjectSchema = syncTaskObjectSchemaFor("strict");

function syncTaskSchemaFor(mode: SchemaMode) {
  return syncTaskObjectSchemaFor(mode).refine(hasExclusivePlacement, {
    message: "A task cannot have both a planned day and a weekly backlog.",
    path: ["backlogWeekStart"]
  });
}

export const syncTaskSchema = syncTaskSchemaFor("strict");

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
      labels: z.array(syncTaskLabelSchemaFor("strict")).max(100),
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

/** The mutation kinds this build can apply; anything else is settled as invalid. */
export const SYNC_MUTATION_KINDS = [
  "create",
  "patch",
  "set-completion",
  "correct-completed-timeline",
  "place",
  "assign-list",
  "set-labels",
  "delete"
] as const satisfies readonly z.infer<typeof strictSyncMutationSchema>["kind"][];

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

/**
 * The server validates the request envelope strictly but each mutation on its
 * own, so one invalid or newer mutation cannot block the valid ones beside it.
 * Every item must still carry a mutation ID so its result can be addressed.
 */
export const plannerSyncRequestEnvelopeSchema = z
  .object({
    schemaVersion: z.literal(PLANNER_SYNC_SCHEMA_VERSION),
    scopeToken: z.string().regex(/^[a-f0-9]{64}$/),
    cursor: revisionSchema.nullable(),
    continuation: syncContinuationSchema.nullable(),
    mutations: z.array(z.looseObject({ mutationId: z.uuid() })).max(PLANNER_SYNC_BATCH_LIMIT)
  })
  .strict()
  .refine(
    ({ continuation, mutations }) => continuation === null || mutations.length === 0,
    "A continued pull cannot upload mutations."
  );

/** Fields that let the server store a receipt for a mutation it cannot apply. */
export const syncMutationReceiptIdentitySchema = z.object({
  mutationId: z.uuid(),
  clientId: z.uuid(),
  clientSequence: revisionSchema,
  taskId: z.uuid()
});

function syncChangeSchemaFor(mode: SchemaMode) {
  return z.discriminatedUnion("kind", [
    objectSchema(mode, {
      kind: z.literal("upsert"),
      revision: revisionSchema,
      task: syncTaskSchemaFor(mode)
    }),
    objectSchema(mode, {
      kind: z.literal("delete"),
      revision: revisionSchema,
      taskId: z.uuid()
    })
  ]);
}

export const syncChangeSchema = syncChangeSchemaFor("strict");

function syncMutationResultSchemaFor(mode: SchemaMode) {
  return z.discriminatedUnion("status", [
    objectSchema(mode, {
      mutationId: z.uuid(),
      status: z.enum(["applied", "duplicate"]),
      revision: revisionSchema.nullable()
    }),
    objectSchema(mode, {
      mutationId: z.uuid(),
      status: z.literal("conflict"),
      // An unknown conflict reason still settles as a reviewable conflict.
      reason: degradable(
        mode,
        z.enum(["changed-field", "deleted", "already-exists"]),
        "changed-field",
        "result.conflict.reason"
      ),
      fields: z.array(z.string().min(1).max(50)).max(10),
      serverTask: syncTaskSchemaFor(mode).nullable()
    }),
    objectSchema(mode, {
      mutationId: z.uuid(),
      status: z.literal("rejected"),
      // An unknown rejection is still permanent; describe it generically.
      reason: degradable(
        mode,
        z.enum(["read-only", "not-found", "invalid"]),
        "invalid",
        "result.rejected.reason"
      )
    })
  ]);
}

export const syncMutationResultSchema = syncMutationResultSchemaFor("strict");

const entitlementStateSchema = z.enum(["trialing", "active", "past_due", "expired", "read_only"]);

function plannerSyncResponseSchemaFor<State extends z.ZodType<string>>(
  mode: SchemaMode,
  entitlementState: State
) {
  return objectSchema(mode, {
    schemaVersion: z.literal(PLANNER_SYNC_SCHEMA_VERSION),
    results: z.array(syncMutationResultSchemaFor(mode)),
    changes: z.array(syncChangeSchemaFor(mode)).max(PLANNER_SYNC_CHANGE_LIMIT),
    cursor: revisionSchema,
    continuation: syncContinuationSchema.nullable(),
    hasMore: z.boolean(),
    serverNow: instantSchema,
    entitlement: objectSchema(mode, {
      state: entitlementState,
      canWrite: z.boolean(),
      writeEndsAt: instantSchema.nullable()
    })
  });
}

export const plannerSyncResponseSchema = plannerSyncResponseSchemaFor(
  "strict",
  entitlementStateSchema
);
// `canWrite` is the entitlement authority; an unknown state only relabels it.
const tolerantPlannerSyncResponseSchema = plannerSyncResponseSchemaFor(
  "tolerant",
  z.string().max(64)
);

export type PlannerSyncResponseParseResult =
  | {
      status: "compatible";
      response: PlannerSyncResponse;
      /** Presentation fields that fell back because this build does not know their value. */
      degraded: string[];
    }
  | {
      /** A structural value this build cannot apply, such as a new change kind. */
      status: "incompatible";
      issueCount: number;
    };

/**
 * Parses a sync response the way a deployed browser must: unknown object keys
 * are ignored, unknown presentation values fall back, and anything this build
 * cannot apply is reported as incompatible instead of throwing.
 */
export function parsePlannerSyncResponse(value: unknown): PlannerSyncResponseParseResult {
  const degraded: string[] = [];
  degradationSink = degraded;
  try {
    let parsed: ReturnType<typeof tolerantPlannerSyncResponseSchema.safeParse>;
    try {
      parsed = tolerantPlannerSyncResponseSchema.safeParse(value);
    } catch {
      // A refinement that throws is still an unreadable response, never a crash.
      return { status: "incompatible", issueCount: 1 };
    }
    if (!parsed.success) {
      return { status: "incompatible", issueCount: parsed.error.issues.length };
    }
    const entitlement = parsed.data.entitlement;
    const state = entitlementStateSchema.safeParse(entitlement.state);
    if (!state.success) degraded.push("entitlement.state");
    const response: PlannerSyncResponse = {
      ...parsed.data,
      entitlement: {
        ...entitlement,
        state: state.success ? state.data : entitlement.canWrite ? "active" : "read_only"
      }
    };
    return { status: "compatible", response, degraded: [...new Set(degraded)].sort() };
  } finally {
    degradationSink = null;
  }
}

export type SyncTask = z.infer<typeof syncTaskSchema>;
export type SyncMutation = z.infer<typeof syncMutationSchema>;
export type PlannerSyncRequest = z.infer<typeof plannerSyncRequestSchema>;
export type PlannerSyncRequestEnvelope = z.infer<typeof plannerSyncRequestEnvelopeSchema>;
export type SyncChange = z.infer<typeof syncChangeSchema>;
export type SyncMutationResult = z.infer<typeof syncMutationResultSchema>;
export type PlannerSyncResponse = z.infer<typeof plannerSyncResponseSchema>;
export type SyncContinuation = z.infer<typeof syncContinuationSchema>;
export type SyncRevision = z.infer<typeof revisionSchema>;
