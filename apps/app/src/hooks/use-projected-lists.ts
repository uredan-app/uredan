"use client";

import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import { catalogLists, type CatalogList } from "@/lib/task-commands/catalog";

import { useProjectedCatalog } from "./use-projected-catalog";

/**
 * The Lists the replica shows (ADR 0055, Track B): the server's Lists with this device's queued
 * changes. Null while the replica cannot answer for the `list` kind, because the server does not
 * advertise it, its stores are stale after a rollback, or its first snapshot has not completed;
 * the Tasks sidebar then keeps the Lists it reads today.
 *
 * It reads again when a sync starts or ends, when entity staleness or the advertisement changes,
 * and when this device queues, settles, or sets aside a List change, and keeps the previous Lists
 * while that read runs. A read that finds the same Lists keeps the previous value. `show` takes
 * the Lists a List command read after saving, so they show before that read.
 */
export function useProjectedLists(
  replica: Pick<PlannerReplica, "readProjectedEntities"> | null,
  snapshot: Pick<
    PlannerReplicaSnapshot,
    "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures" | "queuedChanges"
  > | null
): { lists: CatalogList[] | null; show(lists: CatalogList[]): void } {
  const { items, show } = useProjectedCatalog(replica, snapshot, "list", catalogLists);
  return { lists: items, show };
}
