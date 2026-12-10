import { z } from "zod";

import { mutationBase } from "./mutation-base";

/** Trash: moving a task to Trash. */

export const deleteMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("delete")
  })
  .strict();

/** The Trash family, in registry order. */
export const trashMutationSchemas = [deleteMutationSchema] as const;
