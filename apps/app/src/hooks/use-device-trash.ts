"use client";

import { useEffect, useState } from "react";
import type { PlannerTask } from "@/lib/planner";
import type { PlannerReplicaSnapshot } from "@/lib/planner-replica";
import { trashOnDevice } from "@/lib/task-commands/trash";

/**
 * Tasks' Trash as this device holds it (ADR 0055, Track B step B4): `trashOnDevice` for the
 * replica. Null while the replica cannot answer for `trashed-task`, so the Trash view keeps its
 * server read.
 *
 * It reads again when a sync starts or ends, when entity staleness or the advertisement changes,
 * and when this device queues or settles a Move to Trash or a restore, and keeps the previous
 * tasks while that read runs.
 */
export function useDeviceTrash(
  replica: object | null,
  snapshot: Pick<
    PlannerReplicaSnapshot,
    "phase" | "lastSyncedAt" | "entityStoresStale" | "syncFeatures" | "queuedChanges"
  > | null
): PlannerTask[] | null {
  const [tasks, setTasks] = useState<PlannerTask[] | null>(null);
  const advertised = snapshot?.syncFeatures?.entityKinds.includes("trashed-task") ?? false;
  const queued = snapshot
    ? snapshot.queuedChanges
        .filter(({ mutation }) => mutation.kind === "delete" || mutation.kind === "restore")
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
    void trashOnDevice(replica).then(
      (next) => {
        if (!cancelled) setTasks((previous) => (sameTasks(previous, next) ? previous : next));
      },
      () => {
        if (!cancelled) setTasks(null);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [replica, key]);
  return key === null ? null : tasks;
}

function sameTasks(previous: PlannerTask[] | null, next: PlannerTask[] | null): boolean {
  if (previous === next) return true;
  if (!previous || !next || previous.length !== next.length) return false;
  return JSON.stringify(previous) === JSON.stringify(next);
}
