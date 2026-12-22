"use client";

import {
  AUTHENTICATED_PRODUCT_IDENTITY_ID,
  ProductShellActions,
  useAuthenticatedProductShell,
  useProductShellAccount,
  useProductShellQuickAdd
} from "@/components/authenticated-product-shell";
import { TaskCard, TaskThumbnailCacheProvider } from "@/components/task-card";
import {
  BRAINDUMP_GROUP,
  DEFAULT_PLANNER_TASK_STATUSES,
  effectivePlannerTaskStatus,
  getPlannerWeekStart,
  placementForGroup,
  taskGroup,
  type EntitlementView,
  type PlannerTask
} from "@/lib/planner";
import { useActivePageRevalidation } from "@/hooks/use-active-page-revalidation";
import {
  AVAILABLE_WORK_DRAG_TYPE,
  useAvailableWork,
  type AvailableWorkDestinationInput
} from "@/hooks/use-available-work";
import { useTaskSourceUnlinkRevalidation } from "@/hooks/use-task-source-unlink-revalidation";
import { useLinearAvailableWork } from "@/hooks/use-linear-available-work";
import { useAzureDevOpsAvailableWork } from "@/hooks/use-azure-devops-available-work";
import { useLinearWorkDrag } from "@/hooks/use-linear-work-drag";
import { linearTasksDropDestination } from "@/lib/linear-work-drop-destination";
import { useLinearCaptureFeedback } from "@/hooks/use-linear-capture-feedback";
import { useWorkSourceRailFocus } from "@/hooks/use-work-source-rail-focus";
import { linearAvailableWorkPanelProps } from "@/lib/linear-available-work-panel-props";
import { azureDevOpsAvailableWorkPanelProps } from "@/lib/azure-devops-available-work-panel-props";
import { useDesktopFinePointer } from "@/hooks/use-desktop-fine-pointer";
import { useCachedStatusWorkflows } from "@/hooks/use-cached-status-workflows";
import { useLabelCacheServed } from "@/hooks/use-label-cache-served";
import { useProjectedLabels } from "@/hooks/use-projected-labels";
import { useProjectedSavedViews } from "@/hooks/use-projected-saved-views";
import { useProjectedPlannerPreferences } from "@/hooks/use-projected-planner-preferences";
import { useDeviceTrash } from "@/hooks/use-device-trash";
import { useProjectedLists, useQueuedListIds } from "@/hooks/use-projected-lists";
import { useOfflineQuickAdd } from "@/hooks/use-offline-quick-add";
import { usePlannerTabReplica } from "@/hooks/use-planner-tab-replica";
import { useTaskCreationDrafts } from "@/hooks/use-task-creation-drafts";
import {
  resolveBackgroundRefreshFocusTarget,
  type BackgroundRefreshFocusSnapshot
} from "@/lib/background-refresh-focus";
import {
  assignTaskStatus as assignCanonicalTaskStatus,
  enrichPlannerTasksWithStatuses,
  loadTaskSystemTask,
  taskSystemTaskToPlannerTask,
  transitionRecurringTask,
  type TaskSystemTaskPayload
} from "@/lib/task-system-client";
import { createAvailableWorkPlanningOptions, createDueDateOptions } from "@/lib/task-date-options";
import { attachDraftsToTask, type ClientTaskAttachment } from "@/lib/task-attachments-client";
import { openCodexTaskHandoff } from "@/lib/codex-task-deep-link";
import { copyTaskAssistantHandoff } from "@/lib/task-assistant-handoff";
import { copyTasksToClipboard } from "@/lib/task-copy";
import { sharedTaskListId, taskLabelSelectionState } from "@/lib/task-label-context";
import { sharedTaskStatusOptions, sharedTaskStatusValue } from "@/lib/task-status-context";
import { visibleTaskIds } from "@/lib/task-selection";
import { useAutomaticDurationProgress } from "@/lib/automatic-duration-progress";
import {
  openTaskContextMenuFromKeyboard,
  TASK_ARIA_KEYSHORTCUTS,
  taskKeyboardShortcutAction
} from "@/lib/task-keyboard-shortcuts";
import {
  taskInspectorHistoryTaskId,
  taskInspectorUrlHasTask,
  taskInspectorUrlTaskId
} from "@/lib/task-inspector-history";
import { assignQuickAddLabels } from "@/lib/quick-add-labels";
import {
  scheduleGithubExternalSourceUnlink,
  type ScheduledGithubExternalSourceUnlink
} from "@/lib/github-external-source-client";
import {
  recoverPlannerReplicaSession,
  type PlannerReplica,
  type PlannerReplicaTaskMetadataCatalog
} from "@/lib/planner-replica";
import {
  createPlannerMutationQueue,
  mergePlannerReplicaSnapshotTask,
  mergeReportedTaskValues
} from "@/lib/planner-mutations";
import {
  taskLibraryPageCount,
  TASK_LIBRARY_VIEWS,
  type TaskLibraryDueFilter,
  type TaskLibraryPlacementFilter,
  type TaskLibraryPriorityFilter,
  type TaskLibrarySort,
  type TaskLibraryView
} from "@/lib/task-library-views";
import {
  BraindumpPanel,
  AvailableWorkPanel,
  Button,
  Checkbox,
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  CustomIconField,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DismissibleAlphaBanner,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  GitHubIcon,
  Input,
  InlineError,
  OfflineCaptureStatus,
  Popover,
  PopoverContent,
  PopoverTrigger,
  QuickAddPanel,
  QuickAddPopup,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  TaskComposer,
  TaskActionsContextMenuContent,
  TaskActionsDropdownMenu,
  TaskDayPicker,
  TaskDetailsDialog,
  TaskDueContextMenuSubmenu,
  TaskDueDropdownMenuSubmenu,
  TaskDurationPicker,
  TaskGroupingDialog,
  LabelColorIcon,
  TaskLabelPickerPopover,
  TaskLabelContextMenuSubmenu,
  TaskLabelDropdownMenuSubmenu,
  TaskListIcon,
  TaskListContextMenuSubmenu,
  TaskListDropdownMenuSubmenu,
  TaskPlanContextMenuSubmenu,
  TaskPlanDropdownMenuSubmenu,
  TaskPriorityContextMenuSubmenu,
  TaskPriorityDropdownMenuSubmenu,
  TaskPriorityIndicator,
  TaskPriorityPicker,
  TaskRecurrencePopover,
  TaskScheduledTimePicker,
  TaskStatusContextMenu,
  TaskStatusDropdownMenu,
  TaskStatusPicker,
  TaskLibrary,
  WorkSourceTabs,
  TASK_LABEL_COLOR_NAMES,
  TASK_LABEL_COLOR_TOKENS,
  TASK_LABEL_ICON_OPTIONS,
  taskListIconOptions,
  buttonVariants,
  cn,
  notifications,
  type QuickAddFollowUp,
  type AvailableWorkItem,
  type QuickAddOperationKeys,
  type QuickAddSubmitResult,
  type QuickAddValue,
  type BraindumpCompletedStatus,
  type TaskCardTask,
  type TaskComposerOperationKeys,
  type TaskComposerSubmitOptions,
  type TaskDayOption,
  type TaskLabelColorToken,
  type TaskLabelIconName,
  type TaskLabelOption,
  type TaskLibraryActionSurface,
  type TaskLibraryNavigationPlacement,
  type TaskLibraryNavigationSection,
  type TaskListColorToken,
  type TaskListIconName,
  type TaskAttachmentDraft
} from "@uredan/ui";
import { addDays, format, parseISO } from "date-fns";
import {
  CalendarClockIcon,
  CalendarDaysIcon,
  CalendarMinusIcon,
  InboxIcon,
  LayersIcon,
  ClipboardListIcon,
  ArchiveIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  BookmarkPlusIcon,
  CheckIcon,
  CopyIcon,
  EllipsisIcon,
  EyeIcon,
  EyeOffIcon,
  FolderInputIcon,
  FlagIcon,
  IndentIncreaseIcon,
  OutdentIcon,
  PencilIcon,
  ListPlusIcon,
  ListChecksIcon,
  PaperclipIcon,
  PlusIcon,
  TagIcon,
  Trash2Icon,
  UploadIcon
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore
} from "react";
import type { SetStateAction } from "react";

import type { UpdateTaskInput } from "./planner-types";
import {
  patchTask,
  patchTimelineStart,
  reorderTaskLists,
  splitTaskDuration
} from "./planner/planner-core";
import { playTaskCompletionSound, prepareTaskCompletionSound } from "@/lib/task-completion-sound";
import { labelCustomIconUrl, resolveLabelCustomIconUrl } from "@/lib/task-label-custom-icon";
import { listCustomIconUrl, resolveListCustomIconUrl } from "@/lib/task-list-custom-icon";
import {
  allowedParentListIds,
  applyListPlacement,
  canNestListUnder,
  descendantListIds,
  effectiveParentListId,
  listHierarchyDepth,
  moveListAmongSiblings,
  orderedListsByHierarchy,
  previousSiblingId,
  siblingLists,
  walkListHierarchy
} from "@/lib/task-list-hierarchy";
import { taskListIdentityProps } from "@/lib/task-list-presentation";
import { ListLabelManager, type ListLabelManagerLabel } from "./list-label-manager";
import { TaskAdvancedProperties } from "./task-advanced-properties";
import { TaskInspector } from "./task-inspector";
import { PlannerSignOutDialog } from "./planner-sign-out-dialog";
import { useTaskClientSelection } from "./task-client/use-task-client-selection";
import {
  blurTaskInspectorFocus,
  clearTaskInspectorHistory,
  consumeTaskInspectorHistory,
  establishTaskInspectorHistory,
  openTaskInspectorHistory,
  replaceTaskInspectorHistory
} from "./task-client/task-client-inspector-history";
import {
  applyCaptureListLabels,
  assignCaptureListLabels,
  captureTask,
  duplicateDetailFailures,
  duplicateFailureDescription,
  duplicateOfflineDescription,
  duplicateTask as duplicateTaskCommand,
  duplicateTaskProjection,
  localTaskDetailFailureMessage,
  retryCaptureDetails,
  uploadCaptureAttachments,
  type DuplicateMetadataFailure,
  type LocalTaskDetailsResult
} from "@/lib/task-commands/capture";
import {
  attachmentsSaveLocally,
  saveCaptureFiles,
  unsyncedFileCounts
} from "@/lib/task-commands/attachments";
import {
  ChecklistRuleError,
  groupAsChecklistCommand,
  groupMenuState,
  groupSavesLocally,
  splitSavesLocally,
  splitTaskDurationCommand
} from "@/lib/task-commands/checklist";
import {
  addGlobalLabelToTasks,
  assignTaskList,
  assignTaskListLabelsOnline,
  assignTasksToList,
  catalogGlobalLabels,
  labelChangeScope,
  orderedLabels,
  setTaskCompletion,
  setTaskDueDate,
  setTaskGlobalLabels,
  setTaskPlannedStart,
  updateTaskFields
} from "@/lib/task-commands/fields";
import {
  placeTask,
  placementInsertionIndex,
  reorderTaskWithinDay,
  sameDayReorderPersists,
  type PlannedDayOrder
} from "@/lib/task-commands/placement";
import { TaskCommandNeedsConnectionError } from "@/lib/task-commands";
import {
  chooseTaskStatus,
  statusChoiceNeedsConnection,
  selectionStatusChanges,
  statusPickerTask,
  taskStatusRoute
} from "@/lib/task-commands/status";
import {
  assignTaskListLabels,
  captureListLabelsNeedConnection,
  listLabelsNeedConnection,
  listLabelsOutbox,
  TaskListLabelsChoiceError
} from "@/lib/task-commands/labels";
import {
  createListCommand,
  editListCommand,
  listEditsSaveOnDevice,
  moveListCommand,
  setListArchivedCommand,
  singleListMove,
  type CatalogList,
  type ListCommandResult
} from "@/lib/task-commands/catalog";
import {
  moveToTrashOnDevice,
  restoreOnDevice,
  restoreQueueable,
  withRestoreProgress
} from "@/lib/task-commands/trash";
import {
  listLaneMove,
  moveTaskInListCommand,
  organizationOrderQueueable
} from "@/lib/task-commands/organization";
import {
  savedViewEditsSaveOnDevice,
  tasksSavedViewCommand,
  type CatalogSavedView,
  type SavedViewCommandResult
} from "@/lib/task-commands/saved-view-catalog";
import {
  labelEditsSaveOnDevice,
  moveLabelCommand,
  sidebarLabelCommand,
  singleLabelMove,
  type CatalogLabel,
  type LabelCommandResult
} from "@/lib/task-commands/label-catalog";
import type { TaskCommandContext } from "@/lib/task-commands";
import { afterReplicaSync, partialBulkChangeMessage } from "./task-client/task-client-sync";
import {
  catalogRefreshFailureNotice,
  isOfflineCatalogFailure
} from "./task-client/task-client-catalog";
import {
  DEFAULT_TOMORROW_INSERTION_PREFERENCES,
  loadTomorrowInsertionPreferences,
  type TomorrowInsertionPreferences
} from "./task-client/task-client-tomorrow-preferences";
import { taskClientConflict } from "./task-client/task-client-conflict";
import { useTaskClientNotifications } from "./task-client/use-task-client-notifications";
import {
  suggestTaskDuration,
  suggestTaskGroupingTitle,
  suggestTaskLabels
} from "./task-client/task-client-suggestions";
import { useTaskLibraryNavigation } from "./tasks/use-task-library-navigation";
import { useTaskLibraryManagement } from "./tasks/use-task-library-management";
import {
  BULK_PRIORITY_OPTIONS,
  COMPLETION_FILTER_VALUE_LABELS,
  DUE_FILTER_VALUE_LABELS,
  HIDDEN_SMART_VIEWS_STORAGE_KEY,
  LabelColorOption,
  MAX_TASK_SELECTION_SIZE,
  PLACEMENT_FILTER_VALUE_LABELS,
  PRIORITY_FILTER_VALUE_LABELS,
  SMART_VIEW_ITEMS,
  SORT_VALUE_LABELS,
  TASKS_NOTIFICATION_IDS,
  TASK_LIBRARY_EDITOR_CLASS_NAME,
  TaskLibraryDateFilterControl,
  VIEW_COPY,
  applyLocalTaskProjection,
  archivedLabelFocusAfterRemoval,
  captureTaskLibraryBackgroundFocus,
  captureTaskLibraryTaskFocus,
  clientDateCriterionFromUrl,
  createMutationId,
  exactLabelVersions,
  exactListVersions,
  exactTaskVersions,
  filterMockTasks,
  focusTaskLibraryTask,
  isBraindumpProjection,
  isEditableTarget,
  isPredefinedSmartViewId,
  isTaskLabelColorToken,
  loadEveryTaskPage,
  loadTaskPageWindow,
  matchesView,
  mergeSyncedTaskIntoPage,
  mergeTaskRecord,
  mergeTasksInStableOrder,
  mergeUniqueTasks,
  parseHiddenSmartViews,
  readJson,
  reconcileTaskPageWithLocalChanges,
  removeLabelAssignmentFromTask,
  resolveListTaskScope,
  resolveLoadedTaskPageCount,
  restoreTaskLibraryBackgroundFocus,
  restoreTaskLibraryCapturedFocus,
  retainUnchangedLists,
  savedViewDefinition,
  serializeHiddenSmartViews,
  sortBraindumpProjection,
  synchronizeTaskLibraryCanonicalTask,
  taskDueLabel,
  taskLibraryGroups,
  taskLibraryQueryParameters,
  bulkListAssignmentBlockedReason,
  taskLibraryTaskChangeBlockedReason,
  taskLibraryTaskReadOnly,
  taskLibraryUrl,
  taskViewComposerConfiguration,
  urlStateFromSavedView,
  type ListUndo,
  type LoadedTaskPageWindow,
  type PredefinedSmartViewId,
  type SavedViewDefinition,
  type SavedViewFilter,
  type TaskLibraryCompletionFilter,
  type TaskLibraryDateCriterion,
  type TaskLibraryGroup,
  type TaskLibraryLabel,
  type TaskLibraryList,
  type TaskLibraryLocalChanges,
  type TaskLibraryPriority,
  type TaskLibrarySavedView,
  type TaskLibraryUrlState,
  type TaskLoadRequest,
  type TaskPagePayload,
  type TasksClientProps
} from "./tasks/task-library-core";
import {
  createCatalogLabelOverlay,
  LIST_LABEL_GONE_MESSAGE,
  listLabelGone,
  mergeLabelsById,
  replaceActiveListLabels,
  libraryLabelFromCatalog
} from "./tasks/task-library-catalog-labels";
import {
  createCatalogSavedViewOverlay,
  librarySavedViewFromCatalog
} from "./tasks/task-library-catalog-saved-views";
import {
  createCatalogListOverlay,
  libraryListFromCatalog
} from "./tasks/task-library-catalog-lists";
import { useTaskFilesView } from "./tasks/task-files-view";
import { TaskViewSortableList } from "./tasks/task-view-sortable-list";

export function listReorderTarget(
  tasks: readonly PlannerTask[],
  taskId: string,
  direction: -1 | 1
): string | null {
  const task = tasks.find((candidate) => candidate.id === taskId);
  if (!task) return null;
  const peers = tasks.filter((candidate) => candidate.completed === task.completed);
  const index = peers.findIndex((candidate) => candidate.id === taskId);
  return peers[index + direction]?.id ?? null;
}

export function reorderListTaskLane(
  tasks: readonly PlannerTask[],
  sourceId: string,
  targetId: string
): PlannerTask[] | null {
  const source = tasks.find((task) => task.id === sourceId);
  const target = tasks.find((task) => task.id === targetId);
  if (!source || !target || source.completed !== target.completed) return null;
  const lane = tasks.filter((task) => task.completed === source.completed);
  const sourceIndex = lane.findIndex((task) => task.id === sourceId);
  const targetIndex = lane.findIndex((task) => task.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return null;
  const reorderedLane = [...lane];
  const [moved] = reorderedLane.splice(sourceIndex, 1);
  if (!moved) return null;
  reorderedLane.splice(targetIndex, 0, moved);
  let nextLaneIndex = 0;
  return tasks.map((task) =>
    task.completed === source.completed ? reorderedLane[nextLaneIndex++]! : task
  );
}

/**
 * Optimistic mirror of `plannerSortKeysForListOrder` in
 * `packages/db/src/repositories/task-lists.ts`, which is the authority. It cannot be imported
 * here because `@uredan/db` is server-only; the two must be changed together.
 */
export function mirrorListOrderIntoPlannerDays(
  current: readonly PlannerTask[],
  ordered: readonly PlannerTask[]
): PlannerTask[] {
  const slotsByDate = new Map<string, number[]>();
  for (const task of current) {
    if (task.plannedDate === null) continue;
    const slots = slotsByDate.get(task.plannedDate) ?? [];
    slots.push(task.sortKey);
    slotsByDate.set(task.plannedDate, slots);
  }
  for (const slots of slotsByDate.values()) slots.sort((left, right) => left - right);
  const nextSlotByDate = new Map<string, number>();
  return ordered.map((task, index) => {
    if (task.plannedDate === null) {
      return { ...task, organizationSortKey: (index + 1) * 1024 };
    }
    const slotIndex = nextSlotByDate.get(task.plannedDate) ?? 0;
    nextSlotByDate.set(task.plannedDate, slotIndex + 1);
    return {
      ...task,
      sortKey: slotsByDate.get(task.plannedDate)?.[slotIndex] ?? task.sortKey,
      organizationSortKey: (index + 1) * 1024
    };
  });
}

/**
 * Reassign each planned day's existing sort-key slots from a visible Task-view
 * order without moving a task to another day. Tasks that are not in the visible
 * stack keep their previous relative positions among that day's slots.
 */
export function applyVisibleOrderToPlannerDays(
  canonical: readonly PlannerTask[],
  visibleOrdered: readonly PlannerTask[]
): PlannerTask[] {
  const nextById = new Map<string, PlannerTask>();
  const dates = new Set(
    visibleOrdered.flatMap((task) => (task.plannedDate ? [task.plannedDate] : []))
  );
  for (const plannedDate of dates) {
    const previous = canonical
      .filter((task) => task.plannedDate === plannedDate)
      .toSorted((left, right) => left.sortKey - right.sortKey);
    const visibleOnDay = visibleOrdered.filter((task) => task.plannedDate === plannedDate);
    const visibleIds = new Set(visibleOnDay.map((task) => task.id));
    let nextVisible = 0;
    const reordered = previous.map((task) =>
      visibleIds.has(task.id) ? (visibleOnDay[nextVisible++] ?? task) : task
    );
    const slots = previous.map((task) => task.sortKey);
    reordered.forEach((task, index) => {
      nextById.set(task.id, { ...task, sortKey: slots[index] ?? task.sortKey });
    });
  }
  return canonical.map((task) => nextById.get(task.id) ?? task);
}

export function plannerDayListsForVisibleOrder(
  canonical: readonly PlannerTask[],
  visibleOrdered: readonly PlannerTask[]
): PlannedDayOrder[] {
  const mirrored = applyVisibleOrderToPlannerDays(canonical, visibleOrdered);
  const dates = [
    ...new Set(visibleOrdered.flatMap((task) => (task.plannedDate ? [task.plannedDate] : [])))
  ];
  return dates.map((plannedDate) => ({
    plannedDate,
    backlogWeekStart: null,
    taskIds: mirrored
      .filter((task) => task.plannedDate === plannedDate)
      .toSorted((left, right) => left.sortKey - right.sortKey)
      .map((task) => task.id)
  }));
}

/** The newer of two task versions, so a view never takes an older replica version. */
export function newerVersion(
  current: Pick<PlannerTask, "version">,
  next: Pick<PlannerTask, "version">
): number | undefined {
  if (current.version === undefined) return next.version;
  if (next.version === undefined) return current.version;
  return Math.max(current.version, next.version);
}

const OFFLINE_SHELL_SERVER_MESSAGE =
  "Connect to load this view. Tasks saved on this device are still available.";
const LIST_CHANGES_OFFLINE_MESSAGE = "Connect to the internet to change Lists.";
/** The visible reasons that describe deletions while they need a connection. */
const DELETE_LIST_OFFLINE_NOTE_ID = "task-library-delete-list-offline-note";
const ARCHIVED_LABELS_OFFLINE_NOTE_ID = "archived-labels-offline-note";
const TRASH_OFFLINE_NOTE_ID = "trash-offline-note";

/** Resolves the global at call time, so a stable reference still follows a replaced `fetch`. */
const networkFetch: typeof fetch = (input, init) => fetch(input, init);

/**
 * The offline Tasks shell reads only this device (ADR 0010). Its automatic server reads fail
 * before they reach the network, as they do with no connection, so each loader keeps its
 * offline behavior and the shell sends no request even when the browser is online.
 */
const offlineShellFetch: typeof fetch = () =>
  Promise.reject(new TypeError(OFFLINE_SHELL_SERVER_MESSAGE));

const MAX_CUSTOM_ICON_BYTES = 128 * 1024;
const CUSTOM_ICON_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const CUSTOM_ICON_REJECTED_MESSAGE = "Use a PNG, JPEG, or WebP icon no larger than 128 KB.";

function customIconFileRejected(file: File): boolean {
  return !CUSTOM_ICON_TYPES.has(file.type) || file.size > MAX_CUSTOM_ICON_BYTES;
}

/**
 * The label version keys the icon URL, so a label whose payload omitted custom-icon state still
 * gets a fresh URL after an unrelated rename or recolor bumped its version.
 */
function withLabelCustomIconUrl(
  label: TaskLibraryLabel,
  previous?: TaskLibraryLabel
): TaskLibraryLabel {
  if (label.customIconUrl !== undefined) return label;
  return {
    ...label,
    customIconUrl: resolveLabelCustomIconUrl(label, previous?.customIconUrl ?? null)
  };
}

function readIconFile(file: File): Promise<{ contentBase64: string; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("The custom icon could not be read."));
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("The custom icon could not be read."));
        return;
      }
      const separator = reader.result.indexOf(",");
      if (separator < 0) {
        reject(new Error("The custom icon could not be read."));
        return;
      }
      resolve({
        contentBase64: reader.result.slice(separator + 1),
        dataUrl: reader.result
      });
    };
    reader.readAsDataURL(file);
  });
}

export function TasksClient({
  initialTasks,
  aiTaskSuggestionsEnabled = false,
  automaticDurationEnabled = true,
  workSourcesEnabled = false,
  linearWorkSourcesEnabled = false,
  azureDevOpsWorkSourcesEnabled = false,
  azureDevOpsTaskSourcesEnabled = false,
  initialView,
  initialQuery = "",
  initialPriorities = [],
  initialListIds = [],
  initialIncludeDescendants = false,
  initialPlacement = "any",
  initialDue = "any",
  initialPlannedDate = null,
  initialDueDate = null,
  initialCompletion = "any",
  initialLabelIds = [],
  initialLabelMatch = "any",
  initialSort = "default",
  initialSavedViewId,
  initialPageCount = 1,
  today,
  timeZone,
  mode,
  entitlement,
  user,
  offlineReplicaOwnerId,
  offlineReplicaSessionBinding,
  offlineRestore = false
}: TasksClientProps) {
  const router = useRouter();
  // Every server request except sign-out goes through this, so the shell sends none.
  const serverFetch = offlineRestore ? offlineShellFetch : networkFetch;
  const productShell = useAuthenticatedProductShell();
  const {
    braindumpCollapsed,
    focusBraindumpToggle,
    setBraindumpCollapsed,
    setMobileNavigationHidden
  } = productShell;
  const quickAddTriggerRef = useRef<HTMLButtonElement>(null);
  const managementTriggerRef = useRef<HTMLButtonElement | null>(null);
  const taskLibraryOverflowTriggerRef = useRef<HTMLButtonElement | null>(null);
  const restoredTaskFocusRef = useRef<string | null>(null);
  const inspectedTaskRef = useRef<PlannerTask | null>(null);
  const linearCaptureInspectorReturnFocusRef = useRef<(() => boolean) | null>(null);
  const inspectorFocusSnapshotRef = useRef<BackgroundRefreshFocusSnapshot | null>(null);
  const inspectorTriggerRef = useRef<HTMLElement | null>(null);
  const tasksRef = useRef<PlannerTask[]>([]);
  const braindumpTasksRef = useRef<PlannerTask[]>([]);
  const taskLabelMutationRevisionRef = useRef(new Map<string, number>());
  const taskStatusMutationRevisionRef = useRef(new Map<string, number>());
  const taskLabelAuthoritativeRef = useRef(
    new Map<string, { version: number; labelIds: string[]; labels: string[] }>()
  );
  const enqueueTaskLabelMutationRef = useRef(createPlannerMutationQueue());
  const taskLoadRef = useRef<TaskLoadRequest | null>(null);
  const selectAllControllerRef = useRef<AbortController | null>(null);
  const successfulTaskQueryRef = useRef<string | null>(null);
  const replicaTaskQueryRef = useRef<string | null>(null);
  const localTaskChangesRef = useRef<TaskLibraryLocalChanges | null>(null);
  const loadedTaskPageCountRef = useRef(taskLibraryPageCount(String(initialPageCount)));
  const requestedTaskPageCountRef = useRef(taskLibraryPageCount(String(initialPageCount)));
  const hydratedSavedViewIdRef = useRef<string | null>(null);
  const archivedLabelsHeadingRef = useRef<HTMLHeadingElement>(null);
  const pendingArchivedLabelFocusRef = useRef<{ labelId: string | null } | null>(null);
  const mockTasksRef = useRef([...initialTasks]);
  const mockTrashIdsRef = useRef(new Set<string>());
  const {
    activeSavedViewId,
    advancedFiltersOpen,
    changeDue,
    changeIncludeDescendants,
    changeLabelCriteria,
    changeLabels,
    changePlacement,
    changePriority,
    changeSort,
    changeStructuredFilters,
    clearFilters,
    completionFilter,
    currentUrlState,
    dueDateFilter,
    dueFilter,
    filtersOpen,
    includeDescendants,
    labelIds,
    labelMatch,
    listFilterIds,
    nextCursor,
    placementFilter,
    plannedDateFilter,
    priorityFilters,
    pushLibraryUrl,
    query,
    queryDraft,
    replaceLibraryUrl,
    resetTaskPageWindow,
    selectedView,
    setActiveSavedViewId,
    setAdvancedFiltersOpen,
    setCompletionFilter,
    setDueDateFilter,
    setDueFilter,
    setFiltersOpen,
    setIncludeDescendants,
    setLabelIds,
    setLabelMatch,
    setListFilterIds,
    setNextCursor,
    setPlacementFilter,
    setPlannedDateFilter,
    setPriorityFilters,
    setQuery,
    setQueryDraft,
    setSelectedView,
    setSort,
    sort,
    submitSearch
  } = useTaskLibraryNavigation({
    initial: {
      view: initialView,
      query: initialQuery,
      priorities: initialPriorities,
      listIds: initialListIds,
      includeDescendants: initialIncludeDescendants,
      placement: initialPlacement,
      due: initialDue,
      plannedDate: initialPlannedDate,
      dueDate: initialDueDate,
      completion: initialCompletion,
      labelIds: initialLabelIds,
      labelMatch: initialLabelMatch,
      sort: initialSort,
      savedViewId: initialSavedViewId
    },
    loadedPageCountRef: loadedTaskPageCountRef,
    mode,
    requestedPageCountRef: requestedTaskPageCountRef
  });
  const [tasks, setTasks] = useState<PlannerTask[]>(() =>
    mode === "mock"
      ? filterMockTasks(initialTasks, initialView, initialQuery, today, {
          priorities: initialPriorities,
          listIds: initialListIds,
          includeDescendants: initialIncludeDescendants,
          placement: initialPlacement,
          due: initialDue,
          plannedDate: initialPlannedDate,
          dueDate: initialDueDate,
          completion: initialCompletion,
          labelIds: initialLabelIds,
          labelMatch: initialLabelMatch,
          sort: initialSort
        })
      : initialTasks
  );
  const [braindumpTasks, setBraindumpTasks] = useState<PlannerTask[]>(() =>
    sortBraindumpProjection(
      initialTasks.filter((task) => !task.completed && isBraindumpProjection(task))
    )
  );
  const [completedBraindumpTasks, setCompletedBraindumpTasks] = useState<PlannerTask[]>(() =>
    sortBraindumpProjection(
      initialTasks.filter((task) => task.completed && isBraindumpProjection(task))
    )
  );
  const [completedBraindumpStatus, setCompletedBraindumpStatus] =
    useState<BraindumpCompletedStatus>(mode === "mock" ? "loaded" : "idle");
  const [braindumpLoading, setBraindumpLoading] = useState(mode === "live");
  const [braindumpError, setBraindumpError] = useState<string | null>(null);
  const [braindumpRefreshRevision, setBraindumpRefreshRevision] = useState(0);
  const [lists, setLists] = useState<TaskLibraryList[]>([]);
  const [labels, setLabels] = useState<TaskLibraryLabel[]>([]);
  const [listLabels, setListLabels] = useState<TaskLibraryLabel[]>([]);
  const [savedViews, setSavedViews] = useState<TaskLibrarySavedView[]>([]);
  const [total, setTotal] = useState<number | undefined>(tasks.length);
  const [listIconSaving, setListIconSaving] = useState(false);
  const [labelIconSaving, setLabelIconSaving] = useState(false);
  const [loading, setLoading] = useState(mode === "live");
  const [listsLoading, setListsLoading] = useState(mode === "live");
  const [listMetadataResolved, setListMetadataResolved] = useState(mode === "mock");
  /**
   * Set once a List catalog, fetched or saved on this device, is available. A later refetch keeps
   * List views writable instead of treating them as unresolved (ADR 0025).
   */
  const listCatalogAvailableRef = useRef(mode === "mock");
  const [metadataLoading, setMetadataLoading] = useState(mode === "live");
  const [loadingMore, setLoadingMore] = useState(false);
  /**
   * The view could not load or resolve (a missing label or saved view), so there are no results
   * to show: `TaskLibrary` shows it in their place, with Try again. A successful load clears it.
   */
  const [viewError, setViewError] = useState<string | null>(null);
  /**
   * A command's failure, or a catalog refresh notice, shown above the preserved results
   * (`commandError`). The next command clears or replaces it, as do a foreground load and a
   * change of query; the background reload a command requests leaves it. Each failure gets a new
   * `id`, so a repeated message is announced again.
   */
  const [commandError, setError] = useReducer(
    (current: { message: string; id: number } | null, message: string | null) =>
      message === null ? null : { message, id: (current?.id ?? 0) + 1 },
    null
  );
  const [taskViewLoadResolved, setTaskViewLoadResolved] = useState(mode === "mock");
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddFollowUps, setQuickAddFollowUps] = useState<QuickAddFollowUp[]>([]);
  const [signOutRecoveryOpen, setSignOutRecoveryOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutPendingCount, setSignOutPendingCount] = useState(0);
  const [signOutConflictCount, setSignOutConflictCount] = useState(0);
  const [signOutFileCount, setSignOutFileCount] = useState(0);
  const {
    labelColorOpen,
    labelColorToken,
    labelIcon,
    labelIconOpen,
    labelComposerSurface,
    labelName,
    labelRecolorToken,
    labelReiconIcon,
    labelRemovalConfirmation,
    labelRemovalIntent,
    labelRename,
    labelRenameOpen,
    labelSaving,
    labelUndo,
    listColorToken,
    listComposerSurface,
    listIcon,
    listLabelManagerError,
    listLabelManagerLoading,
    listLabelManagerOpen,
    listLabelSaving,
    listName,
    listRemovalConfirmation,
    listRemovalIntent,
    listRename,
    listRenameColorToken,
    listRenameIcon,
    listRenameOpen,
    listRenameParentId,
    listSaving,
    listUndo,
    managementError,
    permanentDeleteConfirmation,
    permanentDeleteTask,
    renameError,
    retainArchivedLabelsHeading,
    savedViewComposerOpen,
    savedViewName,
    savedViewRename,
    savedViewRenameOpen,
    savedViewSaving,
    setLabelColorOpen,
    setLabelColorToken,
    setLabelIcon,
    setLabelIconOpen,
    setLabelComposerSurface,
    setLabelName,
    setLabelRecolorToken,
    setLabelReiconIcon,
    setLabelRemovalConfirmation,
    setLabelRemovalIntent,
    setLabelRename,
    setLabelRenameOpen,
    setLabelSaving,
    setLabelUndo,
    setListColorToken,
    setListComposerSurface,
    setListIcon,
    setListLabelManagerError,
    setListLabelManagerLoading,
    setListLabelManagerOpen,
    setListLabelSaving,
    setListName,
    setListRemovalConfirmation,
    setListRemovalIntent,
    setListRename,
    setListRenameColorToken,
    setListRenameIcon,
    setListRenameOpen,
    setListRenameParentId,
    setListSaving,
    setListUndo,
    setManagementError,
    setPermanentDeleteConfirmation,
    setPermanentDeleteTask,
    setRenameError,
    setRetainArchivedLabelsHeading,
    setSavedViewComposerOpen,
    setSavedViewName,
    setSavedViewRename,
    setSavedViewRenameOpen,
    setSavedViewSaving
  } = useTaskLibraryManagement();
  const renameErrorId = useId();
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingTaskId, setPendingTaskId] = useState<string | null>(null);
  const [inspectedTask, setInspectedTaskValue] = useState<PlannerTask | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const desktopFinePointer = useDesktopFinePointer();
  const {
    activateTaskSelection,
    clearSelection: clearSelectedTaskIds,
    selectedTaskIds,
    selectionAnchorRef,
    selectionScopeRef: taskSelectionScopeRef,
    selectTaskForContextMenu,
    setSelectedTaskIds
  } = useTaskClientSelection();
  const selectedTaskOrderRef = useRef<string[] | null>(null);
  const [groupingTasks, setGroupingTasks] = useState<PlannerTask[]>([]);
  const [groupingDialogOpen, setGroupingDialogOpen] = useState(false);
  const [groupingSaving, setGroupingSaving] = useState(false);
  const [groupingError, setGroupingError] = useState<string | null>(null);
  /**
   * Tasks covered by the bulk action that is still saving. Only these tasks wait for it; every
   * other task stays fully interactive (ADR 0025).
   */
  const [batchSavingTaskIds, setBatchSavingTaskIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const batchSaving = batchSavingTaskIds.size > 0;
  const setBatchSaving = (saving: boolean) =>
    setBatchSavingTaskIds(saving ? new Set(selectedTaskIds) : new Set());
  const [selectingAllFiltered, setSelectingAllFiltered] = useState(false);
  const [completedGroupExpanded, setCompletedGroupExpanded] = useState(true);
  const [offlineDeleteUndo, setOfflineDeleteUndo] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [trashUndo, setTrashUndo] = useState<PlannerTask | null>(null);
  const pendingGithubUnlinksRef = useRef(new Map<string, ScheduledGithubExternalSourceUnlink>());
  const [workRailMode, setWorkRailMode] = useState<
    "braindump" | "github" | "linear" | "azure_devops"
  >("braindump");
  const [hiddenSmartViews, setHiddenSmartViews] = useState<Set<PredefinedSmartViewId>>(
    () => new Set()
  );
  const clearTaskSelection = useCallback(() => {
    selectAllControllerRef.current?.abort();
    selectAllControllerRef.current = null;
    setSelectingAllFiltered(false);
    selectedTaskOrderRef.current = null;
    setSelectionMode(false);
    clearSelectedTaskIds();
  }, [clearSelectedTaskIds]);

  const showTasksNotification = useTaskClientNotifications(TASKS_NOTIFICATION_IDS);

  useEffect(() => {
    try {
      setHiddenSmartViews(
        parseHiddenSmartViews(window.localStorage.getItem(HIDDEN_SMART_VIEWS_STORAGE_KEY))
      );
    } catch {
      // The default visible navigation remains available when storage is unavailable.
    }
  }, []);

  function closeManagementEditors(restoreFocus = true) {
    setListComposerSurface(null);
    setListRenameOpen(false);
    setListLabelManagerOpen(false);
    setListLabelManagerError(null);
    setLabelComposerSurface(null);
    setLabelRenameOpen(false);
    setLabelColorOpen(false);
    setLabelIconOpen(false);
    setSavedViewComposerOpen(false);
    setSavedViewRenameOpen(false);
    setRenameError(null);
    setManagementError(null);
    if (restoreFocus) {
      const trigger = managementTriggerRef.current;
      requestAnimationFrame(() => {
        if (trigger?.isConnected) trigger.focus();
      });
    }
  }

  function collapseDesktopBraindump() {
    setBraindumpCollapsed(true);
    focusBraindumpToggle();
  }

  function openManagementEditor(trigger: HTMLButtonElement, openEditor: () => void) {
    closeManagementEditors(false);
    managementTriggerRef.current = trigger;
    setManagementError(null);
    openEditor();
  }

  function handleManagementEditorKeyDown(event: ReactKeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (
      (listRenameOpen && listSaving) ||
      (labelRenameOpen && labelSaving) ||
      (savedViewRenameOpen && savedViewSaving)
    )
      return;
    closeManagementEditors();
  }
  const setInspectedTask = useCallback((value: SetStateAction<PlannerTask | null>) => {
    if (typeof value === "function") {
      setInspectedTaskValue((current) => {
        const next = value(current);
        inspectedTaskRef.current = next;
        return next;
      });
      return;
    }
    inspectedTaskRef.current = value;
    setInspectedTaskValue(value);
  }, []);
  useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);
  useEffect(() => {
    braindumpTasksRef.current = [...braindumpTasks, ...completedBraindumpTasks];
  }, [braindumpTasks, completedBraindumpTasks]);
  const readOnly = !entitlement.canWrite;
  const selectedListId = selectedView.startsWith("list:")
    ? selectedView.slice("list:".length)
    : null;
  const selectedListMetadata = selectedListId
    ? lists.find((list) => list.id === selectedListId)
    : null;
  const archivedListView = Boolean(selectedListMetadata?.archivedAt);
  const selectedListMetadataResolved =
    mode === "mock" || (listMetadataResolved && selectedListMetadata !== undefined);
  const listTaskViewReadOnly = taskLibraryTaskReadOnly(
    false,
    selectedView,
    lists,
    selectedListMetadataResolved
  );
  const taskViewReadOnly = readOnly || listTaskViewReadOnly;
  const taskSelectionMode = selectionMode && !taskViewReadOnly;
  const filters = useMemo(
    () => ({
      priorities: priorityFilters,
      listIds: listFilterIds,
      includeDescendants,
      lists: lists.map((list) => ({ id: list.id, parentListId: list.parentListId ?? null })),
      placement: placementFilter,
      due: dueFilter,
      plannedDate: plannedDateFilter,
      dueDate: dueDateFilter,
      completion: completionFilter,
      labelIds,
      labelMatch,
      sort
    }),
    [
      completionFilter,
      dueDateFilter,
      dueFilter,
      includeDescendants,
      labelIds,
      labelMatch,
      listFilterIds,
      lists,
      placementFilter,
      plannedDateFilter,
      priorityFilters,
      sort
    ]
  );
  const taskQueryIdentity = useMemo(
    () =>
      taskLibraryQueryParameters(selectedView, {
        query,
        priorities: priorityFilters,
        listIds: listFilterIds,
        includeDescendants,
        placement: placementFilter,
        due: dueFilter,
        plannedDate: plannedDateFilter,
        dueDate: dueDateFilter,
        completion: completionFilter,
        labelIds,
        labelMatch,
        sort,
        savedViewId: activeSavedViewId
      }).toString(),
    [
      activeSavedViewId,
      completionFilter,
      dueDateFilter,
      dueFilter,
      includeDescendants,
      labelIds,
      labelMatch,
      listFilterIds,
      placementFilter,
      plannedDateFilter,
      priorityFilters,
      query,
      selectedView,
      sort
    ]
  );
  // A command's failure belongs to the query it failed in. A different query is another view,
  // which the message does not outlive; the background reload a command requests keeps the
  // query, even when it brings a changed List catalog.
  const commandErrorQueryRef = useRef(taskQueryIdentity);
  useEffect(() => {
    if (commandErrorQueryRef.current === taskQueryIdentity) return;
    commandErrorQueryRef.current = taskQueryIdentity;
    queueMicrotask(() => setError(null));
  }, [taskQueryIdentity]);
  // Read when a catalog refresh fails, which may resolve after the view changed.
  const archivedViewRef = useRef(selectedView === "archived");
  useEffect(() => {
    archivedViewRef.current = selectedView === "archived";
  }, [selectedView]);
  const hasActiveFilters =
    priorityFilters.length > 0 ||
    listFilterIds.length > 0 ||
    includeDescendants ||
    placementFilter !== "any" ||
    dueFilter !== "any" ||
    plannedDateFilter !== null ||
    dueDateFilter !== null ||
    completionFilter !== "any" ||
    labelIds.length > 0 ||
    sort !== "default";
  const activeFilterCount = [
    query.trim().length > 0,
    priorityFilters.length > 0,
    listFilterIds.length > 0,
    includeDescendants,
    placementFilter !== "any",
    dueFilter !== "any",
    plannedDateFilter !== null,
    dueDateFilter !== null,
    completionFilter !== "any",
    labelIds.length > 0,
    sort !== "default"
  ].filter(Boolean).length;

  const activeLists = useMemo(
    () => orderedListsByHierarchy(lists.filter((list) => !list.archivedAt)),
    [lists]
  );
  // A capture's or copy's Retry runs after later renders, so it reads the Lists from here.
  const activeListsRef = useRef(activeLists);
  useEffect(() => {
    activeListsRef.current = activeLists;
  }, [activeLists]);
  const activeInspectedTask = useMemo(() => {
    if (!inspectedTask) return null;
    const refreshed = tasks.find((task) => task.id === inspectedTask.id);
    return refreshed ? mergeUniqueTasks([inspectedTask], [refreshed], "append")[0]! : inspectedTask;
  }, [inspectedTask, tasks]);
  const currentTasksById = useMemo(
    () =>
      new Map(
        [...tasks, ...braindumpTasks, ...completedBraindumpTasks].map((task) => [task.id, task])
      ),
    [braindumpTasks, completedBraindumpTasks, tasks]
  );
  const durationProgressTasks = useMemo(() => [...currentTasksById.values()], [currentTasksById]);
  const automaticDurationProgress = useAutomaticDurationProgress(durationProgressTasks);
  const taskDetailsOpen = Boolean(activeInspectedTask);
  useEffect(() => {
    setMobileNavigationHidden(taskDetailsOpen);
    return () => setMobileNavigationHidden(false);
  }, [setMobileNavigationHidden, taskDetailsOpen]);
  const archivedLists = useMemo(
    () =>
      lists
        .filter((list) => list.archivedAt)
        .sort((left, right) => left.name.localeCompare(right.name)),
    [lists]
  );
  const visibleArchivedLists = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return normalizedQuery
      ? archivedLists.filter((list) => list.name.toLocaleLowerCase().includes(normalizedQuery))
      : archivedLists;
  }, [archivedLists, query]);
  const activeSavedViews = useMemo(() => savedViews.filter((view) => !view.archived), [savedViews]);
  const archivedSavedViews = useMemo(
    () => savedViews.filter((view) => view.archived),
    [savedViews]
  );
  const visibleArchivedSavedViews = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return normalizedQuery
      ? archivedSavedViews.filter((view) => view.name.toLocaleLowerCase().includes(normalizedQuery))
      : archivedSavedViews;
  }, [archivedSavedViews, query]);
  const activeLabels = useMemo(() => labels.filter((label) => !label.archived), [labels]);
  const activeListLabels = useMemo(
    () => listLabels.filter((label) => !label.archived),
    [listLabels]
  );
  const allActiveLabels = useMemo(
    () => [...activeLabels, ...activeListLabels],
    [activeLabels, activeListLabels]
  );
  const allLabelsById = useMemo(
    () => new Map([...labels, ...listLabels].map((label) => [label.id, label])),
    [labels, listLabels]
  );
  const archivedLabels = useMemo(() => labels.filter((label) => label.archived), [labels]);
  const visibleArchivedLabels = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return normalizedQuery
      ? archivedLabels.filter((label) => label.name.toLocaleLowerCase().includes(normalizedQuery))
      : archivedLabels;
  }, [archivedLabels, query]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the visible list is an intentional focus-restoration trigger and the management setter is stable.
  useEffect(() => {
    const pendingFocus = pendingArchivedLabelFocusRef.current;
    if (!pendingFocus || labelRemovalIntent) return;

    let secondFrame: number | undefined;
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        const row =
          pendingFocus.labelId === null
            ? null
            : Array.from(document.querySelectorAll<HTMLElement>("[data-archived-label-id]")).find(
                ({ dataset }) => dataset.archivedLabelId === pendingFocus.labelId
              );
        const rowAction = row?.querySelector<HTMLElement>("[data-archived-label-focus]");
        pendingArchivedLabelFocusRef.current = null;
        if (rowAction) {
          rowAction.focus();
          setRetainArchivedLabelsHeading(false);
          return;
        }
        archivedLabelsHeadingRef.current?.focus();
      });
    });
    return () => {
      cancelAnimationFrame(firstFrame);
      if (secondFrame !== undefined) cancelAnimationFrame(secondFrame);
    };
  }, [labelRemovalIntent, visibleArchivedLabels]);
  const unavailableLabelIds = useMemo(() => {
    if (metadataLoading) return [];
    const available = new Set(activeLabels.map(({ id }) => id));
    return labelIds.filter((labelId) => !available.has(labelId));
  }, [activeLabels, labelIds, metadataLoading]);
  const unavailableListFilterIds = useMemo(() => {
    if (listsLoading) return [];
    const available = new Set(activeLists.map(({ id }) => id));
    return listFilterIds.filter((listId) => !available.has(listId));
  }, [activeLists, listFilterIds, listsLoading]);
  const unreportedUnavailableLabelIds = useMemo(
    () =>
      labelUndo
        ? unavailableLabelIds.filter((labelId) => labelId !== labelUndo.id)
        : unavailableLabelIds,
    [labelUndo, unavailableLabelIds]
  );

  useEffect(() => {
    const labelCount = unreportedUnavailableLabelIds.length;
    const listCount = unavailableListFilterIds.length;
    const unavailableCount = labelCount + listCount;
    if (unavailableCount === 0) {
      notifications.dismiss("tasks-unavailable-filters");
      return;
    }
    const criteria = [
      ...(listCount > 0 ? [`${listCount} List ${listCount === 1 ? "filter" : "filters"}`] : []),
      ...(labelCount > 0 ? [`${labelCount} label ${labelCount === 1 ? "filter" : "filters"}`] : [])
    ].join(" and ");
    showTasksNotification(() => {
      notifications.warning(
        unavailableCount === 1 ? "A filter is unavailable" : "Some filters are unavailable",
        {
          id: "tasks-unavailable-filters",
          description: `${criteria} ${unavailableCount === 1 ? "remains" : "remain"} active, and results were not broadened.`
        }
      );
    });
  }, [showTasksNotification, unavailableListFilterIds, unreportedUnavailableLabelIds]);

  const planningOptions = useMemo<TaskDayOption[]>(
    () => [
      { value: today, label: "Today" },
      {
        value: format(addDays(parseISO(today), 1), "yyyy-MM-dd"),
        label: "Tomorrow"
      },
      {
        value: format(addDays(parseISO(today), 7), "yyyy-MM-dd"),
        label: "In one week"
      },
      {
        value: `backlog:${getPlannerWeekStart(today)}`,
        label: "This week’s backlog"
      },
      { value: null, label: "No planned day" }
    ],
    [today]
  );
  const availableWorkPlanningOptions = useMemo(
    () => createAvailableWorkPlanningOptions(today),
    [today]
  );
  const dueOptions = useMemo<TaskDayOption[]>(() => createDueDateOptions(today), [today]);
  const offlineCaptureEnabled =
    mode === "live" &&
    Boolean(offlineReplicaOwnerId) &&
    (Boolean(offlineReplicaSessionBinding) || offlineRestore);
  // The tab's shared replica (LF-30): Planner and Quick Add in this tab use the same one.
  const quickAddReplica = usePlannerTabReplica({
    ownerId: offlineReplicaOwnerId ?? "offline-quick-add-disabled",
    mode: offlineCaptureEnabled ? "live" : "mock",
    initialTasks,
    entitlement,
    syncScopeToken: offlineCaptureEnabled ? offlineReplicaSessionBinding : null,
    // The shell never syncs, so it never records a sync failure that live tabs would read.
    forceOffline: offlineRestore
  });
  const localReplicaSnapshot = useSyncExternalStore(
    quickAddReplica.subscribe,
    quickAddReplica.getSnapshot,
    quickAddReplica.getSnapshot
  );
  /** Whether grouping saves on this device; the snapshot re-renders when that changes. */
  const groupingSavesLocally =
    mode === "live" && groupSavesLocally({ replica: { getSnapshot: () => localReplicaSnapshot } });
  /** Whether capture keeps files on this device until they upload (ADR 0056). */
  const captureSavesFiles =
    mode === "live" &&
    offlineCaptureEnabled &&
    attachmentsSaveLocally({ getSnapshot: () => localReplicaSnapshot });
  const mergeSyncedOfflineTask = useCallback(
    (task: PlannerTask) => {
      setTasks((current) =>
        mergeSyncedTaskIntoPage(
          current,
          task,
          filterMockTasks([task], selectedView, query, today, filters, mockTrashIdsRef.current)
            .length === 1
        )
      );
      setRefreshRevision((current) => current + 1);
    },
    [filters, query, selectedView, today]
  );
  const offlineQuickAdd = useOfflineQuickAdd({
    replica: quickAddReplica,
    authenticatedOnlineBefore: offlineCaptureEnabled,
    canWrite: offlineCaptureEnabled && entitlement.canWrite,
    forceOffline: offlineRestore,
    onSyncedTask: mergeSyncedOfflineTask
  });
  const quickAddOffline = mode === "live" && !offlineQuickAdd.online;
  const quickAddReadOnly = readOnly || (quickAddOffline && !offlineCaptureEnabled);
  // The Status pickers' offline state comes from the check `setInspectedTaskStatus` makes, so a
  // picker is never disabled only because the device is offline (ADR 0032, 2026-11-08 amendment).
  const statusWorkflows = useCachedStatusWorkflows(
    offlineCaptureEnabled ? quickAddReplica : null,
    offlineCaptureEnabled ? localReplicaSnapshot : null
  );
  function statusChoiceNeedsConnectionFor(task: PlannerTask): boolean {
    if (mode !== "live") return false;
    return offlineCaptureEnabled
      ? statusChoiceNeedsConnection(
          { replica: quickAddReplica, online: offlineQuickAdd.online },
          task,
          statusWorkflows
        )
      : !offlineQuickAdd.online;
  }
  // The Labels pickers disable a List's labels only when `assignTaskListLabels` would need a
  // connection (ADR 0026, 2026-11-08 amendment).
  const labelCacheServed = useLabelCacheServed(
    offlineCaptureEnabled ? quickAddReplica : null,
    offlineCaptureEnabled ? localReplicaSnapshot : null
  );
  // The creation composers' List labels follow what a capture can save offline.
  const captureListLabelsOffline =
    mode === "live" && offlineCaptureEnabled
      ? captureListLabelsNeedConnection(
          { replica: quickAddReplica, online: offlineQuickAdd.online },
          labelCacheServed
        )
      : quickAddOffline;
  function listLabelsNeedConnectionFor(task: PlannerTask): boolean {
    if (mode !== "live") return false;
    return offlineCaptureEnabled
      ? listLabelsNeedConnection(
          { replica: quickAddReplica, online: offlineQuickAdd.online },
          task.id,
          labelCacheServed
        )
      : !offlineQuickAdd.online;
  }
  /** The task as its Status controls show it: a capture's options come from the cache. */
  function statusPickerTaskFor(task: PlannerTask): PlannerTask {
    if (mode !== "live" || !offlineCaptureEnabled) return task;
    return statusPickerTask(
      { replica: quickAddReplica, online: offlineQuickAdd.online },
      task,
      statusWorkflows
    );
  }
  const tomorrowPreferencesRef = useRef<TomorrowInsertionPreferences>(
    DEFAULT_TOMORROW_INSERTION_PREFERENCES
  );
  // ADR 0055, Track B step B6: while the replica holds the planning preferences, a move to
  // tomorrow uses them and the server is not asked; nor is it while the replica may still answer,
  // for at most a second.
  const projectedPlannerPreferences = useProjectedPlannerPreferences(
    offlineCaptureEnabled ? quickAddReplica : null,
    offlineCaptureEnabled ? localReplicaSnapshot : null,
    offlineQuickAdd.initialized ||
      offlineQuickAdd.storageError !== null ||
      offlineQuickAdd.lastError !== null
  );
  const replicaPlannerPreferences = projectedPlannerPreferences.preferences;
  const holdPlannerPreferenceRequest =
    replicaPlannerPreferences !== null || projectedPlannerPreferences.waiting;
  useEffect(() => {
    if (mode !== "live" || quickAddOffline || holdPlannerPreferenceRequest) return;
    const controller = new AbortController();
    void loadTomorrowInsertionPreferences(controller.signal)
      .then((preferences) => {
        if (preferences && !controller.signal.aborted) tomorrowPreferencesRef.current = preferences;
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [holdPlannerPreferenceRequest, mode, quickAddOffline]);
  /**
   * A new card may promise an automatic duration only when the same server
   * rollout, owner preference, and online transport that produce one are
   * present. Otherwise the card keeps its current unset duration behavior.
   */
  const automaticDurationPendingEnabled =
    aiTaskSuggestionsEnabled && automaticDurationEnabled && mode === "live" && !quickAddOffline;
  useProductShellQuickAdd({
    disabled: quickAddReadOnly,
    expanded: quickAddOpen,
    shortcutReady: true,
    onActivate: (trigger) => {
      quickAddTriggerRef.current = trigger;
      setQuickAddOpen((current) => !current);
    }
  });
  useProductShellAccount({
    name: user.name,
    email: user.email,
    onOpenSettings: () => router.push("/settings/profile"),
    onSignOut: () => void signOut()
  });
  const offlineCaptureError = offlineCaptureEnabled
    ? (offlineQuickAdd.storageError ?? offlineQuickAdd.lastError)
    : null;
  const taskCreationDrafts = useTaskCreationDrafts({
    ownerId: offlineReplicaOwnerId ?? null,
    sessionBinding: offlineReplicaSessionBinding ?? null,
    enabled: localReplicaSnapshot.initialized
  });
  const destructiveChangesDisabled = taskViewReadOnly || batchSaving || listSaving;
  const selectionIncludesChecklistTask =
    bulkListAssignmentBlockedReason(
      [...selectedTaskIds].flatMap((id) => {
        const selected = currentTasksById.get(id);
        return selected ? [selected] : [];
      })
    ) !== null;
  /**
   * Why a single task's completion or Move to Trash must wait, or null. A saving bulk action or
   * List change blocks only the tasks it covers, and the caller announces the reason instead of
   * ignoring the command.
   */
  const taskChangeBlockedReason = (task: PlannerTask): string | null =>
    taskLibraryTaskChangeBlockedReason(task, {
      batchSavingTaskIds,
      savingListId: listSaving ? (selectedList?.id ?? null) : null
    });
  /** List writes go straight to the server, so they wait for a connection like label writes. */
  const listChangesOffline = mode === "live" && !offlineQuickAdd.online;
  // ADR 0055, Track B: the replica's Lists, and whether List edits save on this device. While
  // they do, create, edit, reorder, archive, and restore stay enabled offline and the sidebar
  // shows the replica's Lists; Delete and custom icons still need a connection.
  const projectedLists = useProjectedLists(
    offlineCaptureEnabled ? quickAddReplica : null,
    offlineCaptureEnabled ? localReplicaSnapshot : null
  );
  const listCommandContext: TaskCommandContext = {
    replica: quickAddReplica,
    online: offlineQuickAdd.online
  };
  const listEditsSaveLocally =
    offlineCaptureEnabled && listEditsSaveOnDevice(listCommandContext, projectedLists.lists);
  const listEditsOffline = listChangesOffline && !listEditsSaveLocally;
  const listChangesDisabled = readOnly || listSaving || listEditsOffline;
  const shownCatalogLists = listEditsSaveLocally ? projectedLists.lists : null;
  // A List created on this device is not on the server until its create syncs, so the page reads
  // no labels for it until then, as Planner does (B7).
  const queuedListIds = useQueuedListIds(projectedLists.lists);
  const [catalogListOverlay] = useState(createCatalogListOverlay);
  useEffect(() => {
    // Every change to the shown Lists runs it, so the overlay sees the page's own changes.
    void lists;
    if (!shownCatalogLists) return;
    setLists((current) =>
      catalogListOverlay.apply(current, shownCatalogLists, { offlineShell: offlineRestore })
    );
  }, [catalogListOverlay, lists, offlineRestore, shownCatalogLists]);
  // ADR 0055, Track B: the replica's labels, and whether label edits save on this device. While
  // they do, create, rename, colour, icon, reorder, archive, and restore stay enabled offline and
  // the Labels section shows the replica's global labels; permanent deletion and custom icons
  // still need a connection.
  const projectedLabels = useProjectedLabels(
    offlineCaptureEnabled ? quickAddReplica : null,
    offlineCaptureEnabled ? localReplicaSnapshot : null
  );
  const labelEditsSaveLocally =
    offlineCaptureEnabled && labelEditsSaveOnDevice(listCommandContext, projectedLabels.labels);
  const labelChangesOffline = mode === "live" && !offlineQuickAdd.online;
  const labelEditsOffline = labelChangesOffline && !labelEditsSaveLocally;
  const shownGlobalLabels = useMemo(
    () =>
      labelEditsSaveLocally && projectedLabels.labels
        ? projectedLabels.labels.filter(({ listId }) => listId === null)
        : null,
    [labelEditsSaveLocally, projectedLabels.labels]
  );
  const [catalogLabelOverlay] = useState(createCatalogLabelOverlay);
  useEffect(() => {
    // Every change to the shown labels runs it, so the overlay sees the page's own changes.
    void labels;
    if (!shownGlobalLabels) return;
    setLabels((current) =>
      catalogLabelOverlay.apply(current, shownGlobalLabels, { offlineShell: offlineRestore })
    );
  }, [catalogLabelOverlay, labels, offlineRestore, shownGlobalLabels]);
  // The List-label manager shows the replica's List-scoped labels the same way (B2b2).
  const shownListScopedLabels = useMemo(
    () =>
      labelEditsSaveLocally && projectedLabels.labels
        ? projectedLabels.labels.filter(({ listId }) => listId !== null)
        : null,
    [labelEditsSaveLocally, projectedLabels.labels]
  );
  const [catalogListLabelOverlay] = useState(createCatalogLabelOverlay);
  useEffect(() => {
    // Every change to the shown List labels runs it, so the overlay sees the page's own changes.
    void listLabels;
    if (!shownListScopedLabels) return;
    setListLabels((current) =>
      catalogListLabelOverlay.apply(current, shownListScopedLabels, {
        offlineShell: offlineRestore
      })
    );
  }, [catalogListLabelOverlay, listLabels, offlineRestore, shownListScopedLabels]);
  // Meanwhile the page's read of the active Lists' active labels merges into the List labels
  // instead of replacing them: the overlay would take a label the read leaves out, such as an
  // archived one, for one the page deleted.
  const listLabelReadsMergeRef = useRef(false);
  useEffect(() => {
    listLabelReadsMergeRef.current = shownListScopedLabels !== null;
  }, [shownListScopedLabels]);
  // ADR 0055, Track B step B3: the replica's saved views, and whether saved-view edits save on
  // this device. While they do, Save view, Rename, Move up and down, Archive, Undo, and Restore
  // stay enabled offline and Tasks shows the replica's views, active and archived.
  const projectedSavedViews = useProjectedSavedViews(
    offlineCaptureEnabled ? quickAddReplica : null,
    offlineCaptureEnabled ? localReplicaSnapshot : null
  );
  const savedViewEditsSaveLocally =
    offlineCaptureEnabled &&
    savedViewEditsSaveOnDevice(listCommandContext, projectedSavedViews.views);
  const savedViewEditsOffline =
    mode === "live" && !offlineQuickAdd.online && !savedViewEditsSaveLocally;
  const shownSavedViews = savedViewEditsSaveLocally ? projectedSavedViews.views : null;
  const [catalogSavedViewOverlay] = useState(createCatalogSavedViewOverlay);
  useEffect(() => {
    // Every change to the shown views runs it, so the overlay sees the page's own changes.
    void savedViews;
    if (!shownSavedViews) return;
    setSavedViews((current) =>
      catalogSavedViewOverlay.apply(current, shownSavedViews, { offlineShell: offlineRestore })
    );
  }, [catalogSavedViewOverlay, offlineRestore, savedViews, shownSavedViews]);
  const serverOnlyTaskChangesDisabled =
    destructiveChangesDisabled || (mode === "live" && !offlineQuickAdd.online);
  // ADR 0055, Track B step B4: while the replica serves `trashed-task`, the Trash view lists the
  // device's Trash, which sync keeps current, and skips its server read.
  const deviceTrash = useDeviceTrash(
    offlineCaptureEnabled ? quickAddReplica : null,
    offlineCaptureEnabled ? localReplicaSnapshot : null
  );
  const deviceTrashRef = useRef(deviceTrash);
  deviceTrashRef.current = deviceTrash;
  const syncDeviceTrash = offlineQuickAdd.startDrain;
  const deviceTrashShown = deviceTrash !== null;
  // Opening Trash syncs instead of reading, so the device's Trash receives what changed elsewhere.
  // A refresh after a Trash change made through the server (Delete permanently) syncs too; see
  // `loadTasks`.
  useEffect(() => {
    if (selectedView === "trash" && deviceTrashShown) syncDeviceTrash();
  }, [deviceTrashShown, selectedView, syncDeviceTrash]);
  // Offline, Restore and Delete permanently need the server, except Restore for a task whose Move
  // to Trash is still queued here: Undo's local cancel restores it without the server, unless the
  // delete may already have reached it. While `restore` is queueable, Restore of any task in the
  // device's Trash queues it, except for a recurring task, whose Trash path stays online. A
  // read-only or saving page disables both for its own reason, so this is only the connection.
  const trashChangesOffline =
    selectedView === "trash" &&
    !destructiveChangesDisabled &&
    mode === "live" &&
    !offlineQuickAdd.online;
  const trashQueuedHere = useMemo(
    () =>
      new Set(
        localReplicaSnapshot.queuedChanges.flatMap(({ taskId, mutation }) =>
          mutation.kind === "delete" ? [taskId] : []
        )
      ),
    [localReplicaSnapshot.queuedChanges]
  );
  const restoreQueuesHere =
    deviceTrash !== null && restoreQueueable(localReplicaSnapshot.syncFeatures);
  const restoreNeedsConnection = (task: PlannerTask) =>
    trashChangesOffline &&
    !trashQueuedHere.has(task.id) &&
    !(restoreQueuesHere && !task.recurrenceStatus);
  const deviceTrashShownRef = useRef(deviceTrashShown);
  useEffect(() => {
    const wasShown = deviceTrashShownRef.current;
    deviceTrashShownRef.current = deviceTrashShown;
    // The device stopped answering for Trash, as after a server rollback: read it again.
    if (wasShown && !deviceTrashShown && selectedView === "trash") {
      setRefreshRevision((current) => current + 1);
    }
  }, [deviceTrashShown, selectedView]);

  // Re-project only when replica task data changes. The replica keeps `tasks` and
  // `pendingTaskIds` identity across status-only publishes (phase, lastSyncedAt, diagnostics),
  // and re-projecting then would put stale replica order and records over a newer server page.
  useEffect(() => {
    if (mode !== "live" || !localReplicaSnapshot.initialized) return;
    const localTasks = localReplicaSnapshot.tasks;
    const activeBraindump = sortBraindumpProjection(
      localTasks.filter((task) => !task.completed && isBraindumpProjection(task))
    );
    const completedBraindump = sortBraindumpProjection(
      localTasks.filter((task) => task.completed && isBraindumpProjection(task))
    );
    setBraindumpTasks(activeBraindump);
    setCompletedBraindumpTasks(completedBraindump);
    setBraindumpLoading(false);
    localTaskChangesRef.current = {
      tasks: localTasks,
      pendingTaskIds: localReplicaSnapshot.pendingTaskIds
    };
    if (selectedView === "files" || (selectedView === "trash" && !deviceTrash)) return;
    if (selectedView === "trash") {
      // The device's Trash replaces a server read still under way, and has no further pages.
      taskLoadRef.current?.controller.abort();
      setNextCursor(null);
    }
    const localView =
      selectedView === "trash" && deviceTrash
        ? filterMockTasks(
            deviceTrash,
            "trash",
            query,
            today,
            filters,
            new Set(deviceTrash.map(({ id }) => id))
          )
        : filterMockTasks(localTasks, selectedView, query, today, filters);
    const sameQuery = replicaTaskQueryRef.current === taskQueryIdentity;
    replicaTaskQueryRef.current = taskQueryIdentity;
    setTasks((current) => (sameQuery ? applyLocalTaskProjection(current, localView) : localView));
    setTotal(localView.length);
    setLoading(false);
  }, [
    deviceTrash,
    filters,
    localReplicaSnapshot.initialized,
    localReplicaSnapshot.pendingTaskIds,
    localReplicaSnapshot.tasks,
    mode,
    query,
    selectedView,
    setNextCursor,
    taskQueryIdentity,
    today
  ]);

  // The tab replica registry closes the shared replica once no surface of this tab uses it.

  useEffect(() => {
    if (mode !== "live" || !localReplicaSnapshot.initialized) return;
    let cancelled = false;
    void quickAddReplica
      .loadTaskMetadataCatalog()
      .then((catalog) => {
        if (cancelled || !catalog) return;
        setLists((current) =>
          current.length > 0
            ? current
            : catalog.lists.map((list, index) => ({
                id: list.id,
                name: list.name,
                icon: list.icon,
                colorToken: list.colorToken,
                // Custom icons are server images; the shell shows the built-in icon.
                customIconUrl:
                  list.hasCustomIcon && !offlineRestore
                    ? listCustomIconUrl(list.id, list.version)
                    : null,
                parentListId: list.parentListId ?? null,
                sortKey: list.sortKey ?? (index + 1) * 1024,
                archivedAt: list.archivedAt ?? null,
                version: list.version
              }))
        );
        const toLibraryLabel = (
          label: (typeof catalog.globalLabels)[number]
        ): TaskLibraryLabel => ({
          id: label.id,
          name: label.name,
          normalizedName: label.normalizedName ?? label.name.trim().toLocaleLowerCase("en"),
          colorToken: label.colorToken ?? "stone",
          icon: label.icon ?? null,
          customIconUrl: offlineRestore ? null : (label.customIconUrl ?? null),
          listId: label.listId ?? null,
          archived: label.archived ?? false,
          version: label.version
        });
        setLabels((current) =>
          current.length > 0 ? current : catalog.globalLabels.map(toLibraryLabel)
        );
        setListLabels((current) =>
          current.length > 0 ? current : catalog.listLabels.map(toLibraryLabel)
        );
        listCatalogAvailableRef.current = true;
        setListMetadataResolved(true);
        setListsLoading(false);
        setMetadataLoading(false);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [localReplicaSnapshot.initialized, mode, offlineRestore, quickAddReplica]);

  useEffect(() => {
    if (!offlineCaptureError) {
      notifications.dismiss("tasks-offline-capture-error");
      return;
    }
    showTasksNotification(() => {
      notifications.error("Offline capture needs attention", {
        id: "tasks-offline-capture-error",
        description: offlineCaptureError.message,
        duration: Number.POSITIVE_INFINITY
      });
    });
  }, [offlineCaptureError, showTasksNotification]);

  function openTaskInspector(task: PlannerTask) {
    linearCaptureInspectorReturnFocusRef.current = null;
    const activeElement = document.activeElement;
    const braindumpTrigger =
      activeElement instanceof HTMLElement && activeElement.closest("[data-desktop-braindump-task]")
        ? activeElement
        : null;
    inspectorTriggerRef.current = braindumpTrigger;
    inspectorFocusSnapshotRef.current = braindumpTrigger
      ? null
      : (captureTaskLibraryBackgroundFocus() ?? captureTaskLibraryTaskFocus(task.id));
    openTaskInspectorHistory(task.id);
    setInspectedTask(task);
  }

  function closeTaskInspector() {
    const returnCaptureFocus = linearCaptureInspectorReturnFocusRef.current;
    linearCaptureInspectorReturnFocusRef.current = null;
    const currentInspector = inspectedTaskRef.current;
    const focusSnapshot =
      inspectorFocusSnapshotRef.current ??
      (currentInspector ? captureTaskLibraryTaskFocus(currentInspector.id) : null);
    blurTaskInspectorFocus();
    setInspectedTask(null);
    consumeTaskInspectorHistory();
    if (returnCaptureFocus?.()) return;
    const trigger = inspectorTriggerRef.current;
    inspectorTriggerRef.current = null;
    if (trigger) {
      requestAnimationFrame(() => {
        if (trigger?.isConnected) trigger.focus();
      });
    } else if (focusSnapshot) {
      restoreTaskLibraryCapturedFocus(focusSnapshot);
    }
  }

  function mergeBraindumpTaskLocally(task: PlannerTask) {
    setBraindumpTasks((current) => {
      const withoutTask = current.filter((candidate) => candidate.id !== task.id);
      return !task.parentTaskId && !task.completed && isBraindumpProjection(task)
        ? sortBraindumpProjection([...withoutTask, task])
        : withoutTask;
    });
    setCompletedBraindumpTasks((current) => {
      const withoutTask = current.filter((candidate) => candidate.id !== task.id);
      return !task.parentTaskId &&
        completedBraindumpStatus === "loaded" &&
        task.completed &&
        isBraindumpProjection(task)
        ? sortBraindumpProjection([...withoutTask, task])
        : withoutTask;
    });
  }

  function removeBraindumpTaskLocally(taskId: string) {
    setBraindumpTasks((current) => current.filter((task) => task.id !== taskId));
    setCompletedBraindumpTasks((current) => current.filter((task) => task.id !== taskId));
  }

  function mergeTaskLocally(task: PlannerTask) {
    if (mode === "mock") {
      mockTasksRef.current = mergeTasksInStableOrder(mockTasksRef.current, [task], "prepend");
    }
    setTasks((current) => {
      const visible =
        filterMockTasks(
          mode === "mock" ? mockTasksRef.current : [task],
          selectedView,
          query,
          today,
          filters,
          mockTrashIdsRef.current
        ).length > 0;
      return visible
        ? mergeTasksInStableOrder(current, [task], "append")
        : current.filter((candidate) => candidate.id !== task.id);
    });
    setInspectedTask((current) =>
      current?.id === task.id ? mergeTasksInStableOrder([current], [task], "append")[0]! : current
    );
    mergeBraindumpTaskLocally(task);
  }

  async function unlinkTaskCalendarOrigin(task: PlannerTask): Promise<void> {
    if (!task.origin || taskViewReadOnly || selectedView === "trash") return;
    if (task.origin.kind === "github" || task.origin.kind === "gmail") {
      const selectedOrigin = task.origin;
      const provider = selectedOrigin.kind === "gmail" ? "Gmail" : "GitHub";
      const optimistic = { ...task, origin: undefined };
      mergeTaskLocally(optimistic);

      const restoreLink = (message: string) => {
        const current =
          inspectedTaskRef.current?.id === task.id ? inspectedTaskRef.current : optimistic;
        mergeTaskLocally({ ...current, origin: selectedOrigin });
        setStatusMessage(message);
      };
      const notificationId = `tasks-${selectedOrigin.kind}-unlink-${task.id}`;
      pendingGithubUnlinksRef.current.get(task.id)?.cancel();
      const pending = scheduleGithubExternalSourceUnlink({
        taskId: task.id,
        linkId: selectedOrigin.kind === "gmail" ? selectedOrigin.linkId : undefined,
        expectedLinkVersion: selectedOrigin.linkVersion,
        idempotencyKey: crypto.randomUUID(),
        mock: mode === "mock",
        onCommitted: () => {
          pendingGithubUnlinksRef.current.delete(task.id);
          setRefreshRevision((current) => current + 1);
          if (selectedOrigin.kind === "github") void availableWork.retry();
        },
        onFailure: () => {
          pendingGithubUnlinksRef.current.delete(task.id);
          restoreLink(`Restored the ${provider} link for ${task.title}.`);
          notifications.error(`${provider} link wasn’t removed`, {
            id: `${notificationId}-failure`,
            description: "The confirmed source link was restored. Try again."
          });
        }
      });
      pendingGithubUnlinksRef.current.set(task.id, pending);
      showTasksNotification(() => {
        notifications.action(`Removed the ${provider} link from ${task.title}`, {
          id: notificationId,
          duration: 5_000,
          action: {
            label: "Undo",
            onClick: () => {
              const active = pendingGithubUnlinksRef.current.get(task.id);
              if (!active?.cancel()) return;
              pendingGithubUnlinksRef.current.delete(task.id);
              notifications.dismiss(notificationId);
              restoreLink(`Restored the ${provider} link for ${task.title}.`);
            }
          }
        });
      });
      setError(null);
      setStatusMessage(`Removed the ${provider} link from ${task.title}.`);
      return;
    }
    try {
      const saved =
        mode === "mock"
          ? { ...task, origin: undefined, version: (task.version ?? 0) + 1 }
          : await patchTask(task, { action: "unlink_calendar_origin" });
      mergeTaskLocally(saved);
      setRefreshRevision((current) => current + 1);
      setError(null);
      setStatusMessage(`Unlinked ${task.title} from Google Calendar.`);
    } catch (unlinkError) {
      if (!reconcileTaskSystemConflict(unlinkError)) {
        setRefreshRevision((current) => current + 1);
      }
      throw unlinkError instanceof Error ? unlinkError : new Error("Source unlink failed");
    }
  }

  const updateTaskMetadata = useCallback(
    (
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
    ) => {
      // A task's version never moves back: a slow response must not undo a later pull.
      const merge = <Task extends PlannerTask>(task: Task): Task =>
        task.id === taskId ? mergeReportedTaskValues(task, values as Partial<Task>) : task;
      if (mode === "mock") {
        mockTasksRef.current = mockTasksRef.current.map(merge);
      }
      setTasks((current) => {
        const next = current.map(merge);
        tasksRef.current = next;
        return next;
      });
      setInspectedTask((current) => (current ? merge(current) : current));
      setBraindumpTasks((current) => current.map(merge));
      setCompletedBraindumpTasks((current) => current.map(merge));
    },
    [mode, setInspectedTask]
  );

  async function mergeChecklistCreatedTask(task: PlannerTask) {
    if (mode === "mock") {
      mockTasksRef.current = mergeTasksInStableOrder(mockTasksRef.current, [task], "prepend");
    }
    const visible = filterMockTasks([task], selectedView, query, today, filters);
    if (visible.length > 0) {
      setTasks((current) => mergeTasksInStableOrder(current, visible, "prepend"));
    }
    mergeBraindumpTaskLocally(task);
    setStatusMessage(`Created task ${task.title} from a checklist item.`);
    setRefreshRevision((current) => current + 1);
  }

  function renderTaskChecklistControl(task: PlannerTask, disabled: boolean) {
    const progress = task.checklistProgress;
    if (!progress) return null;
    const list = activeLists.find((candidate) => candidate.id === task.listId) ?? null;
    return (
      <TaskAdvancedProperties
        task={task}
        today={today}
        timeZone={timeZone}
        mode={mode}
        readOnly={disabled}
        online={mode === "mock" || offlineQuickAdd.online}
        display="checklist"
        list={list}
        planningOptions={planningOptions}
        dueOptions={dueOptions}
        aiSuggestionsEnabled={aiTaskSuggestionsEnabled && mode === "live" && offlineQuickAdd.online}
        labelOptions={allActiveLabels}
        onTaskCreated={mergeChecklistCreatedTask}
        onOpenTask={openTaskInspector}
        onChecklistTaskChange={mergeTaskLocally}
        checklistReplica={quickAddReplica}
        onTaskMetadataChange={updateTaskMetadata}
        checklistTaskPersistence={{
          update: (child, values) => updateInspectedTask(child, values, false),
          setDue: (child, dueDate) =>
            setInspectedTaskDue(child, dueDate, dueDate ? (child.dueTime ?? null) : null, false),
          move: (child, destination) => moveInspectedTask(child, destination, false),
          setScheduledTime: (child, plannedStartMinutes) =>
            setInspectedTaskScheduledTime(child, plannedStartMinutes),
          setStatus: (child, status) => setInspectedTaskStatus(child, status, false),
          statusChoiceNeedsConnection: statusChoiceNeedsConnectionFor,
          statusPickerTask: statusPickerTaskFor,
          toggleLabel: (child, label, selected) =>
            toggleTaskCardLabel(
              child,
              {
                id: label.id,
                name: label.name,
                normalizedName: label.name.trim().toLocaleLowerCase("en"),
                colorToken: label.colorToken ?? "stone",
                icon: label.icon,
                customIconUrl: label.customIconUrl,
                listId: label.listId,
                archived: label.archived ?? false,
                version: label.version
              },
              selected,
              false
            ),
          toggleComplete: async (child, completed) => {
            if (child.completed === completed) return;
            await mutateTask(child, "complete", { completed }, false);
          }
        }}
      />
    );
  }

  function renderTaskRecurrenceControl(task: PlannerTask, disabled: boolean) {
    if (!task.recurrenceStatus) return null;
    return (
      <TaskRecurrencePopover
        taskTitle={task.title}
        status={task.recurrenceStatus}
        disabled={disabled}
      >
        <TaskAdvancedProperties
          task={task}
          today={today}
          timeZone={timeZone}
          mode={mode}
          readOnly={disabled}
          online={mode === "mock" || offlineQuickAdd.online}
          display="recurrence"
          recurrenceInitiallyEditing
          onTaskMetadataChange={updateTaskMetadata}
        />
      </TaskRecurrencePopover>
    );
  }

  function reconcileTaskSystemConflict(
    error: unknown,
    options: { draftPreserved?: boolean; surfaceError?: boolean } = {}
  ): string | null {
    const conflict = taskClientConflict(error, { draftPreserved: options.draftPreserved });
    if (!conflict) return null;
    if (conflict.task) mergeTaskLocally(conflict.task);
    const message = conflict.message;
    if (options.surfaceError !== false) {
      setError(message);
      setStatusMessage(null);
    }
    setRefreshRevision((current) => current + 1);
    return message;
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the cursor setter returned by the navigation hook is stable.
  const loadTasks = useCallback(
    async (
      options: {
        append?: boolean;
        cursor?: string | null;
        background?: boolean;
        pageCount?: number;
        restoreWindow?: boolean;
      } = {}
    ): Promise<void> => {
      if (selectedView === "archived" || selectedView === "files") {
        taskLoadRef.current?.controller.abort();
        taskLoadRef.current = null;
        loadedTaskPageCountRef.current = 1;
        requestedTaskPageCountRef.current = 1;
        setTasks([]);
        setNextCursor(null);
        setLoading(false);
        setLoadingMore(false);
        setViewError(null);
        return;
      }
      if (mode === "mock") {
        taskLoadRef.current?.controller.abort();
        taskLoadRef.current = null;
        const requestedPageCount = taskLibraryPageCount(
          String(options.pageCount ?? requestedTaskPageCountRef.current)
        );
        loadedTaskPageCountRef.current = requestedPageCount;
        requestedTaskPageCountRef.current = requestedPageCount;
        const filtered = filterMockTasks(
          mockTasksRef.current,
          selectedView,
          query,
          today,
          filters,
          mockTrashIdsRef.current
        );
        setTasks(filtered);
        setTotal(filtered.length);
        setNextCursor(null);
        setViewError(null);
        setTaskViewLoadResolved(true);
        return;
      }
      if (selectedView === "trash" && deviceTrashRef.current && !options.append) {
        // ADR 0055, B4: the device's Trash is shown (see `useDeviceTrash`), so nothing is read. A
        // refresh syncs instead, so the device's Trash receives the change that asked for it.
        taskLoadRef.current?.controller.abort();
        taskLoadRef.current = null;
        if (options.background) syncDeviceTrash();
        setViewError(null);
        setTaskViewLoadResolved(true);
        return;
      }

      const parameters = taskLibraryQueryParameters(selectedView, {
        query,
        priorities: priorityFilters,
        listIds: listFilterIds,
        includeDescendants,
        placement: placementFilter,
        due: dueFilter,
        plannedDate: plannedDateFilter,
        dueDate: dueDateFilter,
        completion: completionFilter,
        labelIds,
        labelMatch,
        sort,
        savedViewId: activeSavedViewId
      });

      const queryKey = parameters.toString();
      if (options.cursor) parameters.set("cursor", options.cursor);
      const requestKey = parameters.toString();
      const background =
        (options.background === true && successfulTaskQueryRef.current === queryKey) ||
        (!options.append && localReplicaSnapshot.initialized && selectedView !== "trash");
      const existingRequest = taskLoadRef.current;
      if (existingRequest?.key === requestKey) return existingRequest.promise;
      existingRequest?.controller.abort();

      const backgroundFocus = background ? captureTaskLibraryBackgroundFocus() : null;
      if (options.append) {
        setLoadingMore(true);
      } else if (!background && !options.restoreWindow) {
        setLoading(true);
      }
      if (!background) {
        setViewError(null);
        setError(null);
      }

      const controller = new AbortController();
      const promise = (async () => {
        try {
          let loadedTasks: PlannerTask[];
          let loadedNextCursor: string | null;
          let loadedTotal: number | undefined;
          let loadedPageCount = 1;
          if (background) {
            const pageWindow = await loadTaskPageWindow(
              parameters,
              loadedTaskPageCountRef.current,
              serverFetch,
              controller.signal
            );
            loadedTasks = pageWindow.tasks;
            loadedNextCursor = pageWindow.nextCursor;
            loadedTotal = pageWindow.total;
            loadedPageCount = pageWindow.loadedPageCount;
          } else if (!options.append && requestedTaskPageCountRef.current > 1) {
            const pageWindow = await loadTaskPageWindow(
              parameters,
              options.pageCount ?? requestedTaskPageCountRef.current,
              serverFetch,
              controller.signal
            );
            loadedTasks = pageWindow.tasks;
            loadedNextCursor = pageWindow.nextCursor;
            loadedTotal = pageWindow.total;
            loadedPageCount = pageWindow.loadedPageCount;
          } else {
            const payload = await readJson<TaskPagePayload>(
              await serverFetch(`/api/task-system/tasks?${parameters}`, {
                cache: "no-store",
                signal: controller.signal
              })
            );
            loadedTasks = await enrichPlannerTasksWithStatuses(
              payload.tasks.map(taskSystemTaskToPlannerTask),
              serverFetch
            );
            loadedNextCursor = payload.nextCursor;
            loadedTotal = payload.total;
          }
          if (controller.signal.aborted) return;
          setTasks((current) =>
            options.append
              ? mergeUniqueTasks(current, loadedTasks, "append")
              : reconcileTaskPageWithLocalChanges(
                  current,
                  loadedTasks,
                  localTaskChangesRef.current,
                  (task) =>
                    filterMockTasks(
                      [task],
                      selectedView,
                      query,
                      today,
                      filters,
                      mockTrashIdsRef.current
                    ).length > 0
                )
          );
          setNextCursor(loadedNextCursor);
          setTotal(loadedTotal ?? (options.append ? undefined : loadedTasks.length));
          const resolvedPageCount = resolveLoadedTaskPageCount(loadedTaskPageCountRef.current, {
            append: options.append === true,
            replacementPageCount: loadedPageCount
          });
          loadedTaskPageCountRef.current = resolvedPageCount;
          requestedTaskPageCountRef.current = resolvedPageCount;
          successfulTaskQueryRef.current = queryKey;
          setViewError(null);
          if (options.append) {
            window.history.pushState(
              window.history.state,
              "",
              taskLibraryUrl(
                selectedView,
                {
                  query,
                  priorities: priorityFilters,
                  listIds: listFilterIds,
                  placement: placementFilter,
                  due: dueFilter,
                  plannedDate: plannedDateFilter,
                  dueDate: dueDateFilter,
                  completion: completionFilter,
                  labelIds,
                  labelMatch,
                  sort,
                  savedViewId: activeSavedViewId
                },
                resolvedPageCount
              )
            );
          }
          if (backgroundFocus) restoreTaskLibraryBackgroundFocus(backgroundFocus);
        } catch (loadError) {
          if (loadError instanceof DOMException && loadError.name === "AbortError") return;
          if (!background) {
            setViewError(
              loadError instanceof Error ? loadError.message : "Tasks could not be loaded."
            );
          }
        }
      })();
      taskLoadRef.current = { key: requestKey, controller, promise };
      void promise.finally(() => {
        if (taskLoadRef.current?.promise === promise) {
          taskLoadRef.current = null;
          setLoading(false);
          setLoadingMore(false);
          if (!options.append) setTaskViewLoadResolved(true);
        }
      });
      return promise;
    },
    [
      activeSavedViewId,
      completionFilter,
      dueDateFilter,
      dueFilter,
      filters,
      labelIds,
      labelMatch,
      listFilterIds,
      localReplicaSnapshot.initialized,
      mode,
      placementFilter,
      plannedDateFilter,
      priorityFilters,
      query,
      selectedView,
      serverFetch,
      sort,
      syncDeviceTrash,
      today
    ]
  );

  useEffect(() => {
    if (mode === "live" && !localReplicaSnapshot.initialized) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        void loadTasks({
          background: refreshRevision > 0,
          ...(refreshRevision === 0 ? { pageCount: requestedTaskPageCountRef.current } : {})
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loadTasks, localReplicaSnapshot.initialized, mode, refreshRevision]);

  const markTaskViewLoadResolved = useCallback(() => setTaskViewLoadResolved(true), []);
  const taskFiles = useTaskFilesView({
    active: selectedView === "files",
    mode,
    query,
    refreshRevision,
    serverFetch,
    onLoadSettled: markTaskViewLoadResolved,
    replica: quickAddReplica,
    online: !offlineRestore && offlineQuickAdd.online
  });

  useEffect(
    () => () => {
      taskLoadRef.current?.controller.abort();
      taskLoadRef.current = null;
      selectAllControllerRef.current?.abort();
      selectAllControllerRef.current = null;
    },
    []
  );

  useEffect(() => {
    void braindumpRefreshRevision;
    void refreshRevision;
    if (mode === "mock") {
      const visible = mockTasksRef.current.filter(
        (task) => !mockTrashIdsRef.current.has(task.id) && isBraindumpProjection(task)
      );
      setBraindumpTasks(sortBraindumpProjection(visible.filter((task) => !task.completed)));
      setCompletedBraindumpTasks(sortBraindumpProjection(visible.filter((task) => task.completed)));
      setBraindumpLoading(false);
      setBraindumpError(null);
      return;
    }
    if (!localReplicaSnapshot.initialized) return;

    const controller = new AbortController();
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      void loadEveryTaskPage(
        new URLSearchParams({ view: "all", placement: "unscheduled", completion: "active" }),
        (input, init) => serverFetch(input, { ...init, signal: controller.signal })
      )
        .then((loaded) => {
          if (controller.signal.aborted) return;
          setBraindumpTasks((current) =>
            sortBraindumpProjection(
              reconcileTaskPageWithLocalChanges(
                current,
                loaded,
                localTaskChangesRef.current,
                (task) => !task.completed && isBraindumpProjection(task)
              )
            )
          );
          setBraindumpError(null);
        })
        .catch((loadError: unknown) => {
          if (loadError instanceof DOMException && loadError.name === "AbortError") return;
          // The replica projection already supplied the Braindump; offline that is enough.
          if (isOfflineCatalogFailure(loadError)) return;
          setBraindumpError(
            loadError instanceof Error ? loadError.message : "Braindump could not be loaded."
          );
        })
        .finally(() => {
          if (!controller.signal.aborted) setBraindumpLoading(false);
        });
    });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    braindumpRefreshRevision,
    localReplicaSnapshot.initialized,
    mode,
    refreshRevision,
    serverFetch
  ]);

  useEffect(() => {
    void tasks;
    const taskId = restoredTaskFocusRef.current;
    if (!taskId) return;
    const trigger = document.querySelector<HTMLButtonElement>(
      `[data-task-library-task="${taskId}"] button[aria-label^="View details"]`
    );
    if (!trigger) return;
    restoredTaskFocusRef.current = null;
    trigger.focus();
  }, [tasks]);

  /**
   * Report a failed catalog refresh only when it changes what the owner can do: with a catalog
   * saved on this device, an offline failure is silent and an online one says the saved catalog
   * is in use (LF-26). The offline shell has no server to refresh from, so it never reports one:
   * its saved tasks stay visible even when no catalog was saved.
   */
  const reportCatalogRefreshFailure = useCallback(
    (
      failure: unknown,
      subject: string,
      uncachedMessage: string,
      onCatalog?: (catalog: PlannerReplicaTaskMetadataCatalog | null) => void
    ) => {
      const offline = isOfflineCatalogFailure(failure);
      void quickAddReplica
        .loadTaskMetadataCatalog()
        .catch(() => null)
        .then((catalog) => {
          onCatalog?.(catalog);
          if (offlineRestore) return;
          const message = catalogRefreshFailureNotice({
            cached: catalog !== null,
            offline,
            uncachedMessage,
            subject
          });
          if (!message) return;
          // With no saved catalog, Archived has nothing to show, so the failure replaces it with
          // Try again. Elsewhere the tasks are still valid, so it shows above them.
          if (catalog === null && archivedViewRef.current) setViewError(message);
          else setError(message);
        });
    },
    [offlineRestore, quickAddReplica]
  );

  useEffect(() => {
    void refreshRevision;
    if (mode === "mock") return;
    const controller = new AbortController();
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setListsLoading(true);
      if (!listCatalogAvailableRef.current) setListMetadataResolved(false);
    });
    void Promise.all(
      ["false", "true"].map((archived) =>
        serverFetch(`/api/task-system/lists?archived=${archived}`, {
          cache: "no-store",
          signal: controller.signal
        }).then((response) => readJson<{ lists: TaskLibraryList[] }>(response))
      )
    )
      .then(([active, archived]) => {
        if (cancelled) return;
        const loadedLists = [...active.lists, ...archived.lists].map((list) => ({
          ...list,
          parentListId: list.parentListId ?? null,
          customIconUrl: resolveListCustomIconUrl(list) ?? null
        }));
        setLists((current) => retainUnchangedLists(current, loadedLists));
        void quickAddReplica
          .updateTaskMetadataCatalog({ lists: loadedLists })
          .catch(() => undefined);
        listCatalogAvailableRef.current = true;
        setListMetadataResolved(true);
        if (selectedView === "archived") setTotal(archived.lists.length);
      })
      .catch((listError: unknown) => {
        if (listError instanceof DOMException && listError.name === "AbortError") return;
        if (cancelled) return;
        reportCatalogRefreshFailure(
          listError,
          "Lists",
          listError instanceof Error ? listError.message : "Lists could not be loaded.",
          (catalog) => {
            if (catalog && !cancelled) {
              listCatalogAvailableRef.current = true;
              setListMetadataResolved(true);
            }
          }
        );
      })
      .finally(() => {
        if (!cancelled) {
          setListsLoading(false);
          if (selectedView === "archived") setTaskViewLoadResolved(true);
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    mode,
    quickAddReplica,
    refreshRevision,
    reportCatalogRefreshFailure,
    selectedView,
    serverFetch
  ]);

  useEffect(() => {
    void refreshRevision;
    if (mode === "mock") return;
    const readLists = activeLists.filter(({ id }) => !queuedListIds.has(id));
    if (readLists.length === 0) {
      if (!listLabelReadsMergeRef.current) setListLabels([]);
      return;
    }
    const controller = new AbortController();
    void Promise.all(
      readLists.map((list) =>
        serverFetch(`/api/task-system/lists/${encodeURIComponent(list.id)}/labels?archived=false`, {
          cache: "no-store",
          signal: controller.signal
        }).then((response) => readJson<{ labels: TaskLibraryLabel[] }>(response))
      )
    )
      .then((payloads) => {
        if (!controller.signal.aborted) {
          const scopedLabels = payloads
            .flatMap(({ labels }) => labels)
            .map((label) => withLabelCustomIconUrl(label));
          const readListIds = new Set(readLists.map(({ id }) => id));
          setListLabels((current) =>
            listLabelReadsMergeRef.current
              ? // The read covers the active labels of the Lists it read. One of those it leaves
                // out that the replica does not hold either has left the server, such as one
                // another device created and deleted before this device synced it.
                mergeLabelsById(
                  current,
                  scopedLabels,
                  (label) =>
                    !label.archived &&
                    readListIds.has(label.listId ?? "") &&
                    !catalogListLabelOverlay.holds(label.id)
                )
              : replaceActiveListLabels(current, scopedLabels, readListIds)
          );
          void quickAddReplica
            .updateTaskMetadataCatalog({ listLabels: scopedLabels })
            .catch(() => undefined);
        }
      })
      .catch((listLabelError: unknown) => {
        if (listLabelError instanceof DOMException && listLabelError.name === "AbortError") return;
        reportCatalogRefreshFailure(
          listLabelError,
          "List labels",
          listLabelError instanceof Error
            ? listLabelError.message
            : "List labels could not be loaded."
        );
      });
    return () => controller.abort();
  }, [
    activeLists,
    catalogListLabelOverlay,
    mode,
    queuedListIds,
    quickAddReplica,
    refreshRevision,
    reportCatalogRefreshFailure,
    serverFetch
  ]);

  useEffect(() => {
    if (mode === "mock") {
      const mockLabels = new Map<string, TaskLibraryLabel>();
      for (const task of mockTasksRef.current) {
        task.labelIds?.forEach((id, index) => {
          const name = task.labels?.[index] ?? `Label ${index + 1}`;
          mockLabels.set(id, {
            id,
            name,
            normalizedName: name.trim().toLocaleLowerCase("en"),
            colorToken: "stone",
            archived: false,
            version: 1
          });
        });
      }
      setLabels([...mockLabels.values()]);
      setMetadataLoading(false);
      return;
    }

    const controller = new AbortController();
    if (refreshRevision === 0) setMetadataLoading(true);
    const request = (path: string) =>
      serverFetch(path, {
        cache: "no-store",
        signal: controller.signal
      });
    void Promise.all([
      request("/api/task-system/labels?archived=false").then((response) =>
        readJson<{ labels: TaskLibraryLabel[] }>(response)
      ),
      request("/api/task-system/labels?archived=true").then((response) =>
        readJson<{ labels: TaskLibraryLabel[] }>(response)
      ),
      request("/api/task-system/saved-views?archived=false").then((response) =>
        readJson<{ views: TaskLibrarySavedView[] }>(response)
      ),
      request("/api/task-system/saved-views?archived=true").then((response) =>
        readJson<{ views: TaskLibrarySavedView[] }>(response)
      )
    ])
      .then(([activeLabelsPayload, archivedLabelsPayload, activePayload, archivedPayload]) => {
        const loadedLabels = [...activeLabelsPayload.labels, ...archivedLabelsPayload.labels].map(
          (label) => withLabelCustomIconUrl(label)
        );
        setLabels(loadedLabels);
        void quickAddReplica
          .updateTaskMetadataCatalog({ globalLabels: loadedLabels })
          .catch(() => undefined);
        setSavedViews([...activePayload.views, ...archivedPayload.views]);
      })
      .catch((metadataError: unknown) => {
        if (metadataError instanceof DOMException && metadataError.name === "AbortError") return;
        reportCatalogRefreshFailure(
          metadataError,
          "Labels",
          metadataError instanceof Error
            ? metadataError.message
            : "Labels and saved views could not be loaded."
        );
      })
      .finally(() => setMetadataLoading(false));
    return () => controller.abort();
  }, [mode, quickAddReplica, refreshRevision, reportCatalogRefreshFailure, serverFetch]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: navigation setters returned by the focused hook are stable.
  useEffect(() => {
    if (!activeSavedViewId) {
      hydratedSavedViewIdRef.current = null;
      return;
    }
    if (metadataLoading || hydratedSavedViewIdRef.current === activeSavedViewId) return;
    const savedView = savedViews.find(({ id }) => id === activeSavedViewId);
    if (!savedView || savedView.archived) {
      if (savedViews.length > 0) {
        queueMicrotask(() =>
          setViewError(
            savedView?.archived
              ? `“${savedView.name}” is archived. Restore it before opening this view.`
              : "The saved view is unavailable. Its filters were not broadened."
          )
        );
      }
      return;
    }
    const resolved = urlStateFromSavedView(savedView);
    if ("error" in resolved) {
      queueMicrotask(() => setViewError(resolved.error));
      return;
    }
    hydratedSavedViewIdRef.current = savedView.id;
    queueMicrotask(() => {
      setSelectedView(resolved.view);
      setQueryDraft(resolved.state.query);
      setQuery(resolved.state.query);
      setPriorityFilters(resolved.state.priorities);
      setListFilterIds(resolved.state.listIds);
      setIncludeDescendants(resolved.state.includeDescendants === true);
      setPlacementFilter(resolved.state.placement);
      setDueFilter(resolved.state.due);
      setPlannedDateFilter(resolved.state.plannedDate);
      setDueDateFilter(resolved.state.dueDate);
      setCompletionFilter(resolved.state.completion);
      setLabelIds(resolved.state.labelIds);
      setLabelMatch(resolved.state.labelMatch);
      setSort(resolved.state.sort);
      setFiltersOpen(true);
      setAdvancedFiltersOpen(
        resolved.state.listIds.length > 0 ||
          resolved.state.priorities.length > 1 ||
          resolved.state.plannedDate !== null ||
          resolved.state.dueDate !== null ||
          resolved.state.completion !== "any"
      );
      setViewError(null);
    });
  }, [activeSavedViewId, metadataLoading, savedViews]);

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
        quickAddReadOnly
      ) {
        return;
      }
      event.preventDefault();
      quickAddTriggerRef.current =
        Array.from(document.querySelectorAll<HTMLButtonElement>("[data-quick-add-trigger]")).find(
          (trigger) => trigger.getClientRects().length > 0
        ) ?? null;
      setQuickAddOpen(true);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [quickAddReadOnly]);

  // Reads the latest tasks, selection, and commands when a key is pressed, so the listener below
  // is added once instead of after every render.
  const onTaskShortcut = useEffectEvent((event: KeyboardEvent) => {
    const action = taskKeyboardShortcutAction(event);
    if (!action || isEditableTarget(event.target)) return;

    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const trigger = target.closest<HTMLElement>(
      '[data-slot="context-menu-trigger"][data-task-selection-id]'
    );
    if (!trigger || !taskSelectionScopeRef.current?.contains(trigger)) return;

    const taskId = trigger.dataset.taskSelectionId;
    const task = tasksRef.current.find((candidate) => candidate.id === taskId);
    if (!task) return;

    if (action === "open-actions") {
      if (!desktopFinePointer || selectedView === "trash") return;
      event.preventDefault();
      openTaskContextMenuFromKeyboard(trigger);
      return;
    }

    if (action === "copy-markdown") {
      event.preventDefault();
      const tasksToCopy = selectedTaskIds.has(task.id) ? selectedTasksInVisibleOrder() : [task];
      void copyTasksToClipboard(tasksToCopy, "markdown")
        .then(() => {
          setStatusMessage(
            `Copied ${tasksToCopy.length} ${tasksToCopy.length === 1 ? "task" : "tasks"} as Markdown.`
          );
        })
        .catch(() => {
          setStatusMessage("The selected tasks could not be copied. Nothing was copied.");
        });
      return;
    }

    event.preventDefault();
    const mutationDisabled =
      taskViewReadOnly ||
      selectedView === "trash" ||
      pendingTaskId === task.id ||
      batchSavingTaskIds.has(task.id);
    if (mutationDisabled) {
      setStatusMessage("Task changes are currently unavailable.");
      return;
    }

    if (action === "toggle-completion") {
      if (selectedTaskIds.has(task.id) && selectedTaskIds.size > 1) {
        void toggleSelectedTasksCompletion();
      } else {
        void mutateTask(task, "complete", { completed: !task.completed });
      }
      return;
    }

    if (action === "move-tomorrow") {
      const tomorrow = planningOptions.find((option) => option.label === "Tomorrow")?.value;
      if (!tomorrow) return;
      if (selectedTaskIds.has(task.id) && selectedTaskIds.size > 1) {
        void moveSelectedTasks(tomorrow);
      } else {
        void moveInspectedTask(task, tomorrow);
      }
    }
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onTaskShortcut(event);
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: selection refs and setters returned by the shared hook are stable.
  useEffect(() => {
    if (!desktopFinePointer || selectedTaskIds.size === 0) return;

    function onSelectionKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        clearTaskSelection();
        setStatusMessage("Task selection cleared.");
        return;
      }
      if (isEditableTarget(event.target)) return;
      if (event.defaultPrevented) return;
      if (
        event.key.toLocaleLowerCase() !== "a" ||
        (!event.metaKey && !event.ctrlKey) ||
        event.altKey ||
        event.shiftKey
      ) {
        return;
      }

      const taskIds = visibleTaskIds(taskSelectionScopeRef.current);
      if (taskIds.length === 0) return;
      event.preventDefault();
      selectedTaskOrderRef.current = null;
      setSelectionMode(true);
      setSelectedTaskIds(new Set(taskIds));
      setStatusMessage(`${taskIds.length} tasks selected.`);
    }

    document.addEventListener("keydown", onSelectionKeyDown);
    return () => document.removeEventListener("keydown", onSelectionKeyDown);
  }, [clearTaskSelection, desktopFinePointer, selectedTaskIds.size]);

  useEffect(() => {
    function restoreInspectorFromHistory(taskId: string): boolean {
      const task = [...tasksRef.current, ...braindumpTasksRef.current].find(
        (candidate) => candidate.id === taskId
      );
      if (!task) return false;
      inspectorFocusSnapshotRef.current ??= captureTaskLibraryTaskFocus(task.id);
      setInspectedTask(task);
      return true;
    }

    function handlePopState() {
      const urlHasTask = taskInspectorUrlHasTask(window.location.href);
      const urlTaskId = taskInspectorUrlTaskId(window.location.href);
      if (urlTaskId) {
        if (restoreInspectorFromHistory(urlTaskId)) {
          if (taskInspectorHistoryTaskId(window.history.state) !== urlTaskId) {
            replaceTaskInspectorHistory(urlTaskId);
          }
          return;
        }
        clearTaskInspectorHistory();
      } else if (urlHasTask || taskInspectorHistoryTaskId(window.history.state)) {
        clearTaskInspectorHistory();
      }

      const closingTask = inspectedTaskRef.current;
      if (!closingTask) return;
      const focusSnapshot =
        inspectorFocusSnapshotRef.current ?? captureTaskLibraryTaskFocus(closingTask.id);
      blurTaskInspectorFocus();
      setInspectedTask(null);
      const trigger = inspectorTriggerRef.current;
      inspectorTriggerRef.current = null;
      if (trigger) {
        requestAnimationFrame(() => {
          if (trigger.isConnected) trigger.focus();
        });
      } else if (focusSnapshot) {
        restoreTaskLibraryCapturedFocus(focusSnapshot);
      }
    }

    window.addEventListener("popstate", handlePopState);
    const initialUrlHasTask = taskInspectorUrlHasTask(window.location.href);
    const initialTaskId = taskInspectorUrlTaskId(window.location.href);
    if (initialTaskId) {
      if (!restoreInspectorFromHistory(initialTaskId)) {
        clearTaskInspectorHistory();
      } else if (taskInspectorHistoryTaskId(window.history.state) !== initialTaskId) {
        establishTaskInspectorHistory(initialTaskId);
      }
    } else if (initialUrlHasTask || taskInspectorHistoryTaskId(window.history.state)) {
      clearTaskInspectorHistory();
    }
    return () => window.removeEventListener("popstate", handlePopState);
  }, [setInspectedTask]);

  useEffect(() => {
    function restorePaginationWindow() {
      const location = new URL(window.location.href);
      const pageCount = taskLibraryPageCount(location.searchParams.get("pages"));
      location.searchParams.delete("pages");
      const expected = new URL(
        taskLibraryUrl(selectedView, {
          query,
          priorities: priorityFilters,
          listIds: listFilterIds,
          includeDescendants,
          placement: placementFilter,
          due: dueFilter,
          plannedDate: plannedDateFilter,
          dueDate: dueDateFilter,
          completion: completionFilter,
          labelIds,
          labelMatch,
          sort,
          savedViewId: activeSavedViewId
        }),
        window.location.origin
      );
      if (location.pathname !== expected.pathname || location.search !== expected.search) return;
      if (
        pageCount === requestedTaskPageCountRef.current &&
        pageCount === loadedTaskPageCountRef.current
      ) {
        return;
      }
      requestedTaskPageCountRef.current = pageCount;
      void loadTasks({ pageCount, restoreWindow: true });
    }

    window.addEventListener("popstate", restorePaginationWindow);
    return () => window.removeEventListener("popstate", restorePaginationWindow);
  }, [
    activeSavedViewId,
    completionFilter,
    dueDateFilter,
    dueFilter,
    labelIds,
    labelMatch,
    listFilterIds,
    loadTasks,
    placementFilter,
    plannedDateFilter,
    priorityFilters,
    query,
    selectedView,
    sort,
    includeDescendants
  ]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: URL restoration intentionally uses stable setters exposed by the navigation hook.
  useEffect(() => {
    if (mode !== "mock") return;
    function restoreUrlState() {
      const rawView = decodeURIComponent(window.location.pathname.split("/").at(-1) ?? "");
      const nextView =
        TASK_LIBRARY_VIEWS.includes(rawView as (typeof TASK_LIBRARY_VIEWS)[number]) ||
        rawView.startsWith("list:")
          ? (rawView as TaskLibraryView)
          : "today";
      const parameters = new URLSearchParams(window.location.search);
      setFiltersOpen(
        [
          "query",
          "priority",
          "list",
          "placement",
          "due",
          "plannedDate",
          "dueDate",
          "completion",
          "label",
          "sort",
          "saved"
        ].some((parameter) => parameters.has(parameter))
      );
      const nextPriorities = parameters
        .getAll("priority")
        .filter((priority): priority is TaskLibraryPriority =>
          ["none", "low", "medium", "high"].includes(priority)
        );
      const nextPlacement = parameters.get("placement");
      const nextDue = parameters.get("due");
      const nextSort = parameters.get("sort");
      setRetainArchivedLabelsHeading(false);
      clearTaskSelection();
      setCompletedGroupExpanded(true);
      if (!taskInspectorUrlTaskId(window.location.href)) setInspectedTask(null);
      setSelectedView(nextView);
      setQueryDraft(parameters.get("query") ?? "");
      setQuery(parameters.get("query") ?? "");
      setPriorityFilters([...new Set(nextPriorities)]);
      setListFilterIds(
        [...new Set(parameters.getAll("list"))].filter((listId) => /^[0-9a-f-]{36}$/i.test(listId))
      );
      setPlacementFilter(
        ["unscheduled", "planned", "backlog"].includes(nextPlacement ?? "")
          ? (nextPlacement as TaskLibraryPlacementFilter)
          : "any"
      );
      setDueFilter(
        ["none", "overdue", "today", "upcoming"].includes(nextDue ?? "")
          ? (nextDue as TaskLibraryDueFilter)
          : "any"
      );
      setPlannedDateFilter(clientDateCriterionFromUrl(parameters, "planned"));
      setDueDateFilter(clientDateCriterionFromUrl(parameters, "dueDate"));
      setCompletionFilter(
        parameters.get("completion") === "active" || parameters.get("completion") === "completed"
          ? (parameters.get("completion") as TaskLibraryCompletionFilter)
          : "any"
      );
      setLabelIds(parameters.getAll("label"));
      setLabelMatch(parameters.get("labelMatch") === "all" ? "all" : "any");
      setSort(
        [
          "title_asc",
          "planned_asc",
          "due_asc",
          "priority_desc",
          "status_asc",
          "completed_desc",
          "created_desc"
        ].includes(nextSort ?? "")
          ? (nextSort as TaskLibrarySort)
          : "default"
      );
      setActiveSavedViewId(parameters.get("saved"));
      const pageCount = taskLibraryPageCount(parameters.get("pages"));
      requestedTaskPageCountRef.current = pageCount;
      loadedTaskPageCountRef.current = pageCount;
      setNextCursor(null);
    }
    window.addEventListener("popstate", restoreUrlState);
    return () => window.removeEventListener("popstate", restoreUrlState);
  }, [clearTaskSelection, mode, setInspectedTask]);

  const requestTasksRevalidation = useActivePageRevalidation({
    enabled: mode === "live",
    blocked:
      // A server page loaded while the replica outbox is not empty predates the
      // owner's latest local change and would replay it back into the list.
      localReplicaSnapshot.pendingCount > 0 ||
      pendingTaskId !== null ||
      batchSaving ||
      listSaving ||
      listLabelSaving ||
      labelSaving ||
      savedViewSaving ||
      selectingAllFiltered ||
      loadingMore,
    onRevalidate: () => loadTasks({ background: true })
  });

  useEffect(() => {
    if (mode !== "live") return;
    window.addEventListener("uredan:task-system-changed", requestTasksRevalidation);
    return () => {
      window.removeEventListener("uredan:task-system-changed", requestTasksRevalidation);
    };
  }, [mode, requestTasksRevalidation]);

  const selectedList = selectedView.startsWith("list:")
    ? lists.find((list) => list.id === selectedView.slice("list:".length))
    : undefined;
  const selectedListLabels = selectedList
    ? listLabels.filter((label) => label.listId === selectedList.id)
    : [];
  const selectedSavedView =
    activeSavedViewId === null
      ? undefined
      : savedViews.find((view) => view.id === activeSavedViewId && !view.archived);
  const selectedLabel =
    labelIds.length === 1 ? activeLabels.find((label) => label.id === labelIds[0]) : undefined;
  const selectedPriorityFilter = priorityFilters.length === 1 ? priorityFilters[0] : undefined;
  const viewCopy = selectedSavedView
    ? {
        title: selectedSavedView.name,
        description: "A saved, URL-addressable task-library filter."
      }
    : selectedLabel && selectedView === "all"
      ? {
          title: selectedLabel.name,
          description: "Tasks with this label, independent of List and planning placement."
        }
      : selectedList
        ? {
            title: selectedList.name,
            description: "List membership does not change planned or due dates."
          }
        : VIEW_COPY[selectedView as (typeof TASK_LIBRARY_VIEWS)[number]];
  const taskViewComposer = useMemo(() => {
    const configuration = taskViewComposerConfiguration(
      selectedView,
      {
        query,
        priorities: priorityFilters,
        listIds: listFilterIds,
        includeDescendants,
        placement: placementFilter,
        due: dueFilter,
        plannedDate: plannedDateFilter,
        dueDate: dueDateFilter,
        completion: completionFilter,
        labelIds,
        labelMatch,
        sort,
        savedViewId: activeSavedViewId
      },
      today,
      viewCopy?.title ?? "Tasks",
      {
        activeListIds: activeLists.map(({ id }) => id),
        activeLabels: allActiveLabels
      }
    );
    return configuration;
  }, [
    activeLists,
    activeSavedViewId,
    allActiveLabels,
    completionFilter,
    dueDateFilter,
    dueFilter,
    labelIds,
    labelMatch,
    listFilterIds,
    placementFilter,
    plannedDateFilter,
    priorityFilters,
    query,
    selectedView,
    sort,
    today,
    viewCopy?.title,
    includeDescendants
  ]);
  const currentAvailableWorkDestination = useMemo<AvailableWorkDestinationInput | null>(() => {
    if (!taskViewComposer || activeSavedViewId || query.trim()) return null;
    const inherited = taskViewComposer.inheritedDraft;
    const hasLabels = inherited.labelIds.length > 0;
    const hasDueDate = inherited.dueDate !== null;
    const hasList = inherited.listId !== null;
    const hasPriority = inherited.priority !== undefined && inherited.priority !== "none";
    if (
      selectedView === "today" &&
      !hasLabels &&
      !hasDueDate &&
      !hasList &&
      !hasPriority &&
      taskViewComposer.plannedDestination === today
    ) {
      return { kind: "today" };
    }
    if (
      selectedView === "important" &&
      !hasLabels &&
      !hasDueDate &&
      !hasList &&
      inherited.priority === "high" &&
      taskViewComposer.plannedDestination === null
    ) {
      return { kind: "important" };
    }
    if (
      selectedListId &&
      inherited.listId === selectedListId &&
      !hasLabels &&
      !hasDueDate &&
      !hasPriority &&
      taskViewComposer.plannedDestination === null
    ) {
      return { kind: "list", listId: selectedListId };
    }
    if (
      selectedView === "all" &&
      !hasLabels &&
      !hasDueDate &&
      !hasList &&
      !hasPriority &&
      taskViewComposer.plannedDestination === null
    ) {
      return { kind: "all_tasks" };
    }
    return null;
  }, [activeSavedViewId, query, selectedListId, selectedView, taskViewComposer, today]);
  const availableWorkDestinations = useMemo(
    () => [
      ...(currentAvailableWorkDestination
        ? [
            {
              id: "current-view",
              label: viewCopy?.title ?? "Current view",
              destination: currentAvailableWorkDestination
            }
          ]
        : []),
      { id: "braindump", label: "Braindump", destination: { kind: "braindump" as const } },
      {
        id: "today",
        label: "Today",
        destination: { kind: "today" as const }
      },
      { id: "important", label: "Important", destination: { kind: "important" as const } },
      ...activeLists.map((list) => ({
        id: `list:${list.id}`,
        label: list.name,
        destination: { kind: "list" as const, listId: list.id }
      }))
    ],
    [activeLists, currentAvailableWorkDestination, viewCopy?.title]
  );
  const availableWorkAdditionalDestinations = useMemo(() => {
    const seen = new Set<string>();
    return availableWorkDestinations.filter(({ destination }) => {
      if (destination.kind === "braindump" || destination.kind === "today") return false;
      const key = destination.kind === "list" ? `list:${destination.listId}` : destination.kind;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [availableWorkDestinations]);
  const availableWorkDefaultDestination = currentAvailableWorkDestination ?? {
    kind: "braindump" as const
  };
  const availableWorkDefaultDestinationLabel = currentAvailableWorkDestination
    ? (viewCopy?.title ?? "Current view")
    : "Braindump";
  const availableWork = useAvailableWork({
    enabled: workSourcesEnabled && mode === "live" && !offlineRestore,
    seenStateIdentity: user.id ?? null,
    defaultDestination: availableWorkDefaultDestination,
    destinations: availableWorkDestinations,
    onTaskCreated: async (taskId) => {
      mergeTaskLocally(await loadTaskSystemTask(taskId));
      setRefreshRevision((current) => current + 1);
      setStatusMessage("Added a task from GitHub.");
    }
  });
  const linearCaptureFeedback = useLinearCaptureFeedback({
    host: "tasks",
    enabled:
      (linearWorkSourcesEnabled || azureDevOpsWorkSourcesEnabled) &&
      mode === "live" &&
      !offlineRestore,
    ownerId: user.id ?? null,
    onTaskLoaded: (task) => {
      mergeTaskLocally(task);
      setRefreshRevision((current) => current + 1);
    },
    onOpenTask: (task, restoreFocus) => {
      openTaskInspector(task);
      linearCaptureInspectorReturnFocusRef.current = restoreFocus;
    },
    onViewTrash: () => router.push("/tasks/trash"),
    announce: setStatusMessage
  });
  const linearAvailableWork = useLinearAvailableWork({
    enabled: linearWorkSourcesEnabled && mode === "live" && !offlineRestore,
    ownerId: user.id ?? null,
    defaultDestination: currentAvailableWorkDestination,
    destinations: availableWorkDestinations,
    onCaptureResult: linearCaptureFeedback
  });
  const azureDevOpsAvailableWork = useAzureDevOpsAvailableWork({
    enabled: azureDevOpsWorkSourcesEnabled && mode === "live" && !offlineRestore,
    ownerId: user.id ?? null,
    defaultDestination: currentAvailableWorkDestination,
    destinations: availableWorkDestinations,
    onCaptureResult: linearCaptureFeedback
  });
  useTaskSourceUnlinkRevalidation({
    mode,
    ownerId: offlineReplicaOwnerId ?? null,
    onConfirmed: async (taskId, linkId) => {
      linearAvailableWork.releaseCapturedLink(taskId, linkId);
      azureDevOpsAvailableWork.releaseCapturedLink(taskId, linkId);
      try {
        if (offlineCaptureEnabled) await quickAddReplica.sync();
      } finally {
        setRefreshRevision((current) => current + 1);
      }
    }
  });
  const githubAvailable = workSourcesEnabled && availableWork.sourcesConfigured;
  const linearAvailable =
    linearWorkSourcesEnabled &&
    (linearAvailableWork.sourcesConfigured || linearAvailableWork.hasPendingCaptures);
  const azureDevOpsAvailable =
    azureDevOpsWorkSourcesEnabled &&
    (azureDevOpsAvailableWork.sourcesConfigured || azureDevOpsAvailableWork.hasPendingCaptures);
  const activeWorkRailMode =
    (workRailMode === "github" && githubAvailable) ||
    (workRailMode === "linear" && linearAvailable) ||
    (workRailMode === "azure_devops" && azureDevOpsAvailable)
      ? workRailMode
      : "braindump";
  const workSourceFocus = useWorkSourceRailFocus("tasks", activeWorkRailMode);
  // One native drag controller serves whichever provider rail is active.
  const azureRailActive = activeWorkRailMode === "azure_devops";
  const dragSource = azureRailActive ? azureDevOpsAvailableWork : linearAvailableWork;
  const linearWorkDragEnabled =
    (azureRailActive ? azureDevOpsWorkSourcesEnabled : linearWorkSourcesEnabled) &&
    mode === "live" &&
    !offlineRestore &&
    !taskViewReadOnly &&
    !quickAddOffline &&
    desktopFinePointer &&
    (activeWorkRailMode === "linear" || azureRailActive) &&
    dragSource.loaded &&
    !dragSource.loading &&
    !dragSource.error;
  const linearWorkDrag = useLinearWorkDrag({
    host: "tasks",
    panelId: azureRailActive ? "tasks-azure-devops-available-work" : undefined,
    ownerId: user.id ?? null,
    scopeKey: JSON.stringify([
      activeWorkRailMode,
      dragSource.filters,
      selectedView,
      taskQueryIdentity,
      currentAvailableWorkDestination
    ]),
    enabled: linearWorkDragEnabled,
    root: taskSelectionScopeRef,
    items: dragSource.items,
    blockedItemIds: Object.keys(dragSource.captureStates),
    resolveDestination: (target) => {
      const root = taskSelectionScopeRef.current;
      return root
        ? linearTasksDropDestination({
            target,
            root,
            destination: currentAvailableWorkDestination,
            destinationLabel: availableWorkDefaultDestinationLabel,
            tasks: tasksRef.current
          })
        : null;
    },
    capture: (item, destination) =>
      item.provider === "azure_devops"
        ? azureDevOpsAvailableWork.createTask(item, destination)
        : linearAvailableWork.createTask(item, destination),
    announce: setStatusMessage
  });
  const workSourceNavigation = (
    <WorkSourceTabs
      value={activeWorkRailMode}
      tabs={[
        {
          id: "braindump",
          label: "Braindump",
          icon: <InboxIcon />,
          panelId: "tasks-desktop-braindump-content",
          dropDestination: linearWorkDrag.active,
          dropTarget: linearWorkDrag.destination?.key === "braindump"
        },
        ...(githubAvailable
          ? [
              {
                id: "github",
                label: "GitHub",
                icon: <GitHubIcon />,
                panelId: "tasks-available-work-content",
                hasNewItems: availableWork.hasUnseenItems
              }
            ]
          : []),
        ...(linearAvailable
          ? [
              {
                id: "linear",
                label: "Linear",
                icon: <LayersIcon />,
                panelId: "tasks-linear-available-work-content",
                hasNewItems: linearAvailableWork.hasUnseenItems
              }
            ]
          : []),
        ...(azureDevOpsAvailable
          ? [
              {
                id: "azure_devops",
                label: "Azure DevOps",
                icon: <ClipboardListIcon />,
                panelId: "tasks-azure-devops-available-work-content",
                hasNewItems: azureDevOpsAvailableWork.hasUnseenItems
              }
            ]
          : [])
      ]}
      onValueChange={(value) => {
        if (
          value === "braindump" ||
          (value === "github" && githubAvailable) ||
          (value === "linear" && linearAvailable) ||
          (value === "azure_devops" && azureDevOpsAvailable)
        ) {
          setWorkRailMode(value);
          requestAnimationFrame(() => {
            document.querySelector<HTMLElement>(`[data-work-source-tab="${value}"]`)?.focus();
          });
        }
      }}
    />
  );

  useEffect(() => {
    if (activeWorkRailMode !== "github") {
      availableWork.clearNewItemIndicators();
      return;
    }
    if (!availableWork.loaded || availableWork.loading || availableWork.error) {
      return;
    }
    availableWork.markRenderedItemsSeen(availableWork.items);
  }, [
    activeWorkRailMode,
    availableWork.clearNewItemIndicators,
    availableWork.error,
    availableWork.items,
    availableWork.loaded,
    availableWork.loading,
    availableWork.markRenderedItemsSeen
  ]);

  useEffect(() => {
    if (activeWorkRailMode !== "linear") {
      linearAvailableWork.clearNewItemIndicators();
      return;
    }
    if (!linearAvailableWork.loaded || linearAvailableWork.loading || linearAvailableWork.error)
      return;
    linearAvailableWork.markRenderedItemsSeen(linearAvailableWork.items);
  }, [
    activeWorkRailMode,
    linearAvailableWork.clearNewItemIndicators,
    linearAvailableWork.error,
    linearAvailableWork.items,
    linearAvailableWork.loaded,
    linearAvailableWork.loading,
    linearAvailableWork.markRenderedItemsSeen
  ]);

  useEffect(() => {
    if (activeWorkRailMode !== "azure_devops") {
      azureDevOpsAvailableWork.clearNewItemIndicators();
      return;
    }
    if (
      !azureDevOpsAvailableWork.loaded ||
      azureDevOpsAvailableWork.loading ||
      azureDevOpsAvailableWork.error
    )
      return;
    azureDevOpsAvailableWork.markRenderedItemsSeen(azureDevOpsAvailableWork.items);
  }, [
    activeWorkRailMode,
    azureDevOpsAvailableWork.clearNewItemIndicators,
    azureDevOpsAvailableWork.error,
    azureDevOpsAvailableWork.items,
    azureDevOpsAvailableWork.loaded,
    azureDevOpsAvailableWork.loading,
    azureDevOpsAvailableWork.markRenderedItemsSeen
  ]);

  const acceptsAvailableWorkDrops =
    workSourcesEnabled && !taskViewReadOnly && currentAvailableWorkDestination !== null;
  // Reads the latest items, destination, and `createTask` when an item is dropped. They change
  // with `availableWork`, which is a new object on every render, so the listeners below must not
  // depend on it.
  const onAvailableWorkDrop = useEffectEvent((event: DragEvent) => {
    if (!currentAvailableWorkDestination) return;
    const itemId = event.dataTransfer?.getData(AVAILABLE_WORK_DRAG_TYPE);
    const target = event.target instanceof Element ? event.target : null;
    const taskRow = target?.closest<HTMLElement>("[data-task-library-task]");
    const taskId = taskRow?.dataset.taskLibraryTask;
    const item = availableWork.items.find((candidate) => candidate.id === itemId);
    if (!item || !target?.closest("[data-task-library-group]")) return;
    event.preventDefault();
    void availableWork.createTask(item, {
      ...currentAvailableWorkDestination,
      ...(taskId ? { beforeTaskId: taskId } : {})
    });
  });
  useEffect(() => {
    if (!acceptsAvailableWorkDrops) return;
    const onDragOver = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes(AVAILABLE_WORK_DRAG_TYPE)) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => onAvailableWorkDrop(event);
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("drop", onDrop);
    };
  }, [acceptsAvailableWorkDrops]);

  function updateTaskViewComposerDraft(
    value: Parameters<typeof taskCreationDrafts.setContextualDraft>[1]
  ) {
    if (!taskViewComposer) return;
    const current = taskCreationDrafts.contextualDraft(taskViewComposer.destinationId);
    const firstTitleEntry =
      current.updatedAt === "1970-01-01T00:00:00.000Z" && Boolean(value.title.trim());
    taskCreationDrafts.setContextualDraft(
      taskViewComposer.destinationId,
      firstTitleEntry
        ? {
            ...value,
            priority: taskViewComposer.inheritedDraft.priority,
            listId: taskViewComposer.inheritedDraft.listId,
            dueDate: taskViewComposer.inheritedDraft.dueDate,
            labelIds: taskViewComposer.inheritedDraft.labelIds
          }
        : value
    );
  }

  async function createTaskInSelectedView(
    title: string,
    options: TaskComposerSubmitOptions,
    operationKeys: TaskComposerOperationKeys
  ): Promise<QuickAddSubmitResult> {
    if (!taskViewComposer) return;
    return createQuickTask(
      {
        title,
        listId: options.listId,
        plannedDestination: taskViewComposer.plannedDestination,
        dueDate: options.dueDate,
        dueTime: null,
        priority: options.priority,
        plannedMinutes: options.plannedMinutes,
        labelIds: options.labelIds
      },
      operationKeys,
      options.attachments
    );
  }

  function navigateToView(nextId: string) {
    setError(null);
    setRetainArchivedLabelsHeading(false);
    clearTaskSelection();
    setCompletedGroupExpanded(true);
    setInspectedTask(null);
    closeManagementEditors(false);
    if (nextId.startsWith("label:")) {
      const labelId = nextId.slice("label:".length);
      const label = activeLabels.find((candidate) => candidate.id === labelId);
      if (!label) {
        setViewError("The label is unavailable.");
        return;
      }
      const state = currentUrlState({
        labelIds: [label.id],
        labelMatch: "any",
        savedViewId: null
      });
      setSelectedView("all");
      setLabelIds([label.id]);
      setLabelMatch("any");
      setFiltersOpen(true);
      setActiveSavedViewId(null);
      resetTaskPageWindow();
      setViewError(null);
      pushLibraryUrl(taskLibraryUrl("all", state));
      return;
    }
    if (nextId.startsWith("saved:")) {
      const savedView = activeSavedViews.find(
        (candidate) => candidate.id === nextId.slice("saved:".length)
      );
      if (!savedView) {
        setViewError("The saved view is unavailable.");
        return;
      }
      const resolved = urlStateFromSavedView(savedView);
      if ("error" in resolved) {
        setViewError(resolved.error);
        return;
      }
      setSelectedView(resolved.view);
      setQueryDraft(resolved.state.query);
      setQuery(resolved.state.query);
      setPriorityFilters(resolved.state.priorities);
      setListFilterIds(resolved.state.listIds);
      setIncludeDescendants(resolved.state.includeDescendants === true);
      setPlacementFilter(resolved.state.placement);
      setDueFilter(resolved.state.due);
      setPlannedDateFilter(resolved.state.plannedDate);
      setDueDateFilter(resolved.state.dueDate);
      setCompletionFilter(resolved.state.completion);
      setAdvancedFiltersOpen(
        resolved.state.listIds.length > 0 ||
          resolved.state.priorities.length > 1 ||
          resolved.state.plannedDate !== null ||
          resolved.state.dueDate !== null ||
          resolved.state.completion !== "any"
      );
      setLabelIds(resolved.state.labelIds);
      setLabelMatch(resolved.state.labelMatch);
      setSort(resolved.state.sort);
      setFiltersOpen(true);
      hydratedSavedViewIdRef.current = savedView.id;
      setActiveSavedViewId(savedView.id);
      resetTaskPageWindow();
      setViewError(null);
      pushLibraryUrl(taskLibraryUrl(resolved.view, resolved.state));
      return;
    }
    const nextView = nextId as TaskLibraryView;
    setSelectedView(nextView);
    setActiveSavedViewId(null);
    setIncludeDescendants(false);
    resetTaskPageWindow();
    pushLibraryUrl(
      taskLibraryUrl(nextView, currentUrlState({ savedViewId: null, includeDescendants: false }))
    );
  }

  function updateSmartViewVisibility(viewId: PredefinedSmartViewId, hidden: boolean) {
    const nextHidden = new Set(hiddenSmartViews);
    if (hidden) nextHidden.add(viewId);
    else nextHidden.delete(viewId);
    setHiddenSmartViews(nextHidden);
    try {
      window.localStorage.setItem(
        HIDDEN_SMART_VIEWS_STORAGE_KEY,
        serializeHiddenSmartViews(nextHidden)
      );
    } catch {
      // The in-memory presentation preference remains usable when storage is unavailable.
    }

    if (hidden && selectedSavedView === undefined && selectedView === viewId) {
      const nextVisibleSmartView = SMART_VIEW_ITEMS.find(({ id }) => !nextHidden.has(id));
      const fallback = nextVisibleSmartView
        ? nextVisibleSmartView.id
        : activeSavedViews[0]
          ? `saved:${activeSavedViews[0].id}`
          : activeLists[0]
            ? `list:${activeLists[0].id}`
            : "archived";
      navigateToView(fallback);
    }
  }

  async function createList(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = listName.trim();
    if (!name || listSaving || readOnly) return;
    if (listEditsOffline) {
      setManagementError(LIST_CHANGES_OFFLINE_MESSAGE);
      return;
    }
    setListSaving(true);
    try {
      const newListId = crypto.randomUUID();
      if (mode === "mock") {
        const list: TaskLibraryList = {
          id: createMutationId(),
          name,
          icon: listIcon,
          colorToken: listColorToken,
          parentListId: null,
          sortKey: (lists.at(-1)?.sortKey ?? 0) + 1024,
          archivedAt: null,
          version: 1
        };
        setLists((current) => [...current, list]);
        navigateToView(`list:${list.id}`);
      } else if (
        await saveListChangeOnDevice((context) =>
          createListCommand(context, {
            id: newListId,
            name,
            icon: listIcon,
            colorToken: listColorToken,
            parentListId: null
          })
        )
      ) {
        navigateToView(`list:${newListId}`);
      } else {
        const { list } = await readJson<{ list: TaskLibraryList }>(
          await serverFetch("/api/task-system/lists", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              mutationId: createMutationId(),
              name,
              icon: listIcon,
              colorToken: listColorToken
            })
          })
        );
        setLists((current) => [...current, list]);
        navigateToView(`list:${list.id}`);
      }
      setListName("");
      setListIcon(null);
      setListColorToken(null);
      closeManagementEditors();
    } catch (saveError) {
      setManagementError(
        saveError instanceof Error ? saveError.message : "The List could not be created."
      );
    } finally {
      setListSaving(false);
    }
  }

  function mergeList(nextList: TaskLibraryList) {
    setLists((current) => {
      const previous = current.find((list) => list.id === nextList.id);
      const withoutUpdated = current.filter((list) => list.id !== nextList.id);
      return [
        ...withoutUpdated,
        {
          ...nextList,
          customIconUrl:
            nextList.customIconUrl === undefined
              ? (previous?.customIconUrl ?? null)
              : nextList.customIconUrl
        }
      ];
    });
  }

  /**
   * Saves a List edit on this device while the sidebar shows the replica's Lists (ADR 0055,
   * Track B): all four List kinds are advertised and the List snapshot is loaded. Null keeps
   * today's request, so nothing queues while the sidebar shows the server's Lists.
   */
  async function saveListChangeOnDevice(
    command: (context: TaskCommandContext) => Promise<ListCommandResult>
  ): Promise<CatalogList[] | null> {
    if (mode !== "live" || !listEditsSaveLocally) return null;
    const result = await command(listCommandContext);
    if (result.route === "online") return null;
    projectedLists.show(result.lists);
    setLists((current) =>
      catalogListOverlay.apply(current, result.lists, { offlineShell: offlineRestore })
    );
    return result.lists;
  }

  async function mutateList(
    list: TaskLibraryList,
    action: "rename" | "archive" | "restore",
    update?: {
      name: string;
      icon: TaskListIconName | null;
      colorToken: TaskListColorToken | null;
      parentListId: string | null;
    }
  ): Promise<TaskLibraryList> {
    if (readOnly) throw new Error("Lists are read-only.");
    if (listEditsOffline) throw new Error(LIST_CHANGES_OFFLINE_MESSAGE);
    if (mode === "mock") {
      const nextList: TaskLibraryList = {
        ...list,
        name: action === "rename" && update ? update.name : list.name,
        icon: action === "rename" && update ? update.icon : list.icon,
        colorToken: action === "rename" && update ? update.colorToken : list.colorToken,
        parentListId:
          action === "rename" && update ? update.parentListId : (list.parentListId ?? null),
        archivedAt:
          action === "archive"
            ? new Date().toISOString()
            : action === "restore"
              ? null
              : list.archivedAt,
        version: list.version + 1
      };
      mergeList(nextList);
      return nextList;
    }

    const saved = await saveListChangeOnDevice((context) =>
      action === "rename" && update
        ? editListCommand(context, list.id, update)
        : setListArchivedCommand(context, list.id, action === "archive")
    );
    if (saved) {
      const shown = saved.find(({ id }) => id === list.id);
      return shown ? libraryListFromCatalog(shown, list, { offlineShell: offlineRestore }) : list;
    }

    const { list: nextList } = await readJson<{ list: TaskLibraryList }>(
      await serverFetch(`/api/task-system/lists/${encodeURIComponent(list.id)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mutationId: createMutationId(),
          action,
          expectedVersion: list.version,
          ...(action === "rename" ? update : {})
        })
      })
    );
    mergeList(nextList);
    return nextList;
  }

  async function renameSelectedList(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = listRename.trim();
    if (!selectedList || !name || listSaving || listIconSaving || readOnly) return;
    setRenameError(null);
    setListSaving(true);
    try {
      await mutateList(selectedList, "rename", {
        name,
        icon: listRenameIcon,
        colorToken: listRenameColorToken,
        parentListId: listRenameParentId
      });
      closeManagementEditors();
      setError(null);
    } catch (failure) {
      setRenameError(failure instanceof Error ? failure.message : "The List could not be renamed.");
    } finally {
      setListSaving(false);
    }
  }

  async function setSelectedListCustomIcon(file: File | null) {
    if (!selectedList || listIconSaving || readOnly) return;
    if (mode === "live" && !offlineQuickAdd.online) {
      setManagementError("Connect to the internet to change a custom List icon.");
      return;
    }
    if (file && customIconFileRejected(file)) {
      setManagementError(CUSTOM_ICON_REJECTED_MESSAGE);
      return;
    }

    setListIconSaving(true);
    setManagementError(null);
    try {
      const encoded = file ? await readIconFile(file) : null;
      if (mode === "mock") {
        mergeList({
          ...selectedList,
          customIconUrl: encoded?.dataUrl ?? null,
          version: selectedList.version + 1
        });
        return;
      }

      const payload = await readJson<{
        listId: string;
        listVersion: number;
        hasCustomIcon: boolean;
      }>(
        await serverFetch(
          `/api/task-system/lists/${encodeURIComponent(selectedList.id)}/custom-icon`,
          {
            method: file ? "PUT" : "DELETE",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              idempotencyKey: createMutationId(),
              expectedVersion: selectedList.version,
              ...(file && encoded
                ? {
                    icon: {
                      contentType: file.type,
                      contentBase64: encoded.contentBase64,
                      byteSize: file.size
                    }
                  }
                : {})
            })
          }
        )
      );
      mergeList({
        ...selectedList,
        customIconUrl: payload.hasCustomIcon
          ? listCustomIconUrl(selectedList.id, payload.listVersion)
          : null,
        version: payload.listVersion
      });
    } catch (iconError) {
      setManagementError(
        iconError instanceof Error ? iconError.message : "The custom List icon could not be saved."
      );
    } finally {
      setListIconSaving(false);
    }
  }

  /**
   * Rejects before any request when the browser can already tell the file is unusable, then
   * writes through the same owner-scoped route for global and List labels. It throws so each
   * calling surface can show the failure on its own error line.
   */
  async function persistLabelCustomIcon(label: TaskLibraryLabel, file: File | null) {
    if (readOnly) throw new Error("Labels are read-only.");
    if (mode === "live" && !offlineQuickAdd.online) {
      throw new Error("Connect to the internet to change a custom label icon.");
    }
    if (file && customIconFileRejected(file)) throw new Error(CUSTOM_ICON_REJECTED_MESSAGE);

    setLabelIconSaving(true);
    try {
      const encoded = file ? await readIconFile(file) : null;
      const merge = label.listId ? mergeListLabel : mergeLabel;
      if (mode === "mock") {
        merge({
          ...label,
          customIconUrl: encoded?.dataUrl ?? null,
          hasCustomIcon: Boolean(encoded),
          version: label.version + 1
        });
        return;
      }

      const payload = await readJson<{
        labelId: string;
        labelVersion: number;
        hasCustomIcon: boolean;
      }>(
        await serverFetch(`/api/task-system/labels/${encodeURIComponent(label.id)}/custom-icon`, {
          method: file ? "PUT" : "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            idempotencyKey: createMutationId(),
            expectedVersion: label.version,
            ...(file && encoded
              ? {
                  icon: {
                    contentType: file.type,
                    contentBase64: encoded.contentBase64,
                    byteSize: file.size
                  }
                }
              : {})
          })
        })
      );
      merge({
        ...label,
        customIconUrl: payload.hasCustomIcon
          ? labelCustomIconUrl(label.id, payload.labelVersion)
          : null,
        hasCustomIcon: payload.hasCustomIcon,
        version: payload.labelVersion
      });
    } finally {
      setLabelIconSaving(false);
    }
  }

  async function setSelectedLabelCustomIcon(file: File | null) {
    if (!selectedLabel || labelIconSaving) return;
    setManagementError(null);
    try {
      await persistLabelCustomIcon(selectedLabel, file);
    } catch (iconError) {
      setManagementError(
        iconError instanceof Error ? iconError.message : "The custom label icon could not be saved."
      );
    }
  }

  async function archiveSelectedList() {
    if (!selectedList || listSaving || readOnly) return;
    setListSaving(true);
    try {
      const archivedList = await mutateList(selectedList, "archive");
      const undo: ListUndo = { kind: "archive", list: archivedList };
      setListUndo(undo);
      showTasksNotification(() => {
        notifications.action(`Archived List “${archivedList.name}”`, {
          id: "tasks-list-archive-undo",
          description: "Its tasks remain available in Archived items.",
          action: {
            label: "Undo",
            onClick: () => {
              notifications.dismiss("tasks-list-archive-undo");
              void undoListChange(undo);
            }
          }
        });
      });
      setError(null);
      navigateToView("all");
    } catch (archiveError) {
      setError(
        archiveError instanceof Error ? archiveError.message : "The List could not be archived."
      );
    } finally {
      setListSaving(false);
    }
  }

  async function restoreList(list: TaskLibraryList) {
    if (listSaving || readOnly) return;
    setListSaving(true);
    try {
      await mutateList(list, "restore");
      setListUndo(null);
      notifications.dismiss("tasks-list-archive-undo");
      setError(null);
      setRefreshRevision((current) => current + 1);
    } catch (restoreError) {
      setError(
        restoreError instanceof Error ? restoreError.message : "The List could not be restored."
      );
    } finally {
      setListSaving(false);
    }
  }

  async function undoListChange(change: ListUndo | null = listUndo) {
    if (!change || listSaving || readOnly) return;
    if (change.kind === "archive" ? listEditsOffline : listChangesOffline) {
      setError(LIST_CHANGES_OFFLINE_MESSAGE);
      return;
    }
    if (change.kind === "archive") {
      await restoreList(change.list);
      return;
    }

    setListSaving(true);
    try {
      const restored =
        mode === "mock"
          ? {
              ...change.list,
              archivedAt: null,
              version: 1
            }
          : (
              await readJson<{ list: TaskLibraryList }>(
                await serverFetch("/api/task-system/lists", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    mutationId: createMutationId(),
                    name: change.list.name,
                    icon: change.list.icon,
                    colorToken: change.list.colorToken,
                    parentListId: change.list.parentListId ?? null,
                    listId: change.list.id,
                    restoreMutationId: change.restoreMutationId,
                    sortKey: change.list.sortKey
                  })
                })
              )
            ).list;
      mergeList(restored);
      setListUndo(null);
      notifications.dismiss("tasks-list-remove-undo");
      setStatusMessage(`Restored empty List ${restored.name}.`);
      setError(null);
      navigateToView(`list:${restored.id}`);
    } catch (restoreError) {
      setError(
        restoreError instanceof Error
          ? restoreError.message
          : "The empty List could not be restored."
      );
    } finally {
      setListSaving(false);
    }
  }

  async function persistActiveListHierarchy(nextLists: TaskLibraryList[], message: string) {
    if (listEditsOffline) {
      setError(LIST_CHANGES_OFFLINE_MESSAGE);
      return;
    }
    const ordered = walkListHierarchy(nextLists);
    const parentByListId = Object.fromEntries(
      ordered.map((list) => [list.id, effectiveParentListId(ordered, list)])
    );
    const siblingCounts = new Map<string | null, number>();
    const withSortKeys = ordered.map((list) => {
      const parentId = parentByListId[list.id] ?? null;
      const nextIndex = (siblingCounts.get(parentId) ?? 0) + 1;
      siblingCounts.set(parentId, nextIndex);
      return {
        ...list,
        parentListId: parentId,
        sortKey: nextIndex * 1024,
        version: list.version + 1
      };
    });
    setListSaving(true);
    try {
      const move =
        mode === "live" ? singleListMove(activeLists, nextLists, selectedList?.id ?? null) : null;
      if (move && (await saveListChangeOnDevice((context) => moveListCommand(context, move)))) {
        setError(null);
        setStatusMessage(message);
        return;
      }
      let reordered: TaskLibraryList[];
      if (mode === "mock") {
        reordered = withSortKeys;
      } else {
        ({ lists: reordered } = await readJson<{ lists: TaskLibraryList[] }>(
          await serverFetch("/api/task-system/lists/reorder", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              mutationId: createMutationId(),
              listIds: ordered.map((list) => list.id),
              parentByListId,
              expectedVersions: exactListVersions(activeLists)
            })
          })
        ));
      }
      const activeIds = new Set(reordered.map(({ id }) => id));
      setLists((current) => [...reordered, ...current.filter(({ id }) => !activeIds.has(id))]);
      setError(null);
      setStatusMessage(message);
    } catch (reorderError) {
      setError(
        reorderError instanceof Error ? reorderError.message : "The Lists could not be reordered."
      );
    } finally {
      setListSaving(false);
    }
  }

  async function reorderActiveLists(
    itemIds: string[],
    placements?: TaskLibraryNavigationPlacement[]
  ) {
    if (listSaving || readOnly) return;
    const listIds = itemIds.map((itemId) => itemId.replace(/^list:/, ""));
    const byId = new Map(activeLists.map((list) => [list.id, list]));
    const nextOrder = listIds
      .map((listId) => byId.get(listId))
      .filter(Boolean) as TaskLibraryList[];
    if (nextOrder.length !== activeLists.length) return;
    const nextLists = nextOrder.map((list) => {
      const placement = placements?.find(
        (candidate) => candidate.id.replace(/^list:/, "") === list.id
      );
      if (!placement) return list;
      return {
        ...list,
        parentListId: placement.parentId ? placement.parentId.replace(/^list:/, "") : null
      };
    });
    const unchanged = nextLists.every((list, index) => {
      const current = activeLists[index];
      return (
        current?.id === list.id && (current.parentListId ?? null) === (list.parentListId ?? null)
      );
    });
    if (unchanged) return;
    await persistActiveListHierarchy(nextLists, "List order updated.");
  }

  async function moveSelectedList(direction: -1 | 1) {
    if (!selectedList || listSaving || readOnly) return;
    const nextLists = moveListAmongSiblings(activeLists, selectedList.id, direction);
    if (nextLists.every((list, index) => list.id === activeLists[index]?.id)) return;
    await persistActiveListHierarchy(nextLists, "List order updated.");
  }

  async function nestSelectedListUnderPrevious() {
    if (!selectedList || listSaving || readOnly) return;
    const previousId = previousSiblingId(activeLists, selectedList.id);
    if (!previousId || !canNestListUnder(activeLists, selectedList.id, previousId)) return;
    await persistActiveListHierarchy(
      applyListPlacement(activeLists, selectedList.id, previousId),
      "List nested."
    );
  }

  async function moveSelectedListOut() {
    if (!selectedList || listSaving || readOnly) return;
    const parentId = effectiveParentListId(activeLists, selectedList);
    if (!parentId) return;
    const parent = activeLists.find((list) => list.id === parentId);
    if (!parent) return;
    const grandparentId = effectiveParentListId(activeLists, parent);
    const parentSiblings = siblingLists(activeLists, parent.id);
    const parentIndex = parentSiblings.findIndex((list) => list.id === parent.id);
    const followingSibling = parentSiblings[parentIndex + 1];
    await persistActiveListHierarchy(
      applyListPlacement(activeLists, selectedList.id, grandparentId, followingSibling?.id ?? null),
      "List moved out."
    );
  }

  function removeListLocally(listId: string) {
    setLists((current) => {
      const removed = current.find((list) => list.id === listId);
      const parentId = removed?.parentListId ?? null;
      return current
        .filter((list) => list.id !== listId)
        .map((list) => (list.parentListId === listId ? { ...list, parentListId: parentId } : list));
    });
    mockTasksRef.current = mockTasksRef.current.map((task) =>
      task.listId === listId
        ? {
            ...task,
            listId: null,
            version: (task.version ?? 0) + 1
          }
        : task
    );
  }

  async function removeListWithScope(intent: NonNullable<typeof listRemovalIntent>) {
    if (listChangesOffline) throw new Error(LIST_CHANGES_OFFLINE_MESSAGE);
    const removalMutationId = createMutationId();
    if (mode === "live") {
      await readJson<{ listId: string; removed: boolean; unassignedTaskCount: number }>(
        await serverFetch(`/api/task-system/lists/${encodeURIComponent(intent.list.id)}`, {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            mutationId: removalMutationId,
            expectedVersion: intent.list.version,
            expectedTaskVersions: intent.expectedTaskVersions,
            unassignTasks: intent.taskCount > 0
          })
        })
      );
    }
    removeListLocally(intent.list.id);
    const undo: ListUndo | null =
      intent.taskCount === 0
        ? { kind: "remove_empty", list: intent.list, restoreMutationId: removalMutationId }
        : null;
    setListUndo(undo);
    if (undo) {
      showTasksNotification(() => {
        notifications.action(`Removed empty List “${intent.list.name}”`, {
          id: "tasks-list-remove-undo",
          description: "Undo restores the List.",
          action: {
            label: "Undo",
            onClick: () => {
              notifications.dismiss("tasks-list-remove-undo");
              void undoListChange(undo);
            }
          }
        });
      });
    }
    setListRemovalIntent(null);
    setListRemovalConfirmation("");
    setError(null);
    setStatusMessage(
      intent.taskCount > 0
        ? `Removed ${intent.list.name}. ${intent.taskCount} ${
            intent.taskCount === 1 ? "task is" : "tasks are"
          } now have no List.`
        : `Removed empty List ${intent.list.name}.`
    );
    navigateToView("all");
    setRefreshRevision((current) => current + 1);
  }

  async function prepareSelectedListRemoval() {
    if (!selectedList || destructiveChangesDisabled) return;
    if (listChangesOffline) {
      setError(LIST_CHANGES_OFFLINE_MESSAGE);
      return;
    }
    setListSaving(true);
    try {
      const scope =
        mode === "mock"
          ? {
              expectedTaskVersions: exactTaskVersions(
                mockTasksRef.current.filter((task) => task.listId === selectedList.id)
              ),
              taskCount: mockTasksRef.current.filter((task) => task.listId === selectedList.id)
                .length
            }
          : await resolveListTaskScope(selectedList.id, serverFetch);
      const intent = { list: selectedList, ...scope };
      if (scope.taskCount === 0) {
        await removeListWithScope(intent);
      } else {
        setListRemovalIntent(intent);
        setListRemovalConfirmation("");
      }
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? removeError.message
          : "The List membership could not be checked."
      );
    } finally {
      setListSaving(false);
    }
  }

  async function confirmSelectedListRemoval() {
    if (
      !listRemovalIntent ||
      listRemovalConfirmation !== listRemovalIntent.list.name ||
      destructiveChangesDisabled
    ) {
      return;
    }
    if (listChangesOffline) {
      setError(LIST_CHANGES_OFFLINE_MESSAGE);
      return;
    }
    setListSaving(true);
    try {
      await removeListWithScope(listRemovalIntent);
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? `${removeError.message} Nothing was removed. Refresh and try again.`
          : "The List was not removed."
      );
    } finally {
      setListSaving(false);
    }
  }

  async function selectAllFilteredTasks() {
    if (
      selectingAllFiltered ||
      taskViewReadOnly ||
      selectedView === "archived" ||
      selectedView === "files" ||
      selectedView === "trash"
    ) {
      return;
    }
    const controller = new AbortController();
    selectAllControllerRef.current?.abort();
    selectAllControllerRef.current = controller;
    setSelectingAllFiltered(true);
    try {
      let filteredTasks: PlannerTask[];
      if (mode === "mock") {
        filteredTasks = filterMockTasks(
          mockTasksRef.current,
          selectedView,
          query,
          today,
          filters,
          mockTrashIdsRef.current
        );
        if (filteredTasks.length > MAX_TASK_SELECTION_SIZE) {
          throw new Error(
            `Select all supports up to ${MAX_TASK_SELECTION_SIZE.toLocaleString("en-US")} tasks. Narrow the current filters and try again.`
          );
        }
      } else if (!offlineQuickAdd.online) {
        // Offline, the replica projection already holds every matching task, including changes
        // still waiting to sync; a server page would drop those.
        filteredTasks = filterMockTasks(
          localReplicaSnapshot.tasks,
          selectedView,
          query,
          today,
          filters
        );
        if (filteredTasks.length > MAX_TASK_SELECTION_SIZE) {
          throw new Error(
            `Select all supports up to ${MAX_TASK_SELECTION_SIZE.toLocaleString("en-US")} tasks. Narrow the current filters and try again.`
          );
        }
      } else {
        const parameters = taskLibraryQueryParameters(selectedView, currentUrlState(), 100);
        filteredTasks = await loadEveryTaskPage(
          parameters,
          (input, init) => serverFetch(input, { ...init, signal: controller.signal }),
          MAX_TASK_SELECTION_SIZE
        );
      }
      if (controller.signal.aborted) return;
      setTasks(filteredTasks);
      setTotal(filteredTasks.length);
      setNextCursor(null);
      setSelectedTaskIds(new Set(filteredTasks.map((task) => task.id)));
      selectedTaskOrderRef.current = filteredTasks.map((task) => task.id);
      selectionAnchorRef.current = filteredTasks.at(-1)?.id ?? null;
      setSelectionMode(true);
      setError(null);
      setStatusMessage(
        `${filteredTasks.length} ${filteredTasks.length === 1 ? "task" : "tasks"} selected from the current filters.`
      );
    } catch (selectionError) {
      if (selectionError instanceof DOMException && selectionError.name === "AbortError") return;
      setError(
        selectionError instanceof Error
          ? `${selectionError.message} The previous selection was preserved.`
          : "Filtered tasks could not be selected. The previous selection was preserved."
      );
    } finally {
      if (selectAllControllerRef.current === controller) {
        selectAllControllerRef.current = null;
        setSelectingAllFiltered(false);
      }
    }
  }

  function selectedTasksInVisibleOrder(): PlannerTask[] {
    const tasksById = new Map(
      [...tasksRef.current, ...braindumpTasksRef.current].map((task) => [task.id, task])
    );
    if (selectedTaskOrderRef.current) {
      return selectedTaskOrderRef.current.flatMap((taskId) => {
        if (!selectedTaskIds.has(taskId)) return [];
        const task = tasksById.get(taskId);
        return task ? [task] : [];
      });
    }
    return visibleTaskIds(taskSelectionScopeRef.current).flatMap((taskId) => {
      if (!selectedTaskIds.has(taskId)) return [];
      const task = tasksById.get(taskId);
      return task ? [task] : [];
    });
  }

  function handleTaskActivation(task: PlannerTask, event?: ReactMouseEvent<HTMLElement>) {
    if (event && desktopFinePointer && (event.metaKey || event.ctrlKey || event.shiftKey)) {
      event.preventDefault();
      selectedTaskOrderRef.current = null;
      const selectedIds = activateTaskSelection(task.id, event);
      setSelectionMode(selectedIds.size > 0);
      setStatusMessage(
        `${selectedIds.size} ${selectedIds.size === 1 ? "task" : "tasks"} selected.`
      );
      return;
    }

    clearTaskSelection();
    openTaskInspector(task);
  }

  function handleTaskContextMenuOpen(task: PlannerTask) {
    if (!selectedTaskIds.has(task.id)) selectedTaskOrderRef.current = null;
    const selectedIds = selectTaskForContextMenu(task.id);
    setSelectionMode(selectedIds.size > 0);
  }

  async function copySelectedTasks(format: "markdown" | "plain") {
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length === 0) return;
    try {
      await copyTasksToClipboard(selectedTasks, format);
      setStatusMessage(
        `Copied ${selectedTasks.length} ${selectedTasks.length === 1 ? "task" : "tasks"} as ${format === "markdown" ? "Markdown" : "plain text"}.`
      );
    } catch {
      setStatusMessage("The selected tasks could not be copied. Nothing was copied.");
    }
  }

  async function copyTask(task: PlannerTask, format: "markdown" | "plain") {
    try {
      await copyTasksToClipboard([task], format);
      setStatusMessage(
        `Copied ${task.title} as ${format === "markdown" ? "Markdown" : "plain text"}.`
      );
    } catch {
      setStatusMessage(`${task.title} could not be copied. Nothing was copied.`);
    }
  }

  async function openTaskInCodex(task: PlannerTask) {
    try {
      await openCodexTaskHandoff(task);
    } catch {
      setStatusMessage("The task could not be opened in Codex. Try again.");
    }
  }

  async function copyTaskForAssistant(task: PlannerTask) {
    try {
      await copyTaskAssistantHandoff(task);
      setStatusMessage("Assistant handoff copied.");
    } catch {
      setStatusMessage("The assistant handoff could not be copied. Try again.");
    }
  }

  function openGroupingDialog() {
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length < 2) return;
    setGroupingTasks(selectedTasks);
    setGroupingError(null);
    setGroupingDialogOpen(true);
  }

  async function suggestDuration(task: PlannerTask): Promise<number> {
    return suggestTaskDuration(task);
  }

  async function suggestLabels(task: PlannerTask): Promise<readonly string[]> {
    return suggestTaskLabels(task);
  }

  async function suggestGroupingTitle(): Promise<string> {
    return suggestTaskGroupingTitle(groupingTasks);
  }

  async function submitTaskGrouping(title: string) {
    if (groupingTasks.length < 2 || groupingSaving) return;
    if (mode === "mock" || (!offlineQuickAdd.online && !groupingSavesLocally)) {
      setGroupingError("Grouping tasks is unavailable while offline.");
      return;
    }
    setGroupingSaving(true);
    setGroupingError(null);
    try {
      // Saved on this device while the server advertises `group-as-checklist` (ADR 0034,
      // 2026-11-08 amendment); otherwise the online group, which needs a connection.
      const local = groupingSavesLocally
        ? await groupAsChecklistCommand(
            { replica: quickAddReplica, online: offlineQuickAdd.online },
            { sourceIds: groupingTasks.map(({ id }) => id), title, createId: createMutationId }
          )
        : { route: "online" as const };
      if (local.route === "outbox") {
        const groupedById = new Map(local.sources.map((source) => [source.id, source]));
        setTasks((current) => [
          local.parent,
          ...current
            .filter((task) => task.id !== local.parent.id)
            .map((task) => groupedById.get(task.id) ?? task)
        ]);
        for (const source of groupingTasks) removeBraindumpTaskLocally(source.id);
        mergeBraindumpTaskLocally(local.parent);
        clearTaskSelection();
        setGroupingDialogOpen(false);
        setGroupingTasks([]);
        setStatusMessage(
          `Created ${local.parent.title} with ${groupingTasks.length} checklist items.`
        );
        offlineQuickAdd.startDrain();
        openTaskInspector(local.parent);
        return;
      }
      const result = await readJson<{
        parentTaskId: string;
        parentListId: string | null;
        sourceTaskVersions: Record<string, number>;
      }>(
        await serverFetch("/api/task-system/tasks/group-as-checklist-tasks-v3", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            idempotencyKey: createMutationId(),
            parentTaskId: createMutationId(),
            title,
            sourceTaskIds: groupingTasks.map(({ id }) => id),
            expectedVersions: exactTaskVersions(groupingTasks)
          })
        })
      );
      const payload = await readJson<{ task: TaskSystemTaskPayload }>(
        await serverFetch(`/api/task-system/tasks/${encodeURIComponent(result.parentTaskId)}`, {
          cache: "no-store"
        })
      );
      const parent = taskSystemTaskToPlannerTask(payload.task);
      const sourceIds = new Set(groupingTasks.map(({ id }) => id));
      setTasks((current) => [
        parent,
        ...current
          .filter((task) => task.id !== parent.id)
          .map((task) =>
            sourceIds.has(task.id)
              ? {
                  ...task,
                  parentTaskId: parent.id,
                  listId: result.parentListId,
                  plannedDate: null,
                  backlogWeekStart: null,
                  plannedStartMinutes: null,
                  version: result.sourceTaskVersions[task.id] ?? task.version,
                  ...(task.listId === result.parentListId
                    ? {}
                    : { status: undefined, statusOptions: undefined })
                }
              : task
          )
      ]);
      for (const source of groupingTasks) removeBraindumpTaskLocally(source.id);
      mergeBraindumpTaskLocally(parent);
      clearTaskSelection();
      setGroupingDialogOpen(false);
      setGroupingTasks([]);
      setStatusMessage(`Created ${parent.title} with ${groupingTasks.length} checklist items.`);
      setRefreshRevision((current) => current + 1);
      openTaskInspector(parent);
    } catch (error) {
      setGroupingError(
        error instanceof ChecklistRuleError || error instanceof TaskCommandNeedsConnectionError
          ? error.message
          : "The tasks could not be grouped. Refresh and try again."
      );
    } finally {
      setGroupingSaving(false);
    }
  }

  async function toggleSelectedTasksCompletion() {
    const selectedTasks = selectedTasksInVisibleOrder();
    const completed = !selectedTasks.every((task) => task.completed);
    if (completed) prepareTaskCompletionSound();
    const changing = selectedTasks.filter((task) => task.completed !== completed);
    // One message for the selection: each failure on its own would announce the same alert again,
    // and a later task's success would clear an earlier failure.
    const failures: string[] = [];
    let changed = false;
    for (const task of changing) {
      changed =
        (await mutateTask(
          task,
          "complete",
          { completed },
          false,
          (message) => failures.push(message),
          false
        )) || changed;
    }
    if (failures.length > 0) {
      setError(
        changing.length === 1
          ? failures[0]!
          : `${failures.length} of ${changing.length} tasks could not be marked ${
              completed ? "complete" : "incomplete"
            }: ${[...new Set(failures)].join(" ")}`
      );
    }
    if (completed && changed) playTaskCompletionSound();
    clearTaskSelection();
  }

  function tomorrowDestinationIndex(
    destinationGroup: string,
    destinationTasks: readonly PlannerTask[],
    movingTasks: readonly PlannerTask[]
  ): number {
    // Saved preferences are refreshed in the background; a local move never waits for them.
    return placementInsertionIndex({
      destinationGroup,
      today,
      destinationTasks,
      movingTasks,
      tomorrowOrder: replicaPlannerPreferences
        ? {
            workdayStartMinutes: replicaPlannerPreferences.workingHours.startMinutes,
            planningIncrementMinutes: replicaPlannerPreferences.planningIncrementMinutes
          }
        : tomorrowPreferencesRef.current
    });
  }

  async function moveSelectedTasks(destination: string | null) {
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length === 0) return;
    const destinationGroup = destination ?? BRAINDUMP_GROUP;
    if (mode === "live") await quickAddReplica.initialize();
    const destinationTasks = (
      mode === "live" ? quickAddReplica.getSnapshot().tasks : mockTasksRef.current
    ).filter(
      (candidate) =>
        taskGroup(candidate) === destinationGroup &&
        !selectedTasks.some(({ id }) => id === candidate.id)
    );
    const firstIndex = tomorrowDestinationIndex(destinationGroup, destinationTasks, selectedTasks);
    for (const [offset, task] of selectedTasks.entries()) {
      await moveInspectedTask(task, destination, true, firstIndex + offset);
    }
    clearTaskSelection();
  }

  function toggleTaskSelection(taskId: string, selected: boolean) {
    selectionAnchorRef.current = taskId;
    setSelectedTaskIds((current) => {
      const next = new Set(current);
      if (selected) next.add(taskId);
      else next.delete(taskId);
      return next;
    });
  }

  /**
   * After List assignments upload, read the moved tasks' statuses for their new List. Skipped
   * when the sync is deferred or offline, so the old List's statuses never stick to moved tasks.
   */
  function refreshListStatusesAfterSync(assigned: readonly PlannerTask[], listId: string | null) {
    void afterReplicaSync(quickAddReplica, async () => {
      const enriched = await enrichPlannerTasksWithStatuses([...assigned]);
      for (const task of enriched) {
        const latest =
          tasksRef.current.find((candidate) => candidate.id === task.id) ??
          braindumpTasksRef.current.find((candidate) => candidate.id === task.id);
        if ((latest?.listId ?? null) === listId) mergeTaskLocally(task);
      }
    })
      .catch(() => undefined)
      .finally(() => setRefreshRevision((current) => current + 1));
  }

  async function assignSelectedTasks(listId: string | null) {
    if (batchSaving || taskViewReadOnly || selectedView === "trash") return;
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length === 0) return;
    const blockedReason = bulkListAssignmentBlockedReason(selectedTasks);
    if (blockedReason) {
      setError(blockedReason);
      return;
    }
    const targetList = listId ? activeLists.find((list) => list.id === listId) : null;
    if (listId && !targetList) {
      setError("That List is no longer available. Refresh and try again.");
      return;
    }
    const previousTasks = tasks;
    const previousMockTasks = mockTasksRef.current;
    setBatchSaving(true);
    setTasks((current) =>
      current.map((task) =>
        selectedTaskIds.has(task.id) ? { ...task, listId, version: (task.version ?? 0) + 1 } : task
      )
    );
    // Assignments that already committed, so a later failure reports partial success truthfully.
    let assignedTasks: PlannerTask[] = [];
    try {
      if (mode === "mock") {
        mockTasksRef.current = mockTasksRef.current.map((task) =>
          selectedTaskIds.has(task.id)
            ? { ...task, listId, version: (task.version ?? 0) + 1 }
            : task
        );
        assignedTasks = mockTasksRef.current.filter((task) => selectedTaskIds.has(task.id));
      } else {
        // Replica tasks commit locally through `assignList`, like Planner. A checklist task the
        // replica does not hold keeps the canonical route.
        await quickAddReplica.initialize();
        const replicaTaskIds = new Set(quickAddReplica.getSnapshot().tasks.map(({ id }) => id));
        const canonicalTasks = selectedTasks.filter((task) => !replicaTaskIds.has(task.id));
        if (canonicalTasks.length > 0 && !offlineQuickAdd.online) {
          throw new Error("Checklist tasks need a connection to change their List.");
        }
        // The canonical part runs first, so a failed request leaves nothing committed locally
        // and the rollback below describes the outcome truthfully.
        if (canonicalTasks.length > 0) {
          const payload = await readJson<{ tasks: TaskSystemTaskPayload[] }>(
            await serverFetch("/api/task-system/organization/assign", {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                mutationId: createMutationId(),
                taskIds: canonicalTasks.map((task) => task.id),
                listId,
                expectedVersions: exactTaskVersions(canonicalTasks),
                ...(targetList ? { expectedListVersion: targetList.version } : {})
              })
            })
          );
          assignedTasks.push(...payload.tasks.map(taskSystemTaskToPlannerTask));
        }
        assignedTasks.push(
          ...(await assignTasksToList(
            { replica: quickAddReplica },
            {
              tasks: selectedTasks.filter((task) => replicaTaskIds.has(task.id)),
              listId,
              listVersion: targetList?.version
            }
          ))
        );
      }
      for (const assignedTask of assignedTasks) mergeTaskLocally(assignedTask);
      clearTaskSelection();
      setError(null);
      setStatusMessage(
        `Moved ${selectedTasks.length} ${
          selectedTasks.length === 1 ? "task" : "tasks"
        } to ${targetList?.name ?? "No list"}.`
      );
      if (mode === "live") {
        refreshListStatusesAfterSync(assignedTasks, listId);
      } else {
        setRefreshRevision((current) => current + 1);
      }
    } catch (assignError) {
      mockTasksRef.current = previousMockTasks;
      setTasks(previousTasks);
      if (assignedTasks.length > 0) {
        // Earlier assignments are already in the outbox and will sync; keep them visible.
        for (const assignedTask of assignedTasks) mergeTaskLocally(assignedTask);
        setError(
          partialBulkChangeMessage(
            assignedTasks.length,
            selectedTasks.length,
            (count) => `Moved ${count} to ${targetList?.name ?? "No list"}.`,
            assignError instanceof Error ? assignError.message : "A task could not be moved."
          )
        );
        if (mode === "live") refreshListStatusesAfterSync(assignedTasks, listId);
      } else if (!reconcileTaskSystemConflict(assignError)) {
        setError(
          assignError instanceof Error
            ? `${assignError.message} No visible task assignment was kept.`
            : "The selected tasks were not assigned."
        );
        setRefreshRevision((current) => current + 1);
      }
    } finally {
      setBatchSaving(false);
    }
  }

  async function toggleLabelForSelectedTasks(labelId: string, selected: boolean) {
    if (batchSaving || taskViewReadOnly || selectedView === "trash") return;
    const label = allActiveLabels.find((candidate) => candidate.id === labelId);
    const selectedTasks = selectedTasksInVisibleOrder();
    if (!label) {
      setError("That label is no longer available. Refresh and try again.");
      return;
    }
    if (label.listId && selectedTasks.some((task) => task.listId !== label.listId)) {
      setError("That label belongs to a different List.");
      return;
    }
    const tasksToChange = selectedTasks.filter(
      (task) => Boolean(task.labelIds?.includes(labelId)) !== selected
    );
    if (tasksToChange.length === 0) return;

    setBatchSaving(true);
    try {
      const results = await Promise.allSettled(
        tasksToChange.map((task) => toggleTaskCardLabel(task, label, selected, false))
      );
      const failure = results.find(
        (result): result is PromiseRejectedResult => result.status === "rejected"
      );
      if (failure) throw failure.reason;
      setError(null);
      setStatusMessage(
        `${selected ? "Applied" : "Removed"} ${label.name} ${selected ? "to" : "from"} ${tasksToChange.length} ${tasksToChange.length === 1 ? "task" : "tasks"}.`
      );
    } catch (labelError) {
      setError(
        labelError instanceof Error
          ? `${labelError.message} Some server changes may have completed; authoritative task labels were restored where possible.`
          : "The selected tasks could not all be relabeled."
      );
      setRefreshRevision((current) => current + 1);
    } finally {
      setBatchSaving(false);
    }
  }

  async function addLabelToSelectedTasks(labelId: string) {
    if (batchSaving || taskViewReadOnly || selectedView === "trash") return;
    const label = activeLabels.find((candidate) => candidate.id === labelId);
    const selectedTasks = selectedTasksInVisibleOrder().filter(
      (task) => !task.labelIds?.includes(labelId)
    );
    if (!label) {
      setError("That label is no longer available. Refresh and try again.");
      return;
    }
    if (selectedTasks.length === 0) {
      setStatusMessage(`Every selected task already has ${label.name}.`);
      return;
    }
    const previousTasks = tasks;
    const previousMockTasks = mockTasksRef.current;
    setBatchSaving(true);
    setTasks((current) =>
      current.map((task) =>
        selectedTaskIds.has(task.id) && !task.labelIds?.includes(labelId)
          ? {
              ...task,
              labelIds: [...(task.labelIds ?? []), labelId],
              labels: [...(task.labels ?? []), label.name],
              version: (task.version ?? 0) + 1
            }
          : task
      )
    );
    // Labels that already committed, so a later failure reports partial success truthfully.
    const committedLabeled: PlannerTask[] = [];
    try {
      let labeledTasks: PlannerTask[];
      if (mode === "mock") {
        mockTasksRef.current = mockTasksRef.current.map((task) =>
          selectedTaskIds.has(task.id) && !task.labelIds?.includes(labelId)
            ? {
                ...task,
                labelIds: [...(task.labelIds ?? []), labelId],
                labels: [...(task.labels ?? []), label.name],
                version: (task.version ?? 0) + 1
              }
            : task
        );
        labeledTasks = mockTasksRef.current.filter((task) => selectedTaskIds.has(task.id));
      } else {
        // Global labels are replica fields: commit them locally through `setLabels`, like
        // Planner. Replica rows also hold List-scoped labels, which `set-labels` must not carry,
        // so the replica write keeps only labels the catalog knows to be global. A task the
        // replica does not hold, or one with a label the catalog cannot classify, keeps the
        // canonical route.
        await quickAddReplica.initialize();
        const replicaTasksById = new Map(
          quickAddReplica.getSnapshot().tasks.map((task) => [task.id, task] as const)
        );
        const replicaGlobalLabels = (task: PlannerTask | undefined) =>
          task ? catalogGlobalLabels(task.labelIds ?? [], allLabelsById) : null;
        const canonicalTasks = selectedTasks.filter(
          (task) => replicaGlobalLabels(replicaTasksById.get(task.id)) === null
        );
        if (canonicalTasks.length > 0 && !offlineQuickAdd.online) {
          throw new Error("Some selected tasks need a connection to change their labels.");
        }
        // The canonical part runs first, so a failed request leaves nothing committed locally.
        const results = await Promise.allSettled(
          canonicalTasks.map(async (task) => {
            const payload = await readJson<{
              taskId: string;
              taskVersion: number;
              labels: TaskLibraryLabel[];
            }>(
              await serverFetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/labels`, {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  idempotencyKey: createMutationId(),
                  expectedTaskVersion: task.version ?? 0,
                  labelIds: [...(task.labelIds ?? []), labelId]
                })
              })
            );
            return {
              ...task,
              version: payload.taskVersion,
              labelIds: payload.labels.map(({ id }) => id),
              labels: payload.labels.map(({ name }) => name)
            };
          })
        );
        const failure = results.find(
          (result): result is PromiseRejectedResult => result.status === "rejected"
        );
        if (failure) throw failure.reason;
        committedLabeled.push(
          ...results.map((result) => (result as PromiseFulfilledResult<PlannerTask>).value)
        );
        const labeled = await addGlobalLabelToTasks(
          { replica: quickAddReplica },
          {
            tasks: selectedTasks.flatMap((task) => {
              const globalLabels = replicaGlobalLabels(replicaTasksById.get(task.id));
              return globalLabels ? [{ taskId: task.id, globalLabels }] : [];
            }),
            label: { id: label.id, name: label.name }
          }
        );
        for (const task of selectedTasks) {
          if (!labeled.has(task.id)) continue;
          const saved = labeled.get(task.id);
          const projectedIds = [...(task.labelIds ?? []), labelId];
          committedLabeled.push({
            ...task,
            version: saved?.version ?? task.version,
            labelIds: projectedIds,
            labels: projectedIds.map(
              (id, index) => allLabelsById.get(id)?.name ?? task.labels?.[index] ?? label.name
            )
          });
        }
        labeledTasks = committedLabeled;
        offlineQuickAdd.startDrain();
      }
      for (const labeledTask of labeledTasks) mergeTaskLocally(labeledTask);
      clearTaskSelection();
      setError(null);
      setStatusMessage(
        `Added ${label.name} to ${selectedTasks.length} ${
          selectedTasks.length === 1 ? "task" : "tasks"
        }.`
      );
      setRefreshRevision((current) => current + 1);
    } catch (labelError) {
      mockTasksRef.current = previousMockTasks;
      setTasks(previousTasks);
      if (committedLabeled.length > 0) {
        // Earlier labels are already saved (locally or on the server); keep them visible.
        for (const labeledTask of committedLabeled) mergeTaskLocally(labeledTask);
        setError(
          partialBulkChangeMessage(
            committedLabeled.length,
            selectedTasks.length,
            (count) => `Added ${label.name} to ${count}.`,
            labelError instanceof Error ? labelError.message : "A task could not be labeled."
          )
        );
        if (mode === "live") offlineQuickAdd.startDrain();
        setRefreshRevision((current) => current + 1);
      } else if (!reconcileTaskSystemConflict(labelError)) {
        setError(
          labelError instanceof Error
            ? `${labelError.message} Some server changes may have completed; refreshing authoritative task labels.`
            : "The selected tasks could not all be labeled."
        );
        setRefreshRevision((current) => current + 1);
      }
    } finally {
      setBatchSaving(false);
    }
  }

  async function setPriorityForSelectedTasks(priority: PlannerTask["priority"]) {
    if (batchSaving || taskViewReadOnly || selectedView === "trash") return;
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length === 0) return;
    setBatchSaving(true);
    try {
      for (const task of selectedTasks) {
        if (task.priority !== priority) {
          await updateInspectedTask(task, { priority }, false);
        }
      }
      clearTaskSelection();
      setStatusMessage(
        `${priority === "none" ? "Cleared priority from" : `Set ${PRIORITY_FILTER_VALUE_LABELS[priority].toLowerCase()} priority for`} ${selectedTasks.length} ${selectedTasks.length === 1 ? "task" : "tasks"}.`
      );
      setError(null);
    } catch {
      setError(
        "The selected tasks could not all be updated. Some server changes may have completed; refreshing authoritative tasks."
      );
      setRefreshRevision((current) => current + 1);
    } finally {
      setBatchSaving(false);
    }
  }

  async function setStatusForSelectedTasks(status: NonNullable<PlannerTask["status"]>) {
    if (batchSaving || taskViewReadOnly || selectedView === "trash") return;
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length === 0) return;
    // Every selected task is checked first, as its Status controls show it, so a choice one task
    // cannot take changes none.
    const plan = selectionStatusChanges(selectedTasks, status, {
      shown: statusPickerTaskFor,
      needsConnection: statusChoiceNeedsConnectionFor,
      recurring: mode === "live" ? { online: offlineQuickAdd.online } : null
    });
    if (plan.kind === "refused") {
      setError(plan.message);
      return;
    }
    setBatchSaving(true);
    try {
      for (const change of plan.changes) {
        await setInspectedTaskStatus(change.task, change.status, false);
      }
      clearTaskSelection();
      setStatusMessage(
        `Moved ${selectedTasks.length} ${selectedTasks.length === 1 ? "task" : "tasks"} to ${status.name}.`
      );
      setError(null);
    } catch {
      setError(
        "The selected tasks could not all be updated. Some server changes may have completed; refreshing authoritative tasks."
      );
      setRefreshRevision((current) => current + 1);
    } finally {
      setBatchSaving(false);
    }
  }

  async function setDueDateForSelectedTasks(dueDate: string | null) {
    if (batchSaving || taskViewReadOnly || selectedView === "trash") return;
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length === 0) return;
    setBatchSaving(true);
    try {
      for (const task of selectedTasks) {
        if ((task.dueDate ?? null) !== dueDate) {
          await setInspectedTaskDue(task, dueDate, dueDate ? (task.dueTime ?? null) : null, false);
        }
      }
      clearTaskSelection();
      setStatusMessage(
        `${dueDate ? `Set due date ${format(parseISO(dueDate), "MMM d")} for` : "Cleared the due date from"} ${selectedTasks.length} ${selectedTasks.length === 1 ? "task" : "tasks"}.`
      );
      setError(null);
    } catch {
      setError(
        "The selected tasks could not all be updated. Some server changes may have completed; refreshing authoritative tasks."
      );
      setRefreshRevision((current) => current + 1);
    } finally {
      setBatchSaving(false);
    }
  }

  async function loadListLabelCatalog(list: TaskLibraryList) {
    setListLabelManagerError(null);
    // While label edits save on this device, the manager shows a List's labels from the replica,
    // and a List whose create is still queued has none on the server yet: its read would get 404.
    const listQueued = labelEditsSaveLocally && queuedListIds.has(list.id);
    if (mode === "mock" || !offlineQuickAdd.online || listQueued) {
      setListLabelManagerLoading(false);
      return;
    }
    setListLabelManagerLoading(true);
    try {
      const payload = await readJson<{ labels: TaskLibraryLabel[] }>(
        await serverFetch(
          `/api/task-system/lists/${encodeURIComponent(list.id)}/labels?archived=all`,
          {
            cache: "no-store"
          }
        )
      );
      setListLabels((current) => [
        ...current.filter((label) => label.listId !== list.id),
        ...payload.labels.map((label) => withLabelCustomIconUrl(label))
      ]);
    } catch (loadError) {
      setListLabelManagerError(
        loadError instanceof Error ? loadError.message : "List labels could not be loaded."
      );
    } finally {
      setListLabelManagerLoading(false);
    }
  }

  function mergeListLabel(nextLabel: TaskLibraryLabel) {
    setListLabels((current) => [
      ...current.filter((label) => label.id !== nextLabel.id),
      withLabelCustomIconUrl(
        nextLabel,
        current.find((label) => label.id === nextLabel.id)
      )
    ]);
  }

  async function applyListLabelCommand(
    list: TaskLibraryList,
    command:
      | {
          kind: "create";
          expectedCount: number;
          idempotencyKey: string;
          id: string;
          name: string;
          colorToken: TaskLabelColorToken;
          icon: TaskLabelIconName | null;
        }
      | {
          kind: "rename";
          idempotencyKey: string;
          labelId: string;
          expectedVersion: number;
          name: string;
        }
      | {
          kind: "set_color";
          idempotencyKey: string;
          labelId: string;
          expectedVersion: number;
          colorToken: TaskLabelColorToken;
        }
      | {
          kind: "set_icon";
          idempotencyKey: string;
          labelId: string;
          expectedVersion: number;
          icon: TaskLabelIconName | null;
        }
      | {
          kind: "archive" | "restore";
          idempotencyKey: string;
          labelId: string;
          expectedVersion: number;
        }
  ): Promise<TaskLibraryLabel> {
    if (readOnly || labelEditsOffline) {
      throw new Error("List-label changes are unavailable while Tasks is read-only or offline.");
    }
    const saved = await saveLabelChangeOnDevice((context) =>
      sidebarLabelCommand(context, list.id, command)
    );
    if (saved) {
      const labelId = command.kind === "create" ? command.id : command.labelId;
      const shown = saved.find(({ id }) => id === labelId);
      if (!shown) throw new Error("The List label is unavailable.");
      return libraryLabelFromCatalog(
        shown,
        listLabels.find(({ id }) => id === labelId),
        { offlineShell: offlineRestore }
      );
    }
    if (mode === "live") {
      const { label } = await readJson<{ label: TaskLibraryLabel }>(
        await serverFetch(`/api/task-system/lists/${encodeURIComponent(list.id)}/labels`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ command })
        })
      );
      mergeListLabel(label);
      return label;
    }

    if (command.kind === "create") {
      const label: TaskLibraryLabel = {
        id: command.id,
        name: command.name,
        normalizedName: command.name.trim().toLocaleLowerCase("en"),
        colorToken: command.colorToken,
        icon: command.icon,
        listId: list.id,
        archived: false,
        version: 1
      };
      mergeListLabel(label);
      return label;
    }

    const current = listLabels.find(
      (label) => label.id === command.labelId && label.listId === list.id
    );
    if (!current) throw new Error("The List label is unavailable.");
    const label: TaskLibraryLabel = {
      ...current,
      ...(command.kind === "rename"
        ? {
            name: command.name,
            normalizedName: command.name.trim().toLocaleLowerCase("en")
          }
        : {}),
      ...(command.kind === "set_color" ? { colorToken: command.colorToken } : {}),
      ...(command.kind === "set_icon" ? { icon: command.icon } : {}),
      ...(command.kind === "archive"
        ? { archived: true }
        : command.kind === "restore"
          ? { archived: false }
          : {}),
      version: current.version + 1
    };
    mergeListLabel(label);
    return label;
  }

  async function withListLabelSaving<T>(action: () => Promise<T>): Promise<T> {
    if (listLabelSaving) throw new Error("Another List-label change is still saving.");
    setListLabelSaving(true);
    try {
      return await action();
    } finally {
      setListLabelSaving(false);
    }
  }

  async function createManagedListLabel(
    name: string,
    colorToken: TaskLabelColorToken,
    icon: TaskLabelIconName | null
  ): Promise<TaskLibraryLabel> {
    if (!selectedList) throw new Error("The selected List is no longer available.");
    return withListLabelSaving(async () => {
      const label = await applyListLabelCommand(selectedList, {
        kind: "create",
        expectedCount: selectedListLabels.length,
        idempotencyKey: createMutationId(),
        id: createMutationId(),
        name,
        colorToken,
        icon
      });
      setStatusMessage(`Created ${label.name} for ${selectedList.name}.`);
      return label;
    });
  }

  async function renameManagedListLabel(label: ListLabelManagerLabel, name: string) {
    if (!selectedList) throw new Error("The selected List is no longer available.");
    await withListLabelSaving(async () => {
      await applyListLabelCommand(selectedList, {
        kind: "rename",
        idempotencyKey: createMutationId(),
        labelId: label.id,
        expectedVersion: label.version,
        name
      });
      setStatusMessage(`Renamed the List label to ${name}.`);
    });
  }

  async function recolorManagedListLabel(
    label: ListLabelManagerLabel,
    colorToken: TaskLabelColorToken
  ) {
    if (!selectedList) throw new Error("The selected List is no longer available.");
    await withListLabelSaving(async () => {
      await applyListLabelCommand(selectedList, {
        kind: "set_color",
        idempotencyKey: createMutationId(),
        labelId: label.id,
        expectedVersion: label.version,
        colorToken
      });
      setStatusMessage(`Changed ${label.name} to ${TASK_LABEL_COLOR_NAMES[colorToken]}.`);
    });
  }

  async function reiconManagedListLabel(
    label: ListLabelManagerLabel,
    icon: TaskLabelIconName | null
  ) {
    if (!selectedList) throw new Error("The selected List is no longer available.");
    await withListLabelSaving(async () => {
      await applyListLabelCommand(selectedList, {
        kind: "set_icon",
        idempotencyKey: createMutationId(),
        labelId: label.id,
        expectedVersion: label.version,
        icon
      });
      setStatusMessage(`Changed the icon for ${label.name}.`);
    });
  }

  async function setManagedListLabelCustomIcon(label: ListLabelManagerLabel, file: File | null) {
    const managed = selectedListLabels.find((candidate) => candidate.id === label.id);
    if (!managed) throw new Error("The List label is no longer available.");
    await persistLabelCustomIcon(managed, file);
    setStatusMessage(
      file
        ? `Uploaded a custom icon for ${label.name}.`
        : `Removed the custom icon for ${label.name}.`
    );
  }

  /**
   * Runs a change to one of the open manager's labels. A label deleted permanently elsewhere stays
   * listed until the manager reads its List again, and the server answers its change with 404:
   * the manager then reads the List's labels again and says why.
   */
  async function reloadListLabelsWhenGone(list: TaskLibraryList, change: () => Promise<void>) {
    try {
      await change();
    } catch (error) {
      if (!listLabelGone(error)) throw error;
      await loadListLabelCatalog(list);
      throw new Error(LIST_LABEL_GONE_MESSAGE);
    }
  }

  async function setManagedListLabelArchived(label: ListLabelManagerLabel, archived: boolean) {
    if (!selectedList) throw new Error("The selected List is no longer available.");
    const list = selectedList;
    await withListLabelSaving(() =>
      reloadListLabelsWhenGone(list, async () => {
        await applyListLabelCommand(list, {
          kind: archived ? "archive" : "restore",
          idempotencyKey: createMutationId(),
          labelId: label.id,
          expectedVersion: label.version
        });
        setStatusMessage(`${archived ? "Archived" : "Restored"} ${label.name}.`);
      })
    );
  }

  async function permanentlyRemoveManagedListLabel(label: ListLabelManagerLabel) {
    if (!selectedList) throw new Error("The selected List is no longer available.");
    const list = selectedList;
    await withListLabelSaving(async () => {
      if (mode === "live") {
        await reloadListLabelsWhenGone(list, async () => {
          await readJson<{ labelId: string; removed: true; version: number }>(
            await serverFetch(`/api/task-system/list-labels/${encodeURIComponent(label.id)}`, {
              method: "DELETE",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                idempotencyKey: createMutationId(),
                expectedVersion: label.version
              })
            })
          );
        });
      }
      setListLabels((current) => current.filter((candidate) => candidate.id !== label.id));
      setTasks((current) => current.map((task) => removeLabelAssignmentFromTask(task, label.id)));
      setBraindumpTasks((current) =>
        current.map((task) => removeLabelAssignmentFromTask(task, label.id))
      );
      setCompletedBraindumpTasks((current) =>
        current.map((task) => removeLabelAssignmentFromTask(task, label.id))
      );
      mockTasksRef.current = mockTasksRef.current.map((task) =>
        removeLabelAssignmentFromTask(task, label.id)
      );
      setStatusMessage(
        `Permanently deleted ${label.name}. Its assignments were removed; tasks were preserved.`
      );
    });
  }

  function mergeLabel(nextLabel: TaskLibraryLabel) {
    setLabels((current) => [
      ...current.filter((label) => label.id !== nextLabel.id),
      withLabelCustomIconUrl(
        nextLabel,
        current.find((label) => label.id === nextLabel.id)
      )
    ]);
  }

  /**
   * Saves a global label edit on this device while the Labels section shows the replica's labels
   * (ADR 0055, Track B): all four label kinds are advertised and the label snapshot is loaded.
   * Null keeps today's request, so nothing queues while the section shows the server's labels.
   */
  async function saveLabelChangeOnDevice(
    command: (context: TaskCommandContext) => Promise<LabelCommandResult>
  ): Promise<CatalogLabel[] | null> {
    if (mode !== "live" || !labelEditsSaveLocally) return null;
    const result = await command(listCommandContext);
    if (result.route === "online") return null;
    projectedLabels.show(result.labels);
    const global = result.labels.filter(({ listId }) => listId === null);
    const listScoped = result.labels.filter(({ listId }) => listId !== null);
    setLabels((current) =>
      catalogLabelOverlay.apply(current, global, { offlineShell: offlineRestore })
    );
    setListLabels((current) =>
      catalogListLabelOverlay.apply(current, listScoped, { offlineShell: offlineRestore })
    );
    return result.labels;
  }

  async function applyLabelCommand(
    command:
      | {
          kind: "create";
          expectedCount: number;
          idempotencyKey: string;
          id: string;
          name: string;
          colorToken: TaskLabelColorToken;
          icon: TaskLabelIconName | null;
        }
      | {
          kind: "rename";
          idempotencyKey: string;
          labelId: string;
          expectedVersion: number;
          name: string;
        }
      | {
          kind: "set_color";
          idempotencyKey: string;
          labelId: string;
          expectedVersion: number;
          colorToken: TaskLabelColorToken;
        }
      | {
          kind: "set_icon";
          idempotencyKey: string;
          labelId: string;
          expectedVersion: number;
          icon: TaskLabelIconName | null;
        }
      | {
          kind: "archive" | "restore";
          idempotencyKey: string;
          labelId: string;
          expectedVersion: number;
        }
  ): Promise<TaskLibraryLabel> {
    if (readOnly || labelEditsOffline) {
      throw new Error("Label changes are unavailable while Tasks is read-only or offline.");
    }
    const saved = await saveLabelChangeOnDevice((context) =>
      sidebarLabelCommand(context, null, command)
    );
    if (saved) {
      const labelId = command.kind === "create" ? command.id : command.labelId;
      const shown = saved.find(({ id }) => id === labelId);
      if (!shown) throw new Error("The label is unavailable.");
      return libraryLabelFromCatalog(
        shown,
        labels.find(({ id }) => id === labelId),
        { offlineShell: offlineRestore }
      );
    }
    if (mode === "live") {
      const { label } = await readJson<{ label: TaskLibraryLabel }>(
        await serverFetch("/api/task-system/labels", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ command })
        })
      );
      mergeLabel(label);
      return label;
    }

    if (command.kind === "create") {
      const label: TaskLibraryLabel = {
        id: command.id,
        name: command.name,
        normalizedName: command.name.trim().toLocaleLowerCase("en"),
        colorToken: command.colorToken,
        icon: command.icon,
        archived: false,
        version: 1
      };
      mergeLabel(label);
      return label;
    }
    const current = labels.find((label) => label.id === command.labelId);
    if (!current) throw new Error("The label is unavailable.");
    const label: TaskLibraryLabel = {
      ...current,
      ...(command.kind === "rename"
        ? {
            name: command.name,
            normalizedName: command.name.trim().toLocaleLowerCase("en")
          }
        : {}),
      ...(command.kind === "set_color" ? { colorToken: command.colorToken } : {}),
      ...(command.kind === "set_icon" ? { icon: command.icon } : {}),
      ...(command.kind === "archive"
        ? { archived: true }
        : command.kind === "restore"
          ? { archived: false }
          : {}),
      version: current.version + 1
    };
    mergeLabel(label);
    return label;
  }

  const labelChangesDisabled = readOnly || metadataLoading || labelEditsOffline || labelSaving;

  async function reorderActiveLabels(itemIds: string[]) {
    if (labelChangesDisabled) return;
    const labelIdsInOrder = itemIds.map((itemId) => itemId.replace(/^label:/, ""));
    const byId = new Map(activeLabels.map((label) => [label.id, label]));
    const nextOrder = labelIdsInOrder
      .map((labelId) => byId.get(labelId))
      .filter(Boolean) as TaskLibraryLabel[];
    if (
      nextOrder.length !== activeLabels.length ||
      nextOrder.every((label, index) => label.id === activeLabels[index]?.id)
    ) {
      return;
    }

    setLabelSaving(true);
    try {
      const move =
        mode === "live"
          ? singleLabelMove(
              activeLabels.map(({ id }) => id),
              nextOrder.map(({ id }) => id),
              selectedLabel?.id ?? null
            )
          : null;
      if (move && (await saveLabelChangeOnDevice((context) => moveLabelCommand(context, move)))) {
        setError(null);
        setStatusMessage("Label order updated.");
        return;
      }
      let reordered: TaskLibraryLabel[];
      if (mode === "mock") {
        reordered = nextOrder.map((label) => ({ ...label, version: label.version + 1 }));
      } else {
        ({ labels: reordered } = await readJson<{ labels: TaskLibraryLabel[] }>(
          await serverFetch("/api/task-system/labels/reorder", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              idempotencyKey: createMutationId(),
              labelIds: nextOrder.map(({ id }) => id),
              expectedVersions: exactLabelVersions(activeLabels)
            })
          })
        ));
      }
      const activeIds = new Set(reordered.map(({ id }) => id));
      setLabels((current) => [...reordered, ...current.filter(({ id }) => !activeIds.has(id))]);
      setError(null);
      setStatusMessage("Label order updated.");
    } catch (reorderError) {
      setError(
        reorderError instanceof Error ? reorderError.message : "The labels could not be reordered."
      );
    } finally {
      setLabelSaving(false);
    }
  }

  async function moveSelectedLabel(direction: -1 | 1) {
    if (!selectedLabel || labelChangesDisabled) return;
    const currentIndex = activeLabels.findIndex((label) => label.id === selectedLabel.id);
    const targetIndex = currentIndex + direction;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= activeLabels.length) return;
    const nextOrder = [...activeLabels];
    [nextOrder[currentIndex], nextOrder[targetIndex]] = [
      nextOrder[targetIndex]!,
      nextOrder[currentIndex]!
    ];
    await reorderActiveLabels(nextOrder.map(({ id }) => id));
  }

  async function createLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = labelName.trim();
    if (!name || labelChangesDisabled) return;
    setLabelSaving(true);
    try {
      const label = await applyLabelCommand({
        kind: "create",
        expectedCount: labels.length,
        idempotencyKey: createMutationId(),
        id: createMutationId(),
        name,
        colorToken: labelColorToken,
        icon: labelIcon
      });
      setLabelName("");
      setLabelColorToken("stone");
      setLabelIcon(null);
      closeManagementEditors();
      setSelectedView("all");
      setLabelIds([label.id]);
      setLabelMatch("any");
      setFiltersOpen(true);
      setActiveSavedViewId(null);
      setError(null);
      pushLibraryUrl(
        taskLibraryUrl(
          "all",
          currentUrlState({
            labelIds: [label.id],
            labelMatch: "any",
            savedViewId: null
          })
        )
      );
    } catch (saveError) {
      setManagementError(
        saveError instanceof Error ? saveError.message : "The label could not be created."
      );
    } finally {
      setLabelSaving(false);
    }
  }

  async function renameSelectedLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = labelRename.trim();
    if (!selectedLabel || !name || labelChangesDisabled) return;
    setRenameError(null);
    setLabelSaving(true);
    try {
      await applyLabelCommand({
        kind: "rename",
        idempotencyKey: createMutationId(),
        labelId: selectedLabel.id,
        expectedVersion: selectedLabel.version,
        name
      });
      closeManagementEditors();
      setError(null);
    } catch (failure) {
      setRenameError(
        failure instanceof Error ? failure.message : "The label could not be renamed."
      );
    } finally {
      setLabelSaving(false);
    }
  }

  async function recolorSelectedLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedLabel || labelRecolorToken === selectedLabel.colorToken || labelChangesDisabled) {
      return;
    }
    setLabelSaving(true);
    try {
      await applyLabelCommand({
        kind: "set_color",
        idempotencyKey: createMutationId(),
        labelId: selectedLabel.id,
        expectedVersion: selectedLabel.version,
        colorToken: labelRecolorToken
      });
      closeManagementEditors();
      setError(null);
      setStatusMessage(
        `Changed ${selectedLabel.name} to ${TASK_LABEL_COLOR_NAMES[labelRecolorToken]}.`
      );
    } catch (colorError) {
      setManagementError(
        colorError instanceof Error ? colorError.message : "The label color could not be changed."
      );
    } finally {
      setLabelSaving(false);
    }
  }

  async function reiconSelectedLabel(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !selectedLabel ||
      labelReiconIcon === (selectedLabel.icon ?? null) ||
      labelChangesDisabled
    ) {
      return;
    }
    setLabelSaving(true);
    try {
      await applyLabelCommand({
        kind: "set_icon",
        idempotencyKey: createMutationId(),
        labelId: selectedLabel.id,
        expectedVersion: selectedLabel.version,
        icon: labelReiconIcon
      });
      closeManagementEditors();
      setError(null);
      setStatusMessage(`Changed the icon for ${selectedLabel.name}.`);
    } catch (iconError) {
      setManagementError(
        iconError instanceof Error ? iconError.message : "The label icon could not be changed."
      );
    } finally {
      setLabelSaving(false);
    }
  }

  async function archiveSelectedLabel() {
    if (!selectedLabel || labelChangesDisabled) return;
    setLabelSaving(true);
    try {
      const archived = await applyLabelCommand({
        kind: "archive",
        idempotencyKey: createMutationId(),
        labelId: selectedLabel.id,
        expectedVersion: selectedLabel.version
      });
      setLabelUndo(archived);
      showTasksNotification(() => {
        notifications.action(`Archived label “${archived.name}”`, {
          id: "tasks-label-undo",
          description: "Its filter remains active, and results were not broadened.",
          action: {
            label: "Undo",
            onClick: () => {
              notifications.dismiss("tasks-label-undo");
              void restoreLabel(archived);
            }
          }
        });
      });
      setLabelRenameOpen(false);
      setLabelColorOpen(false);
      setError(null);
    } catch (archiveError) {
      setError(
        archiveError instanceof Error ? archiveError.message : "The label could not be archived."
      );
    } finally {
      setLabelSaving(false);
    }
  }

  async function restoreLabel(label: TaskLibraryLabel) {
    if (labelChangesDisabled) return;
    setLabelSaving(true);
    try {
      await applyLabelCommand({
        kind: "restore",
        idempotencyKey: createMutationId(),
        labelId: label.id,
        expectedVersion: label.version
      });
      setLabelUndo(null);
      notifications.dismiss("tasks-label-undo");
      setError(null);
    } catch (restoreError) {
      setError(
        restoreError instanceof Error ? restoreError.message : "The label could not be restored."
      );
    } finally {
      setLabelSaving(false);
    }
  }

  function removeLabelLocally(label: TaskLibraryLabel) {
    setLabels((current) => current.filter((candidate) => candidate.id !== label.id));
    setTasks((current) =>
      labelIds.includes(label.id)
        ? []
        : current.map((task) => removeLabelAssignmentFromTask(task, label.id))
    );
    if (labelIds.includes(label.id)) {
      setNextCursor(null);
      setTotal(0);
    }
    mockTasksRef.current = mockTasksRef.current.map((task) =>
      removeLabelAssignmentFromTask(task, label.id)
    );
    setLabelUndo((current) => (current?.id === label.id ? null : current));
  }

  async function permanentlyRemoveArchivedLabel() {
    const label = labelRemovalIntent;
    if (
      !label ||
      !label.archived ||
      labelRemovalConfirmation !== label.name ||
      labelChangesDisabled ||
      labelChangesOffline ||
      destructiveChangesDisabled
    ) {
      return;
    }
    setLabelSaving(true);
    try {
      if (mode === "live") {
        await readJson<{ labelId: string; removed: true; version: number }>(
          await serverFetch(`/api/task-system/labels/${encodeURIComponent(label.id)}`, {
            method: "DELETE",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              idempotencyKey: createMutationId(),
              expectedVersion: label.version
            })
          })
        );
      }
      pendingArchivedLabelFocusRef.current = {
        labelId: archivedLabelFocusAfterRemoval(
          visibleArchivedLabels.map(({ id }) => id),
          label.id
        )
      };
      setRetainArchivedLabelsHeading(true);
      removeLabelLocally(label);
      setLabelRemovalIntent(null);
      setLabelRemovalConfirmation("");
      setError(null);
      setStatusMessage(
        `Permanently deleted ${label.name}. Its assignments were removed; tasks were preserved.`
      );
      if (mode === "live") setRefreshRevision((current) => current + 1);
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? removeError.message
          : "The archived label could not be permanently deleted."
      );
    } finally {
      setLabelSaving(false);
    }
  }

  /**
   * Saves a saved-view edit on this device while Tasks shows the replica's views (ADR 0055,
   * Track B step B3). Null keeps today's request, so nothing queues while Tasks shows the
   * server's views.
   */
  async function saveSavedViewChangeOnDevice(
    command: (context: TaskCommandContext) => Promise<SavedViewCommandResult>
  ): Promise<CatalogSavedView[] | null> {
    if (mode !== "live" || !savedViewEditsSaveLocally) return null;
    const result = await command(listCommandContext);
    if (result.route === "online") return null;
    projectedSavedViews.show(result.views);
    setSavedViews((current) =>
      catalogSavedViewOverlay.apply(current, result.views, { offlineShell: offlineRestore })
    );
    return result.views;
  }

  function mergeSavedView(nextView: TaskLibrarySavedView) {
    setSavedViews((current) => [...current.filter((view) => view.id !== nextView.id), nextView]);
  }

  async function applySavedViewCommand(
    command:
      | {
          kind: "create";
          expectedCount: number;
          idempotencyKey: string;
          id: string;
          name: string;
          definition: SavedViewDefinition;
        }
      | {
          kind: "rename";
          idempotencyKey: string;
          viewId: string;
          expectedVersion: number;
          name: string;
        }
      | {
          kind: "archive" | "restore";
          idempotencyKey: string;
          viewId: string;
          expectedVersion: number;
        }
      | {
          kind: "reorder";
          idempotencyKey: string;
          viewId: string;
          expectedVersion: number;
          targetIndex: number;
        }
  ): Promise<TaskLibrarySavedView> {
    if (readOnly || savedViewEditsOffline) {
      throw new Error("Saved-view changes are unavailable while Tasks is read-only or offline.");
    }

    const saved = await saveSavedViewChangeOnDevice((context) =>
      tasksSavedViewCommand(context, command)
    );
    if (saved) {
      const viewId = command.kind === "create" ? command.id : command.viewId;
      const shown = saved.find(({ id }) => id === viewId);
      if (!shown) throw new Error("The saved view is unavailable.");
      return librarySavedViewFromCatalog(shown);
    }

    if (mode === "live") {
      const { view } = await readJson<{ view: TaskLibrarySavedView }>(
        await serverFetch("/api/task-system/saved-views", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ command })
        })
      );
      mergeSavedView(view);
      return view;
    }

    if (command.kind === "create") {
      const view: TaskLibrarySavedView = {
        id: command.id,
        name: command.name,
        normalizedName: command.name.trim().toLocaleLowerCase("en"),
        definition: command.definition,
        archived: false,
        version: 1
      };
      mergeSavedView(view);
      return view;
    }

    const current = savedViews.find((view) => view.id === command.viewId);
    if (!current) throw new Error("The saved view is unavailable.");
    const view: TaskLibrarySavedView = {
      ...current,
      ...(command.kind === "rename"
        ? {
            name: command.name,
            normalizedName: command.name.trim().toLocaleLowerCase("en")
          }
        : {}),
      ...(command.kind === "archive"
        ? { archived: true }
        : command.kind === "restore"
          ? { archived: false }
          : {}),
      version: current.version + 1
    };
    mergeSavedView(view);
    return view;
  }

  const currentSavedDefinition = savedViewDefinition(
    selectedView,
    currentUrlState({ savedViewId: null })
  );
  const canSaveCurrentView =
    currentSavedDefinition !== null &&
    (currentSavedDefinition.filters.length > 0 || currentSavedDefinition.sort !== "default");
  const savedViewChangesDisabled =
    readOnly || metadataLoading || savedViewEditsOffline || savedViewSaving;

  async function createSavedView(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = savedViewName.trim();
    const definition = savedViewDefinition(selectedView, currentUrlState({ savedViewId: null }));
    if (!name || !definition || !canSaveCurrentView || savedViewChangesDisabled) return;

    setSavedViewSaving(true);
    try {
      const view = await applySavedViewCommand({
        kind: "create",
        expectedCount: savedViews.length,
        idempotencyKey: createMutationId(),
        id: createMutationId(),
        name,
        definition
      });
      setSavedViewName("");
      closeManagementEditors();
      setActiveSavedViewId(view.id);
      setError(null);
      replaceLibraryUrl(taskLibraryUrl(selectedView, currentUrlState({ savedViewId: view.id })));
    } catch (saveError) {
      setManagementError(
        saveError instanceof Error ? saveError.message : "The saved view could not be created."
      );
    } finally {
      setSavedViewSaving(false);
    }
  }

  async function renameSelectedSavedView(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = savedViewRename.trim();
    if (!selectedSavedView || !name || savedViewChangesDisabled) return;
    setRenameError(null);
    setSavedViewSaving(true);
    try {
      await applySavedViewCommand({
        kind: "rename",
        idempotencyKey: createMutationId(),
        viewId: selectedSavedView.id,
        expectedVersion: selectedSavedView.version,
        name
      });
      closeManagementEditors();
      setError(null);
    } catch (failure) {
      setRenameError(
        failure instanceof Error ? failure.message : "The saved view could not be renamed."
      );
    } finally {
      setSavedViewSaving(false);
    }
  }

  async function moveSelectedSavedView(direction: -1 | 1) {
    if (!selectedSavedView || savedViewChangesDisabled) return;
    const currentIndex = activeSavedViews.findIndex(({ id }) => id === selectedSavedView.id);
    const targetIndex = currentIndex + direction;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= activeSavedViews.length) return;
    setSavedViewSaving(true);
    try {
      const moved = await applySavedViewCommand({
        kind: "reorder",
        idempotencyKey: createMutationId(),
        viewId: selectedSavedView.id,
        expectedVersion: selectedSavedView.version,
        targetIndex
      });
      setSavedViews((current) => {
        const active = current.filter((view) => !view.archived && view.id !== moved.id);
        active.splice(targetIndex, 0, moved);
        return [...active, ...current.filter((view) => view.archived)];
      });
      setError(null);
    } catch (reorderError) {
      setError(
        reorderError instanceof Error
          ? reorderError.message
          : "The saved views could not be reordered."
      );
    } finally {
      setSavedViewSaving(false);
    }
  }

  async function archiveSelectedSavedView() {
    if (!selectedSavedView || savedViewChangesDisabled) return;
    setSavedViewSaving(true);
    try {
      const archived = await applySavedViewCommand({
        kind: "archive",
        idempotencyKey: createMutationId(),
        viewId: selectedSavedView.id,
        expectedVersion: selectedSavedView.version
      });
      showTasksNotification(() => {
        notifications.action(`Archived saved view “${archived.name}”`, {
          id: "tasks-saved-view-undo",
          description: "Its saved filters remain available in Archived items.",
          action: {
            label: "Undo",
            onClick: () => {
              notifications.dismiss("tasks-saved-view-undo");
              void restoreSavedView(archived);
            }
          }
        });
      });
      setActiveSavedViewId(null);
      setSavedViewRenameOpen(false);
      setError(null);
      replaceLibraryUrl(taskLibraryUrl(selectedView, currentUrlState({ savedViewId: null })));
    } catch (archiveError) {
      setError(
        archiveError instanceof Error
          ? archiveError.message
          : "The saved view could not be archived."
      );
    } finally {
      setSavedViewSaving(false);
    }
  }

  async function restoreSavedView(view: TaskLibrarySavedView) {
    if (savedViewChangesDisabled) return;
    setSavedViewSaving(true);
    try {
      await applySavedViewCommand({
        kind: "restore",
        idempotencyKey: createMutationId(),
        viewId: view.id,
        expectedVersion: view.version
      });
      notifications.dismiss("tasks-saved-view-undo");
      setError(null);
    } catch (restoreError) {
      setError(
        restoreError instanceof Error
          ? restoreError.message
          : "The saved view could not be restored."
      );
    } finally {
      setSavedViewSaving(false);
    }
  }

  async function createQuickTask(
    value: QuickAddValue,
    operationKeys: QuickAddOperationKeys,
    attachments: TaskAttachmentDraft[],
    externalSource: AvailableWorkItem | null = null
  ): Promise<QuickAddSubmitResult> {
    const placement = placementForGroup(value.plannedDestination ?? BRAINDUMP_GROUP);
    if (externalSource) {
      if (quickAddOffline || mode !== "live") {
        throw new Error("GitHub task creation requires an online authenticated session.");
      }
      const output = await availableWork.createTaskStrict(
        externalSource,
        { kind: "quick_add" },
        {
          title: value.title,
          plannedMinutes: value.plannedMinutes,
          plannedDate: placement.plannedDate,
          backlogWeekStart: placement.backlogWeekStart,
          priority: value.priority,
          listId: value.listId,
          dueDate: value.dueDate,
          dueTime: value.dueTime,
          labelIds: value.labelIds
        },
        operationKeys.createMutationId
      );
      if (attachments.length === 0 || output.result === "already_linked") return;
      let pendingAttachments = [...attachments];
      const attachFiles = async () => {
        if (!offlineReplicaOwnerId) throw new Error("Attachment ownership is unavailable.");
        const result = await attachDraftsToTask(
          offlineReplicaOwnerId,
          output.taskId,
          pendingAttachments
        );
        pendingAttachments = result.failures.map(({ draft }) => draft);
        const preview = result.attachments.find(({ contentType }) =>
          contentType.startsWith("image/")
        );
        if (preview) {
          updateTaskMetadata(output.taskId, {
            attachmentPreview: {
              id: preview.id,
              filename: preview.filename,
              contentType: preview.contentType
            }
          });
        }
        if (pendingAttachments.length > 0) throw result.failures[0]!.error;
      };
      try {
        await attachFiles();
        return;
      } catch {
        return {
          followUp: {
            id: `quick-add-github-attachments:${output.taskId}`,
            message: `${value.title} was created from GitHub, but its attachments still need to be uploaded.`,
            retry: attachFiles
          }
        };
      }
    }
    if (mode === "live" && offlineCaptureEnabled) {
      await quickAddReplica.initialize();
      // Files are saved on this device before the task exists; a refused file keeps the task text.
      await saveCaptureFiles(quickAddReplica, attachments);
      const selectedListId = value.listId;
      // The task, its List, and its global labels commit as one replica write; an unavailable
      // List fails before anything is written. Only a List whose version is unknown is left out;
      // the follow-up's retry applies it to this task.
      const details = await captureTask(
        { replica: quickAddReplica },
        {
          title: value.title,
          plannedMinutes: value.plannedMinutes,
          priority: value.priority,
          plannedDate: placement.plannedDate,
          backlogWeekStart: placement.backlogWeekStart,
          dueDate: value.dueDate,
          dueTime: value.dueTime,
          listId: selectedListId,
          labelIds: value.labelIds
        },
        {
          labelsById: allLabelsById,
          listAvailable: (listId) => activeLists.some(({ id }) => id === listId),
          listVersion: (listId) => replicaListVersion(listId)
        }
      ).catch((error: unknown) => {
        // A List label queued with the create was refused, so nothing was created.
        if (error instanceof TaskListLabelsChoiceError) setError(error.message);
        throw error;
      });
      const { listLabels } = details;
      const created = details.task;
      let detailsFollowUp: QuickAddFollowUp | null = null;
      if (details.retry) {
        // List labels left out with their List follow it on the same retry.
        const applyListLabels =
          details.failures.includes("List labels") && selectedListId
            ? () =>
                applyCaptureListLabels(quickAddReplica, {
                  taskId: created.id,
                  listId: selectedListId,
                  labels: listLabels,
                  idempotencyKey: operationKeys.labelAssignmentIdempotencyKey
                })
            : undefined;
        const retryDetails = retryCaptureDetails(
          created.title,
          details.retry,
          (result) => {
            if (result.task) {
              mergeBraindumpTaskLocally(result.task);
              mergeTaskLocally(result.task);
            }
          },
          applyListLabels
        );
        detailsFollowUp = {
          id: `quick-add-details:${created.id}`,
          message: localTaskDetailFailureMessage(created.title, details.failures),
          retry: async () => {
            await retryDetails();
            offlineQuickAdd.startDrain();
          }
        };
      }
      mergeBraindumpTaskLocally(created);
      mergeTaskLocally(created);
      if (automaticDurationPendingEnabled && created.plannedMinutes == null) {
        automaticDurationProgress.begin(created.id);
      }
      setError(null);
      const drain = offlineQuickAdd.drain();
      if (attachments.length > 0 && offlineReplicaOwnerId) {
        const attachmentDrafts = [...attachments];
        void drain
          .then(() =>
            uploadCaptureAttachments(
              quickAddReplica,
              offlineReplicaOwnerId,
              created.id,
              attachmentDrafts
            )
          )
          .then((result) => {
            const preview = result.attachments.find(({ contentType }) =>
              contentType.startsWith("image/")
            );
            if (preview) {
              updateTaskMetadata(created.id, {
                attachmentPreview: {
                  id: preview.id,
                  filename: preview.filename,
                  contentType: preview.contentType
                }
              });
            }
            if (result.failures.length > 0) {
              setError(
                "The task was created, but one or more attachments could not be uploaded. Add the failed files again from task details."
              );
            }
          })
          .catch(() => {
            setError(
              "The task was created, but one or more attachments could not be uploaded. Add the failed files again from task details."
            );
          });
      } else {
        // The hook keeps the failure in `lastError`.
        void drain.catch(() => undefined);
      }
      // List labels need the List itself; a pending details retry is offered first.
      if (selectedListId && listLabels.length > 0 && !detailsFollowUp) {
        const applyListLabels = async (pendingDrain = offlineQuickAdd.drain()) => {
          await pendingDrain;
          await assignCaptureListLabels(quickAddReplica, {
            taskId: created.id,
            listId: selectedListId,
            labelIds: listLabels.map(({ id }) => id),
            idempotencyKey: operationKeys.labelAssignmentIdempotencyKey
          });
        };
        try {
          await applyListLabels(drain);
        } catch {
          return {
            followUp: {
              id: `quick-add-list-labels:${created.id}`,
              message: `${created.title} was created, but its List labels still need to be applied.`,
              retry: () => applyListLabels()
            }
          };
        }
      }
      return detailsFollowUp ? { followUp: detailsFollowUp } : undefined;
    }
    if (quickAddOffline) {
      if (!offlineCaptureEnabled) {
        setError("Offline capture requires the current authenticated account.");
        throw new Error("Offline capture has no authenticated account authority.");
      }
      const result = await offlineQuickAdd.capture(value.title);
      if (!result.ok) {
        setError(result.error.message);
        throw result.error;
      }
      setError(null);
      return;
    }

    if (mode === "mock") {
      const task: PlannerTask = {
        id: createMutationId(),
        title: value.title,
        priority: value.priority,
        plannedMinutes: value.plannedMinutes ?? undefined,
        plannedDate: placement.plannedDate,
        backlogWeekStart: placement.backlogWeekStart,
        listId: value.listId,
        dueDate: value.dueDate,
        dueTime: value.dueTime,
        labelIds: value.labelIds,
        labels: value.labelIds.flatMap((labelId) => {
          const label = allActiveLabels.find(({ id }) => id === labelId);
          return label ? [label.name] : [];
        }),
        completed: false,
        rolloverCount: 0,
        sortKey: 1024,
        organizationSortKey: 1024,
        version: 1
      };
      mockTasksRef.current.push(task);
      mergeBraindumpTaskLocally(task);
      setTasks(
        filterMockTasks(
          mockTasksRef.current,
          selectedView,
          query,
          today,
          filters,
          mockTrashIdsRef.current
        )
      );
      return;
    }

    const { task } = await readJson<{ task: TaskSystemTaskPayload }>(
      await serverFetch("/api/task-system/tasks", {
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
      })
    );
    let savedTask = taskSystemTaskToPlannerTask(task);
    let retryLabels: (() => Promise<void>) | null = null;
    if (value.labelIds.length > 0) {
      const applyLabels = async () => {
        await assignQuickAddLabels({
          taskId: task.id,
          expectedTaskVersion: task.version,
          labelIds: value.labelIds,
          idempotencyKey: operationKeys.labelAssignmentIdempotencyKey
        });
        setRefreshRevision((current) => current + 1);
      };
      try {
        await applyLabels();
        savedTask = {
          ...savedTask,
          labelIds: value.labelIds,
          labels: value.labelIds.flatMap((labelId) => {
            const label = allActiveLabels.find(({ id }) => id === labelId);
            return label ? [label.name] : [];
          })
        };
      } catch {
        retryLabels = applyLabels;
      }
    }
    let retryAttachments: (() => Promise<void>) | null = null;
    if (attachments.length > 0) {
      let pendingAttachments = [...attachments];
      const attachFiles = async (): Promise<ClientTaskAttachment[]> => {
        if (!offlineReplicaOwnerId) throw new Error("Attachment ownership is unavailable.");
        const result = await attachDraftsToTask(offlineReplicaOwnerId, task.id, pendingAttachments);
        pendingAttachments = result.failures.map(({ draft }) => draft);
        const preview = result.attachments.find(({ contentType }) =>
          contentType.startsWith("image/")
        );
        if (preview) {
          savedTask = {
            ...savedTask,
            attachmentPreview: {
              id: preview.id,
              filename: preview.filename,
              contentType: preview.contentType
            }
          };
        }
        if (pendingAttachments.length > 0) throw result.failures[0]!.error;
        return result.attachments;
      };
      try {
        await attachFiles();
      } catch {
        retryAttachments = async () => {
          await attachFiles();
        };
      }
    }
    mergeTaskLocally(savedTask);
    setRefreshRevision((current) => current + 1);
    const followUpMessage =
      retryLabels && retryAttachments
        ? `${task.title} was created, but its labels and attachments still need to be applied.`
        : retryLabels
          ? `${task.title} was created, but its labels still need to be applied.`
          : retryAttachments
            ? `${task.title} was created, but its attachments still need to be uploaded.`
            : null;
    if (followUpMessage) {
      setError(null);
      return {
        followUp: {
          id: `quick-add-follow-up:${task.id}`,
          message: followUpMessage,
          retry: async () => {
            await retryLabels?.();
            await retryAttachments?.();
          }
        }
      };
    }
  }

  async function retryOfflineCapture(itemId: string) {
    try {
      await offlineQuickAdd.retry(itemId);
      setError(null);
    } catch (retryError) {
      setError(
        retryError instanceof Error ? retryError.message : "The local capture could not be retried."
      );
    }
  }

  async function copyOfflineCapture(title: string) {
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

  async function deleteOfflineCapture(itemId: string) {
    const item = offlineQuickAdd.items.find((candidate) => candidate.id === itemId);
    if (!item) return;
    try {
      await offlineQuickAdd.deleteCapture(itemId);
      const undo = { id: item.id, title: item.title };
      setOfflineDeleteUndo(undo);
      showOfflineDeleteUndo(undo);
      setError(null);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "The local capture could not be deleted."
      );
    }
  }

  function showOfflineDeleteUndo(undo: { id: string; title: string }) {
    // The button stays clickable while its notification closes. A second click would fail once the
    // first restored the capture, and a failed Undo shows this notification again.
    let used = false;
    showTasksNotification(() => {
      notifications.action(`Deleted “${undo.title}” from this device`, {
        id: "tasks-offline-delete-undo",
        action: {
          label: "Undo",
          onClick: () => {
            if (used) return;
            used = true;
            notifications.dismiss("tasks-offline-delete-undo");
            void undoOfflineCaptureDelete(undo);
          }
        }
      });
    });
  }

  async function undoOfflineCaptureDelete(
    deletedCapture: { id: string; title: string } | null = offlineDeleteUndo
  ) {
    if (!deletedCapture) return;
    try {
      await offlineQuickAdd.undoDelete(deletedCapture.id);
      setOfflineDeleteUndo(null);
      notifications.dismiss("tasks-offline-delete-undo");
      setError(null);
    } catch (undoError) {
      setError(
        undoError instanceof Error ? undoError.message : "The local capture could not be restored."
      );
      // Nothing else in Tasks can restore the capture.
      showOfflineDeleteUndo(deletedCapture);
    }
  }

  async function signOut(discardPending = false) {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutRecoveryOpen(false);
    let localReplicaPurged = false;
    try {
      if (mode === "live") {
        const result = await quickAddReplica.prepareForSessionEnd({ discardPending });
        if (result.status === "blocked") {
          setSignOutPendingCount(result.pendingCount);
          setSignOutConflictCount(result.conflictCount);
          setSignOutFileCount(unsyncedFileCounts(quickAddReplica.getSnapshot()).unsynced);
          setSignOutRecoveryOpen(true);
          return;
        }
        localReplicaPurged = result.hadReplica || result.fenced;
      }
      const response = await fetch("/api/auth/sign-out", { method: "POST" });
      if (!response.ok) throw new Error("Sign out failed.");
      window.location.assign("/");
    } catch {
      let sessionRecovered = false;
      if (localReplicaPurged && offlineReplicaSessionBinding) {
        try {
          await recoverPlannerReplicaSession(user.id, offlineReplicaSessionBinding);
          sessionRecovered = true;
        } catch {
          // The session remains fenced until the current account can be verified again.
        }
      }
      showTasksNotification(() => {
        notifications.error("Sign out could not be completed", {
          id: "tasks-sign-out",
          description: !localReplicaPurged
            ? "Your local planner was kept. Please try again."
            : sessionRecovered
              ? "This device’s saved planner was cleared. Reload online to restore your server data, then try again."
              : "Sign-out could not be confirmed, so this device’s saved planner remains cleared. Reconnect and try again.",
          duration: localReplicaPurged ? Number.POSITIVE_INFINITY : undefined
        });
      });
    } finally {
      setSigningOut(false);
    }
  }

  async function updateInspectedTask(
    task: PlannerTask,
    values: UpdateTaskInput,
    viewScoped = true
  ): Promise<void> {
    if (viewScoped ? taskViewReadOnly : readOnly) {
      throw new Error("Task changes are unavailable while Tasks is read-only.");
    }
    // A duration the user chooses is authoritative for this card, so the
    // automatic estimate stops being announced as pending.
    if (values.plannedMinutes !== undefined) automaticDurationProgress.cancel(task.id);
    try {
      let updated =
        mode === "mock"
          ? {
              ...task,
              ...(values.title === undefined ? {} : { title: values.title }),
              ...(values.notes === undefined
                ? {}
                : { notes: values.notes === null ? undefined : values.notes }),
              ...(values.plannedMinutes === undefined
                ? {}
                : {
                    plannedMinutes:
                      values.plannedMinutes === null ? undefined : values.plannedMinutes
                  }),
              ...(values.priority === undefined ? {} : { priority: values.priority }),
              ...(values.completed === undefined ? {} : { completed: values.completed }),
              version: (task.version ?? 0) + 1
            }
          : task;
      if (mode === "live") {
        await quickAddReplica.initialize();
        updated =
          (await updateTaskFields({ replica: quickAddReplica }, { taskId: task.id, values })) ??
          updated;
      }
      mergeTaskLocally(updated);
      setError(null);
      if (mode === "live") offlineQuickAdd.startDrain();
    } catch (error) {
      reconcileTaskSystemConflict(error, { draftPreserved: true });
      throw error;
    }
  }

  async function setInspectedTaskScheduledTime(
    task: PlannerTask,
    plannedStartMinutes: number | null
  ): Promise<void> {
    if (taskViewReadOnly || selectedView === "trash") {
      throw new Error("Scheduled time is unavailable while Tasks is read-only.");
    }
    if (!task.plannedDate) {
      throw new Error("Plan this task for a day before setting its scheduled time.");
    }
    try {
      const updated =
        mode === "mock"
          ? {
              ...task,
              plannedStartMinutes,
              version: (task.version ?? 0) + 1
            }
          : await (async () => {
              await quickAddReplica.initialize();
              return setTaskPlannedStart(
                { replica: quickAddReplica },
                { taskId: task.id, plannedStartMinutes }
              );
            })();
      mergeTaskLocally(updated);
      setError(null);
      if (mode === "live") offlineQuickAdd.startDrain();
    } catch (error) {
      reconcileTaskSystemConflict(error, { draftPreserved: true });
      throw error;
    }
  }

  async function toggleTaskCardLabel(
    task: PlannerTask,
    label: TaskLibraryLabel,
    selected: boolean,
    viewScoped = true
  ): Promise<void> {
    if (viewScoped ? taskViewReadOnly : readOnly) {
      throw new Error("Labels are unavailable while Tasks is read-only.");
    }
    const currentTask =
      tasksRef.current.find((candidate) => candidate.id === task.id) ??
      braindumpTasksRef.current.find((candidate) => candidate.id === task.id) ??
      task;
    const currentLabelIds = currentTask.labelIds ?? [];
    const alreadySelected = currentLabelIds.includes(label.id);
    if (alreadySelected === selected) return;
    if (selected && label.archived) throw new Error("That label is no longer available.");
    if (label.listId && label.listId !== currentTask.listId) {
      throw new Error("That label belongs to a different List.");
    }

    const nextLabelIds = selected
      ? [...currentLabelIds, label.id]
      : currentLabelIds.filter((labelId) => labelId !== label.id);
    const previousMetadata = {
      version: currentTask.version ?? 0,
      labelIds: currentLabelIds,
      labels: currentTask.labels ?? []
    };
    const revision = (taskLabelMutationRevisionRef.current.get(currentTask.id) ?? 0) + 1;
    taskLabelMutationRevisionRef.current.set(currentTask.id, revision);
    if (!taskLabelAuthoritativeRef.current.has(currentTask.id)) {
      taskLabelAuthoritativeRef.current.set(currentTask.id, previousMetadata);
    }
    const optimisticLabels = nextLabelIds.flatMap((labelId) => {
      const option = allLabelsById.get(labelId);
      if (option) return [option.name];
      const previousIndex = currentLabelIds.indexOf(labelId);
      const previousName = currentTask.labels?.[previousIndex];
      return previousName ? [previousName] : [];
    });
    updateTaskMetadata(currentTask.id, {
      labelIds: nextLabelIds,
      labels: optimisticLabels
    });
    try {
      const result = await enqueueTaskLabelMutationRef.current(
        [`task:${currentTask.id}`],
        async (): Promise<{
          taskId: string;
          taskVersion: number;
          labels: TaskLibraryLabel[];
        }> => {
          const authoritative = taskLabelAuthoritativeRef.current.get(currentTask.id) ?? {
            version: currentTask.version ?? 0,
            labelIds: currentLabelIds,
            labels: currentTask.labels ?? []
          };
          if (mode === "mock") {
            return {
              taskId: currentTask.id,
              taskVersion: authoritative.version + 1,
              labels: nextLabelIds.flatMap((labelId) => {
                const option = allLabelsById.get(labelId);
                return option ? [option] : [];
              })
            };
          }
          if (label.listId) {
            const inLabelList = (labelId: string) =>
              allLabelsById.get(labelId)?.listId === label.listId;
            // ADR 0026 (2026-11-08 amendment): while the server advertises `set-list-labels`, the
            // change is queued in the replica; otherwise the online PUT below runs as it always
            // has.
            const outbox = listLabelsOutbox(
              offlineCaptureEnabled ? quickAddReplica : null,
              offlineQuickAdd.online,
              {
                taskId: currentTask.id,
                listId: label.listId,
                labelIds: nextLabelIds.filter(inLabelList)
              }
            );
            if (outbox) {
              const queued = await assignTaskListLabels(outbox, {
                taskId: currentTask.id,
                listId: label.listId,
                labels: nextLabelIds.filter(inLabelList).flatMap((labelId) => {
                  const option = allLabelsById.get(labelId);
                  return option ? [{ id: labelId, name: option.name }] : [];
                })
              });
              if (queued.route === "outbox") {
                offlineQuickAdd.startDrain();
                return {
                  taskId: currentTask.id,
                  taskVersion: queued.task?.version ?? authoritative.version,
                  labels: nextLabelIds.flatMap((labelId) => {
                    const option = allLabelsById.get(labelId);
                    return option ? [option] : [];
                  })
                };
              }
            }
            const payload = await assignTaskListLabelsOnline<TaskLibraryLabel>(
              { request: serverFetch, createId: createMutationId, readJson },
              {
                taskId: currentTask.id,
                listId: label.listId,
                expectedTaskVersion: authoritative.version,
                labelIds: nextLabelIds.filter(inLabelList)
              }
            );
            return {
              taskId: payload.taskId,
              taskVersion: payload.taskVersion,
              labels: orderedLabels(
                nextLabelIds,
                nextLabelIds.flatMap((labelId) => {
                  const option = allLabelsById.get(labelId);
                  return option ? [option] : [];
                }),
                payload.labels
              )
            };
          }
          await quickAddReplica.initialize();
          const saved = await setTaskGlobalLabels(
            { replica: quickAddReplica },
            {
              taskId: currentTask.id,
              labels: nextLabelIds.flatMap((labelId) => {
                const option = allLabelsById.get(labelId);
                return option ? [option] : [];
              })
            }
          );
          offlineQuickAdd.startDrain();
          return {
            taskId: currentTask.id,
            taskVersion: saved.version ?? authoritative.version,
            labels: nextLabelIds.flatMap((labelId) => {
              const option = allLabelsById.get(labelId);
              return option ? [option] : [];
            })
          };
        }
      );
      const authoritative = {
        version: result.taskVersion,
        labelIds: result.labels.map(({ id }) => id),
        labels: result.labels.map(({ name }) => name)
      };
      taskLabelAuthoritativeRef.current.set(currentTask.id, authoritative);
      if (taskLabelMutationRevisionRef.current.get(currentTask.id) === revision) {
        updateTaskMetadata(currentTask.id, authoritative);
        taskLabelAuthoritativeRef.current.delete(currentTask.id);
        setError(null);
        setStatusMessage(
          `${selected ? "Applied" : "Removed"} ${label.name} ${selected ? "to" : "from"} ${currentTask.title}.`
        );
      } else {
        updateTaskMetadata(currentTask.id, { version: result.taskVersion });
      }
    } catch (error) {
      if (taskLabelMutationRevisionRef.current.get(currentTask.id) === revision) {
        const authoritative =
          taskLabelAuthoritativeRef.current.get(currentTask.id) ?? previousMetadata;
        updateTaskMetadata(currentTask.id, authoritative);
        taskLabelAuthoritativeRef.current.delete(currentTask.id);
        reconcileTaskSystemConflict(error, { draftPreserved: true });
        throw error;
      }
    }
  }

  async function moveInspectedTask(
    task: PlannerTask,
    destination: string | null,
    viewScoped = true,
    destinationIndex?: number
  ): Promise<void> {
    if (viewScoped ? taskViewReadOnly : readOnly) {
      throw new Error("Task planning is unavailable while Tasks is read-only.");
    }
    try {
      if (mode === "live") await quickAddReplica.initialize();
      const placement = placementForGroup(destination ?? BRAINDUMP_GROUP);
      const destinationGroup = destination ?? BRAINDUMP_GROUP;
      const destinationTasks = (
        mode === "live" ? quickAddReplica.getSnapshot().tasks : mockTasksRef.current
      ).filter(
        (candidate) => candidate.id !== task.id && taskGroup(candidate) === destinationGroup
      );
      const index =
        destinationIndex ?? tomorrowDestinationIndex(destinationGroup, destinationTasks, [task]);
      const updated =
        mode === "mock"
          ? {
              ...task,
              ...placement,
              sortKey: (index + 1) * 1024,
              version: (task.version ?? 0) + 1
            }
          : await placeTask(
              { replica: quickAddReplica },
              { taskId: task.id, group: destinationGroup, index }
            );
      mergeTaskLocally(updated);
      setError(null);
      if (mode === "live") offlineQuickAdd.startDrain();
    } catch (error) {
      reconcileTaskSystemConflict(error, { draftPreserved: true });
      throw error;
    }
  }

  async function setInspectedTaskDue(
    task: PlannerTask,
    dueDate: string | null,
    dueTime: string | null,
    viewScoped = true
  ): Promise<void> {
    if (viewScoped ? taskViewReadOnly : readOnly) {
      throw new Error("Due dates are unavailable while Tasks is read-only.");
    }
    try {
      if (mode === "live") await quickAddReplica.initialize();
      const normalizedDueTime = dueDate ? dueTime : null;
      const updated =
        mode === "mock"
          ? {
              ...task,
              dueDate,
              dueTime: normalizedDueTime,
              version: (task.version ?? 0) + 1
            }
          : await setTaskDueDate(
              { replica: quickAddReplica },
              { taskId: task.id, dueDate, dueTime }
            );
      mergeTaskLocally(updated);
      setError(null);
      if (mode === "live") offlineQuickAdd.startDrain();
    } catch (error) {
      reconcileTaskSystemConflict(error, { draftPreserved: true });
      throw error;
    }
  }

  async function setInspectedTaskStatus(
    task: PlannerTask,
    status: NonNullable<PlannerTask["status"]>,
    viewScoped = true
  ): Promise<void> {
    if (viewScoped ? taskViewReadOnly : readOnly) {
      throw new Error("Statuses are unavailable while Tasks is read-only.");
    }
    // ADR 0032 (2026-11-08 amendment): while the server advertises `set-status`, the choice is
    // queued in the replica and works offline; otherwise it keeps the online path.
    const statusContext = offlineCaptureEnabled
      ? { replica: quickAddReplica, online: offlineQuickAdd.online }
      : null;
    if (
      mode === "live" &&
      (statusContext
        ? taskStatusRoute(statusContext, task.id) === "needs-connection"
        : !offlineQuickAdd.online)
    ) {
      throw new Error("Connect to the internet to change status.");
    }
    const currentTask =
      tasksRef.current.find((candidate) => candidate.id === task.id) ??
      braindumpTasksRef.current.find((candidate) => candidate.id === task.id) ??
      task;
    if (currentTask.status?.id === status.id) return;
    const previous = {
      status: currentTask.status,
      completed: currentTask.completed,
      completedAt: currentTask.completedAt
    };
    const revision = (taskStatusMutationRevisionRef.current.get(task.id) ?? 0) + 1;
    taskStatusMutationRevisionRef.current.set(task.id, revision);
    const completed = status.category === "complete";
    const becameCompleted = completed && !currentTask.completed;
    if (becameCompleted) prepareTaskCompletionSound();
    mergeTaskLocally({
      ...currentTask,
      status,
      completed,
      completedAt: completed ? (currentTask.completedAt ?? new Date().toISOString()) : null
    });
    try {
      const choice = statusContext
        ? await chooseTaskStatus(statusContext, { taskId: currentTask.id, statusId: status.id })
        : null;
      const saved =
        mode === "mock"
          ? {
              ...currentTask,
              completed: status.category === "complete",
              completedAt:
                status.category === "complete"
                  ? (currentTask.completedAt ?? new Date().toISOString())
                  : null,
              status,
              version: (currentTask.version ?? 0) + 1
            }
          : choice?.route === "outbox"
            ? (choice.task ?? currentTask)
            : await assignCanonicalTaskStatus(
                await synchronizeTaskLibraryCanonicalTask(currentTask, quickAddReplica),
                status
              );
      if (taskStatusMutationRevisionRef.current.get(task.id) === revision) {
        mergeTaskLocally(saved);
        if (becameCompleted) playTaskCompletionSound();
      }
      setError(null);
      setStatusMessage(`${currentTask.title} moved to ${status.name}.`);
      if (mode === "live") {
        offlineQuickAdd.startDrain();
        setRefreshRevision((current) => current + 1);
      }
    } catch (error) {
      if (taskStatusMutationRevisionRef.current.get(task.id) === revision) {
        const latest =
          tasksRef.current.find((candidate) => candidate.id === task.id) ??
          braindumpTasksRef.current.find((candidate) => candidate.id === task.id) ??
          currentTask;
        mergeTaskLocally({ ...latest, ...previous });
      }
      reconcileTaskSystemConflict(error, { draftPreserved: true });
      if (error instanceof TaskCommandNeedsConnectionError) {
        throw new Error("Connect to the internet to change status.");
      }
      throw error;
    }
  }

  async function assignInspectedTaskList(
    task: PlannerTask,
    listId: string | null,
    viewScoped = true
  ): Promise<void> {
    if (viewScoped ? taskViewReadOnly : readOnly) {
      throw new Error("List assignment is unavailable while Tasks is read-only.");
    }
    try {
      if ((task.listId ?? null) === listId) return;
      const targetList = listId ? activeLists.find((list) => list.id === listId) : null;
      if (listId && !targetList) throw new Error("That List is no longer available.");
      if (mode === "live") await quickAddReplica.initialize();
      const updated =
        mode === "mock"
          ? {
              ...task,
              listId,
              status: undefined,
              statusOptions: listId ? DEFAULT_PLANNER_TASK_STATUSES : undefined,
              version: (task.version ?? 0) + 1
            }
          : await assignTaskList(
              { replica: quickAddReplica },
              { taskId: task.id, listId, listVersion: targetList?.version }
            );
      mergeTaskLocally(updated);
      setError(null);
      if (mode === "live") refreshListStatusesAfterSync([updated], listId);
    } catch (error) {
      reconcileTaskSystemConflict(error, { draftPreserved: true });
      throw error;
    }
  }

  async function setInspectedTaskLabels(
    task: PlannerTask,
    nextLabels: readonly TaskLabelOption[],
    changedScopeListId?: string | null
  ): Promise<PlannerTask> {
    if (taskViewReadOnly || selectedView === "trash") {
      throw new Error("Labels are unavailable while Tasks is read-only.");
    }
    const currentTask =
      tasksRef.current.find((candidate) => candidate.id === task.id) ??
      braindumpTasksRef.current.find((candidate) => candidate.id === task.id) ??
      task;
    try {
      const effectiveScopeListId = labelChangeScope(
        currentTask.labelIds ?? [],
        nextLabels,
        allLabelsById,
        changedScopeListId
      );
      let saved: PlannerTask;
      if (mode === "mock") {
        saved = {
          ...currentTask,
          version: (currentTask.version ?? 0) + 1,
          labelIds: nextLabels.map(({ id }) => id),
          labels: nextLabels.map(({ name }) => name)
        };
      } else if (effectiveScopeListId) {
        if (effectiveScopeListId !== currentTask.listId) {
          throw new Error("That label belongs to a different List.");
        }
        const scopedLabels = nextLabels.filter((label) => label.listId === effectiveScopeListId);
        // ADR 0026 (2026-11-08 amendment): while the server advertises `set-list-labels`, the
        // change is queued in the replica; otherwise the online PUT below runs as it always has.
        const outbox = listLabelsOutbox(
          offlineCaptureEnabled ? quickAddReplica : null,
          offlineQuickAdd.online,
          {
            taskId: currentTask.id,
            listId: effectiveScopeListId,
            labelIds: scopedLabels.map(({ id }) => id)
          }
        );
        const queued = outbox
          ? await assignTaskListLabels(outbox, {
              taskId: currentTask.id,
              listId: effectiveScopeListId,
              labels: scopedLabels.map(({ id, name }) => ({ id, name }))
            })
          : null;
        if (queued?.route === "outbox") {
          saved = {
            ...(queued.task ?? currentTask),
            labelIds: nextLabels.map(({ id }) => id),
            labels: nextLabels.map(({ name }) => name)
          };
        } else {
          const payload = await assignTaskListLabelsOnline<TaskLibraryLabel>(
            { request: serverFetch, createId: createMutationId, readJson },
            {
              taskId: currentTask.id,
              listId: effectiveScopeListId,
              expectedTaskVersion: currentTask.version ?? 0,
              labelIds: nextLabels
                .filter((label) => label.listId === effectiveScopeListId)
                .map(({ id }) => id)
            }
          );
          const authoritativeLabels = orderedLabels<TaskLabelOption>(
            nextLabels.map(({ id }) => id),
            nextLabels,
            payload.labels
          );
          saved = {
            ...currentTask,
            version: payload.taskVersion,
            labelIds: authoritativeLabels.map(({ id }) => id),
            labels: authoritativeLabels.map(({ name }) => name)
          };
        }
      } else {
        await quickAddReplica.initialize();
        const globallySaved = await setTaskGlobalLabels(
          { replica: quickAddReplica },
          { taskId: currentTask.id, labels: nextLabels }
        );
        saved = {
          ...globallySaved,
          labelIds: nextLabels.map(({ id }) => id),
          labels: nextLabels.map(({ name }) => name)
        };
      }
      mergeTaskLocally(saved);
      const discoveredLabels = nextLabels.map((label) => ({
        ...label,
        normalizedName:
          "normalizedName" in label && typeof label.normalizedName === "string"
            ? label.normalizedName
            : label.name.trim().toLocaleLowerCase("en"),
        colorToken: label.colorToken ?? "stone",
        archived: label.archived ?? false
      }));
      setLabels((current) => {
        const knownIds = new Set(current.map(({ id }) => id));
        return [
          ...current,
          ...discoveredLabels.filter((label) => !label.listId && !knownIds.has(label.id))
        ];
      });
      setListLabels((current) => {
        const knownIds = new Set(current.map(({ id }) => id));
        return [
          ...current,
          ...discoveredLabels.filter((label) => label.listId && !knownIds.has(label.id))
        ];
      });
      setError(null);
      if (mode === "live") offlineQuickAdd.startDrain();
      return saved;
    } catch (error) {
      reconcileTaskSystemConflict(error, { draftPreserved: true });
      throw error;
    }
  }

  async function mutateTask(
    task: PlannerTask,
    action: "complete" | "trash" | "restore",
    values: Record<string, unknown> = {},
    viewScoped = true,
    /** Shows a failure inline (`true`), not at all (`false`), or hands it to the caller. */
    surfaceFailure: boolean | ((message: string) => void) = true,
    sound = true
  ): Promise<boolean> {
    if (viewScoped ? taskViewReadOnly : readOnly) return false;
    if (pendingTaskId === task.id) return false;
    const changeBlockedReason = taskChangeBlockedReason(task);
    // ADR 0055, "Task restore", local cancel: a task whose Move to Trash never left this device is
    // restored here, offline too, and nothing is sent. It may wait for a sync in flight, so the
    // task shows its progress meanwhile.
    const tryLocalCancel = !changeBlockedReason && action === "restore" && mode === "live";
    if (tryLocalCancel) setPendingTaskId(task.id);
    // Then, while `restore` is queueable, the restore is queued here (ADR 0055, "Task restore").
    const deviceRestore = tryLocalCancel ? await restoreOnDevice(quickAddReplica, task.id) : null;
    const restoredOnDevice = deviceRestore?.kind === "restored" ? deviceRestore.task : null;
    const blockedReason =
      changeBlockedReason ??
      (deviceRestore?.kind === "failed"
        ? `“${task.title}” wasn’t restored. This device couldn’t save the change.`
        : action === "restore" && mode === "live" && !restoredOnDevice && !offlineQuickAdd.online
          ? "Restoring from Trash needs a connection. Try again when you’re online."
          : null);
    if (blockedReason) {
      if (tryLocalCancel) setPendingTaskId(null);
      setStatusMessage(blockedReason);
      if (surfaceFailure) {
        showTasksNotification(() => {
          notifications.info(blockedReason, { id: "tasks-task-busy" });
        });
      }
      return false;
    }
    if (action === "complete" && values.completed === true && sound) {
      prepareTaskCompletionSound();
    }
    const showAuthoritativeProgress = action === "restore" || Boolean(task.recurrenceStatus);
    if (showAuthoritativeProgress) setPendingTaskId(task.id);
    try {
      let savedTask: PlannerTask | null = null;
      if (restoredOnDevice) {
        savedTask = restoredOnDevice;
      } else if (mode === "mock") {
        mockTasksRef.current = mockTasksRef.current.map((candidate) =>
          candidate.id === task.id
            ? {
                ...candidate,
                completed: action === "complete" ? Boolean(values.completed) : candidate.completed,
                version: (candidate.version ?? 0) + 1
              }
            : candidate
        );
        if (action === "trash") mockTrashIdsRef.current.add(task.id);
        if (action === "restore") mockTrashIdsRef.current.delete(task.id);
        savedTask = mockTasksRef.current.find((candidate) => candidate.id === task.id) ?? null;
        setTasks(
          filterMockTasks(
            mockTasksRef.current,
            selectedView,
            query,
            today,
            filters,
            mockTrashIdsRef.current
          )
        );
      } else {
        if (task.parentTaskId && action === "trash") {
          throw new Error("Remove a checklist task from its parent checklist.");
        }
        await quickAddReplica.initialize();
        if (
          task.recurrenceStatus &&
          ((action === "complete" && values.completed === true) || action === "trash")
        ) {
          if (!offlineQuickAdd.online) {
            throw new Error("Recurring task transitions require a connection.");
          }
          const recurring = await transitionRecurringTask(
            task,
            action === "complete" ? "complete" : "trash",
            {
              prepareTask: (candidate) =>
                synchronizeTaskLibraryCanonicalTask(candidate, quickAddReplica)
            }
          );
          if (recurring.handled) {
            mergeTaskLocally(recurring.closedTask);
            if (recurring.nextTask) mergeTaskLocally(recurring.nextTask);
            if (action === "trash") {
              setTrashUndo(null);
              notifications.dismiss("tasks-task-trash-undo");
            }
            setError(null);
            setStatusMessage(
              action === "complete"
                ? recurring.nextTask
                  ? `${task.title} marked complete. The next occurrence was created.`
                  : `${task.title} marked complete.`
                : recurring.nextTask
                  ? `Moved ${task.title} to Trash. The next occurrence was created.`
                  : `Moved ${task.title} to Trash.`
            );
            window.dispatchEvent(
              new CustomEvent("uredan:task-system-changed", {
                detail: { closedTaskId: task.id }
              })
            );
            setRefreshRevision((current) => current + 1);
            if (action === "complete") {
              if (sound) playTaskCompletionSound();
              clearTaskSelection();
            }
            return true;
          }
        }
        // A checklist task is not always a replica row; it keeps the canonical route rather
        // than failing with "Task not found" (backlog flag 11).
        const replicaHoldsTask = quickAddReplica
          .getSnapshot()
          .tasks.some(({ id }) => id === task.id);
        if (action === "complete" && !replicaHoldsTask && !offlineQuickAdd.online) {
          throw new Error("Checklist tasks need a connection to change completion.");
        }
        // A task the device does not hold yet, such as one the page read from the server before
        // this device pulled it, moves to Trash through the server.
        if (action === "trash" && !replicaHoldsTask && !offlineQuickAdd.online) {
          throw new Error(
            "Moving this task to Trash needs a connection. Try again when you’re online."
          );
        }
        if (action === "complete" && replicaHoldsTask) {
          savedTask = await setTaskCompletion(
            { replica: quickAddReplica },
            { taskId: task.id, completed: Boolean(values.completed) }
          );
          offlineQuickAdd.startDrain();
        } else if (action === "trash" && replicaHoldsTask) {
          await moveToTrashOnDevice({ replica: quickAddReplica }, task.id);
          savedTask = task;
          offlineQuickAdd.startDrain();
        } else {
          const payload = await readJson<{ task: TaskSystemTaskPayload }>(
            await serverFetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}`, {
              method: "PATCH",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                mutationId: createMutationId(),
                expectedVersion: task.version ?? 0,
                action,
                ...values
              })
            })
          );
          savedTask = taskSystemTaskToPlannerTask(payload.task);
          setRefreshRevision((current) => current + 1);
        }
      }
      if (savedTask) {
        if (action === "trash") removeBraindumpTaskLocally(savedTask.id);
        else mergeTaskLocally(savedTask);
      }
      if (action === "trash" && savedTask) {
        setTrashUndo(savedTask);
        showTasksNotification(() => {
          notifications.action(`Moved “${savedTask.title}” to Trash`, {
            id: "tasks-task-trash-undo",
            description: "Undo restores its previous placement.",
            action: {
              label: "Undo",
              onClick: () => {
                notifications.dismiss("tasks-task-trash-undo");
                void undoTaskTrash(savedTask);
              }
            }
          });
        });
      }
      if (action === "restore" && trashUndo?.id === task.id) {
        setTrashUndo(null);
        notifications.dismiss("tasks-task-trash-undo");
      }
      setError(null);
      setStatusMessage(
        action === "complete"
          ? `${task.title} marked ${values.completed ? "complete" : "incomplete"}.`
          : action === "trash"
            ? `Moved ${task.title} to Trash.`
            : `Restored ${task.title}.`
      );
      if (action === "complete") {
        if (values.completed === true && sound) playTaskCompletionSound();
        clearTaskSelection();
      }
      return true;
    } catch (mutationError) {
      const report = typeof surfaceFailure === "function" ? surfaceFailure : null;
      const conflict = reconcileTaskSystemConflict(mutationError, {
        surfaceError: surfaceFailure === true
      });
      if (conflict) {
        report?.(conflict);
      } else {
        const message =
          mutationError instanceof Error ? mutationError.message : "The task could not be changed.";
        if (report) report(message);
        else if (surfaceFailure) setError(message);
        setRefreshRevision((current) => current + 1);
      }
      return false;
    } finally {
      if (showAuthoritativeProgress) setPendingTaskId(null);
    }
  }

  /**
   * Move to Trash from task details, which is a modal dialog: a failure is thrown to it, so it
   * shows in the dialog's own error line ("Task not moved"), as Complete's does, and not on the
   * page behind it.
   */
  async function trashInspectedTask(task: PlannerTask) {
    const failures: string[] = [];
    const moved = await mutateTask(task, "trash", {}, true, (message) => failures.push(message));
    if (moved) closeTaskInspector();
    else if (failures.length > 0) throw new Error(failures.at(-1));
  }

  async function undoTaskTrash(trashedTask: PlannerTask | null = trashUndo) {
    const task = trashedTask;
    if (!task) return;
    restoredTaskFocusRef.current = task.id;
    // A slow Undo, such as one waiting for a sync, shows and announces its progress: the task is
    // not on screen while it is in Trash, and the Undo notification has closed.
    const restored = await withRestoreProgress(() => mutateTask(task, "restore"), {
      onSlow: () => {
        setStatusMessage(`Restoring ${task.title}…`);
        showTasksNotification(() => {
          notifications.message(`Restoring “${task.title}”…`, {
            id: "tasks-task-trash-restoring",
            duration: Number.POSITIVE_INFINITY
          });
        });
      },
      onSettled: () => notifications.dismiss("tasks-task-trash-restoring")
    });
    if (restored) {
      setTrashUndo(null);
      notifications.dismiss("tasks-task-trash-undo");
      setStatusMessage(`Restored ${task.title}.`);
      focusTaskLibraryTask(task.id);
    } else {
      restoredTaskFocusRef.current = null;
    }
  }

  async function permanentlyDeleteSelectedTask() {
    const task = permanentDeleteTask;
    if (
      !task ||
      permanentDeleteConfirmation !== task.title ||
      serverOnlyTaskChangesDisabled ||
      pendingTaskId === task.id
    ) {
      return;
    }
    setPendingTaskId(task.id);
    try {
      if (mode === "mock") {
        mockTasksRef.current = mockTasksRef.current.filter((candidate) => candidate.id !== task.id);
        mockTrashIdsRef.current.delete(task.id);
      } else {
        await readJson<{ taskId: string; deleted: boolean }>(
          await serverFetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}`, {
            method: "DELETE",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              mutationId: createMutationId(),
              expectedVersion: task.version ?? 0
            })
          })
        );
      }
      setTasks((current) => current.filter((candidate) => candidate.id !== task.id));
      removeBraindumpTaskLocally(task.id);
      setPermanentDeleteTask(null);
      setPermanentDeleteConfirmation("");
      setError(null);
      setStatusMessage(`Permanently deleted ${task.title}.`);
      setRefreshRevision((current) => current + 1);
    } catch (deleteError) {
      if (!reconcileTaskSystemConflict(deleteError)) {
        setError(
          deleteError instanceof Error
            ? `${deleteError.message} The task remains in Trash.`
            : "The task was not permanently deleted."
        );
        setRefreshRevision((current) => current + 1);
      }
    } finally {
      setPendingTaskId(null);
    }
  }

  async function loadCompletedDesktopBraindump() {
    if (completedBraindumpStatus === "loading") return;
    if (mode === "live" && !offlineQuickAdd.online && localReplicaSnapshot.initialized) {
      // The replica projection already supplied completed Braindump tasks.
      setCompletedBraindumpStatus("loaded");
      return;
    }
    setCompletedBraindumpStatus("loading");
    try {
      const loaded =
        mode === "mock"
          ? mockTasksRef.current.filter(
              (task) =>
                task.completed &&
                !mockTrashIdsRef.current.has(task.id) &&
                isBraindumpProjection(task)
            )
          : await loadEveryTaskPage(
              new URLSearchParams({
                view: "completed",
                placement: "unscheduled",
                completion: "completed"
              }),
              serverFetch
            );
      setCompletedBraindumpTasks(sortBraindumpProjection(loaded));
      setCompletedBraindumpStatus("loaded");
    } catch {
      setCompletedBraindumpStatus("error");
    }
  }

  async function createDesktopBraindumpTask(
    title: string,
    options: TaskComposerSubmitOptions,
    operationKeys: TaskComposerOperationKeys
  ): Promise<QuickAddSubmitResult> {
    return createQuickTask(
      {
        title,
        listId: options.listId,
        plannedDestination: null,
        dueDate: options.dueDate,
        dueTime: null,
        priority: options.priority,
        plannedMinutes: options.plannedMinutes,
        labelIds: options.labelIds
      },
      operationKeys,
      options.attachments
    );
  }

  /**
   * The List version this device last read, for a replica List assignment: the newer of this
   * page's Lists and the replica's catalog, which another page or tab may have refreshed. A
   * capture's or copy's Retry calls it again later, so it reads the page's Lists as they are now.
   */
  async function replicaListVersion(listId: string | null): Promise<number | null> {
    if (!listId) return null;
    const loaded = activeListsRef.current.find(({ id }) => id === listId)?.version;
    const catalog = await quickAddReplica.loadTaskMetadataCatalog().catch(() => null);
    const cached = catalog?.lists.find(({ id }) => id === listId)?.version;
    const known = [loaded, cached].filter((version): version is number =>
      Number.isInteger(version)
    );
    return known.length > 0 ? Math.max(...known) : null;
  }

  /**
   * Offer to re-apply a duplicate's List or labels that did not commit locally. The retry acts
   * on the same copy, so it never creates another duplicate.
   */
  function offerDuplicateDetailRetry(
    title: string,
    failures: readonly DuplicateMetadataFailure[],
    retry: () => Promise<LocalTaskDetailsResult>
  ) {
    showTasksNotification(() => {
      notifications.action("Task duplicated with fewer details", {
        id: "tasks-task-duplicate",
        description: duplicateFailureDescription(failures),
        action: {
          label: "Retry",
          onClick: () => {
            notifications.dismiss("tasks-task-duplicate");
            void retry().then((result) => {
              if (result.task) mergeTaskLocally(result.task);
              if (result.retry) {
                offerDuplicateDetailRetry(
                  title,
                  duplicateDetailFailures(result.failures),
                  result.retry
                );
                return;
              }
              setStatusMessage(`Applied the remaining details to ${title}.`);
              offlineQuickAdd.startDrain();
            });
          }
        }
      });
    });
  }

  async function duplicateTask(task: PlannerTask): Promise<void> {
    if (taskViewReadOnly || pendingTaskId === task.id || batchSavingTaskIds.has(task.id)) return;

    try {
      if (mode === "mock") {
        const duplicated = duplicateTaskProjection(task, createMutationId);
        mockTasksRef.current = mergeTasksInStableOrder(
          mockTasksRef.current,
          [duplicated],
          "prepend"
        );
        const visible = filterMockTasks(
          [duplicated],
          selectedView,
          query,
          today,
          filters,
          mockTrashIdsRef.current
        );
        if (visible.length > 0) {
          setTasks((current) => mergeTasksInStableOrder(current, visible, "prepend"));
        }
        mergeBraindumpTaskLocally(duplicated);
        setStatusMessage(`Duplicated ${task.title}.`);
        return;
      }

      await quickAddReplica.initialize();
      const duplicate = await duplicateTaskCommand(
        { replica: quickAddReplica },
        {
          source: task,
          id: createMutationId(),
          labelsById: allLabelsById,
          listVersion: (listId) => replicaListVersion(listId)
        }
      );
      const { task: duplicated, failures: metadataFailures, needsServerDetails } = duplicate;
      const retryDetails = duplicate.retryList;
      // Only the List step can be retried on the copy; unknown labels are reported instead.
      const localFailures: DuplicateMetadataFailure[] = retryDetails ? ["List"] : [];
      const visible = filterMockTasks([duplicated], selectedView, query, today, filters);
      if (visible.length > 0) {
        setTasks((current) => mergeTasksInStableOrder(current, visible, "prepend"));
      }
      mergeBraindumpTaskLocally(duplicated);
      setError(null);
      setStatusMessage(`Duplicated ${task.title}.`);
      const drained = offlineQuickAdd.drain().catch(() => undefined);
      // A separate id keeps these from replacing the Retry offered for local details.
      const warn = (description: string) =>
        showTasksNotification(() => {
          notifications.warning("Task duplicated with fewer details", {
            id: "tasks-task-duplicate-details",
            description
          });
        });
      // The copy exists; a List or label step that did not commit can be retried on this copy.
      if (retryDetails) offerDuplicateDetailRetry(duplicated.title, localFailures, retryDetails);
      if (!offlineQuickAdd.online) {
        if (retryDetails) return;
        if (metadataFailures.length > 0) warn(duplicateFailureDescription(metadataFailures));
        else if (needsServerDetails) {
          warn(duplicateOfflineDescription());
        }
        return;
      }
      // The copy already exists locally. Details the replica cannot express yet follow once its
      // create is acknowledged, without blocking the command or the card.
      void drained
        .then(() =>
          duplicate.copyServerDetails({
            prepareDuplicate: () =>
              synchronizeTaskLibraryCanonicalTask(duplicated, quickAddReplica),
            createId: createMutationId
          })
        )
        .then((failures) => {
          const allFailures = [...(retryDetails ? [] : metadataFailures), ...failures];
          if (needsServerDetails) {
            setRefreshRevision((current) => current + 1);
          }
          if (allFailures.length > 0) warn(duplicateFailureDescription(allFailures));
        });
    } catch {
      showTasksNotification(() => {
        notifications.error("Task wasn’t duplicated", {
          id: "tasks-task-duplicate",
          description: "The original task was not changed. Try again."
        });
      });
    }
  }

  async function splitInspectedTaskDuration(
    task: PlannerTask,
    originalPlannedMinutes: number,
    createdPlannedMinutes: number
  ): Promise<void> {
    // Saved on this device while the server advertises `split-duration` (ADR 0034, 2026-11-08
    // amendment); otherwise the online split, which needs a connection.
    // Only a split that saves on this device touches the replica; any other split keeps the
    // online route, as before, even when the replica cannot open.
    const local =
      mode === "live" && splitSavesLocally({ replica: quickAddReplica }, task.id)
        ? await splitTaskDurationCommand(
            { replica: quickAddReplica, online: offlineQuickAdd.online },
            {
              taskId: task.id,
              originalPlannedMinutes,
              createdPlannedMinutes,
              createId: createMutationId
            }
          )
        : { route: "online" as const };
    if (mode === "live" && local.route === "online" && !offlineQuickAdd.online) {
      throw new Error("Task splitting is unavailable while offline.");
    }
    const result =
      local.route === "outbox"
        ? local
        : mode === "mock"
          ? {
              source: {
                ...task,
                plannedMinutes: originalPlannedMinutes,
                version: (task.version ?? 0) + 1
              },
              created: {
                ...task,
                id: createMutationId(),
                plannedMinutes: createdPlannedMinutes,
                plannedStartMinutes:
                  task.plannedStartMinutes == null ||
                  task.plannedStartMinutes + originalPlannedMinutes >= 1440
                    ? null
                    : task.plannedStartMinutes + originalPlannedMinutes,
                sortKey: task.sortKey + 0.5,
                version: 1
              }
            }
          : await splitTaskDuration(task, originalPlannedMinutes, createdPlannedMinutes);
    setTasks((current) =>
      current.flatMap((candidate) =>
        candidate.id === task.id ? [result.source, result.created] : [candidate]
      )
    );
    mergeBraindumpTaskLocally(result.source);
    mergeBraindumpTaskLocally(result.created);
    if (mode === "mock") {
      mockTasksRef.current = mockTasksRef.current.flatMap((candidate) =>
        candidate.id === task.id ? [result.source, result.created] : [candidate]
      );
    } else if (local.route === "outbox") {
      offlineQuickAdd.startDrain();
    } else {
      setRefreshRevision((current) => current + 1);
    }
    setStatusMessage(
      `Split ${task.title} into ${originalPlannedMinutes} and ${createdPlannedMinutes} minutes.`
    );
  }

  const unfilteredDefaultTaskView =
    query.trim().length === 0 &&
    filters.priorities.length === 0 &&
    filters.listIds.length === 0 &&
    filters.placement === "any" &&
    filters.due === "any" &&
    filters.plannedDate === null &&
    filters.dueDate === null &&
    filters.completion === "any" &&
    filters.labelIds.length === 0 &&
    filters.sort === "default";
  const manualListReorderEnabled = selectedView.startsWith("list:") && unfilteredDefaultTaskView;
  const manualSameDayReorderEnabled = selectedView === "all" && unfilteredDefaultTaskView;
  // ADR 0055, Track B step B5c: while `set-organization-order` is advertised, a drag in a List
  // saves one move on this device, so it stays on offline. All's same-day reorder stays online.
  const listMovesSaveOnDevice =
    manualListReorderEnabled &&
    mode === "live" &&
    organizationOrderQueueable(localReplicaSnapshot.syncFeatures);
  const directListCardReorderEnabled =
    (manualListReorderEnabled || manualSameDayReorderEnabled) &&
    desktopFinePointer &&
    total !== undefined &&
    tasks.length >= total &&
    !taskViewReadOnly &&
    !taskSelectionMode &&
    !pendingTaskId &&
    (mode === "mock" || offlineQuickAdd.online || listMovesSaveOnDevice);

  async function reorderListTask(task: PlannerTask, targetId: string): Promise<boolean> {
    if (!manualListReorderEnabled || !task.listId || taskViewReadOnly || pendingTaskId)
      return false;
    // ADR 0055, Track B step B5: while `set-organization-order` is advertised, the move saves on
    // this device, online or offline; otherwise it keeps the whole-set request below.
    const laneOrder =
      mode === "live" && organizationOrderQueueable(localReplicaSnapshot.syncFeatures)
        ? reorderListTaskLane(tasks, task.id, targetId)
        : null;
    const laneMove = laneOrder && listLaneMove(tasks, laneOrder, task.id, task.listId);
    if (laneOrder && laneMove) {
      setPendingTaskId(task.id);
      try {
        const saved = await moveTaskInListCommand(quickAddReplica, laneMove);
        if (saved.route === "outbox") {
          const orderById = new Map(laneOrder.map(({ id }, index) => [id, index]));
          setTasks((current) =>
            current
              .map((candidate) =>
                candidate.id === task.id
                  ? { ...candidate, organizationSortKey: saved.organizationSortKey }
                  : candidate
              )
              .toSorted(
                (left, right) =>
                  (orderById.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
                  (orderById.get(right.id) ?? Number.MAX_SAFE_INTEGER)
              )
          );
          offlineQuickAdd.startDrain();
          setStatusMessage(`Moved ${task.title} within this List.`);
          return true;
        }
      } catch (moveError) {
        setError(
          moveError instanceof Error ? moveError.message : "The task order could not be changed."
        );
        return false;
      } finally {
        setPendingTaskId(null);
      }
    }
    if (mode === "live" && !offlineQuickAdd.online) {
      setError("List reordering is unavailable while offline.");
      return false;
    }
    const previousVisibleOrder = tasks.map(({ id }) => id);
    let previousCoordinates = new Map<
      string,
      Pick<PlannerTask, "sortKey" | "organizationSortKey">
    >();
    let optimisticApplied = false;
    setPendingTaskId(task.id);
    try {
      const loadedEveryListTask = total !== undefined && tasks.length >= total;
      const canonical =
        mode === "mock"
          ? tasks.filter((candidate) => candidate.listId === task.listId)
          : loadedEveryListTask
            ? tasks.filter((candidate) => candidate.listId === task.listId)
            : await loadEveryTaskPage(
                new URLSearchParams({ view: "list", listId: task.listId }),
                serverFetch,
                10_000
              );
      const reordered = reorderListTaskLane(canonical, task.id, targetId);
      if (!reordered) throw new Error("The neighboring task is no longer available.");
      previousCoordinates = new Map(
        canonical.map((candidate) => [
          candidate.id,
          {
            sortKey: candidate.sortKey,
            organizationSortKey: candidate.organizationSortKey
          }
        ])
      );
      const optimistic = mirrorListOrderIntoPlannerDays(canonical, reordered);
      const optimisticById = new Map(
        optimistic.map(({ id, sortKey, organizationSortKey }) => [
          id,
          { sortKey, organizationSortKey }
        ])
      );
      const optimisticOrderById = new Map(optimistic.map(({ id }, index) => [id, index]));
      setTasks((current) =>
        current
          .map((candidate) => ({
            ...candidate,
            ...optimisticById.get(candidate.id)
          }))
          .toSorted(
            (left, right) =>
              (optimisticOrderById.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
              (optimisticOrderById.get(right.id) ?? Number.MAX_SAFE_INTEGER)
          )
      );
      optimisticApplied = true;
      const authoritative =
        mode === "mock"
          ? optimistic.map((candidate) => ({
              ...candidate,
              version: (candidate.version ?? 0) + 1
            }))
          : await readJson<{
              tasks: Array<{
                id: string;
                version: number;
                sortKey: number;
                organizationSortKey: number;
              }>;
            }>(
              await serverFetch(
                `/api/task-system/lists/${encodeURIComponent(task.listId)}/reorder-tasks`,
                {
                  method: "PUT",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    idempotencyKey: createMutationId(),
                    taskIds: reordered.map(({ id }) => id),
                    expectedVersions: exactTaskVersions(reordered)
                  })
                }
              )
            ).then(({ tasks: updates }) => {
              const updatesById = new Map(updates.map((update) => [update.id, update]));
              return reordered.map((candidate) => ({
                ...candidate,
                ...updatesById.get(candidate.id)
              }));
            });
      const authoritativeById = new Map(
        authoritative.map((candidate) => [candidate.id, candidate])
      );
      const orderById = new Map(authoritative.map((candidate, index) => [candidate.id, index]));
      setTasks((current) =>
        current
          .map((candidate) => authoritativeById.get(candidate.id) ?? candidate)
          .toSorted(
            (left, right) =>
              (orderById.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
              (orderById.get(right.id) ?? Number.MAX_SAFE_INTEGER)
          )
      );
      if (mode === "mock") {
        mockTasksRef.current = mockTasksRef.current.map(
          (candidate) => authoritativeById.get(candidate.id) ?? candidate
        );
      }
      setStatusMessage(`Moved ${task.title} within this List.`);
      return true;
    } catch (reorderError) {
      if (optimisticApplied) {
        const previousOrderById = new Map(previousVisibleOrder.map((id, index) => [id, index]));
        setTasks((current) =>
          current
            .map((candidate) => ({
              ...candidate,
              ...previousCoordinates.get(candidate.id)
            }))
            .toSorted(
              (left, right) =>
                (previousOrderById.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
                (previousOrderById.get(right.id) ?? Number.MAX_SAFE_INTEGER)
            )
        );
      }
      setError(
        reorderError instanceof Error
          ? reorderError.message
          : "The task order could not be changed."
      );
      return false;
    } finally {
      setPendingTaskId(null);
    }
  }

  async function reorderSameDayTask(task: PlannerTask, targetId: string): Promise<boolean> {
    if (!manualSameDayReorderEnabled || taskViewReadOnly || pendingTaskId) return false;
    const placesInReplica =
      mode === "live" && quickAddReplica.getSnapshot().tasks.some(({ id }) => id === task.id);
    if (mode === "live" && !placesInReplica && !offlineQuickAdd.online) {
      setError("Checklist tasks need a connection to change their order.");
      return false;
    }
    const previousVisibleOrder = tasks.map(({ id }) => id);
    let previousCoordinates = new Map<string, Pick<PlannerTask, "sortKey">>();
    let optimisticApplied = false;
    setPendingTaskId(task.id);
    try {
      const visibleReordered = reorderListTaskLane(tasks, task.id, targetId);
      if (!visibleReordered) throw new Error("The neighboring task is no longer available.");
      const replicaTasks =
        mode === "live" ? quickAddReplica.getSnapshot().tasks : mockTasksRef.current;
      const canonicalById = new Map(replicaTasks.map((candidate) => [candidate.id, candidate]));
      for (const candidate of tasks) {
        canonicalById.set(candidate.id, canonicalById.get(candidate.id) ?? candidate);
      }
      const canonical = Array.from(canonicalById.values());
      previousCoordinates = new Map(
        canonical.map((candidate) => [candidate.id, { sortKey: candidate.sortKey }])
      );
      const optimistic = applyVisibleOrderToPlannerDays(canonical, visibleReordered);
      const optimisticById = new Map(optimistic.map((candidate) => [candidate.id, candidate]));
      const visibleOrderById = new Map(visibleReordered.map(({ id }, index) => [id, index]));
      setTasks((current) =>
        current
          .map((candidate) => {
            const next = optimisticById.get(candidate.id);
            return next ? { ...candidate, sortKey: next.sortKey } : candidate;
          })
          .toSorted(
            (left, right) =>
              (visibleOrderById.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
              (visibleOrderById.get(right.id) ?? Number.MAX_SAFE_INTEGER)
          )
      );
      optimisticApplied = true;
      const dayLists = plannerDayListsForVisibleOrder(canonical, visibleReordered);
      // Only planned days have a persisted order. Moving a Braindump or backlog task among them
      // changes no day's order, so there is nothing to save, offline or online.
      if (!sameDayReorderPersists(dayLists, task.id)) {
        setStatusMessage(`Moved ${task.title} within this view.`);
        return true;
      }
      const dayTaskIds = new Set(dayLists.flatMap((list) => list.taskIds));
      const affected = optimistic.filter((candidate) => dayTaskIds.has(candidate.id));
      let authoritative: PlannerTask[];
      if (mode === "mock") {
        authoritative = optimistic.map((candidate) => ({
          ...candidate,
          version: (candidate.version ?? 0) + 1
        }));
      } else if (placesInReplica) {
        // Only the moved task changed. A single-task replica projection carries no day-relative
        // sort key, so the view keeps its optimistic slot and takes only the new version.
        const placed = await reorderTaskWithinDay(
          { replica: quickAddReplica },
          { dayLists, taskId: task.id }
        );
        const moved = optimisticById.get(task.id) ?? task;
        authoritative = [{ ...moved, version: placed.version }];
      } else {
        authoritative = await reorderTaskLists(dayLists, affected);
      }
      const authoritativeById = new Map(
        authoritative.map((candidate) => [candidate.id, candidate])
      );
      setTasks((current) =>
        current
          .map((candidate) => {
            const next = authoritativeById.get(candidate.id);
            // Never move a view version backwards; later canonical calls send it as expected.
            return next
              ? { ...candidate, sortKey: next.sortKey, version: newerVersion(candidate, next) }
              : candidate;
          })
          .toSorted(
            (left, right) =>
              (visibleOrderById.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
              (visibleOrderById.get(right.id) ?? Number.MAX_SAFE_INTEGER)
          )
      );
      if (mode === "mock") {
        mockTasksRef.current = mockTasksRef.current.map(
          (candidate) => authoritativeById.get(candidate.id) ?? candidate
        );
      } else {
        offlineQuickAdd.startDrain();
      }
      setStatusMessage(`Moved ${task.title} within this view.`);
      return true;
    } catch (reorderError) {
      if (optimisticApplied) {
        const previousOrderById = new Map(previousVisibleOrder.map((id, index) => [id, index]));
        setTasks((current) =>
          current
            .map((candidate) => ({
              ...candidate,
              ...previousCoordinates.get(candidate.id)
            }))
            .toSorted(
              (left, right) =>
                (previousOrderById.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
                (previousOrderById.get(right.id) ?? Number.MAX_SAFE_INTEGER)
            )
        );
      }
      setError(
        reorderError instanceof Error
          ? reorderError.message
          : "The task order could not be changed."
      );
      return false;
    } finally {
      setPendingTaskId(null);
    }
  }

  async function reorderVisibleTaskCard(task: PlannerTask, targetId: string): Promise<boolean> {
    if (manualSameDayReorderEnabled) return reorderSameDayTask(task, targetId);
    return reorderListTask(task, targetId);
  }

  function renderTaskContextMenuContent(task: PlannerTask, contextMutationDisabled: boolean) {
    const selected = selectedTaskIds.has(task.id);
    const contextTaskCount = selected ? selectedTaskIds.size : 1;
    const multipleTasksSelected = contextTaskCount > 1;
    const contextTasks = selected
      ? [...selectedTaskIds].flatMap((taskId) => {
          const selectedTask = currentTasksById.get(taskId);
          return selectedTask ? [selectedTask] : [];
        })
      : [task];
    const sharedListId = sharedTaskListId(contextTasks);
    const sharedList = sharedListId
      ? activeLists.find((candidate) => candidate.id === sharedListId)
      : undefined;
    const contextListLabels = sharedList
      ? activeListLabels.filter((label) => label.listId === sharedList.id)
      : [];
    const contextLabelsLoading = metadataLoading;
    const contextLabelsAvailable = activeLabels.length + contextListLabels.length > 0;
    const contextStatusTasks = contextTasks.map(statusPickerTaskFor);
    const contextStatusOptions = sharedTaskStatusOptions(contextStatusTasks);
    const contextStatusValue = multipleTasksSelected
      ? sharedTaskStatusValue(contextStatusTasks, contextStatusOptions)
      : (effectivePlannerTaskStatus(statusPickerTaskFor(task)) ?? null);

    const renderLabelChoice = (labelOption: TaskLibraryLabel) => {
      const selectionState = taskLabelSelectionState(contextTasks, labelOption.id);
      return (
        <ContextMenuCheckboxItem
          key={labelOption.id}
          checked={selectionState === "mixed" ? "mixed" : selectionState === "all"}
          icon={
            <LabelColorIcon
              colorToken={labelOption.colorToken}
              icon={labelOption.icon}
              customIconUrl={labelOption.customIconUrl}
            />
          }
          disabled={
            contextMutationDisabled ||
            contextLabelsLoading ||
            // A bulk choice runs the List-label command for each task.
            (Boolean(labelOption.listId) && contextTasks.some(listLabelsNeedConnectionFor))
          }
          onCheckedChange={(checked) => void toggleLabelForSelectedTasks(labelOption.id, checked)}
        >
          {labelOption.name}
        </ContextMenuCheckboxItem>
      );
    };

    return (
      <TaskActionsContextMenuContent
        taskTitle={task.title}
        selectionCount={contextTaskCount}
        allCompleted={contextSelectionAllCompleted}
        mutationDisabled={contextMutationDisabled}
        duplicate={{
          disabled: contextMutationDisabled,
          onSelect: () => duplicateTask(task)
        }}
        group={{
          ...groupMenuState({
            tasks: contextTasks,
            unavailable: contextMutationDisabled || mode === "mock",
            needsConnection: !offlineQuickAdd.online && !groupingSavesLocally
          }),
          onSelect: openGroupingDialog
        }}
        onCopyForAssistant={() => copyTaskForAssistant(task)}
        onOpenInCodex={() => openTaskInCodex(task)}
        onOpenDetails={() => handleTaskActivation(task)}
        onToggleCompletion={toggleSelectedTasksCompletion}
        onCopy={copySelectedTasks}
      >
        <TaskListContextMenuSubmenu
          options={activeLists}
          disabled={
            contextMutationDisabled ||
            contextTasks.some(({ parentTaskId }) => Boolean(parentTaskId))
          }
          onSelect={assignSelectedTasks}
        />
        <TaskLabelContextMenuSubmenu
          disabled={contextMutationDisabled || contextLabelsLoading || !contextLabelsAvailable}
        >
          {activeLabels.length > 0 ? (
            <>
              <ContextMenuLabel>Global labels</ContextMenuLabel>
              {activeLabels.map(renderLabelChoice)}
            </>
          ) : null}
          {activeLabels.length > 0 && contextListLabels.length > 0 ? (
            <ContextMenuSeparator />
          ) : null}
          {sharedList && contextListLabels.length > 0 ? (
            <>
              <ContextMenuLabel className="max-w-72 truncate">
                {sharedList.name} labels
              </ContextMenuLabel>
              {contextListLabels.map(renderLabelChoice)}
            </>
          ) : null}
        </TaskLabelContextMenuSubmenu>
        <TaskPriorityContextMenuSubmenu
          disabled={contextMutationDisabled}
          onSelect={setPriorityForSelectedTasks}
        />
        <TaskStatusContextMenu
          value={contextStatusValue}
          options={contextStatusOptions}
          // A bulk choice runs the Status command for each task, so it needs a connection if any
          // does.
          disabled={contextMutationDisabled || contextTasks.some(statusChoiceNeedsConnectionFor)}
          onSelect={(status) =>
            multipleTasksSelected
              ? setStatusForSelectedTasks(status)
              : setInspectedTaskStatus(task, status)
          }
        />
        <TaskPlanContextMenuSubmenu
          options={planningOptions}
          disabled={contextMutationDisabled}
          onSelect={moveSelectedTasks}
        />
        <TaskDueContextMenuSubmenu
          options={dueOptions}
          disabled={contextMutationDisabled}
          onSelect={setDueDateForSelectedTasks}
        />
        {manualListReorderEnabled && !multipleTasksSelected ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              icon={<ArrowUpIcon />}
              disabled={contextMutationDisabled || !listReorderTarget(tasks, task.id, -1)}
              onClick={() => {
                const targetId = listReorderTarget(tasks, task.id, -1);
                if (targetId) void reorderListTask(task, targetId);
              }}
            >
              Move up in List
            </ContextMenuItem>
            <ContextMenuItem
              icon={<ArrowDownIcon />}
              disabled={contextMutationDisabled || !listReorderTarget(tasks, task.id, 1)}
              onClick={() => {
                const targetId = listReorderTarget(tasks, task.id, 1);
                if (targetId) void reorderListTask(task, targetId);
              }}
            >
              Move down in List
            </ContextMenuItem>
          </>
        ) : null}
        {manualSameDayReorderEnabled && !multipleTasksSelected ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              icon={<ArrowUpIcon />}
              disabled={contextMutationDisabled || !listReorderTarget(tasks, task.id, -1)}
              onClick={() => {
                const targetId = listReorderTarget(tasks, task.id, -1);
                if (targetId) void reorderSameDayTask(task, targetId);
              }}
            >
              Move up
            </ContextMenuItem>
            <ContextMenuItem
              icon={<ArrowDownIcon />}
              disabled={contextMutationDisabled || !listReorderTarget(tasks, task.id, 1)}
              onClick={() => {
                const targetId = listReorderTarget(tasks, task.id, 1);
                if (targetId) void reorderSameDayTask(task, targetId);
              }}
            >
              Move down
            </ContextMenuItem>
          </>
        ) : null}
      </TaskActionsContextMenuContent>
    );
  }

  function renderTaskDropdownMenu(
    task: PlannerTask,
    contextMutationDisabled: boolean,
    viewScoped: boolean,
    className?: string
  ) {
    const taskList = task.listId
      ? activeLists.find((candidate) => candidate.id === task.listId)
      : undefined;
    const taskListLabels = taskList
      ? activeListLabels.filter((label) => label.listId === taskList.id)
      : [];
    const labelsAvailable = activeLabels.length + taskListLabels.length > 0;
    const labelsOffline = mode === "live" && !offlineQuickAdd.online && !offlineCaptureEnabled;

    const renderLabelChoice = (labelOption: TaskLibraryLabel) => (
      <DropdownMenuCheckboxItem
        key={labelOption.id}
        checked={task.labelIds?.includes(labelOption.id) ?? false}
        icon={
          <LabelColorIcon
            colorToken={labelOption.colorToken}
            icon={labelOption.icon}
            customIconUrl={labelOption.customIconUrl}
          />
        }
        disabled={
          contextMutationDisabled ||
          metadataLoading ||
          labelsOffline ||
          (Boolean(labelOption.listId) && listLabelsNeedConnectionFor(task))
        }
        onCheckedChange={(checked) => {
          void toggleTaskCardLabel(task, labelOption, checked, viewScoped).catch(() => undefined);
        }}
      >
        {labelOption.name}
      </DropdownMenuCheckboxItem>
    );

    return (
      <TaskActionsDropdownMenu
        taskTitle={task.title}
        completed={task.completed}
        mutationDisabled={contextMutationDisabled}
        duplicate={{
          disabled: contextMutationDisabled,
          onSelect: () => duplicateTask(task)
        }}
        onCopyForAssistant={() => copyTaskForAssistant(task)}
        onOpenInCodex={() => openTaskInCodex(task)}
        onOpenDetails={() => handleTaskActivation(task)}
        onToggleCompletion={async () => {
          await mutateTask(task, "complete", { completed: !task.completed }, viewScoped);
        }}
        onCopy={(format) => copyTask(task, format)}
        className={className}
      >
        <TaskListDropdownMenuSubmenu
          options={activeLists}
          disabled={contextMutationDisabled || Boolean(task.parentTaskId)}
          onSelect={(listId) => assignInspectedTaskList(task, listId, viewScoped)}
        />
        <TaskLabelDropdownMenuSubmenu
          disabled={contextMutationDisabled || metadataLoading || !labelsAvailable}
        >
          {activeLabels.length > 0 ? (
            <>
              <DropdownMenuLabel>Global labels</DropdownMenuLabel>
              {activeLabels.map(renderLabelChoice)}
            </>
          ) : null}
          {activeLabels.length > 0 && taskListLabels.length > 0 ? <DropdownMenuSeparator /> : null}
          {taskList && taskListLabels.length > 0 ? (
            <>
              <DropdownMenuLabel className="max-w-72 truncate">
                {taskList.name} labels
              </DropdownMenuLabel>
              {taskListLabels.map(renderLabelChoice)}
            </>
          ) : null}
        </TaskLabelDropdownMenuSubmenu>
        <TaskPriorityDropdownMenuSubmenu
          disabled={contextMutationDisabled}
          onSelect={(priority) => updateInspectedTask(task, { priority }, viewScoped)}
        />
        <TaskStatusDropdownMenu
          value={effectivePlannerTaskStatus(statusPickerTaskFor(task)) ?? null}
          options={statusPickerTaskFor(task).statusOptions ?? []}
          disabled={contextMutationDisabled || statusChoiceNeedsConnectionFor(task)}
          onSelect={(status) => setInspectedTaskStatus(task, status, viewScoped)}
        />
        <TaskPlanDropdownMenuSubmenu
          options={planningOptions}
          disabled={contextMutationDisabled}
          onSelect={(destination) => moveInspectedTask(task, destination, viewScoped)}
        />
        <TaskDueDropdownMenuSubmenu
          options={dueOptions}
          disabled={contextMutationDisabled}
          onSelect={(dueDate) =>
            setInspectedTaskDue(task, dueDate, dueDate ? (task.dueTime ?? null) : null, viewScoped)
          }
        />
        {manualListReorderEnabled ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              icon={<ArrowUpIcon />}
              disabled={contextMutationDisabled || !listReorderTarget(tasks, task.id, -1)}
              onClick={() => {
                const targetId = listReorderTarget(tasks, task.id, -1);
                if (targetId) void reorderListTask(task, targetId);
              }}
            >
              Move up in List
            </DropdownMenuItem>
            <DropdownMenuItem
              icon={<ArrowDownIcon />}
              disabled={contextMutationDisabled || !listReorderTarget(tasks, task.id, 1)}
              onClick={() => {
                const targetId = listReorderTarget(tasks, task.id, 1);
                if (targetId) void reorderListTask(task, targetId);
              }}
            >
              Move down in List
            </DropdownMenuItem>
          </>
        ) : null}
        {manualSameDayReorderEnabled ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              icon={<ArrowUpIcon />}
              disabled={contextMutationDisabled || !listReorderTarget(tasks, task.id, -1)}
              onClick={() => {
                const targetId = listReorderTarget(tasks, task.id, -1);
                if (targetId) void reorderSameDayTask(task, targetId);
              }}
            >
              Move up
            </DropdownMenuItem>
            <DropdownMenuItem
              icon={<ArrowDownIcon />}
              disabled={contextMutationDisabled || !listReorderTarget(tasks, task.id, 1)}
              onClick={() => {
                const targetId = listReorderTarget(tasks, task.id, 1);
                if (targetId) void reorderSameDayTask(task, targetId);
              }}
            >
              Move down
            </DropdownMenuItem>
          </>
        ) : null}
      </TaskActionsDropdownMenu>
    );
  }

  function renderDesktopBraindumpTask(task: TaskCardTask) {
    const plannerTask = task as PlannerTask;
    const due = taskDueLabel(plannerTask, today);
    const list = lists.find((candidate) => candidate.id === plannerTask.listId);
    const selected = selectedTaskIds.has(plannerTask.id);
    const taskCardReadOnly = readOnly || taskSelectionMode;
    const contextMutationDisabled =
      taskViewReadOnly ||
      pendingTaskId === plannerTask.id ||
      batchSavingTaskIds.has(plannerTask.id);
    return (
      <div key={plannerTask.id} data-desktop-braindump-task={plannerTask.id}>
        <ContextMenu
          disabled={!desktopFinePointer}
          onOpenChange={(open) => {
            if (open) handleTaskContextMenuOpen(plannerTask);
          }}
        >
          <ContextMenuTrigger
            render={<div data-task-selection-id={plannerTask.id} className="min-w-0" />}
          >
            <TaskCard
              task={{
                ...plannerTask,
                status: effectivePlannerTaskStatus(statusPickerTaskFor(plannerTask)),
                ...taskListIdentityProps(list),
                dueLabel: due?.label ?? null,
                dueState: due?.state ?? null,
                labelColorTokens: plannerTask.labelIds?.map(
                  (labelId) => allLabelsById.get(labelId)?.colorToken ?? "stone"
                ),
                reminderLabel: plannerTask.reminder
                  ? `${format(parseISO(plannerTask.reminder.localDate), "MMM d")} · ${plannerTask.reminder.localTime}`
                  : null,
                reminderStatus: plannerTask.reminder?.status ?? null,
                reminderTimeZone: plannerTask.reminder?.timezone ?? null
              }}
              selected={selected || activeInspectedTask?.id === plannerTask.id}
              showPlannedStart
              durationPending={automaticDurationProgress.isPending(plannerTask.id)}
              readOnly={taskCardReadOnly}
              keyboardShortcuts={TASK_ARIA_KEYSHORTCUTS}
              plannedStartControl={
                taskCardReadOnly || plannerTask.plannedStartMinutes == null ? undefined : (
                  <TaskScheduledTimePicker
                    value={plannerTask.plannedStartMinutes}
                    taskTitle={plannerTask.title}
                    onSelect={(plannedStartMinutes) =>
                      setInspectedTaskScheduledTime(plannerTask, plannedStartMinutes)
                    }
                  />
                )
              }
              durationControl={
                taskCardReadOnly ? undefined : (
                  <TaskDurationPicker
                    value={plannerTask.plannedMinutes ?? null}
                    taskTitle={plannerTask.title}
                    showIcon={plannerTask.plannedMinutes == null}
                    pending={automaticDurationProgress.isPending(plannerTask.id)}
                    onSuggest={
                      aiTaskSuggestionsEnabled && mode === "live" && offlineQuickAdd.online
                        ? () => suggestDuration(plannerTask)
                        : undefined
                    }
                    onSelect={(plannedMinutes) =>
                      updateInspectedTask(plannerTask, { plannedMinutes }, false)
                    }
                  />
                )
              }
              priorityControl={
                taskCardReadOnly ? undefined : (
                  <TaskPriorityPicker
                    value={plannerTask.priority}
                    taskTitle={plannerTask.title}
                    onSelect={(priority) => updateInspectedTask(plannerTask, { priority }, false)}
                  />
                )
              }
              statusControl={
                taskCardReadOnly || !statusPickerTaskFor(plannerTask).statusOptions ? undefined : (
                  <TaskStatusPicker
                    taskTitle={plannerTask.title}
                    value={effectivePlannerTaskStatus(statusPickerTaskFor(plannerTask)) ?? null}
                    options={statusPickerTaskFor(plannerTask).statusOptions ?? []}
                    offline={statusChoiceNeedsConnectionFor(plannerTask)}
                    onSelect={(status) => setInspectedTaskStatus(plannerTask, status, false)}
                  />
                )
              }
              dueControl={
                taskCardReadOnly ? undefined : (
                  <TaskDayPicker
                    value={plannerTask.dueDate ?? null}
                    options={dueOptions}
                    trigger="icon"
                    triggerText={due?.label ?? null}
                    triggerLabel={`Due date for ${plannerTask.title}: ${plannerTask.dueDate ? `${due?.state === "overdue" ? "Overdue" : due?.state === "today" ? "Due today" : "Due"}, ${format(parseISO(plannerTask.dueDate), "EEEE, MMMM d, yyyy")}` : "Not set"}`}
                    title="Due date"
                    customDateLabel="Choose a due date"
                    selectionErrorMessage="Due date could not be changed. Try again."
                    className={
                      due?.state === "overdue"
                        ? "gap-1 px-2 text-error-foreground"
                        : due?.state === "today"
                          ? "gap-1 px-2 text-warning-foreground"
                          : "gap-1 px-2 text-muted-foreground"
                    }
                    onSelect={(dueDate) =>
                      setInspectedTaskDue(
                        plannerTask,
                        dueDate,
                        dueDate ? (plannerTask.dueTime ?? null) : null,
                        false
                      )
                    }
                  />
                )
              }
              labelControl={
                taskCardReadOnly ? undefined : (
                  <TaskLabelPickerPopover
                    taskTitle={plannerTask.title}
                    labels={allActiveLabels}
                    list={list ? { id: list.id, name: list.name } : null}
                    selectedIds={plannerTask.labelIds ?? []}
                    loading={metadataLoading}
                    offline={mode === "live" && !offlineQuickAdd.online && !offlineCaptureEnabled}
                    listLabelsOffline={listLabelsNeedConnectionFor(plannerTask)}
                    allowCreate={false}
                    onSuggest={
                      aiTaskSuggestionsEnabled && mode === "live" && offlineQuickAdd.online
                        ? () => suggestLabels(plannerTask)
                        : undefined
                    }
                    onToggle={(option, isSelected) => {
                      const label = allLabelsById.get(option.id);
                      if (!label) {
                        return Promise.reject(new Error("That label is no longer available."));
                      }
                      return toggleTaskCardLabel(plannerTask, label, isSelected, false);
                    }}
                  />
                )
              }
              recurrenceControl={
                taskCardReadOnly || !plannerTask.recurrenceStatus
                  ? undefined
                  : renderTaskRecurrenceControl(plannerTask, false)
              }
              checklistExpandedContent={
                plannerTask.checklistProgress
                  ? renderTaskChecklistControl(plannerTask, taskCardReadOnly)
                  : undefined
              }
              listControl={
                taskCardReadOnly || plannerTask.parentTaskId ? undefined : (
                  <Select
                    value={plannerTask.listId ?? "none"}
                    onValueChange={(value) => {
                      if (!value) return;
                      void assignInspectedTaskList(
                        plannerTask,
                        value === "none" ? null : value,
                        false
                      );
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      showChevron={false}
                      aria-label={`List for ${plannerTask.title}: ${list?.name ?? "No list"}`}
                      className="h-8 w-auto min-w-0 gap-1 border-0 bg-transparent px-2 text-muted-foreground shadow-none hover:bg-accent"
                    >
                      <TaskListIcon
                        icon={list?.icon}
                        colorToken={list?.colorToken}
                        customIconUrl={list?.customIconUrl}
                      />
                      {list ? (
                        <span className="max-w-20 truncate text-[0.6875rem]">{list.name}</span>
                      ) : null}
                    </SelectTrigger>
                    <SelectContent align="start">
                      <SelectItem value="none">
                        <span className="flex items-center gap-2">
                          <TaskListIcon variant="none" />
                          No list
                        </span>
                      </SelectItem>
                      {activeLists.map((listOption) => (
                        <SelectItem key={listOption.id} value={listOption.id}>
                          <span className="flex items-center gap-2">
                            <TaskListIcon
                              icon={listOption.icon}
                              colorToken={listOption.colorToken}
                              customIconUrl={listOption.customIconUrl}
                            />
                            {listOption.name}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )
              }
              planningControl={
                taskCardReadOnly ? undefined : (
                  <TaskDayPicker
                    value={null}
                    options={planningOptions}
                    trigger="icon"
                    triggerIcon={<EllipsisIcon aria-hidden="true" />}
                    triggerLabel={`More actions for ${plannerTask.title}. Change planned date`}
                    title="Plan task"
                    onSelect={(destination) => moveInspectedTask(plannerTask, destination, false)}
                  />
                )
              }
              onEdit={(_, event) => handleTaskActivation(plannerTask, event)}
              onToggle={(selectedTask) => {
                void mutateTask(
                  plannerTask,
                  "complete",
                  { completed: !selectedTask.completed },
                  false
                );
              }}
            />
          </ContextMenuTrigger>
          {renderTaskContextMenuContent(plannerTask, contextMutationDisabled)}
        </ContextMenu>
      </div>
    );
  }

  const selectedListSiblings = selectedList ? siblingLists(activeLists, selectedList.id) : [];
  const selectedListSiblingIndex = selectedList
    ? selectedListSiblings.findIndex((list) => list.id === selectedList.id)
    : -1;
  const selectedListPreviousId = selectedList
    ? previousSiblingId(activeLists, selectedList.id)
    : null;
  const selectedListParentId = selectedList
    ? effectiveParentListId(activeLists, selectedList)
    : null;
  const selectedListHasDescendants = selectedList
    ? descendantListIds(activeLists, selectedList.id).length > 0
    : false;
  const filteredListsHaveDescendants = listFilterIds.some(
    (listId) => descendantListIds(activeLists, listId).length > 0
  );
  const showListScope = selectedListHasDescendants || filteredListsHaveDescendants;
  const listCreateAction = (surface: TaskLibraryActionSurface) => (
    <Popover
      open={listComposerSurface === surface}
      onOpenChange={(open) => {
        if (open) {
          closeManagementEditors(false);
          setListName("");
          setListIcon(null);
          setListColorToken(null);
          setListComposerSurface(surface);
        } else if (listComposerSurface === surface) {
          closeManagementEditors();
        }
      }}
    >
      <PopoverTrigger
        type="button"
        className={buttonVariants({ variant: "ghost", size: "sm" }) + " px-2 md:size-8 md:px-0"}
        aria-label="Create a List"
        title={
          readOnly
            ? "Lists are read-only"
            : listEditsOffline
              ? LIST_CHANGES_OFFLINE_MESSAGE
              : "Create a List"
        }
        disabled={listChangesDisabled}
        onClick={(event) => {
          managementTriggerRef.current = event.currentTarget;
        }}
      >
        <ListPlusIcon />
        <span className="md:hidden">List</span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        aria-label="Create a List"
        className="w-[min(24rem,calc(100vw-2rem))] p-4"
      >
        <form
          onSubmit={createList}
          onKeyDown={handleManagementEditorKeyDown}
          className="grid gap-3"
        >
          <h2 className="text-sm font-semibold">New List</h2>
          {managementError ? <InlineError>{managementError}</InlineError> : null}
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            List name
            <Input
              autoFocus
              value={listName}
              maxLength={100}
              disabled={listSaving}
              onChange={(event) => setListName(event.currentTarget.value)}
            />
          </label>
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            Icon
            <Select
              value={listIcon ?? "__default__"}
              disabled={listSaving}
              onValueChange={(value) =>
                setListIcon(value === "__default__" ? null : (value as TaskListIconName))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue className="inline-flex items-center gap-2">
                  <TaskListIcon icon={listIcon} colorToken={listColorToken} />
                  {taskListIconOptions.find(({ value }) => value === listIcon)?.label ?? "List"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {taskListIconOptions.map((option) => (
                  <SelectItem key={option.value ?? "default"} value={option.value ?? "__default__"}>
                    <span className="flex items-center gap-2">
                      <TaskListIcon icon={option.value} colorToken={listColorToken} />
                      {option.value === null ? "Default List" : option.label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            Icon color
            <Select
              value={listColorToken ?? "stone"}
              disabled={listSaving}
              onValueChange={(value) => {
                if (isTaskLabelColorToken(value)) {
                  setListColorToken(value === "stone" ? null : value);
                }
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue className="inline-flex items-center gap-2">
                  <TaskListIcon icon={listIcon} colorToken={listColorToken} />
                  {TASK_LABEL_COLOR_NAMES[listColorToken ?? "stone"]}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {TASK_LABEL_COLOR_TOKENS.map((colorToken) => (
                  <SelectItem key={colorToken} value={colorToken}>
                    <span className="flex items-center gap-2">
                      <TaskListIcon icon={listIcon} colorToken={colorToken} />
                      {TASK_LABEL_COLOR_NAMES[colorToken]}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={listSaving || listIconSaving}
              onClick={() => closeManagementEditors()}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={listSaving || !listName.trim()}>
              {listSaving ? "Creating…" : "Create List"}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
  const selectedSavedViewIndex = selectedSavedView
    ? activeSavedViews.findIndex((view) => view.id === selectedSavedView.id)
    : -1;
  const selectedLabelIndex = selectedLabel
    ? activeLabels.findIndex((label) => label.id === selectedLabel.id)
    : -1;
  const labelCreateAction = (surface: TaskLibraryActionSurface) => (
    <Popover
      open={labelComposerSurface === surface}
      onOpenChange={(open) => {
        if (open) {
          closeManagementEditors(false);
          setLabelName("");
          setLabelColorToken("stone");
          setLabelIcon(null);
          setLabelComposerSurface(surface);
        } else if (labelComposerSurface === surface) {
          closeManagementEditors();
        }
      }}
    >
      <PopoverTrigger
        type="button"
        className={buttonVariants({ variant: "ghost", size: "sm" }) + " px-2 md:size-8 md:px-0"}
        aria-label="Create a label"
        title={labelChangesDisabled ? "Labels are unavailable for editing" : "Create a label"}
        disabled={labelChangesDisabled}
        onClick={(event) => {
          managementTriggerRef.current = event.currentTarget;
        }}
      >
        <PlusIcon />
        <span className="md:hidden">Label</span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        aria-label="Create a label"
        className="w-[min(24rem,calc(100vw-2rem))] p-4"
      >
        <form
          onSubmit={createLabel}
          onKeyDown={handleManagementEditorKeyDown}
          className="grid gap-3"
        >
          <h2 className="text-sm font-semibold">New label</h2>
          {managementError ? <InlineError>{managementError}</InlineError> : null}
          <div className="grid grid-cols-[auto_auto_minmax(0,1fr)] items-end gap-2">
            <div className="grid gap-1 text-xs font-medium">
              <span id={`new-label-color-label-${surface}`}>Label color</span>
              <Select
                value={labelColorToken}
                onValueChange={(value) => {
                  if (isTaskLabelColorToken(value)) setLabelColorToken(value);
                }}
                disabled={labelChangesDisabled}
              >
                <SelectTrigger
                  size="sm"
                  aria-labelledby={`new-label-color-label-${surface}`}
                  className="min-w-8 px-2"
                >
                  <SelectValue className="inline-flex items-center">
                    <LabelColorIcon colorToken={labelColorToken} />
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                  {TASK_LABEL_COLOR_TOKENS.map((colorToken) => (
                    <SelectItem key={colorToken} value={colorToken}>
                      <LabelColorOption colorToken={colorToken} />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1 text-xs font-medium">
              <span id={`new-label-icon-label-${surface}`}>Label icon</span>
              <Select
                value={labelIcon ?? "__default__"}
                onValueChange={(value) =>
                  setLabelIcon(value === "__default__" ? null : (value as TaskLabelIconName))
                }
                disabled={labelChangesDisabled}
              >
                <SelectTrigger
                  size="sm"
                  aria-labelledby={`new-label-icon-label-${surface}`}
                  className="min-w-8 px-2"
                >
                  <SelectValue className="inline-flex items-center">
                    <LabelColorIcon colorToken={labelColorToken} icon={labelIcon} />
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                  {TASK_LABEL_ICON_OPTIONS.map((option) => (
                    <SelectItem
                      key={option.value ?? "default"}
                      value={option.value ?? "__default__"}
                    >
                      <span className="flex items-center gap-2">
                        <LabelColorIcon colorToken={labelColorToken} icon={option.value} />
                        {option.label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
              Label name
              <Input
                autoFocus
                value={labelName}
                maxLength={100}
                disabled={labelChangesDisabled}
                onChange={(event) => setLabelName(event.currentTarget.value)}
              />
            </label>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={labelSaving}
              onClick={() => {
                setLabelName("");
                setLabelColorToken("stone");
                setLabelIcon(null);
                closeManagementEditors();
              }}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={labelChangesDisabled || !labelName.trim()}>
              {labelSaving ? "Creating…" : "Create label"}
            </Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
  const savedViewCreateAction = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="px-2 md:size-8 md:px-0"
      aria-label="Save view"
      title={
        activeSavedViewId !== null
          ? "This view is already saved"
          : canSaveCurrentView
            ? "Save the current filters as a view"
            : "Configure a filter or sort option before saving a view"
      }
      disabled={savedViewChangesDisabled || activeSavedViewId !== null || !canSaveCurrentView}
      onClick={(event) => {
        openManagementEditor(event.currentTarget, () => {
          setSavedViewName("");
          setSavedViewComposerOpen(true);
        });
      }}
    >
      <BookmarkPlusIcon />
      <span className="md:hidden">Save view</span>
    </Button>
  );
  const sections: TaskLibraryNavigationSection[] = [
    {
      id: "smart",
      label: "Smart views",
      items: SMART_VIEW_ITEMS.filter(({ id }) => !hiddenSmartViews.has(id))
    },
    {
      id: "saved",
      label: "Saved views",
      items: activeSavedViews.map((view) => ({
        id: `saved:${view.id}`,
        label: view.name
      })),
      action: savedViewCreateAction
    },
    {
      id: "lists",
      label: "Lists",
      items: activeLists.map((list) => ({
        id: `list:${list.id}`,
        label: list.name,
        depth: listHierarchyDepth(activeLists, list),
        visual: (
          <TaskListIcon
            icon={list.icon}
            colorToken={list.colorToken}
            customIconUrl={list.customIconUrl}
          />
        )
      })),
      action: listCreateAction,
      reorder: {
        disabled: listChangesDisabled,
        nestable: true,
        onReorder: reorderActiveLists
      }
    },
    {
      id: "labels",
      label: "Labels",
      items: activeLabels.map((label) => ({
        id: `label:${label.id}`,
        label: label.name,
        visual: (
          <LabelColorIcon
            colorToken={label.colorToken}
            icon={label.icon}
            customIconUrl={label.customIconUrl}
          />
        )
      })),
      action: labelCreateAction,
      reorder: {
        disabled: labelChangesDisabled,
        onReorder: reorderActiveLabels
      }
    },
    {
      id: "manage",
      label: "Manage",
      items: [
        { id: "archived", label: "Archived items" },
        { id: "trash", label: "Trash" }
      ]
    }
  ];
  const selectedVisibleTasks = [
    ...new Map(
      [...tasks, ...braindumpTasks, ...completedBraindumpTasks].map((task) => [task.id, task])
    ).values()
  ].filter((task) => selectedTaskIds.has(task.id));
  const allFilteredTasksSelected =
    tasks.length > 0 &&
    total !== undefined &&
    tasks.length === total &&
    tasks.every((task) => selectedTaskIds.has(task.id));
  const contextSelectionAllCompleted =
    selectedVisibleTasks.length > 0 && selectedVisibleTasks.every((task) => task.completed);
  const selectedPredefinedSmartView =
    activeSavedViewId === null && !selectedLabel && isPredefinedSmartViewId(selectedView)
      ? SMART_VIEW_ITEMS.find(({ id }) => id === selectedView)
      : undefined;
  const hiddenSmartViewsToRestore = SMART_VIEW_ITEMS.filter(
    ({ id }) => hiddenSmartViews.has(id) && id !== selectedPredefinedSmartView?.id
  );
  const hasSelectedViewMaintenance = Boolean(
    (selectedList && !selectedList.archivedAt) ||
    selectedLabel ||
    selectedSavedView ||
    selectedPredefinedSmartView
  );
  const taskLibraryActions = (
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-1">
      <Button
        type="button"
        variant={selectedView === "files" ? "secondary" : "outline"}
        size="sm"
        aria-current={selectedView === "files" ? "page" : undefined}
        onClick={() => navigateToView("files")}
      >
        <PaperclipIcon />
        Files
      </Button>
      {selectedView !== "archived" &&
      selectedView !== "trash" &&
      !taskViewReadOnly &&
      tasks.length > 0 ? (
        taskSelectionMode ? (
          <>
            <span className="px-1 text-xs text-muted-foreground">
              {selectedTaskIds.size} selected
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={batchSaving || selectingAllFiltered || readOnly}
              onClick={() => {
                if (allFilteredTasksSelected) {
                  selectionAnchorRef.current = null;
                  selectedTaskOrderRef.current = null;
                  setSelectedTaskIds(new Set());
                  setStatusMessage("Filtered task selection cleared.");
                  return;
                }
                void selectAllFilteredTasks();
              }}
            >
              {selectingAllFiltered
                ? "Selecting..."
                : allFilteredTasksSelected
                  ? "Clear all"
                  : "Select all filtered"}
            </Button>
            <Select
              value="__choose__"
              disabled={
                batchSaving ||
                selectingAllFiltered ||
                selectedTaskIds.size === 0 ||
                readOnly ||
                selectionIncludesChecklistTask
              }
              onValueChange={(value) => {
                if (!value || value === "__choose__") return;
                void assignSelectedTasks(value === "__none__" ? null : value);
              }}
            >
              <SelectTrigger size="sm" aria-label="Assign selected tasks" className="min-w-36">
                <FolderInputIcon />
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="__choose__" disabled>
                  Assign to…
                </SelectItem>
                <SelectItem value="__none__">
                  <span className="flex items-center gap-2">
                    <TaskListIcon variant="none" />
                    No list
                  </span>
                </SelectItem>
                {activeLists.map((list) => (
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
              </SelectContent>
            </Select>
            <Select
              value="__choose__"
              disabled={
                batchSaving ||
                selectingAllFiltered ||
                selectedTaskIds.size === 0 ||
                readOnly ||
                metadataLoading ||
                activeLabels.length === 0
              }
              onValueChange={(value) => {
                if (!value || value === "__choose__") return;
                void addLabelToSelectedTasks(value);
              }}
            >
              <SelectTrigger
                size="sm"
                aria-label="Add label to selected tasks"
                className="min-w-36"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="__choose__" disabled>
                  Add label…
                </SelectItem>
                {activeLabels.map((label) => (
                  <SelectItem key={label.id} value={label.id}>
                    {label.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={batchSaving}
              onClick={clearTaskSelection}
            >
              Cancel
            </Button>
          </>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={readOnly}
            onClick={() => {
              selectionAnchorRef.current = null;
              selectedTaskOrderRef.current = null;
              setSelectedTaskIds(new Set());
              setSelectionMode(true);
            }}
          >
            Select
          </Button>
        )
      ) : null}
    </div>
  );
  const taskLibraryOverflowAction = (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={taskLibraryOverflowTriggerRef}
        className={cn(
          buttonVariants({ variant: "ghost", size: "icon-sm" }),
          "size-11 border-0 md:size-8"
        )}
        aria-label="More task view actions"
        title="More task view actions"
      >
        <EllipsisIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        {selectedList && !selectedList.archivedAt ? (
          <>
            <DropdownMenuLabel>{selectedList.name}</DropdownMenuLabel>
            <DropdownMenuItem
              disabled={listChangesDisabled}
              onClick={() => {
                const trigger = taskLibraryOverflowTriggerRef.current;
                if (!trigger) return;
                openManagementEditor(trigger, () => {
                  setListRename(selectedList.name);
                  setListRenameIcon(selectedList.icon);
                  setListRenameColorToken(selectedList.colorToken);
                  setListRenameParentId(effectiveParentListId(activeLists, selectedList));
                  setListRenameOpen(true);
                });
              }}
            >
              <PencilIcon />
              Edit List
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={listSaving || listLabelSaving}
              onClick={() => {
                const trigger = taskLibraryOverflowTriggerRef.current;
                if (!trigger) return;
                openManagementEditor(trigger, () => {
                  setListLabelManagerOpen(true);
                  void loadListLabelCatalog(selectedList);
                });
              }}
            >
              <TagIcon />
              Labels
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={listChangesDisabled || selectedListSiblingIndex <= 0}
              onClick={() => void moveSelectedList(-1)}
            >
              <ArrowUpIcon />
              Move up
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={
                listChangesDisabled ||
                selectedListSiblingIndex < 0 ||
                selectedListSiblingIndex >= selectedListSiblings.length - 1
              }
              onClick={() => void moveSelectedList(1)}
            >
              <ArrowDownIcon />
              Move down
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={
                listChangesDisabled ||
                !selectedListPreviousId ||
                !selectedList ||
                !canNestListUnder(activeLists, selectedList.id, selectedListPreviousId)
              }
              onClick={() => void nestSelectedListUnderPrevious()}
            >
              <IndentIncreaseIcon />
              Nest under previous
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={listChangesDisabled || !selectedListParentId}
              onClick={() => void moveSelectedListOut()}
            >
              <OutdentIcon />
              Move out
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={listChangesDisabled}
              onClick={() => void archiveSelectedList()}
            >
              <ArchiveIcon />
              Archive List
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              disabled={destructiveChangesDisabled || listChangesOffline}
              // Offline, the item stays reachable (Base UI menu items are focusable while disabled)
              // and its second line says why it is unavailable.
              {...(listChangesOffline
                ? { "aria-label": "Delete List", "aria-describedby": DELETE_LIST_OFFLINE_NOTE_ID }
                : null)}
              onClick={() => void prepareSelectedListRemoval()}
            >
              <Trash2Icon />
              {listChangesOffline ? (
                <span className="grid">
                  Delete List
                  <span id={DELETE_LIST_OFFLINE_NOTE_ID} className="text-xs text-muted-foreground">
                    Needs a connection
                  </span>
                </span>
              ) : (
                "Delete List"
              )}
            </DropdownMenuItem>
          </>
        ) : null}
        {selectedLabel ? (
          <>
            <DropdownMenuLabel>{selectedLabel.name}</DropdownMenuLabel>
            <DropdownMenuItem
              disabled={labelChangesDisabled}
              onClick={() => {
                const trigger = taskLibraryOverflowTriggerRef.current;
                if (!trigger) return;
                openManagementEditor(trigger, () => {
                  setLabelRename(selectedLabel.name);
                  setLabelRenameOpen(true);
                });
              }}
            >
              <PencilIcon />
              Rename label
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={labelChangesDisabled}
              onClick={() => {
                const trigger = taskLibraryOverflowTriggerRef.current;
                if (!trigger) return;
                openManagementEditor(trigger, () => {
                  setLabelRecolorToken(selectedLabel.colorToken);
                  setLabelColorOpen(true);
                });
              }}
            >
              <LabelColorIcon
                colorToken={selectedLabel.colorToken}
                icon={selectedLabel.icon}
                customIconUrl={selectedLabel.customIconUrl}
              />
              Change color
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={labelChangesDisabled}
              onClick={() => {
                const trigger = taskLibraryOverflowTriggerRef.current;
                if (!trigger) return;
                openManagementEditor(trigger, () => {
                  setLabelReiconIcon(selectedLabel.icon ?? null);
                  setLabelIconOpen(true);
                });
              }}
            >
              <LabelColorIcon
                colorToken={selectedLabel.colorToken}
                icon={selectedLabel.icon}
                customIconUrl={selectedLabel.customIconUrl}
              />
              Change icon
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={labelChangesDisabled || selectedLabelIndex <= 0}
              onClick={() => void moveSelectedLabel(-1)}
            >
              <ArrowUpIcon />
              Move up
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={
                labelChangesDisabled ||
                selectedLabelIndex < 0 ||
                selectedLabelIndex >= activeLabels.length - 1
              }
              onClick={() => void moveSelectedLabel(1)}
            >
              <ArrowDownIcon />
              Move down
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={labelChangesDisabled}
              onClick={() => void archiveSelectedLabel()}
            >
              <ArchiveIcon />
              Archive label
            </DropdownMenuItem>
          </>
        ) : null}
        {selectedSavedView ? (
          <>
            <DropdownMenuLabel>{selectedSavedView.name}</DropdownMenuLabel>
            <DropdownMenuItem
              disabled={savedViewChangesDisabled}
              onClick={() => {
                const trigger = taskLibraryOverflowTriggerRef.current;
                if (!trigger) return;
                openManagementEditor(trigger, () => {
                  setSavedViewRename(selectedSavedView.name);
                  setSavedViewRenameOpen(true);
                });
              }}
            >
              <PencilIcon />
              Rename saved view
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={savedViewChangesDisabled || selectedSavedViewIndex <= 0}
              onClick={() => void moveSelectedSavedView(-1)}
            >
              <ArrowUpIcon />
              Move up
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={
                savedViewChangesDisabled ||
                selectedSavedViewIndex < 0 ||
                selectedSavedViewIndex >= activeSavedViews.length - 1
              }
              onClick={() => void moveSelectedSavedView(1)}
            >
              <ArrowDownIcon />
              Move down
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={savedViewChangesDisabled}
              onClick={() => void archiveSelectedSavedView()}
            >
              <ArchiveIcon />
              Archive saved view
            </DropdownMenuItem>
          </>
        ) : null}
        {selectedPredefinedSmartView ? (
          <DropdownMenuItem
            onClick={() =>
              updateSmartViewVisibility(
                selectedPredefinedSmartView.id,
                !hiddenSmartViews.has(selectedPredefinedSmartView.id)
              )
            }
          >
            {hiddenSmartViews.has(selectedPredefinedSmartView.id) ? <EyeIcon /> : <EyeOffIcon />}
            {hiddenSmartViews.has(selectedPredefinedSmartView.id)
              ? `Show ${selectedPredefinedSmartView.label}`
              : `Hide ${selectedPredefinedSmartView.label}`}
          </DropdownMenuItem>
        ) : null}
        {hiddenSmartViewsToRestore.length > 0 ? (
          <>
            {hasSelectedViewMaintenance ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel>Hidden smart views</DropdownMenuLabel>
            {hiddenSmartViewsToRestore.map((item) => (
              <DropdownMenuItem
                key={item.id}
                onClick={() => updateSmartViewVisibility(item.id, false)}
              >
                <EyeIcon />
                Show {item.label}
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
        {hasSelectedViewMaintenance || hiddenSmartViewsToRestore.length > 0 ? (
          <DropdownMenuSeparator />
        ) : null}
        <DropdownMenuItem onClick={() => router.push("/tasks/import")}>
          <UploadIcon />
          Import tasks
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const clientReady = taskViewLoadResolved && !braindumpLoading;
  const tasksContent = (
    <div
      {...workSourceFocus}
      ref={taskSelectionScopeRef}
      data-tasks-shell
      data-task-selection-scope="tasks"
      data-tasks-ready={clientReady ? "true" : "false"}
      data-uredan-theme-scope
      className="uredan-app-canvas min-h-[calc(100dvh-3rem-env(safe-area-inset-top))] w-full max-w-full overflow-x-clip text-foreground"
    >
      <ProductShellActions>
        <>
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
              className="max-w-32 shrink-0 overflow-hidden px-2 max-sm:text-[0px] sm:max-w-none"
            />
          ) : null}
        </>
      </ProductShellActions>

      <DismissibleAlphaBanner
        className="border-t-0"
        focusTargetId={AUTHENTICATED_PRODUCT_IDENTITY_ID}
      />

      {quickAddOpen ? (
        <QuickAddPopup onOpenChange={setQuickAddOpen} returnFocusRef={quickAddTriggerRef}>
          <QuickAddPanel
            value={taskCreationDrafts.quickAddDraft.value}
            onDraftChange={taskCreationDrafts.setQuickAddDraft}
            operation={taskCreationDrafts.quickAddDraft.operation}
            onOperationChange={taskCreationDrafts.setQuickAddOperation}
            draftStorageError={taskCreationDrafts.storageError}
            initialFollowUps={quickAddFollowUps}
            onFollowUpsChange={setQuickAddFollowUps}
            listOptions={lists
              .filter((list) => !list.archivedAt)
              .map((list) => ({
                id: list.id,
                name: list.name,
                icon: list.icon,
                colorToken: list.colorToken
              }))}
            labelOptions={allActiveLabels}
            labelsLoading={metadataLoading}
            planningOptions={planningOptions}
            dueOptions={dueOptions}
            readOnly={quickAddReadOnly}
            offline={quickAddOffline}
            attachmentsSavedOnDevice={captureSavesFiles}
            listLabelsOffline={captureListLabelsOffline}
            resolveSourceSuggestion={
              workSourcesEnabled && !quickAddOffline ? availableWork.resolveExactUrl : undefined
            }
            onSubmit={createQuickTask}
          />
        </QuickAddPopup>
      ) : null}

      <PlannerSignOutDialog
        open={signOutRecoveryOpen}
        pendingCount={signOutPendingCount}
        conflictCount={signOutConflictCount}
        fileCount={signOutFileCount}
        signingOut={signingOut}
        error={null}
        onOpenChange={setSignOutRecoveryOpen}
        onDiscardAndSignOut={() => void signOut(true)}
      />

      {listRenameOpen && selectedList ? (
        <form
          role="dialog"
          aria-label={`Edit ${selectedList.name}`}
          onSubmit={renameSelectedList}
          onKeyDown={handleManagementEditorKeyDown}
          className={TASK_LIBRARY_EDITOR_CLASS_NAME}
        >
          <h2 className="text-sm font-semibold">Edit List</h2>
          {managementError ? <InlineError>{managementError}</InlineError> : null}
          {renameError ? <InlineError id={renameErrorId}>{renameError}</InlineError> : null}
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            List name
            <Input
              autoFocus
              aria-describedby={renameError ? renameErrorId : undefined}
              value={listRename}
              maxLength={100}
              disabled={listSaving}
              onChange={(event) => setListRename(event.currentTarget.value)}
            />
          </label>
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            Icon
            <Select
              value={listRenameIcon ?? "__default__"}
              disabled={listSaving}
              onValueChange={(value) =>
                setListRenameIcon(value === "__default__" ? null : (value as TaskListIconName))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue className="inline-flex items-center gap-2">
                  <TaskListIcon icon={listRenameIcon} colorToken={listRenameColorToken} />
                  {taskListIconOptions.find(({ value }) => value === listRenameIcon)?.label ??
                    "List"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {taskListIconOptions.map((option) => (
                  <SelectItem key={option.value ?? "default"} value={option.value ?? "__default__"}>
                    <span className="flex items-center gap-2">
                      <TaskListIcon icon={option.value} colorToken={listRenameColorToken} />
                      {option.value === null ? "Default List" : option.label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            Icon color
            <Select
              value={listRenameColorToken ?? "stone"}
              disabled={listSaving}
              onValueChange={(value) => {
                if (isTaskLabelColorToken(value)) {
                  setListRenameColorToken(value === "stone" ? null : value);
                }
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue className="inline-flex items-center gap-2">
                  <TaskListIcon icon={listRenameIcon} colorToken={listRenameColorToken} />
                  {TASK_LABEL_COLOR_NAMES[listRenameColorToken ?? "stone"]}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {TASK_LABEL_COLOR_TOKENS.map((colorToken) => (
                  <SelectItem key={colorToken} value={colorToken}>
                    <span className="flex items-center gap-2">
                      <TaskListIcon icon={listRenameIcon} colorToken={colorToken} />
                      {TASK_LABEL_COLOR_NAMES[colorToken]}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </label>
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            Parent List
            <Select
              value={listRenameParentId ?? "__none__"}
              disabled={listSaving}
              onValueChange={(value) =>
                setListRenameParentId(!value || value === "__none__" ? null : value)
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue>
                  {listRenameParentId
                    ? (activeLists.find((list) => list.id === listRenameParentId)?.name ??
                      "No parent")
                    : "No parent"}
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                <SelectItem value="__none__">No parent</SelectItem>
                {allowedParentListIds(activeLists, selectedList.id).map((parentId) => {
                  const option = activeLists.find((list) => list.id === parentId);
                  if (!option) return null;
                  return (
                    <SelectItem key={option.id} value={option.id}>
                      <span
                        style={{
                          paddingInlineStart: `${listHierarchyDepth(activeLists, option) * 0.75}rem`
                        }}
                      >
                        {option.name}
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </label>
          <CustomIconField
            subject="List"
            hasCustomIcon={Boolean(selectedList.customIconUrl)}
            saving={listIconSaving}
            disabled={listSaving || readOnly || (mode === "live" && !offlineQuickAdd.online)}
            note={
              mode === "live" && !offlineQuickAdd.online
                ? "Connect to the internet to change a custom List icon."
                : null
            }
            preview={
              <TaskListIcon
                icon={listRenameIcon}
                colorToken={listRenameColorToken}
                customIconUrl={selectedList.customIconUrl}
                className="size-8"
              />
            }
            onSelect={(file) => void setSelectedListCustomIcon(file)}
            onRemove={() => void setSelectedListCustomIcon(null)}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={listSaving}
              onClick={() => closeManagementEditors()}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              aria-live="polite"
              size="sm"
              disabled={listSaving || listIconSaving || !listRename.trim()}
            >
              <CheckIcon />
              {listSaving ? "Saving…" : renameError ? "Retry save" : "Save"}
            </Button>
          </div>
        </form>
      ) : null}

      {listLabelManagerOpen && selectedList ? (
        <ListLabelManager
          listName={selectedList.name}
          labels={selectedListLabels}
          loading={listLabelManagerLoading}
          pending={listLabelSaving}
          disabled={readOnly || labelEditsOffline || Boolean(listLabelManagerError)}
          disabledReason={
            readOnly
              ? "List labels are read-only."
              : labelEditsOffline
                ? "Connect to the internet to change List labels."
                : listLabelManagerError
                  ? "Retry loading before changing List labels."
                  : undefined
          }
          serverChangesOffline={labelChangesOffline}
          error={listLabelManagerError}
          className={TASK_LIBRARY_EDITOR_CLASS_NAME}
          onRetry={() => void loadListLabelCatalog(selectedList)}
          onClose={() => closeManagementEditors()}
          onCreate={createManagedListLabel}
          onRename={renameManagedListLabel}
          onSetColor={recolorManagedListLabel}
          onSetIcon={reiconManagedListLabel}
          onSetCustomIcon={setManagedListLabelCustomIcon}
          onArchive={(label) => setManagedListLabelArchived(label, true)}
          onRestore={(label) => setManagedListLabelArchived(label, false)}
          onRemove={permanentlyRemoveManagedListLabel}
        />
      ) : null}

      {labelRenameOpen && selectedLabel ? (
        <form
          role="dialog"
          aria-label={`Rename ${selectedLabel.name}`}
          onSubmit={renameSelectedLabel}
          onKeyDown={handleManagementEditorKeyDown}
          className={TASK_LIBRARY_EDITOR_CLASS_NAME}
        >
          <h2 className="text-sm font-semibold">Rename label</h2>
          {renameError ? <InlineError id={renameErrorId}>{renameError}</InlineError> : null}
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            Rename label
            <Input
              autoFocus
              aria-describedby={renameError ? renameErrorId : undefined}
              value={labelRename}
              maxLength={100}
              disabled={labelChangesDisabled}
              onChange={(event) => setLabelRename(event.currentTarget.value)}
            />
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={labelSaving}
              onClick={() => closeManagementEditors()}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              aria-live="polite"
              size="sm"
              disabled={labelChangesDisabled || !labelRename.trim()}
            >
              <CheckIcon />
              {labelSaving ? "Saving…" : renameError ? "Retry save" : "Save"}
            </Button>
          </div>
        </form>
      ) : null}

      {labelColorOpen && selectedLabel ? (
        <form
          role="dialog"
          aria-label={`Change ${selectedLabel.name} color`}
          onSubmit={recolorSelectedLabel}
          onKeyDown={handleManagementEditorKeyDown}
          className={TASK_LIBRARY_EDITOR_CLASS_NAME}
        >
          <h2 className="text-sm font-semibold">Label color</h2>
          {managementError ? <InlineError>{managementError}</InlineError> : null}
          <div className="grid gap-1 text-xs font-medium">
            <span id="selected-label-color-label">Color for {selectedLabel.name}</span>
            <Select
              value={labelRecolorToken}
              onValueChange={(value) => {
                if (isTaskLabelColorToken(value)) setLabelRecolorToken(value);
              }}
              disabled={labelChangesDisabled}
            >
              <SelectTrigger
                autoFocus
                size="sm"
                aria-labelledby="selected-label-color-label"
                className="min-w-8 px-2"
              >
                <SelectValue className="inline-flex items-center">
                  <LabelColorIcon colorToken={labelRecolorToken} />
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {TASK_LABEL_COLOR_TOKENS.map((colorToken) => (
                  <SelectItem key={colorToken} value={colorToken}>
                    <LabelColorOption colorToken={colorToken} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={labelSaving}
              onClick={() => closeManagementEditors()}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={labelChangesDisabled || labelRecolorToken === selectedLabel.colorToken}
            >
              <CheckIcon />
              {labelSaving ? "Saving…" : "Save color"}
            </Button>
          </div>
        </form>
      ) : null}

      {labelIconOpen && selectedLabel ? (
        <form
          role="dialog"
          aria-label={`Change ${selectedLabel.name} icon`}
          onSubmit={reiconSelectedLabel}
          onKeyDown={handleManagementEditorKeyDown}
          className={TASK_LIBRARY_EDITOR_CLASS_NAME}
        >
          <h2 className="text-sm font-semibold">Label icon</h2>
          {managementError ? <InlineError>{managementError}</InlineError> : null}
          <div className="grid gap-1 text-xs font-medium">
            <span id="selected-label-icon-label">Icon for {selectedLabel.name}</span>
            <Select
              value={labelReiconIcon ?? "__default__"}
              onValueChange={(value) =>
                setLabelReiconIcon(value === "__default__" ? null : (value as TaskLabelIconName))
              }
              disabled={labelChangesDisabled}
            >
              <SelectTrigger
                autoFocus
                size="sm"
                aria-labelledby="selected-label-icon-label"
                className="min-w-8 px-2"
              >
                <SelectValue className="inline-flex items-center">
                  <LabelColorIcon colorToken={selectedLabel.colorToken} icon={labelReiconIcon} />
                </SelectValue>
              </SelectTrigger>
              <SelectContent align="start">
                {TASK_LABEL_ICON_OPTIONS.map((option) => (
                  <SelectItem key={option.value ?? "default"} value={option.value ?? "__default__"}>
                    <span className="flex items-center gap-2">
                      <LabelColorIcon colorToken={selectedLabel.colorToken} icon={option.value} />
                      {option.label}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <CustomIconField
            subject="label"
            hasCustomIcon={Boolean(selectedLabel.customIconUrl)}
            saving={labelIconSaving}
            disabled={labelChangesDisabled || labelChangesOffline}
            note={
              mode === "live" && !offlineQuickAdd.online
                ? "Connect to the internet to change a custom label icon."
                : null
            }
            preview={
              <LabelColorIcon
                colorToken={selectedLabel.colorToken}
                icon={labelReiconIcon}
                customIconUrl={selectedLabel.customIconUrl}
                className="size-8"
              />
            }
            onSelect={(file) => void setSelectedLabelCustomIcon(file)}
            onRemove={() => void setSelectedLabelCustomIcon(null)}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={labelSaving}
              onClick={() => closeManagementEditors()}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={labelChangesDisabled || labelReiconIcon === (selectedLabel.icon ?? null)}
            >
              <CheckIcon />
              {labelSaving ? "Saving…" : "Save icon"}
            </Button>
          </div>
        </form>
      ) : null}

      {savedViewComposerOpen ? (
        <form
          role="dialog"
          aria-label="Save view"
          onSubmit={createSavedView}
          onKeyDown={handleManagementEditorKeyDown}
          className={TASK_LIBRARY_EDITOR_CLASS_NAME}
        >
          <div>
            <h2 className="text-sm font-semibold">Save current view</h2>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Reopen these filters and sorting from the Tasks sidebar.
            </p>
          </div>
          {managementError ? <InlineError>{managementError}</InlineError> : null}
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            Saved view name
            <Input
              autoFocus
              value={savedViewName}
              maxLength={100}
              disabled={savedViewChangesDisabled}
              onChange={(event) => setSavedViewName(event.currentTarget.value)}
            />
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={savedViewSaving}
              onClick={() => closeManagementEditors()}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={savedViewChangesDisabled || !savedViewName.trim()}
            >
              {savedViewSaving ? "Saving…" : "Save view"}
            </Button>
          </div>
        </form>
      ) : null}

      {savedViewRenameOpen && selectedSavedView ? (
        <form
          role="dialog"
          aria-label={`Rename ${selectedSavedView.name}`}
          onSubmit={renameSelectedSavedView}
          onKeyDown={handleManagementEditorKeyDown}
          className={TASK_LIBRARY_EDITOR_CLASS_NAME}
        >
          <h2 className="text-sm font-semibold">Rename saved view</h2>
          {renameError ? <InlineError id={renameErrorId}>{renameError}</InlineError> : null}
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            Rename saved view
            <Input
              autoFocus
              aria-describedby={renameError ? renameErrorId : undefined}
              value={savedViewRename}
              maxLength={100}
              disabled={savedViewChangesDisabled}
              onChange={(event) => setSavedViewRename(event.currentTarget.value)}
            />
          </label>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={savedViewSaving}
              onClick={() => closeManagementEditors()}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              aria-live="polite"
              size="sm"
              disabled={savedViewChangesDisabled || !savedViewRename.trim()}
            >
              <CheckIcon />
              {savedViewSaving ? "Saving…" : renameError ? "Retry save" : "Save"}
            </Button>
          </div>
        </form>
      ) : null}

      {statusMessage ? (
        <p className="sr-only" role="status" aria-live="polite">
          {statusMessage}
        </p>
      ) : null}

      <Dialog
        open={Boolean(permanentDeleteTask)}
        dismissible={pendingTaskId !== permanentDeleteTask?.id}
        onOpenChange={(open) => {
          if (open || pendingTaskId === permanentDeleteTask?.id) return;
          setPermanentDeleteTask(null);
          setPermanentDeleteConfirmation("");
        }}
      >
        <DialogContent role="alertdialog" className="max-w-md">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void permanentlyDeleteSelectedTask();
            }}
          >
            <DialogHeader>
              <DialogTitle>Permanently delete this task?</DialogTitle>
              <DialogDescription>
                This cannot be undone. Type the full task title to confirm.
              </DialogDescription>
            </DialogHeader>
            <label className="mt-4 grid gap-1 text-sm font-medium">
              Task title
              <Input
                autoFocus
                value={permanentDeleteConfirmation}
                disabled={pendingTaskId === permanentDeleteTask?.id}
                autoComplete="off"
                onChange={(event) => setPermanentDeleteConfirmation(event.currentTarget.value)}
              />
            </label>
            <DialogFooter className="mt-5">
              <DialogClose
                disabled={pendingTaskId === permanentDeleteTask?.id}
                className={buttonVariants({ variant: "outline" })}
              >
                Cancel
              </DialogClose>
              <Button
                type="submit"
                variant="destructive"
                disabled={
                  !permanentDeleteTask ||
                  permanentDeleteConfirmation !== permanentDeleteTask.title ||
                  serverOnlyTaskChangesDisabled ||
                  pendingTaskId === permanentDeleteTask.id
                }
              >
                {pendingTaskId === permanentDeleteTask?.id ? "Deleting…" : "Delete permanently"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(labelRemovalIntent)}
        dismissible={!labelSaving}
        onOpenChange={(open) => {
          if (open || labelSaving) return;
          setLabelRemovalIntent(null);
          setLabelRemovalConfirmation("");
        }}
      >
        <DialogContent role="alertdialog" className="max-w-md">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void permanentlyRemoveArchivedLabel();
            }}
          >
            <DialogHeader>
              <DialogTitle>Permanently delete this label?</DialogTitle>
              <DialogDescription>
                Label assignments will be removed from every task, but no task will be deleted.
                Saved views that reference this label may become invalid and will not silently
                broaden. This cannot be undone. Type the full label name to confirm.
              </DialogDescription>
            </DialogHeader>
            <label className="mt-4 grid gap-1 text-sm font-medium">
              Label name
              <Input
                autoFocus
                value={labelRemovalConfirmation}
                disabled={labelSaving}
                autoComplete="off"
                onChange={(event) => setLabelRemovalConfirmation(event.currentTarget.value)}
              />
            </label>
            <DialogFooter className="mt-5">
              <DialogClose
                disabled={labelSaving}
                className={buttonVariants({ variant: "outline" })}
              >
                Cancel
              </DialogClose>
              <Button
                type="submit"
                variant="destructive"
                disabled={
                  !labelRemovalIntent ||
                  !labelRemovalIntent.archived ||
                  labelRemovalConfirmation !== labelRemovalIntent.name ||
                  labelChangesDisabled ||
                  destructiveChangesDisabled
                }
              >
                {labelSaving ? "Deleting…" : "Delete label permanently"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(listRemovalIntent)}
        dismissible={!listSaving}
        onOpenChange={(open) => {
          if (open || listSaving) return;
          setListRemovalIntent(null);
          setListRemovalConfirmation("");
        }}
      >
        <DialogContent role="alertdialog" className="max-w-md">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void confirmSelectedListRemoval();
            }}
          >
            <DialogHeader>
              <DialogTitle>Remove this List?</DialogTitle>
              <DialogDescription>
                {listRemovalIntent
                  ? `${listRemovalIntent.taskCount} ${
                      listRemovalIntent.taskCount === 1 ? "task" : "tasks"
                    } will have no List, including any task in Trash. Planning placement will not change and no task will be deleted. Type the List name to confirm.`
                  : ""}
              </DialogDescription>
            </DialogHeader>
            <label className="mt-4 grid gap-1 text-sm font-medium">
              List name
              <Input
                autoFocus
                value={listRemovalConfirmation}
                disabled={listSaving}
                autoComplete="off"
                onChange={(event) => setListRemovalConfirmation(event.currentTarget.value)}
              />
            </label>
            <DialogFooter className="mt-5">
              <DialogClose disabled={listSaving} className={buttonVariants({ variant: "outline" })}>
                Cancel
              </DialogClose>
              <Button
                type="submit"
                variant="destructive"
                disabled={
                  !listRemovalIntent ||
                  listRemovalConfirmation !== listRemovalIntent.list.name ||
                  destructiveChangesDisabled ||
                  listChangesOffline
                }
              >
                {listSaving ? "Removing…" : "Remove List"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <div
        className={cn(
          "min-w-0 md:grid md:items-start md:p-3",
          braindumpCollapsed
            ? "md:grid-cols-[minmax(0,1fr)]"
            : "md:grid-cols-[20rem_minmax(0,1fr)] md:gap-3"
        )}
      >
        {!braindumpCollapsed ? (
          <div className="hidden md:sticky md:top-16 md:block md:h-[calc(100dvh-4.5rem-env(safe-area-inset-top))] md:min-h-0">
            {activeWorkRailMode === "github" ? (
              <AvailableWorkPanel
                id="tasks-available-work"
                className="h-full min-h-0"
                sourceNavigation={workSourceNavigation}
                items={availableWork.items}
                newItemIds={availableWork.newItemIds}
                destinations={availableWorkAdditionalDestinations}
                planningOptions={availableWorkPlanningOptions}
                busyItemId={availableWork.busyItemId}
                loading={availableWork.loading}
                loadingMore={availableWork.loadingMore}
                error={availableWork.error}
                query={availableWork.query}
                itemKind={availableWork.itemKind}
                relationship={availableWork.relationship}
                organization={availableWork.organization}
                repository={availableWork.repository}
                lifecycle={availableWork.lifecycle}
                updated={availableWork.updated}
                organizations={availableWork.facets.organizations}
                repositories={availableWork.facets.repositories}
                defaultDestinationLabel={availableWorkDefaultDestinationLabel}
                hasMore={availableWork.hasMore}
                readOnly={quickAddReadOnly}
                onClose={() => {
                  setWorkRailMode("braindump");
                  collapseDesktopBraindump();
                }}
                onAdd={availableWork.add}
                onAddTo={availableWork.addTo}
                onAddToPlanning={availableWork.addToPlanning}
                onRetry={availableWork.retry}
                onQueryChange={availableWork.setQuery}
                onItemKindChange={availableWork.setItemKind}
                onRelationshipChange={availableWork.setRelationship}
                onOrganizationChange={availableWork.setOrganization}
                onRepositoryChange={availableWork.setRepository}
                onLifecycleChange={availableWork.setLifecycle}
                onUpdatedChange={availableWork.setUpdated}
                onLoadMore={availableWork.loadMore}
                onItemDragStart={(item, event) => {
                  event.dataTransfer.effectAllowed = "copy";
                  event.dataTransfer.setData(AVAILABLE_WORK_DRAG_TYPE, item.id);
                }}
              />
            ) : activeWorkRailMode === "linear" ? (
              <AvailableWorkPanel
                {...linearAvailableWorkPanelProps(linearAvailableWork)}
                onItemDragStart={linearWorkDragEnabled ? linearWorkDrag.start : undefined}
                id="tasks-linear-available-work"
                className="h-full min-h-0"
                sourceNavigation={workSourceNavigation}
                destinations={availableWorkAdditionalDestinations}
                planningOptions={availableWorkPlanningOptions}
                defaultDestinationAvailable={Boolean(currentAvailableWorkDestination)}
                defaultDestinationLabel={
                  currentAvailableWorkDestination
                    ? availableWorkDefaultDestinationLabel
                    : "selected destination"
                }
                readOnly={quickAddReadOnly || taskViewReadOnly}
                onClose={() => {
                  setWorkRailMode("braindump");
                  collapseDesktopBraindump();
                }}
              />
            ) : activeWorkRailMode === "azure_devops" ? (
              <AvailableWorkPanel
                {...azureDevOpsAvailableWorkPanelProps(azureDevOpsAvailableWork)}
                onItemDragStart={linearWorkDragEnabled ? linearWorkDrag.start : undefined}
                id="tasks-azure-devops-available-work"
                className="h-full min-h-0"
                sourceNavigation={workSourceNavigation}
                destinations={availableWorkAdditionalDestinations}
                planningOptions={availableWorkPlanningOptions}
                defaultDestinationAvailable={Boolean(currentAvailableWorkDestination)}
                defaultDestinationLabel={
                  currentAvailableWorkDestination
                    ? availableWorkDefaultDestinationLabel
                    : "selected destination"
                }
                readOnly={quickAddReadOnly || taskViewReadOnly}
                onClose={() => {
                  setWorkRailMode("braindump");
                  collapseDesktopBraindump();
                }}
              />
            ) : (
              <BraindumpPanel
                id="tasks-desktop-braindump"
                sourceNavigation={workSourceNavigation}
                destinationId={BRAINDUMP_GROUP}
                tasks={braindumpTasks}
                completedTasks={completedBraindumpTasks}
                completedStatus={completedBraindumpStatus}
                onLoadCompleted={loadCompletedDesktopBraindump}
                onAddTask={createDesktopBraindumpTask}
                composerDueOptions={dueOptions}
                composerValue={taskCreationDrafts.contextualDraft(BRAINDUMP_GROUP).value}
                onComposerDraftChange={(value) =>
                  taskCreationDrafts.setContextualDraft(BRAINDUMP_GROUP, value)
                }
                composerOperation={taskCreationDrafts.contextualDraft(BRAINDUMP_GROUP).operation}
                onComposerOperationChange={(operation) =>
                  taskCreationDrafts.setContextualOperation(BRAINDUMP_GROUP, operation)
                }
                composerDraftStorageError={taskCreationDrafts.storageError}
                composerListOptions={activeLists.map(
                  ({ id, name, icon, colorToken, customIconUrl }) => ({
                    id,
                    name,
                    icon,
                    colorToken,
                    customIconUrl
                  })
                )}
                composerLabelOptions={allActiveLabels}
                composerLabelsLoading={metadataLoading}
                composerMetadataOffline={
                  mode === "live" && !offlineQuickAdd.online && !offlineCaptureEnabled
                }
                composerListLabelsOffline={mode === "live" && !offlineQuickAdd.online}
                composerAttachmentsOffline={mode === "live" && !offlineQuickAdd.online}
                composerAttachmentsSavedOnDevice={captureSavesFiles}
                renderTask={renderDesktopBraindumpTask}
                renderCompletedTask={renderDesktopBraindumpTask}
                onClose={collapseDesktopBraindump}
                readOnly={quickAddReadOnly}
                className="h-full min-h-0"
                contentClassName="p-3"
                footer={
                  braindumpError ? (
                    <div className="space-y-3">
                      <div className="space-y-2 px-1 py-1">
                        {braindumpTasks.length > 0 ? (
                          <InlineError>{braindumpError}</InlineError>
                        ) : null}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="w-full"
                          onClick={() => setBraindumpRefreshRevision((current) => current + 1)}
                        >
                          Retry
                        </Button>
                      </div>
                    </div>
                  ) : undefined
                }
              >
                {braindumpError && braindumpTasks.length === 0 ? (
                  <InlineError>{braindumpError}</InlineError>
                ) : undefined}
              </BraindumpPanel>
            )}
          </div>
        ) : null}
        <TaskLibrary
          sections={sections}
          selectedId={
            activeSavedViewId
              ? `saved:${activeSavedViewId}`
              : selectedLabel && selectedView === "all"
                ? `label:${selectedLabel.id}`
                : selectedView
          }
          onSelectedIdChange={navigateToView}
          title={viewCopy?.title ?? "Tasks"}
          description={viewCopy?.description}
          searchValue={queryDraft}
          onSearchValueChange={setQueryDraft}
          onSearch={submitSearch}
          filterLayout="stacked"
          filtersOpen={filtersOpen}
          onFiltersOpenChange={(open) => {
            if (!open) setQueryDraft(query);
            setFiltersOpen(open);
          }}
          activeFilterCount={activeFilterCount}
          filterControls={
            selectedView === "archived" || selectedView === "files" ? null : (
              <>
                {showListScope ? (
                  <Select
                    value={includeDescendants ? "descendants" : "exact"}
                    onValueChange={(value) => {
                      if (value === "descendants" || value === "exact") {
                        changeIncludeDescendants(value === "descendants");
                      }
                    }}
                  >
                    <SelectTrigger size="sm" aria-label="List scope" className="min-w-40">
                      <SelectValue>
                        {includeDescendants ? "This List and sublists" : "This List"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent align="start">
                      <SelectItem value="exact">This List</SelectItem>
                      <SelectItem value="descendants">This List and sublists</SelectItem>
                    </SelectContent>
                  </Select>
                ) : null}
                <Select
                  value={
                    priorityFilters.length === 0
                      ? "any"
                      : priorityFilters.length === 1
                        ? priorityFilters[0]
                        : "__multiple__"
                  }
                  onValueChange={(value) => {
                    if (value && value !== "__multiple__") {
                      changePriority(value as TaskLibraryPriorityFilter);
                    }
                  }}
                >
                  <SelectTrigger size="sm" aria-label="Filter by priority" className="min-w-28">
                    <SelectValue className="inline-flex items-center gap-1.5">
                      {selectedPriorityFilter ? (
                        <TaskPriorityIndicator priority={selectedPriorityFilter} decorative />
                      ) : null}
                      <span>
                        Priority:{" "}
                        {priorityFilters.length > 1
                          ? `${priorityFilters.length} selected`
                          : PRIORITY_FILTER_VALUE_LABELS[priorityFilters[0] ?? "any"]}
                      </span>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent align="end">
                    <SelectItem value="any">Any priority</SelectItem>
                    {priorityFilters.length > 1 ? (
                      <SelectItem value="__multiple__" disabled>
                        {priorityFilters.length} priorities
                      </SelectItem>
                    ) : null}
                    {(["none", "low", "medium", "high"] as const).map((priority) => (
                      <SelectItem key={priority} value={priority}>
                        <span className="flex items-center gap-2">
                          <TaskPriorityIndicator priority={priority} decorative />
                          {priority === "none"
                            ? "No priority"
                            : `${PRIORITY_FILTER_VALUE_LABELS[priority]} priority`}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={placementFilter}
                  onValueChange={(value) => {
                    if (value) changePlacement(value as TaskLibraryPlacementFilter);
                  }}
                >
                  <SelectTrigger size="sm" aria-label="Filter by placement" className="min-w-28">
                    <SelectValue>
                      Placement: {PLACEMENT_FILTER_VALUE_LABELS[placementFilter]}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent align="end">
                    <SelectItem value="any">Any placement</SelectItem>
                    <SelectItem value="unscheduled">Unscheduled</SelectItem>
                    <SelectItem value="planned">Planned</SelectItem>
                    <SelectItem value="backlog">Weekly backlog</SelectItem>
                  </SelectContent>
                </Select>
                <Select
                  value={dueFilter}
                  onValueChange={(value) => {
                    if (value) changeDue(value as TaskLibraryDueFilter);
                  }}
                >
                  <SelectTrigger size="sm" aria-label="Filter by due date" className="min-w-28">
                    <SelectValue>Due: {DUE_FILTER_VALUE_LABELS[dueFilter]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent align="end">
                    <SelectItem value="any">Any due date</SelectItem>
                    <SelectItem value="none">No due date</SelectItem>
                    <SelectItem value="overdue">Overdue</SelectItem>
                    <SelectItem value="today">Due today</SelectItem>
                    <SelectItem value="upcoming">Due later</SelectItem>
                  </SelectContent>
                </Select>
                <Select
                  value={
                    labelIds.length === 0
                      ? "any"
                      : labelIds.length === 1
                        ? labelIds[0]
                        : "__multiple__"
                  }
                  onValueChange={(value) => {
                    if (!value || value === "__multiple__") return;
                    changeLabels(value === "any" ? [] : [value]);
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    aria-label="Filter by label"
                    className="min-w-28"
                    disabled={metadataLoading}
                  >
                    <SelectValue className="inline-flex items-center gap-1.5">
                      {selectedLabel ? (
                        <LabelColorIcon
                          colorToken={selectedLabel.colorToken}
                          icon={selectedLabel.icon}
                        />
                      ) : null}
                      <span>
                        Label:{" "}
                        {labelIds.length === 0
                          ? "Any"
                          : labelIds.length > 1
                            ? `${labelIds.length} selected`
                            : (labels.find(({ id }) => id === labelIds[0])?.name ?? "Unavailable")}
                      </span>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent align="end">
                    <SelectItem value="any">Any label</SelectItem>
                    {labelIds.length > 1 ? (
                      <SelectItem value="__multiple__" disabled>
                        {labelMatch === "all" ? "All" : "Any"} of {labelIds.length} labels
                      </SelectItem>
                    ) : null}
                    {activeLabels.map((label) => (
                      <SelectItem key={label.id} value={label.id}>
                        <span className="flex items-center gap-2">
                          <LabelColorIcon
                            colorToken={label.colorToken}
                            icon={label.icon}
                            customIconUrl={label.customIconUrl}
                          />
                          {label.name}
                        </span>
                      </SelectItem>
                    ))}
                    {unavailableLabelIds.map((labelId) => (
                      <SelectItem key={labelId} value={labelId} disabled>
                        Unavailable label
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={sort}
                  onValueChange={(value) => {
                    if (value) changeSort(value as TaskLibrarySort);
                  }}
                >
                  <SelectTrigger size="sm" aria-label="Sort tasks" className="min-w-28">
                    <SelectValue>Sort: {SORT_VALUE_LABELS[sort]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent align="end">
                    <SelectItem value="default">Default order</SelectItem>
                    <SelectItem value="title_asc">Title A–Z</SelectItem>
                    <SelectItem value="planned_asc">Planned date</SelectItem>
                    <SelectItem value="due_asc">Due date</SelectItem>
                    <SelectItem value="priority_desc">Priority</SelectItem>
                    <SelectItem value="status_asc">Status</SelectItem>
                    <SelectItem value="completed_desc">Completion</SelectItem>
                    <SelectItem value="created_desc">Newest created</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-expanded={advancedFiltersOpen}
                  onClick={() => setAdvancedFiltersOpen((current) => !current)}
                >
                  More filters
                </Button>
                {hasActiveFilters || query ? (
                  <Button type="button" size="sm" variant="ghost" onClick={clearFilters}>
                    Clear
                  </Button>
                ) : null}
                {advancedFiltersOpen ? (
                  <div className="basis-full rounded-lg border border-border bg-muted/50 p-3">
                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                      <fieldset className="grid content-start gap-1 rounded-md border border-border p-2">
                        <legend className="px-1 text-xs font-medium">Lists</legend>
                        {activeLists.length > 0 ? (
                          activeLists.map((list) => (
                            <label
                              key={list.id}
                              className="flex min-h-11 items-center gap-2 text-sm"
                              style={{
                                paddingInlineStart: `${listHierarchyDepth(activeLists, list) * 0.75}rem`
                              }}
                            >
                              <Checkbox
                                checked={listFilterIds.includes(list.id)}
                                aria-label={`Filter by ${list.name}`}
                                onCheckedChange={(checked) => {
                                  const nextListIds =
                                    checked === true
                                      ? [...new Set([...listFilterIds, list.id])]
                                      : listFilterIds.filter((listId) => listId !== list.id);
                                  changeStructuredFilters({
                                    priorities: priorityFilters,
                                    listIds: nextListIds,
                                    plannedDate: plannedDateFilter,
                                    dueDate: dueDateFilter,
                                    completion: completionFilter
                                  });
                                }}
                              />
                              <TaskListIcon
                                icon={list.icon}
                                colorToken={list.colorToken}
                                customIconUrl={list.customIconUrl}
                              />
                              <span className="min-w-0 truncate">{list.name}</span>
                            </label>
                          ))
                        ) : (
                          <p className="text-xs text-muted-foreground">No Lists available.</p>
                        )}
                        {listFilterIds
                          .filter((listId) => !activeLists.some(({ id }) => id === listId))
                          .map((listId) => {
                            const list = lists.find(({ id }) => id === listId);
                            return (
                              <label
                                key={listId}
                                className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground"
                              >
                                <Checkbox checked disabled aria-label="Unavailable List filter" />
                                {list ? (
                                  <TaskListIcon
                                    icon={list.icon}
                                    colorToken={list.colorToken}
                                    customIconUrl={list.customIconUrl}
                                  />
                                ) : null}
                                {list ? `${list.name} (archived)` : "Unavailable List"}
                              </label>
                            );
                          })}
                      </fieldset>

                      <fieldset className="grid content-start gap-1 rounded-md border border-border p-2">
                        <legend className="px-1 text-xs font-medium">Priorities</legend>
                        {(["none", "low", "medium", "high"] as const).map((priority) => (
                          <label
                            key={priority}
                            className="flex min-h-11 items-center gap-2 text-sm"
                          >
                            <Checkbox
                              checked={priorityFilters.includes(priority)}
                              aria-label={`Filter by ${priority} priority`}
                              onCheckedChange={(checked) => {
                                const priorities =
                                  checked === true
                                    ? [...new Set([...priorityFilters, priority])]
                                    : priorityFilters.filter((value) => value !== priority);
                                changeStructuredFilters({
                                  priorities,
                                  listIds: listFilterIds,
                                  plannedDate: plannedDateFilter,
                                  dueDate: dueDateFilter,
                                  completion: completionFilter
                                });
                              }}
                            />
                            <TaskPriorityIndicator priority={priority} decorative />
                            <span className="capitalize">
                              {priority === "none" ? "No priority" : priority}
                            </span>
                          </label>
                        ))}
                      </fieldset>

                      <fieldset className="grid content-start gap-2 rounded-md border border-border p-2">
                        <legend className="px-1 text-xs font-medium">Completion</legend>
                        <Select
                          value={completionFilter}
                          onValueChange={(completion) => {
                            if (!completion) return;
                            changeStructuredFilters({
                              priorities: priorityFilters,
                              listIds: listFilterIds,
                              plannedDate: plannedDateFilter,
                              dueDate: dueDateFilter,
                              completion: completion as TaskLibraryCompletionFilter
                            });
                          }}
                        >
                          <SelectTrigger size="sm" aria-label="Filter by completion">
                            <SelectValue>
                              Completion: {COMPLETION_FILTER_VALUE_LABELS[completionFilter]}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent align="start">
                            <SelectItem value="any">Any completion state</SelectItem>
                            <SelectItem value="active">Active</SelectItem>
                            <SelectItem value="completed">Completed</SelectItem>
                          </SelectContent>
                        </Select>
                      </fieldset>

                      <TaskLibraryDateFilterControl
                        label="Planned date"
                        value={plannedDateFilter}
                        options={dueOptions}
                        onChange={(plannedDate) =>
                          changeStructuredFilters({
                            priorities: priorityFilters,
                            listIds: listFilterIds,
                            plannedDate,
                            dueDate: dueDateFilter,
                            completion: completionFilter
                          })
                        }
                      />
                      <TaskLibraryDateFilterControl
                        label="Due date"
                        value={dueDateFilter}
                        options={dueOptions}
                        onChange={(dueDate) =>
                          changeStructuredFilters({
                            priorities: priorityFilters,
                            listIds: listFilterIds,
                            plannedDate: plannedDateFilter,
                            dueDate,
                            completion: completionFilter
                          })
                        }
                      />

                      <fieldset className="grid content-start gap-1 rounded-md border border-border p-2">
                        <legend className="px-1 text-xs font-medium">Labels</legend>
                        {activeLabels.length > 0 ? (
                          activeLabels.map((label) => (
                            <label
                              key={label.id}
                              className="flex min-h-11 items-center gap-2 text-sm"
                            >
                              <Checkbox
                                checked={labelIds.includes(label.id)}
                                aria-label={`Filter by ${label.name}`}
                                onCheckedChange={(checked) => {
                                  const nextLabelIds =
                                    checked === true
                                      ? [...new Set([...labelIds, label.id])]
                                      : labelIds.filter((labelId) => labelId !== label.id);
                                  changeLabelCriteria(nextLabelIds, labelMatch);
                                }}
                              />
                              <LabelColorIcon
                                colorToken={label.colorToken}
                                icon={label.icon}
                                customIconUrl={label.customIconUrl}
                              />
                              <span className="min-w-0 truncate">{label.name}</span>
                            </label>
                          ))
                        ) : (
                          <p className="text-xs text-muted-foreground">No labels available.</p>
                        )}
                        {labelIds
                          .filter((labelId) => !activeLabels.some(({ id }) => id === labelId))
                          .map((labelId) => {
                            const label = labels.find(({ id }) => id === labelId);
                            return (
                              <label
                                key={labelId}
                                className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground"
                              >
                                <Checkbox checked disabled aria-label="Unavailable label filter" />
                                {label ? `${label.name} (archived)` : "Unavailable label"}
                              </label>
                            );
                          })}
                        {labelIds.length > 1 ? (
                          <Select
                            value={labelMatch}
                            onValueChange={(match) => {
                              if (match === "any" || match === "all") {
                                changeLabelCriteria(labelIds, match);
                              }
                            }}
                          >
                            <SelectTrigger size="sm" aria-label="Match selected labels">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent align="start">
                              <SelectItem value="any">Match any selected label</SelectItem>
                              <SelectItem value="all">Match all selected labels</SelectItem>
                            </SelectContent>
                          </Select>
                        ) : null}
                      </fieldset>
                    </div>
                  </div>
                ) : null}
              </>
            )
          }
          actions={taskLibraryActions}
          overflowAction={taskLibraryOverflowAction}
          resultCount={
            selectedView === "archived"
              ? visibleArchivedLists.length +
                visibleArchivedLabels.length +
                visibleArchivedSavedViews.length
              : total
          }
          resultUnit={
            selectedView === "archived"
              ? { singular: "item", plural: "items" }
              : { singular: "task", plural: "tasks" }
          }
          loading={loading || (selectedView === "archived" && (listsLoading || metadataLoading))}
          loadingMore={loadingMore}
          error={viewError}
          onRetry={() => setRefreshRevision((current) => current + 1)}
          commandError={commandError?.message ?? null}
          commandErrorId={commandError?.id}
          hasResults={
            selectedView === "archived"
              ? visibleArchivedLists.length +
                  visibleArchivedLabels.length +
                  visibleArchivedSavedViews.length >
                  0 || retainArchivedLabelsHeading
              : tasks.length > 0 || archivedListView || Boolean(taskViewComposer)
          }
          hasMore={Boolean(nextCursor)}
          onLoadMore={() => void loadTasks({ append: true, cursor: nextCursor })}
          readOnly={readOnly}
          empty={{
            title:
              selectedView === "archived"
                ? query
                  ? "No matching archived items"
                  : "No archived items"
                : selectedView === "trash"
                  ? "Trash is empty"
                  : query
                    ? "No matching tasks"
                    : `No tasks in ${viewCopy?.title ?? "this view"}`,
            description:
              selectedView === "archived"
                ? query
                  ? "Try another search or clear the current query."
                  : "Lists, labels, and saved views you archive will remain recoverable here."
                : selectedView === "trash"
                  ? "Tasks moved to Trash stay recoverable until you permanently delete them."
                  : query
                    ? "Try another search or clear the current query."
                    : "Capture a task when something belongs here."
          }}
          {...(selectedView === "files" ? taskFiles.libraryProps : null)}
        >
          {selectedView === "files" ? (
            taskFiles.content
          ) : selectedView === "archived" ? (
            <div className="grid gap-6">
              {visibleArchivedLists.length > 0 ? (
                <section aria-labelledby="archived-lists-heading" className="grid gap-2">
                  <h2
                    id="archived-lists-heading"
                    className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                  >
                    Lists
                  </h2>
                  {visibleArchivedLists.map((list) => (
                    <div
                      key={list.id}
                      className="flex min-h-14 items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2"
                    >
                      <span className="flex min-w-0 items-center gap-2 truncate text-sm font-medium">
                        <TaskListIcon
                          icon={list.icon}
                          colorToken={list.colorToken}
                          customIconUrl={list.customIconUrl}
                        />
                        <span className="truncate">{list.name}</span>
                      </span>
                      <div className="flex shrink-0 items-center gap-1">
                        {mode === "mock" ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`Open ${list.name}`}
                            onClick={() => navigateToView(`list:${list.id}`)}
                          >
                            Open
                          </Button>
                        ) : (
                          <Link
                            href={`/tasks/${encodeURIComponent(`list:${list.id}`)}`}
                            aria-label={`Open ${list.name}`}
                            className={buttonVariants({ variant: "ghost", size: "sm" })}
                          >
                            Open
                          </Link>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={listChangesDisabled}
                          onClick={() => void restoreList(list)}
                        >
                          Restore
                        </Button>
                      </div>
                    </div>
                  ))}
                </section>
              ) : null}
              {visibleArchivedLabels.length > 0 || retainArchivedLabelsHeading ? (
                <section aria-labelledby="archived-labels-heading" className="grid gap-2">
                  <h2
                    ref={archivedLabelsHeadingRef}
                    id="archived-labels-heading"
                    tabIndex={-1}
                    className="text-xs font-semibold uppercase tracking-wide text-muted-foreground outline-none focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Labels
                  </h2>
                  {visibleArchivedLabels.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {query ? "No archived labels match this search." : "No archived labels."}
                    </p>
                  ) : labelChangesOffline ? (
                    <p
                      id={ARCHIVED_LABELS_OFFLINE_NOTE_ID}
                      className="text-xs text-muted-foreground"
                    >
                      Deleting a label permanently needs a connection.
                    </p>
                  ) : null}
                  {visibleArchivedLabels.map((label) => (
                    <div
                      key={label.id}
                      data-archived-label-id={label.id}
                      className="flex min-h-14 flex-col items-stretch justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2 sm:flex-row sm:items-center"
                    >
                      <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                        <LabelColorIcon
                          colorToken={label.colorToken}
                          icon={label.icon}
                          customIconUrl={label.customIconUrl}
                        />
                        <span className="truncate">{label.name}</span>
                      </span>
                      <span className="grid shrink-0 gap-2 sm:flex sm:items-center">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          data-archived-label-focus
                          disabled={labelChangesDisabled}
                          onClick={() => void restoreLabel(label)}
                        >
                          Restore
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={
                            labelChangesDisabled ||
                            labelChangesOffline ||
                            destructiveChangesDisabled
                          }
                          // Offline, it stays reachable and is described by the note above.
                          {...(labelChangesOffline
                            ? {
                                focusableWhenDisabled: true,
                                "aria-describedby": ARCHIVED_LABELS_OFFLINE_NOTE_ID
                              }
                            : null)}
                          onClick={() => {
                            setLabelRemovalIntent(label);
                            setLabelRemovalConfirmation("");
                          }}
                        >
                          <Trash2Icon />
                          Delete permanently
                        </Button>
                      </span>
                    </div>
                  ))}
                </section>
              ) : null}
              {visibleArchivedSavedViews.length > 0 ? (
                <section aria-labelledby="archived-saved-views-heading" className="grid gap-2">
                  <h2
                    id="archived-saved-views-heading"
                    className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                  >
                    Saved views
                  </h2>
                  {visibleArchivedSavedViews.map((view) => (
                    <div
                      key={view.id}
                      className="flex min-h-14 items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2"
                    >
                      <span className="min-w-0 truncate text-sm font-medium">{view.name}</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={savedViewChangesDisabled}
                        onClick={() => void restoreSavedView(view)}
                      >
                        Restore
                      </Button>
                    </div>
                  ))}
                </section>
              ) : null}
            </div>
          ) : (
            <div
              data-work-source-drop-view={
                currentAvailableWorkDestination &&
                !taskViewReadOnly &&
                !quickAddOffline &&
                taskViewLoadResolved
                  ? true
                  : undefined
              }
              data-work-source-drop-target={
                linearWorkDrag.destination?.key === "tasks-view" || undefined
              }
              className={cn(
                "grid gap-2 rounded-lg",
                linearWorkDrag.destination?.key === "tasks-view" &&
                  "relative bg-muted/35 after:pointer-events-none after:absolute after:inset-0 after:z-10 after:rounded-[inherit] after:border after:border-border-strong"
              )}
            >
              {taskViewComposer ? (
                <TaskComposer
                  key={taskViewComposer.destinationId}
                  destinationId={taskViewComposer.destinationId}
                  destinationLabel={taskViewComposer.destinationLabel}
                  placeholder="Add a task"
                  onSubmit={createTaskInSelectedView}
                  dueOptions={dueOptions}
                  listOptions={activeLists.map(({ id, name, icon, colorToken, customIconUrl }) => ({
                    id,
                    name,
                    icon,
                    colorToken,
                    customIconUrl
                  }))}
                  labelOptions={allActiveLabels}
                  labelsLoading={metadataLoading}
                  metadataOffline={
                    mode === "live" && !offlineQuickAdd.online && !offlineCaptureEnabled
                  }
                  listLabelsOffline={captureListLabelsOffline}
                  attachmentsOffline={mode === "live" && !offlineQuickAdd.online}
                  attachmentsSavedOnDevice={captureSavesFiles}
                  readOnly={quickAddReadOnly || taskViewReadOnly}
                  value={taskCreationDrafts.contextualDraft(taskViewComposer.destinationId).value}
                  onDraftChange={updateTaskViewComposerDraft}
                  operation={
                    taskCreationDrafts.contextualDraft(taskViewComposer.destinationId).operation
                  }
                  onOperationChange={(operation) =>
                    taskCreationDrafts.setContextualOperation(
                      taskViewComposer.destinationId,
                      operation
                    )
                  }
                  draftStorageError={taskCreationDrafts.storageError}
                />
              ) : null}
              {taskViewComposer && tasks.length === 0 ? (
                <EmptyState
                  title={`No tasks in ${viewCopy?.title ?? "this view"}`}
                  description="Capture a task when something belongs here."
                  headingLevel={2}
                />
              ) : null}
              {archivedListView && !readOnly ? (
                <p
                  role="status"
                  className="rounded-lg border border-border bg-background px-3 py-2 text-sm text-muted-foreground"
                >
                  This List is archived. Its tasks are read-only until you restore the List.
                </p>
              ) : null}
              {archivedListView && tasks.length === 0 ? (
                <EmptyState
                  title={
                    query ? "No matching tasks" : `No tasks in ${viewCopy?.title ?? "this List"}`
                  }
                  description={
                    query
                      ? "Try another search or clear the current query."
                      : "Restore this List before adding or moving tasks here."
                  }
                  headingLevel={2}
                />
              ) : null}
              {trashChangesOffline && tasks.length > 0 ? (
                <p id={TRASH_OFFLINE_NOTE_ID} className="text-xs text-muted-foreground">
                  {restoreQueuesHere
                    ? "Delete permanently needs a connection, and so does Restore for a recurring task."
                    : "Restore and Delete permanently need a connection, except Restore for a task moved to Trash on this device that has not synced yet."}
                </p>
              ) : null}
              <div className="grid gap-5">
                {taskLibraryGroups(tasks, selectedView, today).map((group) => {
                  const completedListGroup =
                    selectedView.startsWith("list:") && group.id === "completed";
                  const groupVisible = !completedListGroup || completedGroupExpanded;
                  return (
                    <section
                      key={group.id}
                      data-task-library-group={group.id}
                      aria-label={group.id === "tasks" ? "Tasks" : undefined}
                      aria-labelledby={group.id === "tasks" ? undefined : `task-group-${group.id}`}
                      className="grid gap-2"
                    >
                      {group.id === "tasks" ? null : completedListGroup ? (
                        <Button
                          type="button"
                          id={`task-group-${group.id}`}
                          variant="ghost"
                          size="sm"
                          className="w-full justify-between"
                          aria-expanded={completedGroupExpanded}
                          onClick={() => setCompletedGroupExpanded((current) => !current)}
                        >
                          <span>{group.label}</span>
                          <span className="text-muted-foreground">{group.tasks.length}</span>
                        </Button>
                      ) : (
                        <h2
                          id={`task-group-${group.id}`}
                          className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                        >
                          {group.label} <span className="font-normal">({group.tasks.length})</span>
                        </h2>
                      )}
                      {groupVisible ? (
                        <TaskViewSortableList
                          tasks={group.tasks}
                          group={group.id}
                          disabled={!directListCardReorderEnabled}
                          onMove={(sourceId, targetId) => {
                            const source = tasks.find((task) => task.id === sourceId);
                            return source
                              ? reorderVisibleTaskCard(source, targetId)
                              : Promise.resolve(false);
                          }}
                          renderTask={(task) => {
                            const due = taskDueLabel(task, today);
                            const list = lists.find((candidate) => candidate.id === task.listId);
                            const selected = selectedTaskIds.has(task.id);
                            const taskPending = pendingTaskId === task.id;
                            const taskCardReadOnly =
                              taskViewReadOnly ||
                              selectedView === "trash" ||
                              taskSelectionMode ||
                              taskPending;
                            const contextMutationDisabled =
                              taskViewReadOnly ||
                              selectedView === "trash" ||
                              taskPending ||
                              batchSavingTaskIds.has(task.id);
                            return (
                              <div
                                data-task-library-task={task.id}
                                data-task-library-view={`${group.id}:${task.id}`}
                                className="flex min-w-0 items-start gap-2"
                              >
                                {taskSelectionMode ? (
                                  <Checkbox
                                    checked={selected}
                                    disabled={batchSaving}
                                    aria-label={`Select ${task.title}`}
                                    onCheckedChange={(checked) =>
                                      toggleTaskSelection(task.id, checked === true)
                                    }
                                  />
                                ) : null}
                                <ContextMenu
                                  disabled={!desktopFinePointer || selectedView === "trash"}
                                  onOpenChange={(open) => {
                                    if (open) handleTaskContextMenuOpen(task);
                                  }}
                                >
                                  <ContextMenuTrigger
                                    render={
                                      <div
                                        data-task-selection-id={task.id}
                                        className="min-w-0 flex-1"
                                      />
                                    }
                                  >
                                    <TaskCard
                                      task={{
                                        ...task,
                                        status: effectivePlannerTaskStatus(
                                          statusPickerTaskFor(task)
                                        ),
                                        ...taskListIdentityProps(list),
                                        plannedDateLabel: task.plannedDate
                                          ? format(parseISO(task.plannedDate), "MMM d")
                                          : null,
                                        inBraindump: !task.plannedDate && !task.backlogWeekStart,
                                        dueLabel: due?.label ?? null,
                                        dueState: due?.state ?? null,
                                        labels: task.labels,
                                        labelColorTokens: task.labelIds?.map(
                                          (labelId) =>
                                            allLabelsById.get(labelId)?.colorToken ?? "stone"
                                        ),
                                        labelIcons: task.labelIds?.map(
                                          (labelId) => allLabelsById.get(labelId)?.icon ?? null
                                        ),
                                        labelCustomIconUrls: task.labelIds?.map(
                                          (labelId) =>
                                            allLabelsById.get(labelId)?.customIconUrl ?? null
                                        ),
                                        reminderLabel: task.reminder
                                          ? `${format(parseISO(task.reminder.localDate), "MMM d")} · ${task.reminder.localTime}`
                                          : null,
                                        reminderStatus: task.reminder?.status ?? null,
                                        reminderTimeZone: task.reminder?.timezone ?? null
                                      }}
                                      selected={selected || activeInspectedTask?.id === task.id}
                                      showPlannedStart
                                      durationPending={automaticDurationProgress.isPending(task.id)}
                                      readOnly={taskCardReadOnly}
                                      keyboardShortcuts={TASK_ARIA_KEYSHORTCUTS}
                                      plannedStartControl={
                                        taskCardReadOnly ||
                                        task.plannedStartMinutes == null ? undefined : (
                                          <TaskScheduledTimePicker
                                            value={task.plannedStartMinutes}
                                            taskTitle={task.title}
                                            onSelect={(plannedStartMinutes) =>
                                              setInspectedTaskScheduledTime(
                                                task,
                                                plannedStartMinutes
                                              )
                                            }
                                          />
                                        )
                                      }
                                      plannedDateControl={
                                        taskCardReadOnly || !task.plannedDate ? undefined : (
                                          <TaskDayPicker
                                            value={task.plannedDate}
                                            options={planningOptions}
                                            trigger="icon"
                                            triggerText={format(
                                              parseISO(task.plannedDate),
                                              "MMM d"
                                            )}
                                            triggerLabel={`Planned date for ${task.title}: ${format(parseISO(task.plannedDate), "EEEE, MMMM d, yyyy")}`}
                                            title="Plan task"
                                            customDateLabel="Choose a planned date"
                                            selectionErrorMessage="Planned date could not be changed. Try again."
                                            className="gap-1 px-0 text-muted-foreground [&>svg]:size-3"
                                            onSelect={(destination) =>
                                              moveInspectedTask(task, destination)
                                            }
                                          />
                                        )
                                      }
                                      durationControl={
                                        taskCardReadOnly ? undefined : (
                                          <TaskDurationPicker
                                            value={task.plannedMinutes ?? null}
                                            taskTitle={task.title}
                                            showIcon={task.plannedMinutes == null}
                                            pending={automaticDurationProgress.isPending(task.id)}
                                            onSuggest={
                                              aiTaskSuggestionsEnabled &&
                                              mode === "live" &&
                                              offlineQuickAdd.online
                                                ? () => suggestDuration(task)
                                                : undefined
                                            }
                                            onSelect={(plannedMinutes) =>
                                              updateInspectedTask(task, { plannedMinutes })
                                            }
                                          />
                                        )
                                      }
                                      priorityControl={
                                        taskCardReadOnly ? undefined : (
                                          <TaskPriorityPicker
                                            value={task.priority}
                                            taskTitle={task.title}
                                            onSelect={(priority) =>
                                              updateInspectedTask(task, { priority })
                                            }
                                          />
                                        )
                                      }
                                      statusControl={
                                        taskCardReadOnly ||
                                        !statusPickerTaskFor(task).statusOptions ? undefined : (
                                          <TaskStatusPicker
                                            taskTitle={task.title}
                                            value={
                                              effectivePlannerTaskStatus(
                                                statusPickerTaskFor(task)
                                              ) ?? null
                                            }
                                            options={statusPickerTaskFor(task).statusOptions ?? []}
                                            offline={statusChoiceNeedsConnectionFor(task)}
                                            onSelect={(status) =>
                                              setInspectedTaskStatus(task, status)
                                            }
                                          />
                                        )
                                      }
                                      dueControl={
                                        taskCardReadOnly ? undefined : (
                                          <TaskDayPicker
                                            value={task.dueDate ?? null}
                                            options={dueOptions}
                                            trigger="icon"
                                            triggerText={due?.label ?? null}
                                            triggerLabel={`Due date for ${task.title}: ${task.dueDate ? `${due?.state === "overdue" ? "Overdue" : due?.state === "today" ? "Due today" : "Due"}, ${format(parseISO(task.dueDate), "EEEE, MMMM d, yyyy")}` : "Not set"}`}
                                            title="Due date"
                                            customDateLabel="Choose a due date"
                                            selectionErrorMessage="Due date could not be changed. Try again."
                                            className={
                                              due?.state === "overdue"
                                                ? "gap-1 px-2 text-error-foreground"
                                                : due?.state === "today"
                                                  ? "gap-1 px-2 text-warning-foreground"
                                                  : "gap-1 px-2 text-muted-foreground"
                                            }
                                            onSelect={(dueDate) =>
                                              setInspectedTaskDue(
                                                task,
                                                dueDate,
                                                dueDate ? (task.dueTime ?? null) : null
                                              )
                                            }
                                          />
                                        )
                                      }
                                      labelControl={
                                        taskCardReadOnly ? undefined : (
                                          <TaskLabelPickerPopover
                                            taskTitle={task.title}
                                            labels={allActiveLabels}
                                            list={
                                              task.listId
                                                ? {
                                                    id: task.listId,
                                                    name:
                                                      activeLists.find(
                                                        (list) => list.id === task.listId
                                                      )?.name ?? "List"
                                                  }
                                                : null
                                            }
                                            selectedIds={task.labelIds ?? []}
                                            loading={metadataLoading}
                                            offline={
                                              mode === "live" &&
                                              !offlineQuickAdd.online &&
                                              !offlineCaptureEnabled
                                            }
                                            listLabelsOffline={listLabelsNeedConnectionFor(task)}
                                            allowCreate={false}
                                            onSuggest={
                                              aiTaskSuggestionsEnabled &&
                                              mode === "live" &&
                                              offlineQuickAdd.online
                                                ? () => suggestLabels(task)
                                                : undefined
                                            }
                                            onToggle={(option, isSelected) => {
                                              const label = allLabelsById.get(option.id);
                                              if (!label) {
                                                return Promise.reject(
                                                  new Error("That label is no longer available.")
                                                );
                                              }
                                              return toggleTaskCardLabel(task, label, isSelected);
                                            }}
                                          />
                                        )
                                      }
                                      recurrenceControl={
                                        taskCardReadOnly || !task.recurrenceStatus
                                          ? undefined
                                          : renderTaskRecurrenceControl(task, false)
                                      }
                                      checklistExpandedContent={
                                        task.checklistProgress
                                          ? renderTaskChecklistControl(task, taskCardReadOnly)
                                          : undefined
                                      }
                                      planningControl={
                                        taskSelectionMode || selectedView === "trash"
                                          ? undefined
                                          : renderTaskDropdownMenu(
                                              task,
                                              contextMutationDisabled,
                                              true,
                                              "md:hidden"
                                            )
                                      }
                                      onEdit={(_, event) => handleTaskActivation(task, event)}
                                      onToggle={(selectedTask) => {
                                        void mutateTask(task, "complete", {
                                          completed: !selectedTask.completed
                                        });
                                      }}
                                      className="w-full min-w-0"
                                    />
                                  </ContextMenuTrigger>
                                  {renderTaskContextMenuContent(task, contextMutationDisabled)}
                                </ContextMenu>
                                {!taskSelectionMode && selectedView === "trash" ? (
                                  <div className="flex shrink-0 flex-col gap-1 sm:flex-row">
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      disabled={
                                        destructiveChangesDisabled ||
                                        restoreNeedsConnection(task) ||
                                        taskPending
                                      }
                                      // Offline, it stays reachable and is described by the note.
                                      {...(restoreNeedsConnection(task) && !taskPending
                                        ? {
                                            focusableWhenDisabled: true,
                                            "aria-describedby": TRASH_OFFLINE_NOTE_ID
                                          }
                                        : null)}
                                      onClick={() => void mutateTask(task, "restore")}
                                    >
                                      Restore
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="destructive"
                                      size="sm"
                                      disabled={serverOnlyTaskChangesDisabled || taskPending}
                                      {...(trashChangesOffline && !taskPending
                                        ? {
                                            focusableWhenDisabled: true,
                                            "aria-describedby": TRASH_OFFLINE_NOTE_ID
                                          }
                                        : null)}
                                      onClick={() => {
                                        setPermanentDeleteTask(task);
                                        setPermanentDeleteConfirmation("");
                                      }}
                                    >
                                      Delete permanently
                                    </Button>
                                  </div>
                                ) : null}
                              </div>
                            );
                          }}
                        />
                      ) : null}
                    </section>
                  );
                })}
              </div>
            </div>
          )}
        </TaskLibrary>

        <TaskGroupingDialog
          open={groupingDialogOpen}
          count={groupingTasks.length}
          saving={groupingSaving}
          error={groupingError}
          onSuggestTitle={
            aiTaskSuggestionsEnabled && mode === "live" && offlineQuickAdd.online && !readOnly
              ? suggestGroupingTitle
              : undefined
          }
          onOpenChange={(open) => {
            if (groupingSaving) return;
            setGroupingDialogOpen(open);
            if (!open) {
              setGroupingTasks([]);
              setGroupingError(null);
            }
          }}
          onSubmit={submitTaskGrouping}
        />

        {activeInspectedTask ? (
          <TaskDetailsDialog
            open
            taskTitle={activeInspectedTask.title}
            onClose={closeTaskInspector}
          >
            <TaskInspector
              key={activeInspectedTask.id}
              task={activeInspectedTask}
              today={today}
              timeZone={timeZone}
              mode={mode}
              online={mode === "mock" || offlineQuickAdd.online}
              ownerId={mode === "live" ? (offlineReplicaOwnerId ?? null) : null}
              azureDevOpsSourcesEnabled={azureDevOpsTaskSourcesEnabled && mode === "live"}
              dayOptions={planningOptions}
              dueDayOptions={dueOptions}
              listOptions={activeLists.map(({ id, name, icon, colorToken, customIconUrl }) => ({
                id,
                name,
                icon,
                colorToken,
                customIconUrl
              }))}
              readOnly={taskViewReadOnly || selectedView === "trash"}
              onSuggestDuration={
                aiTaskSuggestionsEnabled &&
                mode === "live" &&
                offlineQuickAdd.online &&
                !taskViewReadOnly &&
                selectedView !== "trash"
                  ? () => suggestDuration(activeInspectedTask)
                  : undefined
              }
              onSuggestLabels={
                aiTaskSuggestionsEnabled &&
                mode === "live" &&
                offlineQuickAdd.online &&
                !taskViewReadOnly &&
                selectedView !== "trash"
                  ? () => suggestLabels(activeInspectedTask)
                  : undefined
              }
              onClose={closeTaskInspector}
              onUpdate={updateInspectedTask}
              onMove={moveInspectedTask}
              onSetScheduledTime={setInspectedTaskScheduledTime}
              onSetDue={setInspectedTaskDue}
              onSetStatus={setInspectedTaskStatus}
              statusChoiceNeedsConnection={statusChoiceNeedsConnectionFor}
              statusPickerTask={statusPickerTaskFor}
              listLabelsNeedConnection={listLabelsNeedConnectionFor}
              onAssignList={assignInspectedTaskList}
              labelOptions={allActiveLabels}
              onSetLabels={setInspectedTaskLabels}
              onAdvancedMetadataChange={updateTaskMetadata}
              checklistReplica={quickAddReplica}
              attachmentReplica={quickAddReplica}
              onTaskCreated={mergeChecklistCreatedTask}
              onSplitDuration={splitInspectedTaskDuration}
              onOpenTask={openTaskInspector}
              onToggleComplete={(task) =>
                mutateTask(task, "complete", { completed: !task.completed }, true, false)
              }
              onUnlinkCalendar={unlinkTaskCalendarOrigin}
              onDelete={trashInspectedTask}
            />
          </TaskDetailsDialog>
        ) : null}
      </div>
    </div>
  );

  return (
    <TaskThumbnailCacheProvider
      enabled={localReplicaSnapshot.initialized}
      offline={offlineRestore}
      replica={quickAddReplica}
    >
      {tasksContent}
    </TaskThumbnailCacheProvider>
  );
}

export {
  applyLocalTaskProjection,
  archivedLabelFocusAfterRemoval,
  compareTaskLibraryViewOrder,
  exactLabelVersions,
  exactListVersions,
  exactTaskVersions,
  filterMockTasks,
  loadEveryTaskPage,
  loadTaskPageWindow,
  mergeSyncedTaskIntoPage,
  mergeTasksInStableOrder,
  mergeUniqueTasks,
  parseHiddenSmartViews,
  reconcileTaskPageWithLocalChanges,
  removeLabelAssignmentFromTask,
  resolveListTaskScope,
  resolveLoadedTaskPageCount,
  retainUnchangedLists,
  savedViewDefinition,
  serializeHiddenSmartViews,
  synchronizeTaskLibraryCanonicalTask,
  taskLibraryGroups,
  taskLibraryQueryParameters,
  bulkListAssignmentBlockedReason,
  taskLibraryTaskChangeBlockedReason,
  taskLibraryTaskReadOnly,
  taskLibraryUrl,
  taskViewComposerConfiguration,
  urlStateFromSavedView
} from "./tasks/task-library-core";
