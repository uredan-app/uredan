"use client";

import { useProductShellQuickAdd } from "@/components/authenticated-product-shell";
import { useOfflineQuickAdd } from "@/hooks/use-offline-quick-add";
import { usePlannerTabReplica } from "@/hooks/use-planner-tab-replica";
import { useTaskCreationDrafts } from "@/hooks/use-task-creation-drafts";
import type { OfflineCaptureSignOutState } from "@/lib/offline-sign-out";
import { BRAINDUMP_GROUP, placementForGroup, type PlannerTask } from "@/lib/planner";
import { assignQuickAddLabels } from "@/lib/quick-add-labels";
import { createDueDateOptions } from "@/lib/task-date-options";
import { attachDraftsToTask } from "@/lib/task-attachments-client";
import type { TaskSystemTaskPayload } from "@/lib/task-system-client";
import {
  Button,
  OfflineCaptureStatus,
  QuickAddPanel,
  QuickAddPopup,
  cn,
  isTaskAttachmentDraftError,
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
import { PlusIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import {
  catalogRefreshFailureNotice,
  isOfflineCatalogFailure
} from "./task-client/task-client-catalog";
import {
  assertCaptureListAvailable,
  captureTask,
  CaptureListUnavailableError,
  createLocallyOrOnServer,
  LocalTaskCreateUnavailableError,
  localTaskDetailFailureMessage,
  retryCaptureDetails,
  uploadCaptureAttachments,
  type CaptureTaskCatalog,
  type CaptureTaskResult
} from "@/lib/task-commands/capture";
import { saveCaptureFiles } from "@/lib/task-commands/attachments";
import { useCaptureFiles } from "@/hooks/use-capture-files";

export type RouteQuickAddProps = {
  offlineReplicaOwnerId: string | null;
  offlineReplicaSessionBinding: string | null;
  canWrite: boolean;
  mode: "mock" | "live";
  today: string;
  className?: string;
  mobileTriggerClassName?: string;
  portalMobileTrigger?: boolean;
  productShellDesktopTrigger?: boolean;
  onOfflineQueueStateChange?: (state: RouteQuickAddOfflineQueueState) => void;
};

export type RouteQuickAddOfflineQueueState = OfflineCaptureSignOutState &
  Readonly<{
    copyAllTitles: () => Promise<string>;
  }>;

type TaskListPayload = {
  lists: Array<QuickAddListOption & { archivedAt: string | null; version: number }>;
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
  mobileTriggerClassName,
  portalMobileTrigger = false,
  productShellDesktopTrigger = false,
  onOfflineQueueStateChange
}: RouteQuickAddProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [keyboardShortcutReady, setKeyboardShortcutReady] = useState(false);
  const [mobilePortalReady, setMobilePortalReady] = useState(false);
  const [followUps, setFollowUps] = useState<QuickAddFollowUp[]>([]);
  const [lists, setLists] = useState<QuickAddListOption[]>([]);
  /** List versions, which the replica requires to assign a List. */
  const listVersionsRef = useRef(new Map<string, number>());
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
  // The tab's shared replica (LF-30); the registry closes it once no surface uses it.
  const offlineReplica = usePlannerTabReplica({
    ownerId: offlineReplicaOwnerId ?? "offline-quick-add-disabled",
    mode: offlineCaptureEnabled ? "live" : "mock",
    initialTasks: [],
    entitlement: {
      state: canWrite ? "active" : "read_only",
      canWrite
    },
    syncScopeToken: offlineCaptureEnabled ? offlineReplicaSessionBinding : null
  });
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
  // ADR 0056: whether a capture keeps its files here, and the files not yet on the server, for
  // Settings' sign-out warning. Primitive snapshots re-render Quick Add only when one changes.
  const { savesFiles: captureSavesFiles, unsyncedFileCount } = useCaptureFiles(
    offlineReplica,
    offlineCaptureEnabled
  );
  // Offline capture needs working local storage; online, Quick Add can still use the server.
  const readOnly =
    !canWrite || (offline && (!offlineCaptureEnabled || offlineQuickAdd.storageError !== null));
  const taskCreationDrafts = useTaskCreationDrafts({
    ownerId: offlineReplicaOwnerId,
    sessionBinding: offlineReplicaSessionBinding,
    enabled: offlineQuickAdd.initialized
  });

  useProductShellQuickAdd({
    enabled: productShellDesktopTrigger,
    disabled: readOnly,
    expanded: open,
    shortcutReady: keyboardShortcutReady,
    onActivate: (trigger) => {
      triggerRef.current = trigger;
      setOpen((current) => !current);
    }
  });

  useEffect(() => {
    if (portalMobileTrigger) setMobilePortalReady(true);
  }, [portalMobileTrigger]);

  useEffect(() => {
    onOfflineQueueStateChange?.({
      initialized: !offlineCaptureEnabled || offlineQuickAdd.initialized,
      checkFailed: offlineCaptureEnabled && offlineQuickAdd.storageError !== null,
      captureCount: offlineCaptureEnabled ? offlineQuickAdd.items.length : 0,
      needsAttentionCount: offlineCaptureEnabled
        ? offlineQuickAdd.items.filter(({ status }) => status === "needs_attention").length
        : 0,
      ...(unsyncedFileCount > 0 ? { fileCount: unsyncedFileCount } : {}),
      copyAllTitles: offlineQuickAdd.copyAll
    });
  }, [
    unsyncedFileCount,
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
        const activeLists = listPayload.lists.filter((list) => list.archivedAt === null);
        listVersionsRef.current = new Map(activeLists.map(({ id, version }) => [id, version]));
        setLists(activeLists.map(({ id, name, icon }) => ({ id, name, icon })));
        setLabels(labelPayload.labels.filter((label) => !label.archived));
      })
      .catch((metadataError: unknown) => {
        if (metadataError instanceof DOMException && metadataError.name === "AbortError") return;
        const offlineFailure = isOfflineCatalogFailure(metadataError);
        void (
          offlineCaptureEnabled ? offlineReplica.loadTaskMetadataCatalog() : Promise.resolve(null)
        )
          .catch(() => null)
          .then((catalog) => {
            const message = catalogRefreshFailureNotice({
              cached: catalog !== null,
              offline: offlineFailure,
              uncachedMessage:
                metadataError instanceof Error
                  ? metadataError.message
                  : "Quick Add details could not be loaded.",
              subject: "Lists and labels"
            });
            if (message && !controller.signal.aborted) setError(message);
          });
      })
      .finally(() => setLabelsLoading(false));
    return () => controller.abort();
  }, [mode, offline, offlineCaptureEnabled, offlineReplica]);

  // Lists and labels saved on this device keep Quick Add complete offline (ADR 0025).
  useEffect(() => {
    if (!offlineCaptureEnabled || !offlineQuickAdd.initialized) return;
    let cancelled = false;
    void offlineReplica
      .loadTaskMetadataCatalog()
      .then((catalog) => {
        if (cancelled || !catalog) return;
        const cachedLists = catalog.lists.filter((list) => !list.archivedAt);
        if (listVersionsRef.current.size === 0) {
          listVersionsRef.current = new Map(cachedLists.map(({ id, version }) => [id, version]));
        }
        setLists((current) =>
          current.length > 0
            ? current
            : cachedLists.map(({ id, name, icon }) => ({ id, name, icon }))
        );
        setLabels((current) =>
          current.length > 0
            ? current
            : catalog.globalLabels.filter((label) => !label.archived && !label.listId)
        );
        setLabelsLoading(false);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [offlineCaptureEnabled, offlineQuickAdd.initialized, offlineReplica]);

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

  /**
   * Quick Add writes the replica first, with the same fields as Planner Quick Add, whether or not
   * the device is online (LF-11). The task, its List, and its global labels commit locally and
   * synchronize in the background; attachments upload once the server acknowledges the task.
   */
  async function createReplicaQuickTask(
    value: QuickAddValue,
    attachments: TaskAttachmentDraft[]
  ): Promise<QuickAddSubmitResult> {
    const listVersion = value.listId ? listVersionsRef.current.get(value.listId) : undefined;
    // Only global labels are offered here; List labels are left out.
    const catalog: CaptureTaskCatalog = {
      labelsById: new Map(
        labels.flatMap((label) => (label.listId ? [] : [[label.id, label] as const]))
      ),
      listAvailable: () => listVersion !== undefined,
      listVersion: (listId) => listVersionsRef.current.get(listId) ?? listVersion ?? null
    };
    // An unavailable List is refused before the replica is opened.
    try {
      assertCaptureListAvailable(value.listId, catalog);
    } catch (listError) {
      if (listError instanceof CaptureListUnavailableError) setError(listError.message);
      throw listError;
    }
    // Files are saved on this device before the task exists; a refused file keeps the task text.
    await saveCaptureFiles(offlineReplica, attachments);
    const placement = placementForGroup(value.plannedDestination ?? BRAINDUMP_GROUP);
    let created: PlannerTask;
    let details: CaptureTaskResult;
    try {
      await offlineReplica.initialize();
      // The task, its List, and its global labels commit as one replica write.
      details = await captureTask(
        { replica: offlineReplica },
        {
          title: value.title,
          plannedMinutes: value.plannedMinutes,
          priority: value.priority,
          plannedDate: placement.plannedDate,
          backlogWeekStart: placement.backlogWeekStart,
          dueDate: value.dueDate,
          dueTime: value.dueDate ? value.dueTime : null,
          listId: value.listId,
          labelIds: value.labelIds
        },
        catalog
      );
    } catch (error) {
      // Nothing was written locally; the caller may still create the task on the server.
      throw new LocalTaskCreateUnavailableError(error);
    }
    created = details.task;
    setError(null);
    setAnnouncement(
      offline
        ? `Saved ${created.title} on this device, waiting to sync.`
        : `Created ${created.title}.`
    );
    const drained = offlineQuickAdd.drain().catch(() => undefined);
    void drained.then(() =>
      window.dispatchEvent(
        new CustomEvent("uredan:task-system-changed", {
          detail: { taskId: created.id }
        })
      )
    );
    let detailsFollowUp: QuickAddFollowUp | null = null;
    if (details.retry) {
      const retryDetails = retryCaptureDetails(created.title, details.retry);
      detailsFollowUp = {
        id: `quick-add-details:${created.id}`,
        message: localTaskDetailFailureMessage(created.title, details.failures),
        retry: async () => {
          await retryDetails();
          offlineQuickAdd.startDrain();
        }
      };
    }
    if (attachments.length === 0)
      return detailsFollowUp ? { followUp: detailsFollowUp } : undefined;

    const taskId = created.id;
    let pendingAttachments = [...attachments];
    const attachFiles = async () => {
      if (!offlineReplicaOwnerId) throw new Error("Attachment ownership is unavailable.");
      const result = await uploadCaptureAttachments(
        offlineReplica,
        offlineReplicaOwnerId,
        taskId,
        pendingAttachments
      );
      pendingAttachments = result.failures.map(({ draft }) => draft);
      window.dispatchEvent(
        new CustomEvent("uredan:task-system-changed", {
          detail: { taskId }
        })
      );
      if (pendingAttachments.length > 0) throw result.failures[0]!.error;
    };
    const followUp = {
      id: `quick-add-follow-up:${taskId}`,
      message: `${created.title} was created, but its attachments still need to be uploaded.`,
      retry: attachFiles
    };
    if (offline || detailsFollowUp) {
      // Attachments wait for the task to sync; a details follow-up is shown first.
      if (detailsFollowUp) {
        void drained.then(attachFiles).catch(() => {
          setFollowUps((current) =>
            current.some(({ id }) => id === followUp.id) ? current : [...current, followUp]
          );
        });
        return { followUp: detailsFollowUp };
      }
      return { followUp };
    }
    void drained.then(attachFiles).catch(() => {
      setFollowUps((current) =>
        current.some(({ id }) => id === followUp.id) ? current : [...current, followUp]
      );
      setError(followUp.message);
    });
  }

  async function createQuickTask(
    value: QuickAddValue,
    operationKeys: QuickAddOperationKeys,
    attachments: TaskAttachmentDraft[]
  ): Promise<QuickAddSubmitResult> {
    if (mode === "live" && offlineCaptureEnabled) {
      try {
        // Without a usable replica, an online Quick Add still creates the task on the server.
        return await createLocallyOrOnServer({
          createLocally: () => createReplicaQuickTask(value, attachments),
          createOnServer: () => createServerQuickTask(value, operationKeys, attachments),
          online: () => !offline && (typeof navigator === "undefined" || navigator.onLine)
        });
      } catch (replicaError) {
        // A file the device cannot keep is refused on its chip, not in the page's alert.
        if (replicaError instanceof Error && !isTaskAttachmentDraftError(replicaError)) {
          setError(replicaError.message);
        }
        throw replicaError;
      }
    }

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

    return createServerQuickTask(value, operationKeys, attachments);
  }

  async function createServerQuickTask(
    value: QuickAddValue,
    operationKeys: QuickAddOperationKeys,
    attachments: TaskAttachmentDraft[]
  ): Promise<QuickAddSubmitResult> {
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

  const mobileTrigger = (
    <Button
      data-quick-add-trigger
      data-quick-add-shortcut-ready={keyboardShortcutReady ? "true" : "false"}
      type="button"
      size="icon-lg"
      aria-label="Create a task"
      title="Create a task"
      aria-expanded={open}
      disabled={readOnly}
      className={cn(
        "fixed bottom-[var(--uredan-mobile-navigation-clearance)] right-[max(1rem,env(safe-area-inset-right))] z-30 size-12 rounded-full shadow-lg sm:hidden",
        mobileTriggerClassName
      )}
      onClick={(event) => {
        triggerRef.current = event.currentTarget;
        setOpen(true);
      }}
    >
      <PlusIcon aria-hidden="true" />
    </Button>
  );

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
        {!productShellDesktopTrigger ? (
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
        ) : null}
      </div>

      {portalMobileTrigger
        ? mobilePortalReady
          ? createPortal(mobileTrigger, document.body)
          : null
        : mobileTrigger}

      {open ? (
        <QuickAddPopup
          onOpenChange={setOpen}
          returnFocusRef={triggerRef}
          className="bottom-[var(--uredan-mobile-navigation-clearance)] md:top-16"
        >
          <QuickAddPanel
            listOptions={lists}
            labelOptions={labels}
            labelsLoading={labelsLoading}
            planningOptions={planningOptions}
            dueOptions={dueOptions}
            value={taskCreationDrafts.quickAddDraft.value}
            onDraftChange={taskCreationDrafts.setQuickAddDraft}
            operation={taskCreationDrafts.quickAddDraft.operation}
            onOperationChange={taskCreationDrafts.setQuickAddOperation}
            draftStorageError={taskCreationDrafts.storageError}
            initialFollowUps={followUps}
            onFollowUpsChange={setFollowUps}
            readOnly={readOnly}
            offline={offline}
            attachmentsSavedOnDevice={captureSavesFiles}
            onSubmit={createQuickTask}
          />
        </QuickAddPopup>
      ) : null}

      {offlineDeleteUndo ? (
        <div
          role="status"
          className="fixed inset-x-3 bottom-[var(--uredan-mobile-navigation-clearance)] z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2 text-sm shadow-lg"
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
          className="fixed inset-x-3 bottom-[var(--uredan-mobile-navigation-clearance)] z-40 mx-auto max-w-md rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950 shadow-sm"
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
