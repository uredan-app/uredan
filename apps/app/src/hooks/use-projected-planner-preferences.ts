"use client";

import { useEffect, useState } from "react";
import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import {
  plannerPreferenceValues,
  samePlannerPreferences,
  type PlannerPreferenceValues
} from "@/lib/task-commands/planner-preferences";

import { projectedEntityReadKey } from "./use-projected-catalog";

/**
 * How long a surface waits for the replica before reading the server anyway. A normal start
 * (session activation, IndexedDB open, one transaction) settles in tens of milliseconds; the
 * longest wait a start plans is the 300 ms cross-tab projection probe, which runs only when the
 * stored projection is newer than this code. One second covers both with room for a slow device,
 * and bounds what the wait can add to today's requests when the start is blocked (an IndexedDB
 * upgrade held by another tab, or a stalled session check).
 */
export const PLANNER_PREFERENCES_REPLICA_WAIT_MS = 1_000;

export type ProjectedPlannerPreferences = {
  /**
   * The owner's daily capacity, working hours, and planning increment as the replica holds them,
   * with the server's default for each unset value. Null while the replica cannot answer: the
   * server does not advertise `planner-preferences`, its stores are stale after a rollback, or
   * its first snapshot has not completed.
   */
  preferences: PlannerPreferenceValues | null;
  /**
   * True while `preferences` is null, the replica may still answer, and the wait has not run
   * out. The replica may still answer while it has not finished starting, so its stored
   * advertisement is not known yet, or while a read runs. A surface sends no request and
   * reports no failure meanwhile. Once the wait runs out, it reads the server as today, and
   * still prefers the replica's values if they arrive later.
   */
  waiting: boolean;
  /**
   * The replica's start has settled. Until then it has not read its stored copy, so its first
   * values may come from that copy's last sync, older than a server answer. After it, values it
   * newly shows come from a sync.
   */
  started: boolean;
};

/**
 * Planner preferences from the replica (ADR 0055, Track B step B6, decision D4). Read only:
 * Settings keeps editing them online. It reads again whenever `useProjectedCatalog` would, and
 * keeps the previous values while that read runs. `startupSettled` is false until the replica's
 * start finished or failed: before then its snapshot has no advertisement yet, so the replica
 * may still answer. A surface waits for it at most `waitLimitMs`, counted from when it began
 * waiting.
 */
export function useProjectedPlannerPreferences(
  replica: Pick<PlannerReplica, "readProjectedEntities"> | null,
  snapshot: Pick<
    PlannerReplicaSnapshot,
    "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures" | "queuedChanges"
  > | null,
  startupSettled = true,
  waitLimitMs = PLANNER_PREFERENCES_REPLICA_WAIT_MS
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
  const answering = replica !== null && startupSettled && key !== null;
  const preferences = answering ? read.preferences : null;
  const mayAnswer =
    replica !== null &&
    (!startupSettled || (answering && preferences === null && read.key !== key));
  // The wait runs out once, and only while the replica may still answer, so a normal start adds
  // no render.
  const [waitRanOut, setWaitRanOut] = useState(false);
  useEffect(() => {
    if (!mayAnswer || waitRanOut) return;
    const timer = setTimeout(() => setWaitRanOut(true), waitLimitMs);
    return () => clearTimeout(timer);
  }, [mayAnswer, waitLimitMs, waitRanOut]);
  return {
    preferences,
    waiting: mayAnswer && !waitRanOut,
    started: replica !== null && startupSettled
  };
}
