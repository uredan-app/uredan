import { z } from "zod";

import { mutationBase } from "./mutation-base";
import { syncTaskLabelSchemaFor } from "./task";

/**
 * List labels: the labels from the task's current List (ADR 0026, 2026-11-08
 * amendment). `set-labels` keeps its global-only meaning; this kind replaces
 * only the List partition. The server calls `list_labels.assign_v2`, which
 * requires the task to still belong to `listId`.
 */
export const setListLabelsMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("set-list-labels"),
    /** The List the client believes the task belongs to. */
    listId: z.uuid(),
    labels: z.array(syncTaskLabelSchemaFor("strict")).max(100),
    /** The task's assignments from that List as the client last saw them. */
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

/** The List-label family, in registry order. */
export const listLabelMutationSchemas = [setListLabelsMutationSchema] as const;
