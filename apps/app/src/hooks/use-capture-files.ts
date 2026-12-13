"use client";

import { useSyncExternalStore } from "react";

import type { PlannerReplica } from "@/lib/planner-replica";
import { attachmentsSaveLocally, unsyncedFileCounts } from "@/lib/task-commands/attachments";

/**
 * What route Quick Add needs to know about files on this device (ADR 0056), while offline
 * capture is `enabled`: whether a capture keeps its files here until they upload, and how many
 * files have not reached the server, for Settings' sign-out warning. Both stay false and 0 while
 * `add-attachment` is not advertised. Each is a primitive snapshot, so Quick Add re-renders only
 * when one changes.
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
    () =>
      enabled && attachmentsSaveLocally(replica)
        ? unsyncedFileCounts(replica.getSnapshot()).unsynced
        : 0,
    () => 0
  );
  return { savesFiles, unsyncedFileCount };
}
