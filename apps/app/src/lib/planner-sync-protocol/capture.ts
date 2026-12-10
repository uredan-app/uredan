import { z } from "zod";

import { mutationBase } from "./mutation-base";
import { hasExclusivePlacement } from "./primitives";
import { syncTaskObjectSchema } from "./task";

/** Capture: creating a task with its client-generated ID. */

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

export const createMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("create"),
    baseRevision: z.null(),
    task: syncTaskCreateSchema
  })
  .strict();

/** The capture family, in registry order. */
export const captureMutationSchemas = [createMutationSchema] as const;
