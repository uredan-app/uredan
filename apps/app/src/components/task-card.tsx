"use client";

import type { PlannerReplica } from "@/lib/planner-replica";
import { TaskCard as SharedTaskCard, type TaskCardProps, type TaskCardTask } from "@uredan/ui";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from "react";

type TaskThumbnailCacheContextValue = {
  enabled: boolean;
  /** An offline shell: cards show only cached thumbnails, even while the browser is online. */
  offline: boolean;
  replica: PlannerReplica;
};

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
  const value = useMemo(() => ({ enabled, offline, replica }), [enabled, offline, replica]);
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

  const cachedDataUrl =
    loadedThumbnail?.attachmentId === attachmentId ? loadedThumbnail.dataUrl : null;
  const task: TaskCardTask = props.task.attachmentPreview
    ? {
        ...props.task,
        attachmentPreview: {
          ...props.task.attachmentPreview,
          thumbnailDataUrl: cachedDataUrl ?? props.task.attachmentPreview.thumbnailDataUrl ?? null
        }
      }
    : props.task;

  return (
    <SharedTaskCard
      {...props}
      task={task}
      offline={props.offline || cache?.offline === true}
      onAttachmentThumbnailGenerated={handleThumbnailGenerated}
    />
  );
}
