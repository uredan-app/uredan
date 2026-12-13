import { z } from "zod";

import { ApplicationError } from "../errors";

/**
 * Why a catalog write conflicted (ADR 0055, "Merge and conflict rules"), carried in the
 * `details` of a `CONFLICT` application error. MCP clients read it from the error; the sync
 * adapter maps it to a protocol result. It names fields only, never values.
 *
 * - `already-exists`: a caller-generated ID, or a name that must be unique, is taken.
 * - `changed-field`: each named field holds neither the expected nor the attempted value.
 * - `reference-missing`: a referenced entity, such as a parent List, no longer exists.
 * - `reference-archived`: a referenced entity was archived.
 * - `invalid-hierarchy`: the result would be a cycle or nest deeper than four levels.
 * - `limit-reached`: a create would exceed its catalog's bound, such as 500 labels in one scope.
 */
export const catalogConflictSchema = z.discriminatedUnion("reason", [
  z.object({ reason: z.literal("already-exists") }).strict(),
  z
    .object({
      reason: z.literal("changed-field"),
      fields: z.array(z.string().min(1).max(50)).min(1).max(10)
    })
    .strict(),
  z
    .object({
      reason: z.literal("reference-missing"),
      fields: z.array(z.string().min(1).max(50)).min(1).max(10)
    })
    .strict(),
  z
    .object({
      reason: z.literal("reference-archived"),
      fields: z.array(z.string().min(1).max(50)).min(1).max(10)
    })
    .strict(),
  z.object({ reason: z.literal("invalid-hierarchy") }).strict(),
  z.object({ reason: z.literal("limit-reached") }).strict()
]);

export type CatalogConflict = z.output<typeof catalogConflictSchema>;

export function catalogConflictError(conflict: CatalogConflict, message: string): ApplicationError {
  return new ApplicationError("CONFLICT", message, {
    details: { catalogConflict: catalogConflictSchema.parse(conflict) }
  });
}

/** The catalog conflict an error carries, or null for any other error. */
export function readCatalogConflict(error: unknown): CatalogConflict | null {
  if (!(error instanceof ApplicationError) || error.code !== "CONFLICT") return null;
  const parsed = catalogConflictSchema.safeParse(error.details?.catalogConflict);
  return parsed.success ? parsed.data : null;
}
