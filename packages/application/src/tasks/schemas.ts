import { z } from "zod";

import { TASK_NOTES_MAX_LENGTH, TASK_TITLE_MAX_LENGTH } from "../task-content-limits";

const MAX_BATCH_SIZE = 100;
const MAX_LIST_REMOVAL_SCOPE = 10_000;

function isDateOnly(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

function addExactVersionIssues(
  resourceIds: readonly string[],
  versions: Readonly<Record<string, number>>,
  context: z.RefinementCtx,
  path: PropertyKey[]
): void {
  const uniqueResourceIds = new Set(resourceIds);
  const versionIds = Object.keys(versions);
  if (
    uniqueResourceIds.size !== resourceIds.length ||
    versionIds.length !== uniqueResourceIds.size ||
    versionIds.some((resourceId) => !uniqueResourceIds.has(resourceId))
  ) {
    context.addIssue({
      code: "custom",
      message: "Expected versions must exactly match the affected resource IDs.",
      path
    });
  }
}

export const dateOnlySchema = z.string().refine(isDateOnly, {
  message: "Expected a valid calendar date in YYYY-MM-DD format."
});

export const weeklyBacklogStartSchema = dateOnlySchema.refine(
  (value) => {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(Date.UTC(year!, month! - 1, day!)).getUTCDay() === 1;
  },
  { message: "A weekly backlog must start on Monday." }
);

export const dueTimeSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Expected a local time in HH:mm format.");

export const mutationIdSchema = z.uuid();
export const taskIdSchema = z.uuid();
export const taskListIdSchema = z.uuid();
export const taskVersionSchema = z.number().int().nonnegative();
export const taskListVersionSchema = z.number().int().positive();
export const taskPrioritySchema = z.enum(["none", "low", "medium", "high"]);

export const expectedTaskVersionsSchema = z
  .record(taskIdSchema, taskVersionSchema)
  .refine((versions) => Object.keys(versions).length <= MAX_BATCH_SIZE, {
    message: `At most ${MAX_BATCH_SIZE} task versions may be supplied.`
  });

const expectedListRemovalTaskVersionsSchema = z
  .record(taskIdSchema, taskVersionSchema)
  .refine((versions) => Object.keys(versions).length <= MAX_LIST_REMOVAL_SCOPE, {
    message: `At most ${MAX_LIST_REMOVAL_SCOPE} task versions may be supplied for List removal.`
  });

export const expectedTaskListVersionsSchema = z
  .record(taskListIdSchema, taskListVersionSchema)
  .refine((versions) => Object.keys(versions).length <= MAX_BATCH_SIZE, {
    message: `At most ${MAX_BATCH_SIZE} List versions may be supplied.`
  });

export const taskOrganizationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("braindump") }).strict(),
  z
    .object({
      kind: z.literal("list"),
      listId: taskListIdSchema
    })
    .strict()
]);

export const taskPlacementSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("none") }).strict(),
  z
    .object({
      kind: z.literal("planned_day"),
      date: dateOnlySchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("weekly_backlog"),
      weekStart: weeklyBacklogStartSchema
    })
    .strict()
]);

export const taskDueSchema = z
  .object({
    date: dateOnlySchema,
    time: dueTimeSchema.nullable().optional().default(null)
  })
  .strict();

const instantSchema = z.string().datetime({ offset: true });

export const taskLifecycleSchema = z.discriminatedUnion("state", [
  z
    .object({
      state: z.literal("active"),
      completedAt: z.null(),
      trashedAt: z.null()
    })
    .strict(),
  z
    .object({
      state: z.literal("completed"),
      completedAt: instantSchema,
      trashedAt: z.null()
    })
    .strict(),
  z
    .object({
      state: z.literal("trashed"),
      completedAt: instantSchema.nullable(),
      trashedAt: instantSchema
    })
    .strict()
]);

const taskTitleInputSchema = z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH);
const taskNotesInputSchema = z.string().max(TASK_NOTES_MAX_LENGTH).nullable();
const legacyTaskTitleSchema = z.string().trim().min(1).max(500);
const legacyTaskNotesSchema = z.string().max(10_000).nullable();
const plannedMinutesSchema = z.number().int().min(1).max(1440).nullable();

export const taskSchema = z
  .object({
    id: taskIdSchema,
    version: taskVersionSchema,
    title: legacyTaskTitleSchema,
    notes: legacyTaskNotesSchema,
    plannedMinutes: plannedMinutesSchema,
    priority: taskPrioritySchema,
    organization: taskOrganizationSchema,
    placement: taskPlacementSchema,
    due: taskDueSchema.nullable(),
    lifecycle: taskLifecycleSchema,
    rolloverCount: z.number().int().nonnegative(),
    createdAt: instantSchema,
    updatedAt: instantSchema
  })
  .strict();

export const taskListSchema = z
  .object({
    id: taskListIdSchema,
    name: z.string().trim().min(1).max(100),
    version: taskListVersionSchema,
    archivedAt: instantSchema.nullable(),
    createdAt: instantSchema,
    updatedAt: instantSchema
  })
  .strict();

export const taskListIconSchema = z.enum([
  "briefcase",
  "home",
  "shopping-cart",
  "heart-pulse",
  "book-open",
  "dumbbell",
  "plane",
  "calendar-days",
  "laptop",
  "code-2",
  "palette",
  "music",
  "camera",
  "gamepad-2",
  "car",
  "utensils",
  "coffee",
  "baby",
  "paw-print",
  "leaf",
  "wrench",
  "building-2",
  "wallet-cards",
  "users",
  "star"
]);

export const taskListColorTokenSchema = z.enum([
  "stone",
  "blue",
  "teal",
  "green",
  "amber",
  "orange",
  "rose",
  "violet"
]);

export const taskListV2Schema = taskListSchema
  .extend({
    icon: taskListIconSchema.nullable()
  })
  .strict();

export const taskListV3Schema = taskListV2Schema
  .extend({
    colorToken: taskListColorTokenSchema.nullable()
  })
  .strict();

export const taskListV4Schema = taskListV3Schema
  .extend({
    parentListId: taskListIdSchema.nullable()
  })
  .strict();

export const taskResultSchema = z.object({ task: taskSchema }).strict();
export const tasksResultSchema = z
  .object({ tasks: z.array(taskSchema).max(MAX_BATCH_SIZE) })
  .strict();
export const taskListResultSchema = z.object({ list: taskListSchema }).strict();
export const taskListV2ResultSchema = z.object({ list: taskListV2Schema }).strict();
export const taskListV3ResultSchema = z.object({ list: taskListV3Schema }).strict();
export const taskListV4ResultSchema = z.object({ list: taskListV4Schema }).strict();

const taskFieldsSchema = z
  .object({
    title: taskTitleInputSchema.optional(),
    notes: taskNotesInputSchema.optional(),
    plannedMinutes: plannedMinutesSchema.optional(),
    priority: taskPrioritySchema.optional()
  })
  .strict();

export const listTasksInputSchema = z
  .object({
    startDate: dateOnlySchema.optional(),
    days: z.number().int().min(1).max(31).default(7),
    limit: z.number().int().min(1).max(100).default(100),
    cursor: z.string().min(1).max(512).optional()
  })
  .strict();

export const taskQueryLabelSchema = z
  .object({
    id: z.uuid(),
    name: z.string().trim().min(1).max(100)
  })
  .strict();
export const taskChecklistProgressSchema = z
  .object({
    completed: z.number().int().nonnegative(),
    total: z.number().int().positive().max(100)
  })
  .strict()
  .refine(({ completed, total }) => completed <= total, {
    message: "Completed checklist items cannot exceed the checklist total."
  });
export const taskRecurrenceStatusSchema = z.enum(["active", "paused"]);
export const taskReminderSummarySchema = z
  .object({
    localDate: dateOnlySchema,
    localTime: dueTimeSchema,
    timezone: z.string().trim().min(1).max(100),
    status: z.enum(["scheduled", "suspended"])
  })
  .strict();
const taskSummarySchema = taskSchema.extend({
  checklistProgress: taskChecklistProgressSchema.nullable().default(null),
  labels: z.array(taskQueryLabelSchema).max(100).default([]),
  recurrenceStatus: taskRecurrenceStatusSchema.nullable().default(null),
  reminder: taskReminderSummarySchema.nullable().default(null)
});

export const listTasksOutputSchema = z
  .object({
    tasks: z.array(taskSummarySchema).max(100),
    nextCursor: z.string().min(1).max(512).nullable()
  })
  .strict();

export const taskQueryViewSchema = z.enum([
  "today",
  "upcoming",
  "all",
  "important",
  "overdue",
  "completed",
  "trash",
  "list"
]);

export const taskQuerySortSchema = z.enum([
  "default",
  "title_asc",
  "planned_asc",
  "due_asc",
  "priority_desc",
  "status_asc",
  "completed_desc",
  "created_desc"
]);

export const taskDueFilterSchema = z.enum(["none", "overdue", "today", "upcoming"]);
export const taskPlacementFilterSchema = z.enum(["unscheduled", "planned", "backlog"]);
export const taskLabelMatchSchema = z.enum(["any", "all"]);

export const taskQueryDateFilterSchema = z
  .object({
    field: z.enum(["planned_date", "due_date"]),
    operator: z.enum(["before", "on", "after", "between"]),
    date: dateOnlySchema,
    through: dateOnlySchema.optional()
  })
  .strict()
  .superRefine((filter, context) => {
    if (filter.operator === "between") {
      if (!filter.through || filter.through < filter.date) {
        context.addIssue({
          code: "custom",
          message: "A date range requires an ending date on or after its starting date.",
          path: ["through"]
        });
      }
    } else if (filter.through) {
      context.addIssue({
        code: "custom",
        message: "Only a date range can include an ending date.",
        path: ["through"]
      });
    }
  });

export const taskQueryFilterSchema = z.discriminatedUnion("field", [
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
        .array(taskListIdSchema)
        .min(1)
        .max(100)
        .refine((values) => new Set(values).size === values.length, {
          message: "List IDs must be unique."
        }),
      includeDescendants: z.boolean().optional()
    })
    .strict(),
  z
    .object({
      field: z.literal("label"),
      operator: z.enum(["has_any", "has_all"]),
      ids: z
        .array(z.uuid())
        .min(1)
        .max(100)
        .refine((values) => new Set(values).size === values.length, {
          message: "Label IDs must be unique."
        })
    })
    .strict(),
  z
    .object({
      field: z.literal("placement"),
      value: taskPlacementFilterSchema
    })
    .strict(),
  z
    .object({
      field: z.literal("due_state"),
      value: taskDueFilterSchema
    })
    .strict(),
  taskQueryDateFilterSchema,
  z
    .object({
      field: z.literal("priority"),
      values: z
        .array(taskPrioritySchema)
        .min(1)
        .max(4)
        .refine((values) => new Set(values).size === values.length, {
          message: "Priority values must be unique."
        })
    })
    .strict(),
  z
    .object({
      field: z.literal("completion"),
      value: z.enum(["active", "completed"])
    })
    .strict()
]);

export const queryTasksInputSchema = z
  .object({
    view: taskQueryViewSchema.default("all"),
    listId: taskListIdSchema.optional(),
    savedViewId: z.uuid().optional(),
    query: z.string().trim().max(500).default(""),
    includeDescendants: z.boolean().default(false),
    priority: taskPrioritySchema.optional(),
    due: taskDueFilterSchema.optional(),
    placement: taskPlacementFilterSchema.optional(),
    labelIds: z
      .array(z.uuid())
      .min(1)
      .max(100)
      .refine((values) => new Set(values).size === values.length, {
        message: "Label IDs must be unique."
      })
      .optional(),
    labelMatch: taskLabelMatchSchema.default("any"),
    filters: z
      .array(taskQueryFilterSchema)
      .max(9)
      .refine(
        (filters) => new Set(filters.map(({ field }) => field)).size === filters.length,
        "A task query can contain at most one filter for each field."
      )
      .default([]),
    sort: taskQuerySortSchema.default("default"),
    cursor: z.string().min(1).max(2_000).optional(),
    limit: z.number().int().min(1).max(100).default(50)
  })
  .strict()
  .superRefine(({ view, listId, includeDescendants }, context) => {
    if (view === "list" && listId === undefined) {
      context.addIssue({
        code: "custom",
        message: "A List ID is required for the List view.",
        path: ["listId"]
      });
    } else if (view !== "list" && listId !== undefined) {
      context.addIssue({
        code: "custom",
        message: "A List ID is valid only for the List view.",
        path: ["listId"]
      });
    }
    if (includeDescendants && view !== "list") {
      context.addIssue({
        code: "custom",
        message: "Including sublists is valid only for the List view.",
        path: ["includeDescendants"]
      });
    }
  });

export const queryTasksOutputSchema = z
  .object({
    tasks: z.array(taskSummarySchema).max(100),
    nextCursor: z.string().min(1).max(2_000).nullable(),
    total: z.number().int().nonnegative()
  })
  .strict();

export const getTaskInputSchema = z.object({ taskId: taskIdSchema }).strict();
export const getTaskOutputSchema = taskResultSchema;

export const createTaskInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    taskId: taskIdSchema.optional(),
    title: taskTitleInputSchema,
    notes: taskNotesInputSchema.optional().default(null),
    plannedMinutes: plannedMinutesSchema.optional().default(null),
    priority: taskPrioritySchema.optional().default("none"),
    organization: taskOrganizationSchema.optional().default({ kind: "braindump" }),
    placement: taskPlacementSchema.optional().default({ kind: "none" }),
    due: taskDueSchema.nullable().optional().default(null)
  })
  .strict();
export const createTaskOutputSchema = taskResultSchema;

export const updateTaskInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    taskId: taskIdSchema,
    expectedVersion: taskVersionSchema,
    changes: taskFieldsSchema.refine((value) => Object.keys(value).length > 0, {
      message: "At least one task field must be supplied."
    })
  })
  .strict();
export const updateTaskOutputSchema = taskResultSchema;

export const unlinkTaskCalendarOriginInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    taskId: taskIdSchema,
    expectedVersion: taskVersionSchema
  })
  .strict();
export const unlinkTaskCalendarOriginOutputSchema = taskResultSchema;

export const setTaskCompletedInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    taskId: taskIdSchema,
    expectedVersion: taskVersionSchema,
    completed: z.boolean()
  })
  .strict();
export const setTaskCompletedOutputSchema = taskResultSchema;

export const moveTaskInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    taskId: taskIdSchema,
    expectedVersion: taskVersionSchema,
    placement: taskPlacementSchema
  })
  .strict();
export const moveTaskOutputSchema = taskResultSchema;

const reorderTaskListSchema = z
  .object({
    placement: taskPlacementSchema,
    taskIds: z.array(taskIdSchema).max(MAX_BATCH_SIZE)
  })
  .strict();

export const reorderTaskInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    lists: z.array(reorderTaskListSchema).min(1).max(32),
    expectedVersions: expectedTaskVersionsSchema
  })
  .strict()
  .superRefine(({ lists, expectedVersions }, context) => {
    const placements = new Set<string>();
    const taskIds: string[] = [];
    for (const [listIndex, list] of lists.entries()) {
      const placement = JSON.stringify(list.placement);
      if (placements.has(placement)) {
        context.addIssue({
          code: "custom",
          message: "Each affected planning placement must appear exactly once.",
          path: ["lists", listIndex, "placement"]
        });
      }
      placements.add(placement);
      taskIds.push(...list.taskIds);
    }
    if (taskIds.length > MAX_BATCH_SIZE) {
      context.addIssue({
        code: "custom",
        message: `At most ${MAX_BATCH_SIZE} tasks may be reordered.`,
        path: ["lists"]
      });
    }
    addExactVersionIssues(taskIds, expectedVersions, context, ["expectedVersions"]);
  });
export const reorderTaskOutputSchema = tasksResultSchema;

export const assignTaskOrganizationInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    taskIds: z.array(taskIdSchema).min(1).max(MAX_BATCH_SIZE),
    organization: taskOrganizationSchema,
    expectedVersions: expectedTaskVersionsSchema,
    expectedListVersion: taskListVersionSchema.optional()
  })
  .strict()
  .superRefine(({ taskIds, organization, expectedVersions, expectedListVersion }, context) => {
    addExactVersionIssues(taskIds, expectedVersions, context, ["expectedVersions"]);
    if (organization.kind === "list" && expectedListVersion === undefined) {
      context.addIssue({
        code: "custom",
        message: "A target List version is required.",
        path: ["expectedListVersion"]
      });
    }
    if (organization.kind === "braindump" && expectedListVersion !== undefined) {
      context.addIssue({
        code: "custom",
        message: "Braindump assignment does not accept a List version.",
        path: ["expectedListVersion"]
      });
    }
  });
export const assignTaskOrganizationOutputSchema = tasksResultSchema;

export const reorderTaskOrganizationInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    organization: taskOrganizationSchema,
    taskIds: z.array(taskIdSchema).max(MAX_BATCH_SIZE),
    expectedVersions: expectedTaskVersionsSchema
  })
  .strict()
  .superRefine(({ taskIds, expectedVersions }, context) => {
    addExactVersionIssues(taskIds, expectedVersions, context, ["expectedVersions"]);
  });
export const reorderTaskOrganizationOutputSchema = tasksResultSchema;

export const setTaskDueInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    taskId: taskIdSchema,
    expectedVersion: taskVersionSchema,
    due: taskDueSchema
  })
  .strict();
export const setTaskDueOutputSchema = taskResultSchema;

export const plannedStartMinutesSchema = z.number().int().min(0).max(1439);
export const timelineEntrySchema = z
  .object({
    taskId: taskIdSchema,
    taskVersion: taskVersionSchema,
    plannedDate: dateOnlySchema,
    plannedStartMinutes: plannedStartMinutesSchema.nullable(),
    plannedMinutes: plannedMinutesSchema,
    dueTime: dueTimeSchema.nullable()
  })
  .strict();
export const getTimelineInputSchema = z.object({ date: dateOnlySchema }).strict();
export const getTimelineOutputSchema = z
  .object({ date: dateOnlySchema, entries: z.array(timelineEntrySchema).max(MAX_BATCH_SIZE) })
  .strict();
export const setTaskTimelineInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    taskId: taskIdSchema,
    expectedVersion: taskVersionSchema,
    plannedStartMinutes: plannedStartMinutesSchema.nullable()
  })
  .strict();
export const setTaskTimelineOutputSchema = z.object({ entry: timelineEntrySchema }).strict();
export const correctCompletedTimelineInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    taskId: taskIdSchema,
    expectedVersion: taskVersionSchema,
    plannedStartMinutes: plannedStartMinutesSchema,
    plannedMinutes: z.number().int().min(1).max(1440)
  })
  .strict()
  .refine(
    ({ plannedStartMinutes, plannedMinutes }) => plannedStartMinutes + plannedMinutes <= 1440,
    {
      message: "A completed Timeline correction must remain within its planned local day.",
      path: ["plannedMinutes"]
    }
  );
export const correctCompletedTimelineOutputSchema = taskResultSchema;
export const workingHoursSchema = z
  .object({
    startMinutes: z.number().int().min(0).max(1425).multipleOf(15),
    endMinutes: z.number().int().min(15).max(1440).multipleOf(15)
  })
  .strict()
  .refine(({ startMinutes, endMinutes }) => startMinutes < endMinutes, {
    message: "Working hours must end after they start.",
    path: ["endMinutes"]
  });
export const getWorkingHoursInputSchema = z.object({}).strict();
export const getWorkingHoursOutputSchema = z.object({ workingHours: workingHoursSchema }).strict();
export const updateWorkingHoursInputSchema = workingHoursSchema;
export const updateWorkingHoursOutputSchema = getWorkingHoursOutputSchema;
export const planningIncrementSchema = z.union([
  z.literal(5),
  z.literal(10),
  z.literal(15),
  z.literal(30),
  z.literal(60)
]);
export const getPlanningIncrementInputSchema = z.object({}).strict();
export const getPlanningIncrementOutputSchema = z
  .object({ planningIncrementMinutes: planningIncrementSchema })
  .strict();
export const updatePlanningIncrementInputSchema = z
  .object({ planningIncrementMinutes: planningIncrementSchema })
  .strict();
export const updatePlanningIncrementOutputSchema = getPlanningIncrementOutputSchema;
export const getAutomaticDurationInputSchema = z.object({}).strict();
export const getAutomaticDurationOutputSchema = z
  .object({ automaticDurationEnabled: z.boolean() })
  .strict();
export const updateAutomaticDurationInputSchema = z
  .object({ automaticDurationEnabled: z.boolean() })
  .strict();
export const updateAutomaticDurationOutputSchema = getAutomaticDurationOutputSchema;
export const dailyCapacitySchema = z.number().int().min(15).max(1440);
export const getDailyCapacityInputSchema = z.object({}).strict();
export const getDailyCapacityOutputSchema = z
  .object({ dailyCapacityMinutes: dailyCapacitySchema })
  .strict();
export const updateDailyCapacityInputSchema = z
  .object({ dailyCapacityMinutes: dailyCapacitySchema })
  .strict();
export const updateDailyCapacityOutputSchema = getDailyCapacityOutputSchema;
export const plannerQuickLinkIdSchema = z.union([
  z.enum([
    "smart:all",
    "smart:today",
    "smart:upcoming",
    "smart:important",
    "smart:overdue",
    "smart:completed",
    "priority:high",
    "priority:medium",
    "priority:low",
    "source:braindump",
    "source:github"
  ]),
  z.string().regex(/^list:\S{1,251}$/)
]);
export const plannerQuickLinkItemSchema = z
  .object({
    id: plannerQuickLinkIdSchema,
    dividerAbove: z.boolean(),
    displayEmptyDays: z.boolean()
  })
  .strict();
export const plannerQuickLinksPreferenceSchema = z
  .object({
    version: z.literal(1),
    items: z.array(plannerQuickLinkItemSchema).max(32),
    visible: z.boolean()
  })
  .strict()
  .superRefine(({ items }, context) => {
    const seen = new Set<string>();
    items.forEach((item, index) => {
      if (seen.has(item.id)) {
        context.addIssue({
          code: "custom",
          message: "Planner quick links must be unique.",
          path: ["items", index, "id"]
        });
      }
      seen.add(item.id);
    });
  });
export const getPlannerQuickLinksInputSchema = z.object({}).strict();
export const getPlannerQuickLinksOutputSchema = z
  .object({
    configured: z.boolean(),
    preference: plannerQuickLinksPreferenceSchema
  })
  .strict();
export const updatePlannerQuickLinksInputSchema = z
  .object({
    preference: plannerQuickLinksPreferenceSchema,
    initializeOnly: z.boolean().optional().default(false)
  })
  .strict();
export const updatePlannerQuickLinksOutputSchema = getPlannerQuickLinksOutputSchema;
export const dailyPlanningStepSchema = z.enum(["review", "choose", "estimate", "balance", "order"]);
export const dailyPlanningSessionSchema = z
  .object({
    localDate: dateOnlySchema,
    currentStep: dailyPlanningStepSchema,
    completedAt: z.iso.datetime().nullable(),
    version: z.number().int().positive()
  })
  .strict();
export const getDailyPlanningInputSchema = z.object({}).strict();
export const getDailyPlanningOutputSchema = z
  .object({
    localDate: dateOnlySchema,
    session: dailyPlanningSessionSchema.nullable()
  })
  .strict();
export const updateDailyPlanningInputSchema = z
  .object({
    currentStep: dailyPlanningStepSchema,
    completed: z.boolean(),
    expectedVersion: z.number().int().positive().optional()
  })
  .strict()
  .superRefine(({ completed, currentStep, expectedVersion }, context) => {
    if (expectedVersion === undefined && (completed || currentStep !== "review")) {
      context.addIssue({
        code: "custom",
        message: "Continuing daily planning requires its current version.",
        path: ["expectedVersion"]
      });
    }
  });
export const updateDailyPlanningOutputSchema = z
  .object({ session: dailyPlanningSessionSchema })
  .strict();

const versionedTaskMutationSchema = z
  .object({
    mutationId: mutationIdSchema,
    taskId: taskIdSchema,
    expectedVersion: taskVersionSchema
  })
  .strict();

export const clearTaskDueInputSchema = versionedTaskMutationSchema;
export const clearTaskDueOutputSchema = taskResultSchema;
export const trashTaskInputSchema = versionedTaskMutationSchema;
export const trashTaskOutputSchema = taskResultSchema;
export const restoreTaskInputSchema = versionedTaskMutationSchema;
export const restoreTaskOutputSchema = taskResultSchema;
export const deleteTaskInputSchema = versionedTaskMutationSchema;
export const deleteTaskOutputSchema = z
  .object({
    deleted: z.literal(true),
    taskId: taskIdSchema,
    version: taskVersionSchema
  })
  .strict();

const singleTaskSuggestionInputSchema = z
  .object({
    taskId: taskIdSchema,
    expectedVersion: taskVersionSchema
  })
  .strict();

export const taskSuggestionInputSchema = z.discriminatedUnion("kind", [
  singleTaskSuggestionInputSchema.extend({ kind: z.literal("duration") }).strict(),
  singleTaskSuggestionInputSchema.extend({ kind: z.literal("labels") }).strict(),
  z
    .object({
      kind: z.literal("grouping_title"),
      sourceTaskIds: z.array(taskIdSchema).min(2).max(MAX_BATCH_SIZE),
      expectedVersions: expectedTaskVersionsSchema
    })
    .strict()
    .superRefine(({ sourceTaskIds, expectedVersions }, context) => {
      addExactVersionIssues(sourceTaskIds, expectedVersions, context, ["expectedVersions"]);
    })
]);

export const taskSuggestionOutputSchema = z
  .object({
    suggestion: z.discriminatedUnion("kind", [
      z
        .object({
          kind: z.literal("duration"),
          taskId: taskIdSchema,
          taskVersion: taskVersionSchema,
          minutes: z.number().int().min(1).max(1440)
        })
        .strict(),
      z
        .object({
          kind: z.literal("labels"),
          taskId: taskIdSchema,
          taskVersion: taskVersionSchema,
          labels: z.array(taskQueryLabelSchema).max(3)
        })
        .strict(),
      z
        .object({
          kind: z.literal("grouping_title"),
          sourceTaskIds: z.array(taskIdSchema).min(2).max(MAX_BATCH_SIZE),
          title: taskTitleInputSchema
        })
        .strict()
    ])
  })
  .strict();

export const taskAttachmentSchema = z
  .object({
    id: z.uuid(),
    taskId: taskIdSchema,
    taskTitle: legacyTaskTitleSchema,
    taskCompleted: z.boolean(),
    taskTrashed: z.boolean(),
    filename: z.string().trim().min(1).max(240),
    contentType: z.string().trim().min(1).max(200),
    sizeBytes: z
      .number()
      .int()
      .min(1)
      .max(25 * 1024 * 1024),
    createdAt: instantSchema
  })
  .strict();

export const listTaskAttachmentsInputSchema = z
  .object({
    category: z.enum(["all", "photos", "files"]).default("all"),
    taskId: taskIdSchema.optional(),
    query: z.string().trim().max(240).default(""),
    cursor: z.string().min(1).max(512).optional(),
    limit: z.number().int().min(1).max(100).default(50)
  })
  .strict();

export const listTaskAttachmentsOutputSchema = z
  .object({
    attachments: z.array(taskAttachmentSchema).max(100),
    nextCursor: z.string().min(1).max(512).nullable(),
    total: z.number().int().nonnegative()
  })
  .strict();

const uploadedTaskAttachmentSourceSchema = z
  .object({
    kind: z.literal("uploaded_file"),
    pathname: z.string().min(1).max(1_000),
    filename: z.string().trim().min(1).max(240),
    contentType: z.string().trim().min(1).max(200),
    sizeBytes: z
      .number()
      .int()
      .min(1)
      .max(25 * 1024 * 1024)
  })
  .strict();

const imageUrlTaskAttachmentSourceSchema = z
  .object({
    kind: z.literal("image_url"),
    url: z
      .url()
      .max(2_000)
      .refine((value) => new URL(value).protocol === "https:", "Image URLs must use HTTPS.")
  })
  .strict();

export const addTaskAttachmentInputSchema = z
  .object({
    attachmentId: z.uuid(),
    taskId: taskIdSchema,
    source: z.discriminatedUnion("kind", [
      uploadedTaskAttachmentSourceSchema,
      imageUrlTaskAttachmentSourceSchema
    ])
  })
  .strict();

export const addTaskAttachmentOutputSchema = z
  .object({ attachment: taskAttachmentSchema })
  .strict();

export const removeTaskAttachmentInputSchema = z.object({ attachmentId: z.uuid() }).strict();

export const removeTaskAttachmentOutputSchema = z
  .object({ attachmentId: z.uuid(), removed: z.literal(true) })
  .strict();

const attachmentTaskVersionSchema = z.number().int().nonnegative();

/**
 * The task's version before the attachment write and the version the write left it at,
 * committed with it. An attachment that changes the task's preview image bumps it; any other
 * leaves it as it was. A caller that pins the task's version, such as `tasks.update` or an
 * issue review, adopts `taskVersion` only when `previousTaskVersion` is the version it holds;
 * otherwise another edit came between, and it reads the task again.
 */
const attachmentTaskVersionsShape = {
  previousTaskVersion: attachmentTaskVersionSchema,
  taskVersion: attachmentTaskVersionSchema
};

export const addTaskAttachmentV2OutputSchema = z
  .object({ attachment: taskAttachmentSchema, ...attachmentTaskVersionsShape })
  .strict();

export const removeTaskAttachmentV2OutputSchema = z
  .object({
    attachmentId: z.uuid(),
    removed: z.literal(true),
    ...attachmentTaskVersionsShape
  })
  .strict();

const taskListNameSchema = z.string().trim().min(1).max(100);

export const listTaskListsInputSchema = z
  .object({
    archived: z.boolean().default(false)
  })
  .strict();
export const listTaskListsOutputSchema = z
  .object({
    lists: z.array(taskListSchema).max(MAX_BATCH_SIZE)
  })
  .strict();
export const listTaskListsV2OutputSchema = z
  .object({
    lists: z.array(taskListV2Schema).max(MAX_BATCH_SIZE)
  })
  .strict();

export const listTaskListsV3OutputSchema = z
  .object({
    lists: z.array(taskListV3Schema).max(MAX_BATCH_SIZE)
  })
  .strict();

export const listTaskListsV4OutputSchema = z
  .object({
    lists: z.array(taskListV4Schema).max(MAX_BATCH_SIZE)
  })
  .strict();

export const createTaskListInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    name: taskListNameSchema,
    listId: taskListIdSchema.optional(),
    restoreMutationId: mutationIdSchema.optional(),
    sortKey: z.number().finite().optional()
  })
  .strict()
  .superRefine(({ listId, restoreMutationId, sortKey }, context) => {
    if ((listId === undefined) !== (restoreMutationId === undefined)) {
      context.addIssue({
        code: "custom",
        message: "A prior List removal mutation is required to restore an explicit List ID.",
        path: [listId === undefined ? "listId" : "restoreMutationId"]
      });
    }
    if (sortKey !== undefined && (listId === undefined || restoreMutationId === undefined)) {
      context.addIssue({
        code: "custom",
        message: "A List sort key can only be restored with a proven List identity.",
        path: ["sortKey"]
      });
    }
  });
export const createTaskListOutputSchema = taskListResultSchema;

export const createTaskListV2InputSchema = z
  .object({
    mutationId: mutationIdSchema,
    name: taskListNameSchema,
    icon: taskListIconSchema.nullable().optional().default(null),
    listId: taskListIdSchema.optional(),
    restoreMutationId: mutationIdSchema.optional(),
    sortKey: z.number().finite().optional()
  })
  .strict()
  .superRefine(({ listId, restoreMutationId, sortKey }, context) => {
    if ((listId === undefined) !== (restoreMutationId === undefined)) {
      context.addIssue({
        code: "custom",
        message: "A prior List removal mutation is required to restore an explicit List ID.",
        path: [listId === undefined ? "listId" : "restoreMutationId"]
      });
    }
    if (sortKey !== undefined && (listId === undefined || restoreMutationId === undefined)) {
      context.addIssue({
        code: "custom",
        message: "A List sort key can only be restored with a proven List identity.",
        path: ["sortKey"]
      });
    }
  });
export const createTaskListV2OutputSchema = taskListV2ResultSchema;

export const createTaskListV3InputSchema = createTaskListV2InputSchema.safeExtend({
  colorToken: taskListColorTokenSchema.nullable().optional().default(null)
});
export const createTaskListV3OutputSchema = taskListV3ResultSchema;
export const createTaskListV4InputSchema = createTaskListV3InputSchema.safeExtend({
  parentListId: taskListIdSchema.nullable().optional().default(null)
});
export const createTaskListV4OutputSchema = taskListV4ResultSchema;

const versionedTaskListMutationSchema = z
  .object({
    mutationId: mutationIdSchema,
    listId: taskListIdSchema,
    expectedVersion: taskListVersionSchema
  })
  .strict();

export const updateTaskListInputSchema = versionedTaskListMutationSchema.extend({
  name: taskListNameSchema
});
export const updateTaskListOutputSchema = taskListResultSchema;
export const updateTaskListV2InputSchema = versionedTaskListMutationSchema.extend({
  name: taskListNameSchema,
  icon: taskListIconSchema.nullable()
});
export const updateTaskListV2OutputSchema = taskListV2ResultSchema;
export const updateTaskListV3InputSchema = updateTaskListV2InputSchema.extend({
  colorToken: taskListColorTokenSchema.nullable()
});
export const updateTaskListV3OutputSchema = taskListV3ResultSchema;
export const updateTaskListV4InputSchema = updateTaskListV3InputSchema.extend({
  parentListId: taskListIdSchema.nullable()
});
export const updateTaskListV4OutputSchema = taskListV4ResultSchema;
export const archiveTaskListInputSchema = versionedTaskListMutationSchema;
export const archiveTaskListOutputSchema = taskListResultSchema;
export const archiveTaskListV2OutputSchema = taskListV2ResultSchema;
export const archiveTaskListV3OutputSchema = taskListV3ResultSchema;
export const archiveTaskListV4OutputSchema = taskListV4ResultSchema;
export const restoreTaskListInputSchema = versionedTaskListMutationSchema;
export const restoreTaskListOutputSchema = taskListResultSchema;
export const restoreTaskListV2OutputSchema = taskListV2ResultSchema;
export const restoreTaskListV3OutputSchema = taskListV3ResultSchema;
export const restoreTaskListV4OutputSchema = taskListV4ResultSchema;

export const reorderTaskListsInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    listIds: z.array(taskListIdSchema).max(MAX_BATCH_SIZE),
    expectedVersions: expectedTaskListVersionsSchema
  })
  .strict()
  .superRefine(({ listIds, expectedVersions }, context) => {
    addExactVersionIssues(listIds, expectedVersions, context, ["expectedVersions"]);
  });
export const reorderTaskListsOutputSchema = z
  .object({
    lists: z.array(taskListSchema).max(MAX_BATCH_SIZE)
  })
  .strict();
export const reorderTaskListsV2OutputSchema = z
  .object({
    lists: z.array(taskListV2Schema).max(MAX_BATCH_SIZE)
  })
  .strict();
export const reorderTaskListsV3OutputSchema = z
  .object({
    lists: z.array(taskListV3Schema).max(MAX_BATCH_SIZE)
  })
  .strict();
export const reorderTaskListsV4InputSchema = z
  .object({
    mutationId: mutationIdSchema,
    listIds: z.array(taskListIdSchema).max(MAX_BATCH_SIZE),
    parentByListId: z.record(taskListIdSchema, taskListIdSchema.nullable()),
    expectedVersions: expectedTaskListVersionsSchema
  })
  .strict()
  .superRefine(({ listIds, parentByListId, expectedVersions }, context) => {
    addExactVersionIssues(listIds, expectedVersions, context, ["expectedVersions"]);
    const ids = new Set(listIds);
    const parentIds = Object.keys(parentByListId);
    if (parentIds.length !== listIds.length || parentIds.some((listId) => !ids.has(listId))) {
      context.addIssue({
        code: "custom",
        message: "Parent assignments must cover each reordered List exactly once.",
        path: ["parentByListId"]
      });
    }
  });
export const reorderTaskListsV4OutputSchema = z
  .object({
    lists: z.array(taskListV4Schema).max(MAX_BATCH_SIZE)
  })
  .strict();

export const removeTaskListInputSchema = versionedTaskListMutationSchema.extend({
  expectedTaskVersions: expectedListRemovalTaskVersionsSchema,
  unassignTasks: z.boolean()
});
export const removeTaskListOutputSchema = z
  .object({
    listId: taskListIdSchema,
    removed: z.literal(true),
    version: taskListVersionSchema,
    unassignedTaskCount: z.number().int().nonnegative()
  })
  .strict();

/**
 * The List fields a v5 field-level update may change (ADR 0055, "Field updates"). Changing a
 * List's parent is a move, so `parentListId` is not one of them.
 */
const taskListFieldsV5Schema = z
  .object({
    name: taskListNameSchema.optional(),
    icon: taskListIconSchema.nullable().optional(),
    colorToken: taskListColorTokenSchema.nullable().optional()
  })
  .strict();

/**
 * `lists.create_v5` (ADR 0055): the caller generates the List ID, so an offline create keeps its
 * identity. Unlike v1 to v4 an explicit ID needs no removal proof; an ID that already exists is
 * a conflict. The List goes to the end of its parent's children.
 */
export const createTaskListV5InputSchema = z
  .object({
    mutationId: mutationIdSchema,
    listId: taskListIdSchema,
    name: taskListNameSchema,
    icon: taskListIconSchema.nullable().optional().default(null),
    colorToken: taskListColorTokenSchema.nullable().optional().default(null),
    parentListId: taskListIdSchema.nullable().optional().default(null)
  })
  .strict()
  .refine(({ listId, parentListId }) => parentListId !== listId, {
    message: "A List cannot be its own parent.",
    path: ["parentListId"]
  });
export const createTaskListV5OutputSchema = taskListV4ResultSchema;

/**
 * `lists.update_v5` (ADR 0055): field-level compare-and-set. Every field in `expected` must also
 * be in `values`. A field that already holds its attempted value is left alone; one that holds
 * neither the expected nor the attempted value is a conflict naming that field. A field without
 * an expected value is written as given.
 */
export const updateTaskListV5InputSchema = z
  .object({
    mutationId: mutationIdSchema,
    listId: taskListIdSchema,
    values: taskListFieldsV5Schema,
    expected: taskListFieldsV5Schema.optional()
  })
  .strict()
  .superRefine(({ values, expected }, context) => {
    if (Object.keys(values).length === 0) {
      context.addIssue({
        code: "custom",
        message: "A List update changes at least one field.",
        path: ["values"]
      });
    }
    for (const field of Object.keys(expected ?? {})) {
      if (!(field in values)) {
        context.addIssue({
          code: "custom",
          message: "An expected value needs an attempted value for the same field.",
          path: ["expected", field]
        });
      }
    }
  });
export const updateTaskListV5OutputSchema = taskListV4ResultSchema;

/**
 * `lists.move` (ADR 0055): one List among its siblings, and under another parent when
 * `parentListId` changes. `afterId` is the sibling it follows and `beforeId` the sibling it
 * precedes, each null at an edge. A missing anchor falls back to the other anchor, then to the
 * named edge, then to the end. The latest accepted move wins.
 */
export const moveTaskListInputSchema = z
  .object({
    mutationId: mutationIdSchema,
    listId: taskListIdSchema,
    parentListId: taskListIdSchema.nullable(),
    afterId: taskListIdSchema.nullable(),
    beforeId: taskListIdSchema.nullable()
  })
  .strict()
  .superRefine(({ listId, parentListId, afterId, beforeId }, context) => {
    for (const [field, value] of Object.entries({ parentListId, afterId, beforeId })) {
      if (value === listId) {
        context.addIssue({
          code: "custom",
          message: "A List cannot be its own parent or anchor.",
          path: [field]
        });
      }
    }
    if (afterId !== null && afterId === beforeId) {
      context.addIssue({
        code: "custom",
        message: "A List cannot follow and precede the same sibling.",
        path: ["beforeId"]
      });
    }
  });
export const moveTaskListOutputSchema = taskListV4ResultSchema;

export const capabilitySchemasById = {
  "tasks.list_v2": {
    input: listTasksInputSchema,
    output: listTasksOutputSchema
  },
  "tasks.query": {
    input: queryTasksInputSchema,
    output: queryTasksOutputSchema
  },
  "tasks.get_v2": {
    input: getTaskInputSchema,
    output: getTaskOutputSchema
  },
  "tasks.suggest": {
    input: taskSuggestionInputSchema,
    output: taskSuggestionOutputSchema
  },
  "attachments.list": {
    input: listTaskAttachmentsInputSchema,
    output: listTaskAttachmentsOutputSchema
  },
  "attachments.add": {
    input: addTaskAttachmentInputSchema,
    output: addTaskAttachmentOutputSchema
  },
  "attachments.remove": {
    input: removeTaskAttachmentInputSchema,
    output: removeTaskAttachmentOutputSchema
  },
  "attachments.add_v2": {
    input: addTaskAttachmentInputSchema,
    output: addTaskAttachmentV2OutputSchema
  },
  "attachments.remove_v2": {
    input: removeTaskAttachmentInputSchema,
    output: removeTaskAttachmentV2OutputSchema
  },
  "tasks.create_v2": {
    input: createTaskInputSchema,
    output: createTaskOutputSchema
  },
  "tasks.create_v3": {
    input: createTaskInputSchema,
    output: createTaskOutputSchema
  },
  "tasks.update_v2": {
    input: updateTaskInputSchema,
    output: updateTaskOutputSchema
  },
  "tasks.unlink_calendar_origin": {
    input: unlinkTaskCalendarOriginInputSchema,
    output: unlinkTaskCalendarOriginOutputSchema
  },
  "tasks.set_completion_v2": {
    input: setTaskCompletedInputSchema,
    output: setTaskCompletedOutputSchema
  },
  "tasks.move_v2": {
    input: moveTaskInputSchema,
    output: moveTaskOutputSchema
  },
  "tasks.reorder_v2": {
    input: reorderTaskInputSchema,
    output: reorderTaskOutputSchema
  },
  "tasks.assign_organization": {
    input: assignTaskOrganizationInputSchema,
    output: assignTaskOrganizationOutputSchema
  },
  "tasks.reorder_organization": {
    input: reorderTaskOrganizationInputSchema,
    output: reorderTaskOrganizationOutputSchema
  },
  "tasks.set_due": {
    input: setTaskDueInputSchema,
    output: setTaskDueOutputSchema
  },
  "planning.timeline_read": {
    input: getTimelineInputSchema,
    output: getTimelineOutputSchema
  },
  "planning.timeline_update": {
    input: setTaskTimelineInputSchema,
    output: setTaskTimelineOutputSchema
  },
  "planning.completed_timeline_update": {
    input: correctCompletedTimelineInputSchema,
    output: correctCompletedTimelineOutputSchema
  },
  "planning.working_hours_read": {
    input: getWorkingHoursInputSchema,
    output: getWorkingHoursOutputSchema
  },
  "planning.working_hours_update": {
    input: updateWorkingHoursInputSchema,
    output: updateWorkingHoursOutputSchema
  },
  "planning.increment_read": {
    input: getPlanningIncrementInputSchema,
    output: getPlanningIncrementOutputSchema
  },
  "planning.increment_update": {
    input: updatePlanningIncrementInputSchema,
    output: updatePlanningIncrementOutputSchema
  },
  "planning.auto_duration_read": {
    input: getAutomaticDurationInputSchema,
    output: getAutomaticDurationOutputSchema
  },
  "planning.auto_duration_update": {
    input: updateAutomaticDurationInputSchema,
    output: updateAutomaticDurationOutputSchema
  },
  "planning.daily_capacity_read": {
    input: getDailyCapacityInputSchema,
    output: getDailyCapacityOutputSchema
  },
  "planning.daily_capacity_update": {
    input: updateDailyCapacityInputSchema,
    output: updateDailyCapacityOutputSchema
  },
  "planner.quick_links.read": {
    input: getPlannerQuickLinksInputSchema,
    output: getPlannerQuickLinksOutputSchema
  },
  "planner.quick_links.update": {
    input: updatePlannerQuickLinksInputSchema,
    output: updatePlannerQuickLinksOutputSchema
  },
  "planning.daily_ritual_read": {
    input: getDailyPlanningInputSchema,
    output: getDailyPlanningOutputSchema
  },
  "planning.daily_ritual_update": {
    input: updateDailyPlanningInputSchema,
    output: updateDailyPlanningOutputSchema
  },
  "tasks.clear_due": {
    input: clearTaskDueInputSchema,
    output: clearTaskDueOutputSchema
  },
  "tasks.trash": {
    input: trashTaskInputSchema,
    output: trashTaskOutputSchema
  },
  "tasks.restore": {
    input: restoreTaskInputSchema,
    output: restoreTaskOutputSchema
  },
  "tasks.delete_v2": {
    input: deleteTaskInputSchema,
    output: deleteTaskOutputSchema
  },
  "lists.list": {
    input: listTaskListsInputSchema,
    output: listTaskListsOutputSchema
  },
  "lists.list_v2": {
    input: listTaskListsInputSchema,
    output: listTaskListsV2OutputSchema
  },
  "lists.list_v3": {
    input: listTaskListsInputSchema,
    output: listTaskListsV3OutputSchema
  },
  "lists.list_v4": {
    input: listTaskListsInputSchema,
    output: listTaskListsV4OutputSchema
  },
  "lists.create": {
    input: createTaskListInputSchema,
    output: createTaskListOutputSchema
  },
  "lists.create_v2": {
    input: createTaskListV2InputSchema,
    output: createTaskListV2OutputSchema
  },
  "lists.create_v3": {
    input: createTaskListV3InputSchema,
    output: createTaskListV3OutputSchema
  },
  "lists.create_v4": {
    input: createTaskListV4InputSchema,
    output: createTaskListV4OutputSchema
  },
  "lists.update": {
    input: updateTaskListInputSchema,
    output: updateTaskListOutputSchema
  },
  "lists.update_v2": {
    input: updateTaskListV2InputSchema,
    output: updateTaskListV2OutputSchema
  },
  "lists.update_v3": {
    input: updateTaskListV3InputSchema,
    output: updateTaskListV3OutputSchema
  },
  "lists.update_v4": {
    input: updateTaskListV4InputSchema,
    output: updateTaskListV4OutputSchema
  },
  "lists.archive": {
    input: archiveTaskListInputSchema,
    output: archiveTaskListOutputSchema
  },
  "lists.archive_v2": {
    input: archiveTaskListInputSchema,
    output: archiveTaskListV2OutputSchema
  },
  "lists.archive_v3": {
    input: archiveTaskListInputSchema,
    output: archiveTaskListV3OutputSchema
  },
  "lists.archive_v4": {
    input: archiveTaskListInputSchema,
    output: archiveTaskListV4OutputSchema
  },
  "lists.restore": {
    input: restoreTaskListInputSchema,
    output: restoreTaskListOutputSchema
  },
  "lists.restore_v2": {
    input: restoreTaskListInputSchema,
    output: restoreTaskListV2OutputSchema
  },
  "lists.restore_v3": {
    input: restoreTaskListInputSchema,
    output: restoreTaskListV3OutputSchema
  },
  "lists.restore_v4": {
    input: restoreTaskListInputSchema,
    output: restoreTaskListV4OutputSchema
  },
  "lists.reorder": {
    input: reorderTaskListsInputSchema,
    output: reorderTaskListsOutputSchema
  },
  "lists.reorder_v2": {
    input: reorderTaskListsInputSchema,
    output: reorderTaskListsV2OutputSchema
  },
  "lists.reorder_v3": {
    input: reorderTaskListsInputSchema,
    output: reorderTaskListsV3OutputSchema
  },
  "lists.reorder_v4": {
    input: reorderTaskListsV4InputSchema,
    output: reorderTaskListsV4OutputSchema
  },
  "lists.remove": {
    input: removeTaskListInputSchema,
    output: removeTaskListOutputSchema
  },
  "lists.create_v5": {
    input: createTaskListV5InputSchema,
    output: createTaskListV5OutputSchema
  },
  "lists.update_v5": {
    input: updateTaskListV5InputSchema,
    output: updateTaskListV5OutputSchema
  },
  "lists.move": {
    input: moveTaskListInputSchema,
    output: moveTaskListOutputSchema
  }
} as const satisfies Record<string, { input: z.ZodType; output: z.ZodType }>;

export type CoreTaskCapabilityId = keyof typeof capabilitySchemasById;
export type CoreTaskReadCapabilityId =
  | "tasks.list_v2"
  | "tasks.query"
  | "tasks.get_v2"
  | "tasks.suggest"
  | "attachments.list"
  | "planning.timeline_read"
  | "planning.working_hours_read"
  | "planning.increment_read"
  | "planning.auto_duration_read"
  | "planning.daily_capacity_read"
  | "planner.quick_links.read"
  | "planning.daily_ritual_read"
  | "lists.list"
  | "lists.list_v2"
  | "lists.list_v3"
  | "lists.list_v4";
export type TaskMutationCapabilityId =
  | "tasks.create"
  | "tasks.update"
  | "tasks.unlink_calendar_origin"
  | "tasks.set_completed"
  | "tasks.move"
  | "tasks.reorder"
  | "tasks.assign_organization"
  | "tasks.reorder_organization"
  | "tasks.set_due"
  | "tasks.set_timeline"
  | "tasks.correct_completed_timeline"
  | "tasks.clear_due"
  | "tasks.trash"
  | "tasks.restore"
  | "tasks.delete"
  | "attachments.add"
  | "attachments.remove"
  | "attachments.add_v2"
  | "attachments.remove_v2"
  | "lists.create"
  | "lists.create_v2"
  | "lists.create_v3"
  | "lists.create_v4"
  | "lists.update"
  | "lists.update_v2"
  | "lists.update_v3"
  | "lists.update_v4"
  | "lists.archive"
  | "lists.archive_v2"
  | "lists.archive_v3"
  | "lists.archive_v4"
  | "lists.restore"
  | "lists.restore_v2"
  | "lists.restore_v3"
  | "lists.restore_v4"
  | "lists.reorder"
  | "lists.reorder_v2"
  | "lists.reorder_v3"
  | "lists.reorder_v4"
  | "lists.remove"
  | "lists.create_v5"
  | "lists.update_v5"
  | "lists.move";
/**
 * The task mutations that run through the task idempotency port, so each writes a task mutation
 * receipt that a retry with the same mutation ID replays. The attachment mutations keep their
 * own idempotency in the attachment port and never reach it.
 */
export type TaskReceiptOperation = Exclude<
  TaskMutationCapabilityId,
  "attachments.add" | "attachments.remove" | "attachments.add_v2" | "attachments.remove_v2"
>;
export type Task = z.output<typeof taskSchema>;
export type TaskQueryTask = z.output<typeof queryTasksOutputSchema>["tasks"][number];
export type TaskQueryLabel = z.output<typeof taskQueryLabelSchema>;
export type TaskRecurrenceStatus = z.output<typeof taskRecurrenceStatusSchema>;
export type TaskDue = z.output<typeof taskDueSchema>;
export type TaskLifecycle = z.output<typeof taskLifecycleSchema>;
export type TaskList = z.output<typeof taskListSchema>;
export type TaskListV2 = z.output<typeof taskListV2Schema>;
export type TaskListV3 = z.output<typeof taskListV3Schema>;
export type TaskListV4 = z.output<typeof taskListV4Schema>;
export type TaskListIcon = z.output<typeof taskListIconSchema>;
export type TaskListColorToken = z.output<typeof taskListColorTokenSchema>;
export type TaskOrganization = z.output<typeof taskOrganizationSchema>;
export type TaskPlacement = z.output<typeof taskPlacementSchema>;
export type TaskAttachment = z.output<typeof taskAttachmentSchema>;
export type DailyPlanningStep = z.output<typeof dailyPlanningStepSchema>;
export type PlannerQuickLinkId = z.output<typeof plannerQuickLinkIdSchema>;
export type PlannerQuickLinkItem = z.output<typeof plannerQuickLinkItemSchema>;
export type PlannerQuickLinksPreference = z.output<typeof plannerQuickLinksPreferenceSchema>;
export type PlannerQuickLinksOutput = z.output<typeof getPlannerQuickLinksOutputSchema>;
export type ListTaskAttachmentsInput = z.output<typeof listTaskAttachmentsInputSchema>;
export type ListTaskAttachmentsOutput = z.output<typeof listTaskAttachmentsOutputSchema>;
export type AddTaskAttachmentInput = z.output<typeof addTaskAttachmentInputSchema>;
export type AddTaskAttachmentOutput = z.output<typeof addTaskAttachmentOutputSchema>;
export type AddTaskAttachmentV2Output = z.output<typeof addTaskAttachmentV2OutputSchema>;
export type RemoveTaskAttachmentV2Output = z.output<typeof removeTaskAttachmentV2OutputSchema>;
