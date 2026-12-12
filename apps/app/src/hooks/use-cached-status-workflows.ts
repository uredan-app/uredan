"use client";

import { useEffect, useState } from "react";
import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import type { StatusCatalogRecord } from "@/lib/task-commands/status";

/**
 * The status workflows the replica caches (`status-catalog`; ADR 0032, 2026-11-08 amendment),
 * so a Status picker can tell before it opens whether a choice needs a connection
 * (`statusChoiceNeedsConnection`). Null while the replica cannot answer for the kind, or before
 * the first read.
 *
 * The kind is read-only, so only a pull or an advertisement change can alter it: the hook reads
 * again when a sync starts or ends, when entity staleness or the advertisement changes, and keeps
 * the previous workflows while that read runs. It keys on the phase as well as the last sync
 * time, so a sync that reports the same server time still counts. A read that finds the same
 * workflows keeps the previous value, so an ordinary sync re-renders no page.
 */
export function useCachedStatusWorkflows(
  replica: Pick<PlannerReplica, "readProjectedEntities"> | null,
  snapshot: Pick<
    PlannerReplicaSnapshot,
    "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures"
  > | null
): readonly StatusCatalogRecord[] | null {
  const [catalogs, setCatalogs] = useState<readonly StatusCatalogRecord[] | null>(null);
  const advertised = snapshot?.syncFeatures?.entityKinds.includes("status-catalog") ?? false;
  const key =
    replica && snapshot && advertised
      ? `${snapshot.phase}|${snapshot.lastSyncedAt ?? ""}|${snapshot.entityStoresStale ? "stale" : "current"}`
      : null;
  useEffect(() => {
    if (!replica || key === null) return;
    let cancelled = false;
    void replica.readProjectedEntities("status-catalog").then(
      (records) => {
        if (cancelled) return;
        setCatalogs((previous) => (sameCatalogs(previous, records) ? previous : records));
      },
      () => {
        if (!cancelled) setCatalogs(null);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [replica, key]);
  return key === null ? null : catalogs;
}

/** The workflows are a handful of small records, so comparing their values costs little. */
function sameCatalogs(
  previous: readonly StatusCatalogRecord[] | null,
  next: readonly StatusCatalogRecord[] | null
): boolean {
  if (previous === next) return true;
  if (!previous || !next || previous.length !== next.length) return false;
  return JSON.stringify(previous) === JSON.stringify(next);
}
