"use client";

import { notifications } from "@uredan/ui";
import { useEffect, useRef } from "react";

export type PlannerSyncPhase = "idle" | "offline" | "syncing" | "error";

type PlannerSyncNoticeProps = {
  phase: PlannerSyncPhase;
  pendingCount: number;
  conflictCount: number;
  storageError?: string | null;
  onRetry: () => void;
  onReview: () => void;
};

const PLANNER_SYNC_NOTIFICATION_ID = "planner-sync-status";

type PlannerSyncNotification = {
  tone: "error" | "info";
  message: string;
  description?: string;
  action?: "retry" | "review";
  persistent: boolean;
};

function changeLabel(count: number): string {
  return `${count} ${count === 1 ? "change" : "changes"}`;
}

function safeStorageDescription(storageError: string | null | undefined): string {
  if (!storageError) return "Your changes are still saved on this device.";
  const normalized = storageError.trim();
  if (
    normalized.length > 180 ||
    normalized.startsWith("[") ||
    normalized.startsWith("{") ||
    normalized.includes('"origin"') ||
    normalized.includes("ZodError")
  ) {
    return "Your changes are still saved on this device. Retry after the app is updated or reloaded.";
  }
  return normalized;
}

export function getPlannerSyncNotification({
  phase,
  pendingCount,
  conflictCount,
  storageError
}: Pick<
  PlannerSyncNoticeProps,
  "phase" | "pendingCount" | "conflictCount" | "storageError"
>): PlannerSyncNotification | null {
  if (conflictCount > 0) {
    return {
      tone: "error",
      message: `${changeLabel(conflictCount)} need attention`,
      description: "Review the saved versions before these changes can sync.",
      action: "review",
      persistent: true
    };
  }

  if (phase === "error" || storageError) {
    return {
      tone: "error",
      message:
        pendingCount > 0
          ? `${changeLabel(pendingCount)} could not sync yet`
          : "Planner changes could not be checked",
      description: safeStorageDescription(storageError),
      action: "retry",
      persistent: true
    };
  }

  if (phase === "idle") return null;

  return {
    tone: "info",
    message:
      phase === "offline"
        ? pendingCount > 0
          ? `Offline · ${changeLabel(pendingCount)} saved on this device.`
          : "Offline · Your saved tasks are available on this device."
        : pendingCount > 0
          ? `Syncing ${changeLabel(pendingCount)}…`
          : "Checking for planner changes…",
    persistent: phase === "offline" && pendingCount > 0
  };
}

export function PlannerSyncNotice({
  phase,
  pendingCount,
  conflictCount,
  storageError,
  onRetry,
  onReview
}: PlannerSyncNoticeProps) {
  const retryRef = useRef(onRetry);
  const reviewRef = useRef(onReview);

  useEffect(() => {
    retryRef.current = onRetry;
    reviewRef.current = onReview;
  }, [onRetry, onReview]);

  useEffect(() => {
    const publish = () => {
      const notification = getPlannerSyncNotification({
        phase,
        pendingCount,
        conflictCount,
        storageError
      });
      if (!notification) {
        notifications.dismiss(PLANNER_SYNC_NOTIFICATION_ID);
        return;
      }

      const options = {
        id: PLANNER_SYNC_NOTIFICATION_ID,
        duration: notification.persistent ? Number.POSITIVE_INFINITY : 8_000,
        ...(notification.description ? { description: notification.description } : {}),
        ...(notification.action === "retry"
          ? { action: { label: "Retry", onClick: () => retryRef.current() } }
          : notification.action === "review"
            ? { action: { label: "Review", onClick: () => reviewRef.current() } }
            : {})
      };
      notifications[notification.tone](notification.message, options);
    };

    if (phase === "syncing" && conflictCount === 0 && !storageError) {
      notifications.dismiss(PLANNER_SYNC_NOTIFICATION_ID);
      const timeoutId = window.setTimeout(publish, 600);
      return () => window.clearTimeout(timeoutId);
    }

    publish();
  }, [conflictCount, pendingCount, phase, storageError]);

  useEffect(
    () => () => {
      notifications.dismiss(PLANNER_SYNC_NOTIFICATION_ID);
    },
    []
  );

  return null;
}

export { safeStorageDescription };
