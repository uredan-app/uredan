"use client";

import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import { catalogLabels, type CatalogLabel } from "@/lib/task-commands/label-catalog";

import { useProjectedCatalog } from "./use-projected-catalog";

/**
 * The labels the replica shows, every scope (ADR 0055, Track B): the server's labels with this
 * device's queued changes, as `useProjectedLists` reads Lists. Null while the replica cannot
 * answer for the `label` kind; the Tasks sidebar then keeps the labels it reads today. `show`
 * takes the labels a label command read after saving, so they show before the next read.
 */
export function useProjectedLabels(
  replica: Pick<PlannerReplica, "readProjectedEntities"> | null,
  snapshot: Pick<
    PlannerReplicaSnapshot,
    "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures" | "queuedChanges"
  > | null
): { labels: CatalogLabel[] | null; show(labels: CatalogLabel[]): void } {
  const { items, show } = useProjectedCatalog(replica, snapshot, "label", catalogLabels);
  return { labels: items, show };
}
