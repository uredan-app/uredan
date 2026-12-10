"use client";

import { useEffect, useRef } from "react";

import { plannerBackgroundSyncWanted, requestPlannerBackgroundSync } from "@/lib/background-sync";
import type { PlannerReplicaSnapshot } from "@/lib/planner-replica/storage";

type BackgroundSyncSnapshot = Pick<
  PlannerReplicaSnapshot,
  "initialized" | "pendingCount" | "phase"
>;

/**
 * Keeps the one-shot `uredan-outbox` tag registered while this tab holds queued Planner changes
 * (ADR 0057 B; nothing happens until the rollout switch flips).
 *
 * - On every phase change while changes are stuck offline or after a failed sync. The browser may
 *   already have used up an earlier registration while this tab was open, for example an error
 *   phase followed by going offline.
 * - When the page is hidden or unloaded with changes still queued, whatever the phase, so a tab
 *   closed before its upload finished still leaves the tag for the worker.
 *
 * Registering again while a registration is pending coalesces, so repeats cost nothing.
 */
export function usePlannerBackgroundSync(
  snapshot: BackgroundSyncSnapshot | null,
  request: () => Promise<unknown> = requestPlannerBackgroundSync
): void {
  const wanted = snapshot ? plannerBackgroundSyncWanted(snapshot) : false;
  const phase = snapshot?.phase ?? null;
  const queued = Boolean(snapshot?.initialized && snapshot.pendingCount > 0);

  const requestRef = useRef(request);
  const queuedRef = useRef(queued);
  useEffect(() => {
    requestRef.current = request;
    queuedRef.current = queued;
  }, [request, queued]);

  useEffect(() => {
    if (wanted) void requestRef.current();
  }, [wanted, phase]);

  useEffect(() => {
    const registerIfQueued = () => {
      if (queuedRef.current) void requestRef.current();
    };
    const registerIfHidden = () => {
      if (document.visibilityState === "hidden") registerIfQueued();
    };
    window.addEventListener("pagehide", registerIfQueued);
    document.addEventListener("visibilitychange", registerIfHidden);
    return () => {
      window.removeEventListener("pagehide", registerIfQueued);
      document.removeEventListener("visibilitychange", registerIfHidden);
    };
  }, []);
}
