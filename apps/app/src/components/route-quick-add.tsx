"use client";

import { useOfflineQuickAdd } from "@/hooks/use-offline-quick-add";
import type { OfflineCaptureSignOutState } from "@/lib/offline-sign-out";
import { BRAINDUMP_GROUP, placementForGroup, type PlannerTask } from "@/lib/planner";
import { createPlannerReplica } from "@/lib/planner-replica";
import { assignQuickAddLabels } from "@/lib/quick-add-labels";
import { createDueDateOptions } from "@/lib/task-date-options";
import { attachDraftsToTask } from "@/lib/task-attachments-client";
import type { TaskSystemTaskPayload } from "@/lib/task-system-client";
import {
  Button,
  OfflineCaptureStatus,
  QuickAddPanel,
  cn,
  type QuickAddDraftOperation,
  type QuickAddFollowUp,
  type QuickAddListOption,
  type QuickAddOperationKeys,
  type QuickAddSubmitResult,
  type QuickAddValue,
  type TaskLabelOption,
  type TaskDayOption,
  type TaskAttachmentDraft
} from "@uredan/ui";
import { addDays, format, parseISO } from "date-fns";
import { PlusIcon, XIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type RouteQuickAddProps = {
  offlineReplicaOwnerId: string | null;
  offlineReplicaSessionBinding: string | null;
  canWrite: boolean;
  mode: "mock" | "live";
  today: string;
  className?: string;
  onOfflineQueueStateChange?: (state: RouteQuickAddOfflineQueueState) => void;
};

export type RouteQuickAddOfflineQueueState = OfflineCaptureSignOutState &
  Readonly<{
    copyAllTitles: () => Promise<string>;
  }>;

type TaskListPayload = {
  lists: Array<QuickAddListOption & { archivedAt: string | null }>;
};

type TaskLabelPayload = {
  labels: Array<TaskLabelOption & { archived: boolean }>;
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      "input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']"
    )
  );
}

async function readJson<T>(response: Response, fallback: string): Promise<T> {
  const payload = (await response.json().catch(() => null)) as
    (T & { error?: string; message?: string }) | null;
  if (!response.ok || !payload) {
    throw new Error(payload?.error ?? payload?.message ?? fallback);
  }
  return payload;
}

export function RouteQuickAdd({
  offlineReplicaOwnerId,
  offlineReplicaSessionBinding,
  canWrite,
  mode,
  today,
  className,
  onOfflineQueueStateChange
}: RouteQuickAddProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [keyboardShortcutReady, setKeyboardShortcutReady] = useState(false);
  const [draft, setDraft] = useState<QuickAddValue>();
  const [draftOperation, setDraftOperation] = useState<QuickAddDraftOperation | null>(null);
  const [followUps, setFollowUps] = useState<QuickAddFollowUp[]>([]);
  const [lists, setLists] = useState<QuickAddListOption[]>([]);
  const [labels, setLabels] = useState<TaskLabelOption[]>([]);
  const [labelsLoading, setLabelsLoading] = useState(mode === "live");
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [offlineDeleteUndo, setOfflineDeleteUndo] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const planningOptions = useMemo<TaskDayOption[]>(
    () => [
      { value: today, label: "Today" },
      { value: format(addDays(parseISO(today), 1), "yyyy-MM-dd"), label: "Tomorrow" },
      { value: format(addDays(parseISO(today), 7), "yyyy-MM-dd"), label: "In one week" },
      { value: null, label: "No planned day" }
    ],
    [today]
  );
  const dueOptions = useMemo<TaskDayOption[]>(() => createDueDateOptions(today), [today]);
  const offlineCaptureEnabled =
    mode === "live" && Boolean(offlineReplicaOwnerId) && Boolean(offlineReplicaSessionBinding);
  const offlineReplica = useMemo(
    () =>
      createPlannerReplica({
        ownerId: offlineReplicaOwnerId ?? "offline-quick-add-disabled",
        mode: offlineCaptureEnabled ? "live" : "mock",
        initialTasks: [],
        entitlement: {
          state: canWrite ? "active" : "read_only",
          canWrite
        },
        syncScopeToken: offlineCaptureEnabled ? offlineReplicaSessionBinding : null
      }),
    [canWrite, offlineCaptureEnabled, offlineReplicaOwnerId, offlineReplicaSessionBinding]
  );
  const onSyncedTask = useCallback((task: PlannerTask) => {
    setAnnouncement(`Synchronized ${task.title}.`);
    window.dispatchEvent(
      new CustomEvent("uredan:task-system-changed", {
        detail: { taskId: task.id }
      })
    );
  }, []);
  const offlineQuickAdd = useOfflineQuickAdd({
    replica: offlineReplica,
    authenticatedOnlineBefore: offlineCaptureEnabled,
    canWrite: offlineCaptureEnabled && canWrite,
    onSyncedTask
  });
  const offline = mode === "live" && !offlineQuickAdd.online;
  const readOnly = !canWrite || (offline && !offlineCaptureEnabled);

  useEffect(() => () => offlineReplica.close(), [offlineReplica]);

  useEffect(() => {
    onOfflineQueueStateChange?.({
      initialized: !offlineCaptureEnabled || offlineQuickAdd.initialized,
      checkFailed: offlineCaptureEnabled && offlineQuickAdd.storageError !== null,
      captureCount: offlineCaptureEnabled ? offlineQuickAdd.items.length : 0,
      needsAttentionCount: offlineCaptureEnabled
        ? offlineQuickAdd.items.filter(({ status }) => status === "needs_attention").length
        : 0,
      copyAllTitles: offlineQuickAdd.copyAll
    });
  }, [
    offlineCaptureEnabled,
    offlineQuickAdd.copyAll,
    offlineQuickAdd.initialized,
    offlineQuickAdd.items,
    offlineQuickAdd.storageError,
    onOfflineQueueStateChange
  ]);

  useEffect(() => {
    if (mode !== "live" || offline) return;
    const controller = new AbortController();
    void Promise.all([
      fetch("/api/task-system/lists?archived=false", {
        cache: "no-store",
        signal: controller.signal
      }).then((response) => readJson<TaskListPayload>(response, "Lists could not be loaded.")),
      fetch("/api/task-system/labels?archived=false", {
        cache: "no-store",
        signal: controller.signal
      }).then((response) => readJson<TaskLabelPayload>(response, "Labels could not be loaded."))
    ])
      .then(([listPayload, labelPayload]) => {
        setLists(
          listPayload.lists
            .filter((list) => list.archivedAt === null)
            .map(({ id, name, icon }) => ({ id, name, icon }))
        );
        setLabels(labelPayload.labels.filter((label) => !label.archived));
      })
      .catch((metadataError: unknown) => {
        if (metadataError instanceof DOMException && metadataError.name === "AbortError") return;
        setError(
          metadataError instanceof Error
            ? metadataError.message
            : "Quick Add details could not be loaded."
        );
      })
      .finally(() => setLabelsLoading(false));
    return () => controller.abort();
  }, [mode, offline]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.key.toLocaleLowerCase() !== "q" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        event.defaultPrevented ||
        isEditableTarget(event.target) ||
        readOnly
      ) {
        return;
      }
      event.preventDefault();
      triggerRef.current =
        Array.from(document.querySelectorAll<HTMLButtonElement>("[data-quick-add-trigger]")).find(
          (trigger) => trigger.getClientRects().length > 0
        ) ?? null;
      setOpen(true);
    }
    document.addEventListener("keydown", onKeyDown);
    let active = true;
    queueMicrotask(() => {
      if (active) setKeyboardShortcutReady(true);
    });
    return () => {
      active = false;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [readOnly]);

  async function createQuickTask(
    value: QuickAddValue,
    operationKeys: QuickAddOperationKeys,
    attachments: TaskAttachmentDraft[]
  ): Promise<QuickAddSubmitResult> {
    if (offline) {
      const result = await offlineQuickAdd.capture(value.title);
      if (!result.ok) {
        setError(result.error.message);
        throw result.error;
      }
      setError(null);
      setAnnouncement(`Saved ${value.title} on this device, waiting to sync.`);
      return;
    }

    if (mode === "mock") {
      setError(null);
      setAnnouncement(`Created ${value.title}.`);
      return;
    }

    const placement = placementForGroup(value.plannedDestination ?? BRAINDUMP_GROUP);
    const payload = await readJson<{ task: TaskSystemTaskPayload }>(
      await fetch("/api/task-system/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mutationId: operationKeys.createMutationId,
          title: value.title,
          plannedMinutes: value.plannedMinutes,
          priority: value.priority,
          listId: value.listId,
          plannedDate: placement.plannedDate,
          backlogWeekStart: placement.backlogWeekStart,
          dueDate: value.dueDate,
          dueTime: value.dueTime
        })
      }),
      "The task could not be created."
    );
    let retryLabels: (() => Promise<void>) | null = null;
    if (value.labelIds.length > 0) {
      const applyLabels = async () => {
        await assignQuickAddLabels({
          taskId: payload.task.id,
          expectedTaskVersion: payload.task.version,
          labelIds: value.labelIds,
          idempotencyKey: operationKeys.labelAssignmentIdempotencyKey
        });
        window.dispatchEvent(
          new CustomEvent("uredan:task-system-changed", {
            detail: { taskId: payload.task.id }
          })
        );
      };
      try {
        await applyLabels();
      } catch {
        retryLabels = applyLabels;
      }
    }
    let retryAttachments: (() => Promise<void>) | null = null;
    if (attachments.length > 0) {
      let pendingAttachments = [...attachments];
      const attachFiles = async () => {
        if (!offlineReplicaOwnerId) throw new Error("Attachment ownership is unavailable.");
        const result = await attachDraftsToTask(
          offlineReplicaOwnerId,
          payload.task.id,
          pendingAttachments
        );
        pendingAttachments = result.failures.map(({ draft }) => draft);
        window.dispatchEvent(
          new CustomEvent("uredan:task-system-changed", {
            detail: { taskId: payload.task.id }
          })
        );
        if (pendingAttachments.length > 0) throw result.failures[0]!.error;
      };
      try {
        await attachFiles();
      } catch {
        retryAttachments = attachFiles;
      }
    }
    setError(null);
    const followUpMessage =
      retryLabels && retryAttachments
        ? `${payload.task.title} was created, but its labels and attachments still need to be applied.`
        : retryLabels
          ? `${payload.task.title} was created, but its labels still need to be applied.`
          : retryAttachments
            ? `${payload.task.title} was created, but its attachments still need to be uploaded.`
            : null;
    setAnnouncement(
      followUpMessage
        ? `Created ${payload.task.title}. ${followUpMessage}`
        : `Created ${payload.task.title}.`
    );
    window.dispatchEvent(
      new CustomEvent("uredan:task-system-changed", {
        detail: { taskId: payload.task.id }
      })
    );
    if (followUpMessage) {
      return {
        followUp: {
          id: `quick-add-follow-up:${payload.task.id}`,
          message: followUpMessage,
          retry: async () => {
            await retryLabels?.();
            await retryAttachments?.();
          }
        }
      };
    }
  }

  async function retryOfflineCapture(itemId: string): Promise<void> {
    try {
      await offlineQuickAdd.retry(itemId);
      setError(null);
    } catch (retryError) {
      setError(
        retryError instanceof Error ? retryError.message : "The local capture could not be retried."
      );
    }
  }

  async function copyOfflineCapture(title: string): Promise<void> {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(title);
      setError(null);
    } catch (copyError) {
      setError(
        copyError instanceof Error ? copyError.message : "The local title could not be copied."
      );
    }
  }

  async function deleteOfflineCapture(itemId: string): Promise<void> {
    const item = offlineQuickAdd.items.find((candidate) => candidate.id === itemId);
    if (!item) return;
    try {
      await offlineQuickAdd.deleteCapture(itemId);
      setOfflineDeleteUndo({ id: item.id, title: item.title });
      setError(null);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "The local capture could not be deleted."
      );
    }
  }

  async function undoOfflineCaptureDelete(): Promise<void> {
    if (!offlineDeleteUndo) return;
    try {
      await offlineQuickAdd.undoDelete(offlineDeleteUndo.id);
      setOfflineDeleteUndo(null);
      setError(null);
    } catch (undoError) {
      setError(
        undoError instanceof Error ? undoError.message : "The local capture could not be restored."
      );
    }
  }

  return (
    <>
      <div className={cn("flex items-center gap-2", className)}>
        {offlineCaptureEnabled ? (
          <OfflineCaptureStatus
            items={offlineQuickAdd.items.map(({ id, title, createdAt, status }) => ({
              id,
              title,
              createdAt,
              status
            }))}
            online={offlineQuickAdd.online}
            onRetry={(itemId) => void retryOfflineCapture(itemId)}
            onCopy={(title) => void copyOfflineCapture(title)}
            onDelete={(itemId) => void deleteOfflineCapture(itemId)}
            className="max-w-32 overflow-hidden px-2 max-sm:text-[0px] sm:max-w-none"
          />
        ) : null}
        <Button
          ref={triggerRef}
          type="button"
          size="sm"
          disabled={readOnly}
          aria-expanded={open}
          aria-keyshortcuts="Q"
          data-quick-add-trigger
          data-quick-add-shortcut-ready={keyboardShortcutReady ? "true" : "false"}
          className="hidden sm:inline-flex"
          onClick={(event) => {
            triggerRef.current = event.currentTarget;
            setOpen((current) => !current);
          }}
        >
          <PlusIcon aria-hidden="true" />
          New task
          <span className="hidden text-[0.625rem] opacity-70 sm:inline">Q</span>
        </Button>
      </div>

      <Button
        data-quick-add-trigger
        data-quick-add-shortcut-ready={keyboardShortcutReady ? "true" : "false"}
        type="button"
        size="icon-lg"
        aria-label="Create a task"
        aria-expanded={open}
        disabled={readOnly}
        className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] z-30 size-12 rounded-full shadow-lg sm:hidden"
        onClick={(event) => {
          triggerRef.current = event.currentTarget;
          setOpen(true);
        }}
      >
        <PlusIcon aria-hidden="true" />
      </Button>

      {open ? (
        <div
          role="dialog"
          aria-label="Quick Add"
          className="fixed inset-x-3 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-50 mx-auto max-w-xl md:inset-x-auto md:bottom-auto md:right-5 md:top-20 md:w-[28rem]"
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            setOpen(false);
            requestAnimationFrame(() => triggerRef.current?.focus());
          }}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Close Quick Add"
            className="absolute right-2 top-2 z-10"
            onClick={() => {
              setOpen(false);
              requestAnimationFrame(() => triggerRef.current?.focus());
            }}
          >
            <XIcon aria-hidden="true" />
          </Button>
          <QuickAddPanel
            listOptions={lists}
            labelOptions={labels}
            labelsLoading={labelsLoading}
            planningOptions={planningOptions}
            dueOptions={dueOptions}
            initialDraft={draft}
            onDraftChange={setDraft}
            initialOperation={draftOperation}
            onOperationChange={setDraftOperation}
            initialFollowUps={followUps}
            onFollowUpsChange={setFollowUps}
            readOnly={readOnly}
            offline={offline}
            onSubmit={createQuickTask}
          />
        </div>
      ) : null}

      {offlineDeleteUndo ? (
        <div
          role="status"
          className="fixed inset-x-3 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2 text-sm shadow-lg"
        >
          <span className="min-w-0 truncate">
            Deleted device-local capture “{offlineDeleteUndo.title}”.
          </span>
          <Button type="button" variant="outline" size="sm" onClick={undoOfflineCaptureDelete}>
            Undo
          </Button>
        </div>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="fixed inset-x-3 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-40 mx-auto max-w-md rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950 shadow-sm"
        >
          {error}
        </p>
      ) : null}
      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </>
  );
}
