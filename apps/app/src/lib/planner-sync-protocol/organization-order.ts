import { z } from "zod";

import { taskRecordKey } from "./gates";
import { mutationBase } from "./mutation-base";
import { positionKeySchema } from "./primitives";

/**
 * Task order inside a List (ADR 0055, "Ordering keys"; Track B step B5). The task moves between
 * sibling anchors in `listId`, the List the client saw it in: the task it follows (`afterId`) and
 * the task it precedes (`beforeId`). The server places it at the midpoint of those neighbours'
 * current List keys, renumbering the List when none fits, and mirrors the new order into the
 * task's planned day. A task no longer in `listId` is a `changed-field` conflict on `listId`.
 *
 * `organizationSortKey` is the client's provisional key, and the `previous` fields are where the
 * task was, as `place` carries them. The server reads none of them.
 */

/** The most Planner slots one move can carry: the List's tasks on the moved task's day. */
export const SET_ORGANIZATION_ORDER_MAX_PLANNER_SLOTS = 500;

/**
 * One task of the moved task's planned day, at the Planner position the client gave it after the
 * move: the List's tasks on that day trade the positions they already hold, in the List's new
 * order (ADR 0055, "The Planner mirror is preserved").
 */
const plannerSlotSchema = z
  .object({
    taskId: z.uuid(),
    positionKey: positionKeySchema
  })
  .strict();

export const setOrganizationOrderMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("set-organization-order"),
    listId: z.uuid(),
    beforeId: z.uuid().nullable(),
    afterId: z.uuid().nullable(),
    organizationSortKey: z.number().finite(),
    previousOrganizationSortKey: z.number().finite(),
    previousBeforeId: z.uuid().nullable(),
    previousAfterId: z.uuid().nullable(),
    /**
     * The client's Planner mirror, so the device shows the moved task's day in the new order and
     * can rebuild those rows from this change alone (2026-12-14 amendment to ADR 0055). The
     * server never reads it, except to hold later changes of these tasks behind this one while
     * the kind's switch is closed: it computes its own mirror from its rows.
     */
    plannerSlots: z.array(plannerSlotSchema).max(SET_ORGANIZATION_ORDER_MAX_PLANNER_SLOTS)
  })
  .strict()
  .refine(({ taskId, beforeId, afterId }) => beforeId !== taskId && afterId !== taskId, {
    message: "A task cannot be placed next to itself.",
    path: ["beforeId"]
  })
  .refine(({ beforeId, afterId }) => beforeId === null || beforeId !== afterId, {
    message: "A task cannot follow and precede the same task.",
    path: ["afterId"]
  })
  .refine(
    ({ plannerSlots }) =>
      new Set(plannerSlots.map(({ taskId }) => taskId)).size === plannerSlots.length,
    { message: "Each task can have one Planner slot.", path: ["plannerSlots"] }
  );

/**
 * The records a `set-organization-order` writes besides its task, which the server holds behind
 * it while its switch is closed: the tasks its Planner mirror moves on this device. A later
 * `place` of one of them must not apply before the move that would then re-slot it.
 */
export function organizationOrderRecordKeys(
  rawMutation: Readonly<Record<string, unknown>>
): string[] {
  const slots = rawMutation.plannerSlots;
  if (!Array.isArray(slots)) return [];
  return slots.flatMap((slot: unknown) => {
    const taskId = (slot as { taskId?: unknown } | null)?.taskId;
    return typeof taskId === "string" && taskId.length > 0 ? [taskRecordKey(taskId)] : [];
  });
}

/**
 * The organization-order family (Track B step B5), registered after every earlier family so the
 * registry's kind, gate, and switch lists only grow at their ends.
 */
export const organizationOrderMutationSchemas = [setOrganizationOrderMutationSchema] as const;
