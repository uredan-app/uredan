import type { PlannerReplicaSnapshot } from "./planner-replica/storage";
import {
  PLANNER_BACKGROUND_SYNC_ENABLED,
  PLANNER_BACKGROUND_SYNC_TAG
} from "./background-sync-config";

/** A registration in a browser with Background Sync (Chromium); others have no `sync`. */
type SyncCapableRegistration = Pick<ServiceWorkerRegistration, "active"> & {
  sync?: { register(tag: string): Promise<void> };
};

export type PlannerBackgroundSyncEnvironment = {
  /** The rollout switch; tests turn it on. */
  enabled?: boolean;
  serviceWorker?: { getRegistration(): Promise<SyncCapableRegistration | undefined> } | null;
};

/**
 * Whether queued changes are stuck in this tab: offline, or after a failed sync. Then the
 * browser may drain them later, after every tab has closed (ADR 0057 B).
 */
export function plannerBackgroundSyncWanted(
  snapshot: Pick<PlannerReplicaSnapshot, "initialized" | "pendingCount" | "phase">
): boolean {
  return (
    snapshot.initialized &&
    snapshot.pendingCount > 0 &&
    (snapshot.phase === "offline" || snapshot.phase === "error")
  );
}

/**
 * Asks the browser to fire the one-shot `uredan-outbox` tag once it is online. Only Chromium
 * supports it; elsewhere, and while the switch is off, nothing happens and the next open tab
 * uploads the queue as before. Returns whether the tag was registered. Never throws.
 */
export async function requestPlannerBackgroundSync(
  environment: PlannerBackgroundSyncEnvironment = {}
): Promise<boolean> {
  if (!(environment.enabled ?? PLANNER_BACKGROUND_SYNC_ENABLED)) return false;
  const container =
    environment.serviceWorker !== undefined
      ? environment.serviceWorker
      : typeof navigator !== "undefined" && "serviceWorker" in navigator
        ? (navigator.serviceWorker as NonNullable<
            PlannerBackgroundSyncEnvironment["serviceWorker"]
          >)
        : null;
  if (!container) return false;
  try {
    const registration = await container.getRegistration();
    if (!registration?.active || !registration.sync) return false;
    await registration.sync.register(PLANNER_BACKGROUND_SYNC_TAG);
    return true;
  } catch {
    // Not allowed (for example a denied permission): the next open tab drains instead.
    return false;
  }
}
