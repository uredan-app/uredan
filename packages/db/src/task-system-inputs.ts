import { z } from "zod";

import { advancedLabelColorTokenSchema } from "./advanced-task-inputs";
import { dateOnlySchema } from "./task-inputs";

export const taskVersionSchema = z.number().int().min(0);

export const taskMutationOptionsSchema = z
  .object({
    expectedVersion: taskVersionSchema.optional()
  })
  .strict();

export const taskVersionsOptionsSchema = z
  .object({
    expectedVersions: z.record(z.uuid(), taskVersionSchema).optional()
  })
  .strict();

export const taskListMutationOptionsSchema = z
  .object({
    expectedVersion: z.number().int().min(1).optional()
  })
  .strict();

export const taskListNameSchema = z.string().trim().min(1).max(100);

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

export const taskListColorTokenSchema = advancedLabelColorTokenSchema;

export const createTaskListInputSchema = z
  .object({
    id: z.uuid().optional(),
    name: taskListNameSchema,
    icon: taskListIconSchema.nullable().optional().default(null),
    colorToken: taskListColorTokenSchema.nullable().optional().default(null),
    parentListId: z.uuid().nullable().optional().default(null),
    sortKey: z.number().finite().optional()
  })
  .strict();

export const renameTaskListInputSchema = z
  .object({
    name: taskListNameSchema,
    icon: taskListIconSchema.nullable().optional(),
    colorToken: taskListColorTokenSchema.nullable().optional(),
    parentListId: z.uuid().nullable().optional()
  })
  .strict();

export const reorderTaskListsInputSchema = z
  .object({
    listIds: z.array(z.uuid()).max(10_000),
    parentByListId: z.record(z.uuid(), z.uuid().nullable()).optional()
  })
  .strict()
  .refine(({ listIds }) => new Set(listIds).size === listIds.length, {
    message: "Each List ID must appear exactly once.",
    path: ["listIds"]
  })
  .superRefine(({ listIds, parentByListId }, context) => {
    if (!parentByListId) return;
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

export const removeTaskListInputSchema = z
  .object({
    unassignTasks: z.boolean().optional().default(false),
    expectedVersion: z.number().int().min(1).optional()
  })
  .strict();

export const assignTasksToListInputSchema = z
  .object({
    taskIds: z.array(z.uuid()).min(1).max(10_000),
    listId: z.uuid().nullable(),
    organizationSortKey: z.number().finite().optional()
  })
  .strict()
  .refine(({ taskIds }) => new Set(taskIds).size === taskIds.length, {
    message: "Each task ID must appear exactly once.",
    path: ["taskIds"]
  });

export const reorderTaskOrganizationInputSchema = z
  .object({
    listId: z.uuid().nullable(),
    taskIds: z.array(z.uuid()).max(10_000)
  })
  .strict()
  .refine(({ taskIds }) => new Set(taskIds).size === taskIds.length, {
    message: "Each task ID must appear exactly once.",
    path: ["taskIds"]
  });

export const dueTimeSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Expected a local time in HH:mm format.");

export const setTaskDueInputSchema = z
  .object({
    dueDate: dateOnlySchema,
    dueTime: dueTimeSchema.nullable().optional().default(null)
  })
  .strict();

export const mutationReceiptResourceSchema = z
  .object({
    id: z.uuid(),
    version: taskVersionSchema
  })
  .strict();

export const mutationReceiptResultSchema = z
  .object({
    resources: z.array(mutationReceiptResourceSchema).max(10_000)
  })
  .strict()
  .refine(({ resources }) => new Set(resources.map(({ id }) => id)).size === resources.length, {
    message: "Each mutation result resource ID must appear exactly once.",
    path: ["resources"]
  });

export const mutationReceiptKeyInputSchema = z
  .object({
    mutationId: z.uuid(),
    requestHash: z.string().regex(/^[0-9a-f]{64}$/),
    operation: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .regex(/^[a-z][a-z0-9._-]*$/)
  })
  .strict();

export const recordMutationReceiptInputSchema = mutationReceiptKeyInputSchema.extend({
  result: mutationReceiptResultSchema
});

export type TaskMutationOptions = z.input<typeof taskMutationOptionsSchema>;
export type TaskVersionsOptions = z.input<typeof taskVersionsOptionsSchema>;
export type TaskListMutationOptions = z.input<typeof taskListMutationOptionsSchema>;
export type TaskListIcon = z.output<typeof taskListIconSchema>;
export type TaskListColorToken = z.output<typeof taskListColorTokenSchema>;
export type CreateTaskListInput = z.input<typeof createTaskListInputSchema>;
export type RenameTaskListInput = z.input<typeof renameTaskListInputSchema>;
export type ReorderTaskListsInput = z.input<typeof reorderTaskListsInputSchema>;
export type RemoveTaskListInput = z.input<typeof removeTaskListInputSchema>;
export type AssignTasksToListInput = z.input<typeof assignTasksToListInputSchema>;
export type ReorderTaskOrganizationInput = z.input<typeof reorderTaskOrganizationInputSchema>;
export type SetTaskDueInput = z.input<typeof setTaskDueInputSchema>;
export type MutationReceiptKeyInput = z.input<typeof mutationReceiptKeyInputSchema>;
export type RecordMutationReceiptInput = z.input<typeof recordMutationReceiptInputSchema>;
