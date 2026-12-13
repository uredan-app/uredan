"use client";

import { notifications } from "@uredan/ui";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  getPlannerSyncUpdateState,
  getServerPlannerSyncUpdateState,
  subscribePlannerSyncUpdate,
  type PlannerSyncUpdateState
} from "@/lib/planner-sync-update";

export type PlannerSyncPhase = "idle" | "offline" | "syncing" | "error";

type PlannerSyncNoticeProps = {
  phase: PlannerSyncPhase;
  pendingCount: number;
  /**
   * How many of the pending changes are files waiting on this device to upload (ADR 0056,
   * `unsyncedFileCounts`): the offline notice counts them apart.
   */
  pendingFileCount?: number;
  conflictCount: number;
  storageError?: string | null;
  /** Unsynced changes are old enough that browser eviction could lose them (LF-04). */
  durabilityWarning?: string | null;
  onRetry: () => void;
  onReview: () => void;
  /** Reloads onto current code; the durable outbox survives it. */
  onReload?: () => void;
  reviewOpen?: boolean;
};

const PLANNER_SYNC_NOTIFICATION_ID = "planner-sync-status";

type PlannerSyncNotification = {
  tone: "error" | "warning" | "info";
  message: string;
  description?: string;
  action?: "retry" | "review" | "reload";
  persistent: boolean;
};

function reloadPage() {
  window.location.reload();
}

function changeLabel(count: number): string {
  return `${count} ${count === 1 ? "change" : "changes"}`;
}

/** "3 changes and 2 files": the pending changes, with the files among them counted apart. */
function pendingWorkLabel(pendingCount: number, pendingFileCount: number): string {
  const files = Math.min(Math.max(pendingFileCount, 0), pendingCount);
  if (files === 0) return changeLabel(pendingCount);
  const fileLabel = `${files} ${files === 1 ? "file" : "files"}`;
  const changes = pendingCount - files;
  return changes === 0 ? fileLabel : `${changeLabel(changes)} and ${fileLabel}`;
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

function updateNotification(
  updateState: Exclude<PlannerSyncUpdateState, "current">,
  pendingCount: number
): PlannerSyncNotification {
  return {
    tone: "info",
    message: "Update available",
    description:
      updateState === "available"
        ? "Reload when convenient to use the latest version of Uredan."
        : pendingCount > 0
          ? `Reload to finish syncing. ${changeLabel(pendingCount)} ${
              pendingCount === 1 ? "is" : "are"
            } saved on this device.`
          : "Reload to keep this planner in sync.",
    action: "reload",
    persistent: true
  };
}

export function getPlannerSyncNotification({
  phase,
  pendingCount,
  pendingFileCount = 0,
  conflictCount,
  storageError,
  durabilityWarning,
  reviewOpen = false,
  updateState = "current"
}: Pick<
  PlannerSyncNoticeProps,
  | "phase"
  | "pendingCount"
  | "pendingFileCount"
  | "conflictCount"
  | "storageError"
  | "durabilityWarning"
  | "reviewOpen"
> & { updateState?: PlannerSyncUpdateState }): PlannerSyncNotification | null {
  if (reviewOpen) return null;
  if (conflictCount > 0) {
    return {
      tone: "error",
      message: `${changeLabel(conflictCount)} need attention`,
      description: "Review the saved versions before these changes can sync.",
      action: "review",
      persistent: true
    };
  }

  // Sync cannot continue on this code; a calm reload replaces a generic failure.
  if (updateState === "required" && !storageError) {
    return updateNotification(updateState, pendingCount);
  }

  if (phase === "error" || storageError) {
    return {
      tone: "error",
      message:
        pendingCount > 0
          ? `${changeLabel(pendingCount)} could not sync yet`
          : "Planner changes could not be checked",
      description: safeStorageDescription(storageError ?? durabilityWarning),
      action: pendingCount > 0 && !storageError ? "review" : "retry",
      persistent: true
    };
  }

  // Old unsynced changes outrank routine status: eviction could lose them. The
  // message carries no count, so another offline edit does not announce it again.
  if (durabilityWarning) {
    return {
      tone: "warning",
      message: "Changes waiting to sync",
      description: safeStorageDescription(durabilityWarning),
      ...(phase === "offline" ? {} : { action: "retry" as const }),
      persistent: true
    };
  }

  if (phase === "idle" || phase === "syncing") {
    return updateState === "available" ? updateNotification(updateState, pendingCount) : null;
  }

  return {
    tone: "info",
    message:
      pendingCount > 0
        ? `Offline · ${pendingWorkLabel(pendingCount, pendingFileCount)} saved on this device.`
        : "Offline · Your saved tasks are available on this device.",
    persistent: phase === "offline" && pendingCount > 0
  };
}

export function PlannerSyncNotice({
  phase,
  pendingCount,
  pendingFileCount = 0,
  conflictCount,
  storageError,
  durabilityWarning,
  onRetry,
  onReview,
  onReload = reloadPage,
  reviewOpen = false
}: PlannerSyncNoticeProps) {
  const retryRef = useRef(onRetry);
  const reviewRef = useRef(onReview);
  const reloadRef = useRef(onReload);
  const updateState = useSyncExternalStore(
    subscribePlannerSyncUpdate,
    getPlannerSyncUpdateState,
    getServerPlannerSyncUpdateState
  );
  // The optional reload hint stays closed once dismissed; a required reload returns.
  const [optionalUpdateDismissed, setOptionalUpdateDismissed] = useState(false);
  // What is on screen, so an unchanged state never announces (or sounds) again.
  const shownRef = useRef<{ key: string; tone: PlannerSyncNotification["tone"] } | null>(null);
  const visibleUpdateState =
    updateState === "available" && optionalUpdateDismissed ? "current" : updateState;

  useEffect(() => {
    retryRef.current = onRetry;
    reviewRef.current = onReview;
    reloadRef.current = onReload;
  }, [onRetry, onReview, onReload]);

  useEffect(() => {
    const publish = () => {
      const notification = getPlannerSyncNotification({
        phase,
        pendingCount,
        pendingFileCount,
        conflictCount,
        storageError,
        durabilityWarning,
        reviewOpen,
        updateState: visibleUpdateState
      });
      const shown = shownRef.current;
      // A retry in flight keeps an error or warning on screen; otherwise a failing
      // sync would dismiss and announce it again on every backoff attempt.
      if (phase === "syncing" && !reviewOpen && shown && shown.tone !== "info") return;
      if (!notification) {
        shownRef.current = null;
        notifications.dismiss(PLANNER_SYNC_NOTIFICATION_ID);
        return;
      }
      const key = JSON.stringify([
        notification.tone,
        notification.message,
        notification.description ?? null,
        notification.action ?? null,
        notification.persistent
      ]);
      if (shown?.key === key) return;
      shownRef.current = { key, tone: notification.tone };

      const options = {
        id: PLANNER_SYNC_NOTIFICATION_ID,
        duration: notification.persistent ? Number.POSITIVE_INFINITY : 8_000,
        ...(notification.description ? { description: notification.description } : {}),
        ...(notification.action === "retry"
          ? { action: { label: "Retry", onClick: () => retryRef.current() } }
          : notification.action === "review"
            ? { action: { label: "Review", onClick: () => reviewRef.current() } }
            : notification.action === "reload"
              ? { action: { label: "Reload", onClick: () => reloadRef.current() } }
              : {}),
        ...(notification.action === "reload" && visibleUpdateState === "available"
          ? { onDismiss: () => setOptionalUpdateDismissed(true) }
          : {})
      };
      notifications[notification.tone](notification.message, options);
    };

    publish();
  }, [
    conflictCount,
    durabilityWarning,
    pendingCount,
    pendingFileCount,
    phase,
    storageError,
    reviewOpen,
    visibleUpdateState
  ]);

  useEffect(
    () => () => {
      shownRef.current = null;
      notifications.dismiss(PLANNER_SYNC_NOTIFICATION_ID);
    },
    []
  );

  return null;
}

export { safeStorageDescription };
