import { z } from "zod";

import {
  advancedEntityIdSchema,
  domainFailure,
  domainSuccess,
  entityVersionSchema,
  idempotencyKeySchema,
  uniqueValues,
  type AdvancedDomainResult
} from "./shared";

export const checklistItemTitleSchema = z.string().trim().min(1).max(500);

export const checklistItemSchema = z
  .object({
    id: advancedEntityIdSchema,
    title: checklistItemTitleSchema,
    completed: z.boolean(),
    version: entityVersionSchema
  })
  .strict();

export const checklistSchema = z
  .array(checklistItemSchema)
  .max(100)
  .refine((items) => uniqueValues(items.map(({ id }) => id)), "Checklist item IDs must be unique.");

export const checklistTaskItemSchema = checklistItemSchema
  .extend({
    taskId: advancedEntityIdSchema.nullable()
  })
  .strict();

export const checklistTasksSchema = z
  .array(checklistTaskItemSchema)
  .max(100)
  .refine((items) => uniqueValues(items.map(({ id }) => id)), "Checklist item IDs must be unique.");

export const checklistUndoTokenSchema = z
  .object({
    item: checklistItemSchema,
    index: z.number().int().nonnegative().max(99)
  })
  .strict();

export const checklistCommandSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("add_many"),
      expectedItemCount: z.number().int().nonnegative().max(100),
      idempotencyKey: idempotencyKeySchema,
      items: z
        .array(
          z
            .object({
              id: advancedEntityIdSchema,
              title: checklistItemTitleSchema
            })
            .strict()
        )
        .min(1)
        .max(100)
        .refine(
          (items) => uniqueValues(items.map(({ id }) => id)),
          "New checklist item IDs must be unique."
        ),
      atIndex: z.number().int().nonnegative().max(100).optional()
    })
    .strict(),
  z
    .object({
      kind: z.literal("rename"),
      itemId: advancedEntityIdSchema,
      expectedVersion: entityVersionSchema,
      idempotencyKey: idempotencyKeySchema,
      title: checklistItemTitleSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("set_completed"),
      itemId: advancedEntityIdSchema,
      expectedVersion: entityVersionSchema,
      idempotencyKey: idempotencyKeySchema,
      completed: z.boolean()
    })
    .strict(),
  z
    .object({
      kind: z.literal("reorder"),
      itemId: advancedEntityIdSchema,
      expectedVersion: entityVersionSchema,
      idempotencyKey: idempotencyKeySchema,
      targetIndex: z.number().int().nonnegative().max(99)
    })
    .strict(),
  z
    .object({
      kind: z.literal("delete"),
      itemId: advancedEntityIdSchema,
      expectedVersion: entityVersionSchema,
      idempotencyKey: idempotencyKeySchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("restore"),
      expectedItemCount: z.number().int().nonnegative().max(99),
      idempotencyKey: idempotencyKeySchema,
      undo: checklistUndoTokenSchema
    })
    .strict()
]);

/**
 * Where a v3 command puts an item: after the item `afterItemId` (its predecessor) or before the
 * item `beforeItemId` (its successor). Anchors are item IDs, so a legacy title-only row anchors
 * as well as a linked child. A missing anchor falls back to the other one, then to the original
 * edge, then to the end (ADR 0034, 2026-11-08 amendment). Both null appends.
 */
const checklistAnchorShape = {
  afterItemId: advancedEntityIdSchema.nullable(),
  beforeItemId: advancedEntityIdSchema.nullable()
};

/**
 * `checklists.apply_v3` commands. They address canonical children by task ID and take the IDs of
 * anything they create from the caller, so a queued offline command stays valid when the
 * checklist changed meanwhile: the server counts items under the owner lock instead of checking
 * an expected count, version, or index. An `add` or `restore` that already happened changes
 * nothing. Legacy title-only rows keep `checklists.apply_v2`.
 */
export const checklistTaskCommandV3Schema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("add"),
      items: z
        .array(
          z
            .object({
              itemId: advancedEntityIdSchema,
              taskId: advancedEntityIdSchema,
              title: checklistItemTitleSchema
            })
            .strict()
        )
        .min(1)
        .max(100)
        .refine(
          (items) => uniqueValues(items.flatMap(({ itemId, taskId }) => [itemId, taskId])),
          "New checklist item and task IDs must be unique."
        ),
      ...checklistAnchorShape
    })
    .strict(),
  z
    .object({
      kind: z.literal("reorder"),
      childTaskId: advancedEntityIdSchema,
      ...checklistAnchorShape
    })
    .strict(),
  z
    .object({
      kind: z.literal("remove"),
      childTaskId: advancedEntityIdSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal("restore"),
      childTaskId: advancedEntityIdSchema,
      itemId: advancedEntityIdSchema,
      /** The item's version when it was removed; the restore advances it. */
      itemVersion: entityVersionSchema,
      ...checklistAnchorShape
    })
    .strict()
]);

/** What a v3 `remove` returns so the caller can offer Undo through a v3 `restore`. */
export const checklistUndoTokenV3Schema = z
  .object({
    childTaskId: advancedEntityIdSchema,
    itemId: advancedEntityIdSchema,
    itemVersion: entityVersionSchema,
    ...checklistAnchorShape
  })
  .strict();

export type ChecklistTaskCommandV3 = z.output<typeof checklistTaskCommandV3Schema>;
export type ChecklistUndoTokenV3 = z.output<typeof checklistUndoTokenV3Schema>;

export type ChecklistItem = z.output<typeof checklistItemSchema>;
export type ChecklistTaskItem = z.output<typeof checklistTaskItemSchema>;
export type ChecklistCommand = z.output<typeof checklistCommandSchema>;
export type ChecklistUndoToken = z.output<typeof checklistUndoTokenSchema>;

export type ChecklistTransition = Readonly<{
  items: readonly ChecklistItem[];
  event:
    | "items_added"
    | "item_renamed"
    | "item_completed_changed"
    | "item_reordered"
    | "item_deleted"
    | "item_restored";
  undo: ChecklistUndoToken | null;
}>;

function findCurrentItem(
  items: readonly ChecklistItem[],
  itemId: string,
  expectedVersion: number
): AdvancedDomainResult<Readonly<{ item: ChecklistItem; index: number }>> {
  const index = items.findIndex(({ id }) => id === itemId);
  if (index < 0) return domainFailure("NOT_FOUND", "The checklist item was not found.");
  const item = items[index]!;
  if (item.version !== expectedVersion) {
    return domainFailure("CONFLICT", "The checklist item has changed.", {
      expectedVersion,
      actualVersion: item.version
    });
  }
  return domainSuccess({ item, index });
}

export function checklistProgress(itemsValue: unknown): Readonly<{
  completed: number;
  total: number;
}> {
  const items = checklistSchema.parse(itemsValue);
  return {
    completed: items.filter(({ completed }) => completed).length,
    total: items.length
  };
}

export function materializeChecklistTemplate(
  titlesValue: unknown,
  itemIdsValue: unknown
): readonly ChecklistItem[] {
  const titles = z.array(checklistItemTitleSchema).max(100).parse(titlesValue);
  const itemIds = z
    .array(advancedEntityIdSchema)
    .max(100)
    .refine(uniqueValues, "Checklist item IDs must be unique.")
    .parse(itemIdsValue);
  if (titles.length !== itemIds.length) {
    throw new RangeError("Checklist templates require one item ID for each title.");
  }
  return checklistSchema.parse(
    titles.map((title, index) => ({
      id: itemIds[index],
      title,
      completed: false,
      version: 1
    }))
  );
}

export function applyChecklistCommand(
  itemsValue: unknown,
  commandValue: unknown
): AdvancedDomainResult<ChecklistTransition> {
  const items = checklistSchema.parse(itemsValue);
  const command = checklistCommandSchema.parse(commandValue);

  if (command.kind === "add_many") {
    if (items.length !== command.expectedItemCount) {
      return domainFailure("CONFLICT", "The checklist changed before items were added.");
    }
    if (items.length + command.items.length > 100) {
      return domainFailure("LIMIT_REACHED", "A task can contain at most 100 checklist items.");
    }
    if (command.items.some(({ id }) => items.some((item) => item.id === id))) {
      return domainFailure("DUPLICATE", "A checklist item ID already exists.");
    }
    const index = Math.min(command.atIndex ?? items.length, items.length);
    const added = command.items.map((item) => ({
      ...item,
      completed: false,
      version: 1
    }));
    const next = [...items.slice(0, index), ...added, ...items.slice(index)];
    return domainSuccess({
      items: checklistSchema.parse(next),
      event: "items_added",
      undo: null
    });
  }

  if (command.kind === "restore") {
    if (items.length !== command.expectedItemCount) {
      return domainFailure("CONFLICT", "The checklist changed before the item was restored.");
    }
    if (items.length >= 100) {
      return domainFailure("LIMIT_REACHED", "A task can contain at most 100 checklist items.");
    }
    if (items.some(({ id }) => id === command.undo.item.id)) {
      return domainFailure("DUPLICATE", "The checklist item has already been restored.");
    }
    const index = Math.min(command.undo.index, items.length);
    const restored = {
      ...command.undo.item,
      version: command.undo.item.version + 1
    };
    return domainSuccess({
      items: checklistSchema.parse([...items.slice(0, index), restored, ...items.slice(index)]),
      event: "item_restored",
      undo: null
    });
  }

  const current = findCurrentItem(items, command.itemId, command.expectedVersion);
  if (!current.ok) return current;
  const next = [...items];

  if (command.kind === "rename") {
    next[current.value.index] = {
      ...current.value.item,
      title: command.title,
      version: current.value.item.version + 1
    };
    return domainSuccess({
      items: checklistSchema.parse(next),
      event: "item_renamed",
      undo: null
    });
  }

  if (command.kind === "set_completed") {
    next[current.value.index] = {
      ...current.value.item,
      completed: command.completed,
      version: current.value.item.version + 1
    };
    return domainSuccess({
      items: checklistSchema.parse(next),
      event: "item_completed_changed",
      undo: null
    });
  }

  if (command.kind === "reorder") {
    const [moving] = next.splice(current.value.index, 1);
    const targetIndex = Math.min(command.targetIndex, next.length);
    next.splice(targetIndex, 0, {
      ...moving!,
      version: moving!.version + 1
    });
    return domainSuccess({
      items: checklistSchema.parse(next),
      event: "item_reordered",
      undo: null
    });
  }

  next.splice(current.value.index, 1);
  return domainSuccess({
    items: checklistSchema.parse(next),
    event: "item_deleted",
    undo: {
      item: current.value.item,
      index: current.value.index
    }
  });
}
