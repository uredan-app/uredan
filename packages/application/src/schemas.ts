import { z } from "zod";

import { TASK_NOTES_MAX_LENGTH, TASK_TITLE_MAX_LENGTH } from "./task-content-limits";

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DAY_IN_MILLISECONDS = 86_400_000;

function parseDateOnly(value: string): Date {
  if (!DATE_ONLY_PATTERN.test(value)) {
    throw new RangeError("Expected a date-only value.");
  }

  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year!, month! - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month! - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new RangeError("Expected a valid calendar date.");
  }
  return parsed;
}

export const dateOnlySchema = z
  .string()
  .regex(DATE_ONLY_PATTERN)
  .refine(
    (value) => {
      try {
        parseDateOnly(value);
        return true;
      } catch {
        return false;
      }
    },
    { message: "Expected a valid calendar date in YYYY-MM-DD format." }
  );

export const backlogWeekStartSchema = dateOnlySchema.refine(
  (value) => parseDateOnly(value).getUTCDay() === 1,
  { message: "A weekly backlog must start on Monday." }
);

export const ianaTimezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine(
    (value) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: value }).format();
        return value === "UTC" || value.includes("/");
      } catch {
        return false;
      }
    },
    { message: "Expected a valid IANA timezone, such as Europe/Zagreb." }
  )
  .overwrite(
    (value) => new Intl.DateTimeFormat("en", { timeZone: value }).resolvedOptions().timeZone
  );

export const taskPrioritySchema = z.enum(["none", "low", "medium", "high"]);
export const colorModeSchema = z.enum(["system", "light", "dark"]);
export const visualThemeSchema = z.enum(["neutral", "ocean", "violet", "aurora", "ember", "time"]);

export const applicationScopeSchema = z.enum([
  "tasks:read",
  "tasks:write",
  "tasks:delete",
  "preferences:read",
  "preferences:write",
  "calendar:read",
  "calendar:write",
  "work-sources:read",
  "external-drafts:write",
  "external-issue-reviews:read",
  "external-issues:write"
]);

export const applicationScopes = applicationScopeSchema.options;

const braindumpPlacementSchema = z.object({ kind: z.literal("braindump") }).strict();
const datePlacementSchema = z
  .object({
    kind: z.literal("date"),
    plannedDate: dateOnlySchema
  })
  .strict();
const backlogPlacementSchema = z
  .object({
    kind: z.literal("backlog"),
    backlogWeekStart: backlogWeekStartSchema
  })
  .strict();

export const taskPlacementSchema = z.discriminatedUnion("kind", [
  braindumpPlacementSchema,
  datePlacementSchema,
  backlogPlacementSchema
]);

export const opaqueCursorSchema = z.string().trim().min(1).max(2048);

const taskListFilterSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("default") }).strict(),
  z.object({ kind: z.literal("all") }).strict(),
  z.object({ kind: z.literal("today") }).strict(),
  z.object({ kind: z.literal("braindump") }).strict(),
  z
    .object({
      kind: z.literal("placement"),
      placement: taskPlacementSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("range"),
      startDate: dateOnlySchema,
      endDate: dateOnlySchema,
      includeBraindump: z.boolean().optional().default(false)
    })
    .strict()
    .superRefine(({ startDate, endDate }, context) => {
      const inclusiveDays =
        (parseDateOnly(endDate).getTime() - parseDateOnly(startDate).getTime()) /
          DAY_IN_MILLISECONDS +
        1;
      if (inclusiveDays < 1) {
        context.addIssue({
          code: "custom",
          message: "The range end date must be on or after its start date.",
          path: ["endDate"]
        });
      } else if (inclusiveDays > 31) {
        context.addIssue({
          code: "custom",
          message: "A task range can include at most 31 local days.",
          path: ["endDate"]
        });
      }
    })
]);

export const tasksListInputSchema = z
  .object({
    filter: taskListFilterSchema.optional().default({ kind: "default" }),
    completed: z.boolean().optional(),
    query: z.string().trim().min(1).max(240).optional(),
    limit: z.number().int().min(1).max(100).optional().default(50),
    cursor: opaqueCursorSchema.nullable().optional().default(null)
  })
  .strict();

export const taskGetInputSchema = z.object({ taskId: z.uuid() }).strict();

const taskEditableFieldSchemas = {
  title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH).optional(),
  notes: z.string().max(TASK_NOTES_MAX_LENGTH).nullable().optional(),
  plannedMinutes: z.number().int().min(1).max(1440).nullable().optional(),
  priority: taskPrioritySchema.optional()
} as const;

export const taskCreateInputSchema = z
  .object({
    title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH),
    notes: z.string().max(TASK_NOTES_MAX_LENGTH).nullable().optional().default(null),
    plannedMinutes: z.number().int().min(1).max(1440).nullable().optional().default(null),
    priority: taskPrioritySchema.optional().default("none"),
    placement: taskPlacementSchema.optional().default({ kind: "braindump" })
  })
  .strict();

export const taskUpdateInputSchema = z
  .object({
    taskId: z.uuid(),
    ...taskEditableFieldSchemas
  })
  .strict()
  .refine(
    (value) =>
      value.title !== undefined ||
      value.notes !== undefined ||
      value.plannedMinutes !== undefined ||
      value.priority !== undefined,
    {
      message: "At least one task field must be supplied."
    }
  );

/**
 * Compatibility operation for the browser's existing PATCH contract. MCP
 * keeps content updates and semantic moves as separate public capabilities,
 * while this schema preserves the browser's historical atomic content +
 * placement transaction.
 */
export const taskAtomicUpdateInputSchema = z
  .object({
    taskId: z.uuid(),
    ...taskEditableFieldSchemas,
    placement: taskPlacementSchema.optional()
  })
  .strict()
  .refine(
    (value) =>
      value.title !== undefined ||
      value.notes !== undefined ||
      value.plannedMinutes !== undefined ||
      value.priority !== undefined ||
      value.placement !== undefined,
    {
      message: "At least one task field or placement must be supplied."
    }
  );

export const taskSetCompletedInputSchema = z
  .object({
    taskId: z.uuid(),
    completed: z.boolean()
  })
  .strict();

function validateAnchors(
  value: { taskId: string; beforeId: string | null; afterId: string | null },
  context: z.RefinementCtx
) {
  if (value.beforeId === value.taskId || value.afterId === value.taskId) {
    context.addIssue({
      code: "custom",
      message: "A task cannot be its own ordering anchor.",
      path: [value.beforeId === value.taskId ? "beforeId" : "afterId"]
    });
  }
  if (value.beforeId !== null && value.beforeId === value.afterId) {
    context.addIssue({
      code: "custom",
      message: "Before and after anchors must identify different tasks.",
      path: ["afterId"]
    });
  }
}

export const taskMoveInputSchema = z
  .object({
    taskId: z.uuid(),
    placement: taskPlacementSchema,
    beforeId: z.uuid().nullable().optional().default(null),
    afterId: z.uuid().nullable().optional().default(null)
  })
  .strict()
  .superRefine(validateAnchors);

export const taskReorderInputSchema = z
  .object({
    taskId: z.uuid(),
    beforeId: z.uuid().nullable().optional().default(null),
    afterId: z.uuid().nullable().optional().default(null)
  })
  .strict()
  .superRefine(validateAnchors);

export const taskDeleteInputSchema = z.object({ taskId: z.uuid() }).strict();

export const preferencesGetInputSchema = z.object({}).strict();

export const preferencesUpdateInputSchema = z
  .object({
    timezone: ianaTimezoneSchema.optional(),
    colorMode: colorModeSchema.optional(),
    visualTheme: visualThemeSchema.optional()
  })
  .strict()
  .refine(
    ({ timezone, colorMode, visualTheme }) =>
      timezone !== undefined || colorMode !== undefined || visualTheme !== undefined,
    { message: "At least one preference must be supplied." }
  );

export const weeklyReviewStatusInputSchema = z.object({}).strict();

export const weeklyReviewCompleteInputSchema = z
  .object({
    reviewWeekStart: backlogWeekStartSchema
  })
  .strict();

export const taskSchema = z
  .object({
    id: z.uuid(),
    // Persisted and offline-sync records predate the current UI input limits.
    // Keep output decoding backward-compatible with those storage contracts.
    title: z.string().trim().min(1).max(500),
    notes: z.string().max(10_000).nullable(),
    plannedMinutes: z.number().int().min(1).max(1440).nullable(),
    priority: taskPrioritySchema,
    placement: taskPlacementSchema,
    completed: z.boolean(),
    completedAt: z.iso.datetime({ offset: true }).nullable(),
    rolloverCount: z.number().int().min(0),
    createdAt: z.iso.datetime({ offset: true }),
    updatedAt: z.iso.datetime({ offset: true })
  })
  .strict()
  .refine(({ completed, completedAt }) => completed === (completedAt !== null), {
    message: "Task completion and completion timestamp must agree.",
    path: ["completedAt"]
  });

export const localPlannerContextSchema = z
  .object({
    today: dateOnlySchema,
    timezone: ianaTimezoneSchema,
    readOnly: z.boolean()
  })
  .strict();

export const tasksListOutputSchema = z
  .object({
    tasks: z.array(taskSchema),
    nextCursor: opaqueCursorSchema.nullable(),
    context: localPlannerContextSchema
  })
  .strict();

export const taskGetOutputSchema = z
  .object({
    task: taskSchema,
    context: localPlannerContextSchema
  })
  .strict();

export const taskMutationOutputSchema = z.object({ task: taskSchema }).strict();

export const taskDeleteOutputSchema = z
  .object({
    deleted: z.literal(true),
    taskId: z.uuid()
  })
  .strict();

export const preferencesSchema = z
  .object({
    timezone: ianaTimezoneSchema,
    colorMode: colorModeSchema,
    visualTheme: visualThemeSchema
  })
  .strict();

export const preferencesOutputSchema = z.object({ preferences: preferencesSchema }).strict();

export const weeklyReviewStatusOutputSchema = z
  .object({
    currentWeekStart: backlogWeekStartSchema,
    completedWeekStart: backlogWeekStartSchema.nullable()
  })
  .strict();

export const weeklyReviewCompleteOutputSchema = z
  .object({
    completedWeekStart: backlogWeekStartSchema
  })
  .strict();

export type ApplicationScope = z.output<typeof applicationScopeSchema>;
export type TaskPlacement = z.output<typeof taskPlacementSchema>;
export type TaskPriority = z.output<typeof taskPrioritySchema>;
export type TasksListInput = z.input<typeof tasksListInputSchema>;
export type NormalizedTasksListInput = z.output<typeof tasksListInputSchema>;
export type TaskGetInput = z.input<typeof taskGetInputSchema>;
export type TaskCreateInput = z.input<typeof taskCreateInputSchema>;
export type NormalizedTaskCreateInput = z.output<typeof taskCreateInputSchema>;
export type TaskUpdateInput = z.input<typeof taskUpdateInputSchema>;
export type NormalizedTaskUpdateInput = z.output<typeof taskUpdateInputSchema>;
export type TaskAtomicUpdateInput = z.input<typeof taskAtomicUpdateInputSchema>;
export type NormalizedTaskAtomicUpdateInput = z.output<typeof taskAtomicUpdateInputSchema>;
export type TaskSetCompletedInput = z.input<typeof taskSetCompletedInputSchema>;
export type TaskMoveInput = z.input<typeof taskMoveInputSchema>;
export type NormalizedTaskMoveInput = z.output<typeof taskMoveInputSchema>;
export type TaskReorderInput = z.input<typeof taskReorderInputSchema>;
export type NormalizedTaskReorderInput = z.output<typeof taskReorderInputSchema>;
export type TaskDeleteInput = z.input<typeof taskDeleteInputSchema>;
export type PreferencesGetInput = z.input<typeof preferencesGetInputSchema>;
export type PreferencesUpdateInput = z.input<typeof preferencesUpdateInputSchema>;
export type NormalizedPreferencesUpdateInput = z.output<typeof preferencesUpdateInputSchema>;
export type WeeklyReviewStatusInput = z.input<typeof weeklyReviewStatusInputSchema>;
export type WeeklyReviewCompleteInput = z.input<typeof weeklyReviewCompleteInputSchema>;
export type Task = z.output<typeof taskSchema>;
export type TasksListOutput = z.output<typeof tasksListOutputSchema>;
export type TaskGetOutput = z.output<typeof taskGetOutputSchema>;
export type TaskMutationOutput = z.output<typeof taskMutationOutputSchema>;
export type TaskDeleteOutput = z.output<typeof taskDeleteOutputSchema>;
export type Preferences = z.output<typeof preferencesSchema>;
export type PreferencesOutput = z.output<typeof preferencesOutputSchema>;
export type WeeklyReviewStatusOutput = z.output<typeof weeklyReviewStatusOutputSchema>;
export type WeeklyReviewCompleteOutput = z.output<typeof weeklyReviewCompleteOutputSchema>;
