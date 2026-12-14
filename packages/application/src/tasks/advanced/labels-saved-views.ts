import { z } from "zod";

import { taskListIdSchema, taskQueryFilterSchema } from "../schemas";
import {
  advancedEntityIdSchema,
  domainFailure,
  domainSuccess,
  entityVersionSchema,
  idempotencyKeySchema,
  normalizePersonalName,
  normalizedShortNameSchema,
  uniqueValues,
  type AdvancedDomainResult
} from "./shared";

export const labelNameSchema = normalizedShortNameSchema;
export const labelColorTokenSchema = z.enum([
  "stone",
  "blue",
  "teal",
  "green",
  "amber",
  "orange",
  "rose",
  "violet"
]);
export const labelIconSchema = z.enum([
  "bookmark",
  "flag",
  "star",
  "heart",
  "leaf",
  "briefcase",
  "hash",
  "alarm-clock",
  "zap",
  "target",
  "sparkles",
  "lightbulb",
  "brain",
  "bug",
  "code-2",
  "laptop",
  "book-open",
  "graduation-cap",
  "palette",
  "music",
  "camera",
  "gamepad-2",
  "dumbbell",
  "heart-pulse",
  "utensils",
  "coffee",
  "shopping-cart",
  "home",
  "users",
  "message-circle",
  "plane",
  "calendar-days"
]);

export const labelSchema = z
  .object({
    id: advancedEntityIdSchema,
    name: labelNameSchema,
    normalizedName: z.string().min(1).max(200),
    colorToken: labelColorTokenSchema.default("stone"),
    icon: labelIconSchema.nullable().default(null),
    // Omitted by results that did not resolve custom-icon state, so a caller keeps what it knows.
    hasCustomIcon: z.boolean().optional(),
    archived: z.boolean(),
    version: entityVersionSchema
  })
  .strict()
  .superRefine((label, context) => {
    if (label.normalizedName !== normalizePersonalName(label.name)) {
      context.addIssue({
        code: "custom",
        message: "The normalized label name does not match its display name.",
        path: ["normalizedName"]
      });
    }
  });

export const labelsSchema = z
  .array(labelSchema)
  .max(500)
  .superRefine((labels, context) => {
    if (!uniqueValues(labels.map(({ id }) => id))) {
      context.addIssue({ code: "custom", message: "Label IDs must be unique." });
    }
    if (!uniqueValues(labels.map(({ normalizedName }) => normalizedName))) {
      context.addIssue({
        code: "custom",
        message: "Label names must be unique without regard to case."
      });
    }
  });

export const listLabelSchema = labelSchema
  .extend({
    listId: taskListIdSchema
  })
  .strict();

export const listLabelsSchema = z
  .array(listLabelSchema)
  .max(500)
  .superRefine((labels, context) => {
    if (!uniqueValues(labels.map(({ id }) => id))) {
      context.addIssue({ code: "custom", message: "List-label IDs must be unique." });
    }
    if (!uniqueValues(labels.map(({ normalizedName }) => normalizedName))) {
      context.addIssue({
        code: "custom",
        message: "List-label names must be unique without regard to case."
      });
    }
    if (new Set(labels.map(({ listId }) => listId)).size > 1) {
      context.addIssue({
        code: "custom",
        message: "A List-label catalog must belong to exactly one List."
      });
    }
  });

export const labelCommandSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("create"),
      expectedCount: z.number().int().nonnegative().max(500),
      idempotencyKey: idempotencyKeySchema,
      id: advancedEntityIdSchema,
      name: labelNameSchema,
      colorToken: labelColorTokenSchema.default("stone"),
      icon: labelIconSchema.nullable().default(null)
    })
    .strict(),
  z
    .object({
      kind: z.enum(["archive", "restore"]),
      idempotencyKey: idempotencyKeySchema,
      labelId: advancedEntityIdSchema,
      expectedVersion: entityVersionSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("rename"),
      idempotencyKey: idempotencyKeySchema,
      labelId: advancedEntityIdSchema,
      expectedVersion: entityVersionSchema,
      name: labelNameSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("set_color"),
      idempotencyKey: idempotencyKeySchema,
      labelId: advancedEntityIdSchema,
      expectedVersion: entityVersionSchema,
      colorToken: labelColorTokenSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("set_icon"),
      idempotencyKey: idempotencyKeySchema,
      labelId: advancedEntityIdSchema,
      expectedVersion: entityVersionSchema,
      icon: labelIconSchema.nullable()
    })
    .strict()
]);

/**
 * The label fields a v2 field-level update may change (ADR 0055, "Field updates"). A label's List
 * scope is fixed when it is created, so `listId` is not one of them.
 */
const labelFieldsV2Schema = z
  .object({
    name: labelNameSchema.optional(),
    icon: labelIconSchema.nullable().optional(),
    colorToken: labelColorTokenSchema.optional()
  })
  .strict();

/**
 * `labels.apply_v2` and `list_labels.apply_v2` (ADR 0055): the catalog writes an offline client
 * queues.
 *
 * - `create`: the caller generates the label ID. The server counts the 500-label bound under its
 *   lock, so there is no `expectedCount`; an ID or name that is taken is a conflict.
 * - `update`: field-level compare-and-set. Every field in `expected` must also be in `values`. A
 *   field that already holds its attempted value is left alone; one that holds neither the
 *   expected nor the attempted value is a conflict naming that field. A field without an expected
 *   value is written as given.
 * - `move`: one label among its scope's active labels. `afterId` is the label it follows and
 *   `beforeId` the label it precedes, each null at an edge. A missing anchor falls back to the
 *   other anchor, then to the named edge, then to the end. The latest accepted move wins.
 *
 * Archive and restore stay on v1 `labels.apply` and `list_labels.apply`.
 */
export const labelCommandV2Schema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("create"),
      idempotencyKey: idempotencyKeySchema,
      id: advancedEntityIdSchema,
      name: labelNameSchema,
      colorToken: labelColorTokenSchema.default("stone"),
      icon: labelIconSchema.nullable().default(null)
    })
    .strict(),
  z
    .object({
      kind: z.literal("update"),
      idempotencyKey: idempotencyKeySchema,
      labelId: advancedEntityIdSchema,
      values: labelFieldsV2Schema,
      expected: labelFieldsV2Schema.optional()
    })
    .strict()
    .superRefine(({ values, expected }, context) => {
      if (Object.keys(values).length === 0) {
        context.addIssue({
          code: "custom",
          message: "A label update changes at least one field.",
          path: ["values"]
        });
      }
      for (const field of Object.keys(expected ?? {})) {
        if (!(field in values)) {
          context.addIssue({
            code: "custom",
            message: "An expected value needs an attempted value for the same field.",
            path: ["expected", field]
          });
        }
      }
    }),
  z
    .object({
      kind: z.literal("move"),
      idempotencyKey: idempotencyKeySchema,
      labelId: advancedEntityIdSchema,
      afterId: advancedEntityIdSchema.nullable(),
      beforeId: advancedEntityIdSchema.nullable()
    })
    .strict()
    .superRefine(({ labelId, afterId, beforeId }, context) => {
      for (const [field, value] of Object.entries({ afterId, beforeId })) {
        if (value === labelId) {
          context.addIssue({
            code: "custom",
            message: "A label cannot be its own anchor.",
            path: [field]
          });
        }
      }
      if (afterId !== null && afterId === beforeId) {
        context.addIssue({
          code: "custom",
          message: "A label cannot follow and precede the same label.",
          path: ["beforeId"]
        });
      }
    })
]);

export const removeLabelInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    labelId: advancedEntityIdSchema,
    expectedVersion: entityVersionSchema
  })
  .strict();

export const removeLabelOutputSchema = z
  .object({
    labelId: advancedEntityIdSchema,
    removed: z.literal(true),
    version: entityVersionSchema
  })
  .strict();

export type Label = z.output<typeof labelSchema>;
export type ListLabel = z.output<typeof listLabelSchema>;
export type LabelCommand = z.output<typeof labelCommandSchema>;
export type LabelCommandV2 = z.output<typeof labelCommandV2Schema>;

export type LabelTransition = Readonly<{
  labels: readonly Label[];
  label: Label;
  event: "created" | "renamed" | "color_changed" | "icon_changed" | "archived" | "restored";
}>;

export function applyLabelCommand(
  labelsValue: unknown,
  commandValue: unknown
): AdvancedDomainResult<LabelTransition> {
  const labels = labelsSchema.parse(labelsValue);
  const command = labelCommandSchema.parse(commandValue);

  if (command.kind === "create") {
    if (labels.length !== command.expectedCount) {
      return domainFailure("CONFLICT", "Labels changed before the new label was created.");
    }
    if (labels.length >= 500) {
      return domainFailure("LIMIT_REACHED", "At most 500 labels can be active or archived.");
    }
    const normalizedName = normalizePersonalName(command.name);
    if (labels.some(({ id }) => id === command.id)) {
      return domainFailure("DUPLICATE", "A label with that ID already exists.");
    }
    if (labels.some((label) => label.normalizedName === normalizedName)) {
      return domainFailure("DUPLICATE", "A label with that name already exists.");
    }
    const label = labelSchema.parse({
      id: command.id,
      name: command.name,
      normalizedName,
      colorToken: command.colorToken,
      icon: command.icon,
      archived: false,
      version: 1
    });
    return domainSuccess({
      labels: labelsSchema.parse([...labels, label]),
      label,
      event: "created"
    });
  }

  const index = labels.findIndex(({ id }) => id === command.labelId);
  if (index < 0) return domainFailure("NOT_FOUND", "The label was not found.");
  const current = labels[index]!;
  if (current.version !== command.expectedVersion) {
    return domainFailure("CONFLICT", "The label has changed.");
  }

  let label: Label;
  let event: LabelTransition["event"];
  if (command.kind === "rename") {
    const normalizedName = normalizePersonalName(command.name);
    if (
      labels.some(
        (candidate) => candidate.id !== current.id && candidate.normalizedName === normalizedName
      )
    ) {
      return domainFailure("DUPLICATE", "A label with that name already exists.");
    }
    label = labelSchema.parse({
      ...current,
      name: command.name,
      normalizedName,
      version: current.version + 1
    });
    event = "renamed";
  } else if (command.kind === "set_color") {
    if (current.colorToken === command.colorToken) {
      return domainFailure("INVALID_STATE", "The label already uses that color.");
    }
    label = labelSchema.parse({
      ...current,
      colorToken: command.colorToken,
      version: current.version + 1
    });
    event = "color_changed";
  } else if (command.kind === "set_icon") {
    if (current.icon === command.icon) {
      return domainFailure("INVALID_STATE", "The label already uses that icon.");
    }
    label = labelSchema.parse({
      ...current,
      icon: command.icon,
      version: current.version + 1
    });
    event = "icon_changed";
  } else {
    const archived = command.kind === "archive";
    if (current.archived === archived) {
      return domainFailure(
        "INVALID_STATE",
        archived ? "The label is already archived." : "The label is already active."
      );
    }
    label = labelSchema.parse({
      ...current,
      archived,
      version: current.version + 1
    });
    event = archived ? "archived" : "restored";
  }

  const next = [...labels];
  next[index] = label;
  return domainSuccess({ labels: labelsSchema.parse(next), label, event });
}

export type ListLabelTransition = Readonly<{
  labels: readonly ListLabel[];
  label: ListLabel;
  event: LabelTransition["event"];
}>;

export function applyListLabelCommand(
  listIdValue: unknown,
  labelsValue: unknown,
  commandValue: unknown
): AdvancedDomainResult<ListLabelTransition> {
  const listId = taskListIdSchema.parse(listIdValue);
  const labels = listLabelsSchema.parse(labelsValue);
  if (labels.some((label) => label.listId !== listId)) {
    return domainFailure("INVALID_STATE", "The List-label catalog belongs to another List.");
  }
  const result = applyLabelCommand(
    labels.map(({ listId: _listId, ...label }) => label),
    commandValue
  );
  if (!result.ok) return result;
  return domainSuccess({
    labels: listLabelsSchema.parse(result.value.labels.map((label) => ({ ...label, listId }))),
    label: listLabelSchema.parse({ ...result.value.label, listId }),
    event: result.value.event
  });
}

export function validateLabelRemoval(
  labelsValue: unknown,
  inputValue: unknown
): AdvancedDomainResult<Label> {
  const labels = labelsSchema.parse(labelsValue);
  const input = removeLabelInputSchema.parse(inputValue);
  const current = labels.find(({ id }) => id === input.labelId);
  if (!current) return domainFailure("NOT_FOUND", "The label was not found.");
  if (current.version !== input.expectedVersion) {
    return domainFailure("CONFLICT", "The label has changed.");
  }
  if (!current.archived) {
    return domainFailure("INVALID_STATE", "Archive the label before permanently deleting it.");
  }
  return domainSuccess(current);
}

export function validateListLabelRemoval(
  listIdValue: unknown,
  labelsValue: unknown,
  inputValue: unknown
): AdvancedDomainResult<ListLabel> {
  const listId = taskListIdSchema.parse(listIdValue);
  const labels = listLabelsSchema.parse(labelsValue);
  if (labels.some((label) => label.listId !== listId)) {
    return domainFailure("INVALID_STATE", "The List-label catalog belongs to another List.");
  }
  const result = validateLabelRemoval(
    labels.map(({ listId: _listId, ...label }) => label),
    inputValue
  );
  return result.ok ? domainSuccess(listLabelSchema.parse({ ...result.value, listId })) : result;
}

export const savedTaskViewBaseSchema = z.enum([
  "today",
  "upcoming",
  "all",
  "important",
  "overdue",
  "completed"
]);

export const savedTaskViewFilterSchema = taskQueryFilterSchema;

export const savedTaskViewDefinitionSchema = z
  .object({
    base: savedTaskViewBaseSchema,
    filters: z
      .array(savedTaskViewFilterSchema)
      .max(9)
      .refine(
        (filters) => uniqueValues(filters.map(({ field }) => field)),
        "A saved view can contain at most one filter for each field."
      ),
    sort: z.enum([
      "default",
      "title_asc",
      "planned_asc",
      "due_asc",
      "priority_desc",
      "status_asc",
      "completed_desc",
      "created_desc"
    ])
  })
  .strict();

export const savedTaskViewSchema = z
  .object({
    id: advancedEntityIdSchema,
    name: normalizedShortNameSchema,
    normalizedName: z.string().min(1).max(200),
    definition: savedTaskViewDefinitionSchema,
    archived: z.boolean(),
    version: entityVersionSchema
  })
  .strict()
  .superRefine((view, context) => {
    if (view.normalizedName !== normalizePersonalName(view.name)) {
      context.addIssue({
        code: "custom",
        message: "The normalized saved-view name does not match its display name.",
        path: ["normalizedName"]
      });
    }
  });

export const savedTaskViewsSchema = z
  .array(savedTaskViewSchema)
  .max(100)
  .superRefine((views, context) => {
    if (!uniqueValues(views.map(({ id }) => id))) {
      context.addIssue({ code: "custom", message: "Saved-view IDs must be unique." });
    }
    if (!uniqueValues(views.map(({ normalizedName }) => normalizedName))) {
      context.addIssue({
        code: "custom",
        message: "Saved-view names must be unique without regard to case."
      });
    }
  });

export const savedTaskViewCommandSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("create"),
      expectedCount: z.number().int().nonnegative().max(100),
      idempotencyKey: idempotencyKeySchema,
      id: advancedEntityIdSchema,
      name: normalizedShortNameSchema,
      definition: savedTaskViewDefinitionSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("rename"),
      idempotencyKey: idempotencyKeySchema,
      viewId: advancedEntityIdSchema,
      expectedVersion: entityVersionSchema,
      name: normalizedShortNameSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("update_definition"),
      idempotencyKey: idempotencyKeySchema,
      viewId: advancedEntityIdSchema,
      expectedVersion: entityVersionSchema,
      definition: savedTaskViewDefinitionSchema
    })
    .strict(),
  z
    .object({
      kind: z.enum(["archive", "restore"]),
      idempotencyKey: idempotencyKeySchema,
      viewId: advancedEntityIdSchema,
      expectedVersion: entityVersionSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("reorder"),
      idempotencyKey: idempotencyKeySchema,
      viewId: advancedEntityIdSchema,
      expectedVersion: entityVersionSchema,
      targetIndex: z.number().int().nonnegative().max(99)
    })
    .strict()
]);

/**
 * The saved-view fields a v2 field-level update may change (ADR 0055, "Field updates"). The
 * definition is compared and replaced whole.
 */
const savedTaskViewFieldsV2Schema = z
  .object({
    name: normalizedShortNameSchema.optional(),
    definition: savedTaskViewDefinitionSchema.optional()
  })
  .strict();

/**
 * `saved_views.apply_v2` (ADR 0055): the saved-view writes an offline client queues.
 *
 * - `create`: the caller generates the view ID. The server counts the 100-view bound under its
 *   lock, so there is no `expectedCount`; an ID or name that is taken is a conflict, and a List
 *   or label the definition names that the owner does not have is a missing reference.
 * - `update`: field-level compare-and-set of the name or the whole definition, as for labels.
 * - `move`: one view among the views in its archive state. `afterId` is the view it follows and
 *   `beforeId` the view it precedes, each null at an edge, with the label fallbacks. The latest
 *   accepted move wins.
 *
 * Archive and restore stay on v1 `saved_views.apply`.
 */
export const savedTaskViewCommandV2Schema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("create"),
      idempotencyKey: idempotencyKeySchema,
      id: advancedEntityIdSchema,
      name: normalizedShortNameSchema,
      definition: savedTaskViewDefinitionSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("update"),
      idempotencyKey: idempotencyKeySchema,
      viewId: advancedEntityIdSchema,
      values: savedTaskViewFieldsV2Schema,
      expected: savedTaskViewFieldsV2Schema.optional()
    })
    .strict()
    .superRefine(({ values, expected }, context) => {
      if (Object.keys(values).length === 0) {
        context.addIssue({
          code: "custom",
          message: "A saved-view update changes at least one field.",
          path: ["values"]
        });
      }
      for (const field of Object.keys(expected ?? {})) {
        if (!(field in values)) {
          context.addIssue({
            code: "custom",
            message: "An expected value needs an attempted value for the same field.",
            path: ["expected", field]
          });
        }
      }
    }),
  z
    .object({
      kind: z.literal("move"),
      idempotencyKey: idempotencyKeySchema,
      viewId: advancedEntityIdSchema,
      afterId: advancedEntityIdSchema.nullable(),
      beforeId: advancedEntityIdSchema.nullable()
    })
    .strict()
    .superRefine(({ viewId, afterId, beforeId }, context) => {
      for (const [field, value] of Object.entries({ afterId, beforeId })) {
        if (value === viewId) {
          context.addIssue({
            code: "custom",
            message: "A saved view cannot be its own anchor.",
            path: [field]
          });
        }
      }
      if (afterId !== null && afterId === beforeId) {
        context.addIssue({
          code: "custom",
          message: "A saved view cannot follow and precede the same view.",
          path: ["beforeId"]
        });
      }
    })
]);

export type SavedTaskView = z.output<typeof savedTaskViewSchema>;
export type SavedTaskViewDefinition = z.output<typeof savedTaskViewDefinitionSchema>;
export type SavedTaskViewCommand = z.output<typeof savedTaskViewCommandSchema>;
export type SavedTaskViewCommandV2 = z.output<typeof savedTaskViewCommandV2Schema>;

export type SavedTaskViewTransition = Readonly<{
  views: readonly SavedTaskView[];
  view: SavedTaskView;
  event: "created" | "renamed" | "definition_updated" | "archived" | "restored" | "reordered";
}>;

export function applySavedTaskViewCommand(
  viewsValue: unknown,
  commandValue: unknown
): AdvancedDomainResult<SavedTaskViewTransition> {
  const views = savedTaskViewsSchema.parse(viewsValue);
  const command = savedTaskViewCommandSchema.parse(commandValue);

  if (command.kind === "create") {
    if (views.length !== command.expectedCount) {
      return domainFailure("CONFLICT", "Saved views changed before the new view was created.");
    }
    if (views.length >= 100) {
      return domainFailure("LIMIT_REACHED", "At most 100 saved views can be active or archived.");
    }
    const normalizedName = normalizePersonalName(command.name);
    if (views.some(({ id }) => id === command.id)) {
      return domainFailure("DUPLICATE", "A saved view with that ID already exists.");
    }
    if (views.some((view) => view.normalizedName === normalizedName)) {
      return domainFailure("DUPLICATE", "A saved view with that name already exists.");
    }
    const view = savedTaskViewSchema.parse({
      id: command.id,
      name: command.name,
      normalizedName,
      definition: command.definition,
      archived: false,
      version: 1
    });
    return domainSuccess({
      views: savedTaskViewsSchema.parse([...views, view]),
      view,
      event: "created"
    });
  }

  const index = views.findIndex(({ id }) => id === command.viewId);
  if (index < 0) return domainFailure("NOT_FOUND", "The saved view was not found.");
  const current = views[index]!;
  if (current.version !== command.expectedVersion) {
    return domainFailure("CONFLICT", "The saved view has changed.");
  }

  let view: SavedTaskView;
  let event: SavedTaskViewTransition["event"];
  if (command.kind === "rename") {
    const normalizedName = normalizePersonalName(command.name);
    if (
      views.some(
        (candidate) => candidate.id !== current.id && candidate.normalizedName === normalizedName
      )
    ) {
      return domainFailure("DUPLICATE", "A saved view with that name already exists.");
    }
    view = savedTaskViewSchema.parse({
      ...current,
      name: command.name,
      normalizedName,
      version: current.version + 1
    });
    event = "renamed";
  } else if (command.kind === "update_definition") {
    view = savedTaskViewSchema.parse({
      ...current,
      definition: command.definition,
      version: current.version + 1
    });
    event = "definition_updated";
  } else if (command.kind === "reorder") {
    const next = [...views];
    const [moving] = next.splice(index, 1);
    view = savedTaskViewSchema.parse({
      ...moving!,
      version: moving!.version + 1
    });
    next.splice(Math.min(command.targetIndex, next.length), 0, view);
    return domainSuccess({
      views: savedTaskViewsSchema.parse(next),
      view,
      event: "reordered"
    });
  } else {
    const archived = command.kind === "archive";
    if (current.archived === archived) {
      return domainFailure(
        "INVALID_STATE",
        archived ? "The saved view is already archived." : "The saved view is already active."
      );
    }
    view = savedTaskViewSchema.parse({
      ...current,
      archived,
      version: current.version + 1
    });
    event = archived ? "archived" : "restored";
  }

  const next = [...views];
  next[index] = view;
  return domainSuccess({ views: savedTaskViewsSchema.parse(next), view, event });
}

export type SavedTaskViewReferenceIssue = Readonly<{
  filterIndex: number;
  field: "list" | "label";
  missingIds: readonly string[];
}>;

export function inspectSavedTaskViewReferences(
  definitionValue: unknown,
  references: Readonly<{
    listIds: ReadonlySet<string>;
    labelIds: ReadonlySet<string>;
  }>
): Readonly<{
  valid: boolean;
  issues: readonly SavedTaskViewReferenceIssue[];
  definition: SavedTaskViewDefinition;
}> {
  const definition = savedTaskViewDefinitionSchema.parse(definitionValue);
  const issues: SavedTaskViewReferenceIssue[] = [];
  definition.filters.forEach((filter, filterIndex) => {
    if (filter.field !== "list" && filter.field !== "label") return;
    const available = filter.field === "list" ? references.listIds : references.labelIds;
    const missingIds = filter.ids.filter((id) => !available.has(id));
    if (missingIds.length > 0) {
      issues.push({ filterIndex, field: filter.field, missingIds });
    }
  });
  return { valid: issues.length === 0, issues, definition };
}
