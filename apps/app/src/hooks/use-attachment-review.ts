"use client";

import { useEffect, useState } from "react";

import type { PlannerReplica, PlannerReplicaConflict } from "@/lib/planner-replica";
import { readAttachmentReview, type AttachmentReviewState } from "@/lib/task-commands/attachments";

/**
 * What Review needs for its files (ADR 0056, "Conflicts and recovery"), read while it is `open`
 * and lists an `add-attachment`: this device's copy of each such file, for Save file and Upload
 * again, and the server's file count per task. It reads again when those conflicts change, and
 * keeps the previous answer meanwhile, so a card's buttons stay put when another card leaves. Null
 * while Review is closed, lists no file, or the first read since it opened has not answered; a
 * failed read answers as if no file were kept, which leaves Discard.
 */
export function useAttachmentReview(
  replicaRef: { readonly current: Pick<PlannerReplica, "attachmentFiles"> | null },
  options: { open: boolean; conflicts: readonly PlannerReplicaConflict[] }
): AttachmentReviewState | null {
  const ids = options.conflicts.flatMap(({ mutation }) =>
    mutation.kind === "add-attachment" ? [mutation.attachmentId] : []
  );
  const key = options.open && ids.length > 0 ? ids.join(" ") : null;
  const [review, setReview] = useState<AttachmentReviewState | null>(null);
  // Closing forgets the answer, so Review never opens on an earlier session's.
  const [readingKey, setReadingKey] = useState(key);
  if (key !== readingKey) {
    setReadingKey(key);
    if (key === null) setReview(null);
  }

  useEffect(() => {
    const replica = replicaRef.current;
    if (key === null || !replica) return;
    let cancelled = false;
    void readAttachmentReview(replica, key.split(" ")).then(
      (next) => {
        if (!cancelled) setReview(next);
      },
      () => {
        if (!cancelled) setReview({ files: new Map(), taskFileCounts: null });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [key, replicaRef]);

  return key === null ? null : review;
}
