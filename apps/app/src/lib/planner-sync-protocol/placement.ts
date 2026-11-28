import { z } from "zod";

import { mutationBase } from "./mutation-base";
import {
  backlogWeekStartSchema,
  dateOnlySchema,
  hasExclusivePlacement,
  positionKeySchema
} from "./primitives";

/** Placement: a planned day, a weekly backlog, or neither, with its position. */

export const placeMutationSchema = z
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
  );

/** The placement family, in registry order. */
export const placementMutationSchemas = [placeMutationSchema] as const;
