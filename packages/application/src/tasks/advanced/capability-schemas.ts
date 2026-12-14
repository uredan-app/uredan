import { z } from "zod";

import { TASK_TITLE_MAX_LENGTH } from "../../task-content-limits";

import { expectedTaskVersionsSchema, taskIdSchema, taskVersionSchema } from "../schemas";
import {
  checklistCommandSchema,
  checklistSchema,
  checklistTasksSchema,
  checklistTaskCommandV3Schema,
  checklistUndoTokenSchema,
  checklistUndoTokenV3Schema
} from "./checklists";
import {
  importBatchStateSchema,
  importMappingVersionSchema,
  importPreviewSchema,
  importSourceSchema
} from "./imports";
import {
  labelCommandSchema,
  labelCommandV2Schema,
  labelSchema,
  labelsSchema,
  listLabelSchema,
  listLabelsSchema,
  removeLabelInputSchema,
  removeLabelOutputSchema,
  savedTaskViewCommandSchema,
  savedTaskViewCommandV2Schema,
  savedTaskViewSchema,
  savedTaskViewsSchema
} from "./labels-saved-views";
import {
  recurrenceAnchorKindSchema,
  recurrenceEditScopeSchema,
  recurrenceOccurrenceSchema,
  recurrencePreviewDatesSchema,
  recurrenceRuleSchema,
  recurrenceSeriesSchema,
  recurrenceTemplateSchema
} from "./recurrence";
import { reminderCancellationReasonSchema, reminderSchema } from "./reminders";
import {
  taskStatusCategorySchema,
  taskStatusCatalogCommandSchema,
  taskStatusCatalogCommandV2Schema,
  taskStatusCatalogCommandV3Schema,
  taskStatusCatalogSchema,
  taskStatusCatalogV2Schema,
  taskStatusCatalogV3Schema,
  taskStatusSelectionSchema,
  taskStatusSelectionV2Schema,
  taskStatusSelectionV3Schema
} from "./statuses";
import {
  taskWorkSessionClientNameSchema,
  taskWorkSessionMutationOutputSchema,
  taskWorkSessionProviderSchema,
  taskWorkSessionReferenceIdSchema,
  taskWorkSessionReferenceUrlSchema,
  taskWorkSessionRoleSchema,
  taskWorkSessionsSchema,
  taskWorkSessionStatusSchema
} from "./work-sessions";
import {
  advancedEntityIdSchema,
  dateOnlySchema,
  entityVersionSchema,
  idempotencyKeySchema,
  localTimeSchema
} from "./shared";

const fingerprintSchema = z.string().regex(/^[0-9a-f]{64}$/);

const recurrenceLookupInputSchema = z
  .object({
    seriesId: advancedEntityIdSchema.optional(),
    taskId: taskIdSchema.optional()
  })
  .strict()
  .refine(({ seriesId, taskId }) => Number(Boolean(seriesId)) + Number(Boolean(taskId)) === 1, {
    message: "Exactly one recurrence series ID or task ID is required."
  });

const recurrenceResultSchema = z
  .object({
    series: recurrenceSeriesSchema.nullable(),
    futureDates: recurrencePreviewDatesSchema
  })
  .strict();
const recurrenceMutationResultSchema = z
  .object({
    series: recurrenceSeriesSchema,
    futureDates: recurrencePreviewDatesSchema
  })
  .strict();
/**
 * The `_v2` create and transition result: also the committed version of each task the change
 * involved, so a client can record its own change before a pull echoes it (ADR 0057 A.3). The
 * original capabilities keep their strict result unchanged for existing clients.
 */
const recurrenceVersionedMutationResultSchema = recurrenceMutationResultSchema
  .extend({ taskVersions: z.record(taskIdSchema, taskVersionSchema).optional() })
  .strict();

const createRecurrenceInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    seriesId: advancedEntityIdSchema,
    taskId: taskIdSchema,
    anchorDate: dateOnlySchema,
    anchorKind: recurrenceAnchorKindSchema,
    rule: recurrenceRuleSchema,
    template: recurrenceTemplateSchema
  })
  .strict();

const recurrenceCommandBase = {
  expectedVersion: entityVersionSchema,
  idempotencyKey: idempotencyKeySchema
};

const applyRecurrenceCommandSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.enum(["complete", "skip", "trash"]),
      expectedVersion: entityVersionSchema,
      idempotencyKey: idempotencyKeySchema,
      occurrenceId: taskIdSchema,
      nextOccurrenceId: taskIdSchema
    })
    .strict(),
  z.object({ kind: z.literal("pause"), ...recurrenceCommandBase }).strict(),
  z.object({ kind: z.literal("resume"), ...recurrenceCommandBase }).strict(),
  z.object({ kind: z.literal("stop"), ...recurrenceCommandBase }).strict(),
  z
    .object({
      kind: z.literal("undo_stop"),
      ...recurrenceCommandBase,
      occurrence: recurrenceOccurrenceSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("undo_skip"),
      ...recurrenceCommandBase,
      previousOccurrence: recurrenceOccurrenceSchema,
      generatedOccurrenceId: advancedEntityIdSchema.nullable()
    })
    .strict(),
  z
    .object({
      kind: z.literal("update_rule"),
      ...recurrenceCommandBase,
      rule: recurrenceRuleSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("update_template"),
      ...recurrenceCommandBase,
      template: recurrenceTemplateSchema,
      scope: recurrenceEditScopeSchema.optional().default("future"),
      expectedOccurrenceVersion: taskVersionSchema.nullable().optional().default(null)
    })
    .strict()
    .superRefine((command, context) => {
      if (
        (command.scope === "this" || command.scope === "all") &&
        command.expectedOccurrenceVersion === null
      ) {
        context.addIssue({
          code: "custom",
          message: "This-task and all-task edits require the current occurrence version.",
          path: ["expectedOccurrenceVersion"]
        });
      }
    })
]);

const applyRecurrenceInputSchema = z
  .object({
    seriesId: advancedEntityIdSchema,
    command: applyRecurrenceCommandSchema
  })
  .strict();

const setRecurrencePreviewVisibilityInputSchema = z
  .object({
    taskId: taskIdSchema,
    date: dateOnlySchema,
    visible: z.boolean(),
    idempotencyKey: idempotencyKeySchema
  })
  .strict();

const getReminderInputSchema = z.object({ taskId: taskIdSchema }).strict();
const reminderResultSchema = z.object({ reminder: reminderSchema.nullable() }).strict();
const reminderMutationResultSchema = z.object({ reminder: reminderSchema }).strict();
/**
 * The versioned reminder result: also `taskVersion`, the version the reminder's task committed at
 * (ADR 0057 A.3). It is absent only when the command changed no task. The original capabilities
 * keep their strict result unchanged for existing clients.
 */
const reminderVersionedMutationResultSchema = reminderMutationResultSchema
  .extend({ taskVersion: taskVersionSchema.optional() })
  .strict();

const setReminderInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    reminderId: advancedEntityIdSchema,
    taskId: taskIdSchema,
    expectedVersion: entityVersionSchema.nullable(),
    schedule: z.discriminatedUnion("kind", [
      z
        .object({
          kind: z.literal("exact"),
          localDate: dateOnlySchema,
          localTime: localTimeSchema
        })
        .strict(),
      z
        .object({
          kind: z.literal("relative_to_due"),
          minutesBeforeDue: z.number().int().min(0).max(40_320)
        })
        .strict()
    ])
  })
  .strict();

const setReminderV2InputSchema = setReminderInputSchema
  .extend({
    schedule: z.discriminatedUnion("kind", [
      z
        .object({
          kind: z.literal("exact"),
          localDate: dateOnlySchema,
          localTime: localTimeSchema
        })
        .strict(),
      z
        .object({
          kind: z.literal("relative_to_due"),
          minutesBeforeDue: z.number().int().min(0).max(40_320)
        })
        .strict(),
      z
        .object({
          kind: z.literal("relative_to_planned_start"),
          minutesBeforeStart: z.number().int().min(0).max(40_320)
        })
        .strict()
    ])
  })
  .strict();

const cancelReminderInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    reminderId: advancedEntityIdSchema,
    taskId: taskIdSchema,
    expectedVersion: entityVersionSchema,
    reason: reminderCancellationReasonSchema
      .exclude(["expired", "rescheduled", "reminder_dismissed", "due_removed"])
      .default("reminder_removed")
  })
  .strict();

const snoozeReminderInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    reminderId: advancedEntityIdSchema,
    taskId: taskIdSchema,
    expectedVersion: entityVersionSchema,
    localDate: dateOnlySchema,
    localTime: localTimeSchema
  })
  .strict();

const dismissReminderInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    reminderId: advancedEntityIdSchema,
    taskId: taskIdSchema,
    expectedVersion: entityVersionSchema
  })
  .strict();

const getChecklistInputSchema = z.object({ taskId: taskIdSchema }).strict();
const checklistResultSchema = z
  .object({
    taskId: taskIdSchema,
    taskVersion: taskVersionSchema,
    items: checklistSchema,
    undo: checklistUndoTokenSchema.nullable()
  })
  .strict();

const checklistTasksResultSchema = z
  .object({
    taskId: taskIdSchema,
    taskVersion: taskVersionSchema,
    items: checklistTasksSchema,
    undo: checklistUndoTokenSchema.nullable()
  })
  .strict();

const applyChecklistInputSchema = z
  .object({
    taskId: taskIdSchema,
    expectedTaskVersion: taskVersionSchema,
    command: checklistCommandSchema
  })
  .strict();

const promoteLegacyChecklistItemsInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    taskId: taskIdSchema,
    expectedTaskVersion: taskVersionSchema,
    expectedLegacyItemCount: z.number().int().positive().max(100),
    items: z
      .array(
        z
          .object({
            itemId: advancedEntityIdSchema,
            expectedVersion: entityVersionSchema,
            taskId: taskIdSchema
          })
          .strict()
      )
      .min(1)
      .max(100)
  })
  .strict()
  .superRefine(({ taskId, expectedLegacyItemCount, items }, context) => {
    if (items.length !== expectedLegacyItemCount) {
      context.addIssue({
        code: "custom",
        message: "Every current legacy checklist item must be included.",
        path: ["items"]
      });
    }
    if (new Set(items.map(({ itemId }) => itemId)).size !== items.length) {
      context.addIssue({
        code: "custom",
        message: "Legacy checklist item IDs must be unique.",
        path: ["items"]
      });
    }
    if (new Set(items.map(({ taskId: childTaskId }) => childTaskId)).size !== items.length) {
      context.addIssue({
        code: "custom",
        message: "New checklist task IDs must be unique.",
        path: ["items"]
      });
    }
    if (items.some(({ taskId: childTaskId }) => childTaskId === taskId)) {
      context.addIssue({
        code: "custom",
        message: "A checklist task ID cannot match its parent task ID.",
        path: ["items"]
      });
    }
  });

const convertChecklistItemToTaskInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    taskId: taskIdSchema,
    expectedTaskVersion: taskVersionSchema,
    itemId: advancedEntityIdSchema,
    expectedItemVersion: entityVersionSchema,
    createdTaskId: taskIdSchema
  })
  .strict();

const convertChecklistItemToTaskOutputSchema = z
  .object({
    taskId: taskIdSchema,
    taskVersion: taskVersionSchema,
    items: checklistSchema,
    createdTaskId: taskIdSchema
  })
  .strict();

const groupTasksAsChecklistInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    parentTaskId: taskIdSchema,
    title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH),
    sourceTaskIds: z
      .array(taskIdSchema)
      .min(2)
      .max(100)
      .refine((values) => new Set(values).size === values.length, {
        message: "Source task IDs must be unique."
      }),
    expectedVersions: expectedTaskVersionsSchema
  })
  .strict()
  .superRefine(({ parentTaskId, sourceTaskIds, expectedVersions }, context) => {
    if (sourceTaskIds.includes(parentTaskId)) {
      context.addIssue({
        code: "custom",
        message: "The parent task ID cannot also be a source task ID.",
        path: ["parentTaskId"]
      });
    }
    const expectedIds = Object.keys(expectedVersions);
    if (
      expectedIds.length !== sourceTaskIds.length ||
      expectedIds.some((taskId) => !sourceTaskIds.includes(taskId))
    ) {
      context.addIssue({
        code: "custom",
        message: "Expected versions must exactly match the source task IDs.",
        path: ["expectedVersions"]
      });
    }
  });

const groupTasksAsChecklistOutputSchema = z
  .object({
    parentTaskId: taskIdSchema,
    parentTaskVersion: taskVersionSchema,
    items: checklistSchema,
    trashedTaskIds: z.array(taskIdSchema).min(2).max(100)
  })
  .strict();

const groupTasksAsChecklistTasksOutputSchema = z
  .object({
    parentTaskId: taskIdSchema,
    parentTaskVersion: taskVersionSchema,
    parentListId: taskIdSchema.nullable(),
    items: checklistTasksSchema.refine(
      (items) => items.every(({ taskId }) => taskId !== null),
      "Every grouped checklist item must link to a task."
    ),
    sourceTaskVersions: expectedTaskVersionsSchema
  })
  .strict();

const splitTaskDurationInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    sourceTaskId: taskIdSchema,
    createdTaskId: taskIdSchema,
    expectedVersion: taskVersionSchema,
    originalPlannedMinutes: z.number().int().min(1).max(1440),
    createdPlannedMinutes: z.number().int().min(1).max(1440)
  })
  .strict()
  .refine(({ sourceTaskId, createdTaskId }) => sourceTaskId !== createdTaskId, {
    message: "The split task must use a new task ID.",
    path: ["createdTaskId"]
  });

const splitTaskDurationOutputSchema = z
  .object({
    sourceTaskId: taskIdSchema,
    sourceTaskVersion: taskVersionSchema,
    originalPlannedMinutes: z.number().int().min(1).max(1440),
    createdTaskId: taskIdSchema,
    createdTaskVersion: taskVersionSchema,
    createdPlannedMinutes: z.number().int().min(1).max(1440)
  })
  .strict();

/**
 * ADR 0034, 2026-11-08 amendment: semantic versions an offline client can queue. The sync
 * adapter reads current versions under the owner lock and passes the fields the client saw as
 * `expected`; MCP callers may pass `expected` for the same checks.
 */
const applyChecklistTasksV3InputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    taskId: taskIdSchema,
    command: checklistTaskCommandV3Schema
  })
  .strict()
  .superRefine(({ taskId, command }, context) => {
    const ids =
      command.kind === "add"
        ? command.items.map(({ taskId: childTaskId }) => childTaskId)
        : [command.childTaskId];
    if (ids.includes(taskId)) {
      context.addIssue({
        code: "custom",
        message: "A checklist task ID cannot match its parent task ID.",
        path: ["command"]
      });
    }
  });

const checklistTasksV3ResultSchema = z
  .object({
    taskId: taskIdSchema,
    taskVersion: taskVersionSchema,
    items: checklistTasksSchema,
    undo: checklistUndoTokenV3Schema.nullable()
  })
  .strict();

const splitTaskDurationV2InputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    sourceTaskId: taskIdSchema,
    createdTaskId: taskIdSchema,
    expectedVersion: taskVersionSchema,
    originalPlannedMinutes: z.number().int().min(1).max(1440),
    createdPlannedMinutes: z.number().int().min(1).max(1440),
    /** The source estimate the caller saw; a different current estimate is a conflict. */
    expected: z
      .object({ plannedMinutes: z.number().int().min(1).max(1440) })
      .strict()
      .optional()
  })
  .strict()
  .refine(({ sourceTaskId, createdTaskId }) => sourceTaskId !== createdTaskId, {
    message: "The split task must use a new task ID.",
    path: ["createdTaskId"]
  });

const groupSourceExpectationSchema = z
  .object({
    listId: advancedEntityIdSchema.nullable(),
    plannedDate: dateOnlySchema.nullable(),
    backlogWeekStart: dateOnlySchema.nullable()
  })
  .strict();

const groupTasksAsChecklistV4InputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    parentTaskId: taskIdSchema,
    title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH),
    sourceTaskIds: z
      .array(taskIdSchema)
      .min(2)
      .max(100)
      .refine((values) => new Set(values).size === values.length, {
        message: "Source task IDs must be unique."
      }),
    expectedVersions: expectedTaskVersionsSchema,
    /** Caller-generated checklist item IDs, one per source in the same order. */
    itemIds: z.array(advancedEntityIdSchema).min(2).max(100).optional(),
    /**
     * The List and placement the caller saw for each source. Any difference, or a source that
     * became a child, gained a checklist, or started recurring, is one conflict for the group.
     */
    expected: z.record(taskIdSchema, groupSourceExpectationSchema).optional()
  })
  .strict()
  .superRefine(({ parentTaskId, sourceTaskIds, expectedVersions, itemIds, expected }, context) => {
    if (sourceTaskIds.includes(parentTaskId)) {
      context.addIssue({
        code: "custom",
        message: "The parent task ID cannot also be a source task ID.",
        path: ["parentTaskId"]
      });
    }
    const exactlySources = (ids: string[]) =>
      ids.length === sourceTaskIds.length && ids.every((taskId) => sourceTaskIds.includes(taskId));
    if (!exactlySources(Object.keys(expectedVersions))) {
      context.addIssue({
        code: "custom",
        message: "Expected versions must exactly match the source task IDs.",
        path: ["expectedVersions"]
      });
    }
    if (expected !== undefined && !exactlySources(Object.keys(expected))) {
      context.addIssue({
        code: "custom",
        message: "Expected source fields must exactly match the source task IDs.",
        path: ["expected"]
      });
    }
    if (
      itemIds !== undefined &&
      (itemIds.length !== sourceTaskIds.length || new Set(itemIds).size !== itemIds.length)
    ) {
      context.addIssue({
        code: "custom",
        message: "Provide one unique checklist item ID for each source task.",
        path: ["itemIds"]
      });
    }
  });

const REORDER_IN_LIST_MAX_TASKS = 10_000;

const reorderListTasksInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    listId: advancedEntityIdSchema,
    taskIds: z
      .array(taskIdSchema)
      .min(1)
      .max(REORDER_IN_LIST_MAX_TASKS)
      .refine((values) => new Set(values).size === values.length, {
        message: "Task IDs must be unique."
      }),
    expectedVersions: z.record(taskIdSchema, taskVersionSchema)
  })
  .strict()
  .superRefine(({ taskIds, expectedVersions }, context) => {
    if (
      Object.keys(expectedVersions).length !== taskIds.length ||
      taskIds.some((taskId) => !(taskId in expectedVersions))
    ) {
      context.addIssue({
        code: "custom",
        message: "Expected versions must exactly match the task IDs.",
        path: ["expectedVersions"]
      });
    }
  });
/**
 * `tasks.move_in_list` (ADR 0055, `set-organization-order`): one task moves between sibling
 * anchors inside its List. The server places it at the midpoint of its new neighbours' List keys,
 * renumbering the List only when none fits, and mirrors the new order into the task's planned
 * day. `afterId` is the task it follows and `beforeId` the task it precedes; null at an edge.
 */
const moveTaskInListInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    taskId: taskIdSchema,
    listId: advancedEntityIdSchema,
    beforeId: taskIdSchema.nullable(),
    afterId: taskIdSchema.nullable(),
    expectedVersion: taskVersionSchema
  })
  .strict()
  .refine(({ taskId, beforeId, afterId }) => beforeId !== taskId && afterId !== taskId, {
    message: "A task cannot be placed next to itself.",
    path: ["beforeId"]
  })
  .refine(({ beforeId, afterId }) => beforeId === null || beforeId !== afterId, {
    message: "A task cannot follow and precede the same task.",
    path: ["afterId"]
  });
/** The changed tasks, the moved one first: a renumbered List changes every task in it. */
const moveTaskInListOutputSchema = z
  .object({
    tasks: z
      .array(
        z
          .object({
            id: taskIdSchema,
            version: taskVersionSchema,
            sortKey: z.number().finite(),
            organizationSortKey: z.number().finite()
          })
          .strict()
      )
      .min(1)
      .max(REORDER_IN_LIST_MAX_TASKS)
  })
  .strict();

const reorderListTasksOutputSchema = z
  .object({
    tasks: z
      .array(
        z
          .object({
            id: taskIdSchema,
            version: taskVersionSchema,
            sortKey: z.number().finite(),
            organizationSortKey: z.number().finite()
          })
          .strict()
      )
      .min(1)
      .max(REORDER_IN_LIST_MAX_TASKS)
  })
  .strict();

const customIconContentSchema = z
  .object({
    contentType: z.enum(["image/png", "image/jpeg", "image/webp"]),
    contentBase64: z.string().min(1).max(180_000),
    byteSize: z.number().int().min(1).max(131_072),
    updatedAt: z.iso.datetime().optional()
  })
  .strict();

const getCustomListIconInputSchema = z.object({ listId: taskIdSchema }).strict();
const getCustomListIconOutputSchema = z
  .object({
    listId: taskIdSchema,
    listVersion: taskVersionSchema,
    icon: customIconContentSchema.nullable()
  })
  .strict();
const setCustomListIconInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    listId: taskIdSchema,
    expectedVersion: taskVersionSchema,
    icon: customIconContentSchema.omit({ updatedAt: true }).nullable()
  })
  .strict();

const getCustomLabelIconInputSchema = z.object({ labelId: advancedEntityIdSchema }).strict();
const getCustomLabelIconOutputSchema = z
  .object({
    labelId: advancedEntityIdSchema,
    labelVersion: entityVersionSchema,
    icon: customIconContentSchema.nullable()
  })
  .strict();
const setCustomLabelIconInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    labelId: advancedEntityIdSchema,
    expectedVersion: entityVersionSchema,
    icon: customIconContentSchema.omit({ updatedAt: true }).nullable()
  })
  .strict();

const listLabelsInputSchema = z
  .object({
    archived: z.union([z.boolean(), z.literal("all")]).default(false)
  })
  .strict();
const listLabelsOutputSchema = z.object({ labels: labelsSchema }).strict();
const reorderLabelsInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    labelIds: z
      .array(advancedEntityIdSchema)
      .min(1)
      .max(500)
      .refine((values) => new Set(values).size === values.length, {
        message: "Label IDs must be unique."
      }),
    expectedVersions: z.record(advancedEntityIdSchema, entityVersionSchema)
  })
  .strict()
  .superRefine((input, context) => {
    const expectedIds = Object.keys(input.expectedVersions);
    if (
      expectedIds.length !== input.labelIds.length ||
      input.labelIds.some((labelId) => !(labelId in input.expectedVersions))
    ) {
      context.addIssue({
        code: "custom",
        message: "Expected versions must exactly match the label IDs.",
        path: ["expectedVersions"]
      });
    }
  });
const reorderLabelsOutputSchema = z.object({ labels: labelsSchema }).strict();
const getTaskLabelsInputSchema = z.object({ taskId: taskIdSchema }).strict();
const getTaskLabelsOutputSchema = z
  .object({
    taskId: taskIdSchema,
    taskVersion: taskVersionSchema,
    labels: z.array(labelSchema).max(100)
  })
  .strict();
const applyLabelInputSchema = z.object({ command: labelCommandSchema }).strict();
const applyLabelOutputSchema = z.object({ label: labelSchema }).strict();
/** `labels.apply_v2` (ADR 0055): create with a caller ID, field updates, and anchored moves. */
const applyLabelV2InputSchema = z.object({ command: labelCommandV2Schema }).strict();
const applyLabelV2OutputSchema = applyLabelOutputSchema;

const assignLabelsInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    taskId: taskIdSchema,
    expectedTaskVersion: taskVersionSchema,
    labelIds: z
      .array(advancedEntityIdSchema)
      .max(100)
      .refine((values) => new Set(values).size === values.length, {
        message: "Label IDs must be unique."
      })
  })
  .strict();
const assignLabelsOutputSchema = z
  .object({
    taskId: taskIdSchema,
    taskVersion: taskVersionSchema,
    labels: z.array(labelSchema).max(100)
  })
  .strict();

const listListLabelsInputSchema = z
  .object({
    listId: z.uuid(),
    archived: z.union([z.boolean(), z.literal("all")]).default(false)
  })
  .strict();
const listListLabelsOutputSchema = z.object({ labels: listLabelsSchema }).strict();
const getTaskListLabelsInputSchema = z.object({ taskId: taskIdSchema, listId: z.uuid() }).strict();
const getTaskListLabelsOutputSchema = z
  .object({
    taskId: taskIdSchema,
    taskVersion: taskVersionSchema,
    labels: z.array(listLabelSchema).max(100)
  })
  .strict();
const applyListLabelInputSchema = z
  .object({ listId: z.uuid(), command: labelCommandSchema })
  .strict();
const applyListLabelOutputSchema = z.object({ label: listLabelSchema }).strict();
/** `list_labels.apply_v2` (ADR 0055): `labels.apply_v2` for one List's labels. */
const applyListLabelV2InputSchema = z
  .object({ listId: z.uuid(), command: labelCommandV2Schema })
  .strict();
const applyListLabelV2OutputSchema = applyListLabelOutputSchema;
const assignListLabelsInputSchema = assignLabelsInputSchema.extend({ listId: z.uuid() }).strict();
const assignListLabelsOutputSchema = getTaskListLabelsOutputSchema;
/**
 * v2 adds an optional compare-and-set base (ADR 0026, 2026-11-08 amendment):
 * the task's List assignments as the caller last saw them. `listId` already
 * names the List the caller believes the task belongs to.
 */
const assignListLabelsV2InputSchema = assignListLabelsInputSchema
  .extend({
    previousLabelIds: z
      .array(advancedEntityIdSchema)
      .max(100)
      .refine((values) => new Set(values).size === values.length, {
        message: "Previous label IDs must be unique."
      })
      .optional()
  })
  .strict();
const removeListLabelInputSchema = removeLabelInputSchema.extend({ listId: z.uuid() }).strict();

const listSavedViewsInputSchema = z
  .object({
    archived: z.union([z.boolean(), z.literal("all")]).default(false)
  })
  .strict();
const listSavedViewsOutputSchema = z.object({ views: savedTaskViewsSchema }).strict();
const applySavedViewInputSchema = z.object({ command: savedTaskViewCommandSchema }).strict();
const applySavedViewOutputSchema = z.object({ view: savedTaskViewSchema }).strict();
/** `saved_views.apply_v2` (ADR 0055): create with a caller ID, field updates, and anchored moves. */
const applySavedViewV2InputSchema = z.object({ command: savedTaskViewCommandV2Schema }).strict();
const applySavedViewV2OutputSchema = applySavedViewOutputSchema;

const boundedImportRowSchema = z.unknown().refine(
  (value) => {
    try {
      const serialized = JSON.stringify(value);
      return serialized !== undefined && serialized.length <= 64 * 1024;
    } catch {
      return false;
    }
  },
  { message: "An import row may contain at most 64 KiB of JSON data." }
);

const MAX_NORMALIZED_IMPORT_BYTES = 4 * 1024 * 1024;

const previewImportInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    batchId: advancedEntityIdSchema,
    source: importSourceSchema,
    sourceFingerprint: fingerprintSchema,
    mappingVersion: importMappingVersionSchema,
    fileSizeBytes: z
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024),
    rows: z.array(boundedImportRowSchema).min(1).max(5000)
  })
  .strict()
  .refine(
    ({ rows }) => {
      try {
        return (
          new TextEncoder().encode(JSON.stringify(rows)).byteLength <= MAX_NORMALIZED_IMPORT_BYTES
        );
      } catch {
        return false;
      }
    },
    {
      message: "Import rows may contain at most 4 MiB of normalized JSON data.",
      path: ["rows"]
    }
  );
const previewImportOutputSchema = z
  .object({
    preview: importPreviewSchema,
    batch: importBatchStateSchema
  })
  .strict();

const importBatchInputSchema = z.object({ batchId: advancedEntityIdSchema }).strict();
const importBatchOutputSchema = z.object({ batch: importBatchStateSchema }).strict();

const commitImportInputSchema = z
  .object({
    batchId: advancedEntityIdSchema,
    expectedPreviewVersion: entityVersionSchema,
    idempotencyKey: idempotencyKeySchema
  })
  .strict();

const cancelImportInputSchema = z
  .object({
    batchId: advancedEntityIdSchema,
    expectedPreviewVersion: entityVersionSchema,
    idempotencyKey: idempotencyKeySchema
  })
  .strict();

const rollbackImportInputSchema = z
  .object({
    batchId: advancedEntityIdSchema,
    idempotencyKey: idempotencyKeySchema,
    confirmEditedTasks: z.boolean().default(false)
  })
  .strict();
const importRollbackResultSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("needs_confirmation"),
      batch: importBatchStateSchema,
      editedTaskIds: z.array(taskIdSchema).max(5000)
    })
    .strict(),
  z
    .object({
      kind: z.literal("rolled_back"),
      batch: importBatchStateSchema,
      replayed: z.boolean()
    })
    .strict()
]);
const rollbackImportOutputSchema = z.object({ result: importRollbackResultSchema }).strict();

const listStatusesInputSchema = z.object({ listId: z.uuid().nullable().default(null) }).strict();
const listStatusesOutputSchema = z.object({ catalog: taskStatusCatalogSchema }).strict();
const updateStatusCatalogInputSchema = z
  .object({ command: taskStatusCatalogCommandSchema })
  .strict();
const updateStatusCatalogOutputSchema = listStatusesOutputSchema;
const getTaskStatusesInputSchema = z
  .object({
    taskIds: z
      .array(taskIdSchema)
      .min(1)
      .max(10_000)
      .refine((values) => new Set(values).size === values.length, {
        message: "Task IDs must be unique."
      })
  })
  .strict();
const getTaskStatusesOutputSchema = z
  .object({ selections: z.array(taskStatusSelectionSchema).max(10_000) })
  .strict();
const assignTaskStatusInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    taskId: taskIdSchema,
    expectedTaskVersion: taskVersionSchema,
    statusId: advancedEntityIdSchema
  })
  .strict();
const assignTaskStatusOutputSchema = z.object({ selection: taskStatusSelectionSchema }).strict();
const listStatusesV2OutputSchema = z.object({ catalog: taskStatusCatalogV2Schema }).strict();
const updateStatusCatalogV2InputSchema = z
  .object({ command: taskStatusCatalogCommandV2Schema })
  .strict();
const getTaskStatusesV2OutputSchema = z
  .object({ selections: z.array(taskStatusSelectionV2Schema).max(10_000) })
  .strict();
const assignTaskStatusV2OutputSchema = z
  .object({ selection: taskStatusSelectionV2Schema })
  .strict();
const listStatusesV3OutputSchema = z.object({ catalog: taskStatusCatalogV3Schema }).strict();
const updateStatusCatalogV3InputSchema = z
  .object({ command: taskStatusCatalogCommandV3Schema })
  .strict();
const getTaskStatusesV3OutputSchema = z
  .object({ selections: z.array(taskStatusSelectionV3Schema).max(10_000) })
  .strict();
const assignTaskStatusV3OutputSchema = z
  .object({ selection: taskStatusSelectionV3Schema })
  .strict();
/**
 * v4 adds optional expected values (ADR 0032, 2026-11-08 amendment): the
 * catalog the caller resolved for the task, the status the task showed in it
 * (null for none), and the chosen definition's progress category.
 */
const assignTaskStatusV4InputSchema = assignTaskStatusInputSchema
  .extend({
    expectedCatalogId: advancedEntityIdSchema.optional(),
    previousStatusId: advancedEntityIdSchema.nullable().optional(),
    expectedCategory: taskStatusCategorySchema.optional()
  })
  .strict();

const listWorkSessionsInputSchema = z.object({ taskId: taskIdSchema }).strict();
const listWorkSessionsOutputSchema = z
  .object({ taskId: taskIdSchema, sessions: taskWorkSessionsSchema })
  .strict();
const startWorkSessionInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    sessionId: advancedEntityIdSchema,
    taskId: taskIdSchema,
    provider: taskWorkSessionProviderSchema,
    clientName: taskWorkSessionClientNameSchema,
    role: taskWorkSessionRoleSchema,
    referenceId: taskWorkSessionReferenceIdSchema.nullable().optional().default(null),
    referenceUrl: taskWorkSessionReferenceUrlSchema.nullable().optional().default(null)
  })
  .strict();
const updateWorkSessionInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    sessionId: advancedEntityIdSchema,
    taskId: taskIdSchema,
    expectedVersion: entityVersionSchema,
    status: taskWorkSessionStatusSchema,
    referenceId: taskWorkSessionReferenceIdSchema.nullable().optional(),
    referenceUrl: taskWorkSessionReferenceUrlSchema.nullable().optional()
  })
  .strict();

export const advancedCapabilitySchemasById = {
  "recurrence.get": {
    input: recurrenceLookupInputSchema,
    output: recurrenceResultSchema
  },
  "recurrence.create": {
    input: createRecurrenceInputSchema,
    output: recurrenceMutationResultSchema
  },
  "recurrence.create_v2": {
    input: createRecurrenceInputSchema,
    output: recurrenceVersionedMutationResultSchema
  },
  "recurrence.apply": {
    input: applyRecurrenceInputSchema,
    output: recurrenceMutationResultSchema
  },
  "recurrence.apply_v2": {
    input: applyRecurrenceInputSchema,
    output: recurrenceVersionedMutationResultSchema
  },
  "recurrence.set_preview_visibility": {
    input: setRecurrencePreviewVisibilityInputSchema,
    output: recurrenceMutationResultSchema
  },
  "reminders.get": {
    input: getReminderInputSchema,
    output: reminderResultSchema
  },
  "reminders.set": {
    input: setReminderInputSchema,
    output: reminderMutationResultSchema
  },
  "reminders.set_v2": {
    input: setReminderV2InputSchema,
    output: reminderMutationResultSchema
  },
  "reminders.set_v3": {
    input: setReminderV2InputSchema,
    output: reminderVersionedMutationResultSchema
  },
  "reminders.cancel": {
    input: cancelReminderInputSchema,
    output: reminderMutationResultSchema
  },
  "reminders.cancel_v2": {
    input: cancelReminderInputSchema,
    output: reminderVersionedMutationResultSchema
  },
  "reminders.snooze": {
    input: snoozeReminderInputSchema,
    output: reminderMutationResultSchema
  },
  "reminders.snooze_v2": {
    input: snoozeReminderInputSchema,
    output: reminderVersionedMutationResultSchema
  },
  "reminders.dismiss": {
    input: dismissReminderInputSchema,
    output: reminderMutationResultSchema
  },
  "reminders.dismiss_v2": {
    input: dismissReminderInputSchema,
    output: reminderVersionedMutationResultSchema
  },
  "checklists.get": {
    input: getChecklistInputSchema,
    output: checklistResultSchema
  },
  "checklists.get_v2": {
    input: getChecklistInputSchema,
    output: checklistTasksResultSchema
  },
  "checklists.apply": {
    input: applyChecklistInputSchema,
    output: checklistResultSchema
  },
  "checklists.apply_v2": {
    input: applyChecklistInputSchema,
    output: checklistTasksResultSchema
  },
  "checklists.promote_legacy": {
    input: promoteLegacyChecklistItemsInputSchema,
    output: checklistTasksResultSchema
  },
  "checklists.convert_to_task": {
    input: convertChecklistItemToTaskInputSchema,
    output: convertChecklistItemToTaskOutputSchema
  },
  "tasks.group_as_checklist": {
    input: groupTasksAsChecklistInputSchema,
    output: groupTasksAsChecklistOutputSchema
  },
  "tasks.group_as_checklist_v2": {
    input: groupTasksAsChecklistInputSchema,
    output: groupTasksAsChecklistTasksOutputSchema
  },
  "tasks.group_as_checklist_v3": {
    input: groupTasksAsChecklistInputSchema,
    output: groupTasksAsChecklistTasksOutputSchema
  },
  "tasks.split_duration": {
    input: splitTaskDurationInputSchema,
    output: splitTaskDurationOutputSchema
  },
  "checklists.apply_v3": {
    input: applyChecklistTasksV3InputSchema,
    output: checklistTasksV3ResultSchema
  },
  "tasks.split_duration_v2": {
    input: splitTaskDurationV2InputSchema,
    output: splitTaskDurationOutputSchema
  },
  "tasks.group_as_checklist_v4": {
    input: groupTasksAsChecklistV4InputSchema,
    output: groupTasksAsChecklistTasksOutputSchema
  },
  "tasks.reorder_in_list": {
    input: reorderListTasksInputSchema,
    output: reorderListTasksOutputSchema
  },
  "tasks.move_in_list": {
    input: moveTaskInListInputSchema,
    output: moveTaskInListOutputSchema
  },
  "lists.get_custom_icon": {
    input: getCustomListIconInputSchema,
    output: getCustomListIconOutputSchema
  },
  "lists.set_custom_icon": {
    input: setCustomListIconInputSchema,
    output: getCustomListIconOutputSchema
  },
  "labels.get_custom_icon": {
    input: getCustomLabelIconInputSchema,
    output: getCustomLabelIconOutputSchema
  },
  "labels.set_custom_icon": {
    input: setCustomLabelIconInputSchema,
    output: getCustomLabelIconOutputSchema
  },
  "labels.list": {
    input: listLabelsInputSchema,
    output: listLabelsOutputSchema
  },
  "labels.reorder": {
    input: reorderLabelsInputSchema,
    output: reorderLabelsOutputSchema
  },
  "labels.get_for_task": {
    input: getTaskLabelsInputSchema,
    output: getTaskLabelsOutputSchema
  },
  "labels.apply": {
    input: applyLabelInputSchema,
    output: applyLabelOutputSchema
  },
  "labels.apply_v2": {
    input: applyLabelV2InputSchema,
    output: applyLabelV2OutputSchema
  },
  "labels.assign": {
    input: assignLabelsInputSchema,
    output: assignLabelsOutputSchema
  },
  "labels.remove": {
    input: removeLabelInputSchema,
    output: removeLabelOutputSchema
  },
  "list_labels.list": {
    input: listListLabelsInputSchema,
    output: listListLabelsOutputSchema
  },
  "list_labels.get_for_task": {
    input: getTaskListLabelsInputSchema,
    output: getTaskListLabelsOutputSchema
  },
  "list_labels.apply": {
    input: applyListLabelInputSchema,
    output: applyListLabelOutputSchema
  },
  "list_labels.apply_v2": {
    input: applyListLabelV2InputSchema,
    output: applyListLabelV2OutputSchema
  },
  "list_labels.assign": {
    input: assignListLabelsInputSchema,
    output: assignListLabelsOutputSchema
  },
  "list_labels.assign_v2": {
    input: assignListLabelsV2InputSchema,
    output: assignListLabelsOutputSchema
  },
  "list_labels.remove": {
    input: removeListLabelInputSchema,
    output: removeLabelOutputSchema
  },
  "statuses.list": {
    input: listStatusesInputSchema,
    output: listStatusesOutputSchema
  },
  "statuses.update": {
    input: updateStatusCatalogInputSchema,
    output: updateStatusCatalogOutputSchema
  },
  "statuses.get_for_tasks": {
    input: getTaskStatusesInputSchema,
    output: getTaskStatusesOutputSchema
  },
  "statuses.assign": {
    input: assignTaskStatusInputSchema,
    output: assignTaskStatusOutputSchema
  },
  "statuses.list_v2": {
    input: listStatusesInputSchema,
    output: listStatusesV2OutputSchema
  },
  "statuses.update_v2": {
    input: updateStatusCatalogV2InputSchema,
    output: listStatusesV2OutputSchema
  },
  "statuses.get_for_tasks_v2": {
    input: getTaskStatusesInputSchema,
    output: getTaskStatusesV2OutputSchema
  },
  "statuses.assign_v2": {
    input: assignTaskStatusInputSchema,
    output: assignTaskStatusV2OutputSchema
  },
  "statuses.list_v3": {
    input: listStatusesInputSchema,
    output: listStatusesV3OutputSchema
  },
  "statuses.update_v3": {
    input: updateStatusCatalogV3InputSchema,
    output: listStatusesV3OutputSchema
  },
  "statuses.get_for_tasks_v3": {
    input: getTaskStatusesInputSchema,
    output: getTaskStatusesV3OutputSchema
  },
  "statuses.assign_v3": {
    input: assignTaskStatusInputSchema,
    output: assignTaskStatusV3OutputSchema
  },
  "statuses.assign_v4": {
    input: assignTaskStatusV4InputSchema,
    output: assignTaskStatusV3OutputSchema
  },
  "work_sessions.list": {
    input: listWorkSessionsInputSchema,
    output: listWorkSessionsOutputSchema
  },
  "work_sessions.start": {
    input: startWorkSessionInputSchema,
    output: taskWorkSessionMutationOutputSchema
  },
  "work_sessions.update": {
    input: updateWorkSessionInputSchema,
    output: taskWorkSessionMutationOutputSchema
  },
  "saved_views.list": {
    input: listSavedViewsInputSchema,
    output: listSavedViewsOutputSchema
  },
  "saved_views.apply": {
    input: applySavedViewInputSchema,
    output: applySavedViewOutputSchema
  },
  "saved_views.apply_v2": {
    input: applySavedViewV2InputSchema,
    output: applySavedViewV2OutputSchema
  },
  "imports.preview": {
    input: previewImportInputSchema,
    output: previewImportOutputSchema
  },
  "imports.commit": {
    input: commitImportInputSchema,
    output: importBatchOutputSchema
  },
  "imports.status": {
    input: importBatchInputSchema,
    output: importBatchOutputSchema
  },
  "imports.cancel": {
    input: cancelImportInputSchema,
    output: importBatchOutputSchema
  },
  "imports.rollback": {
    input: rollbackImportInputSchema,
    output: rollbackImportOutputSchema
  }
} as const satisfies Record<string, { input: z.ZodType; output: z.ZodType }>;

export type AdvancedTaskCapabilityId = keyof typeof advancedCapabilitySchemasById;
export type AdvancedTaskReadCapabilityId =
  | "recurrence.get"
  | "reminders.get"
  | "checklists.get"
  | "checklists.get_v2"
  | "lists.get_custom_icon"
  | "labels.get_custom_icon"
  | "labels.list"
  | "labels.get_for_task"
  | "list_labels.list"
  | "list_labels.get_for_task"
  | "statuses.list"
  | "statuses.get_for_tasks"
  | "statuses.list_v2"
  | "statuses.get_for_tasks_v2"
  | "statuses.list_v3"
  | "statuses.get_for_tasks_v3"
  | "work_sessions.list"
  | "saved_views.list"
  | "imports.status";
export type AdvancedTaskMutationCapabilityId = Exclude<
  AdvancedTaskCapabilityId,
  AdvancedTaskReadCapabilityId
>;

export {
  applyChecklistInputSchema,
  applyLabelInputSchema,
  applyLabelV2InputSchema,
  applyListLabelInputSchema,
  applyListLabelV2InputSchema,
  applyRecurrenceInputSchema,
  setRecurrencePreviewVisibilityInputSchema,
  applySavedViewInputSchema,
  applySavedViewV2InputSchema,
  assignTaskStatusInputSchema,
  assignTaskStatusV4InputSchema,
  assignLabelsInputSchema,
  assignListLabelsInputSchema,
  assignListLabelsV2InputSchema,
  cancelImportInputSchema,
  cancelReminderInputSchema,
  commitImportInputSchema,
  convertChecklistItemToTaskInputSchema,
  createRecurrenceInputSchema,
  getChecklistInputSchema,
  getCustomLabelIconInputSchema,
  getCustomListIconInputSchema,
  groupTasksAsChecklistInputSchema,
  groupTasksAsChecklistV4InputSchema,
  splitTaskDurationInputSchema,
  splitTaskDurationV2InputSchema,
  applyChecklistTasksV3InputSchema,
  reorderListTasksInputSchema,
  moveTaskInListInputSchema,
  setCustomLabelIconInputSchema,
  setCustomListIconInputSchema,
  getReminderInputSchema,
  getTaskLabelsInputSchema,
  getTaskListLabelsInputSchema,
  getTaskStatusesInputSchema,
  importBatchInputSchema,
  listLabelsInputSchema,
  listListLabelsInputSchema,
  listSavedViewsInputSchema,
  listStatusesInputSchema,
  listWorkSessionsInputSchema,
  previewImportInputSchema,
  promoteLegacyChecklistItemsInputSchema,
  removeLabelInputSchema,
  removeListLabelInputSchema,
  rollbackImportInputSchema,
  updateStatusCatalogInputSchema,
  startWorkSessionInputSchema,
  updateWorkSessionInputSchema,
  snoozeReminderInputSchema,
  dismissReminderInputSchema
};
