"use client";

import { useLocalAttachmentPreviews } from "@/hooks/use-local-attachment-previews";
import type { PlannerReplica } from "@/lib/planner-replica";
import { unsyncedFileIds } from "@/lib/task-commands/attachments";
import { TaskCard as SharedTaskCard, type TaskCardProps, type TaskCardTask } from "@uredan/ui";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode
} from "react";

type TaskThumbnailCacheContextValue = {
  enabled: boolean;
  /** An offline shell: cards show only cached thumbnails, even while the browser is online. */
  offline: boolean;
  replica: PlannerReplica;
  /**
   * Files the server does not have yet (ADR 0056): adds queued on this device, and refused adds
   * in Review (`unsyncedFileIds`). A card whose preview is one shows the device's copy and
   * requests no thumbnail.
   */
  unsyncedAttachmentIds: ReadonlySet<string>;
};

const NO_ATTACHMENT_IDS: readonly string[] = [];

const TaskThumbnailCacheContext = createContext<TaskThumbnailCacheContextValue | null>(null);

export function TaskThumbnailCacheProvider({
  children,
  enabled,
  offline = false,
  replica
}: {
  children: ReactNode;
  enabled: boolean;
  offline?: boolean;
  replica: PlannerReplica;
}) {
  const subscribe = useCallback((listener: () => void) => replica.subscribe(listener), [replica]);
  // One string, so a snapshot that changes something else keeps the same value.
  const unsyncedKey = useSyncExternalStore(
    subscribe,
    () => unsyncedFileIds(replica.getSnapshot()).join(","),
    () => ""
  );
  const value = useMemo(
    () => ({
      enabled,
      offline,
      replica,
      unsyncedAttachmentIds: new Set(unsyncedKey ? unsyncedKey.split(",") : NO_ATTACHMENT_IDS)
    }),
    [enabled, offline, replica, unsyncedKey]
  );
  return (
    <TaskThumbnailCacheContext.Provider value={value}>
      {children}
    </TaskThumbnailCacheContext.Provider>
  );
}

export function useTaskThumbnailCacheRemoval(): (attachmentId: string) => void {
  const cache = useContext(TaskThumbnailCacheContext);
  return useCallback(
    (attachmentId: string) => {
      if (!cache?.enabled) return;
      void cache.replica.removeTaskAttachmentThumbnail(attachmentId).catch(() => undefined);
    },
    [cache]
  );
}

export function TaskCard(props: TaskCardProps) {
  const cache = useContext(TaskThumbnailCacheContext);
  const attachmentId = props.task.attachmentPreview?.id ?? null;
  const [loadedThumbnail, setLoadedThumbnail] = useState<{
    attachmentId: string;
    dataUrl: string;
  } | null>(null);

  useEffect(() => {
    if (!cache?.enabled || !attachmentId) return;
    let cancelled = false;
    void cache.replica
      .loadTaskAttachmentThumbnail(attachmentId)
      .then((dataUrl) => {
        if (!cancelled && dataUrl) setLoadedThumbnail({ attachmentId, dataUrl });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [attachmentId, cache]);

  const handleThumbnailGenerated = useCallback(
    (generatedAttachmentId: string, dataUrl: string) => {
      props.onAttachmentThumbnailGenerated?.(generatedAttachmentId, dataUrl);
      if (!cache?.enabled || generatedAttachmentId !== attachmentId) return;
      setLoadedThumbnail({ attachmentId: generatedAttachmentId, dataUrl });
      void cache.replica
        .cacheTaskAttachmentThumbnail(generatedAttachmentId, dataUrl)
        .catch(() => undefined);
    },
    [attachmentId, cache, props.onAttachmentThumbnailGenerated]
  );

  // A preview the server does not have yet (its add queued, or refused into Review) shows the
  // device's copy, and only that copy: the server has no thumbnail for it. The object URL is
  // revoked once the server acknowledges the add or the file leaves this device, and on unmount.
  // A refused add's row stops naming it as the preview when the transfer's run ends.
  const unsynced = attachmentId !== null && cache?.unsyncedAttachmentIds.has(attachmentId) === true;
  const devicePreviews = useLocalAttachmentPreviews(
    unsynced ? cache.replica : null,
    unsynced ? [attachmentId] : NO_ATTACHMENT_IDS
  );
  const deviceUrl = unsynced ? (devicePreviews.get(attachmentId) ?? null) : null;

  const cachedDataUrl =
    loadedThumbnail?.attachmentId === attachmentId ? loadedThumbnail.dataUrl : null;
  const task: TaskCardTask = props.task.attachmentPreview
    ? {
        ...props.task,
        attachmentPreview: {
          ...props.task.attachmentPreview,
          thumbnailDataUrl:
            cachedDataUrl ?? deviceUrl ?? props.task.attachmentPreview.thumbnailDataUrl ?? null
        }
      }
    : props.task;

  return (
    <SharedTaskCard
      {...props}
      task={task}
      offline={props.offline || cache?.offline === true || unsynced}
      onAttachmentThumbnailGenerated={handleThumbnailGenerated}
    />
  );
}
