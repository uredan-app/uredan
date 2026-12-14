"use client";

import { useEffect, useState } from "react";
import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import {
  plannerPreferenceValues,
  samePlannerPreferences,
  type PlannerPreferenceValues
} from "@/lib/task-commands/planner-preferences";

import { projectedEntityReadKey } from "./use-projected-catalog";

export type ProjectedPlannerPreferences = {
  /**
   * The owner's daily capacity, working hours, and planning increment as the replica holds them,
   * with the server's default for each unset value. Null while the replica cannot answer: the
   * server does not advertise `planner-preferences`, its stores are stale after a rollback, or
   * its first snapshot has not completed.
   */
  preferences: PlannerPreferenceValues | null;
  /**
   * True while `preferences` is null and the replica may still answer: it has not finished
   * starting, so its stored advertisement is not known yet, or a read is running. A surface
   * sends no request and reports no failure meanwhile.
   */
  reading: boolean;
};

/**
 * Planner preferences from the replica (ADR 0055, Track B step B6, decision D4). Read only:
 * Settings keeps editing them online. It reads again whenever `useProjectedCatalog` would, and
 * keeps the previous values while that read runs. `startupSettled` is false until the replica's
 * start finished or failed: before then its snapshot has no advertisement yet, so the replica
 * counts as still reading rather than as unable to answer.
 */
export function useProjectedPlannerPreferences(
  replica: Pick<PlannerReplica, "readProjectedEntities"> | null,
  snapshot: Pick<
    PlannerReplicaSnapshot,
    "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures" | "queuedChanges"
  > | null,
  startupSettled = true
): ProjectedPlannerPreferences {
  const key = projectedEntityReadKey(replica, snapshot, "planner-preferences");
  const [read, setRead] = useState<{
    key: string | null;
    preferences: PlannerPreferenceValues | null;
  }>({ key: null, preferences: null });
  useEffect(() => {
    if (!replica || key === null) return;
    let cancelled = false;
    const settle = (preferences: PlannerPreferenceValues | null) => {
      if (cancelled) return;
      setRead((previous) =>
        // Values that did not change keep the earlier read, so the surface does not render again.
        previous.preferences !== null && samePlannerPreferences(previous.preferences, preferences)
          ? previous
          : { key, preferences }
      );
    };
    void replica.readProjectedEntities("planner-preferences").then(
      (records) => settle(records ? plannerPreferenceValues(records) : null),
      () => settle(null)
    );
    return () => {
      cancelled = true;
    };
  }, [replica, key]);
  if (!replica) return { preferences: null, reading: false };
  if (!startupSettled) return { preferences: null, reading: true };
  if (key === null) return { preferences: null, reading: false };
  return {
    preferences: read.preferences,
    reading: read.preferences === null && read.key !== key
  };
}
