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

const taskFields = {
  title: z.string().trim().min(1).max(500),
  notes: z.string().max(10_000).nullable(),
  plannedMinutes: z.number().int().min(1).max(1440).nullable(),
  priority: taskPrioritySchema,
  plannedDate: dateOnlySchema.nullable(),
  sortKey: z.number().finite()
};

export const createTaskInputSchema = z
  .object({
    title: taskFields.title,
    notes: taskFields.notes.optional().default(null),
    plannedMinutes: taskFields.plannedMinutes.optional().default(null),
    priority: taskFields.priority.optional().default("none"),
    plannedDate: taskFields.plannedDate.optional().default(null),
    sortKey: taskFields.sortKey.optional()
  })
  .strict();

export const updateTaskInputSchema = z
  .object({
    title: taskFields.title.optional(),
    notes: taskFields.notes.optional(),
    plannedMinutes: taskFields.plannedMinutes.optional(),
    priority: taskFields.priority.optional(),
    plannedDate: taskFields.plannedDate.optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one task field must be supplied."
  });

export const moveTaskInputSchema = z
  .object({
    plannedDate: taskFields.plannedDate,
    sortKey: taskFields.sortKey.optional()
  })
  .strict();

export const plannerRangeInputSchema = z.object({
  startDate: dateOnlySchema,
  days: z.number().int().min(1).max(31).default(7)
});

export const reorderTaskListSchema = z
  .object({
    plannedDate: taskFields.plannedDate,
    taskIds: z.array(z.uuid()).max(10_000)
  })
  .strict();

export const reorderTasksInputSchema = z
  .object({
    lists: z.array(reorderTaskListSchema).min(1).max(32)
  })
  .strict()
  .superRefine(({ lists }, context) => {
    const plannedDates = new Set<string | null>();
    const taskIds = new Set<string>();

    for (const [listIndex, list] of lists.entries()) {
      if (plannedDates.has(list.plannedDate)) {
        context.addIssue({
          code: "custom",
          message: "Each affected task list must appear exactly once.",
          path: ["lists", listIndex, "plannedDate"]
        });
      }
      plannedDates.add(list.plannedDate);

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
