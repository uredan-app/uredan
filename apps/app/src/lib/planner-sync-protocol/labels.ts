import { z } from "zod";

import { mutationBase } from "./mutation-base";
import { syncTaskLabelSchemaFor } from "./task";

/** Labels: the task's global label set. List-scoped labels have their own module. */

export const setLabelsMutationSchema = z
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
  );

/** The label family, in registry order. */
export const labelMutationSchemas = [setLabelsMutationSchema] as const;
