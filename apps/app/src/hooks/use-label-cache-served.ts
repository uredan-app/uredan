"use client";

import { useEffect, useState } from "react";
import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import { SYNC_MUTATION_GATES, syncMutationKindQueueable } from "@/lib/planner-sync-protocol";

/**
 * Whether the replica serves its label cache (`label` entities; ADR 0026, 2026-11-08
 * amendment), so a Labels picker can tell before it opens whether a List-label choice needs a
 * connection (`listLabelsNeedConnection`). False while the server does not advertise the kind or
 * `set-list-labels`, when nothing is read, and before the first read.
 *
 * Only a pull, staleness, or an advertisement change can alter whether the cache is served, so
 * the hook reads again when a sync starts or ends and when staleness or the advertisement
 * changes, and keeps the previous answer while that read runs.
 */
export function useLabelCacheServed(
  replica: Pick<PlannerReplica, "readProjectedEntities"> | null,
  snapshot: Pick<
    PlannerReplicaSnapshot,
    "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures"
  > | null
): boolean {
  const [served, setServed] = useState(false);
  const features = snapshot?.syncFeatures ?? null;
  const advertised =
    (features?.entityKinds.includes("label") ?? false) &&
    syncMutationKindQueueable("set-list-labels", features, SYNC_MUTATION_GATES);
  const key =
    replica && snapshot && advertised
      ? `${snapshot.phase}|${snapshot.lastSyncedAt ?? ""}|${snapshot.entityStoresStale ? "stale" : "current"}`
      : null;
  useEffect(() => {
    if (!replica || key === null) return;
    let cancelled = false;
    void replica.readProjectedEntities("label").then(
      (records) => {
        if (!cancelled) setServed(records !== null);
      },
      () => {
        if (!cancelled) setServed(false);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [replica, key]);
  return key !== null && served;
}
