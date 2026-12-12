import { z } from "zod";

import type { SyncEntityPayloads } from "./entity-sync";
import { mutationBase } from "./mutation-base";
import { PLANNER_SYNC_SCHEMA_VERSION } from "./primitives";
import { syncTaskLabelSchemaFor } from "./task";

/**
 * List labels: the labels from the task's current List (ADR 0026, 2026-11-08
 * amendment). `set-labels` keeps its global-only meaning; this kind replaces
 * only the List partition. The server calls `list_labels.assign_v2`, which
 * requires the task to still belong to `listId`.
 */
export const setListLabelsMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("set-list-labels"),
    /** The List the client believes the task belongs to. */
    listId: z.uuid(),
    labels: z.array(syncTaskLabelSchemaFor("strict")).max(100),
    /** The task's assignments from that List as the client last saw them. */
    previousLabelIds: z.array(z.uuid()).max(100)
  })
  .strict()
  .refine(
    ({ labels }) => new Set(labels.map(({ id }) => id)).size === labels.length,
    "Label IDs must be unique."
  )
  .refine(
    ({ previousLabelIds }) => new Set(previousLabelIds).size === previousLabelIds.length,
    "Previous label IDs must be unique."
  );

/** The List-label family, in registry order. */
export const listLabelMutationSchemas = [setListLabelsMutationSchema] as const;

/** A `set-list-labels` mutation before the replica assigns its identity. */
export type SetListLabelsMutationInput = Omit<
  z.output<typeof setListLabelsMutationSchema>,
  "mutationId" | "clientId" | "clientSequence"
>;

/** A cached `label` entity, as the replica's projected rows carry it. */
export type ListLabelRecord = { id: string; entity: SyncEntityPayloads["label"] };

/** The task fields a List-label assignment reads. */
export type ListLabelAssignmentTask = {
  id: string;
  revision: string | null;
  listId: string | null;
  labels: readonly { id: string; name: string }[];
};

/**
 * A `set-list-labels` change rebuilt over the task as it stands now, for conflict Retry:
 *
 * - `queue`: the same labels for the same List, starting from the task's current assignments
 *   from that List (`previousLabelIds`), with the names the label cache has now;
 * - `unchanged`: the task already has exactly those labels from the List;
 * - `unavailable`: the task left the List, whose labels it can no longer carry.
 *
 * A chosen label that was removed or archived since stays in the change rather than the change
 * silently losing it. Review offers no Retry where the server named that refusal (`deleted`,
 * `archivedList`, or `archivedLabel`), so the same change is never resent into the same conflict.
 */
export type ListLabelRebuild =
  | { kind: "queue"; mutation: SetListLabelsMutationInput }
  | { kind: "unchanged" }
  | { kind: "unavailable" };

export function rebuildListLabelAssignment(
  task: ListLabelAssignmentTask,
  change: Pick<z.output<typeof setListLabelsMutationSchema>, "listId" | "labels">,
  labels: readonly ListLabelRecord[]
): ListLabelRebuild {
  if (task.listId !== change.listId) return { kind: "unavailable" };
  const fromList = new Map(
    labels
      .filter(({ entity }) => entity.listId === change.listId)
      .map(({ id, entity }) => [id, entity])
  );
  const previousLabelIds = task.labels.filter(({ id }) => fromList.has(id)).map(({ id }) => id);
  const chosen = change.labels.map(({ id, name }) => ({
    id,
    name: fromList.get(id)?.name ?? name
  }));
  const previous = new Set(previousLabelIds);
  if (chosen.length === previous.size && chosen.every(({ id }) => previous.has(id))) {
    return { kind: "unchanged" };
  }
  return {
    kind: "queue",
    mutation: {
      schemaVersion: PLANNER_SYNC_SCHEMA_VERSION,
      taskId: task.id,
      baseRevision: task.revision,
      kind: "set-list-labels",
      listId: change.listId,
      labels: chosen,
      previousLabelIds
    }
  };
}
