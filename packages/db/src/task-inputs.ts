import { z } from "zod";

import { parseDateOnly } from "./date";

export const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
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

export const taskPrioritySchema = z.enum(["none", "low", "medium", "high"]);

export const backlogWeekStartSchema = dateOnlySchema.refine(
  (value) => parseDateOnly(value).getUTCDay() === 1,
  { message: "A weekly backlog must start on Monday." }
);

const taskFields = {
  title: z.string().trim().min(1).max(500),
  notes: z.string().max(10_000).nullable(),
  plannedMinutes: z.number().int().min(1).max(1440).nullable(),
  plannedStartMinutes: z.number().int().min(0).max(1439).multipleOf(15).nullable(),
  priority: taskPrioritySchema,
  plannedDate: dateOnlySchema.nullable(),
  backlogWeekStart: backlogWeekStartSchema.nullable(),
  sortKey: z.number().finite()
};

function validatePlacement(
  value: {
    plannedDate?: string | null;
    backlogWeekStart?: string | null;
    plannedStartMinutes?: number | null;
  },
  context: z.RefinementCtx
) {
  if (value.plannedDate && value.backlogWeekStart) {
    context.addIssue({
      code: "custom",
      message: "A task cannot have both a planned day and a weekly backlog.",
      path: ["backlogWeekStart"]
    });
  }
  if (value.plannedStartMinutes != null && value.plannedDate === null) {
    context.addIssue({
      code: "custom",
      message: "A timeline start requires a planned day.",
      path: ["plannedStartMinutes"]
    });
  }
}

export const createTaskInputSchema = z
  .object({
    id: z.uuid().optional(),
    title: taskFields.title,
    notes: taskFields.notes.optional().default(null),
    plannedMinutes: taskFields.plannedMinutes.optional().default(null),
    plannedStartMinutes: taskFields.plannedStartMinutes.optional().default(null),
    priority: taskFields.priority.optional().default("none"),
    plannedDate: taskFields.plannedDate.optional().default(null),
    backlogWeekStart: taskFields.backlogWeekStart.optional().default(null),
    sortKey: taskFields.sortKey.optional()
  })
  .strict()
  .superRefine(validatePlacement);

export const updateTaskInputSchema = z
  .object({
    title: taskFields.title.optional(),
    notes: taskFields.notes.optional(),
    plannedMinutes: taskFields.plannedMinutes.optional(),
    plannedStartMinutes: taskFields.plannedStartMinutes.optional(),
    priority: taskFields.priority.optional(),
    plannedDate: taskFields.plannedDate.optional(),
    backlogWeekStart: taskFields.backlogWeekStart.optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one task field must be supplied."
  })
  .superRefine(validatePlacement);

export const moveTaskInputSchema = z
  .object({
    plannedDate: taskFields.plannedDate,
    backlogWeekStart: taskFields.backlogWeekStart.optional().default(null),
    sortKey: taskFields.sortKey.optional()
  })
  .strict()
  .superRefine(validatePlacement);

export const plannerRangeInputSchema = z.object({
  startDate: dateOnlySchema,
  days: z.number().int().min(1).max(31).default(7)
});

export const reorderTaskListSchema = z
  .object({
    plannedDate: taskFields.plannedDate,
    backlogWeekStart: taskFields.backlogWeekStart.optional().default(null),
    taskIds: z.array(z.uuid()).max(10_000)
  })
  .strict()
  .superRefine(validatePlacement);

export const reorderTasksInputSchema = z
  .object({
    lists: z.array(reorderTaskListSchema).min(1).max(32)
  })
  .strict()
  .superRefine(({ lists }, context) => {
    const placements = new Set<string>();
    const taskIds = new Set<string>();

    for (const [listIndex, list] of lists.entries()) {
      const placement = `${list.plannedDate ?? ""}|${list.backlogWeekStart ?? ""}`;
      if (placements.has(placement)) {
        context.addIssue({
          code: "custom",
          message: "Each affected task list must appear exactly once.",
          path: ["lists", listIndex]
        });
      }
      placements.add(placement);

      for (const [taskIndex, taskId] of list.taskIds.entries()) {
        if (taskIds.has(taskId)) {
          context.addIssue({
            code: "custom",
            message: "Each task ID must appear exactly once.",
            path: ["lists", listIndex, "taskIds", taskIndex]
          });
        }
        taskIds.add(taskId);
      }
    }
  });

export type CreateTaskInput = z.input<typeof createTaskInputSchema>;
export type UpdateTaskInput = z.input<typeof updateTaskInputSchema>;
export type MoveTaskInput = z.input<typeof moveTaskInputSchema>;
export type PlannerRangeInput = z.input<typeof plannerRangeInputSchema>;
export type ReorderTaskList = z.output<typeof reorderTaskListSchema>;
export type ReorderTasksInput = z.input<typeof reorderTasksInputSchema>;
