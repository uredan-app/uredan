"use client";

import type { SyncActivityTracker } from "@/lib/sync-activity";
import { SyncStatus } from "@uredan/ui";
import { useSyncExternalStore } from "react";

export function PlannerSyncStatus({
  tracker,
  timeZone,
  pendingCount,
  offline
}: {
  tracker: SyncActivityTracker;
  timeZone: string;
  pendingCount: number;
  offline: boolean;
}) {
  const activities = useSyncExternalStore(
    tracker.subscribe,
    tracker.getSnapshot,
    tracker.getSnapshot
  );
  return (
    <SyncStatus
      activities={activities}
      timeZone={timeZone}
      pendingCount={pendingCount}
      offline={offline}
    />
  );
}
