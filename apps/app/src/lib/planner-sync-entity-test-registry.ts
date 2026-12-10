import { z } from "zod";

import { entityMutationBase, type SyncEntityMutation } from "./planner-sync-protocol/entity-sync";
import type * as Registry from "./planner-sync-protocol/registry";

/**
 * Test support for ADR 0055 entity mutations before Track B registers a real kind. A test file
 * registers these kinds by mocking the protocol registry:
 *
 * ```ts
 * vi.mock("./planner-sync-protocol/registry", async (importOriginal) => {
 *   const { withTestEntityMutations } = await import("./planner-sync-entity-test-registry");
 *   return withTestEntityMutations(await importOriginal());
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
    {
      kind: "list-create",
      entityKind: "list",
      schema: entitySchema("list", "list-create", { name: z.string().min(1).max(100) })
    },
    {
      kind: "list-rename",
      entityKind: "list",
      schema: entitySchema("list", "list-rename", { name: z.string().min(1).max(100) })
    },
    { kind: "list-move", entityKind: "list", schema: entitySchema("list", "list-move", {}) },
    {
      kind: "list-set-archived",
      entityKind: "list",
      // A field this build added with a default, as a later build might.
      schema: entitySchema("list", "list-set-archived", {
        archived: z.boolean(),
        reason: z.string().nullable().default(null)
      })
    },
    {
      kind: "label-create",
      entityKind: "label",
      schema: entitySchema("label", "label-create", { name: z.string().min(1).max(100) })
    }
  ]
};

/** The protocol registry with the test entity mutation kinds registered and gated. */
export function withTestEntityMutations(original: typeof Registry): typeof Registry {
  const registry = original.entityMutationRegistry(TEST_ENTITY_MUTATION_FAMILIES);
  return {
    ...original,
    SYNC_ENTITY_MUTATION_FAMILIES: TEST_ENTITY_MUTATION_FAMILIES,
    SYNC_ENTITY_MUTATION_KINDS: registry.kinds,
    syncEntityMutationSchema: registry.schema,
    SYNC_MUTATION_GATES: Object.freeze({ ...original.SYNC_MUTATION_GATES, ...registry.gates })
  };
}
