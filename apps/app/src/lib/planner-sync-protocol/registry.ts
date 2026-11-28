import { z } from "zod";

import { captureMutationSchemas } from "./capture";
import { fieldMutationSchemas, normalizeLegacyTimelinePatch } from "./fields";
import { labelMutationSchemas } from "./labels";
import { organizationMutationSchemas } from "./organization";
import { placementMutationSchemas } from "./placement";
import { trashMutationSchemas } from "./trash";

/**
 * The one registry of sync mutation schemas. Each family module owns its
 * kinds; adding a family means adding its schemas here, its kinds to
 * `SYNC_MUTATION_KINDS`, and its handlers to the server registry.
 */
export const SYNC_MUTATION_SCHEMA_FAMILIES = {
  capture: captureMutationSchemas,
  fields: fieldMutationSchemas,
  placement: placementMutationSchemas,
  organization: organizationMutationSchemas,
  labels: labelMutationSchemas,
  trash: trashMutationSchemas
} as const;

export const strictSyncMutationSchema = z.discriminatedUnion("kind", [
  ...captureMutationSchemas,
  ...fieldMutationSchemas,
  ...placementMutationSchemas,
  ...organizationMutationSchemas,
  ...labelMutationSchemas,
  ...trashMutationSchemas
]);

export const syncMutationSchema = z.preprocess(
  normalizeLegacyTimelinePatch,
  strictSyncMutationSchema
);

/** The mutation kinds this build can apply; anything else is settled as invalid. */
export const SYNC_MUTATION_KINDS = [
  "create",
  "patch",
  "set-completion",
  "correct-completed-timeline",
  "place",
  "assign-list",
  "set-labels",
  "delete"
] as const satisfies readonly z.infer<typeof strictSyncMutationSchema>["kind"][];
