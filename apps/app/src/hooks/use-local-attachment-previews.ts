"use client";

import { useEffect, useState } from "react";

import type { PlannerReplica } from "@/lib/planner-replica";

const NO_PREVIEWS: ReadonlyMap<string, string> = new Map();

/**
 * Object URLs for images saved on this device until they upload (ADR 0056), keyed by attachment
 * ID, for the chips that show a queued file. Each URL is revoked when its image leaves the list,
 * when the replica changes, and on unmount ("Privacy and the session fence"). An image whose file
 * is no longer on the device gets no URL; its chip shows the file icon.
 */
export function useLocalAttachmentPreviews(
  replica: Pick<PlannerReplica, "attachmentFiles"> | null | undefined,
  attachmentIds: readonly string[]
): ReadonlyMap<string, string> {
  const [previews, setPreviews] = useState<ReadonlyMap<string, string>>(NO_PREVIEWS);
  const key = attachmentIds.join(",");
  useEffect(() => {
    const ids = key ? key.split(",") : [];
    if (!replica || ids.length === 0) {
      setPreviews(NO_PREVIEWS);
      return;
    }
    let active = true;
    const urls = new Map<string, string>();
    const store = replica.attachmentFiles();
    void store
      .read(["attachmentBlobs"], (tables) =>
        tables.attachmentBlobs.bulkGet(ids.map((id) => [store.ownerId, id]))
      )
      .then((rows) => {
        if (!active) return;
        for (const row of rows) {
          if (row) urls.set(row.attachmentId, URL.createObjectURL(row.blob));
        }
        setPreviews(urls);
      })
      .catch(() => {
        if (active) setPreviews(NO_PREVIEWS);
      });
    return () => {
      active = false;
      for (const url of urls.values()) URL.revokeObjectURL(url);
    };
  }, [replica, key]);
  return previews;
}
