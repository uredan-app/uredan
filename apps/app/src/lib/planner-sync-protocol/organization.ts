import { z } from "zod";

import { mutationBase } from "./mutation-base";

/** Organization: List assignment. */

export const assignListMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("assign-list"),
    listId: z.uuid().nullable(),
    previousListId: z.uuid().nullable(),
    expectedListVersion: z.number().int().nonnegative().optional()
  })
  .strict()
  .refine(
    ({ listId, expectedListVersion }) =>
      listId === null ? expectedListVersion === undefined : expectedListVersion !== undefined,
    "A target List version is required only for List assignment."
  );

/** The organization family, in registry order. */
export const organizationMutationSchemas = [assignListMutationSchema] as const;
