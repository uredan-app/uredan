"use client";

import { useSyncExternalStore } from "react";

import type { PlannerReplica } from "@/lib/planner-replica";
import { attachmentsSaveLocally, unsyncedFileCounts } from "@/lib/task-commands/attachments";

/**
 * What route Quick Add needs to know about files on this device (ADR 0056), while offline
 * capture is `enabled`: whether a capture keeps its files here until they upload, which follows
 * the `add-attachment` advertisement, and how many files have not reached the server, for
 * Settings' sign-out warning. The count does not follow the advertisement, as Planner's does not:
 * a file queued before the kind was turned off is still on this device. Each is a primitive
 * snapshot, so Quick Add re-renders only when one changes.
 */
export function useCaptureFiles(
  replica: Pick<PlannerReplica, "subscribe" | "getSnapshot">,
  enabled: boolean
): { savesFiles: boolean; unsyncedFileCount: number } {
  const savesFiles = useSyncExternalStore(
    replica.subscribe,
    () => enabled && attachmentsSaveLocally(replica),
    () => false
  );
  const unsyncedFileCount = useSyncExternalStore(
    replica.subscribe,
    () => (enabled ? unsyncedFileCounts(replica.getSnapshot()).unsynced : 0),
    () => 0
  );
  return { savesFiles, unsyncedFileCount };
}
