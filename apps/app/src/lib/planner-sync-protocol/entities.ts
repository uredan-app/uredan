import { z } from "zod";

import { entityMutationBase } from "./entity-sync";
import { revisionSchema } from "./primitives";

/**
 * Entity-addressed catalog mutations (ADR 0055, "Protocol evolution"). Each kind maps to one
 * canonical `@uredan/application` capability that MCP also exposes; the server validates icon
 * and colour tokens, names, and hierarchy there, so this schema checks only the wire shape.
 */

/** A List name as the browser sends it; the server trims and bounds it again. */
const entityNameSchema = z.string().trim().min(1).max(100);
/** Icon and colour tokens; the canonical capability accepts only the tokens it knows. */
const presentationTokenSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const sortKeySchema = z.number().finite();

const listBase = {
  ...entityMutationBase,
  entityKind: z.literal("list")
} as const;

/** The List fields a `list-update` may change; changing the parent is a `list-move`. */
const listFieldsSchema = z
  .object({
    name: entityNameSchema.optional(),
    icon: presentationTokenSchema.nullable().optional(),
    colorToken: presentationTokenSchema.nullable().optional()
  })
  .strict();

/** `lists.create_v5`: a List with the ID the browser generated, at the end of its parent. */
export const listCreateMutationSchema = z
  .object({
    ...listBase,
    kind: z.literal("list-create"),
    baseRevision: z.null(),
    list: z
      .object({
        name: entityNameSchema,
        icon: presentationTokenSchema.nullable(),
        colorToken: presentationTokenSchema.nullable(),
        parentListId: z.uuid().nullable()
      })
      .strict()
  })
  .strict()
  .refine(({ entityId, list }) => list.parentListId !== entityId, {
    message: "A List cannot be its own parent.",
    path: ["list", "parentListId"]
  });

/** `lists.update_v5`: field updates, each with its expected base value. */
export const listUpdateMutationSchema = z
  .object({
    ...listBase,
    kind: z.literal("list-update"),
    baseRevision: revisionSchema,
    values: listFieldsSchema,
    expected: listFieldsSchema
  })
  .strict()
  .refine(
    ({ values, expected }) =>
      Object.keys(values).length > 0 &&
      Object.keys(values).length === Object.keys(expected).length &&
      Object.keys(values).every((field) => field in expected),
    "Every changed List field carries its expected base value."
  );

/**
 * `lists.move`: anchors under the destination parent, the browser's provisional key, and the
 * previous parent and key so the replica can rebase it. The server computes the canonical key.
 */
export const listMoveMutationSchema = z
  .object({
    ...listBase,
    kind: z.literal("list-move"),
    baseRevision: revisionSchema,
    parentListId: z.uuid().nullable(),
    previousParentListId: z.uuid().nullable(),
    afterId: z.uuid().nullable(),
    beforeId: z.uuid().nullable(),
    sortKey: sortKeySchema,
    previousSortKey: sortKeySchema
  })
  .strict()
  .refine(
    ({ entityId, parentListId, afterId, beforeId }) =>
      parentListId !== entityId && afterId !== entityId && beforeId !== entityId,
    "A List cannot be its own parent or anchor."
  )
  .refine(
    ({ afterId, beforeId }) => afterId === null || afterId !== beforeId,
    "A List cannot follow and precede the same sibling."
  );

/** `lists.archive_v4` or `lists.restore_v4`; setting the current state is a no-op. */
export const listSetArchivedMutationSchema = z
  .object({
    ...listBase,
    kind: z.literal("list-set-archived"),
    baseRevision: revisionSchema,
    archived: z.boolean(),
    previousArchived: z.boolean()
  })
  .strict();

/** The List family, in registry order. */
export const listMutationSchemas = [
  listCreateMutationSchema,
  listUpdateMutationSchema,
  listMoveMutationSchema,
  listSetArchivedMutationSchema
] as const;

/** Every catalog entity mutation kind this build can apply, by entity kind. */
export const ENTITY_MUTATION_KINDS = {
  list: ["list-create", "list-update", "list-move", "list-set-archived"]
} as const;

export type ListMutation =
  | z.infer<typeof listCreateMutationSchema>
  | z.infer<typeof listUpdateMutationSchema>
  | z.infer<typeof listMoveMutationSchema>
  | z.infer<typeof listSetArchivedMutationSchema>;
