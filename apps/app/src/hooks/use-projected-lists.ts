"use client";

import { useCallback, useEffect, useState } from "react";
import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import { catalogLists, type CatalogList } from "@/lib/task-commands/catalog";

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
  const [lists, setLists] = useState<CatalogList[] | null>(null);
  const show = useCallback((next: CatalogList[]) => {
    setLists((previous) => (sameLists(previous, next) ? previous : next));
  }, []);
  const advertised = snapshot?.syncFeatures?.entityKinds.includes("list") ?? false;
  const queued = snapshot
    ? snapshot.queuedChanges
        .filter(({ mutation }) => (mutation as { entityKind?: unknown }).entityKind === "list")
        .map(({ mutationId }) => mutationId)
        .join(" ")
    : "";
  const key =
    replica && snapshot && advertised
      ? `${snapshot.phase}|${snapshot.lastSyncedAt ?? ""}|${snapshot.entityStoresStale ? "stale" : "current"}|${queued}`
      : null;
  useEffect(() => {
    if (!replica || key === null) return;
    let cancelled = false;
    void replica.readProjectedEntities("list").then(
      (records) => {
        if (cancelled) return;
        const next = records ? catalogLists(records) : null;
        setLists((previous) => (sameLists(previous, next) ? previous : next));
      },
      () => {
        if (!cancelled) setLists(null);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [replica, key]);
  return { lists: key === null ? null : lists, show };
}

function sameLists(previous: CatalogList[] | null, next: CatalogList[] | null): boolean {
  if (previous === next) return true;
  if (!previous || !next || previous.length !== next.length) return false;
  return JSON.stringify(previous) === JSON.stringify(next);
}
