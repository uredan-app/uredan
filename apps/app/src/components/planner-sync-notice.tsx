"use client";

import { Button, cn } from "@uredan/ui";
import { AlertTriangleIcon, CloudOffIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";

export type PlannerSyncPhase = "idle" | "offline" | "syncing" | "error";

type PlannerSyncNoticeProps = {
  phase: PlannerSyncPhase;
  pendingCount: number;
  conflictCount: number;
  storageError?: string | null;
  onRetry: () => void;
  onReview: () => void;
};

function changeLabel(count: number): string {
  return `${count} ${count === 1 ? "change" : "changes"}`;
}

export function PlannerSyncNotice({
  phase,
  pendingCount,
  conflictCount,
  storageError,
  onRetry,
  onReview
}: PlannerSyncNoticeProps) {
  const [showSyncing, setShowSyncing] = useState(false);
  const isActionableError = Boolean(storageError) || conflictCount > 0 || phase === "error";

  useEffect(() => {
    if (phase !== "syncing") {
      queueMicrotask(() => setShowSyncing(false));
      return;
    }
    const timeoutId = window.setTimeout(() => setShowSyncing(true), 600);
    return () => window.clearTimeout(timeoutId);
  }, [phase]);

  if (!isActionableError && (phase === "idle" || (phase === "syncing" && !showSyncing))) {
    return null;
  }

  const message = storageError
    ? storageError
    : conflictCount > 0
      ? `${changeLabel(conflictCount)} need attention before they can sync.`
      : phase === "offline"
        ? pendingCount > 0
          ? `Offline · ${changeLabel(pendingCount)} saved on this device.`
          : "Offline · Your saved tasks are available on this device."
        : phase === "syncing"
          ? pendingCount > 0
            ? `Syncing ${changeLabel(pendingCount)}…`
            : "Checking for planner changes…"
          : pendingCount > 0
            ? `${changeLabel(pendingCount)} could not sync yet.`
            : "Planner changes could not be checked.";

  return (
    <div
      role={isActionableError ? "alert" : "status"}
      aria-live={isActionableError ? "assertive" : "polite"}
      className={cn(
        "flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm",
        isActionableError
          ? "border-warning-border bg-warning-surface text-warning-foreground"
          : "border-border bg-muted text-foreground"
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        {isActionableError ? (
          <AlertTriangleIcon className="size-4 shrink-0" aria-hidden="true" />
        ) : phase === "offline" ? (
          <CloudOffIcon className="size-4 shrink-0" aria-hidden="true" />
        ) : (
          <RefreshCwIcon className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
        )}
        <span>{message}</span>
      </span>
      {conflictCount > 0 ? (
        <Button type="button" variant="outline" size="sm" onClick={onReview}>
          Review
        </Button>
      ) : phase === "error" || storageError ? (
        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}
