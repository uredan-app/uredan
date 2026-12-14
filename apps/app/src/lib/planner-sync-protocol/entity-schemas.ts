import { z } from "zod";

import {
  labelEntityMutationSchemas,
  listEntityMutationSchemas,
  savedViewEntityMutationSchemas
} from "./entities";
import type { SyncEntityMutation } from "./entity-sync";

/**
 * The schemas of the registered entity mutation kinds (ADR 0055), for the server and pages only.
 * The Background Sync worker never imports this module: it uploads queued changes as stored, and
 * a page replica receives the parse through its `parseEntityMutation` option, so the worker's
 * bundle leaves the schemas out. Each family here has the same name and kinds as in
 * `SYNC_ENTITY_MUTATION_FAMILIES`.
 */
export type SyncEntityMutationSchemaFamilies = Readonly<
  Record<string, Readonly<Record<string, z.ZodType<SyncEntityMutation>>>>
>;

/** One schema accepting every kind in the families, and nothing while none is registered. */
export function entityMutationSchema(
  families: SyncEntityMutationSchemaFamilies
): z.ZodType<SyncEntityMutation> {
  const schemas = Object.values(families).flatMap((family) => Object.values(family));
  return (
    schemas.length === 0
      ? z.never()
      : z.union(schemas as [z.ZodType<SyncEntityMutation>, ...z.ZodType<SyncEntityMutation>[]])
  ) as z.ZodType<SyncEntityMutation>;
}

export const SYNC_ENTITY_MUTATION_SCHEMA_FAMILIES: SyncEntityMutationSchemaFamilies = {
  // Track B step B1 (ADR 0055): Lists.
  lists: listEntityMutationSchemas,
  // Track B step B2 (ADR 0055): global and List-scoped labels.
  labels: labelEntityMutationSchemas,
  // Track B step B3 (ADR 0055): saved views.
  savedViews: savedViewEntityMutationSchemas
};

export const syncEntityMutationSchema: z.ZodType<SyncEntityMutation> = entityMutationSchema(
  SYNC_ENTITY_MUTATION_SCHEMA_FAMILIES
);
