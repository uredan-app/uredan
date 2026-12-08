import { z } from "zod";

import { captureMutationSchemas } from "./capture";
import type { SyncEntityMutation } from "./entity-sync";
import { fieldMutationSchemas, normalizeLegacyTimelinePatch } from "./fields";
import { BASELINE_SYNC_MUTATION_GATE, type SyncMutationGate } from "./gates";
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

/**
 * The revision-2 kinds, frozen. Every build has always uploaded them, so they stay advertised,
 * applied, and queued whatever the switches say. A kind added later never joins this list; it
 * declares its gate below instead.
 */
export const BASELINE_SYNC_MUTATION_KINDS = Object.freeze([
  "create",
  "patch",
  "set-completion",
  "correct-completed-timeline",
  "place",
  "assign-list",
  "set-labels",
  "delete"
] as const);

/**
 * Each registered kind's gate (ADR 0055, "Feature advertisement"), in registry order. A kind
 * added after revision 2 declares `SWITCHED_SYNC_MUTATION_GATE` or `entitySyncMutationGate(kind)`
 * from `./gates`.
 */
export const SYNC_MUTATION_GATES = Object.freeze({
  create: BASELINE_SYNC_MUTATION_GATE,
  patch: BASELINE_SYNC_MUTATION_GATE,
  "set-completion": BASELINE_SYNC_MUTATION_GATE,
  "correct-completed-timeline": BASELINE_SYNC_MUTATION_GATE,
  place: BASELINE_SYNC_MUTATION_GATE,
  "assign-list": BASELINE_SYNC_MUTATION_GATE,
  "set-labels": BASELINE_SYNC_MUTATION_GATE,
  delete: BASELINE_SYNC_MUTATION_GATE
} satisfies Record<(typeof SYNC_MUTATION_KINDS)[number], SyncMutationGate>);

/**
 * The registry of entity-addressed mutation schemas (ADR 0055), by family, like the task
 * families above. Each schema extends `entityMutationBase` with a literal `kind` and
 * `entityKind`. Track B registers the catalog family; until a family is registered nothing
 * parses here, so an entity mutation is settled exactly as before.
 */
export const SYNC_ENTITY_MUTATION_SCHEMA_FAMILIES: Readonly<
  Record<string, readonly z.ZodType<SyncEntityMutation>[]>
> = {};

const entityMutationSchemas = Object.values(SYNC_ENTITY_MUTATION_SCHEMA_FAMILIES).flat();

export const syncEntityMutationSchema: z.ZodType<SyncEntityMutation> =
  entityMutationSchemas.length === 0
    ? z.never()
    : z.union(
        entityMutationSchemas as [z.ZodType<SyncEntityMutation>, ...z.ZodType<SyncEntityMutation>[]]
      );

/** The entity mutation kinds this build can apply, in registry order. */
export const SYNC_ENTITY_MUTATION_KINDS: readonly string[] = [];
