"use client";

import { errorMessage } from "@/lib/error-message";
import type { TaskPreparationIntent } from "@/lib/planner-mutations";
import type { PlannerReplicaQueuedChange } from "@/lib/planner-replica";
import { openCodexTaskHandoff } from "@/lib/codex-task-deep-link";
import { copyTaskAssistantHandoff } from "@/lib/task-assistant-handoff";
import {
  BRAINDUMP_GROUP,
  effectivePlannerTaskStatus,
  taskGroup,
  type PlannerTask,
  type TaskPriority
} from "@/lib/planner";
import {
  attachDraftsToTask,
  pendingTaskAttachmentItem,
  reconcilePendingTaskAttachments,
  removeTaskAttachment,
  restoreTaskAttachment,
  savedTaskAttachmentItem,
  storedTaskAttachmentItem,
  taskAttachmentPreview,
  type ClientTaskAttachment,
  type ClientTaskAttachmentItem
} from "@/lib/task-attachments-client";
import {
  addTaskFiles,
  attachmentRemovalsSaveLocally,
  attachmentsSaveLocally,
  departedTaskAttachments,
  queuedTaskAttachments,
  removeTaskAttachmentOnDevice,
  undoTaskAttachmentRemoval,
  type AttachmentCommandReplica,
  type QueuedTaskAttachments
} from "@/lib/task-commands/attachments";
import { splitSavesLocally, type ChecklistCommandReplica } from "@/lib/task-commands/checklist";
import { useLocalAttachmentPreviews } from "@/hooks/use-local-attachment-previews";
import { useTaskFilesOnDevice } from "@/hooks/use-task-files-on-device";
import { readTaskSystemJson, taskSystemConflictMessage } from "@/lib/task-system-request";
import {
  Button,
  buttonVariants,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  draftsFromDataTransfer,
  InlineError,
  Input,
  MarkdownEditor,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  TASK_NOTES_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
  TaskDayPicker,
  TaskDurationPicker,
  TaskListIcon,
  TaskSourceIndicator,
  TaskPriorityPicker,
  TaskStatusPicker,
  TaskWorkSessions,
  Textarea,
  taskSourceFromOrigin,
  taskSourceProviderLabel,
  type TaskAttachmentDraft,
  type TaskCompletionOrigin,
  type TaskDayOption,
  type TaskLabelOption,
  type TaskListColorToken,
  type TaskListIconName
} from "@uredan/ui";
import { useTaskThumbnailCacheRemoval } from "./task-card";
import {
  ArrowLeftIcon,
  CheckIcon,
  ClipboardCopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileIcon,
  LoaderCircleIcon,
  Link2OffIcon,
  PaperclipIcon,
  RotateCcwIcon,
  ScissorsIcon,
  Trash2Icon,
  XIcon
} from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";

import type { UpdateTaskInput } from "./planner-types";
import { GmailTaskDraftAction } from "./gmail-task-draft-action";
import { TaskAdvancedProperties } from "./task-advanced-properties";
import type {
  TaskIntegrationSourceDetachV2Intent,
  TaskIntegrationSourceDetachV2Result
} from "@/lib/task-integration-source-detach-client";
import { AzureDevOpsTaskSources, LinearTaskSources } from "./linear-task-sources";
import { LinearTaskIssueAction } from "./linear-task-issue-action";

type TaskInspectorProps = {
  task: PlannerTask;
  today: string;
  timeZone: string;
  mode: "mock" | "live";
  online: boolean;
  ownerId?: string | null;
  /** Owners outside the Azure DevOps rollout without a retained link skip its source read. */
  azureDevOpsSourcesEnabled?: boolean;
  dispatchSourceUnlink?: (
    intent: TaskIntegrationSourceDetachV2Intent
  ) => Promise<TaskIntegrationSourceDetachV2Result>;
  dayOptions: TaskDayOption[];
  dueDayOptions: TaskDayOption[];
  listOptions: Array<{
    id: string;
    name: string;
    icon: TaskListIconName | null;
    colorToken?: TaskListColorToken | null;
    customIconUrl?: string | null;
  }>;
  readOnly: boolean;
  planningDisabled?: boolean;
  planningDisabledReason?: string;
  prepareTask?: (task: PlannerTask, intent?: TaskPreparationIntent) => Promise<PlannerTask>;
  labelOptions?: readonly TaskLabelOption[];
  onSetLabels?: (
    task: PlannerTask,
    labels: readonly TaskLabelOption[],
    changedScopeListId?: string | null
  ) => Promise<PlannerTask>;
  onSuggestDuration?: () => Promise<number>;
  onSuggestLabels?: () => Promise<readonly string[]>;
  onClose: () => void;
  onUpdate: (task: PlannerTask, values: UpdateTaskInput) => Promise<void>;
  onMove: (task: PlannerTask, destination: string | null) => Promise<void>;
  onSetScheduledTime: (task: PlannerTask, plannedStartMinutes: number | null) => Promise<void>;
  onSetDue: (task: PlannerTask, dueDate: string | null, dueTime: string | null) => Promise<void>;
  onSetStatus: (task: PlannerTask, status: NonNullable<PlannerTask["status"]>) => Promise<void>;
  /**
   * Whether a Status choice for a task needs a connection now (`statusChoiceNeedsConnection`).
   * Without it, the picker needs one whenever a live page is offline.
   */
  statusChoiceNeedsConnection?: (task: PlannerTask) => boolean;
  /**
   * The task as its Status controls show it (`statusPickerTask`), for the task and its checklist
   * tasks; without it, the task's own options and Status.
   */
  statusPickerTask?: (task: PlannerTask) => PlannerTask;
  /**
   * Whether a List-label choice for a task needs a connection now (`listLabelsNeedConnection`).
   * Without it, the List's labels need one whenever the page is offline.
   */
  listLabelsNeedConnection?: (task: PlannerTask) => boolean;
  onAssignList: (task: PlannerTask, listId: string | null) => Promise<void>;
  /**
   * The tab's replica, where checklist changes and a split save while their kinds are advertised.
   * Split stays enabled offline only then.
   */
  checklistReplica?: ChecklistCommandReplica;
  /**
   * The tab's replica, where task details saves files and queues removals while the server
   * advertises `add-attachment` (ADR 0056), online or offline. Without it, attachments stay online.
   */
  attachmentReplica?: AttachmentCommandReplica;
  onAdvancedMetadataChange: (
    taskId: string,
    values: Partial<
      Pick<
        PlannerTask,
        | "version"
        | "checklistProgress"
        | "checklistItems"
        | "labels"
        | "labelIds"
        | "recurrenceStatus"
        | "recurrenceFutureDates"
        | "recurrencePreviewTemplate"
        | "reminder"
        | "attachmentPreview"
        | "workSessions"
      >
    >
  ) => void;
  onTaskCreated?: (task: PlannerTask) => void | Promise<void>;
  onSplitDuration?: (
    task: PlannerTask,
    originalPlannedMinutes: number,
    createdPlannedMinutes: number
  ) => Promise<void>;
  onOpenTask?: (task: PlannerTask) => void | Promise<void>;
  onToggleComplete: (task: PlannerTask, origin: TaskCompletionOrigin) => Promise<boolean>;
  onUnlinkCalendar: (task: PlannerTask) => Promise<void>;
  onDelete: (task: PlannerTask) => void | Promise<void>;
};

type TaskInspectorDraft = {
  title: string;
  notes: string;
  plannedMinutes: string;
  priority: TaskPriority;
  listId: string | null;
  placementGroup: string | null;
  scheduledTime: string;
  dueDate: string | null;
  dueTime: string;
};

type TaskInspectorField = keyof TaskInspectorDraft;

type TaskInspectorSaveError = {
  field: TaskInspectorField;
  message: string;
};

const PLANNED_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const SCHEDULED_TIME_AUTOSAVE_DELAY_MS = 600;
const NO_QUEUED_CHANGES: readonly PlannerReplicaQueuedChange[] = [];
const NO_QUEUED_ATTACHMENTS: QueuedTaskAttachments = { files: [], removed: new Set() };
const NO_IDS: ReadonlySet<string> = new Set();

// A native time input reports every intermediate segment state, including the empty value
// left behind by a clear that precedes a retype. Any settled, complete minute is safe to
// persist without an explicit blur, Tab, or Enter.
function autoSavableScheduledTime(value: string): boolean {
  return LOCAL_TIME_PATTERN.test(value);
}

function isPlannedDay(value: string | null): boolean {
  return PLANNED_DAY_PATTERN.test(value ?? "");
}

function taskInspectorError(error: unknown, fallback: string): string {
  return (
    taskSystemConflictMessage(error, { draftPreserved: true }) ?? errorMessage(error, fallback)
  );
}

function createDraft(task: PlannerTask): TaskInspectorDraft {
  return {
    title: task.title,
    notes: task.notes ?? "",
    plannedMinutes:
      task.plannedMinutes === undefined || task.plannedMinutes === null
        ? ""
        : String(task.plannedMinutes),
    priority: task.priority,
    listId: task.listId ?? null,
    placementGroup: taskGroup(task) === BRAINDUMP_GROUP ? null : taskGroup(task),
    scheduledTime:
      task.plannedStartMinutes == null
        ? ""
        : `${String(Math.floor(task.plannedStartMinutes / 60)).padStart(2, "0")}:${String(task.plannedStartMinutes % 60).padStart(2, "0")}`,
    dueDate: task.dueDate ?? null,
    dueTime: task.dueTime ?? ""
  };
}

function TaskInspector({
  task,
  today,
  timeZone,
  mode,
  online,
  ownerId = null,
  azureDevOpsSourcesEnabled = false,
  dispatchSourceUnlink,
  dayOptions,
  dueDayOptions,
  listOptions,
  readOnly,
  planningDisabled = false,
  planningDisabledReason,
  prepareTask,
  labelOptions,
  onSetLabels,
  onSuggestDuration,
  onSuggestLabels,
  onClose,
  onUpdate,
  onMove,
  onSetScheduledTime,
  onSetDue,
  onSetStatus,
  statusChoiceNeedsConnection,
  statusPickerTask,
  listLabelsNeedConnection,
  onAssignList,
  checklistReplica,
  attachmentReplica,
  onAdvancedMetadataChange,
  onTaskCreated,
  onSplitDuration,
  onOpenTask,
  onToggleComplete,
  onUnlinkCalendar,
  onDelete
}: TaskInspectorProps) {
  const removeCachedThumbnail = useTaskThumbnailCacheRemoval();
  const [linearSourceRevision, setLinearSourceRevision] = useState(0);
  const onLinearIssueLinked = useCallback(() => setLinearSourceRevision((value) => value + 1), []);
  const [linearEligibility, setLinearEligibility] = useState<{
    taskId: string;
    ownerId: string | null;
    value: boolean | null;
  }>({ taskId: task.id, ownerId, value: null });
  const onLinearEligibilityChange = useCallback(
    (value: boolean | null) => {
      setLinearEligibility((current) =>
        current.taskId === task.id && current.ownerId === ownerId && current.value === value
          ? current
          : { taskId: task.id, ownerId, value }
      );
    },
    [task.id, ownerId]
  );
  const hasLinearSource =
    linearEligibility.taskId === task.id && linearEligibility.ownerId === ownerId
      ? linearEligibility.value
      : null;
  // The Status its picker offers, which for a capture comes from the cached workflow.
  const statusTask = statusPickerTask ? statusPickerTask(task) : task;
  const effectiveStatus = effectivePlannerTaskStatus(statusTask);
  const fieldPrefix = useId();
  const titleId = `${fieldPrefix}-title`;
  const titleErrorId = `${titleId}-error`;
  const notesId = `${fieldPrefix}-notes`;
  const fileInputId = `${fieldPrefix}-attachments`;
  const inspectorTitleId = `${fieldPrefix}-inspector-title`;
  const [committedDraft, setCommittedDraft] = useState(() => createDraft(task));
  const committedDraftRef = useRef(committedDraft);
  const advancedMetadataChangeRef = useRef(onAdvancedMetadataChange);
  /** The task version this view holds now, which an attachment write's report must start from. */
  const taskVersionRef = useRef(task.version);
  const [draft, setDraft] = useState(() => createDraft(task));
  const [saveError, setSaveError] = useState<TaskInspectorSaveError | null>(null);
  const titleError = saveError?.field === "title" ? saveError.message : null;
  const titleSavingRef = useRef(false);
  const [titleSaving, setTitleSaving] = useState(false);
  const [completionError, setCompletionError] = useState<string | null>(null);
  const [completionPending, setCompletionPending] = useState(false);
  const completionButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const unlinkSucceededRef = useRef(false);
  const [unlinkOpen, setUnlinkOpen] = useState(false);
  const [unlinkPending, setUnlinkPending] = useState(false);
  const [unlinkError, setUnlinkError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [assistantCopyPending, setAssistantCopyPending] = useState(false);
  const [assistantCopyFeedback, setAssistantCopyFeedback] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);
  const [codexPending, setCodexPending] = useState(false);
  const [codexError, setCodexError] = useState<string | null>(null);
  const [workSessionCancelPendingId, setWorkSessionCancelPendingId] = useState<string | null>(null);
  const [workSessionError, setWorkSessionError] = useState<string | null>(null);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitCreatedMinutes, setSplitCreatedMinutes] = useState<number | null>(null);
  const [splitOriginalMinutes, setSplitOriginalMinutes] = useState<number>(
    task.plannedMinutes ?? 30
  );
  const [splitSaving, setSplitSaving] = useState(false);
  const subscribeToReplica = useCallback(
    (listener: () => void) => checklistReplica?.subscribe(listener) ?? (() => undefined),
    [checklistReplica]
  );
  /** Whether a split saves on this device (`task-commands/checklist.ts`), online or offline. */
  const splitSavesOffline = useSyncExternalStore(
    subscribeToReplica,
    () =>
      mode === "live" &&
      checklistReplica !== undefined &&
      splitSavesLocally({ replica: checklistReplica }, task.id),
    () => false
  );
  // Offline, a split that does not save on this device needs a connection. As for Status (#846),
  // Split task stays focusable and says why, and its dialog opens with its choices disabled.
  const splitNeedsConnection = !online && !splitSavesOffline;
  /** Split task's other disabled states, which no connection changes. */
  const splitUnavailable =
    readOnly || task.completed || Boolean(task.parentTaskId) || Boolean(task.origin);
  const splitReasonId = useId();
  const [splitError, setSplitError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const deletePendingRef = useRef(false);
  const [attachments, setAttachments] = useState<ClientTaskAttachmentItem[]>([]);
  const attachmentsRef = useRef<ClientTaskAttachmentItem[]>([]);
  const [attachmentsLoading, setAttachmentsLoading] = useState(mode === "live" && online);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const subscribeToAttachments = useCallback(
    (listener: () => void) => attachmentReplica?.subscribe(listener) ?? (() => undefined),
    [attachmentReplica]
  );
  /** Whether details saves files on this device and queues removals (ADR 0056). */
  const attachmentsLocal = useSyncExternalStore(
    subscribeToAttachments,
    () => mode === "live" && attachmentsSaveLocally(attachmentReplica),
    () => false
  );
  /** Whether a saved file's removal is queued too: `remove-attachment` has its own switch. */
  const removalsLocal = useSyncExternalStore(
    subscribeToAttachments,
    () => attachmentsLocal && attachmentRemovalsSaveLocally(attachmentReplica),
    () => false
  );
  const queuedChanges = useSyncExternalStore(
    subscribeToAttachments,
    () => attachmentReplica?.getSnapshot().queuedChanges ?? NO_QUEUED_CHANGES,
    () => NO_QUEUED_CHANGES
  );
  const deviceReadEnabled = mode === "live" && !online;
  /** Offline, the server's files as this device stores them, while the `attachment` kind answers. */
  const deviceFiles = useTaskFilesOnDevice(attachmentReplica, {
    enabled: deviceReadEnabled,
    taskId: task.id,
    queued: false
  });
  const deviceListed = deviceReadEnabled && deviceFiles.files !== null;
  const devicePending = deviceReadEnabled && !deviceFiles.read;
  const deviceAttachments = useMemo(
    () =>
      (deviceReadEnabled ? deviceFiles.files : null)?.map((file) =>
        storedTaskAttachmentItem(
          {
            taskId: task.id,
            taskTitle: task.title,
            taskCompleted: task.completed,
            taskTrashed: false
          },
          file
        )
      ) ?? null,
    [deviceFiles.files, deviceReadEnabled, task.completed, task.id, task.title]
  );
  /** The files details lists before the queue is folded in: offline, this device's. */
  const listedAttachments = deviceAttachments ?? attachments;
  const queuedAttachments = useMemo(
    () =>
      attachmentsLocal ? queuedTaskAttachments(queuedChanges, task.id) : NO_QUEUED_ATTACHMENTS,
    [attachmentsLocal, queuedChanges, task.id]
  );
  /**
   * Queued changes that left the queue, shown as they were until they settle: while online,
   * until the server's list loads again, so a sent file or removal never flashes in or out; and
   * a change this view is cancelling itself, until the cancel answers.
   */
  const [settlingAttachments, setSettlingAttachments] =
    useState<QueuedTaskAttachments>(NO_QUEUED_ATTACHMENTS);
  /** Changes this view is cancelling itself: a queued file's removal, or Undo of a removal. */
  const [ownCancels, setOwnCancels] = useState<ReadonlySet<string>>(NO_IDS);
  const [attachmentsReload, setAttachmentsReload] = useState(0);
  const [departureBase, setDepartureBase] = useState(queuedAttachments);
  if (departureBase !== queuedAttachments) {
    // Adjusted while rendering rather than in an effect, so a change that left the queue is never
    // committed as it now stands before it is held: not even for a frame that is never painted.
    setDepartureBase(queuedAttachments);
    const departed = departedTaskAttachments(departureBase, queuedAttachments);
    const held = departedTaskAttachments(
      departureBase,
      queuedAttachments,
      (id) => online || ownCancels.has(id)
    );
    if (held.files.length + held.removed.size > 0) {
      setSettlingAttachments({
        files: [...settlingAttachments.files, ...held.files],
        removed: new Set([...settlingAttachments.removed, ...held.removed])
      });
    }
    const sent = [...departed.files.map(({ id }) => id), ...departed.removed].filter(
      (id) => !ownCancels.has(id)
    );
    if (online && sent.length > 0) setAttachmentsReload(attachmentsReload + 1);
  }
  const [removalToUndo, setRemovalToUndo] = useState<ClientTaskAttachmentItem | null>(null);
  /** Kept apart from `attachmentError`, which the list's reload after a failed Undo clears. */
  const [undoRemovalFailed, setUndoRemovalFailed] = useState(false);
  const undoShown =
    !readOnly && removalToUndo !== null && queuedAttachments.removed.has(removalToUndo.id);
  const attachmentsHeadingRef = useRef<HTMLHeadingElement>(null);
  const addFilesButtonRef = useRef<HTMLButtonElement>(null);
  const undoRemovalButtonRef = useRef<HTMLButtonElement | null>(null);
  /** Undo had focus when it left the document, so focus fell to the page. */
  const undoLostFocusRef = useRef(false);
  const setUndoRemovalButton = useCallback((node: HTMLButtonElement | null) => {
    const previous = undoRemovalButtonRef.current;
    // React detaches the ref while the button is still in the document.
    undoLostFocusRef.current = !node && previous?.ownerDocument.activeElement === previous;
    undoRemovalButtonRef.current = node;
  }, []);
  const localPreviewIds = useMemo(
    () =>
      queuedAttachments.files
        .filter(({ contentType }) => contentType.startsWith("image/"))
        .map(({ id }) => id),
    [queuedAttachments]
  );
  const localPreviews = useLocalAttachmentPreviews(attachmentReplica, localPreviewIds);
  /** What details lists: queued files first, then the server's, without queued removals. */
  const shownAttachments = useMemo(() => {
    if (!attachmentsLocal) return listedAttachments;
    const serverIds = new Set(listedAttachments.map(({ id }) => id));
    const hidden = new Set([...queuedAttachments.removed, ...settlingAttachments.removed]);
    const queuedFiles = new Map(
      [...queuedAttachments.files, ...settlingAttachments.files].map((file) => [file.id, file])
    );
    const queuedItems: ClientTaskAttachmentItem[] = [...queuedFiles.values()]
      .filter(({ id }) => !serverIds.has(id) && !hidden.has(id))
      .map((file) => ({
        ...file,
        taskId: task.id,
        taskTitle: task.title,
        taskCompleted: task.completed,
        taskTrashed: false,
        createdAt: "",
        contentUrl: "",
        state: "queued",
        previewUrl: localPreviews.get(file.id) ?? null
      }));
    return [...queuedItems, ...listedAttachments.filter(({ id }) => !hidden.has(id))];
  }, [
    attachmentsLocal,
    listedAttachments,
    localPreviews,
    queuedAttachments,
    settlingAttachments,
    task.completed,
    task.id,
    task.title
  ]);
  const shownAttachmentsRef = useRef(shownAttachments);
  const canAttach = !readOnly && mode === "live" && !!ownerId && (online || attachmentsLocal);
  const attachmentsNoteId = `${fileInputId}-note`;
  /** Offline with this device's files listed, Add files stays focusable and says why. */
  const addNeedsConnection = deviceListed && !readOnly && !attachmentsLocal;
  /** Likewise a listed file's Remove, while removals need a connection. */
  const removeNeedsConnection = deviceListed && !readOnly && !removalsLocal;
  const selectedList = listOptions.find(({ id }) => id === draft.listId);
  const planningOptions = dayOptions.filter(
    (option) => option.value !== null || draft.placementGroup !== null
  );
  const [hasSaved, setHasSaved] = useState(false);
  const scheduledTimeSavedBeforeBlurRef = useRef(false);
  const scheduledTimeChangeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dueTimeSavedBeforeBlurRef = useRef(false);
  const dirty =
    draft.title !== committedDraft.title ||
    draft.notes !== committedDraft.notes ||
    draft.plannedMinutes !== committedDraft.plannedMinutes ||
    draft.priority !== committedDraft.priority ||
    draft.listId !== committedDraft.listId ||
    draft.placementGroup !== committedDraft.placementGroup ||
    draft.scheduledTime !== committedDraft.scheduledTime ||
    draft.dueDate !== committedDraft.dueDate ||
    draft.dueTime !== committedDraft.dueTime;

  useEffect(() => {
    advancedMetadataChangeRef.current = onAdvancedMetadataChange;
  }, [onAdvancedMetadataChange]);

  useEffect(() => {
    taskVersionRef.current = task.version;
  }, [task.version]);

  useEffect(() => {
    shownAttachmentsRef.current = shownAttachments;
  }, [shownAttachments]);

  useEffect(() => {
    if (removalToUndo) undoRemovalButtonRef.current?.focus();
  }, [removalToUndo]);

  // Undo leaves when it is used or when the removal syncs. If it had focus, focus moves to Add
  // files (or the section's heading while that is disabled) instead of falling to the page.
  useLayoutEffect(() => {
    if (undoShown || !undoLostFocusRef.current) return;
    undoLostFocusRef.current = false;
    const addFiles = addFilesButtonRef.current;
    if (addFiles && !addFiles.disabled) addFiles.focus();
    else attachmentsHeadingRef.current?.focus();
  }, [undoShown]);

  useEffect(
    () => () => {
      if (scheduledTimeChangeTimerRef.current) {
        clearTimeout(scheduledTimeChangeTimerRef.current);
      }
    },
    []
  );

  useEffect(() => {
    if (task.origin || !unlinkSucceededRef.current) return;
    unlinkSucceededRef.current = false;
    completionButtonRef.current?.focus();
  }, [task.origin]);

  /**
   * Shows the task's preview as the server chooses it. With a version adopted from this view's
   * own attachment write, the preview is also stored as the task's server state, so the task's
   * version stays current for commands that pin it, such as an issue review or a draft.
   */
  const updateAttachmentPreview = useCallback(
    (next: readonly ClientTaskAttachmentItem[], taskVersion: number | null = null) => {
      const preview = taskAttachmentPreview(next);
      advancedMetadataChangeRef.current(task.id, {
        ...(taskVersion === null ? {} : { version: taskVersion }),
        attachmentPreview: preview
          ? { id: preview.id, filename: preview.filename, contentType: preview.contentType }
          : null
      });
    },
    [task.id]
  );

  useEffect(() => {
    if (mode !== "live" || !online) {
      setAttachmentsLoading(false);
      return;
    }
    const controller = new AbortController();
    setAttachmentsLoading(true);
    setAttachmentError(null);
    void fetch(`/api/task-attachments?taskId=${encodeURIComponent(task.id)}&limit=20`, {
      cache: "no-store",
      signal: controller.signal
    })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as {
          attachments?: ClientTaskAttachment[];
          error?: string;
        } | null;
        if (!response.ok || !payload?.attachments) {
          throw new Error(payload?.error ?? "Attachments could not be loaded.");
        }
        const pending = attachmentsRef.current.filter(({ state }) => state === "uploading");
        const pendingIds = new Set(pending.map(({ id }) => id));
        const next = [
          ...pending,
          ...payload.attachments
            .filter(({ id }) => !pendingIds.has(id))
            .map(savedTaskAttachmentItem)
        ];
        attachmentsRef.current = next;
        setAttachments(next);
        updateAttachmentPreview(next);
        setSettlingAttachments(NO_QUEUED_ATTACHMENTS);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setSettlingAttachments(NO_QUEUED_ATTACHMENTS);
        setAttachmentError(errorMessage(error, "Attachments could not be loaded."));
      })
      .finally(() => setAttachmentsLoading(false));
    return () => controller.abort();
  }, [attachmentsReload, mode, online, task.id, updateAttachmentPreview]);

  function updateAttachments(
    updater: (current: readonly ClientTaskAttachmentItem[]) => ClientTaskAttachmentItem[],
    taskVersion: number | null = null
  ) {
    const next = updater(attachmentsRef.current);
    attachmentsRef.current = next;
    setAttachments(next);
    updateAttachmentPreview(next, taskVersion);
  }

  async function addAttachments(drafts: TaskAttachmentDraft[]) {
    if (!canAttach || drafts.length === 0) return;
    if (attachmentsLocal && attachmentReplica) {
      // ADR 0056: files are saved on this device and queued; image links stay online.
      const links = drafts.filter(({ kind }) => kind !== "file");
      setAttachmentError(null);
      setUndoRemovalFailed(false);
      try {
        await addTaskFiles(
          attachmentReplica,
          task.id,
          drafts,
          shownAttachmentsRef.current.length + links.length
        );
      } catch (error) {
        setAttachmentError(errorMessage(error, "The attachment could not be added. Try again."));
        return;
      }
      if (links.length === 0 || !online) return;
      drafts = links;
    }
    if (!online) return;
    const previewUrls = new Map<string, string>();
    const pendingItems = drafts.map((draft) => {
      const previewUrl =
        draft.kind === "file" && draft.file.type.startsWith("image/")
          ? URL.createObjectURL(draft.file)
          : null;
      if (previewUrl) previewUrls.set(draft.id, previewUrl);
      return pendingTaskAttachmentItem(
        {
          taskId: task.id,
          taskTitle: task.title,
          taskCompleted: task.completed,
          taskTrashed: false
        },
        draft,
        previewUrl
      );
    });
    const draftIds = drafts.map(({ id }) => id);
    updateAttachments((current) => [
      ...pendingItems,
      ...current.filter(({ id }) => !draftIds.includes(id))
    ]);
    setAttachmentError(null);
    try {
      const result = await attachDraftsToTask(ownerId, task.id, drafts);
      updateAttachments(
        (current) => reconcilePendingTaskAttachments(current, draftIds, result.attachments),
        result.adoptTaskVersion(taskVersionRef.current)
      );
      if (result.attachments.length > 0) setHasSaved(true);
      if (result.failures.length > 0) {
        const plural = result.failures.length === 1 ? "attachment" : "attachments";
        setAttachmentError(
          `${result.failures.length} ${plural} could not be added. Choose the failed files and try again.`
        );
      }
    } catch (error) {
      updateAttachments((current) =>
        current.filter(({ id, state }) => state !== "uploading" || !draftIds.includes(id))
      );
      setAttachmentError(errorMessage(error, "The attachment could not be added. Try again."));
    } finally {
      for (const previewUrl of previewUrls.values()) URL.revokeObjectURL(previewUrl);
    }
  }

  function clipboardAttachmentDrafts(event: ClipboardEvent<HTMLElement>): TaskAttachmentDraft[] {
    const files = Array.from(event.clipboardData.files);
    if (files.length > 0) {
      return files.map((file) => ({
        id: globalThis.crypto.randomUUID(),
        kind: "file" as const,
        file,
        previewUrl: null
      }));
    }
    const text = event.clipboardData.getData("text/plain").trim();
    if (!text || /\s/.test(text)) return [];
    try {
      const url = new URL(text);
      return url.protocol === "https:" && !url.username && !url.password
        ? [{ id: globalThis.crypto.randomUUID(), kind: "image_url", url: url.toString() }]
        : [];
    } catch {
      return [];
    }
  }

  function handleAttachmentPaste(event: ClipboardEvent<HTMLElement>) {
    if (!canAttach) return;
    const drafts = clipboardAttachmentDrafts(event);
    // Offline, an image link stays text: the server fetches it when online (ADR 0056, A3).
    if (drafts.length === 0 || (!online && drafts.every(({ kind }) => kind !== "file"))) return;
    event.preventDefault();
    void addAttachments(drafts);
  }

  function handleAttachmentDrop(event: DragEvent<HTMLElement>) {
    if (!canAttach) return;
    const drafts = draftsFromDataTransfer(event.dataTransfer);
    if (drafts.length === 0 || (!online && drafts.every(({ kind }) => kind !== "file"))) return;
    event.preventDefault();
    const input = event.currentTarget;
    void addAttachments(drafts);
    requestAnimationFrame(() => input.focus());
  }

  function allowAttachmentDrop(event: DragEvent<HTMLElement>) {
    if (
      !canAttach ||
      !Array.from(event.dataTransfer.types).some((type) =>
        ["Files", "text/uri-list"].includes(type)
      )
    ) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  async function removeAttachment(attachment: ClientTaskAttachmentItem) {
    if (readOnly) return;
    const queued = attachment.state === "queued";
    if (attachmentReplica && (queued ? attachmentsLocal : removalsLocal)) {
      if (attachment.state === "uploading") return;
      // ADR 0056, "Removal": a queued file is cancelled; a saved one's removal is queued.
      setAttachmentError(null);
      setUndoRemovalFailed(false);
      if (queued) setOwnCancels((current) => new Set(current).add(attachment.id));
      try {
        const outcome = await removeTaskAttachmentOnDevice(
          attachmentReplica,
          task.id,
          attachment.id,
          queued
        );
        if (queued) settleOwnCancel(attachment.id, outcome === "cancelled");
        if (outcome === "queued" && !queued) setRemovalToUndo(attachment);
      } catch (error) {
        if (queued) settleOwnCancel(attachment.id, false);
        setAttachmentError(errorMessage(error, "The attachment could not be removed. Try again."));
      }
      return;
    }
    if (attachment.state !== "saved") return;
    const priorIndex = attachmentsRef.current.findIndex(({ id }) => id === attachment.id);
    updateAttachments((current) => current.filter(({ id }) => id !== attachment.id));
    setAttachmentError(null);
    try {
      const adoptTaskVersion = await removeTaskAttachment(attachment.id);
      // The removal already showed the next preview; store it with the version it left.
      const taskVersion = adoptTaskVersion(taskVersionRef.current);
      if (taskVersion !== null) updateAttachmentPreview(attachmentsRef.current, taskVersion);
      removeCachedThumbnail(attachment.id);
      setHasSaved(true);
    } catch (error) {
      updateAttachments((current) => restoreTaskAttachment(current, attachment, priorIndex));
      setAttachmentError(errorMessage(error, "The attachment could not be removed. Try again."));
    }
  }

  async function undoAttachmentRemoval() {
    const removal = removalToUndo;
    if (!removal || !attachmentReplica) return;
    setRemovalToUndo(null);
    setUndoRemovalFailed(false);
    setOwnCancels((current) => new Set(current).add(removal.id));
    const undone = await undoTaskAttachmentRemoval(attachmentReplica, task.id, removal.id).catch(
      () => false
    );
    settleOwnCancel(removal.id, undone);
    if (!undone) setUndoRemovalFailed(true);
  }

  /**
   * Ends this view's own cancel. A cancelled change shows as it now stands at once; one that could
   * not be cancelled may have reached the server meanwhile, so the server's list is loaded again
   * and the change stays as it was until then.
   */
  function settleOwnCancel(id: string, cancelled: boolean) {
    setOwnCancels((current) => new Set([...current].filter((own) => own !== id)));
    if (cancelled) {
      setSettlingAttachments((current) => ({
        files: current.files.filter((file) => file.id !== id),
        removed: new Set([...current.removed].filter((removed) => removed !== id))
      }));
    } else {
      setAttachmentsReload((value) => value + 1);
    }
  }

  function clearFieldError(field: TaskInspectorField) {
    setSaveError((current) => (current?.field === field ? null : current));
  }

  async function cancelWorkSession(session: NonNullable<PlannerTask["workSessions"]>[number]) {
    if (readOnly || workSessionCancelPendingId) return;
    setWorkSessionCancelPendingId(session.id);
    setWorkSessionError(null);
    try {
      const result =
        mode === "mock"
          ? {
              session: {
                ...session,
                status: "cancelled" as const,
                version: session.version + 1,
                updatedAt: new Date().toISOString(),
                finishedAt: new Date().toISOString()
              },
              taskVersion: (task.version ?? 0) + 1
            }
          : await readTaskSystemJson<{
              session: NonNullable<PlannerTask["workSessions"]>[number];
              taskVersion: number;
            }>(
              await fetch(
                `/api/task-system/tasks/${encodeURIComponent(task.id)}/work-sessions/${encodeURIComponent(session.id)}`,
                {
                  method: "PATCH",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    idempotencyKey: crypto.randomUUID(),
                    expectedVersion: session.version,
                    status: "cancelled"
                  })
                }
              ),
              "The work session could not be cancelled."
            );
      const workSessions = (task.workSessions ?? []).map((candidate) =>
        candidate.id === session.id ? result.session : candidate
      );
      advancedMetadataChangeRef.current(task.id, {
        version: result.taskVersion,
        workSessions
      });
      setHasSaved(true);
    } catch (error) {
      setWorkSessionError(
        taskSystemConflictMessage(error) ??
          errorMessage(error, "The work session could not be cancelled. Try again.")
      );
    } finally {
      setWorkSessionCancelPendingId(null);
    }
  }

  function beginSave(field: TaskInspectorField) {
    clearFieldError(field);
    setHasSaved(false);
  }

  async function saveUpdate(
    field: TaskInspectorField,
    values: UpdateTaskInput,
    commit: (current: TaskInspectorDraft) => TaskInspectorDraft
  ): Promise<boolean> {
    if (readOnly) return false;

    beginSave(field);
    try {
      await onUpdate(task, values);
      const nextCommittedDraft = commit(committedDraftRef.current);
      committedDraftRef.current = nextCommittedDraft;
      setCommittedDraft(nextCommittedDraft);
      clearFieldError(field);
      setHasSaved(true);
      return true;
    } catch (saveFailure) {
      setSaveError({
        field,
        message: taskInspectorError(saveFailure, "The task could not be updated. Try again.")
      });
      return false;
    }
  }

  async function saveTitle(value: string) {
    if (readOnly || titleSavingRef.current) return;
    const title = value.trim();

    if (!title) {
      setSaveError({ field: "title", message: "A task needs a title." });
      setHasSaved(false);
      return;
    }

    setDraft((current) => ({ ...current, title }));
    if (title === committedDraftRef.current.title) return;

    // Focus can leave again before React renders the read-only field.
    titleSavingRef.current = true;
    setTitleSaving(true);
    try {
      await saveUpdate("title", { title }, (current): TaskInspectorDraft => ({
        ...current,
        title
      }));
    } finally {
      titleSavingRef.current = false;
      setTitleSaving(false);
    }
  }

  async function saveNotes(value: string) {
    const notes = value.trim();
    setDraft((current) => ({ ...current, notes }));
    if (notes === committedDraftRef.current.notes) return;

    await saveUpdate("notes", { notes: notes || null }, (current): TaskInspectorDraft => ({
      ...current,
      notes
    }));
  }

  async function savePlannedMinutes(value: string): Promise<boolean> {
    const trimmedValue = value.trim();
    const parsedValue = trimmedValue ? Number(trimmedValue) : null;

    if (parsedValue !== null && !Number.isFinite(parsedValue)) {
      setSaveError({
        field: "plannedMinutes",
        message: "Planned minutes must be a number between 1 and 1,440."
      });
      setHasSaved(false);
      return false;
    }

    const plannedMinutes =
      parsedValue === null ? null : Math.min(1_440, Math.max(1, Math.round(parsedValue)));
    const normalizedValue = plannedMinutes === null ? "" : String(plannedMinutes);

    setDraft((current) => ({ ...current, plannedMinutes: normalizedValue }));
    if (normalizedValue === committedDraftRef.current.plannedMinutes) return true;

    return saveUpdate("plannedMinutes", { plannedMinutes }, (current): TaskInspectorDraft => ({
      ...current,
      plannedMinutes: normalizedValue
    }));
  }

  async function savePriority(priority: TaskPriority): Promise<boolean> {
    if (priority === draft.priority && priority === committedDraftRef.current.priority) return true;

    setDraft((current) => ({ ...current, priority }));
    const saved = await saveUpdate("priority", { priority }, (current): TaskInspectorDraft => ({
      ...current,
      priority
    }));

    if (!saved) {
      setDraft((current) =>
        current.priority === priority
          ? { ...current, priority: committedDraftRef.current.priority }
          : current
      );
    }
    return saved;
  }

  async function moveTask(destination: string | null) {
    if (readOnly || destination === committedDraftRef.current.placementGroup) return;

    const previousDestination = committedDraftRef.current.placementGroup;
    setDraft((current) => ({ ...current, placementGroup: destination }));
    beginSave("placementGroup");

    try {
      await onMove(task, destination);
      const scheduledTime = isPlannedDay(destination)
        ? committedDraftRef.current.scheduledTime
        : "";
      const nextCommittedDraft = {
        ...committedDraftRef.current,
        placementGroup: destination,
        scheduledTime
      };
      committedDraftRef.current = nextCommittedDraft;
      setCommittedDraft(nextCommittedDraft);
      setDraft((current) => ({ ...current, scheduledTime }));
      clearFieldError("placementGroup");
      setHasSaved(true);
    } catch (moveFailure) {
      setDraft((current) =>
        current.placementGroup === destination
          ? { ...current, placementGroup: previousDestination }
          : current
      );
      throw moveFailure;
    }
  }

  async function saveScheduledTime(value: string): Promise<void> {
    if (readOnly || !isPlannedDay(draft.placementGroup)) return;
    if (value && !LOCAL_TIME_PATTERN.test(value)) {
      setSaveError({
        field: "scheduledTime",
        message: "Scheduled time must use a valid 24-hour time."
      });
      return;
    }
    const [hours = 0, minutes = 0] = value.split(":").map(Number);
    const plannedStartMinutes = value ? hours * 60 + minutes : null;
    if (value === committedDraftRef.current.scheduledTime) return;

    beginSave("scheduledTime");
    try {
      await onSetScheduledTime(task, plannedStartMinutes);
      const nextCommittedDraft = { ...committedDraftRef.current, scheduledTime: value };
      committedDraftRef.current = nextCommittedDraft;
      setCommittedDraft(nextCommittedDraft);
      clearFieldError("scheduledTime");
      setHasSaved(true);
    } catch (scheduledTimeFailure) {
      setSaveError({
        field: "scheduledTime",
        message: taskInspectorError(
          scheduledTimeFailure,
          "The scheduled time could not be changed. Try again."
        )
      });
      throw scheduledTimeFailure;
    }
  }

  async function assignList(listId: string | null) {
    if (readOnly || listId === committedDraftRef.current.listId) return;
    const previousListId = committedDraftRef.current.listId;
    setDraft((current) => ({ ...current, listId }));
    beginSave("listId");

    try {
      await onAssignList(task, listId);
      const nextCommittedDraft = { ...committedDraftRef.current, listId };
      committedDraftRef.current = nextCommittedDraft;
      setCommittedDraft(nextCommittedDraft);
      clearFieldError("listId");
      setHasSaved(true);
    } catch (assignFailure) {
      setDraft((current) =>
        current.listId === listId ? { ...current, listId: previousListId } : current
      );
      setSaveError({
        field: "listId",
        message: taskInspectorError(assignFailure, "The task List could not be changed. Try again.")
      });
      throw assignFailure;
    }
  }

  async function saveDue(dueDate: string | null, dueTime: string | null): Promise<void> {
    if (readOnly) return;
    const normalizedTime = dueDate ? dueTime : null;
    if (
      dueDate === committedDraftRef.current.dueDate &&
      (normalizedTime ?? "") === committedDraftRef.current.dueTime
    ) {
      return;
    }

    beginSave("dueDate");
    try {
      await onSetDue(task, dueDate, normalizedTime);
      const nextCommittedDraft = {
        ...committedDraftRef.current,
        dueDate,
        dueTime: normalizedTime ?? ""
      };
      committedDraftRef.current = nextCommittedDraft;
      setCommittedDraft(nextCommittedDraft);
      setDraft((current) => ({
        ...current,
        dueDate,
        dueTime: normalizedTime ?? ""
      }));
      clearFieldError("dueDate");
      clearFieldError("dueTime");
      setHasSaved(true);
    } catch (dueFailure) {
      setDraft((current) => ({
        ...current,
        dueDate: committedDraftRef.current.dueDate,
        dueTime: committedDraftRef.current.dueTime
      }));
      setSaveError({
        field: "dueDate",
        message: taskInspectorError(dueFailure, "The due date could not be changed. Try again.")
      });
      throw dueFailure;
    }
  }

  async function saveDueTime(value: string): Promise<void> {
    if (!draft.dueDate) return;
    if (value && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
      setSaveError({
        field: "dueTime",
        message: "Due time must use a valid 24-hour time."
      });
      return;
    }
    await saveDue(draft.dueDate, value || null);
  }

  async function moveToTrash(): Promise<void> {
    if (readOnly || deletePendingRef.current) return;

    setDeleteError(null);
    deletePendingRef.current = true;
    try {
      await onDelete(task);
    } catch (deleteFailure) {
      setDeleteError(
        taskInspectorError(deleteFailure, "The task could not be moved to Trash. Try again.")
      );
    } finally {
      deletePendingRef.current = false;
    }
  }

  async function submitDurationSplit(): Promise<void> {
    if (!onSplitDuration || splitCreatedMinutes === null || splitSaving || splitNeedsConnection) {
      return;
    }
    setSplitSaving(true);
    setSplitError(null);
    try {
      await onSplitDuration(task, splitOriginalMinutes, splitCreatedMinutes);
      setSplitOpen(false);
    } catch (error) {
      setSplitError(taskInspectorError(error, "The task could not be split. Try again."));
    } finally {
      setSplitSaving(false);
    }
  }

  async function unlinkCalendarOrigin(): Promise<void> {
    if (readOnly || !online || unlinkPending || !task.origin) return;
    setUnlinkError(null);
    setUnlinkPending(true);
    unlinkSucceededRef.current = true;
    try {
      await onUnlinkCalendar(task);
      setUnlinkOpen(false);
      setHasSaved(true);
    } catch (unlinkFailure) {
      unlinkSucceededRef.current = false;
      setUnlinkError(
        taskInspectorError(
          unlinkFailure,
          `The task could not be unlinked from ${
            task.origin.kind === "github"
              ? "GitHub"
              : task.origin.kind === "gmail"
                ? "Gmail"
                : "Google Calendar"
          }. Try again.`
        )
      );
    } finally {
      setUnlinkPending(false);
    }
  }

  async function toggleCompletion(event: MouseEvent<HTMLButtonElement>): Promise<void> {
    if (readOnly || completionPending) return;

    const bounds = event.currentTarget.getBoundingClientRect();
    const completing = !task.completed;
    setCompletionError(null);
    setCompletionPending(true);
    try {
      const changed = await onToggleComplete(task, {
        x: bounds.left + bounds.width / 2,
        y: bounds.top + bounds.height / 2
      });
      if (!changed) {
        setCompletionError(
          `The task could not be ${completing ? "completed" : "reopened"}. Try again.`
        );
      }
    } catch (completionFailure) {
      setCompletionError(
        taskInspectorError(
          completionFailure,
          `The task could not be ${completing ? "completed" : "reopened"}. Try again.`
        )
      );
    } finally {
      setCompletionPending(false);
    }
  }

  function blurOnEnter(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.blur();
    }
  }

  function handleDueTimeKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Tab") {
      dueTimeSavedBeforeBlurRef.current = true;
      void saveDueTime(event.currentTarget.value).catch(() => undefined);
      return;
    }
    blurOnEnter(event);
  }

  function handleScheduledTimeKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setDraft((current) => ({
        ...current,
        scheduledTime: committedDraftRef.current.scheduledTime
      }));
      clearFieldError("scheduledTime");
      setHasSaved(false);
      return;
    }
    if (event.key === "Tab") {
      if (scheduledTimeChangeTimerRef.current) {
        clearTimeout(scheduledTimeChangeTimerRef.current);
        scheduledTimeChangeTimerRef.current = null;
      }
      scheduledTimeSavedBeforeBlurRef.current = true;
      void saveScheduledTime(event.currentTarget.value).catch(() => undefined);
      return;
    }
    blurOnEnter(event);
  }

  function handleTitleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (titleSavingRef.current) return;
      setDraft((current) => ({
        ...current,
        title: committedDraftRef.current.title
      }));
      clearFieldError("title");
      setHasSaved(false);
      return;
    }

    blurOnEnter(event);
  }

  async function openInCodex() {
    if (codexPending) return;
    setCodexPending(true);
    setCodexError(null);
    setAssistantCopyFeedback(null);
    try {
      await openCodexTaskHandoff(task);
    } catch {
      setCodexError("The task could not be opened in Codex. Try again.");
    } finally {
      setCodexPending(false);
    }
  }

  async function copyForAssistant() {
    if (assistantCopyPending) return;
    setAssistantCopyPending(true);
    setAssistantCopyFeedback(null);
    setCodexError(null);
    try {
      await copyTaskAssistantHandoff(task);
      setAssistantCopyFeedback({ kind: "success", message: "Assistant handoff copied." });
    } catch {
      setAssistantCopyFeedback({
        kind: "error",
        message: "The assistant handoff could not be copied. Try again."
      });
    } finally {
      setAssistantCopyPending(false);
    }
  }

  const status = readOnly
    ? "Read only"
    : completionPending
      ? task.completed
        ? "Reopening task…"
        : "Completing task…"
      : completionError
        ? "Task not changed"
        : deleteError
          ? "Task not moved"
          : saveError
            ? "Changes not saved"
            : titleSaving
              ? "Saving title…"
              : dirty
                ? "Unsaved changes"
                : hasSaved
                  ? "Saved"
                  : "Changes save automatically";

  return (
    <aside
      data-task-inspector
      aria-labelledby={inspectorTitleId}
      className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-background"
    >
      <div className="border-b border-border">
        <header className="flex min-h-16 items-center justify-between gap-3 px-4 py-3">
          <h2 id={inspectorTitleId} className="text-sm font-semibold">
            Task details
          </h2>
          <div className="flex items-center gap-1">
            <Button
              data-task-inspector-copy-assistant
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Copy for assistant"
              aria-busy={assistantCopyPending || undefined}
              disabled={assistantCopyPending}
              onClick={() => void copyForAssistant()}
            >
              {assistantCopyPending ? (
                <LoaderCircleIcon
                  className="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : (
                <ClipboardCopyIcon aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {assistantCopyPending ? "Preparing…" : "Copy for assistant"}
              </span>
            </Button>
            <Button
              data-task-inspector-open-codex
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Open in Codex"
              aria-busy={codexPending || undefined}
              disabled={codexPending}
              onClick={() => void openInCodex()}
            >
              {codexPending ? (
                <LoaderCircleIcon
                  className="animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              ) : (
                <ExternalLinkIcon aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {codexPending ? "Preparing…" : "Open in Codex"}
              </span>
            </Button>
            <Button
              data-task-inspector-close
              ref={closeButtonRef}
              type="button"
              size="sm"
              variant="ghost"
              onClick={onClose}
            >
              <ArrowLeftIcon className="md:hidden" aria-hidden="true" />
              <XIcon className="hidden md:block" aria-hidden="true" />
              <span className="md:hidden">Back</span>
              <span className="hidden md:inline">Close</span>
            </Button>
          </div>
        </header>
        {assistantCopyFeedback?.kind === "success" ? (
          <p className="px-4 pb-3 text-xs text-muted-foreground" role="status">
            {assistantCopyFeedback.message}
          </p>
        ) : null}
        {assistantCopyFeedback?.kind === "error" ? (
          <div className="px-4 pb-3">
            <InlineError className="text-xs">{assistantCopyFeedback.message}</InlineError>
          </div>
        ) : null}
        {codexError ? (
          <div className="px-4 pb-3">
            <InlineError className="text-xs">{codexError}</InlineError>
          </div>
        ) : null}
      </div>

      <div
        data-task-inspector-scroll
        className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4"
      >
        <div className="space-y-2">
          <label htmlFor={titleId} className="text-sm font-medium">
            Task
          </label>
          <Textarea
            id={titleId}
            rows={2}
            value={draft.title}
            maxLength={TASK_TITLE_MAX_LENGTH}
            disabled={readOnly}
            readOnly={titleSaving}
            aria-busy={titleSaving || undefined}
            aria-describedby={titleError ? titleErrorId : undefined}
            className="min-h-20 whitespace-pre-wrap break-words"
            aria-invalid={!draft.title.trim() || undefined}
            onChange={(event) => {
              const title = event.currentTarget.value;
              setDraft((current) => ({ ...current, title }));
              clearFieldError("title");
              setHasSaved(false);
            }}
            onBlur={(event) => void saveTitle(event.currentTarget.value)}
            onKeyDown={handleTitleKeyDown}
            onPaste={handleAttachmentPaste}
            onDragOver={allowAttachmentDrop}
            onDrop={handleAttachmentDrop}
          />
          {titleError ? (
            <InlineError id={titleErrorId}>
              {titleError}
              {draft.title.trim() ? " Press Enter or leave the field to retry." : null}
            </InlineError>
          ) : null}
        </div>

        <div className="space-y-2">
          <label htmlFor={notesId} className="text-sm font-medium">
            Notes <span className="font-normal text-muted-foreground">optional</span>
          </label>
          <MarkdownEditor
            id={notesId}
            value={draft.notes}
            maxLength={TASK_NOTES_MAX_LENGTH}
            disabled={readOnly}
            onValueChange={(notes) => {
              setDraft((current) => ({ ...current, notes }));
              clearFieldError("notes");
              setHasSaved(false);
            }}
            onBlur={(notes) => void saveNotes(notes)}
            onPaste={handleAttachmentPaste}
            onDragOver={allowAttachmentDrop}
            onDrop={handleAttachmentDrop}
          />
        </div>

        <section aria-labelledby={`${fileInputId}-heading`} className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3
                ref={attachmentsHeadingRef}
                id={`${fileInputId}-heading`}
                tabIndex={-1}
                className="text-sm font-medium outline-none"
              >
                Attachments
              </h3>
              <p className="text-xs leading-5 text-muted-foreground">
                Paste a file or an image URL into the task or notes field, or choose files.
              </p>
            </div>
            <input
              ref={fileInputRef}
              id={fileInputId}
              type="file"
              multiple
              tabIndex={-1}
              className="sr-only"
              disabled={!canAttach}
              aria-label="Choose files to attach"
              onChange={(event) => {
                const drafts = Array.from(event.currentTarget.files ?? []).map((file) => ({
                  id: globalThis.crypto.randomUUID(),
                  kind: "file" as const,
                  file,
                  previewUrl: null
                }));
                event.currentTarget.value = "";
                void addAttachments(drafts);
              }}
            />
            <Button
              ref={addFilesButtonRef}
              type="button"
              size="sm"
              variant="outline"
              disabled={!canAttach}
              {...(addNeedsConnection
                ? { focusableWhenDisabled: true, "aria-describedby": attachmentsNoteId }
                : null)}
              className="shrink-0"
              onClick={() => fileInputRef.current?.click()}
            >
              <PaperclipIcon aria-hidden="true" />
              Add files
            </Button>
          </div>

          {(attachmentsLoading || devicePending) && shownAttachments.length === 0 ? (
            <p role="status" className="text-xs text-muted-foreground">
              Loading attachments…
            </p>
          ) : shownAttachments.length === 0 ? (
            <p className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
              No attachments yet.
            </p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {shownAttachments.map((attachment) => {
                const saved = attachment.state === "saved";
                const previewUrl = saved ? attachment.contentUrl : attachment.previewUrl;
                return (
                  <li
                    key={attachment.id}
                    data-attachment-state={attachment.state}
                    className="group relative min-w-0 overflow-hidden rounded-lg border border-border bg-muted/40"
                  >
                    {attachment.contentType.startsWith("image/") && previewUrl ? (
                      saved ? (
                        <a href={attachment.contentUrl} target="_blank" rel="noreferrer">
                          <img
                            src={previewUrl}
                            alt={attachment.filename}
                            className="aspect-video w-full object-cover"
                          />
                        </a>
                      ) : (
                        <img
                          src={previewUrl}
                          alt=""
                          className="aspect-video w-full object-cover opacity-70"
                        />
                      )
                    ) : saved ? (
                      <a
                        href={`${attachment.contentUrl}?download=1`}
                        className="flex aspect-video items-center justify-center bg-muted text-muted-foreground"
                      >
                        <FileIcon className="size-8" aria-hidden="true" />
                        <span className="sr-only">Download {attachment.filename}</span>
                      </a>
                    ) : (
                      <div className="flex aspect-video items-center justify-center bg-muted text-muted-foreground">
                        <FileIcon className="size-8" aria-hidden="true" />
                      </div>
                    )}
                    <div className="flex min-w-0 items-center gap-1 p-2">
                      <span className="min-w-0 flex-1 truncate text-xs" title={attachment.filename}>
                        {attachment.filename}
                      </span>
                      {attachment.state === "stored" ? (
                        // Offline (ADR 0056): the content needs a connection, and so does removal
                        // while it is not queued. Both stay focusable and say why.
                        <>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            disabled
                            focusableWhenDisabled
                            aria-label={`Download ${attachment.filename}`}
                            aria-describedby={`${fileInputId}-${attachment.id}-offline`}
                          >
                            <DownloadIcon aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            disabled={readOnly || removeNeedsConnection}
                            {...(removeNeedsConnection
                              ? {
                                  focusableWhenDisabled: true,
                                  "aria-describedby": attachmentsNoteId
                                }
                              : null)}
                            aria-label={`Remove ${attachment.filename}`}
                            onClick={() => void removeAttachment(attachment)}
                            className="text-error-foreground"
                          >
                            <XIcon aria-hidden="true" />
                          </Button>
                        </>
                      ) : saved ? (
                        <>
                          <Button
                            render={<a href={`${attachment.contentUrl}?download=1`} />}
                            size="icon-xs"
                            variant="ghost"
                            aria-label={`Download ${attachment.filename}`}
                          >
                            <DownloadIcon aria-hidden="true" />
                          </Button>
                          <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            disabled={readOnly}
                            aria-label={`Remove ${attachment.filename}`}
                            onClick={() => void removeAttachment(attachment)}
                            className="text-error-foreground"
                          >
                            <XIcon aria-hidden="true" />
                          </Button>
                        </>
                      ) : (
                        <>
                          {attachment.state === "queued" && !online ? (
                            <span className="shrink-0 text-xs text-muted-foreground">
                              Uploads when online
                            </span>
                          ) : (
                            <span
                              role="status"
                              className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
                            >
                              <LoaderCircleIcon
                                className="size-3.5 animate-spin motion-reduce:animate-none"
                                aria-hidden="true"
                              />
                              Uploading
                            </span>
                          )}
                          {attachment.state === "queued" && !readOnly ? (
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              aria-label={`Remove ${attachment.filename}`}
                              onClick={() => void removeAttachment(attachment)}
                              className="text-error-foreground"
                            >
                              <XIcon aria-hidden="true" />
                            </Button>
                          ) : null}
                        </>
                      )}
                    </div>
                    {attachment.state === "stored" ? (
                      <p
                        id={`${fileInputId}-${attachment.id}-offline`}
                        className="px-2 pb-2 text-xs text-muted-foreground"
                      >
                        Available when online
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
          {undoShown ? (
            <p
              role="status"
              className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
            >
              <span className="min-w-0 truncate">Removed {removalToUndo.filename}.</span>
              <Button
                ref={setUndoRemovalButton}
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void undoAttachmentRemoval()}
              >
                Undo
              </Button>
            </p>
          ) : null}
          {!online && mode === "live" ? (
            <p
              id={deviceListed ? attachmentsNoteId : undefined}
              className="text-xs text-muted-foreground"
            >
              {!deviceListed
                ? attachmentsLocal
                  ? "Files you add upload when you're online."
                  : "Attachments are available when online."
                : !attachmentsLocal
                  ? "Adding or removing files needs a connection."
                  : removalsLocal
                    ? "Files you add upload when you're online."
                    : "Files you add upload when you're online. Removing a file needs a connection."}
            </p>
          ) : null}
          {undoRemovalFailed ? (
            <InlineError>The removal already synced, so it can't be undone.</InlineError>
          ) : null}
          {attachmentError ? <InlineError>{attachmentError}</InlineError> : null}
        </section>

        <section className="space-y-2" aria-labelledby={`${fieldPrefix}-collaborators`}>
          <span id={`${fieldPrefix}-collaborators`} className="block text-sm font-medium">
            Assignment
          </span>
          <div className="flex items-center gap-2 rounded-md border border-border px-3 py-2">
            <span className="text-sm font-medium">You</span>
            <span className="text-xs text-muted-foreground">Owner</span>
          </div>
          {task.workSessions?.length ? (
            <TaskWorkSessions
              sessions={task.workSessions}
              variant="details"
              readOnly={readOnly || (mode === "live" && !online)}
              cancelDisabledReason={
                readOnly
                  ? "Task changes are read only."
                  : mode === "live" && !online
                    ? "Reconnect to cancel this work session."
                    : undefined
              }
              cancelPendingId={workSessionCancelPendingId}
              onCancel={(session) => {
                const current = task.workSessions?.find(({ id }) => id === session.id);
                if (current) void cancelWorkSession(current);
              }}
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              No external clients are working on this task.
            </p>
          )}
          {workSessionError ? <InlineError>{workSessionError}</InlineError> : null}
        </section>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2">
            <span className="block text-sm font-medium">Status</span>
            {statusTask.statusOptions ? (
              <TaskStatusPicker
                taskTitle={task.title}
                value={effectiveStatus ?? null}
                options={statusTask.statusOptions}
                trigger="field"
                readOnly={readOnly}
                offline={
                  statusChoiceNeedsConnection
                    ? statusChoiceNeedsConnection(task)
                    : mode === "live" && !online
                }
                onSelect={(status) => onSetStatus(task, status)}
              />
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled
                className="w-full justify-start font-normal"
              >
                Status unavailable
              </Button>
            )}
          </div>
          <div className="space-y-2">
            <div className="flex min-h-8 items-center justify-between gap-2">
              <span className="block text-sm font-medium">Planned time</span>
              {task.plannedMinutes && onSplitDuration ? (
                <Dialog
                  open={splitOpen}
                  dismissible={!splitSaving}
                  onOpenChange={(open) => {
                    setSplitOpen(open);
                    if (open) {
                      setSplitCreatedMinutes(null);
                      setSplitOriginalMinutes(task.plannedMinutes ?? 30);
                    }
                    setSplitError(null);
                  }}
                >
                  <DialogTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={splitUnavailable}
                        aria-label="Split task"
                        aria-describedby={
                          splitNeedsConnection && !splitUnavailable ? splitReasonId : undefined
                        }
                        title="Split task"
                        className="text-muted-foreground"
                      />
                    }
                  >
                    <ScissorsIcon aria-hidden="true" />
                  </DialogTrigger>
                  {splitNeedsConnection && !splitUnavailable ? (
                    <span id={splitReasonId} className="sr-only">
                      Connect to the internet to split this task.
                    </span>
                  ) : null}
                  <DialogContent closeButtonDisabled={splitSaving}>
                    <DialogHeader>
                      <DialogTitle>Split task duration</DialogTitle>
                      <DialogDescription>
                        Create an adjacent task and confirm how much time stays on this one.
                        {splitNeedsConnection ? (
                          // In the description, so opening the dialog announces it.
                          <span className="mt-1 block">
                            Connect to the internet to split this task.
                          </span>
                        ) : null}
                      </DialogDescription>
                    </DialogHeader>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <span className="block text-sm font-medium">New task</span>
                        <TaskDurationPicker
                          value={splitCreatedMinutes}
                          trigger="field"
                          disabled={splitSaving || splitNeedsConnection}
                          onSelect={(minutes) => {
                            setSplitCreatedMinutes(minutes);
                            if (minutes !== null && task.plannedMinutes) {
                              setSplitOriginalMinutes(Math.max(1, task.plannedMinutes - minutes));
                            }
                          }}
                        />
                      </div>
                      <div className="space-y-2">
                        <span className="block text-sm font-medium">Keep on original</span>
                        <TaskDurationPicker
                          value={splitOriginalMinutes}
                          trigger="field"
                          disabled={splitSaving || splitNeedsConnection}
                          onSelect={(minutes) => {
                            if (minutes !== null) setSplitOriginalMinutes(minutes);
                          }}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={splitSaving || splitNeedsConnection}
                          onClick={() => setSplitOriginalMinutes(task.plannedMinutes ?? 30)}
                        >
                          Keep previous duration
                        </Button>
                      </div>
                    </div>
                    {splitError ? <InlineError>{splitError}</InlineError> : null}
                    <DialogFooter>
                      <DialogClose
                        disabled={splitSaving}
                        className={buttonVariants({ variant: "outline", className: "min-h-11" })}
                      >
                        Cancel
                      </DialogClose>
                      <Button
                        type="button"
                        className="min-h-11"
                        disabled={
                          splitSaving || splitNeedsConnection || splitCreatedMinutes === null
                        }
                        onClick={() => void submitDurationSplit()}
                      >
                        {splitSaving ? "Splitting…" : "Create split task"}
                      </Button>
                    </DialogFooter>
                  </DialogContent>
                </Dialog>
              ) : null}
            </div>
            <TaskDurationPicker
              value={draft.plannedMinutes ? Number(draft.plannedMinutes) : null}
              disabled={readOnly}
              trigger="field"
              taskTitle={task.title}
              onSuggest={onSuggestDuration}
              selectionErrorMessage="The planned time could not be changed. Try again."
              onSelect={async (plannedMinutes) => {
                const saved = await savePlannedMinutes(
                  plannedMinutes === null ? "" : String(plannedMinutes)
                );
                if (!saved) throw new Error("Planned time was not saved.");
              }}
            />
          </div>

          <div className="space-y-2">
            <span className="block text-sm font-medium">Priority</span>
            <TaskPriorityPicker
              value={draft.priority}
              disabled={readOnly}
              trigger="field"
              taskTitle={task.title}
              selectionErrorMessage="The priority could not be changed. Try again."
              onSelect={async (priority) => {
                const saved = await savePriority(priority);
                if (!saved) throw new Error("Priority was not saved.");
              }}
            />
          </div>
        </div>

        <div className="space-y-2">
          <span className="block text-sm font-medium">List</span>
          <Select
            value={draft.listId ?? "none"}
            disabled={readOnly || Boolean(task.parentTaskId)}
            onValueChange={(value) => {
              if (value) {
                void assignList(value === "none" ? null : value).catch(() => undefined);
              }
            }}
          >
            <SelectTrigger aria-label="Task List" className="w-full min-w-0">
              <SelectValue>
                {selectedList ? (
                  <span className="flex min-w-0 items-center gap-2">
                    <TaskListIcon
                      icon={selectedList.icon}
                      colorToken={selectedList.colorToken}
                      customIconUrl={selectedList.customIconUrl}
                    />
                    <span className="truncate">{selectedList.name}</span>
                  </span>
                ) : draft.listId === null ? (
                  "No list"
                ) : (
                  "Unavailable list"
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="start">
              <SelectGroup>
                <SelectLabel>List</SelectLabel>
                <SelectItem value="none">
                  <span className="flex items-center gap-2">
                    <TaskListIcon variant="none" />
                    No list
                  </span>
                </SelectItem>
                {listOptions.map((list) => (
                  <SelectItem key={list.id} value={list.id}>
                    <span className="flex items-center gap-2">
                      <TaskListIcon
                        icon={list.icon}
                        colorToken={list.colorToken}
                        customIconUrl={list.customIconUrl}
                      />
                      {list.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {task.parentTaskId ? (
            <p className="text-xs leading-5 text-muted-foreground">
              Inherited from the parent task. Change the parent List to move both together.
            </p>
          ) : null}
        </div>

        <div className="space-y-2">
          <span className="block text-sm font-medium">Plan for</span>
          <TaskDayPicker
            value={draft.placementGroup}
            options={planningOptions}
            disabled={readOnly || planningDisabled}
            triggerLabel="Change task date"
            onSelect={moveTask}
          />
          {planningDisabled && planningDisabledReason ? (
            <p className="text-xs leading-5 text-muted-foreground">{planningDisabledReason}</p>
          ) : null}
        </div>

        <div className="space-y-2">
          <label htmlFor={`${fieldPrefix}-scheduled-time`} className="block text-sm font-medium">
            Scheduled time <span className="font-normal text-muted-foreground">optional</span>
          </label>
          <Input
            id={`${fieldPrefix}-scheduled-time`}
            type="time"
            step={60}
            value={draft.scheduledTime}
            disabled={readOnly || planningDisabled || !isPlannedDay(draft.placementGroup)}
            aria-describedby={
              isPlannedDay(draft.placementGroup) ? undefined : `${fieldPrefix}-scheduled-time-help`
            }
            onChange={(event) => {
              const scheduledTime = event.currentTarget.value;
              setDraft((current) => ({ ...current, scheduledTime }));
              clearFieldError("scheduledTime");
              setHasSaved(false);
              scheduledTimeSavedBeforeBlurRef.current = false;
              if (scheduledTimeChangeTimerRef.current) {
                clearTimeout(scheduledTimeChangeTimerRef.current);
                scheduledTimeChangeTimerRef.current = null;
              }
              if (!autoSavableScheduledTime(scheduledTime)) return;
              scheduledTimeChangeTimerRef.current = setTimeout(() => {
                scheduledTimeChangeTimerRef.current = null;
                scheduledTimeSavedBeforeBlurRef.current = true;
                void saveScheduledTime(scheduledTime).catch(() => undefined);
              }, SCHEDULED_TIME_AUTOSAVE_DELAY_MS);
            }}
            onBlur={(event) => {
              if (scheduledTimeSavedBeforeBlurRef.current) {
                scheduledTimeSavedBeforeBlurRef.current = false;
                return;
              }
              if (scheduledTimeChangeTimerRef.current) {
                clearTimeout(scheduledTimeChangeTimerRef.current);
                scheduledTimeChangeTimerRef.current = null;
              }
              void saveScheduledTime(event.currentTarget.value).catch(() => undefined);
            }}
            onKeyDown={handleScheduledTimeKeyDown}
          />
          {saveError?.field === "scheduledTime" ? (
            <InlineError>{saveError.message}</InlineError>
          ) : null}
          {!isPlannedDay(draft.placementGroup) ? (
            <p
              id={`${fieldPrefix}-scheduled-time-help`}
              className="text-xs leading-5 text-muted-foreground"
            >
              Plan this task for a day to set its scheduled time.
            </p>
          ) : null}
        </div>

        <div className="space-y-2">
          <span className="block text-sm font-medium">
            Due <span className="font-normal text-muted-foreground">optional</span>
          </span>
          <TaskDayPicker
            value={draft.dueDate}
            options={dueDayOptions}
            disabled={readOnly}
            triggerLabel="Set due date"
            title="Set due date"
            customDateLabel="Choose a due date"
            selectionErrorMessage="The due date could not be changed. Try again."
            onSelect={(dueDate) => saveDue(dueDate, dueDate ? draft.dueTime || null : null)}
          />
          {draft.dueDate ? (
            <div className="space-y-2">
              <label htmlFor={`${fieldPrefix}-due-time`} className="text-xs text-muted-foreground">
                Due time
              </label>
              <Input
                id={`${fieldPrefix}-due-time`}
                type="time"
                value={draft.dueTime}
                disabled={readOnly}
                onChange={(event) => {
                  const dueTime = event.currentTarget.value;
                  setDraft((current) => ({ ...current, dueTime }));
                  clearFieldError("dueTime");
                  setHasSaved(false);
                }}
                onBlur={(event) => {
                  if (dueTimeSavedBeforeBlurRef.current) {
                    dueTimeSavedBeforeBlurRef.current = false;
                    return;
                  }
                  void saveDueTime(event.currentTarget.value).catch(() => undefined);
                }}
                onKeyDown={handleDueTimeKeyDown}
              />
            </div>
          ) : null}
        </div>

        <TaskAdvancedProperties
          task={task}
          today={today}
          timeZone={timeZone}
          mode={mode}
          readOnly={readOnly}
          online={online}
          prepareTask={prepareTask}
          list={selectedList ?? null}
          planningOptions={dayOptions}
          dueOptions={dueDayOptions}
          labelOptions={labelOptions}
          listLabelsNeedConnection={listLabelsNeedConnection}
          onSetLabels={onSetLabels}
          onSuggestLabels={onSuggestLabels}
          onTaskCreated={onTaskCreated}
          onOpenTask={onOpenTask}
          onTaskMetadataChange={onAdvancedMetadataChange}
          checklistReplica={checklistReplica}
          checklistTaskPersistence={{
            update: (child, values) => onUpdate(child, values),
            setDue: (child, dueDate) =>
              onSetDue(child, dueDate, dueDate ? (child.dueTime ?? null) : null),
            move: onMove,
            setScheduledTime: onSetScheduledTime,
            setStatus: onSetStatus,
            statusChoiceNeedsConnection,
            statusPickerTask,
            toggleLabel: async (child, label, selected) => {
              if (!onSetLabels) return;
              const currentIds = child.labelIds ?? [];
              const nextIds = selected
                ? [...new Set([...currentIds, label.id])]
                : currentIds.filter((labelId) => labelId !== label.id);
              const optionsById = new Map(
                (labelOptions ?? []).map((option) => [option.id, option])
              );
              await onSetLabels(
                child,
                nextIds.flatMap((labelId) => {
                  const option = optionsById.get(labelId);
                  if (option) return [option];
                  const index = currentIds.indexOf(labelId);
                  const name = child.labels?.[index];
                  return name ? [{ id: labelId, name, version: 1 }] : [];
                })
              );
            },
            toggleComplete: async (child, completed) => {
              if (child.completed === completed) return;
              await onToggleComplete(child, { x: 0, y: 0 });
            }
          }}
        />

        {task.version === undefined ? null : (
          <GmailTaskDraftAction
            key={task.id}
            taskId={task.id}
            taskVersion={task.version}
            suggestedSubject={committedDraft.title}
            mode={mode}
            online={online}
            readOnly={readOnly}
            retainedThreadAccountLabel={
              task.origin?.kind === "gmail" &&
              task.origin.connectionState === "connected" &&
              task.origin.sourceState === "available" &&
              task.origin.draftThreadAvailable
                ? task.origin.accountLabel
                : null
            }
          />
        )}

        {task.version === undefined ? null : (
          <LinearTaskIssueAction
            key={`${ownerId}:${task.id}`}
            taskId={task.id}
            taskVersion={task.version}
            ownerId={ownerId}
            suggestedTitle={committedDraft.title}
            taskNotes={committedDraft.notes}
            mode={mode}
            online={online}
            readOnly={readOnly}
            trashed={Boolean(task.trashed)}
            completed={Boolean(task.completed)}
            hasLinearSource={hasLinearSource}
            fallbackFocusRef={closeButtonRef}
            onLinked={onLinearIssueLinked}
          />
        )}

        <LinearTaskSources
          taskId={task.id}
          taskTitle={task.title}
          ownerId={ownerId}
          mode={mode}
          online={online}
          readOnly={readOnly || Boolean(task.trashed)}
          completionFocusTarget={completionButtonRef}
          onEligibilityChange={onLinearEligibilityChange}
          refreshRevision={linearSourceRevision}
          dispatchUnlink={dispatchSourceUnlink}
        />

        {azureDevOpsSourcesEnabled ? (
          <AzureDevOpsTaskSources
            taskId={task.id}
            taskTitle={task.title}
            ownerId={ownerId}
            mode={mode}
            online={online}
            readOnly={readOnly || Boolean(task.trashed)}
            completionFocusTarget={completionButtonRef}
            refreshRevision={linearSourceRevision}
          />
        ) : null}

        {task.origin ? (
          <section
            aria-label={`${taskSourceProviderLabel(task.origin.kind)} source`}
            className="flex min-h-11 flex-wrap items-start justify-between gap-2 border-t border-border pt-4 sm:min-h-8"
          >
            <TaskSourceIndicator
              sources={[taskSourceFromOrigin(task.origin)]}
              taskTitle={task.title}
              presentation="detail"
              className="flex-1"
            />
            <Dialog
              open={unlinkOpen}
              dismissible={!unlinkPending}
              onOpenChange={(open) => {
                setUnlinkOpen(open);
                if (!open) setUnlinkError(null);
              }}
            >
              <DialogTrigger
                render={
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={readOnly || !online}
                    className="text-muted-foreground"
                  />
                }
              >
                <Link2OffIcon aria-hidden="true" />
                Unlink
              </DialogTrigger>
              <DialogContent role="alertdialog" closeButtonDisabled={unlinkPending}>
                <DialogHeader>
                  <DialogTitle>
                    Unlink this task from {taskSourceProviderLabel(task.origin.kind)}?
                  </DialogTitle>
                  <DialogDescription>
                    {task.origin.kind === "github"
                      ? "The task and GitHub item will stay unchanged. The issue or pull request will become available for another Uredan task, and this link cannot be restored directly."
                      : task.origin.kind === "gmail"
                        ? "The task and Gmail message will stay unchanged. This removes only the retained Uredan source link, and it cannot be restored directly."
                        : "The task and Google event will stay unchanged. The event may become available again, and this link cannot be restored directly."}
                  </DialogDescription>
                </DialogHeader>
                {unlinkError ? <InlineError>{unlinkError}</InlineError> : null}
                <DialogFooter>
                  <DialogClose
                    disabled={unlinkPending}
                    className={buttonVariants({ variant: "outline", className: "min-h-11" })}
                  >
                    Keep linked
                  </DialogClose>
                  <Button
                    type="button"
                    variant="destructive"
                    className="min-h-11"
                    disabled={unlinkPending}
                    onClick={() => void unlinkCalendarOrigin()}
                  >
                    {unlinkPending
                      ? "Unlinking…"
                      : unlinkError
                        ? "Try unlinking again"
                        : "Unlink task"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </section>
        ) : null}

        {readOnly ? (
          <p className="text-sm leading-6 text-muted-foreground">
            Task changes and moving to Trash are unavailable while the planner is read-only.
          </p>
        ) : null}

        {saveError && saveError.field !== "scheduledTime" && saveError.field !== "title" ? (
          <InlineError>{saveError.message}</InlineError>
        ) : null}
        {completionError ? <InlineError>{completionError}</InlineError> : null}
        {deleteError ? <InlineError>{deleteError}</InlineError> : null}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
        <p className="mr-auto flex min-w-0 flex-1 basis-24 items-center gap-1.5 text-xs text-muted-foreground">
          <span role="status" className="truncate">
            {status}
          </span>
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            ref={completionButtonRef}
            data-task-inspector-completion
            type="button"
            size="sm"
            variant="outline"
            disabled={readOnly}
            aria-disabled={readOnly || completionPending || undefined}
            aria-busy={completionPending || undefined}
            onClick={(event) => void toggleCompletion(event)}
            className={completionPending ? "pointer-events-none opacity-50" : undefined}
          >
            {completionPending ? (
              <LoaderCircleIcon
                className="animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : task.completed ? (
              <RotateCcwIcon aria-hidden="true" />
            ) : (
              <CheckIcon aria-hidden="true" />
            )}
            {completionPending
              ? task.completed
                ? "Reopening…"
                : "Completing…"
              : task.completed
                ? "Reopen task"
                : "Complete task"}
          </Button>
          {task.parentTaskId ? null : (
            <Button
              data-task-inspector-trash
              type="button"
              size="sm"
              variant="ghost"
              disabled={readOnly || completionPending}
              onClick={() => void moveToTrash()}
              className="text-error-foreground hover:bg-error-surface hover:text-error-foreground"
            >
              <Trash2Icon aria-hidden="true" />
              Move to Trash
            </Button>
          )}
        </div>
      </footer>
    </aside>
  );
}

export { TaskInspector };
export type { TaskInspectorProps };
