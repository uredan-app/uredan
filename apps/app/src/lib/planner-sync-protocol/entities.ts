import { z } from "zod";

import { entityMutationBase, type SyncEntityMutation } from "./entity-sync";
import { revisionSchema } from "./primitives";

/**
 * Entity-addressed catalog mutations (ADR 0055, "Protocol evolution"). Each kind maps to one
 * canonical `@uredan/application` capability that MCP also exposes; the server validates icon
 * and colour tokens, names, and hierarchy there, so this schema checks only the wire shape.
 */

/** A List or label name as the browser sends it; the server trims and bounds it again. */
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

/**
 * `lists.create_v5`: a List with the ID the browser generated, at the end of its parent. The
 * browser's provisional `sortKey` places it in this device's projection until the server's key
 * arrives; the server computes its own, as for a move.
 */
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
        parentListId: z.uuid().nullable(),
        sortKey: sortKeySchema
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

/**
 * The List family's schemas, by kind (ADR 0055, Track B step B1). Its kinds and gates are
 * registered in `./entity-kinds`, without these schemas, so the Background Sync worker can gate
 * them without bundling the schemas.
 */
export const listEntityMutationSchemas = {
  "list-create": listCreateMutationSchema as unknown as z.ZodType<SyncEntityMutation>,
  "list-update": listUpdateMutationSchema as unknown as z.ZodType<SyncEntityMutation>,
  "list-move": listMoveMutationSchema as unknown as z.ZodType<SyncEntityMutation>,
  "list-set-archived": listSetArchivedMutationSchema as unknown as z.ZodType<SyncEntityMutation>
} as const;

export type ListMutation =
  | z.infer<typeof listCreateMutationSchema>
  | z.infer<typeof listUpdateMutationSchema>
  | z.infer<typeof listMoveMutationSchema>
  | z.infer<typeof listSetArchivedMutationSchema>;

const labelBase = {
  ...entityMutationBase,
  entityKind: z.literal("label")
} as const;

/** The label fields a `label-update` may change; a label's List is fixed at creation. */
const labelFieldsSchema = z
  .object({
    name: entityNameSchema.optional(),
    icon: presentationTokenSchema.nullable().optional(),
    colorToken: presentationTokenSchema.optional()
  })
  .strict();

/**
 * `labels.apply_v2` or `list_labels.apply_v2` `create`: a label with the ID the browser
 * generated, global when `listId` is null and in that List otherwise. The server counts the
 * 500-label bound itself. A new label has no key, like one created online, so it sorts by name
 * after the keyed labels.
 */
export const labelCreateMutationSchema = z
  .object({
    ...labelBase,
    kind: z.literal("label-create"),
    baseRevision: z.null(),
    label: z
      .object({
        listId: z.uuid().nullable(),
        name: entityNameSchema,
        icon: presentationTokenSchema.nullable(),
        colorToken: presentationTokenSchema
      })
      .strict()
  })
  .strict();

/** `labels.apply_v2` or `list_labels.apply_v2` `update`, each field with its expected value. */
export const labelUpdateMutationSchema = z
  .object({
    ...labelBase,
    kind: z.literal("label-update"),
    baseRevision: revisionSchema,
    values: labelFieldsSchema,
    expected: labelFieldsSchema
  })
  .strict()
  .refine(
    ({ values, expected }) =>
      Object.keys(values).length > 0 &&
      Object.keys(values).length === Object.keys(expected).length &&
      Object.keys(values).every((field) => field in expected),
    "Every changed label field carries its expected base value."
  );

/**
 * `labels.apply_v2` or `list_labels.apply_v2` `move`: anchors among the label's scope, the
 * browser's provisional key, and the previous key (null for a label without one) so the replica
 * can rebase it. The server computes the canonical key.
 */
export const labelMoveMutationSchema = z
  .object({
    ...labelBase,
    kind: z.literal("label-move"),
    baseRevision: revisionSchema,
    afterId: z.uuid().nullable(),
    beforeId: z.uuid().nullable(),
    sortKey: sortKeySchema,
    previousSortKey: sortKeySchema.nullable()
  })
  .strict()
  .refine(
    ({ entityId, afterId, beforeId }) => afterId !== entityId && beforeId !== entityId,
    "A label cannot be its own anchor."
  )
  .refine(
    ({ afterId, beforeId }) => afterId === null || afterId !== beforeId,
    "A label cannot follow and precede the same label."
  );

/** `labels.apply` or `list_labels.apply` `archive` or `restore`; the current state is a no-op. */
export const labelSetArchivedMutationSchema = z
  .object({
    ...labelBase,
    kind: z.literal("label-set-archived"),
    baseRevision: revisionSchema,
    archived: z.boolean(),
    previousArchived: z.boolean()
  })
  .strict();

/**
 * The label family's schemas, by kind (ADR 0055, Track B step B2). Its kinds and gates are
 * registered in `./entity-kinds`, without these schemas.
 */
export const labelEntityMutationSchemas = {
  "label-create": labelCreateMutationSchema as unknown as z.ZodType<SyncEntityMutation>,
  "label-update": labelUpdateMutationSchema as unknown as z.ZodType<SyncEntityMutation>,
  "label-move": labelMoveMutationSchema as unknown as z.ZodType<SyncEntityMutation>,
  "label-set-archived": labelSetArchivedMutationSchema as unknown as z.ZodType<SyncEntityMutation>
} as const;

export type LabelMutation =
  | z.infer<typeof labelCreateMutationSchema>
  | z.infer<typeof labelUpdateMutationSchema>
  | z.infer<typeof labelMoveMutationSchema>
  | z.infer<typeof labelSetArchivedMutationSchema>;

const savedViewBase = {
  ...entityMutationBase,
  entityKind: z.literal("saved-view")
} as const;

/**
 * A saved view's base, filters, and sort, replaced whole (ADR 0055, "Saved views"). The server
 * validates it, and its List and label references, through `saved_views.apply_v2`.
 */
const savedViewDefinitionSchema = z.record(z.string(), z.unknown());

/** The saved-view fields a `saved-view-update` may change; its order is a `saved-view-move`. */
const savedViewFieldsSchema = z
  .object({
    name: entityNameSchema.optional(),
    definition: savedViewDefinitionSchema.optional()
  })
  .strict();

/**
 * `saved_views.apply_v2` `create`: a view with the ID the browser generated. The browser's
 * provisional `sortKey` places it after the active views on this device until the server's key
 * arrives. The server counts the 100-view bound itself.
 */
export const savedViewCreateMutationSchema = z
  .object({
    ...savedViewBase,
    kind: z.literal("saved-view-create"),
    baseRevision: z.null(),
    view: z
      .object({
        name: entityNameSchema,
        definition: savedViewDefinitionSchema,
        sortKey: sortKeySchema
      })
      .strict()
  })
  .strict();

/** `saved_views.apply_v2` `update`: the name or definition, each with its expected value. */
export const savedViewUpdateMutationSchema = z
  .object({
    ...savedViewBase,
    kind: z.literal("saved-view-update"),
    baseRevision: revisionSchema,
    values: savedViewFieldsSchema,
    expected: savedViewFieldsSchema
  })
  .strict()
  .refine(
    ({ values, expected }) =>
      Object.keys(values).length > 0 &&
      Object.keys(values).length === Object.keys(expected).length &&
      Object.keys(values).every((field) => field in expected),
    "Every changed saved-view field carries its expected base value."
  );

/**
 * `saved_views.apply_v2` `move`: anchors among the views in the same archive state, the
 * browser's provisional key, and the previous key so the replica can rebase it. The server
 * computes the canonical key.
 */
export const savedViewMoveMutationSchema = z
  .object({
    ...savedViewBase,
    kind: z.literal("saved-view-move"),
    baseRevision: revisionSchema,
    afterId: z.uuid().nullable(),
    beforeId: z.uuid().nullable(),
    sortKey: sortKeySchema,
    previousSortKey: sortKeySchema
  })
  .strict()
  .refine(
    ({ entityId, afterId, beforeId }) => afterId !== entityId && beforeId !== entityId,
    "A saved view cannot be its own anchor."
  )
  .refine(
    ({ afterId, beforeId }) => afterId === null || afterId !== beforeId,
    "A saved view cannot follow and precede the same view."
  );

/** `saved_views.apply` `archive` or `restore`; the current state is a no-op. */
export const savedViewSetArchivedMutationSchema = z
  .object({
    ...savedViewBase,
    kind: z.literal("saved-view-set-archived"),
    baseRevision: revisionSchema,
    archived: z.boolean(),
    previousArchived: z.boolean()
  })
  .strict();

/**
 * The saved-view family's schemas, by kind (ADR 0055, Track B step B3). Its kinds and gates are
 * registered in `./entity-kinds`, without these schemas.
 */
export const savedViewEntityMutationSchemas = {
  "saved-view-create": savedViewCreateMutationSchema as unknown as z.ZodType<SyncEntityMutation>,
  "saved-view-update": savedViewUpdateMutationSchema as unknown as z.ZodType<SyncEntityMutation>,
  "saved-view-move": savedViewMoveMutationSchema as unknown as z.ZodType<SyncEntityMutation>,
  "saved-view-set-archived":
    savedViewSetArchivedMutationSchema as unknown as z.ZodType<SyncEntityMutation>
} as const;

export type SavedViewMutation =
  | z.infer<typeof savedViewCreateMutationSchema>
  | z.infer<typeof savedViewUpdateMutationSchema>
  | z.infer<typeof savedViewMoveMutationSchema>
  | z.infer<typeof savedViewSetArchivedMutationSchema>;
