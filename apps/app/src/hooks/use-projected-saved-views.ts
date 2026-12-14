"use client";

import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import { catalogSavedViews, type CatalogSavedView } from "@/lib/task-commands/saved-view-catalog";

import { useProjectedCatalog } from "./use-projected-catalog";

/**
 * The saved views the replica shows, active and archived (ADR 0055, Track B step B3): the
 * server's views with this device's queued changes, as `useProjectedLabels` reads labels. Null
 * while the replica cannot answer for the `saved-view` kind; Tasks then keeps the views it reads
 * today. `show` takes the views a saved-view command read after saving.
 */
export function useProjectedSavedViews(
  replica: Pick<PlannerReplica, "readProjectedEntities"> | null,
  snapshot: Pick<
    PlannerReplicaSnapshot,
    "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures" | "queuedChanges"
  > | null
): { views: CatalogSavedView[] | null; show(views: CatalogSavedView[]): void } {
  const { items, show } = useProjectedCatalog(replica, snapshot, "saved-view", catalogSavedViews);
  return { views: items, show };
}
