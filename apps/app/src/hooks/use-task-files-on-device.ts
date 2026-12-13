"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
import { readTaskFilesOnDevice, type TaskFileOnDevice } from "@/lib/task-commands/attachments";

export type TaskFilesOnDeviceReplica = Pick<
  PlannerReplica,
  "attachmentFiles" | "getSnapshot" | "subscribe"
>;

/**
 * `files` is null while there is nothing to show from this device; `read` says whether that is
 * final (the kind is not served, or the hook is off) or a first read is still running.
 */
export type TaskFilesOnDevice = { files: TaskFileOnDevice[] | null; read: boolean };

const NOT_READ: TaskFilesOnDevice = { files: null, read: false };
const NOT_SERVED: TaskFilesOnDevice = { files: null, read: true };

function advertisedSnapshot(
  replica: TaskFilesOnDeviceReplica | null | undefined,
  enabled: boolean
): PlannerReplicaSnapshot | null {
  if (!enabled || !replica) return null;
  const snapshot = replica.getSnapshot();
  return snapshot.syncFeatures?.entityKinds.includes("attachment") ? snapshot : null;
}

/**
 * The files this device lists for one task, or for every task without `taskId`
 * (`readTaskFilesOnDevice`), while `enabled` and the server advertises the `attachment` kind. Off,
 * or unadvertised, it reads nothing and subscribes to nothing that re-renders.
 *
 * It reads again when a sync starts or ends, when entity staleness or the advertisement changes,
 * and when this device's queue changes, and keeps the previous files while that read runs. A
 * read that finds the same files keeps the previous value.
 */
export function useTaskFilesOnDevice(
  replica: TaskFilesOnDeviceReplica | null | undefined,
  options: { enabled: boolean; taskId?: string; queued: boolean }
): TaskFilesOnDevice {
  const { enabled, taskId, queued } = options;
  const subscribe = useCallback(
    (listener: () => void) => (enabled && replica ? replica.subscribe(listener) : () => undefined),
    [enabled, replica]
  );
  const getSnapshot = () => advertisedSnapshot(replica, enabled);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, () => null);
  const scope = snapshot ? `${taskId ?? ""}|${queued ? "queued" : "stored"}` : null;
  const [state, setState] = useState<{ scope: string; result: TaskFilesOnDevice } | null>(null);

  const phase = snapshot?.phase;
  const lastSyncedAt = snapshot?.lastSyncedAt;
  const stale = snapshot?.entityStoresStale;
  const features = snapshot?.syncFeatures;
  const queuedChanges = snapshot?.queuedChanges;
  useEffect(() => {
    if (!replica || scope === null) return;
    void phase;
    void lastSyncedAt;
    void stale;
    void features;
    void queuedChanges;
    let cancelled = false;
    void readTaskFilesOnDevice(replica, {
      ...(taskId === undefined ? {} : { taskId }),
      queued
    }).then(
      (files) => {
        if (cancelled) return;
        setState((previous) =>
          previous?.scope === scope && sameFiles(previous.result.files, files)
            ? previous
            : { scope, result: { files, read: true } }
        );
      },
      () => {
        if (!cancelled) setState({ scope, result: NOT_SERVED });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [replica, scope, taskId, queued, phase, lastSyncedAt, stale, features, queuedChanges]);

  if (scope === null) return NOT_SERVED;
  return state?.scope === scope ? state.result : NOT_READ;
}

/** A device's file list is small records, so comparing their values costs little. */
function sameFiles(
  previous: readonly TaskFileOnDevice[] | null,
  next: readonly TaskFileOnDevice[] | null
): boolean {
  if (previous === next) return true;
  if (!previous || !next || previous.length !== next.length) return false;
  return JSON.stringify(previous) === JSON.stringify(next);
}
