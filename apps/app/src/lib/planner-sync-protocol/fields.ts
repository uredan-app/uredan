import { z } from "zod";

import { mutationBase } from "./mutation-base";
import {
  dateOnlySchema,
  dueTimeSchema,
  instantSchema,
  isRecord,
  nullableMinutesSchema,
  nullableNotesSchema,
  plannedStartMinutesSchema,
  taskPrioritySchema
} from "./primitives";

/** Field edits: task fields, completion, and completed Timeline corrections. */

export function normalizeLegacyTimelinePatch(value: unknown): unknown {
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

export const patchMutationSchema = z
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
  );

export const setCompletionMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("set-completion"),
    completed: z.boolean()
  })
  .strict();

export const correctCompletedTimelineMutationSchema = z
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
  );

/** The field family, in registry order. */
export const fieldMutationSchemas = [
  patchMutationSchema,
  setCompletionMutationSchema,
  correctCompletedTimelineMutationSchema
] as const;
