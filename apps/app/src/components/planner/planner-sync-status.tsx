"use client";

import type { SyncActivityTracker } from "@/lib/sync-activity";
import { SyncStatus } from "@uredan/ui";
import { useSyncExternalStore, type RefObject } from "react";

export function PlannerSyncStatus({
  tracker,
  timeZone,
  pendingCount,
  offline,
  needsAttention,
  onReview,
  triggerRef
}: {
  tracker: SyncActivityTracker;
  timeZone: string;
  pendingCount: number;
  offline: boolean;
  needsAttention: boolean;
  onReview?: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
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
      needsAttention={needsAttention}
      onReview={onReview}
      triggerRef={triggerRef}
    />
  );
}
