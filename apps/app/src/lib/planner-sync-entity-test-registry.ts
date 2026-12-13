import { z } from "zod";

import type * as EntitySchemas from "./planner-sync-protocol/entity-schemas";
import { entityMutationBase, type SyncEntityMutation } from "./planner-sync-protocol/entity-sync";
import type * as Registry from "./planner-sync-protocol/registry";

/**
 * Test support for ADR 0055 entity mutations with kinds that are not registered. A test file
 * registers these kinds by mocking the protocol registry, for their gates, and the entity schema
 * registry, for their parse:
 *
 * ```ts
 * vi.mock("./planner-sync-protocol/registry", async (importOriginal) => {
 *   const { withTestEntityMutations } = await import("./planner-sync-entity-test-registry");
 *   return withTestEntityMutations(await importOriginal());
 * });
 * vi.mock("./planner-sync-protocol/entity-schemas", async (importOriginal) => {
 *   const { withTestEntityMutationSchemas } = await import("./planner-sync-entity-test-registry");
 *   return withTestEntityMutationSchemas(await importOriginal());
 * });
 * ```
 *
 * It imports protocol modules directly, never the `planner-sync-protocol` barrel, which would
 * load the registry being mocked.
 */

function entitySchema<Shape extends z.ZodRawShape>(
  entityKind: "list" | "label",
  kind: string,
  shape: Shape
) {
  return z.object({
    ...entityMutationBase,
    entityKind: z.literal(entityKind),
    kind: z.literal(kind),
    ...shape
  }) as unknown as z.ZodType<SyncEntityMutation>;
}

export const TEST_ENTITY_MUTATION_FAMILIES: Registry.SyncEntityMutationFamilies = {
  test: [
    { kind: "list-create", entityKind: "list" },
    { kind: "list-rename", entityKind: "list" },
    { kind: "list-move", entityKind: "list" },
    { kind: "list-set-archived", entityKind: "list" },
    { kind: "label-create", entityKind: "label" }
  ]
};

export const TEST_ENTITY_MUTATION_SCHEMA_FAMILIES: EntitySchemas.SyncEntityMutationSchemaFamilies =
  {
    test: {
      "list-create": entitySchema("list", "list-create", { name: z.string().min(1).max(100) }),
      "list-rename": entitySchema("list", "list-rename", { name: z.string().min(1).max(100) }),
      "list-move": entitySchema("list", "list-move", {}),
      // A field this build added with a default, as a later build might.
      "list-set-archived": entitySchema("list", "list-set-archived", {
        archived: z.boolean(),
        reason: z.string().nullable().default(null)
      }),
      "label-create": entitySchema("label", "label-create", { name: z.string().min(1).max(100) })
    }
  };

/** The protocol registry with the test entity mutation kinds registered and gated. */
export function withTestEntityMutations(original: typeof Registry): typeof Registry {
  const registry = original.entityMutationRegistry(TEST_ENTITY_MUTATION_FAMILIES);
  return {
    ...original,
    SYNC_ENTITY_MUTATION_FAMILIES: TEST_ENTITY_MUTATION_FAMILIES,
    SYNC_ENTITY_MUTATION_KINDS: registry.kinds,
    SYNC_MUTATION_GATES: Object.freeze({ ...original.SYNC_MUTATION_GATES, ...registry.gates })
  };
}

/** The entity schema registry with the test entity mutation kinds' schemas. */
export function withTestEntityMutationSchemas(
  original: typeof EntitySchemas
): typeof EntitySchemas {
  return {
    ...original,
    SYNC_ENTITY_MUTATION_SCHEMA_FAMILIES: TEST_ENTITY_MUTATION_SCHEMA_FAMILIES,
    syncEntityMutationSchema: original.entityMutationSchema(TEST_ENTITY_MUTATION_SCHEMA_FAMILIES)
  };
}
