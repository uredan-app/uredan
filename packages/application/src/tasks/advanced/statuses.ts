import { z } from "zod";

import { taskListIdSchema, taskVersionSchema } from "../schemas";
import {
  advancedEntityIdSchema,
  entityVersionSchema,
  idempotencyKeySchema,
  normalizePersonalName,
  normalizedShortNameSchema,
  uniqueValues
} from "./shared";
import { labelColorTokenSchema } from "./labels-saved-views";

export const taskStatusCategorySchema = z.enum(["not_started", "in_progress", "complete"]);
export const taskStatusColorTokenSchema = labelColorTokenSchema;
export const taskStatusNameSchema = normalizedShortNameSchema;

export const taskStatusDefinitionSchema = z
  .object({
    id: advancedEntityIdSchema,
    name: taskStatusNameSchema,
    normalizedName: z.string().min(1).max(200),
    colorToken: taskStatusColorTokenSchema,
    category: taskStatusCategorySchema,
    isDefault: z.boolean(),
    position: z.number().int().min(0).max(19)
  })
  .strict()
  .superRefine((status, context) => {
    if (status.normalizedName !== normalizePersonalName(status.name)) {
      context.addIssue({
        code: "custom",
        message: "The normalized status name does not match its display name.",
        path: ["normalizedName"]
      });
    }
  });

export const taskStatusDefinitionsSchema = z
  .array(taskStatusDefinitionSchema)
  .min(2)
  .max(20)
  .superRefine((statuses, context) => {
    if (!uniqueValues(statuses.map(({ id }) => id))) {
      context.addIssue({ code: "custom", message: "Status IDs must be unique." });
    }
    if (!uniqueValues(statuses.map(({ normalizedName }) => normalizedName))) {
      context.addIssue({
        code: "custom",
        message: "Status names must be unique without regard to case."
      });
    }
    if (!uniqueValues(statuses.map(({ position }) => String(position)))) {
      context.addIssue({ code: "custom", message: "Status positions must be unique." });
    }
    if (statuses.some(({ position }, index) => position !== index)) {
      context.addIssue({
        code: "custom",
        message: "Status positions must form one contiguous ordered sequence."
      });
    }
    const openDefaults = statuses.filter(
      ({ category, isDefault }) => category !== "complete" && isDefault
    );
    const completeDefaults = statuses.filter(
      ({ category, isDefault }) => category === "complete" && isDefault
    );
    if (openDefaults.length !== 1) {
      context.addIssue({
        code: "custom",
        message: "A status catalog must have exactly one default non-complete status."
      });
    }
    if (completeDefaults.length !== 1) {
      context.addIssue({
        code: "custom",
        message: "A status catalog must have exactly one default complete status."
      });
    }
  });

export const taskStatusDraftSchema = z
  .object({
    id: advancedEntityIdSchema,
    name: taskStatusNameSchema,
    colorToken: taskStatusColorTokenSchema,
    category: taskStatusCategorySchema,
    isDefault: z.boolean()
  })
  .strict();

export const taskStatusDraftsSchema = z
  .array(taskStatusDraftSchema)
  .min(2)
  .max(20)
  .transform((statuses) =>
    statuses.map((status, position) => ({
      ...status,
      normalizedName: normalizePersonalName(status.name),
      position
    }))
  )
  .pipe(taskStatusDefinitionsSchema);

export const taskStatusCatalogSchema = z
  .object({
    id: advancedEntityIdSchema,
    listId: taskListIdSchema.nullable(),
    inherited: z.boolean(),
    version: entityVersionSchema,
    privateVersion: entityVersionSchema.nullable(),
    statuses: taskStatusDefinitionsSchema
  })
  .strict()
  .superRefine((catalog, context) => {
    if (catalog.listId === null && catalog.inherited) {
      context.addIssue({
        code: "custom",
        message: "The global status catalog cannot inherit another catalog.",
        path: ["inherited"]
      });
    }
    if (!catalog.inherited && catalog.privateVersion !== catalog.version) {
      context.addIssue({
        code: "custom",
        message: "An active catalog must expose its own version.",
        path: ["privateVersion"]
      });
    }
  });

export const taskStatusSelectionSchema = z
  .object({
    taskId: advancedEntityIdSchema,
    taskVersion: taskVersionSchema,
    catalog: taskStatusCatalogSchema,
    status: taskStatusDefinitionSchema
  })
  .strict();

export const taskStatusCatalogV2Schema = z
  .object({
    id: advancedEntityIdSchema,
    listId: taskListIdSchema.nullable(),
    inherited: z.boolean(),
    enabled: z.boolean(),
    assignByDefault: z.boolean(),
    version: entityVersionSchema,
    privateVersion: entityVersionSchema.nullable(),
    statuses: taskStatusDefinitionsSchema
  })
  .strict()
  .superRefine((catalog, context) => {
    if (
      catalog.listId === null &&
      (catalog.inherited || catalog.enabled || catalog.assignByDefault)
    ) {
      context.addIssue({
        code: "custom",
        message: "The global status vocabulary cannot be enabled or inherited.",
        path: ["enabled"]
      });
    }
    if (!catalog.enabled && catalog.assignByDefault) {
      context.addIssue({
        code: "custom",
        message: "Default assignment requires statuses to be enabled.",
        path: ["assignByDefault"]
      });
    }
    if (!catalog.inherited && catalog.privateVersion !== catalog.version) {
      context.addIssue({
        code: "custom",
        message: "An active catalog must expose its own version.",
        path: ["privateVersion"]
      });
    }
  });

export const taskStatusSelectionV2Schema = z
  .object({
    taskId: advancedEntityIdSchema,
    taskVersion: taskVersionSchema,
    catalog: taskStatusCatalogV2Schema,
    status: taskStatusDefinitionSchema.nullable()
  })
  .strict();

export const taskStatusCatalogV3Schema = z
  .object({
    id: advancedEntityIdSchema,
    listId: taskListIdSchema.nullable(),
    inherited: z.boolean(),
    enabled: z.boolean(),
    assignByDefault: z.boolean(),
    version: entityVersionSchema,
    privateVersion: entityVersionSchema.nullable(),
    statuses: taskStatusDefinitionsSchema
  })
  .strict()
  .superRefine((catalog, context) => {
    if (catalog.listId === null && catalog.inherited) {
      context.addIssue({
        code: "custom",
        message: "The global status catalog cannot inherit another catalog.",
        path: ["inherited"]
      });
    }
    if (!catalog.enabled && catalog.assignByDefault) {
      context.addIssue({
        code: "custom",
        message: "Default assignment requires statuses to be enabled.",
        path: ["assignByDefault"]
      });
    }
    if (!catalog.inherited && catalog.privateVersion !== catalog.version) {
      context.addIssue({
        code: "custom",
        message: "An active catalog must expose its own version.",
        path: ["privateVersion"]
      });
    }
  });

export const taskStatusSelectionV3Schema = z
  .object({
    taskId: advancedEntityIdSchema,
    taskVersion: taskVersionSchema,
    catalog: taskStatusCatalogV3Schema,
    status: taskStatusDefinitionSchema.nullable()
  })
  .strict();

export const taskStatusCatalogCommandSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("replace"),
      idempotencyKey: idempotencyKeySchema,
      listId: taskListIdSchema.nullable(),
      expectedVersion: entityVersionSchema,
      statuses: z.array(taskStatusDraftSchema).min(2).max(20)
    })
    .strict(),
  z
    .object({
      kind: z.literal("set_list_mode"),
      idempotencyKey: idempotencyKeySchema,
      listId: taskListIdSchema,
      inherited: z.boolean(),
      expectedVersion: entityVersionSchema
    })
    .strict()
]);

export const taskStatusCatalogCommandV2Schema = z.discriminatedUnion("kind", [
  ...taskStatusCatalogCommandSchema.options,
  z
    .object({
      kind: z.literal("set_list_settings"),
      idempotencyKey: idempotencyKeySchema,
      listId: taskListIdSchema,
      enabled: z.boolean(),
      assignByDefault: z.boolean(),
      expectedVersion: entityVersionSchema
    })
    .strict()
    .refine(({ enabled, assignByDefault }) => enabled || !assignByDefault, {
      message: "Default assignment requires statuses to be enabled.",
      path: ["assignByDefault"]
    })
]);

export const taskStatusCatalogCommandV3Schema = z.discriminatedUnion("kind", [
  ...taskStatusCatalogCommandSchema.options,
  z
    .object({
      kind: z.literal("set_scope_settings"),
      idempotencyKey: idempotencyKeySchema,
      listId: taskListIdSchema.nullable(),
      enabled: z.boolean(),
      assignByDefault: z.boolean(),
      expectedVersion: entityVersionSchema
    })
    .strict()
    .refine(({ enabled, assignByDefault }) => enabled || !assignByDefault, {
      message: "Default assignment requires statuses to be enabled.",
      path: ["assignByDefault"]
    })
]);

export type TaskStatusCategory = z.output<typeof taskStatusCategorySchema>;
export type TaskStatusColorToken = z.output<typeof taskStatusColorTokenSchema>;
export type TaskStatusDefinition = z.output<typeof taskStatusDefinitionSchema>;
export type TaskStatusCatalog = z.output<typeof taskStatusCatalogSchema>;
export type TaskStatusSelection = z.output<typeof taskStatusSelectionSchema>;
export type TaskStatusCatalogCommand = z.output<typeof taskStatusCatalogCommandSchema>;
export type TaskStatusCatalogV2 = z.output<typeof taskStatusCatalogV2Schema>;
export type TaskStatusSelectionV2 = z.output<typeof taskStatusSelectionV2Schema>;
export type TaskStatusCatalogCommandV2 = z.output<typeof taskStatusCatalogCommandV2Schema>;
export type TaskStatusCatalogV3 = z.output<typeof taskStatusCatalogV3Schema>;
export type TaskStatusSelectionV3 = z.output<typeof taskStatusSelectionV3Schema>;
export type TaskStatusCatalogCommandV3 = z.output<typeof taskStatusCatalogCommandV3Schema>;
