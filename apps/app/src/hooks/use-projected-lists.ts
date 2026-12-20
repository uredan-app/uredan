"use client";

import { useMemo } from "react";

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

/**
 * The Lists among `lists` whose create is still queued on this device. The server answers 404 for
 * such a List until the create syncs, so a page reads no labels for it; the replica holds any. The
 * set keeps its identity while the same Lists stay queued, so an effect that reads it runs again
 * only when one of them syncs or a new one is queued.
 */
export function useQueuedListIds(lists: readonly CatalogList[] | null): ReadonlySet<string> {
  const key = (lists ?? [])
    .filter(({ revision }) => revision === null)
    .map(({ id }) => id)
    .join(" ");
  return useMemo(() => new Set(key === "" ? [] : key.split(" ")), [key]);
}
