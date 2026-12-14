"use client";

import { useLocalAttachmentPreviews } from "@/hooks/use-local-attachment-previews";
import type { PlannerReplica, PlannerReplicaSnapshot } from "@/lib/planner-replica";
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
   * Files whose `add-attachment` is queued on this device (ADR 0056). The server does not have
   * them yet, so a card whose preview is one shows the device's copy and requests no thumbnail.
   */
  queuedAttachmentIds: ReadonlySet<string>;
};

const NO_ATTACHMENT_IDS: readonly string[] = [];

/** The queued adds' attachment IDs, as one string so an unrelated change keeps the same value. */
function queuedAttachmentKey(snapshot: Pick<PlannerReplicaSnapshot, "queuedChanges">): string {
  return snapshot.queuedChanges
    .flatMap(({ mutation }) => (mutation.kind === "add-attachment" ? [mutation.attachmentId] : []))
    .join(",");
}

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
  const queuedKey = useSyncExternalStore(
    subscribe,
    () => queuedAttachmentKey(replica.getSnapshot()),
    () => ""
  );
  const value = useMemo(
    () => ({
      enabled,
      offline,
      replica,
      queuedAttachmentIds: new Set(queuedKey ? queuedKey.split(",") : NO_ATTACHMENT_IDS)
    }),
    [enabled, offline, replica, queuedKey]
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

  // A preview queued on this device shows the device's copy until the server acknowledges its
  // add, and only that copy: the server has no thumbnail for it yet. The object URL is revoked
  // once the add leaves the queue, and on unmount.
  const queued = attachmentId !== null && cache?.queuedAttachmentIds.has(attachmentId) === true;
  const devicePreviews = useLocalAttachmentPreviews(
    queued ? cache.replica : null,
    queued ? [attachmentId] : NO_ATTACHMENT_IDS
  );
  const deviceUrl = queued ? (devicePreviews.get(attachmentId) ?? null) : null;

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
      offline={props.offline || cache?.offline === true || queued}
      onAttachmentThumbnailGenerated={handleThumbnailGenerated}
    />
  );
}
