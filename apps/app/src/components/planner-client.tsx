"use client";

import {
  AUTHENTICATED_PRODUCT_IDENTITY_ID,
  ProductShellActions,
  ProductShellCenter,
  useAuthenticatedProductShell,
  useProductShellAccount,
  useProductShellQuickAdd
} from "@/components/authenticated-product-shell";
import {
  BRAINDUMP_GROUP,
  DEFAULT_PLANNER_TASK_STATUSES,
  effectivePlannerTaskStatus,
  flattenTaskGroups,
  getPlannerDayLabel,
  getPlannerDates,
  getPlannerWeekDates,
  getPlannerWeekLabel,
  getPlannerWeekStart,
  isWeeklyBacklogGroup,
  placementForGroup,
  PLANNER_WINDOW_DAYS,
  taskGroup,
  weeklyBacklogGroup,
  type PlannerTask
} from "@/lib/planner";
import { SyncActivityTracker } from "@/lib/sync-activity";
import { resolveLabelCustomIconUrl } from "@/lib/task-label-custom-icon";
import { listCustomIconUrl } from "@/lib/task-list-custom-icon";
import { taskListIdentityProps } from "@/lib/task-list-presentation";
import {
  isPlannerDateHistoryEntry,
  plannerDateFromUrl,
  plannerDateHistoryUpdate,
  withPlannerDateHistoryState
} from "@/lib/planner-date-history";
import {
  appendPlannerRangePage,
  applyPlannerChange,
  beginPlannerMutation,
  confirmPlannerMutation,
  createPlannerMutationQueue,
  createPlannerMutationState,
  failPlannerMutation,
  materializePlannerMutations,
  mergePlannerDestinationRange,
  mergePlannerRange,
  mergePlannerTaskMetadata,
  preparePlannerTaskFromReplicaSnapshot,
  plannerListKey,
  plannerOrganizationKey,
  plannerTaskKey,
  resolvePlannerTaskId,
  resolvePlannerTaskReference,
  waitForPlannerReplicaCreateAcknowledgement,
  PLANNER_TASK_STILL_SAVING_MESSAGE,
  type PlannerMutationState,
  type TaskPreparationIntent,
  type PlannerOptimisticChange,
  type PlannerReorderList,
  type PlannerTaskGroups,
  mergeReportedTaskValues
} from "@/lib/planner-mutations";
import { completedTaskIds, restackCompletedPlanTiming } from "@/lib/completed-plan-order";
import { selectRolloverCoachingTask, useRolloverCoaching } from "@/lib/rollover-coaching";
import {
  recoverPlannerReplicaSession,
  type PlannerReplica,
  type PlannerReplicaConflict,
  type PlannerReplicaPatch,
  type PlannerReplicaTaskMetadataCatalog
} from "@/lib/planner-replica";
import {
  taskInspectorHistoryTaskId,
  taskInspectorUrlHasTask,
  taskInspectorUrlTaskId
} from "@/lib/task-inspector-history";
import { useActivePageRevalidation } from "@/hooks/use-active-page-revalidation";
import {
  AVAILABLE_WORK_DRAG_TYPE,
  plannerDateAvailableWorkDestination,
  useAvailableWork
} from "@/hooks/use-available-work";
import { useTaskSourceUnlinkRevalidation } from "@/hooks/use-task-source-unlink-revalidation";
import { useLinearAvailableWork } from "@/hooks/use-linear-available-work";
import { useAzureDevOpsAvailableWork } from "@/hooks/use-azure-devops-available-work";
import { useCachedStatusWorkflows } from "@/hooks/use-cached-status-workflows";
import { useAttachmentReview } from "@/hooks/use-attachment-review";
import { useLabelCacheServed } from "@/hooks/use-label-cache-served";
import { useProjectedPlannerPreferences } from "@/hooks/use-projected-planner-preferences";
import { useLinearWorkDrag } from "@/hooks/use-linear-work-drag";
import { linearPlannerDropDestination } from "@/lib/linear-work-drop-destination";
import { useLinearCaptureFeedback } from "@/hooks/use-linear-capture-feedback";
import { useWorkSourceRailFocus } from "@/hooks/use-work-source-rail-focus";
import { detachTaskIntegrationSourceV2 } from "@/lib/task-integration-source-detach-client";
import { linearAvailableWorkPanelProps } from "@/lib/linear-available-work-panel-props";
import { azureDevOpsAvailableWorkPanelProps } from "@/lib/azure-devops-available-work-panel-props";
import { useDesktopFinePointer } from "@/hooks/use-desktop-fine-pointer";
import { useOfflineQuickAdd } from "@/hooks/use-offline-quick-add";
import { useTaskCreationDrafts } from "@/hooks/use-task-creation-drafts";
import { assignQuickAddLabels } from "@/lib/quick-add-labels";
import {
  resolveBackgroundRefreshFocusTarget,
  type BackgroundRefreshFocusSnapshot
} from "@/lib/background-refresh-focus";
import {
  assignTaskStatus as assignCanonicalTaskStatus,
  enrichPlannerTasksWithStatuses,
  setRecurrencePreviewVisibility as persistRecurrencePreviewVisibility,
  taskSystemTaskToPlannerTask,
  loadTaskSystemTask,
  transitionRecurringTask,
  RecurringTaskTransitionError,
  type TaskSystemTaskPayload
} from "@/lib/task-system-client";
import {
  canReuseInitialPlannerRange,
  collectCompletePlannerRange,
  plannerRangeFailureMessage,
  plannerRangeLoadMoreNeedsRefresh,
  plannerRangePlacementIsBlocked
} from "@/lib/planner-range-pagination";
import { createAvailableWorkPlanningOptions, createDueDateOptions } from "@/lib/task-date-options";
import { attachDraftsToTask } from "@/lib/task-attachments-client";
import { openCodexTaskHandoff } from "@/lib/codex-task-deep-link";
import { copyTaskAssistantHandoff } from "@/lib/task-assistant-handoff";
import { copyTasksToClipboard } from "@/lib/task-copy";
import { isTextEditingTarget, visibleTaskIds } from "@/lib/task-selection";
import {
  openTaskContextMenuFromKeyboard,
  PLANNER_TASK_ARIA_KEYSHORTCUTS,
  taskKeyboardShortcutAction
} from "@/lib/task-keyboard-shortcuts";
import {
  createLivePointerCollisionDetector,
  resetTaskCardInsertionRectangles,
  taskCardInsertionCollisionDetector
} from "@/lib/planner-drag-collision";
import { sharedTaskListId } from "@/lib/task-label-context";
import { canSortUnscheduledDayTasks, sortUnscheduledDayTasks } from "@/lib/day-task-sort";
import {
  scheduleGithubExternalSourceUnlink,
  type ScheduledGithubExternalSourceUnlink
} from "@/lib/github-external-source-client";
import { millisecondsUntilNextDateInTimeZone } from "@/lib/zoned-date";
import { useAutomaticDurationProgress } from "@/lib/automatic-duration-progress";
import { useCompletionCelebrationPreference } from "@/lib/completion-celebration-preference";
import { playTaskCompletionSound, prepareTaskCompletionSound } from "@/lib/task-completion-sound";
import {
  inheritPlannerQuickLinkTaskDefaults,
  isPlannerQuickLinkTodayOnly,
  plannerQuickLinkMatchesTask,
  type PlannerQuickLinkSourceId,
  type PlannerQuickLinkTaskFilterId,
  usePlannerQuickLinksPreference
} from "@/lib/planner-quick-links";
import { move } from "@dnd-kit/helpers";
import {
  DragDropProvider,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  useDragOperation,
  useDroppable
} from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import { KeyboardSensor, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom";
import { SortableKeyboardPlugin } from "@dnd-kit/dom/sortable";
import {
  BraindumpPanel,
  AvailableWorkPanel,
  Button,
  CalendarEventCard,
  calculatePlannedRepeatMinutes,
  calculateRemainingMinutes,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  DayColumn,
  DailyPlanningRitual,
  DAY_TASK_SORT_OPTIONS,
  DayTaskSortMenu,
  DayTimeBreakdown,
  DayTimeline,
  DismissibleAlphaBanner,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  formatPlannedDuration,
  formatTimelineTime,
  GitHubIcon,
  OfflineCaptureStatus,
  QuickAddPanel,
  QuickAddPopup,
  RolloverCoachingNotice,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SidePanel,
  LabelColorIcon,
  TaskCompletionCelebration,
  TaskDayPicker,
  TaskDetailsDialog,
  TaskDurationPicker,
  TaskGroupingDialog,
  TaskLabelPickerPopover,
  TaskList,
  TaskListIcon,
  TaskPriorityIndicator,
  TaskPriorityPicker,
  TaskRecurrencePopover,
  TaskScheduledTimePicker,
  TaskStatusContextMenu,
  TaskStatusPicker,
  TooltipProvider,
  WorkSourceTabs,
  buttonVariants,
  cn,
  notifications,
  type PlannedRepeatPreview,
  type AvailableWorkItem,
  type QuickAddListOption,
  type QuickAddValue,
  type QuickAddFollowUp,
  type QuickAddOperationKeys,
  type QuickAddSubmitResult,
  type BraindumpCompletedStatus,
  type DayTaskSortOption,
  type DayTimeBreakdownItem,
  type DailyPlanningRitualTask,
  type DailyPlanningStep,
  type DayTimelineEvent,
  type TaskLabelOption,
  type TaskCardTask,
  type TaskCompletionOrigin,
  type TaskComposerOperationKeys,
  type TaskComposerDraftValue,
  type TaskComposerSubmitOptions,
  type TaskDayOption,
  type TaskAttachmentDraft
} from "@uredan/ui";
import { addDays, format, parseISO } from "date-fns";
import {
  CalendarClockIcon,
  CalendarDaysIcon,
  CalendarMinusIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  CopyPlusIcon,
  EllipsisIcon,
  FileTextIcon,
  FlagIcon,
  FolderInputIcon,
  InboxIcon,
  LayersIcon,
  ClipboardListIcon,
  ListChecksIcon,
  LogOutIcon,
  Maximize2Icon,
  PlusIcon,
  SettingsIcon,
  SparklesIcon,
  TagIcon,
  XIcon
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  Fragment,
  type ReactNode,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type UIEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";
import { PlannerQuickLinksSidebar } from "./planner/planner-quick-links-sidebar";

import type { CreateTaskInput, PlannerClientProps, UpdateTaskInput } from "./planner-types";
import { PlannerSignOutDialog } from "./planner-sign-out-dialog";
import { PlannerQueueRecoveryError } from "@/lib/planner-queue-recovery-error";
import {
  conflictReferenceCatalog,
  PlannerSyncConflictDialog,
  type ConflictReferenceCatalog
} from "./planner-sync-conflict-dialog";
import { PlannerSyncNotice } from "./planner-sync-notice";
import { PlannerLoadingSkeleton } from "./planner-loading-skeleton";
import { TaskInspector } from "./task-inspector";
import { TaskAdvancedProperties } from "./task-advanced-properties";
import { ThemePreferenceSync, useThemeRuntime } from "./theme-runtime";
import { WeeklyReviewStep } from "./weekly-review-step";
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
  catalogRefreshFailureNotice,
  isOfflineCatalogFailure
} from "./task-client/task-client-catalog";
import {
  applyCaptureListLabels,
  assignCaptureListLabels,
  captureTask,
  duplicateCanonicalTask,
  duplicateFailureDescription,
  duplicateOfflineDescription,
  duplicateTask as duplicateTaskCommand,
  localTaskDetailFailureMessage,
  partitionCaptureLabels,
  partitionDuplicateLabels,
  retryCaptureDetails,
  uploadCaptureAttachments,
  type DuplicateTaskResult,
  type LocalTaskDetailFailure,
  type LocalTaskDetailsResult
} from "@/lib/task-commands/capture";
import {
  attachmentsSaveLocally,
  saveCaptureFiles,
  unsyncedFileCounts
} from "@/lib/task-commands/attachments";
import {
  assignTaskList,
  assignTaskListLabelsOnline,
  completedTimelineCorrection,
  correctCompletedTaskTimeline,
  labelChangeScope,
  orderedLabels,
  setTaskCompletion,
  setTaskDueDate,
  setTaskGlobalLabels,
  setTaskPlannedStart,
  updateTaskFields
} from "@/lib/task-commands/fields";
import {
  ChecklistRuleError,
  groupAsChecklistCommand,
  groupMenuState,
  groupSavesLocally,
  splitSavesLocally,
  splitTaskDurationCommand
} from "@/lib/task-commands/checklist";
import { placeTask, placeTasks, placementInsertionIndex } from "@/lib/task-commands/placement";
import { resolveTakenName } from "@/lib/task-commands/taken-name";
import {
  moveToTrashOnDevice,
  restoreOnDevice,
  withRestoreProgress
} from "@/lib/task-commands/trash";
import {
  assignTaskListLabels,
  captureListLabelsNeedConnection,
  listLabelsNeedConnection,
  listLabelsOutbox,
  TaskListLabelsChoiceError
} from "@/lib/task-commands/labels";
import { TaskCommandNeedsConnectionError } from "@/lib/task-commands";
import {
  chooseTaskStatus,
  statusChoiceNeedsConnection,
  selectionStatusChanges,
  statusPickerTask,
  taskStatusRoute
} from "@/lib/task-commands/status";
import { taskClientConflict } from "./task-client/task-client-conflict";
import { useTaskClientNotifications } from "./task-client/use-task-client-notifications";
import {
  suggestTaskDuration,
  suggestTaskGroupingTitle,
  suggestTaskLabels
} from "./task-client/task-client-suggestions";
import { usePlannerRange } from "./planner/use-planner-range";
import { usePlannerCalendar } from "./planner/use-planner-calendar";
import { createPlannerDragHandlers } from "./planner/planner-drag-controller";
import {
  createPlannerNavigationHandlers,
  plannerWeekBacklogHasIncompleteTasks,
  plannerWeekBacklogStartsExpanded,
  plannerTodayEntryGroup,
  plannerWeekEntryGroup
} from "./planner/planner-navigation-controller";
import { PlannerMobileDayNavigation } from "./planner/planner-mobile-day-navigation";
import { PlannerMobileQuickLinks } from "./planner/planner-mobile-quick-links";
import { usePlannerQuickLinkOptions } from "./planner/planner-quick-link-options";
import {
  PlannerShellControls,
  type PlannerNavigationRange
} from "./planner/planner-shell-controls";
import { PlannerVirtualItem } from "./planner/planner-virtual-item";
import { usePlannerCatalog } from "./planner/use-planner-catalog";
import { usePlannerSession } from "./planner/use-planner-session";
import { usePlannerStore } from "./planner/use-planner-store";
import { usePlannerPreferences } from "./planner/use-planner-preferences";
import { TaskThumbnailCacheProvider } from "./task-card";

import {
  type TaskGroups,
  type PlannerMode,
  type TaskDragDimension,
  type PlannerRangeRequest,
  type PlannerRangePagination,
  type PlannerRangePageRequest,
  type PlannerBackgroundFocusSnapshot,
  type TaskDragData,
  type TimelineDropData,
  type TaskOrganizationList,
  type PlannerPanOrigin,
  type InsertionTarget,
  type DropZoneProps,
  type TaskCardInsertionTargetsProps,
  type TimelineDropSlotProps,
  type SortableTaskProps,
  taskContextLabelGroups,
  minutesInTimeZone,
  completedAtMinutesForPlannedDate,
  PLANNER_RECYCLE_DAYS,
  PLANNER_SCROLL_EDGE_PX,
  PLANNER_LEADING_DATE_PROBE_PX,
  BULK_PRIORITY_OPTIONS,
  PLANNER_PAN_DISTANCE_PX,
  PLANNER_NOTIFICATION_IDS,
  SORTABLE_TASK_PLUGINS,
  TASK_DRAG_INTERACTIVE_SELECTOR,
  PLANNER_SELECTION_EXCLUDED_SELECTOR,
  PLANNER_PAN_EXCLUDED_SELECTOR,
  PLANNER_TABBABLE_SELECTOR,
  isVisibleTabStop,
  plannerAlignmentAnchorLeft,
  leadingPlannerAlignmentGroup,
  plannerGroupIsHiddenLeft,
  leadingVisiblePlannerDay,
  plannerDayEntryTarget,
  focusLeadingVisiblePlannerDay,
  pointerTargetsNativeScrollbar,
  leftRailCollisionDetector,
  planningInsertionCollisionDetector,
  plannerRangeKey,
  capturePlannerBackgroundFocus,
  restorePlannerBackgroundFocus,
  formatAccessibleDate,
  taskCardProjection,
  dayTimeBreakdownItemProjection,
  plannedRepeatTimeBreakdownItem,
  restoreFocusAfterPendingAction,
  restoreFocusAfterNotificationDismissal,
  taskGroupLabel,
  createTaskDayOptions,
  createTaskId,
  isEditableOrOverlayTarget,
  taskDragDimension,
  taskViewId,
  taskDragType,
  acceptedTaskDragTypes,
  taskDragData,
  timelineDropData,
  taskDragDimensionForOperation,
  insertionTarget,
  dragInsertionTarget,
  moveTaskGroups,
  placeTaskBlockInGroup,
  moveTaskGroupBlock,
  findTask,
  findTaskGroup,
  addEmptyDateGroups,
  addDates,
  removeDates,
  toReorderLists,
  normalizeMovedGroups,
  visiblePlannerTaskPlacement,
  placeTaskInGroup,
  toOptimisticTaskUpdate,
  readJson,
  fetchPlannerRange,
  fetchCompletedBraindumpTasks,
  postTask,
  groupTasksAsChecklist,
  splitTaskDuration,
  patchTask,
  patchTimelineStart,
  patchCompletedTimeline,
  changeTaskTrashState,
  reorderTaskLists,
  reorderTaskOrganization,
  DropZone,
  PlanningTaskRow,
  TaskCardInsertionTargets,
  TimelineDropSlot,
  TimelineDropTargets,
  SortableTask
} from "./planner/planner-runtime";

type DailyPlanningSessionState = {
  localDate: string;
  currentStep: DailyPlanningStep;
  completedAt: string | null;
  version: number;
};

/**
 * Planner reads label catalogs but never mutates their icons, so it only needs the URL the
 * server's stored-icon flag implies. The label version keys the URL so a replaced image is
 * never served from cache.
 */
function withLabelCustomIcon<
  TLabel extends { id: string; version: number; hasCustomIcon?: boolean }
>(label: TLabel): TLabel & { customIconUrl: string | null } {
  return { ...label, customIconUrl: resolveLabelCustomIconUrl(label) };
}

export function PlannerClient({
  initialTasks,
  aiTaskSuggestionsEnabled = false,
  automaticDurationEnabled = true,
  calendarEventsEnabled = false,
  workSourcesEnabled = false,
  linearWorkSourcesEnabled = false,
  azureDevOpsWorkSourcesEnabled = false,
  azureDevOpsTaskSourcesEnabled = false,
  initialNextCursor = null,
  initialStartDate,
  initialToday,
  initialSelectedDate,
  initialWeeklyReview = null,
  initialPlannerQuickLinks = null,
  appearance,
  offlineAccessEndsAt,
  syncScopeToken,
  entitlement,
  user,
  mode = "mock",
  previewMutationFailures = false,
  offlineEnabled,
  offlineRestore = false,
  initialMobileView = "planner",
  mutations,
  persistenceKey
}: PlannerClientProps) {
  const router = useRouter();
  const productShell = useAuthenticatedProductShell();
  const {
    braindumpCollapsed,
    focusBraindumpToggle,
    initializeMobilePlannerView,
    mobilePlannerView: mobileView,
    setBraindumpCollapsed,
    setMobileNavigationHidden,
    setMobilePlannerView: setMobileView
  } = productShell;
  const initialMobileViewRef = useRef(initialMobileView);
  const mobileViewInitializedRef = useRef(false);
  const { appearance: runtimeAppearance, phase: appearancePhase } = useThemeRuntime();
  const [currentLocalMinutes, setCurrentLocalMinutes] = useState(() =>
    minutesInTimeZone(user.timeZone)
  );
  useEffect(() => {
    const updateCurrentMinutes = () => setCurrentLocalMinutes(minutesInTimeZone(user.timeZone));
    updateCurrentMinutes();
    const intervalId = window.setInterval(updateCurrentMinutes, 60_000);
    return () => window.clearInterval(intervalId);
  }, [user.timeZone]);
  const completionCelebrationEnabled = useCompletionCelebrationPreference();
  const [completionCelebration, setCompletionCelebration] = useState<{
    burst: number;
    origin?: TaskCompletionOrigin;
  }>({ burst: 0 });
  const plannerAppearance = runtimeAppearance;
  const usesLiveMutationTransport = mode === "live" || previewMutationFailures;
  const usesReplica = (offlineEnabled ?? mode === "live") && !mutations;
  const usesLocalPersistence = mode === "mock" && !mutations && !usesReplica;
  const initialWeekStart = useMemo(() => getPlannerWeekStart(initialStartDate), [initialStartDate]);
  const initialDates = useMemo(
    () => getPlannerDates(initialWeekStart, PLANNER_WINDOW_DAYS),
    [initialWeekStart]
  );
  const [startDate, setStartDate] = useState(initialWeekStart);
  const restoredSelectedDate =
    initialSelectedDate && initialDates.includes(initialSelectedDate) ? initialSelectedDate : null;
  const [selectedDate, setSelectedDate] = useState(
    () =>
      restoredSelectedDate ??
      (initialDates.includes(initialToday) ? initialToday : initialWeekStart)
  );
  const selectedDateRef = useRef(selectedDate);
  const plannerDateHistoryInitializedRef = useRef(false);
  const plannerDateHistoryRestoreRef = useRef(false);
  const plannerDateHistoryWrittenRef = useRef<string | null>(null);
  const [showWeeklyBacklog, setShowWeeklyBacklog] = useState(false);
  const [expandedDesktopBacklogWeeks, setExpandedDesktopBacklogWeeks] = useState<Set<string>>(
    () =>
      new Set(
        initialToday === getPlannerWeekStart(initialToday) &&
          initialTasks.some((task) => task.backlogWeekStart === initialToday)
          ? [initialToday]
          : []
      )
  );
  const mondayBacklogDefaultResolvedRef = useRef(
    initialToday !== getPlannerWeekStart(initialToday)
  );
  const [plannerMode, setPlannerMode] = useState<PlannerMode>("tasks");
  const [plannerQuickLinkFilter, setPlannerQuickLinkFilter] =
    useState<PlannerQuickLinkTaskFilterId | null>(null);
  const [plannerQuickLinkDisplayEmptyDays, setPlannerQuickLinkDisplayEmptyDays] = useState(true);
  const plannerQuickLinks = usePlannerQuickLinksPreference({
    configurationEnabled: !offlineRestore,
    initialAccountState: initialPlannerQuickLinks,
    mode,
    ownerId: user.id ?? user.email
  });
  const [timelinePanelOpen, setTimelinePanelOpen] = useState(false);
  const [timelinePendingTaskIds, setTimelinePendingTaskIds] = useState<Set<string>>(new Set());
  const [plannedRepeatPendingKeys, setPlannedRepeatPendingKeys] = useState<Set<string>>(new Set());
  const [plannedRepeatVisibilityOverrides, setPlannedRepeatVisibilityOverrides] = useState<
    Map<
      string,
      {
        visible: boolean;
        preview: PlannedRepeatPreview;
        sourceRecurrenceStatus: PlannerTask["recurrenceStatus"];
      }
    >
  >(() => new Map());
  const dates = useMemo(() => getPlannerDates(startDate, PLANNER_WINDOW_DAYS), [startDate]);
  const mobileDates = useMemo(() => getPlannerWeekDates(selectedDate), [selectedDate]);
  const visibleRangeKey = plannerRangeKey(startDate, PLANNER_WINDOW_DAYS);
  const backlogGroup = weeklyBacklogGroup(startDate);
  const dateKey = dates.join(",");
  const dateLabels = useMemo(
    () => Object.fromEntries(dates.map((date) => [date, formatAccessibleDate(date)])),
    [dates]
  );
  const {
    beginMutation,
    canonicalTaskSinkRef,
    confirmMutation,
    dragGroupsRef,
    dragSnapshotRef,
    enqueueMutationRef,
    failMutation,
    groups,
    groupsRef,
    keyboardDragActive,
    materializedGroups,
    mutationRevisionRef,
    mutationState,
    resolveTaskId,
    resolvedTaskIds,
    resolvedTaskIdsRef,
    setDragGroups,
    setKeyboardDragActive,
    setMutationState,
    setResolvedTaskIds
  } = usePlannerStore(initialTasks, initialDates);
  const durationProgressTasks = useMemo(() => Object.values(groups).flat(), [groups]);
  const automaticDurationProgress = useAutomaticDurationProgress(durationProgressTasks);
  const quickAddTriggerRef = useRef<HTMLButtonElement>(null);
  const [weeklyReviewOpen, setWeeklyReviewOpen] = useState(initialWeeklyReview !== null);
  const [weeklyReviewSaving, setWeeklyReviewSaving] = useState(false);
  const [weeklyReviewCompletionError, setWeeklyReviewCompletionError] = useState<string | null>(
    null
  );
  const inspectedTaskRef = useRef<PlannerTask | null>(null);
  const linearCaptureInspectorReturnFocusRef = useRef<(() => boolean) | null>(null);
  const inspectedTaskFocusTargetRef = useRef<"card" | "timeline">("card");
  const [inspectedTask, setInspectedTaskValue] = useState<PlannerTask | null>(null);
  const [inspectedTaskViewGroup, setInspectedTaskViewGroup] = useState<string | null>(null);
  const desktopFinePointer = useDesktopFinePointer();
  const {
    activateTaskSelection,
    clearSelection: clearTaskSelection,
    selectedTaskIds,
    selectionAnchorRef,
    selectionScopeRef: plannerSelectionScopeRef,
    selectTaskForContextMenu,
    setSelectedTaskIds
  } = useTaskClientSelection();
  const [groupingTasks, setGroupingTasks] = useState<PlannerTask[]>([]);
  const [groupingDialogOpen, setGroupingDialogOpen] = useState(false);
  const [groupingSaving, setGroupingSaving] = useState(false);
  const [groupingError, setGroupingError] = useState<string | null>(null);
  const [isNarrowViewport, setIsNarrowViewport] = useState(false);
  const [, setDeletingTask] = useState(false);
  /** The task an Undo is restoring from Trash, while one runs (ADR 0055, "Task restore"). */
  const restoringTrashRef = useRef<PlannerTask | null>(null);
  /** The planner-wide lock used while placement is ordered by the server. */
  const placementPendingRef = useRef(false);
  const [placementPending, setPlacementPending] = useState(false);
  /** Tasks whose replica placement is still committing; only these cards wait (LF-24). */
  const placementTaskIdsRef = useRef(new Set<string>());
  const [placementTaskIds, setPlacementTaskIds] = useState<ReadonlySet<string>>(() => new Set());
  const [sortingDay, setSortingDay] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Clears `message` if it is still the notice shown. */
  const withdrawNotice = useCallback(
    (message: string) => setNotice((current) => (current === message ? null : current)),
    []
  );
  const [dragAnnouncement, setDragAnnouncement] = useState("");
  const [actionAnnouncement, setActionAnnouncement] = useState("");
  const {
    failedDates,
    loadMoreStatusRef,
    loadMoreVisiblePlannerRange,
    loadVisiblePlannerRange,
    loadedDates,
    loadedDatesRef,
    loadingDates,
    markDatesFailed,
    markDatesLoaded,
    markDatesLoading,
    rangePagination,
    requestPlannerRevalidation,
    requestPlannerRevalidationRef
  } = usePlannerRange({
    dateKey,
    dates,
    initialDates,
    initialNextCursor,
    initialWeekStart,
    mode,
    mutationRevisionRef,
    offlineRestore,
    placementPending: placementPending || placementTaskIds.size > 0,
    pendingMutationCount: mutationState.pending.length,
    setActionAnnouncement,
    setMutationState,
    setNotice,
    startDate,
    usesReplica,
    visibleRangeKey
  });
  const plannerRangePlacementBlocked = plannerRangePlacementIsBlocked({
    live: mode === "live",
    usesReplica,
    offlineRestore,
    visibleRangeKey,
    paginationRangeKey: rangePagination.key,
    nextCursor: rangePagination.nextCursor,
    loading: rangePagination.loading
  });
  const placementControlsDisabled = placementPending || plannerRangePlacementBlocked;
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset transient history whenever the authenticated owner or session changes.
  const syncActivity = useMemo(() => new SyncActivityTracker(), [user.id, syncScopeToken]);
  const {
    calendarEventPurgeRevision,
    localRestoreError,
    localSaveError,
    offlineLeaseExpired,
    quickAddReplica,
    replicaAccessExpired,
    replicaOwnerId,
    replicaRef,
    replicaSnapshot,
    replicaStartupReady,
    retryReplica,
    signOutInProgressRef,
    storageReady,
    syncReplica
  } = usePlannerSession({
    dates,
    entitlement,
    initialDates,
    initialTasks,
    materializedGroups,
    mode,
    offlineAccessEndsAt,
    offlineRestore,
    persistenceKey,
    setMutationState,
    syncScopeToken,
    syncActivity,
    user,
    usesLocalPersistence,
    usesReplica
  });
  // ADR 0055, Track B step B6: capacity, working hours, and increment read from the replica,
  // which may answer once its start settles. Planner waits for it at most a second.
  const projectedPlannerPreferences = useProjectedPlannerPreferences(
    mode === "live" && usesReplica ? quickAddReplica : null,
    replicaSnapshot ?? null,
    replicaStartupReady
  );
  const { dailyCapacityMinutes, planningIncrementMinutes, workingHours } = usePlannerPreferences({
    mode,
    onLoadError: setNotice,
    onLoadErrorWithdrawn: withdrawNotice,
    plannerMode,
    timelinePanelOpen,
    projected: projectedPlannerPreferences
  });
  /**
   * Writes canonical results of online endpoints into the replica, the only read model
   * (LF-37). A result is written when the replica lacks the task or holds an older version of
   * it; a local command's own result already is the replica's state and is skipped.
   */
  const persistCanonicalTasks = useCallback(
    async (tasks: readonly PlannerTask[]): Promise<void> => {
      const replica = replicaRef.current;
      if (!usesReplica || !replica) return;
      const newer = tasks.filter((task) => {
        const current = replica.getTask(task.id);
        return !current || (task.version ?? 0) > (current.version ?? 0);
      });
      if (newer.length > 0) await replica.applyCanonicalTasks(newer);
    },
    [replicaRef, usesReplica]
  );
  useEffect(() => {
    canonicalTaskSinkRef.current = usesReplica ? persistCanonicalTasks : null;
    return () => {
      canonicalTaskSinkRef.current = null;
    };
  }, [canonicalTaskSinkRef, persistCanonicalTasks, usesReplica]);
  const {
    calendarEventPendingIds,
    calendarEventsByDate,
    calendarEventsStatusByDate,
    focusCalendarEvent,
    refreshCalendarEvents: requestCalendarEventsRefresh,
    setCalendarEventDisposition,
    setCalendarEventPending
  } = usePlannerCalendar({
    calendarEventsEnabled,
    dates,
    offlineRestore,
    purgeRevision: calendarEventPurgeRevision,
    replicaRef,
    startDate,
    storageReady,
    timeZone: user.timeZone,
    usesReplica,
    syncActivity
  });
  const [syncReviewOpen, setSyncReviewOpen] = useState(false);
  const [syncReviewCatalog, setSyncReviewCatalog] = useState<ConflictReferenceCatalog | null>(null);
  const syncConflictKey =
    replicaSnapshot?.conflicts.map(({ mutationId }) => mutationId).join(" ") ?? "";
  // The Lists and labels this device last read, so the review can tell a List or label archived
  // on another device apart from a stale one (ADR 0055), and the Lists and labels it shows, so a
  // List or label change offers Retry only where it can be rebuilt. Reread whenever a conflict
  // arrives.
  useEffect(() => {
    if (!syncReviewOpen || syncConflictKey === "") return;
    let cancelled = false;
    const replica = replicaRef.current;
    void Promise.all([
      (replica?.loadTaskMetadataCatalog() ?? Promise.resolve(null)).catch(() => null),
      (replica?.readProjectedEntities("list") ?? Promise.resolve(null)).catch(() => null),
      (replica?.readProjectedEntities("label") ?? Promise.resolve(null)).catch(() => null),
      (replica?.readProjectedEntities("saved-view") ?? Promise.resolve(null)).catch(() => null)
    ]).then(([catalog, lists, labels, savedViews]) => {
      if (!cancelled) {
        setSyncReviewCatalog(conflictReferenceCatalog(catalog, lists, labels, savedViews));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [replicaRef, syncConflictKey, syncReviewOpen]);
  // ADR 0056: the device's copy of each file in Review, for Save file and Upload again.
  const syncReviewFiles = useAttachmentReview(replicaRef, {
    open: syncReviewOpen,
    conflicts: replicaSnapshot?.conflicts ?? []
  });
  // Where a task is on this device, so a group's Review says where Group again puts the
  // checklist, or why it cannot (ADR 0034, 2026-11-08 amendment).
  const syncReviewTask = useCallback(
    (taskId: string) => {
      const task = replicaRef.current?.getTask(taskId);
      return task
        ? {
            listId: task.listId ?? null,
            plannedDate: task.plannedDate,
            backlogWeekStart: task.backlogWeekStart
          }
        : undefined;
    },
    [replicaRef]
  );
  const [signOutRecoveryOpen, setSignOutRecoveryOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [mobileQuickLinksOpen, setMobileQuickLinksOpen] = useState(false);
  const [quickAddFollowUps, setQuickAddFollowUps] = useState<QuickAddFollowUp[]>([]);
  const [quickAddLists, setQuickAddLists] = useState<TaskOrganizationList[]>(() =>
    mode === "mock"
      ? [
          {
            id: "demo-planning",
            name: "Planning",
            icon: "briefcase",
            version: 1
          }
        ]
      : []
  );
  const availableQuickAddListIds = useMemo(
    () => new Set(quickAddLists.map(({ id }) => id)),
    [quickAddLists]
  );
  // A capture's Retry runs after later renders, so it reads the Lists from here.
  const quickAddListsRef = useRef(quickAddLists);
  useEffect(() => {
    quickAddListsRef.current = quickAddLists;
  }, [quickAddLists]);
  const plannerQuickLinkOptions = usePlannerQuickLinkOptions(false, quickAddLists);
  const activePlannerQuickLinkOption = useMemo(
    () => plannerQuickLinkOptions.find((option) => option.id === plannerQuickLinkFilter) ?? null,
    [plannerQuickLinkFilter, plannerQuickLinkOptions]
  );
  const [listOrderAvailable, setListOrderAvailable] = useState(mode === "mock");
  const [quickAddLabels, setQuickAddLabels] = useState<TaskLabelOption[]>([]);
  const [listScopedLabels, setListScopedLabels] = useState<TaskLabelOption[]>([]);
  const allTaskLabels = useMemo(
    () => [...quickAddLabels, ...listScopedLabels],
    [listScopedLabels, quickAddLabels]
  );
  const allTaskLabelsById = useMemo(
    () => new Map(allTaskLabels.map((label) => [label.id, label])),
    [allTaskLabels]
  );
  const quickAddLabelsById = useMemo(
    () => new Map(quickAddLabels.map((label) => [label.id, label])),
    [quickAddLabels]
  );
  const [labelRefreshRevision, setLabelRefreshRevision] = useState(0);
  const [quickAddLabelsLoading, setQuickAddLabelsLoading] = useState(mode === "live");
  const [offlineDeleteUndo, setOfflineDeleteUndo] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [signOutWarningOpen, setSignOutWarningOpen] = useState(false);
  const plannerScrollRef = useRef<HTMLDivElement>(null);
  const plannerScrollLeftRef = useRef(0);
  const plannerPanOriginRef = useRef<PlannerPanOrigin | null>(null);
  const [plannerPanning, setPlannerPanning] = useState(false);
  const mobileDayStripRef = useRef<HTMLDivElement>(null);
  const mobileQuickLinksTriggerRef = useRef<HTMLButtonElement>(null);
  const timelinePanelToggleRef = useRef<HTMLButtonElement>(null);
  const syncTriggerRef = useRef<HTMLButtonElement>(null);
  const planDoneButtonRef = useRef<HTMLButtonElement>(null);
  const [completedBraindumpStatus, setCompletedBraindumpStatus] =
    useState<BraindumpCompletedStatus>(() =>
      mode === "mock" || offlineRestore ? "loaded" : "idle"
    );
  const completedBraindumpLoadRef = useRef<Promise<void> | null>(null);
  const scrollTargetWeekRef = useRef<string | null>(initialWeekStart);
  const scrollTargetTodayRef = useRef(
    restoredSelectedDate == null && initialWeekStart === getPlannerWeekStart(initialToday)
  );
  const scrollTargetDateRef = useRef<string | null>(restoredSelectedDate);
  const scrollRecycleRef = useRef<{ left: number } | null>(null);
  const scrollRecycleLockedRef = useRef(false);
  const programmaticAlignGroupRef = useRef<string | null>(null);

  const resolveWeekEntryGroup = useCallback(
    (weekStart: string) => plannerWeekEntryGroup(groupsRef.current, weekStart),
    [groupsRef]
  );
  const resolveTodayEntryGroup = useCallback(
    (currentToday: string) => plannerTodayEntryGroup(groupsRef.current, currentToday),
    [groupsRef]
  );

  const alignPlannerGroup = useCallback((group: string) => {
    const container = plannerScrollRef.current;
    const target = container?.querySelector<HTMLElement>(
      `[data-planner-alignment-group="${group}"], [data-task-group="${group}"]`
    );
    if (!container || !target) return;

    programmaticAlignGroupRef.current = group;
    const anchorLeft = plannerAlignmentAnchorLeft(container);
    container.scrollLeft += target.getBoundingClientRect().left - anchorLeft;
    plannerScrollLeftRef.current = container.scrollLeft;
  }, []);

  const syncPlannerDateToScroll = useCallback(() => {
    const container = plannerScrollRef.current;
    if (!container) return null;

    const containerRect = container.getBoundingClientRect();
    const pinnedRail = container.querySelector<HTMLElement>("[data-planner-left-rail]");
    const railRect = pinnedRail?.getBoundingClientRect();
    const anchorLeft = railRect ? railRect.right + 12 : containerRect.left;
    const probeLeft = Math.min(containerRect.right - 1, anchorLeft + PLANNER_LEADING_DATE_PROBE_PX);
    const leadingDate = dates.find((date) => {
      const day = container.querySelector<HTMLElement>(`[data-task-group="${date}"]`);
      if (!day) return false;
      const dayRect = day.getBoundingClientRect();
      return dayRect.right > probeLeft;
    });

    if (leadingDate && leadingDate !== selectedDateRef.current) {
      selectedDateRef.current = leadingDate;
      setSelectedDate(leadingDate);
      setShowWeeklyBacklog(false);
    }
    return leadingDate ?? null;
  }, [dates]);

  const alignMobilePlannerDate = useCallback((date: string) => {
    const container = mobileDayStripRef.current;
    const target = container?.querySelector<HTMLElement>(`[data-mobile-planner-date="${date}"]`);
    if (!container || !target) return;

    const containerRect = container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const targetLeft = targetRect.left - containerRect.left + container.scrollLeft;
    const centeredLeft = targetLeft - (container.clientWidth - targetRect.width) / 2;
    const maximumLeft = Math.max(0, container.scrollWidth - container.clientWidth);
    container.scrollLeft = Math.min(maximumLeft, Math.max(0, centeredLeft));
  }, []);

  const today = initialToday;

  useEffect(() => {
    if (!plannerQuickLinkFilter) return;
    const activeItem = plannerQuickLinks.items.find((item) => item.id === plannerQuickLinkFilter);
    if (activeItem) setPlannerQuickLinkDisplayEmptyDays(activeItem.displayEmptyDays);
  }, [plannerQuickLinkFilter, plannerQuickLinks.items]);

  useEffect(() => {
    if (!plannerDateHistoryInitializedRef.current) {
      plannerDateHistoryInitializedRef.current = true;
      plannerDateHistoryWrittenRef.current = selectedDate;
      const directDate = plannerDateFromUrl(window.location.href, "");
      if (directDate && !isPlannerDateHistoryEntry(window.history.state)) {
        window.history.replaceState(
          withPlannerDateHistoryState(window.history.state),
          "",
          window.location.href
        );
      }
      return;
    }
    if (plannerDateHistoryRestoreRef.current) {
      plannerDateHistoryRestoreRef.current = false;
      plannerDateHistoryWrittenRef.current = selectedDate;
      return;
    }
    // A repeated render must not spend a history entry on a day the URL already carries.
    if (plannerDateHistoryWrittenRef.current === selectedDate) return;
    // Task details own the current entry, so the planner day belongs to the one beneath it.
    if (taskInspectorUrlHasTask(window.location.href)) return;

    plannerDateHistoryWrittenRef.current = selectedDate;
    const update = plannerDateHistoryUpdate({
      href: window.location.href,
      state: window.history.state,
      selectedDate,
      today
    });
    if (update.mode === "push") window.history.pushState(update.state, "", update.url);
    else window.history.replaceState(update.state, "", update.url);
  }, [selectedDate, today]);

  useEffect(() => {
    function restorePlannerDateFromHistory() {
      const restoredDate = plannerDateFromUrl(window.location.href, "");
      const nextDate = restoredDate || today;
      // Closing task details pops an entry that carries the same day, which must
      // leave the visible range and scroll position untouched.
      if (nextDate === selectedDateRef.current) return;

      const nextStartDate = getPlannerWeekStart(nextDate);
      plannerDateHistoryRestoreRef.current = true;
      selectedDateRef.current = nextDate;
      setSelectedDate(nextDate);
      scrollTargetTodayRef.current = false;
      scrollTargetWeekRef.current = nextStartDate;
      scrollTargetDateRef.current = restoredDate || null;
      setStartDate(nextStartDate);
      setShowWeeklyBacklog(false);
      setMobileView("planner");
      if (window.matchMedia("(max-width: 767px)").matches) return;

      scrollRecycleLockedRef.current = true;
      requestAnimationFrame(() => {
        if (scrollTargetWeekRef.current === nextStartDate) {
          scrollTargetWeekRef.current = null;
          scrollTargetDateRef.current = null;
          alignPlannerGroup(
            restoredDate ||
              (nextDate === today
                ? resolveTodayEntryGroup(today)
                : resolveWeekEntryGroup(nextStartDate))
          );
        }
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            scrollRecycleLockedRef.current = false;
          });
        });
      });
    }

    window.addEventListener("popstate", restorePlannerDateFromHistory);
    return () => window.removeEventListener("popstate", restorePlannerDateFromHistory);
  }, [alignPlannerGroup, resolveTodayEntryGroup, resolveWeekEntryGroup, setMobileView, today]);

  const replicaReadOnly = replicaSnapshot?.entitlement?.canWrite === false;
  /** Whether grouping saves on this device; `replicaSnapshot` re-renders when that changes. */
  const groupingSavesLocally =
    usesReplica &&
    replicaSnapshot !== null &&
    groupSavesLocally({ replica: { getSnapshot: () => replicaSnapshot } });
  /** Whether capture keeps files on this device until they upload (ADR 0056). */
  const captureSavesFiles =
    usesReplica &&
    replicaSnapshot !== null &&
    attachmentsSaveLocally({ getSnapshot: () => replicaSnapshot });
  /** Files still on this device, counted apart in the offline notice and sign-out (ADR 0056). */
  const replicaFileCounts = unsyncedFileCounts(replicaSnapshot);
  const readOnly =
    !entitlement.canWrite ||
    replicaReadOnly ||
    replicaAccessExpired ||
    offlineLeaseExpired ||
    (usesReplica && !storageReady);
  const offlineCaptureEnabled = usesReplica;
  const selectedDateLoaded = usesReplica
    ? storageReady
    : mode !== "live" || loadedDates.has(selectedDate);
  const backlogLoaded = usesReplica ? storageReady : mode !== "live" || loadedDates.has(startDate);
  const selectedPlannerGroup = showWeeklyBacklog ? backlogGroup : selectedDate;
  const selectedPlannerGroupLoaded = showWeeklyBacklog ? backlogLoaded : selectedDateLoaded;
  const instructionsId = "uredan-planner-drag-instructions";
  const taskDayOptions = useMemo(() => createTaskDayOptions(dates, today), [dates, today]);
  const availableWorkPlanningOptions = useMemo(
    () => createAvailableWorkPlanningOptions(today),
    [today]
  );
  const quickAddPlanningOptions = useMemo(
    () =>
      taskDayOptions.map((option) =>
        option.value === null ? { ...option, label: "No planned day" } : option
      ),
    [taskDayOptions]
  );
  const quickAddDueOptions = useMemo(() => createDueDateOptions(today), [today]);
  const listsById = useMemo(
    () => new Map(quickAddLists.map((list) => [list.id, list])),
    [quickAddLists]
  );
  const activeInspectedTask = useMemo(
    () =>
      inspectedTask ? resolvePlannerTaskReference(groups, inspectedTask, resolvedTaskIds) : null,
    [groups, inspectedTask, resolvedTaskIds]
  );
  const activeInspectedTaskId = activeInspectedTask?.id;
  const mergeSyncedOfflineTask = useCallback(
    (task: PlannerTask) => {
      mutationRevisionRef.current += 1;
      setMutationState((current) => ({
        ...current,
        authoritative: applyPlannerChange(current.authoritative, {
          kind: "create",
          task
        })
      }));
      void persistCanonicalTasks([task]).catch(() => undefined);
      setActionAnnouncement(`Synced ${task.title} from this device.`);
    },
    [mutationRevisionRef, persistCanonicalTasks, setMutationState]
  );
  const availableWorkDestinations = useMemo(
    () => [
      { id: "braindump", label: "Braindump", destination: { kind: "braindump" as const } },
      ...dates.map((date) => ({
        id: `date:${date}`,
        label: date === today ? "Today" : format(parseISO(date), "EEE, MMM d"),
        destination: { kind: "planner_date" as const, plannedDate: date }
      })),
      {
        id: `backlog:${startDate}`,
        label: "This week's Backlog",
        destination: { kind: "weekly_backlog" as const, backlogWeekStart: startDate }
      }
    ],
    [dates, startDate, today]
  );
  const availableWorkDefaultDestination = useMemo(
    () => plannerDateAvailableWorkDestination(selectedDate),
    [selectedDate]
  );
  const availableWorkDefaultDestinationLabel =
    selectedDate === today ? "Today" : format(parseISO(selectedDate), "EEE, MMM d");
  const availableWork = useAvailableWork({
    enabled: workSourcesEnabled && mode === "live" && !offlineRestore,
    seenStateIdentity: user.id ?? null,
    defaultDestination: availableWorkDefaultDestination,
    destinations: availableWorkDestinations,
    onTaskCreated: async (taskId) => {
      const task = await loadTaskSystemTask(taskId);
      mutationRevisionRef.current += 1;
      setMutationState((current) => ({
        ...current,
        authoritative: applyPlannerChange(current.authoritative, { kind: "create", task })
      }));
      await persistCanonicalTasks([task]).catch(() => undefined);
      setActionAnnouncement(`Added ${task.title} from GitHub.`);
    }
  });
  const pendingGithubUnlinksRef = useRef(new Map<string, ScheduledGithubExternalSourceUnlink>());
  const linearCaptureFeedback = useLinearCaptureFeedback({
    host: "planner",
    enabled:
      (linearWorkSourcesEnabled || azureDevOpsWorkSourcesEnabled) &&
      mode === "live" &&
      !offlineRestore,
    ownerId: user.id ?? null,
    onTaskLoaded: (task) => {
      mutationRevisionRef.current += 1;
      setMutationState((current) => ({
        ...current,
        authoritative: applyPlannerChange(current.authoritative, { kind: "create", task })
      }));
      void persistCanonicalTasks([task]).catch(() => undefined);
    },
    onOpenTask: (task, restoreFocus) => {
      openInspectTask(task);
      linearCaptureInspectorReturnFocusRef.current = restoreFocus;
    },
    onViewTrash: () => router.push("/tasks/trash"),
    announce: setActionAnnouncement
  });
  const linearAvailableWork = useLinearAvailableWork({
    enabled: linearWorkSourcesEnabled && mode === "live" && !offlineRestore,
    ownerId: user.id ?? null,
    defaultDestination: availableWorkDefaultDestination,
    destinations: availableWorkDestinations,
    onCaptureResult: linearCaptureFeedback
  });
  const azureDevOpsAvailableWork = useAzureDevOpsAvailableWork({
    enabled: azureDevOpsWorkSourcesEnabled && mode === "live" && !offlineRestore,
    ownerId: user.id ?? null,
    defaultDestination: availableWorkDefaultDestination,
    destinations: availableWorkDestinations,
    onCaptureResult: linearCaptureFeedback
  });
  useTaskSourceUnlinkRevalidation({
    mode,
    ownerId: user.id ?? null,
    onConfirmed: async (taskId, linkId) => {
      linearAvailableWork.releaseCapturedLink(taskId, linkId);
      azureDevOpsAvailableWork.releaseCapturedLink(taskId, linkId);
      mutationRevisionRef.current += 1;
      if (usesReplica) await syncReplica();
      else requestPlannerRevalidation();
    }
  });
  const [workRailMode, setWorkRailMode] = useState<
    "braindump" | "github" | "linear" | "azure_devops"
  >("braindump");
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
  const workSourceFocus = useWorkSourceRailFocus("planner", activeWorkRailMode);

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

  // Reads the latest items and `createTask` when an item is dropped. Both change with
  // `availableWork`, which is a new object on every render, so the listeners below must not
  // depend on it.
  const onAvailableWorkDrop = useEffectEvent((event: DragEvent) => {
    const itemId = event.dataTransfer?.getData(AVAILABLE_WORK_DRAG_TYPE);
    const target = event.target instanceof Element ? event.target : null;
    const groupElement = target?.closest<HTMLElement>("[data-task-group]");
    const item = availableWork.items.find((candidate) => candidate.id === itemId);
    const group = groupElement?.dataset.taskGroup;
    if (!item || !group) return;
    event.preventDefault();
    const placement = placementForGroup(group);
    const row = target?.closest<HTMLElement>('[data-slot="planner-task-row"]');
    const rows = row
      ? Array.from(groupElement.querySelectorAll<HTMLElement>('[data-slot="planner-task-row"]'))
      : [];
    const rowIndex = row ? rows.indexOf(row) : -1;
    const beforeTaskId = rowIndex >= 0 ? groupsRef.current[group]?.[rowIndex]?.id : undefined;
    const destination = placement.plannedDate
      ? { kind: "planner_date" as const, plannedDate: placement.plannedDate, beforeTaskId }
      : placement.backlogWeekStart
        ? {
            kind: "weekly_backlog" as const,
            backlogWeekStart: placement.backlogWeekStart,
            beforeTaskId
          }
        : { kind: "braindump" as const, beforeTaskId };
    void availableWork.createTask(item, destination);
  });
  useEffect(() => {
    if (!workSourcesEnabled || readOnly) return;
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
  }, [readOnly, workSourcesEnabled]);
  const offlineQuickAdd = useOfflineQuickAdd({
    replica: quickAddReplica,
    authenticatedOnlineBefore: offlineCaptureEnabled,
    canWrite: offlineCaptureEnabled && entitlement.canWrite,
    // The shell behaves as offline even while the browser reports online.
    forceOffline: offlineRestore,
    onSyncedTask: mergeSyncedOfflineTask
  });
  const quickAddOffline = (mode === "live" || offlineCaptureEnabled) && !offlineQuickAdd.online;
  // The Status pickers' offline state comes from the check `setTaskStatus` makes, so a picker is
  // never disabled only because the device is offline (ADR 0032, 2026-11-08 amendment).
  const statusWorkflows = useCachedStatusWorkflows(
    mode === "live" && usesReplica ? quickAddReplica : null,
    replicaSnapshot ?? null
  );
  // ADR 0055, Track B step B7: while List and label edits save on this device, the pickers show
  // the replica's Lists and labels over the server reads below, as the Tasks sidebar does.
  const plannerCatalog = usePlannerCatalog({
    replica: mode === "live" && usesReplica ? quickAddReplica : null,
    snapshot: replicaSnapshot ?? null,
    online: offlineQuickAdd.online,
    offlineShell: offlineRestore,
    lists: quickAddLists,
    setLists: setQuickAddLists,
    globalLabels: quickAddLabels,
    setGlobalLabels: setQuickAddLabels,
    listLabels: listScopedLabels,
    setListLabels: setListScopedLabels
  });
  const {
    labelsShown: catalogLabelsShown,
    listsShown: catalogListsShown,
    queuedListIds
  } = plannerCatalog;
  useEffect(() => {
    if (catalogListsShown) setListOrderAvailable(true);
  }, [catalogListsShown]);
  useEffect(() => {
    if (catalogLabelsShown) setQuickAddLabelsLoading(false);
  }, [catalogLabelsShown]);
  function statusChoiceNeedsConnectionFor(task: PlannerTask): boolean {
    if (mode !== "live") return false;
    return usesReplica && replicaSnapshot
      ? statusChoiceNeedsConnection(
          { replica: quickAddReplica, online: offlineQuickAdd.online },
          task,
          statusWorkflows
        )
      : quickAddOffline;
  }
  // The Labels pickers disable a List's labels only when `assignTaskListLabels` would need a
  // connection (ADR 0026, 2026-11-08 amendment).
  const labelCacheServed = useLabelCacheServed(
    mode === "live" && usesReplica ? quickAddReplica : null,
    replicaSnapshot ?? null
  );
  // The creation composer's List labels follow what a capture can save offline.
  const captureListLabelsOffline =
    mode === "live" && usesReplica && replicaSnapshot
      ? captureListLabelsNeedConnection(
          { replica: quickAddReplica, online: offlineQuickAdd.online },
          labelCacheServed
        )
      : quickAddOffline;
  function listLabelsNeedConnectionFor(task: PlannerTask): boolean {
    if (mode !== "live") return false;
    return usesReplica && replicaSnapshot
      ? listLabelsNeedConnection(
          { replica: quickAddReplica, online: offlineQuickAdd.online },
          resolveTaskId(task.id),
          labelCacheServed
        )
      : quickAddOffline;
  }
  /** The task as its Status controls show it: a capture's options come from the cache. */
  function statusPickerTaskFor(task: PlannerTask): PlannerTask {
    if (mode !== "live" || !usesReplica || !replicaSnapshot) return task;
    return statusPickerTask(
      { replica: quickAddReplica, online: offlineQuickAdd.online },
      task,
      statusWorkflows
    );
  }
  // One native drag controller serves whichever provider rail is active.
  const azureRailActive = activeWorkRailMode === "azure_devops";
  const dragSource = azureRailActive ? azureDevOpsAvailableWork : linearAvailableWork;
  const linearWorkDragEnabled =
    (azureRailActive ? azureDevOpsWorkSourcesEnabled : linearWorkSourcesEnabled) &&
    mode === "live" &&
    !offlineRestore &&
    !readOnly &&
    !quickAddOffline &&
    !placementControlsDisabled &&
    desktopFinePointer &&
    (activeWorkRailMode === "linear" || azureRailActive) &&
    dragSource.loaded &&
    !dragSource.loading &&
    !dragSource.error;
  const linearWorkDrag = useLinearWorkDrag({
    host: "planner",
    panelId: azureRailActive ? "planner-azure-devops-available-work" : undefined,
    ownerId: user.id ?? null,
    // The leading date follows native rail scrolling; the rendered drop target
    // supplies placement independently of the current Add default.
    scopeKey: JSON.stringify([activeWorkRailMode, dragSource.filters, plannerMode]),
    enabled: linearWorkDragEnabled,
    root: plannerSelectionScopeRef,
    items: dragSource.items,
    blockedItemIds: Object.keys(dragSource.captureStates),
    resolveDestination: (target) => {
      const root = plannerSelectionScopeRef.current;
      return root
        ? linearPlannerDropDestination({ target, root, groups: groupsRef.current })
        : null;
    },
    capture: (item, destination) =>
      item.provider === "azure_devops"
        ? azureDevOpsAvailableWork.createTask(item, destination)
        : linearAvailableWork.createTask(item, destination),
    announce: setActionAnnouncement
  });
  const linearWorkDropBeforeTaskId =
    linearWorkDrag.destination && "beforeTaskId" in linearWorkDrag.destination.destination
      ? linearWorkDrag.destination.destination.beforeTaskId
      : undefined;
  const workSourceNavigation = (
    <WorkSourceTabs
      value={activeWorkRailMode}
      tabs={[
        {
          id: "braindump",
          label: "Braindump",
          icon: <InboxIcon />,
          panelId: "planner-desktop-braindump-content",
          dropDestination: linearWorkDrag.active,
          dropTarget: linearWorkDrag.destination?.key === "braindump"
        },
        ...(githubAvailable
          ? [
              {
                id: "github",
                label: "GitHub",
                icon: <GitHubIcon />,
                panelId: "planner-available-work-content",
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
                panelId: "planner-linear-available-work-content",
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
                panelId: "planner-azure-devops-available-work-content",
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

  const [dailyPlanningSession, setDailyPlanningSession] =
    useState<DailyPlanningSessionState | null>(null);
  const [dailyPlanningLoaded, setDailyPlanningLoaded] = useState(false);
  const [dailyPlanningOpen, setDailyPlanningOpen] = useState(false);
  const [dailyPlanningPending, setDailyPlanningPending] = useState(false);
  const [dailyPlanningError, setDailyPlanningError] = useState<string | null>(null);
  const dailyPlanningReturnFocusRef = useRef<HTMLElement | null>(null);
  const dailyPlanningTasks = useMemo<DailyPlanningRitualTask[]>(
    () =>
      [...(groups[today] ?? []), ...(groups[BRAINDUMP_GROUP] ?? [])].map((task) => ({
        id: task.id,
        title: task.title,
        plannedMinutes: task.plannedMinutes ?? null,
        rolloverCount: task.rolloverCount,
        completed: task.completed,
        source: task.plannedDate === today ? "today" : "braindump"
      })),
    [groups, today]
  );

  useEffect(() => {
    if (offlineRestore) {
      setDailyPlanningLoaded(true);
      return;
    }
    let cancelled = false;
    void fetch(`/api/daily-planning?date=${encodeURIComponent(today)}`, {
      headers: { accept: "application/json" }
    })
      .then((response) =>
        readJson<{ localDate: string; session: DailyPlanningSessionState | null }>(response)
      )
      .then((payload) => {
        if (!cancelled) setDailyPlanningSession(payload.session);
      })
      .catch(() => {
        if (!cancelled) {
          setDailyPlanningError(
            "Daily planning progress could not be loaded. Open Plan today to retry."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setDailyPlanningLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [offlineRestore, today]);
  const quickAddReadOnly = readOnly || (quickAddOffline && !offlineCaptureEnabled);
  /**
   * A new card may promise an automatic duration only when the same server
   * rollout, owner preference, and online transport that produce one are
   * present. Otherwise the card keeps its current unset duration behavior.
   */
  const automaticDurationPendingEnabled =
    aiTaskSuggestionsEnabled && automaticDurationEnabled && mode === "live" && !quickAddOffline;
  const offlineCaptureError = offlineCaptureEnabled
    ? (offlineQuickAdd.storageError ?? offlineQuickAdd.lastError)
    : null;
  const taskCreationDrafts = useTaskCreationDrafts({
    ownerId: replicaOwnerId,
    sessionBinding: syncScopeToken ?? null,
    enabled: storageReady
  });
  const contextualTaskComposerValue = useCallback(
    (destinationId: string): TaskComposerDraftValue =>
      inheritPlannerQuickLinkTaskDefaults(
        taskCreationDrafts.contextualDraft(destinationId).value,
        plannerQuickLinkFilter,
        availableQuickAddListIds
      ),
    [availableQuickAddListIds, plannerQuickLinkFilter, taskCreationDrafts]
  );

  // The tab replica registry closes the shared replica once no surface of this tab uses it.

  const setInspectedTask = useCallback((task: PlannerTask | null) => {
    inspectedTaskRef.current = task;
    if (!task) setInspectedTaskViewGroup(null);
    setInspectedTaskValue(task);
  }, []);

  const showPlannerNotification = useTaskClientNotifications(PLANNER_NOTIFICATION_IDS);

  useEffect(() => {
    if (!notice) {
      notifications.dismiss("planner-notice");
      return;
    }
    showPlannerNotification(() => {
      notifications.message(notice, { id: "planner-notice" });
    });
  }, [notice, showPlannerNotification]);

  useEffect(() => {
    const message = [localRestoreError, localSaveError].filter(Boolean).join(" ");
    if (!message) {
      notifications.dismiss("planner-local-storage-error");
      return;
    }
    showPlannerNotification(() => {
      notifications.error("Planner storage is unavailable", {
        id: "planner-local-storage-error",
        description: message,
        duration: Number.POSITIVE_INFINITY
      });
    });
  }, [localRestoreError, localSaveError, showPlannerNotification]);

  useEffect(() => {
    if (!offlineCaptureError) {
      notifications.dismiss("planner-offline-capture-error");
      return;
    }
    showPlannerNotification(() => {
      notifications.error("Offline capture needs attention", {
        id: "planner-offline-capture-error",
        description: offlineCaptureError.message,
        duration: Number.POSITIVE_INFINITY
      });
    });
  }, [offlineCaptureError, showPlannerNotification]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const update = () => setIsNarrowViewport(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const mountedRangeStart = dates[0];
  useLayoutEffect(() => {
    if (!replicaStartupReady || !mountedRangeStart) return;
    if (window.matchMedia("(max-width: 767px)").matches) return;
    const container = plannerScrollRef.current;
    if (!container) return;

    const recycle = scrollRecycleRef.current;
    if (recycle) {
      scrollRecycleRef.current = null;
      programmaticAlignGroupRef.current = null;
      const previousLeft = container.scrollLeft;
      container.scrollLeft = Math.max(0, recycle.left);
      const panOrigin = plannerPanOriginRef.current;
      if (panOrigin?.panning) {
        panOrigin.startScrollLeft += container.scrollLeft - previousLeft;
      }
      plannerScrollLeftRef.current = container.scrollLeft;
    } else {
      const targetWeek = scrollTargetWeekRef.current;
      if (targetWeek) {
        const backlogHasIncompleteTasks = plannerWeekBacklogHasIncompleteTasks(groups, targetWeek);
        const entryDataReady =
          mode !== "live" ||
          !usesReplica ||
          offlineRestore ||
          backlogHasIncompleteTasks ||
          (replicaSnapshot?.phase === "idle" && replicaSnapshot.lastSyncedAt !== null);
        if (!entryDataReady) return;
        scrollTargetWeekRef.current = null;
        const restoredDate = scrollTargetDateRef.current;
        scrollTargetDateRef.current = null;
        scrollRecycleLockedRef.current = true;
        if (restoredDate) {
          scrollTargetTodayRef.current = false;
          alignPlannerGroup(restoredDate);
        } else {
          const targetGroup = scrollTargetTodayRef.current
            ? resolveTodayEntryGroup(today)
            : resolveWeekEntryGroup(targetWeek);
          scrollTargetTodayRef.current = false;
          alignPlannerGroup(targetGroup);
        }
      }
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        scrollRecycleLockedRef.current = false;
      });
    });
  }, [
    alignPlannerGroup,
    groups,
    mountedRangeStart,
    offlineRestore,
    mode,
    replicaSnapshot?.lastSyncedAt,
    replicaSnapshot?.phase,
    replicaStartupReady,
    resolveTodayEntryGroup,
    resolveWeekEntryGroup,
    today,
    usesReplica
  ]);

  useLayoutEffect(() => {
    if (!replicaStartupReady || isNarrowViewport) return;
    const group = programmaticAlignGroupRef.current;
    if (!group) return;
    scrollRecycleLockedRef.current = true;
    // Re-read Braindump and Quick Links geometry after those flags commit.
    void braindumpCollapsed;
    void plannerQuickLinks.visible;
    alignPlannerGroup(group);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        scrollRecycleLockedRef.current = false;
      });
    });
  }, [
    alignPlannerGroup,
    braindumpCollapsed,
    isNarrowViewport,
    plannerQuickLinks.visible,
    replicaStartupReady
  ]);

  useLayoutEffect(() => {
    if (mondayBacklogDefaultResolvedRef.current || !replicaStartupReady) return;
    const todayWeekStart = getPlannerWeekStart(today);
    if (today !== todayWeekStart) {
      mondayBacklogDefaultResolvedRef.current = true;
      return;
    }
    if (startDate !== todayWeekStart) return;

    const hasIncompleteTasks = plannerWeekBacklogHasIncompleteTasks(groups, todayWeekStart);
    const entryDataReady =
      mode !== "live" ||
      !usesReplica ||
      offlineRestore ||
      hasIncompleteTasks ||
      (replicaSnapshot?.phase === "idle" && replicaSnapshot.lastSyncedAt !== null);
    if (!entryDataReady) return;

    mondayBacklogDefaultResolvedRef.current = true;
    if (!plannerWeekBacklogStartsExpanded(groups, today, todayWeekStart)) return;
    setExpandedDesktopBacklogWeeks((current) => {
      if (current.has(todayWeekStart)) return current;
      return new Set([...current, todayWeekStart]);
    });
  }, [
    groups,
    mode,
    offlineRestore,
    replicaSnapshot?.lastSyncedAt,
    replicaSnapshot?.phase,
    replicaStartupReady,
    startDate,
    today,
    usesReplica
  ]);

  useLayoutEffect(() => {
    if (
      !isNarrowViewport ||
      mobileView !== "planner" ||
      showWeeklyBacklog ||
      activeInspectedTaskId
    ) {
      return;
    }

    alignMobilePlannerDate(selectedDate);
  }, [
    activeInspectedTaskId,
    alignMobilePlannerDate,
    isNarrowViewport,
    mobileView,
    selectedDate,
    showWeeklyBacklog
  ]);

  useEffect(() => {
    selectedDateRef.current = selectedDate;
  }, [selectedDate]);

  useEffect(() => {
    if (mode !== "live" || !storageReady) return;
    const replica = replicaRef.current;
    if (!replica) return;
    let cancelled = false;
    void replica
      .loadTaskMetadataCatalog()
      .then((catalog) => {
        if (cancelled || !catalog) return;
        setQuickAddLists((current) =>
          current.length > 0
            ? current
            : catalog.lists
                .filter((list) => !list.archivedAt)
                .map(({ id, name, icon, colorToken, version, hasCustomIcon }) => ({
                  id,
                  name,
                  icon,
                  colorToken,
                  // Custom icons are server images; the shell shows the built-in icon.
                  customIconUrl:
                    hasCustomIcon && !offlineRestore ? listCustomIconUrl(id, version) : null,
                  version
                }))
        );
        setQuickAddLabels((current) =>
          current.length > 0 ? current : catalog.globalLabels.filter((label) => !label.archived)
        );
        setListScopedLabels((current) =>
          current.length > 0 ? current : catalog.listLabels.filter((label) => !label.archived)
        );
        setQuickAddLabelsLoading(false);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mode, offlineRestore, replicaRef, storageReady]);

  /**
   * Report a failed catalog refresh only when it changes what the owner can do: with a catalog
   * saved on this device, an offline failure is silent and an online one says the saved catalog
   * is in use (LF-26). Reads the replica from its ref so the latest owner-bound replica answers.
   */
  const reportCatalogRefreshFailure = useCallback(
    (
      failure: unknown,
      subject: string,
      uncachedMessage: string,
      onCatalog?: (catalog: PlannerReplicaTaskMetadataCatalog | null) => void
    ) => {
      const offline = isOfflineCatalogFailure(failure);
      void (replicaRef.current?.loadTaskMetadataCatalog() ?? Promise.resolve(null))
        .catch(() => null)
        .then((catalog) => {
          onCatalog?.(catalog);
          const message = catalogRefreshFailureNotice({
            cached: catalog !== null,
            offline,
            uncachedMessage,
            subject
          });
          if (message) setNotice(message);
        });
    },
    [replicaRef]
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: the active owner-bound replica is intentionally read from the mutable ref when the request resolves.
  useEffect(() => {
    if (mode !== "live" || offlineRestore) return;
    const controller = new AbortController();
    const activity = syncActivity.start("Lists");
    void fetch("/api/task-system/lists", {
      cache: "no-store",
      signal: controller.signal
    })
      .then((response) =>
        readJson<{
          lists: Array<{
            id: string;
            name: string;
            icon: QuickAddListOption["icon"];
            colorToken: QuickAddListOption["colorToken"];
            sortKey: number;
            version: number;
            archivedAt?: string | null;
            hasCustomIcon?: boolean;
          }>;
        }>(response)
      )
      .then(({ lists }) => {
        activity.counts([{ label: "Lists received", value: lists.length }]);
        const activeLists = lists
          .filter((list) => !list.archivedAt)
          .map((list) => ({
            id: list.id,
            name: list.name,
            icon: list.icon,
            colorToken: list.colorToken ?? null,
            customIconUrl: list.hasCustomIcon ? listCustomIconUrl(list.id, list.version) : null,
            version: list.version
          }));
        setQuickAddLists(activeLists);
        void replicaRef.current
          ?.updateTaskMetadataCatalog({
            lists: lists.map((list) => ({ ...list, colorToken: list.colorToken ?? null }))
          })
          .catch(() => undefined);
        setListOrderAvailable(true);
      })
      .catch((error: unknown) => {
        activity.finish(controller.signal.aborted ? "cancelled" : "failed");
        if (error instanceof DOMException && error.name === "AbortError") return;
        reportCatalogRefreshFailure(
          error,
          "Lists",
          "Lists could not be loaded for Quick Add. Default capture is still available.",
          (catalog) => {
            if (!catalog) setListOrderAvailable(false);
          }
        );
      })
      .finally(() => activity.finish());
    return () => {
      controller.abort();
      activity.finish("cancelled");
    };
  }, [mode, offlineRestore, reportCatalogRefreshFailure, syncActivity]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the active owner-bound replica is intentionally read from the mutable ref when the request resolves.
  useEffect(() => {
    void labelRefreshRevision;
    if (mode !== "live" || offlineRestore) return;
    // A List whose create is still queued on this device is not on the server yet (B7).
    const readLists = quickAddLists.filter(({ id }) => !queuedListIds.has(id));
    if (readLists.length === 0) {
      setListScopedLabels([]);
      return;
    }
    const controller = new AbortController();
    const activity = syncActivity.start("List labels");
    void Promise.all(
      readLists.map((list) =>
        fetch(`/api/task-system/lists/${encodeURIComponent(list.id)}/labels?archived=false`, {
          cache: "no-store",
          signal: controller.signal
        }).then((response) =>
          readJson<{
            labels: Array<TaskLabelOption & { archived: boolean; hasCustomIcon?: boolean }>;
          }>(response)
        )
      )
    )
      .then((payloads) => {
        if (!controller.signal.aborted) {
          const labels = payloads.flatMap(({ labels }) => labels).map(withLabelCustomIcon);
          activity.counts([{ label: "Labels received", value: labels.length }]);
          setListScopedLabels(labels.filter((label) => !label.archived));
          void replicaRef.current
            ?.updateTaskMetadataCatalog({ listLabels: labels })
            .catch(() => undefined);
        }
      })
      .catch((error: unknown) => {
        activity.finish(controller.signal.aborted ? "cancelled" : "failed");
        if (error instanceof DOMException && error.name === "AbortError") return;
        reportCatalogRefreshFailure(
          error,
          "List labels",
          "List labels could not be loaded. Global labels remain available."
        );
      })
      .finally(() => activity.finish());
    return () => {
      controller.abort();
      activity.finish("cancelled");
    };
  }, [
    labelRefreshRevision,
    mode,
    offlineRestore,
    queuedListIds,
    quickAddLists,
    reportCatalogRefreshFailure,
    syncActivity
  ]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the active owner-bound replica is intentionally read from the mutable ref when the request resolves.
  useEffect(() => {
    void labelRefreshRevision;
    if (mode !== "live" || offlineRestore) return;
    const controller = new AbortController();
    const activity = syncActivity.start("Labels");
    void fetch("/api/task-system/labels?archived=false", {
      cache: "no-store",
      signal: controller.signal
    })
      .then((response) =>
        readJson<{
          labels: Array<TaskLabelOption & { archived: boolean; hasCustomIcon?: boolean }>;
        }>(response)
      )
      .then(({ labels: payloadLabels }) => {
        activity.counts([{ label: "Labels received", value: payloadLabels.length }]);
        const labels = payloadLabels.map(withLabelCustomIcon);
        setQuickAddLabels(labels.filter((label) => !label.archived));
        void replicaRef.current
          ?.updateTaskMetadataCatalog({ globalLabels: labels })
          .catch(() => undefined);
      })
      .catch((error: unknown) => {
        activity.finish(controller.signal.aborted ? "cancelled" : "failed");
        if (error instanceof DOMException && error.name === "AbortError") return;
        reportCatalogRefreshFailure(
          error,
          "Labels",
          "Labels could not be loaded. Task label actions are unavailable; capture still works."
        );
      })
      .finally(() => {
        activity.finish();
        setQuickAddLabelsLoading(false);
      });
    return () => {
      controller.abort();
      activity.finish("cancelled");
    };
  }, [labelRefreshRevision, mode, offlineRestore, reportCatalogRefreshFailure, syncActivity]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the key handler reads the mutable drag state at event time.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.key.toLocaleLowerCase() !== "q" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        event.defaultPrevented ||
        weeklyReviewOpen ||
        quickAddReadOnly ||
        placementPendingRef.current ||
        dragGroupsRef.current ||
        isEditableOrOverlayTarget(event.target)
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
  }, [quickAddReadOnly, weeklyReviewOpen]);

  useEffect(() => {
    if (isNarrowViewport) return;

    function onPlannerTabBoundary(event: KeyboardEvent) {
      if (
        event.key !== "Tab" ||
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        (event.target instanceof HTMLElement &&
          Boolean(event.target.closest("[role='dialog'], [role='menu'], [role='listbox']")))
      ) {
        return;
      }

      const container = plannerScrollRef.current;
      const activeElement = document.activeElement;
      if (!container || !(activeElement instanceof HTMLElement)) return;

      const tabStops = Array.from(
        document.querySelectorAll<HTMLElement>(PLANNER_TABBABLE_SELECTOR)
      ).filter(isVisibleTabStop);
      const currentIndex = tabStops.indexOf(activeElement);
      if (currentIndex < 0) return;

      const direction = event.shiftKey ? -1 : 1;
      const nextTarget = tabStops[currentIndex + direction];

      if (event.shiftKey) {
        const leadingDay = leadingVisiblePlannerDay(container, dates);
        const leadingTarget = leadingDay ? plannerDayEntryTarget(leadingDay) : null;
        if (leadingTarget === activeElement) {
          event.preventDefault();
          for (let index = currentIndex - 1; index >= 0; index -= 1) {
            const candidate = tabStops[index];
            if (!candidate) continue;
            if (container.contains(candidate)) {
              const group = candidate.closest<HTMLElement>("[data-task-group]");
              if (
                group?.dataset.taskGroup !== BRAINDUMP_GROUP ||
                plannerGroupIsHiddenLeft(candidate, container)
              ) {
                continue;
              }
            }
            candidate.focus({ preventScroll: true });
            return;
          }
        }
      }

      if (
        !nextTarget ||
        !container.contains(nextTarget) ||
        !plannerGroupIsHiddenLeft(nextTarget, container)
      ) {
        return;
      }

      event.preventDefault();
      if (!event.shiftKey && focusLeadingVisiblePlannerDay(container, dates)) return;

      for (let index = currentIndex - 1; index >= 0; index -= 1) {
        const candidate = tabStops[index];
        if (
          !candidate ||
          (container.contains(candidate) && plannerGroupIsHiddenLeft(candidate, container))
        ) {
          continue;
        }
        candidate.focus({ preventScroll: true });
        return;
      }
    }

    document.addEventListener("keydown", onPlannerTabBoundary, true);
    return () => document.removeEventListener("keydown", onPlannerTabBoundary, true);
  }, [dates, isNarrowViewport]);

  // Reads the latest tasks, selection, and commands when a key is pressed, so the listener below
  // is added once instead of after every render.
  const onTaskShortcut = useEffectEvent((event: KeyboardEvent) => {
    const action = taskKeyboardShortcutAction(event, {
      duplicate: true,
      nextWeekBacklog: true
    });
    if (!action || isEditableOrOverlayTarget(event.target) || dragGroupsRef.current) return;

    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const trigger = target.closest<HTMLElement>(
      '[data-slot="context-menu-trigger"][data-task-selection-id]'
    );
    if (!trigger || !plannerSelectionScopeRef.current?.contains(trigger)) return;

    const taskId = trigger.dataset.taskSelectionId;
    const task = flattenTaskGroups(groupsRef.current).find((candidate) => candidate.id === taskId);
    if (!task) return;

    if (action === "open-actions") {
      if (!desktopFinePointer) return;
      event.preventDefault();
      openTaskContextMenuFromKeyboard(trigger);
      return;
    }

    if (action === "copy-markdown") {
      event.preventDefault();
      const tasksToCopy = selectedTaskIds.has(task.id) ? selectedTasksInVisibleOrder() : [task];
      void copyTasksToClipboard(tasksToCopy, "markdown")
        .then(() => {
          setActionAnnouncement(
            `Copied ${tasksToCopy.length} ${tasksToCopy.length === 1 ? "task" : "tasks"} as Markdown.`
          );
        })
        .catch(() => {
          setActionAnnouncement("The selected tasks could not be copied. Nothing was copied.");
        });
      return;
    }

    event.preventDefault();
    if (readOnly) {
      setActionAnnouncement("Task changes are unavailable in read-only mode.");
      return;
    }

    if (action === "toggle-completion") {
      if (selectedTaskIds.has(task.id) && selectedTaskIds.size > 1) {
        void toggleSelectedTasksCompletion();
      } else {
        void toggleTask(task);
      }
      return;
    }

    if (placementControlsDisabled || placementTaskIdsRef.current.has(resolveTaskId(task.id))) {
      setActionAnnouncement("Task planning actions are temporarily unavailable.");
      return;
    }

    if (action === "move-tomorrow") {
      const tomorrow = format(addDays(parseISO(today), 1), "yyyy-MM-dd");
      if (selectedTaskIds.has(task.id) && selectedTaskIds.size > 1) {
        void moveSelectedTasks(tomorrow);
      } else {
        void moveTaskToGroup(task, tomorrow);
      }
      return;
    }

    if (action === "move-next-week-backlog") {
      const currentWeekStart = getPlannerWeekStart(today);
      const nextWeekStart = format(addDays(parseISO(currentWeekStart), 7), "yyyy-MM-dd");
      const destination = weeklyBacklogGroup(nextWeekStart);
      if (selectedTaskIds.has(task.id) && selectedTaskIds.size > 1) {
        void moveSelectedTasks(destination);
      } else {
        void moveTaskToGroup(task, destination);
      }
      return;
    }

    if (selectedTaskIds.has(task.id) && selectedTaskIds.size > 1) {
      setActionAnnouncement("Duplicate works on one focused task at a time.");
      return;
    }
    if (quickAddOffline && !usesReplica) {
      setActionAnnouncement("Duplicate is unavailable while offline.");
      return;
    }
    void duplicateTask(task);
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
      if (isEditableOrOverlayTarget(event.target)) return;
      if (event.key === "Escape") {
        selectionAnchorRef.current = null;
        setSelectedTaskIds(new Set());
        setActionAnnouncement("Task selection cleared.");
        return;
      }
      if (event.defaultPrevented) return;
      if (
        event.key.toLocaleLowerCase() !== "a" ||
        (!event.metaKey && !event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        isTextEditingTarget(event.target)
      ) {
        return;
      }

      const taskIds = visibleTaskIds(plannerSelectionScopeRef.current);
      if (taskIds.length === 0) return;
      event.preventDefault();
      setSelectedTaskIds(new Set(taskIds));
      setActionAnnouncement(`${taskIds.length} tasks selected.`);
    }

    document.addEventListener("keydown", onSelectionKeyDown);
    return () => document.removeEventListener("keydown", onSelectionKeyDown);
  }, [desktopFinePointer, selectedTaskIds.size]);

  useEffect(() => {
    if (offlineRestore) return;
    let timeoutId = 0;

    const scheduleRefresh = () => {
      const delay = millisecondsUntilNextDateInTimeZone(new Date(), user.timeZone);
      timeoutId = window.setTimeout(() => {
        router.refresh();
        scheduleRefresh();
      }, delay + 100);
    };

    scheduleRefresh();
    return () => window.clearTimeout(timeoutId);
  }, [offlineRestore, router, user.timeZone]);

  function reconcileTaskSystemConflict(
    error: unknown,
    options: { draftPreserved?: boolean; contextual?: boolean } = {}
  ): string | null {
    if (previewMutationFailures) return null;
    const conflict = taskClientConflict(error, { draftPreserved: options.draftPreserved });
    if (!conflict) return null;

    const conflictTask = conflict.task;
    if (conflictTask) {
      mutationRevisionRef.current += 1;
      setMutationState((current) => ({
        ...current,
        authoritative: applyPlannerChange(current.authoritative, {
          kind: "create",
          task: conflictTask
        })
      }));
      void persistCanonicalTasks([conflictTask]).catch(() => undefined);
    }
    requestPlannerRevalidationRef.current();

    const message = conflict.message;
    if (!options.contextual) {
      setNotice(message);
      setActionAnnouncement(message);
    }
    return message;
  }

  useEffect(() => {
    setMutationState((current) => ({
      ...current,
      authoritative: addEmptyDateGroups(current.authoritative, dates)
    }));
  }, [dates, setMutationState]);

  useEffect(() => {
    if (mode !== "live" || offlineRestore) return;
    const onTaskSystemChanged = (event: Event) => {
      const closedTaskId = (event as CustomEvent<{ closedTaskId?: string }>).detail?.closedTaskId;
      if (closedTaskId && activeInspectedTask?.id === closedTaskId) {
        setInspectedTask(null);
        consumeTaskInspectorHistory();
      }
      setLabelRefreshRevision((current) => current + 1);
      requestPlannerRevalidation();
    };
    window.addEventListener("uredan:task-system-changed", onTaskSystemChanged);
    return () => {
      window.removeEventListener("uredan:task-system-changed", onTaskSystemChanged);
    };
  }, [activeInspectedTask?.id, mode, offlineRestore, requestPlannerRevalidation, setInspectedTask]);

  function ensureWritable(): boolean {
    if (!readOnly) return true;
    return false;
  }

  /**
   * Hold the placement lock for a move or reorder and return its release, or null when the lock
   * is taken. Server-ordered placement keeps one planner-wide lock. Replica placement commits
   * locally and the keyed mutation queue already orders moves within a list, so only the moving
   * tasks are locked and every other card stays draggable (LF-24).
   */
  function acquirePlacementLock(taskIds: readonly string[]): (() => void) | null {
    if (placementPendingRef.current) return null;
    if (!usesReplica) {
      placementPendingRef.current = true;
      setPlacementPending(true);
      return () => {
        placementPendingRef.current = false;
        setPlacementPending(false);
      };
    }
    const ids = [...new Set(taskIds.map(resolveTaskId))];
    if (ids.some((id) => placementTaskIdsRef.current.has(id))) return null;
    for (const id of ids) placementTaskIdsRef.current.add(id);
    setPlacementTaskIds(new Set(placementTaskIdsRef.current));
    return () => {
      for (const id of ids) placementTaskIdsRef.current.delete(id);
      setPlacementTaskIds(new Set(placementTaskIdsRef.current));
    };
  }

  function requireCompletePlannerRangeForPlacement(): boolean {
    if (!plannerRangePlacementBlocked) return true;
    const message = "Load all planner tasks before moving or reordering them.";
    setNotice(message);
    setActionAnnouncement(message);
    return false;
  }

  function focusTaskComposer(destination: string | null) {
    if (!ensureWritable()) return;
    const destinationGroup = destination ?? BRAINDUMP_GROUP;
    const placement = placementForGroup(destinationGroup);
    const placementDate = placement.plannedDate ?? placement.backlogWeekStart;
    if (
      mode === "live" &&
      !usesReplica &&
      placementDate !== null &&
      !loadedDatesRef.current.has(placementDate)
    ) {
      showPlannerNotification(() => {
        notifications.info("That date is still loading", {
          id: "planner-date-loading",
          description: "Wait for its tasks before adding another."
        });
      });
      return;
    }
    dismissInspector(false);
    if (placement.plannedDate) {
      selectedDateRef.current = placement.plannedDate;
      setSelectedDate(placement.plannedDate);
      setShowWeeklyBacklog(false);
      setMobileView("planner");
    } else if (placement.backlogWeekStart) {
      setStartDate(placement.backlogWeekStart);
      setShowWeeklyBacklog(true);
      setMobileView("planner");
    } else {
      setMobileView("braindump");
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLTextAreaElement>(
            `[data-task-composer="${destinationGroup}"] [data-task-composer-title]:not([disabled])`
          )
          ?.focus();
      });
    });
  }

  function openInspectTask(
    task: PlannerTask,
    viewGroup = taskGroup(task),
    focusTarget: "card" | "timeline" = "card"
  ) {
    linearCaptureInspectorReturnFocusRef.current = null;
    inspectedTaskFocusTargetRef.current = focusTarget;
    setInspectedTaskViewGroup(viewGroup);
    openTaskInspectorHistory(task.id);
    setInspectedTask(task);
  }

  function mergeInspectedTaskResult(task: PlannerTask) {
    const current = inspectedTaskRef.current;
    if (current?.id === task.id) setInspectedTask({ ...current, ...task });
    if (task.parentTaskId) setInspectedTaskViewGroup(taskGroup(task));
  }

  function dismissInspector(restoreFocus = true) {
    const returnCaptureFocus = linearCaptureInspectorReturnFocusRef.current;
    linearCaptureInspectorReturnFocusRef.current = null;
    const currentInspector = inspectedTaskRef.current;
    const taskId = currentInspector?.id;
    const focusTarget = inspectedTaskFocusTargetRef.current;
    const fallbackGroup =
      inspectedTaskViewGroup ?? (currentInspector ? taskGroup(currentInspector) : BRAINDUMP_GROUP);
    blurTaskInspectorFocus();
    setInspectedTask(null);
    consumeTaskInspectorHistory();
    if (restoreFocus && !returnCaptureFocus?.()) {
      if (focusTarget === "timeline" && taskId) focusTimelineTask(taskId, fallbackGroup);
      else focusTask(taskId, fallbackGroup);
    }
    inspectedTaskFocusTargetRef.current = "card";
  }

  function closeInspector() {
    dismissInspector();
  }

  async function requestDeleteTask(task: PlannerTask): Promise<void> {
    if (!ensureWritable()) return;
    await deleteSelectedTask(task);
  }

  function taskQueueKey(taskId: string): string {
    const alias =
      Array.from(resolvedTaskIdsRef.current.entries()).find(
        ([, savedId]) => savedId === taskId
      )?.[0] ?? taskId;
    return plannerTaskKey(alias);
  }

  function currentTask(task: PlannerTask): PlannerTask {
    return resolvePlannerTaskReference(groupsRef.current, task, resolvedTaskIdsRef.current);
  }

  function selectedTasksInVisibleOrder(): PlannerTask[] {
    const tasksById = new Map(
      flattenTaskGroups(groupsRef.current).map((task) => [task.id, currentTask(task)])
    );
    return visibleTaskIds(plannerSelectionScopeRef.current).flatMap((taskId) => {
      if (!selectedTaskIds.has(taskId)) return [];
      const task = tasksById.get(taskId);
      return task ? [task] : [];
    });
  }

  function handleTaskActivation(
    task: PlannerTask,
    viewGroup: string,
    event?: ReactMouseEvent<HTMLElement>
  ) {
    if (event && desktopFinePointer && (event.metaKey || event.ctrlKey || event.shiftKey)) {
      event.preventDefault();
      const selectedIds = activateTaskSelection(task.id, event);
      setActionAnnouncement(
        `${selectedIds.size} ${selectedIds.size === 1 ? "task" : "tasks"} selected.`
      );
      return;
    }

    clearTaskSelection();
    openInspectTask(task, viewGroup);
  }

  function handleTaskContextMenuOpen(task: PlannerTask) {
    selectTaskForContextMenu(task.id);
  }

  async function copySelectedTasks(format: "markdown" | "plain") {
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length === 0) return;
    try {
      await copyTasksToClipboard(selectedTasks, format);
      setActionAnnouncement(
        `Copied ${selectedTasks.length} ${selectedTasks.length === 1 ? "task" : "tasks"} as ${format === "markdown" ? "Markdown" : "plain text"}.`
      );
    } catch {
      setActionAnnouncement("The selected tasks could not be copied. Nothing was copied.");
    }
  }

  async function copyTask(task: PlannerTask, format: "markdown" | "plain") {
    try {
      await copyTasksToClipboard([task], format);
      setActionAnnouncement(
        `Copied ${task.title} as ${format === "markdown" ? "Markdown" : "plain text"}.`
      );
    } catch {
      setActionAnnouncement(`${task.title} could not be copied. Nothing was copied.`);
    }
  }

  async function openTaskInCodex(task: PlannerTask) {
    try {
      await openCodexTaskHandoff(task);
    } catch {
      setActionAnnouncement("The task could not be opened in Codex. Try again.");
    }
  }

  async function copyTaskForAssistant(task: PlannerTask) {
    try {
      await copyTaskAssistantHandoff(task);
      setActionAnnouncement("Assistant handoff copied.");
    } catch {
      setActionAnnouncement("The assistant handoff could not be copied. Try again.");
    }
  }

  // Each card's Group as checklist adds its selection to these through `groupMenuState`, which
  // says why only when the connection is all that stops it (ADR 0034, 2026-11-08 amendment):
  // offline, without `group-as-checklist` advertised.
  const groupingUnavailable = readOnly || placementControlsDisabled;
  const groupingNeedsConnection = quickAddOffline && !groupingSavesLocally;

  function openGroupingDialog() {
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length < 2) return;
    setGroupingTasks(selectedTasks);
    setGroupingError(null);
    setGroupingDialogOpen(true);
  }

  async function suggestGroupingTitle(): Promise<string> {
    return suggestTaskGroupingTitle(groupingTasks);
  }

  async function submitTaskGrouping(title: string) {
    if (groupingTasks.length < 2 || groupingSaving) return;
    if (quickAddOffline && !groupingSavesLocally) {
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
            { replica: currentReplica(), online: offlineQuickAdd.online },
            { sourceIds: groupingTasks.map(({ id }) => id), title, createId: createTaskId }
          )
        : { route: "online" as const };
      let parent: PlannerTask;
      let groupedSources: PlannerTask[];
      if (local.route === "outbox") {
        parent = local.parent;
        groupedSources = local.sources;
      } else {
        const grouped = await groupTasksAsChecklist(title, groupingTasks);
        parent = grouped.parent;
        groupedSources = groupingTasks.map((source) => ({
          ...source,
          parentTaskId: parent.id,
          listId: grouped.parentListId,
          plannedDate: null,
          backlogWeekStart: null,
          plannedStartMinutes: null,
          version: grouped.sourceTaskVersions[source.id] ?? source.version,
          ...(source.listId === grouped.parentListId
            ? {}
            : { status: undefined, statusOptions: undefined })
        }));
      }
      setMutationState((current) => {
        let authoritative = current.authoritative;
        for (const source of groupedSources) {
          authoritative = applyPlannerChange(authoritative, { kind: "create", task: source });
        }
        authoritative = applyPlannerChange(authoritative, { kind: "create", task: parent });
        return { ...current, authoritative };
      });
      if (local.route !== "outbox") {
        await persistCanonicalTasks([...groupedSources, parent]).catch(() => undefined);
      }
      if (usesReplica) void syncReplica();
      clearTaskSelection();
      setGroupingDialogOpen(false);
      setGroupingTasks([]);
      setActionAnnouncement(
        `Created ${parent.title} with ${groupingTasks.length} checklist items.`
      );
      openInspectTask(parent, taskGroup(parent));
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

  async function splitInspectedTaskDuration(
    task: PlannerTask,
    originalPlannedMinutes: number,
    createdPlannedMinutes: number
  ): Promise<void> {
    // Saved on this device while the server advertises `split-duration` (ADR 0034, 2026-11-08
    // amendment); otherwise the online split, which needs a connection.
    const local =
      usesReplica &&
      replicaHasTask(task.id) &&
      (offlineQuickAdd.online || splitSavesLocally({ replica: currentReplica() }, task.id))
        ? await splitTaskDurationCommand(
            { replica: currentReplica(), online: offlineQuickAdd.online },
            {
              taskId: task.id,
              originalPlannedMinutes,
              createdPlannedMinutes,
              createId: createTaskId
            }
          )
        : { route: "online" as const };
    if (local.route === "online" && quickAddOffline) {
      throw new Error("Task splitting is unavailable while offline.");
    }
    const result =
      local.route === "outbox"
        ? local
        : await splitTaskDuration(task, originalPlannedMinutes, createdPlannedMinutes);
    setMutationState((current) => ({
      ...current,
      authoritative: applyPlannerChange(
        applyPlannerChange(current.authoritative, { kind: "create", task: result.source }),
        { kind: "create", task: result.created }
      )
    }));
    if (local.route === "outbox") void syncReplica();
    else await persistCanonicalTasks([result.source, result.created]).catch(() => undefined);
    setActionAnnouncement(
      `Split ${task.title} into ${originalPlannedMinutes} and ${createdPlannedMinutes} minutes.`
    );
  }

  async function toggleSelectedTasksCompletion() {
    const selectedTasks = selectedTasksInVisibleOrder();
    const completed = !selectedTasks.every((task) => task.completed);
    if (completed) prepareTaskCompletionSound();
    let changed = false;
    for (const task of selectedTasks) {
      if (task.completed !== completed) {
        changed = (await toggleTask(task, { celebrate: false, sound: false })) || changed;
      }
    }
    if (completed && changed) {
      setCompletionCelebration((current) => ({ burst: current.burst + 1 }));
      playTaskCompletionSound();
    }
  }

  async function moveSelectedTasks(destination: string | null) {
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length === 0 || !ensureWritable()) return;
    if (!requireCompletePlannerRangeForPlacement()) return;
    const destinationGroup = destination ?? BRAINDUMP_GROUP;
    const releasePlacement = acquirePlacementLock(selectedTasks.map(({ id }) => id));
    if (!releasePlacement) {
      setNotice("Another task move is still saving. Try again when it finishes.");
      return;
    }

    try {
      if (!(await loadDestinationGroup(destinationGroup))) {
        setNotice("The destination could not be loaded. Try again.");
        return;
      }
      const previous = groupsRef.current;
      const taskIds = selectedTasks.map(({ id }) => id);
      const sourceGroups = Object.entries(previous)
        .filter(([, tasks]) => tasks.some((task) => taskIds.includes(task.id)))
        .map(([group]) => group);
      const destinationTasks = (previous[destinationGroup] ?? []).filter(
        (task) => !taskIds.includes(task.id)
      );
      const destinationIndex = placementInsertionIndex({
        destinationGroup,
        today,
        destinationTasks,
        movingTasks: selectedTasks,
        tomorrowOrder: { workdayStartMinutes: workingHours.startMinutes, planningIncrementMinutes }
      });
      const finalGroups = normalizeMovedGroups(
        placeTaskBlockInGroup(previous, taskIds, destinationGroup, destinationIndex)
      );
      const moved = await persistReorder(
        toReorderLists(finalGroups, [...sourceGroups, destinationGroup]),
        `Moved ${selectedTasks.length} ${selectedTasks.length === 1 ? "task" : "tasks"} to ${taskGroupLabel(destinationGroup)}.`,
        "The selected tasks were not moved. Newer planner changes were kept.",
        {
          lockHeld: true,
          taskId: taskIds[0],
          taskIds,
          announceSuccess: true
        }
      );
      if (moved) clearTaskSelection();
    } finally {
      releasePlacement();
    }
  }

  async function assignSelectedTasksToList(listId: string | null) {
    try {
      for (const task of selectedTasksInVisibleOrder()) {
        if ((currentTask(task).listId ?? null) !== listId) {
          await assignTaskOrganization(task, listId);
        }
      }
    } catch {
      setNotice("The selected tasks could not all be assigned. Refresh and try again.");
    }
  }

  async function toggleLabelForSelectedTasks(label: TaskLabelOption, selected: boolean) {
    try {
      for (const task of selectedTasksInVisibleOrder()) {
        const hasLabel = currentTask(task).labelIds?.includes(label.id) ?? false;
        if (hasLabel !== selected) {
          await toggleTaskLabel(task, label, selected);
        }
      }
    } catch {
      setNotice(
        `The label could not be ${selected ? "added to" : "removed from"} every selected task. Refresh and try again.`
      );
    }
  }

  async function setSelectedTasksPriority(priority: PlannerTask["priority"]) {
    try {
      for (const task of selectedTasksInVisibleOrder()) {
        if (currentTask(task).priority !== priority) {
          await updateTask(task, { priority });
        }
      }
    } catch {
      setNotice("Priority could not be changed for every selected task. Refresh and try again.");
    }
  }

  async function setSelectedTasksStatus(status: NonNullable<PlannerTask["status"]>) {
    // Every selected task is checked first, as its Status controls show it, so a choice one task
    // cannot take changes none.
    const plan = selectionStatusChanges(selectedTasksInVisibleOrder().map(currentTask), status, {
      shown: statusPickerTaskFor,
      needsConnection: statusChoiceNeedsConnectionFor,
      recurring: mode === "live" ? { online: offlineQuickAdd.online } : null
    });
    if (plan.kind === "refused") {
      setNotice(plan.message);
      return;
    }
    try {
      for (const change of plan.changes) {
        await setTaskStatus(change.task, change.status);
      }
    } catch {
      setNotice("Status could not be changed for every selected task. Refresh and try again.");
    }
  }

  async function setSelectedTasksDueDate(dueDate: string | null) {
    try {
      for (const task of selectedTasksInVisibleOrder()) {
        const selectedTask = currentTask(task);
        if ((selectedTask.dueDate ?? null) !== dueDate) {
          await setTaskDue(selectedTask, dueDate, dueDate ? (selectedTask.dueTime ?? null) : null);
        }
      }
    } catch {
      setNotice(
        "The due date could not be changed for every selected task. Refresh and try again."
      );
    }
  }

  function currentReplica(): PlannerReplica {
    const replica = replicaRef.current;
    if (!replica) throw new Error("Offline storage is not ready.");
    return replica;
  }

  /**
   * A List's version as this page knows it now, which a capture needs to assign the List and its
   * Retry reads again. The page loads its Lists once per mount, but another page or tab may have
   * refreshed the replica's catalog since. Versions only grow, so the newer of the two wins, and
   * an older replica catalog never replaces a version the page has loaded.
   */
  async function currentListVersion(listId: string): Promise<number | null> {
    const loaded = quickAddListsRef.current.find(({ id }) => id === listId)?.version;
    const catalog = await replicaRef.current?.loadTaskMetadataCatalog().catch(() => null);
    const cached = catalog?.lists.find(({ id }) => id === listId)?.version;
    const known = [loaded, cached].filter((version): version is number =>
      Number.isInteger(version)
    );
    return known.length > 0 ? Math.max(...known) : null;
  }

  /**
   * A checklist task belongs to its parent rather than to a planning list, so it
   * is not always a replica row. Routing one through the replica fails to find
   * the task and drops the change without reporting it, so callers fall back to
   * the canonical task path for anything the replica does not hold.
   */
  function replicaHasTask(taskId: string): boolean {
    return replicaRef.current?.getSnapshot().tasks.some(({ id }) => id === taskId) ?? false;
  }

  /**
   * Bring the replica up to date immediately before a canonical (online) task call. A task the
   * replica does not hold, such as a checklist child, keeps its current projection and the
   * canonical route. A task whose create is still uploading is waited for instead of failing
   * (LF-25). A `read` only needs the server to know the task, so it syncs nothing for a task the
   * server has already acknowledged (LF-23).
   */
  async function synchronizeCanonicalTask(
    task: PlannerTask,
    intent: TaskPreparationIntent = "write"
  ): Promise<PlannerTask> {
    const selectedTask = currentTask(task);
    if (!usesReplica || mode !== "live") return selectedTask;
    const persistedTaskId = resolveTaskId(selectedTask.id);
    const current = currentTask({ ...selectedTask, id: persistedTaskId });
    const replica = currentReplica();
    if (!offlineQuickAdd.online) {
      if (!replicaHasTask(current.id)) return current;
      try {
        return preparePlannerTaskFromReplicaSnapshot(current, replica.getSnapshot());
      } catch (error) {
        if (error instanceof Error && error.message === PLANNER_TASK_STILL_SAVING_MESSAGE) {
          throw error;
        }
        throw new Error("This task property is unavailable while the planner is offline.");
      }
    }

    const localSnapshot = replica.getSnapshot();
    if (
      intent === "read" &&
      !localSnapshot.pendingCreates.some(({ taskId }) => taskId === current.id)
    ) {
      return replicaHasTask(current.id)
        ? preparePlannerTaskFromReplicaSnapshot(current, localSnapshot)
        : current;
    }
    const snapshot = await waitForPlannerReplicaCreateAcknowledgement(replica, current.id);
    if (!snapshot.tasks.some(({ id }) => id === current.id)) return current;
    return preparePlannerTaskFromReplicaSnapshot(current, snapshot);
  }

  /**
   * Prepare a task for a server-backed property panel or change. Local commands already queued
   * for the task commit first, but the preparation is not itself queued, so local edits made
   * while it synchronizes are never held behind the network (ADR 0025).
   */
  async function prepareTaskForCanonicalMutation(
    task: PlannerTask,
    intent: TaskPreparationIntent = "write"
  ): Promise<PlannerTask> {
    const selectedTask = currentTask(task);
    if (!usesReplica || mode !== "live") return selectedTask;
    await enqueueMutationRef.current.whenSettled([taskQueueKey(selectedTask.id)]);
    return synchronizeCanonicalTask(selectedTask, intent);
  }

  const focusGroupFallback = useCallback((group: string) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const candidates = [
          document.querySelector<HTMLElement>(
            `[data-task-group="${group}"] [data-task-composer-title]:not([disabled]), [data-task-group="${group}"] input:not([disabled]), [data-task-group="${group}"] button:not([disabled])`
          ),
          document.querySelector<HTMLElement>(
            `[data-task-composer="${selectedDateRef.current}"] [data-task-composer-title]:not([disabled])`
          ),
          document.querySelector<HTMLElement>("[data-planner-range-control]")
        ];
        candidates.find((candidate) => candidate?.getClientRects().length)?.focus();
      });
    });
  }, []);

  const focusTask = useCallback(
    (taskId: string | undefined, fallbackGroup?: string, attempts = 60) => {
      if (!taskId) {
        if (fallbackGroup) focusGroupFallback(fallbackGroup);
        return;
      }
      const currentTaskId = resolveTaskId(taskId);
      let remainingAttempts = attempts;
      const attemptFocus = () => {
        const preferredView = fallbackGroup
          ? `[data-task-view="${taskViewId(fallbackGroup, currentTaskId)}"] `
          : "";
        const taskControl =
          (preferredView
            ? document.querySelector<HTMLElement>(
                `${preferredView}[data-task-card-details]:not([disabled])`
              )
            : null) ??
          document.querySelector<HTMLElement>(
            `[data-task-id="${currentTaskId}"] [data-task-card-details]:not([disabled])`
          );
        if (taskControl?.getClientRects().length) {
          taskControl.focus();
          return;
        }
        remainingAttempts -= 1;
        if (remainingAttempts > 0) requestAnimationFrame(attemptFocus);
        else if (fallbackGroup) focusGroupFallback(fallbackGroup);
      };
      requestAnimationFrame(attemptFocus);
    },
    [focusGroupFallback, resolveTaskId]
  );

  const focusTimelineTask = useCallback(
    (taskId: string, fallbackGroup: string, attempts = 60) => {
      const currentTaskId = resolveTaskId(taskId);
      let remainingAttempts = attempts;
      const attemptFocus = () => {
        const taskControl = [
          ...document.querySelectorAll<HTMLElement>("[data-timeline-task-id]")
        ].find(
          (candidate) =>
            candidate.dataset.timelineTaskId === currentTaskId &&
            candidate.getClientRects().length > 0
        );
        if (taskControl) {
          taskControl.focus();
          return;
        }
        remainingAttempts -= 1;
        if (remainingAttempts > 0) requestAnimationFrame(attemptFocus);
        else focusTask(taskId, fallbackGroup);
      };
      requestAnimationFrame(attemptFocus);
    },
    [focusTask, resolveTaskId]
  );

  const focusTaskControl = useCallback(
    (
      taskId: string,
      fallbackGroup: string,
      controlSelector: string,
      attempts = 60,
      useGroupFallback = true
    ) => {
      const currentTaskId = resolveTaskId(taskId);
      let remainingAttempts = attempts;
      let focusedControl: HTMLElement | null = null;
      let stableFrames = 0;
      const attemptFocus = () => {
        const preferredView = `[data-task-view="${taskViewId(fallbackGroup, currentTaskId)}"] `;
        const taskControl = [
          ...document.querySelectorAll<HTMLElement>(`${preferredView}${controlSelector}`),
          ...document.querySelectorAll<HTMLElement>(
            `[data-task-id="${currentTaskId}"] ${controlSelector}`
          )
        ].find((candidate) => candidate.getClientRects().length > 0);
        if (taskControl) {
          const activeElement = document.activeElement;
          if (taskControl !== focusedControl) {
            taskControl.focus();
            focusedControl = taskControl;
            stableFrames = 0;
          } else if (
            activeElement === document.body ||
            activeElement === document.documentElement ||
            activeElement === null
          ) {
            taskControl.focus();
            stableFrames = 0;
          } else if (activeElement !== taskControl) {
            return;
          } else {
            stableFrames += 1;
            if (stableFrames >= 8) return;
          }
        } else {
          focusedControl = null;
          stableFrames = 0;
        }
        remainingAttempts -= 1;
        if (remainingAttempts > 0) {
          requestAnimationFrame(attemptFocus);
        } else if (useGroupFallback) {
          focusGroupFallback(fallbackGroup);
        }
      };
      requestAnimationFrame(attemptFocus);
    },
    [focusGroupFallback, resolveTaskId]
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: history restoration intentionally reads the latest mutable task stores.
  useEffect(() => {
    function restoreInspectorFromHistory(taskId: string): boolean {
      const resolvedTaskId = resolvePlannerTaskId(taskId, resolvedTaskIdsRef.current);
      const task = findTask(groupsRef.current, resolvedTaskId);
      if (!task) return false;
      inspectedTaskFocusTargetRef.current = "card";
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
      blurTaskInspectorFocus();
      setInspectedTask(null);
      const fallbackGroup = taskGroup(closingTask);
      if (inspectedTaskFocusTargetRef.current === "timeline") {
        focusTimelineTask(closingTask.id, fallbackGroup);
      } else {
        focusTask(closingTask.id, fallbackGroup);
      }
      inspectedTaskFocusTargetRef.current = "card";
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
  }, [focusTask, focusTimelineTask, setInspectedTask]);

  useEffect(() => {
    const activeTaskId = activeInspectedTask?.id;
    const urlTaskId = taskInspectorUrlTaskId(window.location.href);
    const historyTaskId = taskInspectorHistoryTaskId(window.history.state);
    if (!activeTaskId || !urlTaskId) return;
    if (activeTaskId === urlTaskId && activeTaskId === historyTaskId) return;
    replaceTaskInspectorHistory(activeTaskId);
  }, [activeInspectedTask?.id]);

  async function createTask(
    input: CreateTaskInput,
    options: {
      openDetails?: boolean;
      attachments?: TaskAttachmentDraft[];
      projection?: Partial<
        Pick<PlannerTask, "listId" | "organizationSortKey" | "labels" | "labelIds">
      >;
      /**
       * Called when the task was created locally but its List or labels did not commit. The retry
       * re-applies only those steps to `taskId`, the same task. Without it, a notice explains what
       * is missing.
       */
      onDetailsIncomplete?: (
        failures: readonly LocalTaskDetailFailure[],
        retry: () => Promise<LocalTaskDetailsResult>,
        taskId: string
      ) => void;
      /**
       * The selected List's labels, which the capture queues with its create while it can
       * (`captureTask`); `onListLabelsQueued` then says nothing is left to apply after the create.
       */
      listLabelIds?: readonly string[];
      onListLabelsQueued?: () => void;
    } = {}
  ): Promise<PlannerTask | undefined> {
    if (!ensureWritable()) return;
    let createdInReplica = false;

    const group =
      input.plannedDate ??
      (input.backlogWeekStart ? weeklyBacklogGroup(input.backlogWeekStart) : BRAINDUMP_GROUP);
    const destination = groupsRef.current[group] ?? [];
    const firstDestinationTask = destination[0];
    const optimisticTask: PlannerTask = {
      id: createTaskId(),
      title: input.title,
      notes: input.notes,
      plannedMinutes: input.plannedMinutes,
      plannedStartMinutes: input.plannedStartMinutes ?? null,
      priority: input.priority,
      plannedDate: input.plannedDate,
      backlogWeekStart: input.backlogWeekStart,
      dueDate: input.dueDate ?? null,
      dueTime: input.dueTime ?? null,
      completed: false,
      rolloverCount: 0,
      createdAt: new Date().toISOString(),
      sortKey: firstDestinationTask ? firstDestinationTask.sortKey - 1024 : 1024,
      organizationSortKey:
        group === BRAINDUMP_GROUP
          ? firstDestinationTask?.organizationSortKey != null
            ? firstDestinationTask.organizationSortKey - 1024
            : 1024
          : undefined,
      ...options.projection
    };
    const keys = [
      taskQueueKey(optimisticTask.id),
      plannerListKey(input.plannedDate, input.backlogWeekStart)
    ];
    const mutationId = beginMutation({ kind: "create", task: optimisticTask }, keys);
    const automaticDurationExpected =
      automaticDurationPendingEnabled && optimisticTask.plannedMinutes == null;
    if (automaticDurationExpected) automaticDurationProgress.begin(optimisticTask.id);
    let incompleteDetails: LocalTaskDetailsResult | null = null;

    try {
      const saved = await enqueueMutationRef.current(keys, async () => {
        if (usesReplica) {
          // The task, its List, and its global labels commit as one replica write; an unavailable
          // List fails first, and a List whose version is unknown is left out and reported with a
          // retry for the same task.
          const details = await captureTask(
            { replica: currentReplica() },
            {
              ...input,
              id: optimisticTask.id,
              listId: options.projection?.listId ?? null,
              labelIds: [...(options.projection?.labelIds ?? []), ...(options.listLabelIds ?? [])]
            },
            {
              labelsById: options.listLabelIds?.length ? allTaskLabelsById : quickAddLabelsById,
              listAvailable: (listId) => quickAddLists.some(({ id }) => id === listId),
              listVersion: currentListVersion
            }
          );
          createdInReplica = true;
          if (details.listLabelsQueued) options.onListLabelsQueued?.();
          if (details.retry) incompleteDetails = details;
          return details.task;
        }
        return mutations?.onCreateTask
          ? mutations.onCreateTask(input)
          : usesLiveMutationTransport
            ? postTask(input).then(async (created) => {
                if (input.plannedStartMinutes == null) return created;
                return patchTimelineStart(created, input.plannedStartMinutes);
              })
            : undefined;
      });
      if (saved) {
        resolvedTaskIdsRef.current.set(optimisticTask.id, saved.id);
        setResolvedTaskIds(new Map(resolvedTaskIdsRef.current));
      }
      if (automaticDurationExpected && saved && !createdInReplica) {
        automaticDurationProgress.cancel([optimisticTask.id, saved.id]);
      }
      let authoritativeTask = saved ?? optimisticTask;
      let attachmentUploadFailed = false;
      if (options.attachments?.length) {
        if (mode === "live" && user.id && saved && createdInReplica) {
          const attachmentDrafts = [...options.attachments];
          const attachmentOwnerId = user.id;
          const attachmentTaskId = saved.id;
          void uploadCaptureAttachments(
            currentReplica(),
            attachmentOwnerId,
            attachmentTaskId,
            attachmentDrafts
          )
            .then((result) => {
              const preview = result.attachments.find(({ contentType }) =>
                contentType.startsWith("image/")
              );
              if (preview) {
                updateAdvancedTaskMetadata(attachmentTaskId, {
                  attachmentPreview: {
                    id: preview.id,
                    filename: preview.filename,
                    contentType: preview.contentType
                  }
                });
              }
              if (result.failures.length > 0) {
                setNotice(
                  "The task was created, but one or more attachments could not be uploaded. Add the failed files again from task details."
                );
              }
            })
            .catch(() => {
              setNotice(
                "The task was created, but one or more attachments could not be uploaded. Add the failed files again from task details."
              );
            });
        } else if (mode === "live" && user.id && saved) {
          try {
            const result = await attachDraftsToTask(user.id, saved.id, options.attachments);
            const preview = result.attachments.find(({ contentType }) =>
              contentType.startsWith("image/")
            );
            if (preview) {
              authoritativeTask = {
                ...authoritativeTask,
                attachmentPreview: {
                  id: preview.id,
                  filename: preview.filename,
                  contentType: preview.contentType
                }
              };
            }
            attachmentUploadFailed = result.failures.length > 0;
          } catch {
            attachmentUploadFailed = true;
          }
        } else if (mode === "live") {
          attachmentUploadFailed = true;
        }
      }
      confirmMutation(mutationId, [authoritativeTask]);
      if (usesReplica && !(createdInReplica && options.attachments?.length)) void syncReplica();
      const incomplete = incompleteDetails as LocalTaskDetailsResult | null;
      if (incomplete?.retry) {
        if (options.onDetailsIncomplete) {
          options.onDetailsIncomplete(
            incomplete.failures,
            incomplete.retry,
            saved?.id ?? optimisticTask.id
          );
        } else {
          setNotice(localTaskDetailFailureMessage(input.title, incomplete.failures));
        }
      }
      setActionAnnouncement(
        attachmentUploadFailed
          ? `Created ${input.title} in ${taskGroupLabel(group)}, but its attachments still need to be added.`
          : input.plannedStartMinutes != null
            ? `Created ${input.title} in ${taskGroupLabel(group)} at ${formatTimelineTime(input.plannedStartMinutes)}.`
            : `Created ${input.title} in ${taskGroupLabel(group)}.`
      );
      if (attachmentUploadFailed) {
        setNotice(
          "The task was created, but one or more attachments could not be uploaded. Add the failed files again from task details."
        );
      }
      if (options.openDetails) openInspectTask(authoritativeTask, group);
      return authoritativeTask;
    } catch (error) {
      // A List label the capture queued with its create was refused, so nothing was created.
      if (error instanceof TaskListLabelsChoiceError) setNotice(error.message);
      failMutation(mutationId);
      automaticDurationProgress.cancel(optimisticTask.id);
      if (inspectedTaskRef.current?.id === optimisticTask.id) {
        focusTaskComposer(group === BRAINDUMP_GROUP ? null : group);
      }
      throw new Error("Task creation failed");
    }
  }

  async function createScheduledTimelineTask(input: {
    title: string;
    startMinutes: number;
    durationMinutes: number;
  }): Promise<{ taskId: string }> {
    if (readOnly || placementControlsDisabled || !selectedPlannerGroupLoaded) {
      throw new Error("Task creation failed");
    }
    const created = await createTask({
      title: input.title,
      plannedMinutes: input.durationMinutes,
      plannedStartMinutes: input.startMinutes,
      priority: "none",
      plannedDate: selectedDate,
      backlogWeekStart: null
    });
    if (!created) throw new Error("Task creation failed");
    return { taskId: created.id };
  }

  async function loadCompletedBraindump(): Promise<void> {
    if (completedBraindumpStatus === "loading" || completedBraindumpStatus === "loaded") return;
    if (completedBraindumpLoadRef.current) return completedBraindumpLoadRef.current;

    if (usesReplica && !offlineQuickAdd.online) {
      setCompletedBraindumpStatus("loaded");
      return;
    }

    const request = (async () => {
      setCompletedBraindumpStatus("loading");
      try {
        const completedTasks = await fetchCompletedBraindumpTasks();
        setMutationState((current) => appendPlannerRangePage(current, completedTasks, dates));
        setCompletedBraindumpStatus("loaded");
      } catch {
        setCompletedBraindumpStatus("error");
      } finally {
        completedBraindumpLoadRef.current = null;
      }
    })();
    completedBraindumpLoadRef.current = request;
    return request;
  }

  function collapseBraindump() {
    setBraindumpCollapsed(true);
    focusBraindumpToggle();
  }

  async function createQuickTask(
    value: QuickAddValue,
    operationKeys: QuickAddOperationKeys,
    attachments: TaskAttachmentDraft[] = [],
    options: { openDetails?: boolean; source?: "quick-add" | "contextual" } = {},
    externalSource: AvailableWorkItem | null = null
  ): Promise<QuickAddSubmitResult> {
    if (!ensureWritable()) throw new Error("Quick Add is unavailable.");
    if (externalSource) {
      if (quickAddOffline || mode !== "live") {
        throw new Error("GitHub task creation requires an online authenticated session.");
      }
      const placement = placementForGroup(value.plannedDestination ?? BRAINDUMP_GROUP);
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
        if (!user.id) throw new Error("Attachment ownership is unavailable.");
        const result = await attachDraftsToTask(user.id, output.taskId, pendingAttachments);
        pendingAttachments = result.failures.map(({ draft }) => draft);
        const preview = result.attachments.find(({ contentType }) =>
          contentType.startsWith("image/")
        );
        if (preview) {
          updateAdvancedTaskMetadata(output.taskId, {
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
    if (usesReplica) {
      // Files are saved on this device before the task exists; a refused file keeps the task text.
      await saveCaptureFiles(currentReplica(), attachments);
      const placement = placementForGroup(value.plannedDestination ?? BRAINDUMP_GROUP);
      const selectedListId = value.listId;
      const { globalLabels, listLabels } = partitionCaptureLabels(
        value.labelIds,
        selectedListId,
        allTaskLabelsById
      );
      let detailsFollowUp: QuickAddFollowUp | null = null;
      let listLabelsQueued = false;
      const createdTask = await createTask(
        {
          title: value.title,
          plannedMinutes: value.plannedMinutes ?? undefined,
          priority: value.priority,
          plannedDate: placement.plannedDate,
          backlogWeekStart: placement.backlogWeekStart,
          dueDate: value.dueDate,
          dueTime: value.dueTime
        },
        {
          openDetails: options.openDetails,
          attachments,
          projection: {
            listId: value.listId,
            labelIds: globalLabels.map(({ id }) => id),
            labels: globalLabels.map(({ name }) => name)
          },
          listLabelIds: listLabels.map(({ id }) => id),
          onListLabelsQueued: () => {
            listLabelsQueued = true;
          },
          // The task exists; retrying finishes its List or labels instead of creating another.
          onDetailsIncomplete: (failures, retry, taskId) => {
            // List labels left out with their List follow it on the same retry.
            const listId = selectedListId;
            const applyListLabels =
              failures.includes("List labels") && listId
                ? () =>
                    applyCaptureListLabels(currentReplica(), {
                      taskId,
                      listId,
                      labels: listLabels,
                      idempotencyKey: operationKeys.labelAssignmentIdempotencyKey
                    })
                : undefined;
            const retryDetails = retryCaptureDetails(
              value.title,
              retry,
              undefined,
              applyListLabels
            );
            detailsFollowUp = {
              id: `quick-add-details:${value.title}:${Date.now()}`,
              message: localTaskDetailFailureMessage(value.title, failures),
              retry: async () => {
                await retryDetails();
                void syncReplica();
              }
            };
          }
        }
      );
      setNotice(null);
      const incompleteFollowUp = detailsFollowUp as QuickAddFollowUp | null;
      if (incompleteFollowUp) return { followUp: incompleteFollowUp };
      // List labels queued with the create need nothing more.
      if (createdTask && selectedListId && listLabels.length > 0 && !listLabelsQueued) {
        const applyListLabels = () =>
          assignCaptureListLabels(currentReplica(), {
            taskId: createdTask.id,
            listId: selectedListId,
            labelIds: listLabels.map(({ id }) => id),
            idempotencyKey: operationKeys.labelAssignmentIdempotencyKey
          });
        try {
          await applyListLabels();
        } catch {
          return {
            followUp: {
              id: `quick-add-list-labels:${createdTask.id}`,
              message: `${createdTask.title} was created, but its List labels still need to be applied.`,
              retry: applyListLabels
            }
          };
        }
      }
      return;
    }
    if (quickAddOffline) {
      if (!offlineCaptureEnabled) {
        setNotice("Offline capture requires the current authenticated account.");
        throw new Error("Offline capture has no authenticated account authority.");
      }
      if (mode === "mock") {
        await createTask({
          title: value.title,
          plannedMinutes: undefined,
          priority: "none",
          plannedDate: null,
          backlogWeekStart: null
        });
        setNotice(null);
        setActionAnnouncement(`Saved ${value.title} on this device.`);
        return;
      }
      const result = await offlineQuickAdd.capture(value.title);
      if (!result.ok) {
        setNotice(result.error.message);
        throw result.error;
      }
      setNotice(null);
      setActionAnnouncement(`Saved ${value.title} on this device, waiting to sync.`);
      return;
    }

    const placement = placementForGroup(value.plannedDestination ?? BRAINDUMP_GROUP);
    const coreInput: CreateTaskInput = {
      title: value.title,
      plannedMinutes: value.plannedMinutes ?? undefined,
      priority: value.priority,
      plannedDate: placement.plannedDate,
      backlogWeekStart: placement.backlogWeekStart
    };

    let savedTask: PlannerTask;
    const usesCanonicalQuickAdd = usesLiveMutationTransport && !mutations?.onCreateTask;
    if (usesCanonicalQuickAdd) {
      const response = await fetch("/api/task-system/tasks", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          mutationId: operationKeys.createMutationId,
          ...coreInput,
          listId: value.listId,
          dueDate: value.dueDate,
          dueTime: value.dueTime
        })
      });
      savedTask = taskSystemTaskToPlannerTask(
        (await readJson<{ task: TaskSystemTaskPayload }>(response)).task
      );
    } else {
      const returned = await mutations?.onCreateTask?.(coreInput);
      const organizationTasks = groupsRef.current[BRAINDUMP_GROUP] ?? [];
      const planningTasks = groupsRef.current[value.plannedDestination ?? BRAINDUMP_GROUP] ?? [];
      const firstPlanningTask = planningTasks[0];
      const firstOrganizationTask = organizationTasks[0];
      savedTask = returned ?? {
        id: createTaskId(),
        ...coreInput,
        listId: value.listId,
        dueDate: value.dueDate,
        dueTime: value.dueTime,
        completed: false,
        rolloverCount: 0,
        createdAt: new Date().toISOString(),
        sortKey: firstPlanningTask ? firstPlanningTask.sortKey - 1024 : 1024,
        organizationSortKey:
          firstOrganizationTask?.organizationSortKey != null
            ? firstOrganizationTask.organizationSortKey - 1024
            : 1024,
        version: 1
      };
    }

    let submitResult: QuickAddSubmitResult = undefined;
    let retryLabels: (() => Promise<void>) | null = null;
    if (value.labelIds.length > 0 && usesCanonicalQuickAdd) {
      const createdTask = savedTask;
      const applyLabels = async () => {
        const assignment = await assignQuickAddLabels({
          taskId: createdTask.id,
          expectedTaskVersion: createdTask.version ?? 0,
          labelIds: value.labelIds,
          idempotencyKey: operationKeys.labelAssignmentIdempotencyKey
        });
        window.dispatchEvent(
          new CustomEvent("uredan:task-system-changed", {
            detail: { taskId: createdTask.id }
          })
        );
        return assignment;
      };
      try {
        const assignment = await applyLabels();
        savedTask = {
          ...savedTask,
          version: assignment.taskVersion,
          labelIds: assignment.labels.map(({ id }) => id),
          labels: assignment.labels.map(({ name }) => name)
        };
      } catch {
        retryLabels = async () => {
          await applyLabels();
          setActionAnnouncement(`Applied labels to ${createdTask.title}.`);
        };
      }
    } else if (value.labelIds.length > 0) {
      savedTask = {
        ...savedTask,
        labelIds: [...value.labelIds],
        labels: value.labelIds.flatMap((labelId) => {
          const label = quickAddLabels.find(({ id }) => id === labelId);
          return label ? [label.name] : [];
        })
      };
    }

    let retryAttachments: (() => Promise<void>) | null = null;
    if (attachments.length > 0 && usesCanonicalQuickAdd) {
      const createdTask = savedTask;
      let pendingAttachments = [...attachments];
      const attachFiles = async () => {
        if (!user.id) throw new Error("Attachment ownership is unavailable.");
        const result = await attachDraftsToTask(user.id, createdTask.id, pendingAttachments);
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
      };
      try {
        await attachFiles();
      } catch {
        retryAttachments = attachFiles;
      }
    }
    const followUpMessage =
      retryLabels && retryAttachments
        ? `${savedTask.title} was created, but its labels and attachments still need to be applied.`
        : retryLabels
          ? `${savedTask.title} was created, but its labels still need to be applied.`
          : retryAttachments
            ? `${savedTask.title} was created, but its attachments still need to be uploaded.`
            : null;
    if (followUpMessage) {
      submitResult = {
        followUp: {
          id: `quick-add-follow-up:${savedTask.id}`,
          message: followUpMessage,
          retry: async () => {
            await retryLabels?.();
            await retryAttachments?.();
          }
        }
      };
    }

    const keys = [
      taskQueueKey(savedTask.id),
      plannerListKey(savedTask.plannedDate, savedTask.backlogWeekStart),
      plannerOrganizationKey()
    ];
    const mutationId = beginMutation({ kind: "create", task: savedTask }, keys);
    confirmMutation(mutationId, [savedTask]);
    setNotice(null);
    setActionAnnouncement(
      submitResult?.followUp
        ? `Created ${savedTask.title}${options.source === "contextual" ? ` in ${taskGroupLabel(taskGroup(savedTask))}` : " with Quick Add"}. Some task details still need to be applied.`
        : `Created ${savedTask.title}${options.source === "contextual" ? ` in ${taskGroupLabel(taskGroup(savedTask))}` : " with Quick Add"}.`
    );
    if (options.openDetails) openInspectTask(savedTask, taskGroup(savedTask));
    return submitResult;
  }

  async function createContextualTask(
    destination: string,
    title: string,
    options: TaskComposerSubmitOptions,
    operationKeys: TaskComposerOperationKeys
  ): Promise<QuickAddSubmitResult> {
    if (
      !usesReplica &&
      (quickAddOffline || (options.listId === null && options.labelIds.length === 0))
    ) {
      const placement = placementForGroup(destination);
      await createTask(
        {
          title,
          plannedMinutes: options.plannedMinutes ?? undefined,
          priority: options.priority,
          plannedDate: placement.plannedDate,
          backlogWeekStart: placement.backlogWeekStart,
          dueDate: options.dueDate,
          dueTime: null
        },
        {
          openDetails: options.openDetails,
          attachments: options.attachments,
          projection: {
            listId: options.listId,
            labelIds: options.labelIds,
            labels: options.labelIds.flatMap((labelId) => {
              const label = quickAddLabelsById.get(labelId);
              return label ? [label.name] : [];
            })
          }
        }
      );
      return;
    }

    return createQuickTask(
      {
        title,
        listId: options.listId,
        plannedDestination: destination === BRAINDUMP_GROUP ? null : destination,
        dueDate: options.dueDate,
        dueTime: null,
        priority: options.priority,
        plannedMinutes: options.plannedMinutes,
        labelIds: options.labelIds
      },
      operationKeys,
      options.attachments,
      { openDetails: options.openDetails, source: "contextual" }
    );
  }

  /**
   * Duplicate as one local command (ADR 0025, LF-38): the shared capture command commits the copy,
   * its List, and its global labels to the replica first. The checklist and List-scoped labels,
   * which the replica cannot express yet, follow online once the copy's create is acknowledged and
   * never block it (LF-10).
   *
   * Planner-specific: the copy shows at once at the top of its group, as a Planner create does,
   * and its replica write queues behind earlier mutations of that group, so copies save in the
   * order they are shown. Planner also reports a List this device does not know instead of
   * offering the command's `retryList`, which Tasks offers.
   */
  async function duplicateTaskLocally(source: PlannerTask, placement: string): Promise<void> {
    const showDuplicateWarning = (description: string) =>
      showPlannerNotification(() => {
        notifications.warning("Task duplicated with fewer details", {
          id: "planner-task-duplicate-details",
          description
        });
      });
    const copyId = createTaskId();
    const { globalLabels } = partitionDuplicateLabels(
      source,
      replicaRef.current?.getSnapshot().tasks.find(({ id }) => id === source.id) ?? null,
      allTaskLabelsById
    );
    const firstInGroup = (groupsRef.current[placement] ?? [])[0];
    const optimisticCopy: PlannerTask = {
      id: copyId,
      title: source.title,
      notes: source.notes,
      plannedMinutes: source.plannedMinutes,
      plannedStartMinutes: null,
      priority: source.priority,
      plannedDate: source.plannedDate,
      backlogWeekStart: source.backlogWeekStart,
      dueDate: source.dueDate ?? null,
      dueTime: source.dueDate ? (source.dueTime ?? null) : null,
      completed: false,
      rolloverCount: 0,
      createdAt: new Date().toISOString(),
      sortKey: firstInGroup ? firstInGroup.sortKey - 1024 : 1024,
      organizationSortKey:
        placement === BRAINDUMP_GROUP
          ? firstInGroup?.organizationSortKey != null
            ? firstInGroup.organizationSortKey - 1024
            : 1024
          : undefined,
      listId:
        source.listId && quickAddLists.some(({ id }) => id === source.listId)
          ? source.listId
          : null,
      labelIds: globalLabels.map(({ id }) => id),
      labels: globalLabels.map(({ name }) => name)
    };
    const keys = [
      taskQueueKey(copyId),
      plannerListKey(source.plannedDate, source.backlogWeekStart)
    ];
    const mutationId = beginMutation({ kind: "create", task: optimisticCopy }, keys);
    const automaticDurationExpected =
      automaticDurationPendingEnabled && source.plannedMinutes == null;
    if (automaticDurationExpected) automaticDurationProgress.begin(copyId);
    let duplicate: DuplicateTaskResult;
    try {
      duplicate = await enqueueMutationRef.current(keys, () =>
        duplicateTaskCommand(
          { replica: currentReplica() },
          {
            source,
            id: copyId,
            labelsById: allTaskLabelsById,
            listVersion: (listId) => quickAddLists.find(({ id }) => id === listId)?.version ?? null
          }
        )
      );
    } catch {
      failMutation(mutationId);
      automaticDurationProgress.cancel(copyId);
      if (inspectedTaskRef.current?.id === copyId) {
        focusTaskComposer(placement === BRAINDUMP_GROUP ? null : placement);
      }
      showPlannerNotification(() => {
        notifications.error("Task wasn’t duplicated", {
          id: "planner-task-duplicate",
          description: "The original task was not changed. Try again."
        });
      });
      return;
    }
    confirmMutation(mutationId, [duplicate.task]);
    void syncReplica();
    setActionAnnouncement(`Duplicated ${source.title} in ${taskGroupLabel(placement)}.`);
    // The local preview replica has no server-only details to copy.
    if (mode !== "live") return;
    const { failures, needsServerDetails } = duplicate;
    if (!offlineQuickAdd.online) {
      if (failures.length > 0) showDuplicateWarning(duplicateFailureDescription(failures));
      else if (needsServerDetails) showDuplicateWarning(duplicateOfflineDescription());
      return;
    }
    const copy = duplicate.task;
    void duplicate
      .copyServerDetails({
        prepareDuplicate: () => synchronizeCanonicalTask(copy),
        createId: createTaskId
      })
      .then((serverFailures) => {
        if (needsServerDetails) void syncReplica();
        const allFailures = [...failures, ...serverFailures];
        if (allFailures.length > 0) showDuplicateWarning(duplicateFailureDescription(allFailures));
      });
  }

  async function duplicateTask(task: PlannerTask): Promise<void> {
    if (!ensureWritable()) return;
    const source = currentTask(task);
    const placement = taskGroup(source);

    if (usesReplica) {
      await duplicateTaskLocally(source, placement);
      return;
    }
    if (quickAddOffline) return;

    if (!usesLiveMutationTransport || mutations?.onCreateTask) {
      try {
        await createTask(
          {
            title: source.title,
            notes: source.notes,
            plannedMinutes: source.plannedMinutes,
            plannedStartMinutes: null,
            priority: source.priority,
            plannedDate: source.plannedDate,
            backlogWeekStart: source.backlogWeekStart,
            dueDate: source.dueDate,
            dueTime: source.dueTime
          },
          {
            projection: {
              listId: source.listId ?? null,
              labels: [...(source.labels ?? [])],
              labelIds: [...(source.labelIds ?? [])]
            }
          }
        );
        setActionAnnouncement(`Duplicated ${source.title} in ${taskGroupLabel(placement)}.`);
      } catch {
        showPlannerNotification(() => {
          notifications.error("Task wasn’t duplicated", {
            id: "planner-task-duplicate",
            description: "The original task was not changed. Try again."
          });
        });
      }
      return;
    }

    try {
      const sourceLabelIds = source.labelIds ?? [];
      const { task: duplicated, metadataFailures } = await duplicateCanonicalTask({
        source,
        globalLabelIds: sourceLabelIds.filter((labelId) => !allTaskLabelsById.get(labelId)?.listId),
        listLabelIds: sourceLabelIds.filter((labelId) =>
          Boolean(allTaskLabelsById.get(labelId)?.listId)
        ),
        createId: createTaskId
      });

      const keys = [
        taskQueueKey(duplicated.id),
        plannerListKey(duplicated.plannedDate, duplicated.backlogWeekStart),
        plannerOrganizationKey()
      ];
      const mutationId = beginMutation({ kind: "create", task: duplicated }, keys);
      confirmMutation(mutationId, [duplicated]);
      setActionAnnouncement(`Duplicated ${source.title} in ${taskGroupLabel(placement)}.`);

      if (metadataFailures.length > 0) {
        showPlannerNotification(() => {
          notifications.warning("Task duplicated with fewer details", {
            id: "planner-task-duplicate",
            description: `Its ${metadataFailures.join(" and ")} could not be copied. The original task was not changed.`
          });
        });
      }
    } catch {
      showPlannerNotification(() => {
        notifications.error("Task wasn’t duplicated", {
          id: "planner-task-duplicate",
          description: "The original task was not changed. Try again."
        });
      });
    }
  }

  async function retryOfflineCapture(itemId: string) {
    try {
      await offlineQuickAdd.retry(itemId);
      setNotice(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The local capture could not be retried.");
    }
  }

  async function copyOfflineCapture(title: string) {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(title);
      setNotice("Copied the device-local task title.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The local title could not be copied.");
    }
  }

  async function deleteOfflineCapture(itemId: string) {
    const item = offlineQuickAdd.items.find((candidate) => candidate.id === itemId);
    if (!item) return;
    try {
      await offlineQuickAdd.deleteCapture(itemId);
      setOfflineDeleteUndo({ id: item.id, title: item.title });
      setNotice(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The local capture could not be deleted.");
    }
  }

  // `offlineQuickAdd` is a new object on every render, but its `undoDelete` is stable, so the
  // notification below is published once for each deleted capture and each failed Undo.
  const undoOfflineDelete = offlineQuickAdd.undoDelete;
  const undoOfflineCaptureDelete = useCallback(async () => {
    if (!offlineDeleteUndo) return;
    try {
      await undoOfflineDelete(offlineDeleteUndo.id);
      setOfflineDeleteUndo(null);
      setNotice(null);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "The local capture could not be restored."
      );
      // Nothing else in Planner can restore the capture, so a new object publishes the closed
      // notification again, unless the capture was restored or another was deleted meanwhile.
      setOfflineDeleteUndo((current) =>
        current?.id === offlineDeleteUndo.id ? { ...current } : current
      );
    }
  }, [offlineDeleteUndo, undoOfflineDelete]);

  useEffect(() => {
    if (!offlineDeleteUndo) {
      notifications.dismiss("planner-offline-delete-undo");
      return;
    }
    showPlannerNotification(() => {
      notifications.action(`Deleted “${offlineDeleteUndo.title}” from this device`, {
        id: "planner-offline-delete-undo",
        action: {
          label: "Undo",
          onClick: () => {
            notifications.dismiss("planner-offline-delete-undo");
            void undoOfflineCaptureDelete();
          }
        }
      });
    });
  }, [offlineDeleteUndo, showPlannerNotification, undoOfflineCaptureDelete]);

  async function updateTask(task: PlannerTask, values: UpdateTaskInput): Promise<void> {
    if (!ensureWritable()) return;
    const selectedTask = currentTask(task);
    const taskId = selectedTask.id;
    // A duration the user chooses is authoritative for this card, so the
    // automatic estimate stops being announced as pending.
    if (values.plannedMinutes !== undefined) automaticDurationProgress.cancel([task.id, taskId]);
    const keys = [
      taskQueueKey(taskId),
      plannerListKey(selectedTask.plannedDate, selectedTask.backlogWeekStart)
    ];
    const mutationId = beginMutation(
      {
        kind: "update",
        taskId,
        values: toOptimisticTaskUpdate(values)
      },
      keys
    );

    try {
      const saved = await enqueueMutationRef.current(keys, async () => {
        const persistedTaskId = resolveTaskId(taskId);
        const persistedTask = currentTask({ ...selectedTask, id: persistedTaskId });
        if (usesReplica && replicaHasTask(persistedTaskId)) {
          await updateTaskFields(
            { replica: currentReplica() },
            { taskId: persistedTaskId, values }
          );
          return undefined;
        }
        if (mutations?.onUpdateTask) return mutations.onUpdateTask(persistedTaskId, values);
        if (persistedTask.parentTaskId) {
          return mode === "mock"
            ? {
                ...persistedTask,
                ...toOptimisticTaskUpdate(values),
                version: (persistedTask.version ?? 0) + 1
              }
            : patchTask(persistedTask, { action: "update", values });
        }
        return usesLiveMutationTransport
          ? patchTask(persistedTask, { action: "update", values })
          : undefined;
      });
      confirmMutation(mutationId, saved ? [saved] : []);
      if (saved) mergeInspectedTaskResult(saved);
      if (usesReplica) void syncReplica();
      setActionAnnouncement(`Saved changes to ${values.title ?? selectedTask.title}.`);
    } catch (error) {
      failMutation(mutationId);
      reconcileTaskSystemConflict(error, { draftPreserved: true, contextual: true });
      throw error instanceof Error ? error : new Error("Task update failed");
    }
  }

  async function unlinkTaskCalendarOrigin(task: PlannerTask): Promise<void> {
    if (!ensureWritable() || !task.origin) return;
    const selectedTask = currentTask(task);
    const selectedOrigin = selectedTask.origin ?? task.origin;
    const keys = [
      taskQueueKey(selectedTask.id),
      plannerListKey(selectedTask.plannedDate, selectedTask.backlogWeekStart)
    ];

    if (selectedOrigin.kind === "github" || selectedOrigin.kind === "gmail") {
      const provider = selectedOrigin.kind === "gmail" ? "Gmail" : "GitHub";
      const optimistic = { ...selectedTask, origin: undefined };
      const mutationId = beginMutation(
        { kind: "update", taskId: selectedTask.id, values: {} },
        keys
      );
      confirmMutation(mutationId, [optimistic]);
      mergeInspectedTaskResult(optimistic);

      const restoreLink = (announcement: string) => {
        const current = currentTask(optimistic);
        const restored = { ...current, origin: selectedOrigin };
        const restoreMutationId = beginMutation(
          { kind: "update", taskId: selectedTask.id, values: {} },
          keys
        );
        confirmMutation(restoreMutationId, [restored]);
        mergeInspectedTaskResult(restored);
        setActionAnnouncement(announcement);
      };
      const notificationId = `planner-${selectedOrigin.kind}-unlink-${selectedTask.id}`;
      pendingGithubUnlinksRef.current.get(selectedTask.id)?.cancel();
      const pending = scheduleGithubExternalSourceUnlink({
        taskId: selectedTask.id,
        linkId: selectedOrigin.kind === "gmail" ? selectedOrigin.linkId : undefined,
        expectedLinkVersion: selectedOrigin.linkVersion,
        idempotencyKey: crypto.randomUUID(),
        mock: mode === "mock",
        onCommitted: () => {
          pendingGithubUnlinksRef.current.delete(selectedTask.id);
          if (selectedOrigin.kind === "github") void availableWork.retry();
        },
        onFailure: () => {
          pendingGithubUnlinksRef.current.delete(selectedTask.id);
          restoreLink(`Restored the ${provider} link for ${selectedTask.title}.`);
          notifications.error(`${provider} link wasn’t removed`, {
            id: `${notificationId}-failure`,
            description: "The confirmed source link was restored. Try again."
          });
        }
      });
      pendingGithubUnlinksRef.current.set(selectedTask.id, pending);
      showPlannerNotification(() => {
        notifications.action(`Removed the ${provider} link from ${selectedTask.title}`, {
          id: notificationId,
          duration: 5_000,
          action: {
            label: "Undo",
            onClick: () => {
              const active = pendingGithubUnlinksRef.current.get(selectedTask.id);
              if (!active?.cancel()) return;
              pendingGithubUnlinksRef.current.delete(selectedTask.id);
              notifications.dismiss(notificationId);
              restoreLink(`Restored the ${provider} link for ${selectedTask.title}.`);
            }
          }
        });
      });
      setActionAnnouncement(`Removed the ${provider} link from ${selectedTask.title}.`);
      return;
    }

    const mutationId = beginMutation({ kind: "update", taskId: selectedTask.id, values: {} }, keys);

    try {
      const saved = await enqueueMutationRef.current(keys, async () => {
        if (mode === "mock") {
          return {
            ...selectedTask,
            origin: undefined,
            version: (selectedTask.version ?? 0) + 1
          };
        }
        return patchTask(selectedTask, { action: "unlink_calendar_origin" });
      });
      confirmMutation(mutationId, [saved]);
      mergeInspectedTaskResult(saved);
      if (usesReplica) void syncReplica();
      requestCalendarEventsRefresh();
      setActionAnnouncement(`Unlinked ${selectedTask.title} from Google Calendar.`);
    } catch (error) {
      failMutation(mutationId);
      reconcileTaskSystemConflict(error, { contextual: true });
      throw error instanceof Error ? error : new Error("Source unlink failed");
    }
  }

  const updateAdvancedTaskMetadata = useCallback(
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
          | "status"
          | "statusOptions"
          | "workSessions"
        >
      >
    ) => {
      const currentTask = flattenTaskGroups(groupsRef.current).find((task) => task.id === taskId);
      const resolvedValues = {
        ...(!Object.hasOwn(values, "recurrenceStatus") &&
        currentTask?.recurrenceStatus !== undefined
          ? { recurrenceStatus: currentTask.recurrenceStatus }
          : {}),
        ...(!Object.hasOwn(values, "recurrencePreviewTemplate") &&
        currentTask?.recurrencePreviewTemplate !== undefined
          ? { recurrencePreviewTemplate: currentTask.recurrencePreviewTemplate }
          : {}),
        ...values
      };
      setMutationState((current) => mergePlannerTaskMetadata(current, taskId, resolvedValues));
      // Merged onto the server row the replica holds, never onto queued local edits.
      if (usesReplica) {
        void replicaRef.current
          ?.applyCanonicalTaskValues(taskId, resolvedValues)
          .catch(() => undefined);
      }
      const current = inspectedTaskRef.current;
      if (current?.id === taskId)
        setInspectedTask(mergeReportedTaskValues(current, resolvedValues));
    },
    [groupsRef, replicaRef, setInspectedTask, setMutationState, usesReplica]
  );

  const mergeChecklistCreatedTask = useCallback(
    async (task: PlannerTask) => {
      setMutationState((current) => ({
        ...current,
        authoritative: applyPlannerChange(current.authoritative, { kind: "create", task })
      }));
      await persistCanonicalTasks([task]).catch(() => undefined);
      setActionAnnouncement(`Created task ${task.title} from a checklist item.`);
    },
    [persistCanonicalTasks, setMutationState]
  );

  const mergeChecklistTaskChange = useCallback(
    (changedTask: PlannerTask) => {
      setMutationState((current) => ({
        ...current,
        authoritative: applyPlannerChange(current.authoritative, {
          kind: "create",
          task: changedTask
        })
      }));
      // A checklist card reports a change after Planner's own command saved it, which already
      // wrote the replica; its echo carries a provisional version, so it is not server state.
      const current = inspectedTaskRef.current;
      if (current?.id === changedTask.id) setInspectedTask({ ...current, ...changedTask });
    },
    [setInspectedTask, setMutationState]
  );

  function renderTaskChecklistControl(task: PlannerTask, disabled: boolean): ReactNode {
    const progress = task.checklistProgress;
    if (!progress) return null;
    const list = quickAddLists.find((candidate) => candidate.id === task.listId) ?? null;
    return (
      <TaskAdvancedProperties
        task={task}
        today={today}
        timeZone={user.timeZone}
        mode={mode}
        readOnly={disabled}
        online={mode === "mock" || offlineQuickAdd.online}
        display="checklist"
        prepareTask={prepareTaskForCanonicalMutation}
        list={list}
        planningOptions={taskDayOptions}
        dueOptions={quickAddDueOptions}
        currentMinutes={currentLocalMinutes}
        aiSuggestionsEnabled={aiTaskSuggestionsEnabled && !quickAddOffline}
        labelOptions={allTaskLabels}
        onTaskCreated={mergeChecklistCreatedTask}
        onOpenTask={(child) => openInspectTask(child, taskGroup(task))}
        onChecklistTaskChange={mergeChecklistTaskChange}
        onTaskMetadataChange={updateAdvancedTaskMetadata}
        checklistReplica={quickAddReplica}
        checklistTaskPersistence={{
          update: (child, values) => updateTask(child, values),
          setDue: (child, dueDate) =>
            setTaskDue(child, dueDate, dueDate ? (child.dueTime ?? null) : null),
          move: (child, destination) => moveTaskToGroup(child, destination),
          setScheduledTime: async (child, plannedStartMinutes) => {
            if (!child.plannedDate) {
              throw new Error("Plan this task for a day before setting its scheduled time.");
            }
            const saved = await setTimelineStart(child.id, plannedStartMinutes, child.plannedDate, {
              inlineFailure: true
            });
            if (!saved) {
              throw new Error("The scheduled time could not be changed. Try again.");
            }
          },
          setStatus: setTaskStatus,
          statusChoiceNeedsConnection: statusChoiceNeedsConnectionFor,
          statusPickerTask: statusPickerTaskFor,
          toggleLabel: toggleTaskLabel,
          toggleComplete: async (child, completed) => {
            if (child.completed === completed) return;
            await toggleTask(child, {
              celebrate: false,
              sound: false,
              notifyFailure: false
            });
          }
        }}
      />
    );
  }

  function renderTaskRecurrenceControl(task: PlannerTask, disabled: boolean): ReactNode {
    const recurrenceStatus =
      task.recurrenceStatus ??
      [...plannedRepeatVisibilityOverrides.values()].find(
        ({ preview }) => preview.sourceTaskId === task.id
      )?.sourceRecurrenceStatus;
    if (!recurrenceStatus) return null;
    return (
      <TaskRecurrencePopover taskTitle={task.title} status={recurrenceStatus} disabled={disabled}>
        <TaskAdvancedProperties
          task={{ ...task, recurrenceStatus }}
          today={today}
          timeZone={user.timeZone}
          mode={mode}
          readOnly={disabled}
          online={mode === "mock" || offlineQuickAdd.online}
          display="recurrence"
          recurrenceInitiallyEditing
          prepareTask={prepareTaskForCanonicalMutation}
          onTaskMetadataChange={updateAdvancedTaskMetadata}
        />
      </TaskRecurrencePopover>
    );
  }

  async function toggleTask(
    task: PlannerTask,
    options: {
      celebrate?: boolean;
      celebrationOrigin?: TaskCompletionOrigin;
      focusFailure?: boolean;
      notifyFailure?: boolean;
      sound?: boolean;
    } = {}
  ): Promise<boolean> {
    if (!ensureWritable()) return false;

    const selectedTask = currentTask(task);
    const completed = !selectedTask.completed;
    if (completed && options.sound !== false) prepareTaskCompletionSound();
    const keys = [taskQueueKey(selectedTask.id)];
    const mutationId = beginMutation(
      { kind: "update", taskId: selectedTask.id, values: { completed } },
      keys
    );

    let generatedNextOccurrence = false;
    try {
      const savedTasks = await enqueueMutationRef.current(keys, async () => {
        const persistedTaskId = resolveTaskId(selectedTask.id);
        if (usesReplica && !selectedTask.recurrenceStatus) {
          await setTaskCompletion(
            { replica: currentReplica() },
            { taskId: persistedTaskId, completed }
          );
          return [];
        }
        const persistedTask = currentTask({ ...selectedTask, id: persistedTaskId });
        if (mutations?.onToggleTask) {
          const saved = await mutations.onToggleTask(persistedTaskId, completed);
          return saved ? [saved] : [];
        }
        if (mutations?.onUpdateTask) {
          const saved = await mutations.onUpdateTask(persistedTaskId, { completed });
          return saved ? [saved] : [];
        }
        if (persistedTask.parentTaskId) {
          return mode === "mock"
            ? [
                {
                  ...persistedTask,
                  completed,
                  completedAt: completed ? new Date().toISOString() : null,
                  version: (persistedTask.version ?? 0) + 1
                }
              ]
            : [await patchTask(persistedTask, { action: "complete", completed })];
        }
        if (!usesLiveMutationTransport) return [];
        let completionTask = persistedTask;
        if (completed && persistedTask.recurrenceStatus) {
          const recurring = await transitionRecurringTask(persistedTask, "complete", {
            prepareTask: usesReplica ? synchronizeCanonicalTask : undefined
          });
          if (recurring.handled) {
            generatedNextOccurrence = Boolean(recurring.nextTask);
            return [recurring.closedTask, ...(recurring.nextTask ? [recurring.nextTask] : [])];
          }
          completionTask = recurring.closedTask;
        }
        return [
          await patchTask(completionTask, {
            action: "complete",
            completed
          })
        ];
      });
      confirmMutation(mutationId, savedTasks);
      const savedTask = savedTasks.find(({ id }) => id === selectedTask.id);
      if (savedTask) mergeInspectedTaskResult(savedTask);
      if (usesReplica) void syncReplica();
      setNotice(null);
      setActionAnnouncement(
        generatedNextOccurrence
          ? `${selectedTask.title} marked complete. The next occurrence was created.`
          : `${selectedTask.title} marked ${completed ? "complete" : "incomplete"}.`
      );
      if (completed) {
        if (options.celebrate !== false) {
          setCompletionCelebration((current) => ({
            burst: current.burst + 1,
            origin: options.celebrationOrigin
          }));
        }
        if (options.sound !== false) playTaskCompletionSound();
      }
      clearTaskSelection();
      return true;
    } catch (error) {
      failMutation(mutationId);
      const conflictMessage = reconcileTaskSystemConflict(error, { contextual: true });
      if (options.notifyFailure !== false) {
        showPlannerNotification(() => {
          notifications.error(conflictMessage ? "Task changed elsewhere" : "Task wasn’t changed", {
            id: "planner-task-toggle",
            description: conflictMessage ?? "Your latest planner changes were kept. Try again."
          });
        });
      }
      if (options.focusFailure !== false) {
        focusTaskControl(
          selectedTask.id,
          taskGroup(selectedTask),
          "[data-task-completion]:not([disabled])"
        );
      }
      return false;
    }
  }

  async function setTaskDue(
    task: PlannerTask,
    dueDate: string | null,
    dueTime: string | null
  ): Promise<void> {
    if (!ensureWritable()) return;

    const selectedTask = currentTask(task);
    const normalizedDueTime = dueDate ? dueTime : null;
    const keys = [taskQueueKey(selectedTask.id)];
    const mutationId = beginMutation(
      {
        kind: "update",
        taskId: selectedTask.id,
        values: { dueDate, dueTime: normalizedDueTime }
      },
      keys
    );

    try {
      const saved = await enqueueMutationRef.current(keys, async () => {
        const persistedTaskId = resolveTaskId(selectedTask.id);
        if (usesReplica) {
          return setTaskDueDate(
            { replica: currentReplica() },
            { taskId: persistedTaskId, dueDate, dueTime }
          );
        }
        const persistedTask = selectedTask.parentTaskId
          ? { ...selectedTask, id: persistedTaskId }
          : await synchronizeCanonicalTask({
              ...selectedTask,
              id: persistedTaskId
            });
        if (mutations?.onSetTaskDue) {
          return mutations.onSetTaskDue(persistedTaskId, dueDate, normalizedDueTime);
        }
        if (persistedTask.parentTaskId) {
          return mode === "mock"
            ? {
                ...persistedTask,
                dueDate,
                dueTime: normalizedDueTime,
                version: (persistedTask.version ?? 0) + 1
              }
            : patchTask(
                persistedTask,
                dueDate
                  ? { action: "set_due", dueDate, dueTime: normalizedDueTime }
                  : { action: "clear_due" }
              );
        }
        return usesLiveMutationTransport
          ? patchTask(
              persistedTask,
              dueDate
                ? { action: "set_due", dueDate, dueTime: normalizedDueTime }
                : { action: "clear_due" }
            )
          : undefined;
      });
      confirmMutation(mutationId, saved ? [saved] : []);
      if (saved) mergeInspectedTaskResult(saved);
      if (usesReplica) void syncReplica();
      setActionAnnouncement(
        dueDate
          ? `Due date set for ${selectedTask.title}.`
          : `Due date cleared for ${selectedTask.title}.`
      );
    } catch (error) {
      failMutation(mutationId);
      reconcileTaskSystemConflict(error, { draftPreserved: true, contextual: true });
      throw error instanceof Error ? error : new Error("The due date was not changed.");
    }
  }

  async function setTaskStatus(
    task: PlannerTask,
    status: NonNullable<PlannerTask["status"]>
  ): Promise<void> {
    if (!ensureWritable()) return;
    // ADR 0032 (2026-11-08 amendment): while the server advertises `set-status`, the choice is
    // queued in the replica and works offline; otherwise it keeps the online path.
    const statusContext =
      mode === "live" && usesReplica && replicaRef.current
        ? { replica: replicaRef.current, online: offlineQuickAdd.online }
        : null;
    if (
      mode === "live" &&
      (statusContext
        ? taskStatusRoute(statusContext, task.id) === "needs-connection"
        : quickAddOffline)
    ) {
      throw new Error("Connect to the internet to change status.");
    }
    const selectedTask = currentTask(task);
    if (selectedTask.status?.id === status.id) return;
    const completed = status.category === "complete";
    const becameCompleted = completed && !selectedTask.completed;
    if (becameCompleted) prepareTaskCompletionSound();
    const keys = [taskQueueKey(selectedTask.id)];
    const mutationId = beginMutation(
      {
        kind: "update",
        taskId: selectedTask.id,
        values: {
          completed,
          completedAt: completed ? (selectedTask.completedAt ?? new Date().toISOString()) : null,
          status
        }
      },
      keys
    );
    try {
      const saved = await enqueueMutationRef.current(keys, async () => {
        if (mode === "mock") {
          return {
            ...selectedTask,
            completed,
            completedAt: completed ? (selectedTask.completedAt ?? new Date().toISOString()) : null,
            status,
            version: (selectedTask.version ?? 0) + 1
          };
        }
        if (statusContext) {
          const choice = await chooseTaskStatus(statusContext, {
            taskId: selectedTask.id,
            statusId: status.id
          });
          if (choice.route === "outbox") return choice.task ?? currentTask(selectedTask);
        }
        const canonical = usesReplica ? await synchronizeCanonicalTask(selectedTask) : selectedTask;
        return assignCanonicalTaskStatus(canonical, status);
      });
      confirmMutation(mutationId, [saved]);
      mergeInspectedTaskResult(saved);
      if (mode === "live" && usesReplica) void syncReplica();
      setActionAnnouncement(`${selectedTask.title} moved to ${status.name}.`);
      if (becameCompleted) {
        setCompletionCelebration((current) => ({ burst: current.burst + 1 }));
        playTaskCompletionSound();
      }
    } catch (error) {
      failMutation(mutationId);
      reconcileTaskSystemConflict(error, { contextual: true });
      if (error instanceof TaskCommandNeedsConnectionError) {
        throw new Error("Connect to the internet to change status.");
      }
      throw error instanceof Error ? error : new Error("Status was not changed.");
    }
  }

  async function toggleTaskLabel(
    task: PlannerTask,
    label: TaskLabelOption,
    selected: boolean
  ): Promise<void> {
    if (!ensureWritable()) return;
    const selectedTask = currentTask(task);
    const currentLabelIds = selectedTask.labelIds ?? [];
    const alreadySelected = currentLabelIds.includes(label.id);
    if (alreadySelected === selected) return;
    if (selected && label.archived) {
      throw new Error("That label is no longer available.");
    }
    if (label.listId && label.listId !== selectedTask.listId) {
      throw new Error("That label belongs to a different List.");
    }

    const nextLabelIds = selected
      ? [...currentLabelIds, label.id]
      : currentLabelIds.filter((labelId) => labelId !== label.id);
    const currentNamesById = new Map(
      currentLabelIds.flatMap((labelId, index) => {
        const name = selectedTask.labels?.[index];
        return name ? [[labelId, name] as const] : [];
      })
    );
    const optimisticLabels = nextLabelIds.flatMap((labelId) => {
      const name = allTaskLabelsById.get(labelId)?.name ?? currentNamesById.get(labelId);
      return name ? [name] : [];
    });
    const keys = [taskQueueKey(selectedTask.id)];
    const mutationId = beginMutation(
      {
        kind: "update",
        taskId: selectedTask.id,
        values: { labelIds: nextLabelIds, labels: optimisticLabels }
      },
      keys
    );

    try {
      const saved = await enqueueMutationRef.current(keys, async () => {
        const persistedTaskId = resolveTaskId(selectedTask.id);
        if (label.listId && mode === "live") {
          const inLabelList = (labelId: string) =>
            allTaskLabelsById.get(labelId)?.listId === label.listId;
          // ADR 0026 (2026-11-08 amendment): while the server advertises `set-list-labels`, the
          // change is queued in the replica; otherwise the online PUT below runs as it always has.
          const outbox = listLabelsOutbox(
            usesReplica ? replicaRef.current : null,
            offlineQuickAdd.online,
            {
              taskId: persistedTaskId,
              listId: label.listId,
              labelIds: nextLabelIds.filter(inLabelList)
            }
          );
          if (outbox) {
            const queued = await assignTaskListLabels(outbox, {
              taskId: persistedTaskId,
              listId: label.listId,
              labels: nextLabelIds.filter(inLabelList).flatMap((labelId) => {
                const name = allTaskLabelsById.get(labelId)?.name ?? currentNamesById.get(labelId);
                return name ? [{ id: labelId, name }] : [];
              })
            });
            if (queued.route === "outbox") {
              return {
                ...(queued.task ?? currentTask(selectedTask)),
                labelIds: nextLabelIds,
                labels: optimisticLabels
              };
            }
          }
          const payload = await assignTaskListLabelsOnline<TaskLabelOption>(
            { request: fetch, createId: createTaskId, readJson },
            {
              taskId: persistedTaskId,
              listId: label.listId,
              expectedTaskVersion: selectedTask.version ?? 0,
              labelIds: nextLabelIds.filter(inLabelList)
            }
          );
          const labels = orderedLabels(
            nextLabelIds,
            nextLabelIds.flatMap((labelId) => {
              const option = allTaskLabelsById.get(labelId);
              return option ? [option] : [];
            }),
            payload.labels
          );
          return {
            ...selectedTask,
            id: persistedTaskId,
            version: payload.taskVersion,
            labelIds: labels.map(({ id }) => id),
            labels: labels.map(({ name }) => name)
          };
        }
        if (usesReplica && replicaHasTask(persistedTaskId)) {
          const replicaSaved = await setTaskGlobalLabels(
            { replica: currentReplica() },
            {
              taskId: persistedTaskId,
              labels: nextLabelIds.flatMap((labelId) => {
                const option = allTaskLabelsById.get(labelId);
                const name = option?.name ?? currentNamesById.get(labelId);
                return name ? [{ id: labelId, name, listId: option?.listId }] : [];
              })
            }
          );
          return {
            ...replicaSaved,
            labelIds: nextLabelIds,
            labels: optimisticLabels
          };
        }
        const persistedTask = selectedTask.parentTaskId
          ? { ...selectedTask, id: persistedTaskId }
          : await synchronizeCanonicalTask({
              ...selectedTask,
              id: persistedTaskId
            });
        if (mode !== "live") {
          return {
            ...persistedTask,
            version: (persistedTask.version ?? 0) + 1,
            labelIds: nextLabelIds,
            labels: optimisticLabels
          };
        }
        const payload = await readJson<{
          taskId: string;
          taskVersion: number;
          labels: TaskLabelOption[];
        }>(
          await fetch(`/api/task-system/tasks/${encodeURIComponent(persistedTaskId)}/labels`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              idempotencyKey: createTaskId(),
              expectedTaskVersion: persistedTask.version ?? 0,
              labelIds: nextLabelIds.filter((labelId) => !allTaskLabelsById.get(labelId)?.listId)
            })
          })
        );
        return {
          ...persistedTask,
          version: payload.taskVersion,
          labelIds: nextLabelIds,
          labels: optimisticLabels
        };
      });
      confirmMutation(mutationId, [saved]);
      mergeInspectedTaskResult(saved);
      if (usesReplica) void syncReplica();
      setActionAnnouncement(
        `${selected ? "Applied" : "Removed"} ${label.name} ${selected ? "to" : "from"} ${selectedTask.title}.`
      );
    } catch (error) {
      failMutation(mutationId);
      reconcileTaskSystemConflict(error, { draftPreserved: true, contextual: true });
      throw error instanceof Error ? error : new Error("Labels could not be changed.");
    }
  }

  async function setInspectorTaskLabels(
    task: PlannerTask,
    nextLabels: readonly TaskLabelOption[],
    changedScopeListId?: string | null
  ): Promise<PlannerTask> {
    if (!ensureWritable())
      throw new Error("Labels are unavailable while the planner is read-only.");
    const selectedTask = currentTask(task);
    const effectiveScopeListId = labelChangeScope(
      selectedTask.labelIds ?? [],
      nextLabels,
      allTaskLabelsById,
      changedScopeListId
    );
    const cacheDiscoveredLabels = () => {
      setQuickAddLabels((current) => {
        const knownIds = new Set(current.map(({ id }) => id));
        return [
          ...current,
          ...nextLabels.filter((label) => !label.listId && !knownIds.has(label.id))
        ];
      });
      setListScopedLabels((current) => {
        const knownIds = new Set(current.map(({ id }) => id));
        return [
          ...current,
          ...nextLabels.filter((label) => label.listId && !knownIds.has(label.id))
        ];
      });
    };
    if (mode === "mock") {
      cacheDiscoveredLabels();
      return {
        ...selectedTask,
        version: (selectedTask.version ?? 0) + 1,
        labelIds: nextLabels.map(({ id }) => id),
        labels: nextLabels.map(({ name }) => name)
      };
    }
    const persistedTaskId = resolveTaskId(selectedTask.id);
    if (effectiveScopeListId) {
      if (effectiveScopeListId !== selectedTask.listId) {
        throw new Error("That label belongs to a different List.");
      }
      const scopedLabels = nextLabels.filter((label) => label.listId === effectiveScopeListId);
      // ADR 0026 (2026-11-08 amendment): while the server advertises `set-list-labels`, the
      // change is queued in the replica; otherwise the online PUT below runs as it always has.
      const outbox = listLabelsOutbox(
        usesReplica ? replicaRef.current : null,
        offlineQuickAdd.online,
        {
          taskId: persistedTaskId,
          listId: effectiveScopeListId,
          labelIds: scopedLabels.map(({ id }) => id)
        }
      );
      if (outbox) {
        const queued = await assignTaskListLabels(outbox, {
          taskId: persistedTaskId,
          listId: effectiveScopeListId,
          labels: scopedLabels.map(({ id, name }) => ({ id, name }))
        });
        if (queued.route === "outbox") {
          void syncReplica();
          cacheDiscoveredLabels();
          return {
            ...(queued.task ?? currentTask(selectedTask)),
            labelIds: nextLabels.map(({ id }) => id),
            labels: nextLabels.map(({ name }) => name)
          };
        }
      }
      const payload = await assignTaskListLabelsOnline<TaskLabelOption>(
        { request: fetch, createId: createTaskId, readJson },
        {
          taskId: persistedTaskId,
          listId: effectiveScopeListId,
          expectedTaskVersion: selectedTask.version ?? 0,
          labelIds: nextLabels
            .filter((label) => label.listId === effectiveScopeListId)
            .map(({ id }) => id)
        }
      );
      const authoritativeLabels = orderedLabels(
        nextLabels.map(({ id }) => id),
        nextLabels,
        payload.labels
      );
      cacheDiscoveredLabels();
      return {
        ...selectedTask,
        id: persistedTaskId,
        version: payload.taskVersion,
        labelIds: authoritativeLabels.map(({ id }) => id),
        labels: authoritativeLabels.map(({ name }) => name)
      };
    }

    if (usesReplica) {
      const saved = await setTaskGlobalLabels(
        { replica: currentReplica() },
        { taskId: persistedTaskId, labels: nextLabels }
      );
      void syncReplica();
      cacheDiscoveredLabels();
      return {
        ...saved,
        labelIds: nextLabels.map(({ id }) => id),
        labels: nextLabels.map(({ name }) => name)
      };
    }
    const persistedTask = await synchronizeCanonicalTask({
      ...selectedTask,
      id: persistedTaskId
    });
    const payload = await readJson<{
      taskId: string;
      taskVersion: number;
      labels: TaskLabelOption[];
    }>(
      await fetch(`/api/task-system/tasks/${encodeURIComponent(persistedTaskId)}/labels`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: createTaskId(),
          expectedTaskVersion: persistedTask.version ?? 0,
          labelIds: nextLabels.filter((label) => !label.listId).map(({ id }) => id)
        })
      })
    );
    cacheDiscoveredLabels();
    return {
      ...persistedTask,
      version: payload.taskVersion,
      labelIds: nextLabels.map(({ id }) => id),
      labels: nextLabels.map(({ name }) => name)
    };
  }

  async function assignTaskOrganization(task: PlannerTask, listId: string | null): Promise<void> {
    if (!ensureWritable()) return;
    const selectedTask = currentTask(task);
    if ((selectedTask.listId ?? null) === listId) return;
    const targetList = listId ? quickAddLists.find((list) => list.id === listId) : null;
    if (listId && !targetList) {
      setNotice("That List is no longer available. Refresh and try again.");
      throw new Error("The target List is unavailable.");
    }
    const keys = [taskQueueKey(selectedTask.id), plannerOrganizationKey()];
    const mutationId = beginMutation(
      {
        kind: "update",
        taskId: selectedTask.id,
        values: { listId, status: undefined, statusOptions: undefined }
      },
      keys
    );

    try {
      const saved = await enqueueMutationRef.current(keys, async () => {
        const persistedTaskId = resolveTaskId(selectedTask.id);
        if (usesReplica) {
          const assigned = await assignTaskList(
            { replica: currentReplica() },
            { taskId: persistedTaskId, listId, listVersion: targetList?.version }
          );
          return {
            ...assigned,
            statusOptions: mode === "mock" && listId ? DEFAULT_PLANNER_TASK_STATUSES : undefined
          };
        }
        const persistedTask = await synchronizeCanonicalTask({
          ...selectedTask,
          id: persistedTaskId
        });
        if (!usesLiveMutationTransport) {
          return {
            ...persistedTask,
            listId,
            status: undefined,
            statusOptions: listId ? DEFAULT_PLANNER_TASK_STATUSES : undefined,
            version: (persistedTask.version ?? 0) + 1
          };
        }
        const payload = await readJson<{ tasks: TaskSystemTaskPayload[] }>(
          await fetch("/api/task-system/organization/assign", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              mutationId: createTaskId(),
              taskIds: [persistedTaskId],
              listId,
              expectedVersions: {
                [persistedTaskId]: persistedTask.version ?? 0
              },
              ...(targetList ? { expectedListVersion: targetList.version } : {})
            })
          })
        );
        const nextTask = payload.tasks[0];
        if (!nextTask) throw new Error("The task organization response was incomplete.");
        const [enriched] = await enrichPlannerTasksWithStatuses([
          taskSystemTaskToPlannerTask(nextTask)
        ]);
        return enriched ?? taskSystemTaskToPlannerTask(nextTask);
      });
      confirmMutation(mutationId, [saved]);
      if (usesReplica) {
        void syncReplica().then(async (synced) => {
          if (!synced || mode !== "live") return;
          const [enriched] = await enrichPlannerTasksWithStatuses([saved]);
          if (!enriched || (currentTask(saved).listId ?? null) !== listId) return;
          updateAdvancedTaskMetadata(saved.id, {
            version: enriched.version,
            status: enriched.status,
            statusOptions: enriched.statusOptions
          });
        });
      }
      setNotice(null);
      setActionAnnouncement(
        listId
          ? `Moved ${selectedTask.title} to ${targetList!.name}.`
          : `Moved ${selectedTask.title} to Braindump.`
      );
    } catch (error) {
      failMutation(mutationId);
      reconcileTaskSystemConflict(error, { draftPreserved: true, contextual: true });
      throw error instanceof Error ? error : new Error("The task organization was not changed.");
    }
  }

  async function restackCompletedDaysAfterReorder(
    lists: PlannerReorderList[],
    previousCompletedByDate: ReadonlyMap<string, readonly string[]>
  ): Promise<void> {
    for (const list of lists) {
      if (!list.plannedDate) continue;
      const dayTasks = list.taskIds.flatMap((taskId) => {
        const task =
          (groupsRef.current[list.plannedDate!] ?? []).find(
            (candidate) => candidate.id === taskId
          ) ?? flattenTaskGroups(groupsRef.current).find((candidate) => candidate.id === taskId);
        return task ? [task] : [];
      });
      const nextCompleted = completedTaskIds(dayTasks);
      const previous = previousCompletedByDate.get(list.plannedDate) ?? [];
      if (nextCompleted.length === 0 || nextCompleted.join("\0") === previous.join("\0")) continue;
      const corrections = restackCompletedPlanTiming(dayTasks, user.timeZone);
      for (const correction of corrections) {
        const task = dayTasks.find((candidate) => candidate.id === correction.taskId);
        if (
          !task ||
          (task.plannedStartMinutes === correction.plannedStartMinutes &&
            (task.plannedMinutes ?? 30) === correction.plannedMinutes &&
            task.completedAt === correction.completedAt)
        ) {
          continue;
        }
        await correctCompletedTimeline(
          correction.taskId,
          correction.plannedStartMinutes,
          correction.plannedMinutes,
          list.plannedDate
        );
      }
    }
  }

  async function persistReorder(
    lists: PlannerReorderList[],
    successMessage: string,
    failureDescription: string,
    options: {
      optimistic?: boolean;
      lockHeld?: boolean;
      taskId?: string;
      taskIds?: readonly string[];
      announceSuccess?: boolean;
      notifyFailure?: boolean;
      failureTitle?: string;
    } = {}
  ): Promise<boolean> {
    if (!requireCompletePlannerRangeForPlacement()) return false;
    const releasePlacement = options.lockHeld
      ? null
      : acquirePlacementLock(
          options.taskIds ??
            (options.taskId ? [options.taskId] : lists.flatMap((list) => list.taskIds))
        );
    if (!options.lockHeld && !releasePlacement) {
      if (options.notifyFailure !== false) {
        showPlannerNotification(() => {
          notifications.info("Another task move is still saving", {
            id: "planner-task-placement",
            description: "Try again when it finishes."
          });
        });
      }
      return false;
    }

    try {
      const unavailableDate = lists.find(
        (list) =>
          mode === "live" &&
          !usesReplica &&
          (list.plannedDate !== null || list.backlogWeekStart !== null) &&
          !loadedDatesRef.current.has(list.plannedDate ?? list.backlogWeekStart!)
      );
      if (unavailableDate) {
        if (options.notifyFailure !== false) {
          showPlannerNotification(() => {
            notifications.info("That date is still loading", {
              id: "planner-task-placement",
              description: "The task has not moved."
            });
          });
        }
        return false;
      }

      const canonicalLists = lists.map((list) => ({
        ...list,
        taskIds: list.taskIds.map(resolveTaskId)
      }));
      const previousCompletedByDate = new Map(
        canonicalLists.flatMap((list) => {
          if (!list.plannedDate) return [];
          const dayTasks = groupsRef.current[list.plannedDate] ?? [];
          return [[list.plannedDate, completedTaskIds(dayTasks)] as const];
        })
      );
      const taskIds = canonicalLists.flatMap((list) => list.taskIds);
      const keys = [
        ...canonicalLists.map((list) => plannerListKey(list.plannedDate, list.backlogWeekStart)),
        ...taskIds.map(taskQueueKey)
      ];
      const optimistic = options.optimistic !== false;
      let mutationId = optimistic
        ? beginMutation({ kind: "reorder", lists: canonicalLists }, keys)
        : null;

      try {
        const savedTasks = await enqueueMutationRef.current(keys, async () => {
          const resolvedLists = canonicalLists.map((list) => ({
            ...list,
            taskIds: list.taskIds.map(resolveTaskId)
          }));
          if (usesReplica) {
            await placeTasks(
              { replica: currentReplica() },
              {
                lists: resolvedLists,
                taskIds: (options.taskIds ?? (options.taskId ? [options.taskId] : [])).map(
                  resolveTaskId
                )
              }
            );
            return undefined;
          }
          const taskById = new Map(
            flattenTaskGroups(groupsRef.current).map((task) => [resolveTaskId(task.id), task])
          );
          const affectedTasks = resolvedLists.flatMap(({ taskIds }) =>
            taskIds.map((taskId) => {
              const task = taskById.get(taskId);
              if (!task) throw new Error(`Task ${taskId} is not loaded.`);
              return task.id === taskId ? task : { ...task, id: taskId };
            })
          );
          return mutations?.onReorderTasks
            ? mutations.onReorderTasks(resolvedLists)
            : usesLiveMutationTransport
              ? reorderTaskLists(resolvedLists, affectedTasks)
              : undefined;
        });
        mutationId ??= beginMutation({ kind: "reorder", lists: canonicalLists }, keys);
        confirmMutation(mutationId, savedTasks ?? []);
        if (usesReplica) void syncReplica();
        try {
          await restackCompletedDaysAfterReorder(canonicalLists, previousCompletedByDate);
        } catch {
          setNotice("Completed times could not be corrected. Try again from Timeline.");
        }
        if (options.announceSuccess !== false) setActionAnnouncement(successMessage);
        return true;
      } catch (error) {
        if (mutationId !== null) failMutation(mutationId);
        const conflictMessage = reconcileTaskSystemConflict(error, { contextual: true });
        if (options.notifyFailure !== false) {
          showPlannerNotification(() => {
            notifications.error(options.failureTitle ?? "Task wasn’t moved", {
              id: "planner-task-placement",
              description: conflictMessage ?? failureDescription
            });
          });
        }
        return false;
      }
    } finally {
      releasePlacement?.();
    }
  }

  async function sortPlannerGroup(group: string, option: DayTaskSortOption): Promise<void> {
    if (!ensureWritable()) return;
    // The replica already holds completed Braindump rows, so a local sort never waits on the
    // network (LF-24). Without it, `loadCompletedBraindump` resolves only after
    // `setMutationState`, which assigns `groupsRef.current` synchronously, so the loaded rows are
    // readable immediately.
    if (group === BRAINDUMP_GROUP && !usesReplica) await loadCompletedBraindump();

    const currentTasks = groupsRef.current[group] ?? [];
    if (!canSortUnscheduledDayTasks(currentTasks)) return;

    const sortedTasks = sortUnscheduledDayTasks(
      currentTasks,
      option,
      quickAddLists.map(({ id }) => id)
    );
    const label = DAY_TASK_SORT_OPTIONS.find((candidate) => candidate.value === option)!.label;
    const placement = placementForGroup(group);
    const accessibleGroup =
      group === BRAINDUMP_GROUP
        ? "Braindump"
        : placement.backlogWeekStart
          ? `Backlog for the week of ${format(parseISO(placement.backlogWeekStart), "MMMM d, yyyy")}`
          : (dateLabels[group] ?? group);
    if (sortedTasks.every((task, index) => task.id === currentTasks[index]?.id)) {
      setActionAnnouncement(`${accessibleGroup} is already sorted by ${label.toLowerCase()}.`);
      return;
    }

    setSortingDay(group);
    try {
      await persistReorder(
        [
          {
            ...placement,
            taskIds: sortedTasks.map(({ id }) => id)
          }
        ],
        `Sorted flexible tasks in ${accessibleGroup} by ${label.toLowerCase()}.`,
        "The previous task order was restored. Try again.",
        {
          taskIds: currentTasks
            .filter((task) => task.plannedStartMinutes == null)
            .map(({ id }) => id),
          failureTitle: "Tasks weren’t sorted"
        }
      );
    } finally {
      setSortingDay(null);
    }
  }

  async function persistOrganizationReorder(
    orderedTasks: PlannerTask[],
    successMessage: string,
    failureMessage: string
  ): Promise<boolean> {
    if (!requireCompletePlannerRangeForPlacement()) return false;
    const releasePlacement = acquirePlacementLock(orderedTasks.map(({ id }) => id));
    if (!releasePlacement) {
      showPlannerNotification(() => {
        notifications.info("Another task move is still saving", {
          id: "planner-task-placement",
          description: "Try again when it finishes."
        });
      });
      return false;
    }

    const canonicalTasks = orderedTasks.map((task) => ({
      ...task,
      id: resolveTaskId(task.id)
    }));
    const taskIds = canonicalTasks.map((task) => task.id);
    const keys = [plannerOrganizationKey(), ...taskIds.map(taskQueueKey)];
    const mutationId = beginMutation(
      {
        kind: "reorder-organization",
        order: { taskIds }
      },
      keys
    );

    try {
      const savedTasks = await enqueueMutationRef.current(keys, async () =>
        mutations?.onReorderOrganization
          ? mutations.onReorderOrganization(taskIds)
          : usesLiveMutationTransport
            ? reorderTaskOrganization(canonicalTasks)
            : undefined
      );
      confirmMutation(mutationId, savedTasks ?? []);
      setNotice(null);
      setActionAnnouncement(successMessage);
      return true;
    } catch (error) {
      failMutation(mutationId);
      const conflictMessage = reconcileTaskSystemConflict(error, { contextual: true });
      showPlannerNotification(() => {
        notifications.error("Task wasn’t moved", {
          id: "planner-task-placement",
          description: conflictMessage ?? failureMessage
        });
      });
      return false;
    } finally {
      releasePlacement();
    }
  }

  async function loadDestinationGroup(destinationGroup: string): Promise<boolean> {
    const placement = placementForGroup(destinationGroup);
    const placementDate = placement.plannedDate ?? placement.backlogWeekStart;
    if (
      usesReplica ||
      placementDate === null ||
      mode !== "live" ||
      loadedDatesRef.current.has(placementDate)
    ) {
      return true;
    }

    const destinationDates = placement.backlogWeekStart
      ? getPlannerWeekDates(placement.backlogWeekStart)
      : [placementDate];
    const destinationGroups = placement.backlogWeekStart
      ? [...destinationDates, weeklyBacklogGroup(placement.backlogWeekStart)]
      : [
          placementDate,
          ...(getPlannerWeekStart(placementDate) === placementDate
            ? [weeklyBacklogGroup(placementDate)]
            : [])
        ];
    markDatesLoading(destinationDates);
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const mutationRevision = mutationRevisionRef.current;
        const destinationTasks = await collectCompletePlannerRange((cursor) =>
          fetchPlannerRange(placementDate, destinationDates.length, undefined, cursor)
        );
        if (mutationRevision !== mutationRevisionRef.current) continue;

        const loadedTasks = new Map(destinationTasks.map((task) => [task.id, task]));
        setMutationState((current) =>
          mergePlannerDestinationRange(current, [...loadedTasks.values()], destinationGroups)
        );
        markDatesLoaded(destinationDates);
        return true;
      }
      throw new Error("The planner changed while the destination was loading.");
    } catch {
      markDatesFailed(destinationDates);
      return false;
    }
  }

  async function deleteSelectedTask(task: PlannerTask) {
    if (!ensureWritable()) return;
    const selectedTask = currentTask(task);
    const group = taskGroup(selectedTask);
    const groupTasks = groupsRef.current[group] ?? [];
    const index = groupTasks.findIndex((candidate) => candidate.id === selectedTask.id);
    const focusAfterDelete =
      index >= 0 ? (groupTasks[index + 1]?.id ?? groupTasks[index - 1]?.id) : undefined;
    const deletingInspectedTask =
      activeInspectedTask?.id === selectedTask.id ||
      resolveTaskId(inspectedTask?.id ?? "") === selectedTask.id;
    const focusFallbackGroup = deletingInspectedTask
      ? (inspectedTaskViewGroup ?? (inspectedTask ? taskGroup(inspectedTask) : BRAINDUMP_GROUP))
      : group;
    const keys = [
      taskQueueKey(selectedTask.id),
      plannerListKey(selectedTask.plannedDate, selectedTask.backlogWeekStart)
    ];
    const mutationId = beginMutation({ kind: "delete", taskId: selectedTask.id }, keys);
    setDeletingTask(true);

    let recurringTrash = false;
    try {
      const trashResult = await enqueueMutationRef.current(keys, async () => {
        const persistedTaskId = resolveTaskId(selectedTask.id);
        if (usesReplica && !selectedTask.recurrenceStatus) {
          await moveToTrashOnDevice({ replica: currentReplica() }, persistedTaskId);
          return { task: undefined, nextTask: null };
        }
        if (mutations?.onDeleteTask) {
          return {
            task: await mutations.onDeleteTask(persistedTaskId),
            nextTask: null
          };
        }
        if (usesLiveMutationTransport) {
          const persistedTask = currentTask({ ...selectedTask, id: persistedTaskId });
          if (persistedTask.recurrenceStatus) {
            const recurring = await transitionRecurringTask(persistedTask, "trash");
            if (recurring.handled) {
              recurringTrash = true;
              return { task: recurring.closedTask, nextTask: recurring.nextTask };
            }
          }
          return {
            task: await changeTaskTrashState(persistedTask, "trash"),
            nextTask: null
          };
        }
        return { task: undefined, nextTask: null };
      });
      confirmMutation(mutationId, trashResult.nextTask ? [trashResult.nextTask] : []);
      if (usesReplica) {
        void syncReplica().then((synced) => {
          if (synced && selectedTask.origin?.kind === "google_calendar") {
            requestCalendarEventsRefresh();
          }
        });
      } else if (selectedTask.origin?.kind === "google_calendar") {
        requestCalendarEventsRefresh();
      }
      if (deletingInspectedTask) {
        dismissInspector(false);
      }
      setNotice(null);
      if (!mutations?.onDeleteTask && !recurringTrash) {
        showTrashUndo(
          trashResult.task && typeof trashResult.task === "object"
            ? trashResult.task
            : { ...selectedTask, version: (selectedTask.version ?? 0) + 1 }
        );
      }
      if (recurringTrash) {
        setActionAnnouncement(
          `Moved ${selectedTask.title} to Trash. The next occurrence was created.`
        );
      } else if (mutations?.onDeleteTask) {
        setActionAnnouncement(`Moved ${selectedTask.title} to Trash.`);
      }
      if (focusAfterDelete) {
        focusTask(focusAfterDelete, focusFallbackGroup);
      } else {
        focusGroupFallback(focusFallbackGroup);
      }
    } catch (error) {
      failMutation(mutationId);
      const conflictMessage = reconcileTaskSystemConflict(error, { contextual: true });
      throw new Error(
        conflictMessage ??
          (error instanceof RecurringTaskTransitionError ? error.message : null) ??
          `"${selectedTask.title}" was not moved to Trash. Other changes were kept.`
      );
    } finally {
      setDeletingTask(false);
    }
  }

  function showTrashUndo(
    task: PlannerTask,
    description = "Undo restores its previous placement."
  ): void {
    showPlannerNotification(() => {
      notifications.action(`Moved ${task.title} to Trash`, {
        id: "planner-task-trash-undo",
        description,
        action: {
          label: "Undo",
          onClick: () => {
            notifications.dismiss("planner-task-trash-undo");
            void undoTrashTask(task);
          }
        }
      });
    });
  }

  async function undoTrashTask(task: PlannerTask): Promise<void> {
    // One Undo at a time: one may wait up to 10 seconds for a sync in flight. A second Undo keeps
    // its own Undo available and says why it did not run.
    const restoring = restoringTrashRef.current;
    if (restoring) {
      const message = `Still restoring ${restoring.title}. Try Undo again when it finishes.`;
      setActionAnnouncement(message);
      showTrashUndo(task, message);
      return;
    }
    restoringTrashRef.current = task;
    setDeletingTask(true);
    try {
      const restored = await withRestoreProgress(
        async () => {
          // ADR 0055, "Task restore": a Move to Trash that never left this device is undone
          // here, offline too, and nothing is sent; otherwise, while `restore` is queueable, it
          // is queued.
          const deviceRestore = usesReplica
            ? await restoreOnDevice(currentReplica(), resolveTaskId(task.id))
            : null;
          if (deviceRestore?.kind === "failed") {
            throw new Error("The restore could not be saved on this device.");
          }
          return (
            (deviceRestore?.kind === "restored" ? deviceRestore.task : null) ??
            (usesLiveMutationTransport
              ? await changeTaskTrashState(task, "restore")
              : { ...task, version: (task.version ?? 0) + 1 })
          );
        },
        {
          // A slow Undo, such as one waiting for a sync, shows and announces its progress.
          onSlow: () => {
            setActionAnnouncement(`Restoring ${task.title} from Trash…`);
            showPlannerNotification(() => {
              notifications.message(`Restoring ${task.title}…`, {
                id: "planner-task-trash-restoring",
                duration: Number.POSITIVE_INFINITY
              });
            });
          },
          onSettled: () => notifications.dismiss("planner-task-trash-restoring")
        }
      );
      const keys = [
        taskQueueKey(restored.id),
        plannerListKey(restored.plannedDate, restored.backlogWeekStart),
        plannerOrganizationKey()
      ];
      const mutationId = beginMutation({ kind: "create", task: restored }, keys);
      confirmMutation(mutationId, [restored]);
      if (restored.origin?.kind === "google_calendar") {
        requestCalendarEventsRefresh();
      }
      setNotice(null);
      setActionAnnouncement(`Restored ${restored.title} from Trash.`);
      const restoredGroup = taskGroup(restored);
      const restoredView = `[data-task-view="${taskViewId(restoredGroup, restored.id)}"]`;
      focusTaskControl(restored.id, restoredGroup, "button:not([disabled])", 12, false);
      window.setTimeout(() => {
        const activeElement = document.activeElement;
        const focusStayedWithRestoredTask =
          activeElement instanceof HTMLElement && Boolean(activeElement.closest(restoredView));
        const focusRemainsInPlanner =
          activeElement === document.body ||
          !(activeElement instanceof HTMLElement) ||
          !activeElement.isConnected ||
          Boolean(activeElement.closest("[data-sonner-toaster], [data-task-view]"));
        if (!focusStayedWithRestoredTask && focusRemainsInPlanner) {
          focusTaskControl(restored.id, restoredGroup, "button:not([disabled])", 12, false);
        }
      }, 250);
    } catch (error) {
      const conflictMessage = reconcileTaskSystemConflict(error, { contextual: true });
      showPlannerNotification(() => {
        notifications.error("Task wasn’t restored", {
          id: "planner-task-trash-undo-failure",
          description: conflictMessage ?? `"${task.title}" could not be restored from Trash.`
        });
      });
    } finally {
      restoringTrashRef.current = null;
      setDeletingTask(false);
    }
  }

  const { handleDragEnd, handleDragOver, handleDragStart } = createPlannerDragHandlers({
    dates,
    dragSnapshotRef,
    groupsRef,
    persistOrganizationReorder,
    persistReorder,
    placementPendingRef,
    plannerRangePlacementBlocked,
    readOnly,
    scheduleTaskOnTimeline,
    setDragAnnouncement,
    setDragGroups,
    setKeyboardDragActive,
    correctCompletedTimeline
  });

  async function moveTaskToGroup(
    task: PlannerTask,
    destination: string | null,
    options: { announce?: boolean } = {}
  ): Promise<void> {
    const announce = options.announce ?? true;
    if (!ensureWritable()) throw new Error("The planner is read-only.");
    if (!requireCompletePlannerRangeForPlacement()) {
      throw new Error("Load all planner tasks before moving or reordering them.");
    }
    const initialTask = currentTask(task);
    const destinationGroup = destination ?? BRAINDUMP_GROUP;
    if (taskGroup(initialTask) === destinationGroup) return;
    const releasePlacement = acquirePlacementLock([initialTask.id]);
    if (!releasePlacement) {
      const message = "Another task move is still saving. Try again when it finishes.";
      throw new Error(message);
    }

    try {
      if (!(await loadDestinationGroup(destinationGroup))) {
        throw new Error("The destination could not be loaded. Try again.");
      }

      const selectedTask = currentTask(task);
      if (taskGroup(selectedTask) === destinationGroup) return;

      const sourceGroup = taskGroup(selectedTask);
      const previous = groupsRef.current;
      const taskIsLoaded = flattenTaskGroups(previous).some(
        (candidate) => candidate.id === selectedTask.id
      );
      const destinationTasks = (previous[destinationGroup] ?? []).filter(
        (candidate) => candidate.id !== selectedTask.id
      );
      const destinationIndex = placementInsertionIndex({
        destinationGroup,
        today,
        destinationTasks,
        movingTasks: [selectedTask],
        tomorrowOrder: { workdayStartMinutes: workingHours.startMinutes, planningIncrementMinutes }
      });
      if (selectedTask.parentTaskId && !taskIsLoaded) {
        const placement = placementForGroup(destinationGroup);
        const placesInReplica = usesReplica && replicaHasTask(selectedTask.id);
        const saved = placesInReplica
          ? await placeTask(
              { replica: currentReplica() },
              { taskId: selectedTask.id, group: destinationGroup, index: destinationIndex }
            )
          : mode === "live"
            ? await patchTask(selectedTask, { action: "move", values: placement })
            : {
                ...selectedTask,
                ...placement,
                sortKey: (destinationTasks.at(-1)?.sortKey ?? 0) + 1024,
                version: (selectedTask.version ?? 0) + 1
              };
        if (usesReplica) void syncReplica();
        setMutationState((current) => ({
          ...current,
          authoritative: applyPlannerChange(current.authoritative, {
            kind: "create",
            task: saved
          })
        }));
        if (!placesInReplica) await persistCanonicalTasks([saved]).catch(() => undefined);
        mergeInspectedTaskResult(saved);
        if (announce) {
          setActionAnnouncement(
            `Moved ${selectedTask.title} to ${taskGroupLabel(destinationGroup, "planning")}.`
          );
        }
        return;
      }
      const finalGroups = normalizeMovedGroups(
        placeTaskBlockInGroup(previous, [selectedTask.id], destinationGroup, destinationIndex)
      );
      const moved = await persistReorder(
        toReorderLists(finalGroups, [sourceGroup, destinationGroup]),
        `Moved ${selectedTask.title} to ${taskGroupLabel(destinationGroup, "planning")}.`,
        "The task was not moved. Newer planner changes were kept.",
        {
          lockHeld: true,
          taskId: selectedTask.id,
          taskIds: [selectedTask.id],
          announceSuccess: announce
        }
      );
      if (!moved) throw new Error("The task was not moved.");

      if (activeInspectedTask?.id !== selectedTask.id) focusGroupFallback(sourceGroup);
    } finally {
      releasePlacement();
    }
  }

  async function saveDailyPlanningProgress(
    nextStep: DailyPlanningStep,
    completed: boolean
  ): Promise<DailyPlanningSessionState | null> {
    if (dailyPlanningPending || quickAddOffline || readOnly) return null;
    setDailyPlanningPending(true);
    setDailyPlanningError(null);
    try {
      const response = await fetch(`/api/daily-planning?date=${encodeURIComponent(today)}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          currentStep: nextStep,
          completed,
          ...(dailyPlanningSession ? { expectedVersion: dailyPlanningSession.version } : {})
        })
      });
      const payload = await readJson<{ session: DailyPlanningSessionState }>(response);
      setDailyPlanningSession(payload.session);
      setActionAnnouncement(
        completed ? "Finished planning today." : "Saved daily planning progress."
      );
      return payload.session;
    } catch (error) {
      setDailyPlanningError(
        error instanceof Error
          ? error.message
          : "Daily planning progress could not be saved. Try again."
      );
      return null;
    } finally {
      setDailyPlanningPending(false);
    }
  }

  function openDailyPlanning(returnFocus?: HTMLElement) {
    if (readOnly || quickAddOffline || !dailyPlanningLoaded) return;
    dailyPlanningReturnFocusRef.current =
      returnFocus ??
      (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setDailyPlanningOpen(true);
    setDailyPlanningError(null);
    if (!dailyPlanningSession) void saveDailyPlanningProgress("review", false);
  }

  function closeDailyPlanning() {
    setDailyPlanningOpen(false);
    requestAnimationFrame(() => dailyPlanningReturnFocusRef.current?.focus());
  }

  /**
   * Ritual task edits are ordinary replica commands. They do not set the ritual's `busy` state,
   * which covers only the server-saved step progress, so one edit never disables the rest of the
   * ritual (LF-24). Edits to the same task are still ordered by the mutation queue.
   */
  async function changeDailyPlanningTask(change: () => Promise<void>) {
    setDailyPlanningError(null);
    try {
      await change();
    } catch (error) {
      setDailyPlanningError(
        error instanceof Error ? error.message : "That task change could not be saved. Try again."
      );
    }
  }

  function dailyPlanningTask(taskId: string): PlannerTask | null {
    return (
      [...(groupsRef.current[today] ?? []), ...(groupsRef.current[BRAINDUMP_GROUP] ?? [])].find(
        (task) => task.id === taskId
      ) ?? null
    );
  }

  async function moveDailyPlanningTask(taskId: string, destination: string) {
    await changeDailyPlanningTask(async () => {
      const task = dailyPlanningTask(taskId);
      if (!task) throw new Error("That task is no longer available. Reload Planner and try again.");
      await moveTaskToGroup(task, destination);
    });
  }

  async function setDailyPlanningTaskDuration(taskId: string, minutes: number | null) {
    await changeDailyPlanningTask(async () => {
      const task = dailyPlanningTask(taskId);
      if (!task) throw new Error("That task is no longer available. Reload Planner and try again.");
      await updateTask(task, { plannedMinutes: minutes });
    });
  }

  async function reorderDailyPlanningTask(taskId: string, direction: "up" | "down") {
    await changeDailyPlanningTask(async () => {
      const tasks = groupsRef.current[today] ?? [];
      const activeTasks = tasks.filter((task) => !task.completed);
      const activeIndex = activeTasks.findIndex((task) => task.id === taskId);
      const targetTask = activeTasks[activeIndex + (direction === "up" ? -1 : 1)];
      if (!targetTask) return;
      const nextTasks = [...tasks];
      const sourceIndex = nextTasks.findIndex((task) => task.id === taskId);
      const targetIndex = nextTasks.findIndex((task) => task.id === targetTask.id);
      [nextTasks[sourceIndex], nextTasks[targetIndex]] = [
        nextTasks[targetIndex]!,
        nextTasks[sourceIndex]!
      ];
      const moved = await persistReorder(
        toReorderLists({ ...groupsRef.current, [today]: nextTasks }, [today]),
        `Moved ${activeTasks[activeIndex]?.title ?? "task"} ${direction}.`,
        "The task order could not be saved.",
        { taskId, taskIds: [taskId], announceSuccess: true }
      );
      if (!moved) throw new Error("The task order could not be saved.");
    });
  }

  function setDesktopBacklogExpanded(weekStart: string, expanded: boolean) {
    setExpandedDesktopBacklogWeeks((current) => {
      const mountedWeeks = new Set(dates.filter((date) => date === getPlannerWeekStart(date)));
      const next = new Set(Array.from(current).filter((candidate) => mountedWeeks.has(candidate)));
      if (expanded) {
        next.add(weekStart);
      } else {
        next.delete(weekStart);
      }
      return next;
    });
    setActionAnnouncement(
      `${expanded ? "Showing" : "Collapsed"} Backlog for the week of ${format(
        parseISO(weekStart),
        "MMMM d, yyyy"
      )}.`
    );
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLElement>(
            `[data-week-backlog-toggle="${weekStart}"], [data-week-backlog-focus-target="${weekStart}"]`
          )
          ?.focus();
      });
    });
  }

  const {
    finishPlannerPan,
    handlePlannerPointerDown,
    handlePlannerPointerMove,
    handlePlannerScroll,
    returnToToday,
    shiftSelectedDay,
    shiftWeek
  } = createPlannerNavigationHandlers({
    alignPlannerGroup,
    clearTaskSelection,
    dates,
    desktopFinePointer,
    dragGroupsRef,
    isNarrowViewport,
    plannerMode,
    plannerPanOriginRef,
    plannerScrollLeftRef,
    resolveTodayEntryGroup,
    resolveWeekEntryGroup,
    scrollRecycleLockedRef,
    scrollRecycleRef,
    scrollTargetDateRef,
    scrollTargetTodayRef,
    scrollTargetWeekRef,
    selectedDate,
    selectedDateRef,
    selectedTaskCount: selectedTaskIds.size,
    setActionAnnouncement,
    setMobileView,
    setPlannerPanning,
    setSelectedDate,
    setShowWeeklyBacklog,
    setStartDate,
    startDate,
    syncPlannerDateToScroll,
    today
  });

  function handlePlannerScrollWithEntryRelease(event: UIEvent<HTMLDivElement>) {
    handlePlannerScroll(event);
    if (scrollRecycleLockedRef.current) return;
    const leadingGroup = leadingPlannerAlignmentGroup(event.currentTarget);
    if (leadingGroup) programmaticAlignGroupRef.current = leadingGroup;
  }

  // The expanded Timeline shows one day, so its header chevrons step by day instead of by week.
  const plannerNavigationRange: PlannerNavigationRange =
    plannerMode === "timeline" ? "day" : "week";

  function shiftPlannerRange(steps: number) {
    if (plannerNavigationRange === "day") {
      shiftSelectedDay(steps);
      return;
    }
    shiftWeek(steps);
  }

  async function copyAllOfflineCaptures() {
    try {
      const titles = await offlineQuickAdd.copyAll();
      if (!navigator.clipboard) throw new Error("Clipboard access is unavailable.");
      await navigator.clipboard.writeText(titles);
      setNotice("Copied all device-local task titles.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The local titles could not be copied.");
    }
  }

  async function performSignOut(discardPending: boolean): Promise<void> {
    setSigningOut(true);
    setSignOutError(null);
    signOutInProgressRef.current = true;
    let localReplicaPurged = false;
    try {
      if (usesReplica) {
        const result = await currentReplica().prepareForSessionEnd({ discardPending });
        if (result.status === "blocked") {
          signOutInProgressRef.current = false;
          setSignOutRecoveryOpen(true);
          return;
        }
        localReplicaPurged = true;
      }
      const response = await fetch("/api/auth/sign-out", { method: "POST" });
      if (!response.ok) throw new Error("Sign out failed.");
      window.location.assign("/");
    } catch {
      signOutInProgressRef.current = false;
      let sessionRecovered = false;
      if (localReplicaPurged && syncScopeToken) {
        try {
          await recoverPlannerReplicaSession(replicaOwnerId, syncScopeToken);
          sessionRecovered = true;
        } catch {
          // Ambiguous sign-out results stay fenced until the server confirms
          // that this exact authenticated session is still current.
        }
      }
      const message = !localReplicaPurged
        ? "Sign out failed. Your local planner was kept. Please try again."
        : sessionRecovered
          ? "Sign out failed after this device’s saved planner was cleared. Reload to restore your server data, then try again."
          : "Sign out could not be confirmed, so this device’s saved planner remains cleared. Reconnect and try signing out again.";
      setSignOutError(message);
      if (!signOutRecoveryOpen) {
        showPlannerNotification(() => {
          notifications.error("Sign out could not be completed", {
            id: "planner-sign-out",
            description: message,
            duration: localReplicaPurged ? Number.POSITIVE_INFINITY : undefined
          });
        });
      }
    } finally {
      setSigningOut(false);
    }
  }

  async function signOut(confirmed = false) {
    if (!confirmed && offlineCaptureEnabled && offlineQuickAdd.items.length > 0) {
      setSignOutWarningOpen(true);
      return;
    }
    setSignOutWarningOpen(false);

    if (mutations?.onSignOut) {
      try {
        await mutations.onSignOut();
      } catch {
        showPlannerNotification(() => {
          notifications.error("Sign out failed", {
            id: "planner-sign-out",
            description: "Please try again."
          });
        });
      }
      return;
    }

    if (usesReplica) {
      await syncReplica();
    }

    await performSignOut(confirmed);
  }

  async function resolveSyncConflict(
    conflict: PlannerReplicaConflict,
    action: "discard" | "retry"
  ): Promise<void> {
    const resolved = await currentReplica().resolveConflict(conflict.mutationId, action);
    if (!resolved) throw new Error("The conflict could not be resolved.");
    if (action === "retry") await retryReplica();
  }

  /** Retry is a user gesture, so it skips the client backoff (`replica.retry()`). */
  function retryReplicaSync() {
    void retryReplica();
  }

  function reviewReplicaConflicts() {
    setSyncReviewOpen(true);
  }

  function discardAndSignOut() {
    setSignOutWarningOpen(false);
    void performSignOut(true);
  }

  function updateSignOutRecoveryOpen(open: boolean) {
    setSignOutError(null);
    setSignOutRecoveryOpen(open);
  }

  function updateSyncReviewOpen(open: boolean) {
    setSyncReviewOpen(open);
  }

  async function discardSyncConflict(conflict: PlannerReplicaConflict): Promise<void> {
    await resolveSyncConflict(conflict, "discard");
  }

  async function retrySyncConflict(conflict: PlannerReplicaConflict): Promise<void> {
    await resolveSyncConflict(conflict, "retry");
  }

  function openMobileTaskComposer() {
    focusTaskComposer(mobileView === "planner" ? selectedPlannerGroup : null);
  }

  function focusPlannerAfterWeeklyReview() {
    requestAnimationFrame(() =>
      document.getElementById(AUTHENTICATED_PRODUCT_IDENTITY_ID)?.focus()
    );
  }

  function skipWeeklyReview() {
    if (weeklyReviewSaving) return;
    setWeeklyReviewCompletionError(null);
    setWeeklyReviewOpen(false);
    focusPlannerAfterWeeklyReview();
  }

  async function completeWeeklyReview() {
    if (!initialWeeklyReview || weeklyReviewSaving) return;

    setWeeklyReviewSaving(true);
    setWeeklyReviewCompletionError(null);
    try {
      const response = await fetch("/api/weekly-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reviewWeekStart: initialWeeklyReview.reviewWeekStart })
      });
      const result = (await response.json().catch(() => null)) as {
        completedWeekStart?: unknown;
      } | null;
      if (!response.ok || result?.completedWeekStart !== initialWeeklyReview.reviewWeekStart) {
        throw new Error("The weekly review completion was not confirmed.");
      }

      setWeeklyReviewOpen(false);
      focusPlannerAfterWeeklyReview();
    } catch {
      setWeeklyReviewCompletionError("This review was not saved. Try again, or skip it for now.");
    } finally {
      setWeeklyReviewSaving(false);
    }
  }

  function selectPlannerDate(date: string) {
    selectedDateRef.current = date;
    setSelectedDate(date);
    setShowWeeklyBacklog(false);
    setMobileView("planner");
  }

  function openDayPlan(date: string) {
    setInspectedTask(null);
    selectPlannerDate(date);
    setTimelinePanelOpen(false);
    setPlannerMode("timeline");
    requestAnimationFrame(() => planDoneButtonRef.current?.focus());
  }

  function closeDayPlan() {
    const date = selectedDateRef.current;
    setPlannerMode("tasks");
    requestAnimationFrame(() => {
      Array.from(document.querySelectorAll<HTMLButtonElement>(`[data-plan-day="${date}"]`))
        .find((button) => button.getClientRects().length > 0 && !button.disabled)
        ?.focus();
    });
  }

  function openSettings() {
    if (mutations?.onOpenSettings) {
      mutations.onOpenSettings();
    } else {
      window.location.assign("/settings/profile");
    }
  }

  useProductShellQuickAdd({
    disabled: quickAddReadOnly,
    expanded: quickAddOpen,
    shortcutReady: true,
    onActivate: (trigger) => {
      quickAddTriggerRef.current = trigger;
      setQuickAddOpen(true);
    }
  });
  useProductShellAccount({
    name: user.name ?? null,
    email: user.email,
    onOpenSettings: openSettings,
    onSignOut: () => void signOut()
  });
  const braindumpTasks = groups[BRAINDUMP_GROUP] ?? [];
  const displayedPlannerGroups = useMemo(() => {
    if (plannerQuickLinkFilter === null) return groups;
    return Object.fromEntries(
      Object.entries(groups).map(([group, tasks]) => [
        group,
        tasks.filter((task) => plannerQuickLinkMatchesTask(task, plannerQuickLinkFilter, today))
      ])
    ) as PlannerTaskGroups;
  }, [groups, plannerQuickLinkFilter, today]);
  const displayedBraindumpTasks = displayedPlannerGroups[BRAINDUMP_GROUP] ?? [];
  const [rolloverCoachingState, acknowledgeRolloverCoachingTask] = useRolloverCoaching(
    user.id ?? user.email
  );
  const rolloverCoachingTask = useMemo(
    () =>
      selectRolloverCoachingTask(displayedPlannerGroups[today] ?? [], {
        today,
        readOnly,
        state: rolloverCoachingState
      }),
    [displayedPlannerGroups, readOnly, rolloverCoachingState, today]
  );

  function renderRolloverCoachingNotice(date: string) {
    if (date !== today || !rolloverCoachingTask) return undefined;
    const task = rolloverCoachingTask;
    const acknowledge = () => acknowledgeRolloverCoachingTask(task, today);
    // Every choice reuses an authoritative mutation path; the notice never changes a task itself.
    return (
      <RolloverCoachingNotice
        key={task.id}
        taskTitle={task.title}
        currentDate={today}
        rescheduleOptions={taskDayOptions}
        disabled={placementControlsDisabled}
        disabledReason={
          placementControlsDisabled
            ? "Task planning actions are temporarily unavailable."
            : undefined
        }
        onKeep={() => {
          acknowledge();
          setActionAnnouncement(`Kept ${task.title} on Today.`);
          focusTask(task.id, today);
        }}
        onReschedule={async (destination) => {
          await moveTaskToGroup(task, destination);
          acknowledge();
        }}
        onComplete={async () => {
          const completed = await toggleTask(task, { notifyFailure: false, focusFailure: false });
          if (!completed) throw new Error("The task was not completed.");
          acknowledge();
          focusTask(task.id, today);
        }}
        onReturnToBraindump={async () => {
          await moveTaskToGroup(task, null);
          acknowledge();
        }}
      />
    );
  }
  const activeBraindumpTasks = braindumpTasks.filter((task) => !task.completed);
  const displayedActiveBraindumpTasks = displayedBraindumpTasks.filter((task) => !task.completed);
  const displayedCompletedBraindumpTasks =
    completedBraindumpStatus === "loaded"
      ? displayedBraindumpTasks.filter((task) => task.completed)
      : [];
  const plannerQuickLinkFilterActive =
    plannerQuickLinkFilter !== null && plannerQuickLinkFilter !== "smart:all";
  const plannerQuickLinkTodayOnly = isPlannerQuickLinkTodayOnly(
    plannerQuickLinkFilter,
    plannerQuickLinkDisplayEmptyDays,
    isNarrowViewport
  );
  useLayoutEffect(() => {
    if (mobileViewInitializedRef.current) return;
    mobileViewInitializedRef.current = true;
    initializeMobilePlannerView(initialMobileViewRef.current);
  }, [initializeMobilePlannerView]);
  const taskDetailsOpen = Boolean(activeInspectedTask);
  useEffect(() => {
    setMobileNavigationHidden(taskDetailsOpen);
    return () => setMobileNavigationHidden(false);
  }, [setMobileNavigationHidden, taskDetailsOpen]);
  const selectedVisibleTasks = useMemo(
    () => flattenTaskGroups(groups).filter((task) => selectedTaskIds.has(task.id)),
    [groups, selectedTaskIds]
  );
  const selectedVisibleTaskIds = useMemo(
    () =>
      flattenTaskGroups(materializedGroups)
        .filter((task) => selectedTaskIds.has(task.id))
        .map(({ id }) => id),
    [materializedGroups, selectedTaskIds]
  );
  const contextSelectionAllCompleted =
    selectedVisibleTasks.length > 0 && selectedVisibleTasks.every((task) => task.completed);
  const selectedContextListId = sharedTaskListId(selectedVisibleTasks);
  const selectedContextList = selectedContextListId
    ? listsById.get(selectedContextListId)
    : undefined;
  const backlogTasks = groups[backlogGroup] ?? [];
  const plannedRepeatPreviewsByDate = useMemo(() => {
    const previews: Record<string, PlannedRepeatPreview[]> = {};
    for (const task of flattenTaskGroups(displayedPlannerGroups)) {
      if (task.completed || task.recurrenceStatus !== "active") continue;
      const template = task.recurrencePreviewTemplate ?? {
        title: task.title,
        notes: task.notes ?? null,
        plannedMinutes: task.plannedMinutes ?? null,
        priority: task.priority,
        listId: task.listId ?? null,
        labelIds: task.labelIds ?? [],
        checklistTotal: task.checklistProgress?.total ?? 0,
        reminder: null
      };
      const currentLabelNamesById = new Map(
        (task.labelIds ?? []).flatMap((labelId, index) => {
          const name = task.labels?.[index];
          return name ? [[labelId, name] as const] : [];
        })
      );
      const list = listsById.get(template.listId ?? "");
      const labels = template.labelIds.flatMap((labelId) => {
        const option = allTaskLabelsById.get(labelId);
        const name = option?.name ?? currentLabelNamesById.get(labelId);
        return name ? [{ name, colorToken: option?.colorToken ?? ("stone" as const) }] : [];
      });
      for (const date of task.recurrenceFutureDates ?? []) {
        const override = plannedRepeatVisibilityOverrides.get(`${task.id}:${date}`);
        if (override?.visible === false) continue;
        if (date <= today) continue;
        const dayPreviews = previews[date] ?? [];
        const reminderDate = template.reminder
          ? addDays(parseISO(date), template.reminder.dayOffsetFromAnchor)
          : null;
        dayPreviews.push({
          key: `${task.id}:${date}`,
          sourceTaskId: task.id,
          date,
          dateLabel: dateLabels[date] ?? date,
          title: template.title,
          notes: template.notes,
          plannedMinutes: template.plannedMinutes,
          priority: template.priority,
          ...taskListIdentityProps(list),
          labels,
          checklistTotal: template.checklistTotal,
          reminderLabel:
            reminderDate && template.reminder
              ? `${format(reminderDate, "MMM d")} · ${template.reminder.localTime}`
              : null,
          reminderTimeZone: template.reminder?.timezone ?? null
        });
        previews[date] = dayPreviews;
      }
    }
    for (const override of plannedRepeatVisibilityOverrides.values()) {
      if (plannerQuickLinkFilterActive) continue;
      if (!override.visible || override.preview.date <= today) continue;
      const dayPreviews = previews[override.preview.date] ?? [];
      if (!dayPreviews.some((preview) => preview.key === override.preview.key)) {
        dayPreviews.push(override.preview);
        previews[override.preview.date] = dayPreviews;
      }
    }
    return previews;
  }, [
    allTaskLabelsById,
    dateLabels,
    displayedPlannerGroups,
    listsById,
    plannerQuickLinkFilterActive,
    plannedRepeatVisibilityOverrides,
    today
  ]);
  const dayTimeBreakdownItemsByDate = useMemo(
    () =>
      Object.fromEntries(
        dates.map((date) => [
          date,
          [
            ...(displayedPlannerGroups[date] ?? []).map((task) =>
              dayTimeBreakdownItemProjection(
                task,
                listsById.get(task.listId ?? ""),
                allTaskLabelsById
              )
            ),
            ...(plannedRepeatPreviewsByDate[date] ?? []).map(plannedRepeatTimeBreakdownItem)
          ]
        ])
      ) as Record<string, DayTimeBreakdownItem[]>,
    [allTaskLabelsById, dates, displayedPlannerGroups, listsById, plannedRepeatPreviewsByDate]
  );
  const selectedTimelineTasks = useMemo(
    () =>
      (groups[selectedDate] ?? []).map((task) => {
        const list = listsById.get(task.listId ?? "");
        return {
          id: task.id,
          title: task.title,
          plannedMinutes: task.plannedMinutes ?? null,
          plannedStartMinutes: task.plannedStartMinutes ?? null,
          dueTime: task.dueDate === selectedDate ? task.dueTime : null,
          completed: task.completed,
          completedAtMinutes: task.completedAt
            ? timelinePendingTaskIds.has(task.id) && task.plannedStartMinutes != null
              ? task.plannedStartMinutes + (task.plannedMinutes ?? 30)
              : completedAtMinutesForPlannedDate(
                  user.timeZone,
                  selectedDate,
                  new Date(task.completedAt)
                )
            : null,
          priority: task.priority,
          ...taskListIdentityProps(list),
          labels: task.labels,
          labelColorTokens: task.labelIds?.map(
            (labelId) => allTaskLabelsById.get(labelId)?.colorToken ?? "stone"
          ),
          labelIcons: task.labelIds?.map((labelId) => allTaskLabelsById.get(labelId)?.icon ?? null),
          labelCustomIconUrls: task.labelIds?.map(
            (labelId) => allTaskLabelsById.get(labelId)?.customIconUrl ?? null
          ),
          originLabel: task.origin?.kind === "google_calendar" ? "Google Calendar" : null
        };
      }),
    [allTaskLabelsById, groups, listsById, selectedDate, timelinePendingTaskIds, user.timeZone]
  );
  const selectedCalendarEvents = calendarEventsByDate[selectedDate] ?? [];
  const selectedCalendarEventsStatus = calendarEventsStatusByDate[selectedDate] ?? "idle";
  const selectedCalendarEventStatusMessage =
    selectedCalendarEventsStatus === "loading" && selectedCalendarEvents.length === 0
      ? { state: "loading" as const, message: "Loading calendar events…" }
      : selectedCalendarEventsStatus === "error"
        ? {
            state: "error" as const,
            message:
              selectedCalendarEvents.length > 0
                ? "Calendar events could not be refreshed. Last-confirmed events remain visible."
                : "Calendar events could not be loaded. Your tasks are unaffected."
          }
        : null;
  const selectedPlanDayTasks = groups[selectedDate] ?? [];
  const selectedPlanTaskEntries = selectedPlanDayTasks.map((task, index) => ({ task, index }));

  function sortableTaskProps(
    task: PlannerTask,
    group: string,
    index: number,
    options: {
      readOnly: boolean;
      deemphasized?: boolean;
      scheduledTime?: boolean;
    }
  ): SortableTaskProps {
    const recurrenceStatus =
      task.recurrenceStatus ??
      [...plannedRepeatVisibilityOverrides.values()].find(
        ({ preview }) => preview.sourceTaskId === task.id
      )?.sourceRecurrenceStatus;
    return {
      task: recurrenceStatus && !task.recurrenceStatus ? { ...task, recurrenceStatus } : task,
      aiSuggestionsEnabled: aiTaskSuggestionsEnabled && !quickAddOffline,
      durationPending: automaticDurationProgress.isPending(task.id),
      list: listsById.get(task.listId ?? ""),
      selectionList: selectedContextList,
      today,
      currentMinutes: currentLocalMinutes,
      index,
      group,
      readOnly: options.readOnly,
      deemphasized: options.deemphasized,
      selected: activeInspectedTask?.id === task.id || selectedTaskIds.has(task.id),
      bulkSelected: selectedTaskIds.has(task.id),
      selectionTaskIds: selectedVisibleTaskIds,
      selectionTasks: selectedVisibleTasks,
      contextMenuEnabled: desktopFinePointer,
      contextSelectionCount: selectedTaskIds.size,
      contextSelectionAllCompleted,
      placementPending: placementControlsDisabled || placementTaskIds.has(task.id),
      keyboardDragActive,
      dayOptions: taskDayOptions,
      dueOptions: quickAddDueOptions,
      labelOptions: allTaskLabels,
      listOptions: quickAddLists,
      labelsById: allTaskLabelsById,
      labelsLoading: quickAddLabelsLoading,
      labelsOffline: quickAddOffline && !usesReplica,
      listLabelsOffline: listLabelsNeedConnectionFor(task),
      statusChoiceNeedsConnection: statusChoiceNeedsConnectionFor,
      statusPickerTask: statusPickerTaskFor,
      instructionsId,
      onToggle: (selectedTask, origin) =>
        void toggleTask(selectedTask, { celebrationOrigin: origin }),
      onEdit: (selectedTask, event) => handleTaskActivation(selectedTask, group, event),
      onContextMenuOpen: handleTaskContextMenuOpen,
      onCopyForAssistant: copyTaskForAssistant,
      onOpenInCodex: openTaskInCodex,
      onCopyTask: copyTask,
      onCopySelection: copySelectedTasks,
      onDuplicate: duplicateTask,
      duplicateDisabled: readOnly || (quickAddOffline && !usesReplica) || placementControlsDisabled,
      onGroupSelection: openGroupingDialog,
      groupingUnavailable,
      groupingNeedsConnection,
      onToggleSelectionCompletion: toggleSelectedTasksCompletion,
      onToggleFromMenu: async (selectedTask) => {
        await toggleTask(selectedTask);
      },
      onMoveSelection: moveSelectedTasks,
      onAssignSelectionList: assignSelectedTasksToList,
      onToggleSelectionLabel: toggleLabelForSelectedTasks,
      onSetSelectionPriority: setSelectedTasksPriority,
      onSetSelectionStatus: setSelectedTasksStatus,
      onSetSelectionDue: setSelectedTasksDueDate,
      onMove: moveTaskToGroup,
      onUpdate: updateTask,
      onSetScheduledTime: options.scheduledTime
        ? async (selectedTask, plannedStartMinutes) => {
            const saved = await setTimelineStart(selectedTask.id, plannedStartMinutes, group, {
              inlineFailure: true
            });
            if (!saved) {
              throw new Error("The scheduled time could not be changed. Try again.");
            }
          }
        : undefined,
      onToggleLabel: toggleTaskLabel,
      onAssignList: assignTaskOrganization,
      onSetDue: setTaskDue,
      onSetStatus: setTaskStatus,
      renderRecurrenceControl: (disabled) => renderTaskRecurrenceControl(task, disabled),
      renderChecklistControl: (disabled) => renderTaskChecklistControl(task, disabled)
    };
  }

  const selectedPlanTaskList = (
    <DropZone
      id={selectedDate}
      externalDropTarget={linearWorkDrag.destination?.key === selectedDate}
      label={dateLabels[selectedDate] ?? selectedDate}
      dimension="planning"
      terminalIndex={selectedPlanDayTasks.length}
      disabled={placementControlsDisabled || !selectedPlannerGroupLoaded}
      className="min-h-full min-w-0"
    >
      {selectedPlanTaskEntries.length === 0 ? (
        <p className="rounded-lg bg-muted/60 px-3 py-4 text-sm text-muted-foreground">
          Add a task to this day before planning it.
        </p>
      ) : (
        <TaskList>
          {selectedPlanTaskEntries.map(({ task, index }, entryIndex) => (
            <PlanningTaskRow
              key={task.id}
              externalInsertion={linearWorkDropBeforeTaskId === task.id}
              group={selectedDate}
              index={index}
              disabled={placementControlsDisabled || !selectedPlannerGroupLoaded}
              terminalIndex={
                entryIndex === selectedPlanTaskEntries.length - 1
                  ? selectedPlanDayTasks.length
                  : undefined
              }
            >
              <SortableTask
                {...sortableTaskProps(task, selectedDate, index, {
                  readOnly: readOnly || !selectedPlannerGroupLoaded,
                  scheduledTime: true
                })}
              />
            </PlanningTaskRow>
          ))}
        </TaskList>
      )}
    </DropZone>
  );
  const backlogRemainingMinutes = backlogLoaded ? calculateRemainingMinutes(backlogTasks) : null;
  const currentRangePagination = rangePagination.key === visibleRangeKey ? rangePagination : null;
  const replicaRangeSyncing = usesReplica && replicaSnapshot?.phase === "syncing";
  const replicaRangeComplete =
    usesReplica && replicaSnapshot?.phase === "idle" && replicaSnapshot.lastSyncedAt !== null;
  const showRangePagination =
    mode === "live" &&
    !offlineRestore &&
    !replicaRangeComplete &&
    currentRangePagination !== null &&
    (currentRangePagination.nextCursor !== null || currentRangePagination.exhaustedByUser);

  function setPlannedRepeatPending(key: string, pending: boolean) {
    setPlannedRepeatPendingKeys((current) => {
      const next = new Set(current);
      if (pending) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  function focusPlannedRepeatDismiss(key: string) {
    const preview = Array.from(
      document.querySelectorAll<HTMLElement>("[data-planned-repeat-key]")
    ).find((element) => element.dataset.plannedRepeatKey === key);
    preview?.querySelector<HTMLButtonElement>('[data-planned-repeat-action="dismiss"]')?.focus();
  }

  async function setPlannedRepeatVisibility(
    preview: PlannedRepeatPreview,
    visible: boolean
  ): Promise<void> {
    if (plannedRepeatPendingKeys.has(preview.key) || !ensureWritable() || quickAddOffline) return;
    const sourceTask = flattenTaskGroups(groupsRef.current).find(
      (task) => task.id === preview.sourceTaskId
    );
    if (!sourceTask) {
      const message = `“${preview.title}” could not be changed. Refresh Planner and try again.`;
      setActionAnnouncement(message);
      showPlannerNotification(() => {
        notifications.error("Planned repeat could not be changed", {
          id: `planned-repeat-error-${preview.key}`,
          description: "Refresh Planner and try again."
        });
      });
      return;
    }

    setPlannedRepeatPending(preview.key, true);
    try {
      const result = usesLiveMutationTransport
        ? await persistRecurrencePreviewVisibility(preview.sourceTaskId, preview.date, visible)
        : {
            futureDates: visible
              ? Array.from(
                  new Set([...(sourceTask.recurrenceFutureDates ?? []), preview.date])
                ).sort()
              : (sourceTask.recurrenceFutureDates ?? []).filter((date) => date !== preview.date)
          };
      updateAdvancedTaskMetadata(preview.sourceTaskId, {
        recurrenceFutureDates: result.futureDates
      });
      if (!usesLiveMutationTransport) {
        setPlannedRepeatVisibilityOverrides((current) => {
          const next = new Map(current);
          next.set(preview.key, {
            visible,
            preview,
            sourceRecurrenceStatus: "active"
          });
          return next;
        });
      }
      if (usesReplica) void syncReplica();
      setNotice(null);
      setActionAnnouncement(
        visible
          ? `Restored ${preview.title} on ${preview.dateLabel}.`
          : `Dismissed ${preview.title} on ${preview.dateLabel}.`
      );
      if (visible) {
        notifications.dismiss(`planned-repeat-dismiss-${preview.key}`);
        window.setTimeout(() => focusPlannedRepeatDismiss(preview.key), 0);
        window.setTimeout(() => focusPlannedRepeatDismiss(preview.key), 250);
      } else {
        focusGroupFallback(preview.date);
        showPlannerNotification(() => {
          notifications.action(`Dismissed “${preview.title}” on ${preview.dateLabel}`, {
            id: `planned-repeat-dismiss-${preview.key}`,
            description: "The repeating schedule stays the same.",
            action: {
              label: "Undo",
              onClick: () => void setPlannedRepeatVisibility(preview, true)
            }
          });
        });
      }
    } catch {
      const message = visible
        ? `“${preview.title}” could not be restored. Try again.`
        : `“${preview.title}” could not be dismissed. Try again.`;
      setActionAnnouncement(message);
      showPlannerNotification(() => {
        notifications.error(
          visible
            ? "Planned repeat could not be restored"
            : "Planned repeat could not be dismissed",
          {
            id: `planned-repeat-error-${preview.key}`,
            description: "Try again."
          }
        );
      });
    } finally {
      setPlannedRepeatPending(preview.key, false);
    }
  }

  async function setCalendarEventVisibility(
    event: DayTimelineEvent,
    date: string,
    visible: boolean
  ): Promise<void> {
    if (calendarEventPendingIds.has(event.id)) return;
    setCalendarEventPending(event.id, true);
    try {
      const response = await fetch(`/api/calendar/events/${encodeURIComponent(event.id)}/planner`, {
        method: "PATCH",
        headers: { accept: "application/json", "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ visible })
      });
      const result = (await response.json().catch(() => null)) as {
        eventId?: unknown;
        plannerDisposition?: unknown;
      } | null;
      const expectedDisposition = visible ? "visible" : "dismissed";
      if (
        !response.ok ||
        result?.eventId !== event.id ||
        result.plannerDisposition !== expectedDisposition
      ) {
        throw new Error();
      }
      setCalendarEventDisposition(event.id, expectedDisposition);
      setNotice(null);
      setActionAnnouncement(
        visible ? `Restored ${event.title} to Planner.` : `Dismissed ${event.title} from Planner.`
      );
      if (visible) {
        notifications.dismiss(`calendar-event-dismiss-${event.id}`);
        focusCalendarEvent(event.id);
        window.setTimeout(() => focusCalendarEvent(event.id), 250);
      } else {
        focusGroupFallback(date);
        showPlannerNotification(() => {
          notifications.action(`Dismissed “${event.title}” from Planner`, {
            id: `calendar-event-dismiss-${event.id}`,
            description: "The Google Calendar event was not changed.",
            action: {
              label: "Undo",
              onClick: () => void setCalendarEventVisibility(event, date, true)
            }
          });
        });
      }
    } catch {
      const message = visible
        ? `“${event.title}” could not be restored. Try again.`
        : `“${event.title}” could not be dismissed. Try again.`;
      setNotice(message);
      setActionAnnouncement(message);
    } finally {
      setCalendarEventPending(event.id, false);
    }
  }

  /** About three seconds of animation frames for a calendar-created task to arrive by sync. */
  const CALENDAR_TASK_FOCUS_ATTEMPTS = 180;

  async function createTaskFromCalendarEvent(event: DayTimelineEvent, date: string): Promise<void> {
    if (calendarEventPendingIds.has(event.id)) return;
    setCalendarEventPending(event.id, true);
    try {
      const response = await fetch(`/api/calendar/events/${encodeURIComponent(event.id)}/task`, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ plannedDate: date })
      });
      const result = (await response.json().catch(() => null)) as {
        eventId?: unknown;
        taskId?: unknown;
        plannerDisposition?: unknown;
      } | null;
      if (
        !response.ok ||
        result?.eventId !== event.id ||
        typeof result.taskId !== "string" ||
        result.plannerDisposition !== "task_created"
      ) {
        throw new Error();
      }
      setCalendarEventDisposition(event.id, "task_created");
      setNotice(null);
      setActionAnnouncement(`Created task ${event.title} from the calendar event.`);
      focusGroupFallback(date);
      if (usesReplica) {
        // The server created the task; the pull that brings it into the replica runs in the
        // background, and focus moves to the card once it arrives (LF-12).
        void syncReplica();
        focusTask(result.taskId, date, CALENDAR_TASK_FOCUS_ATTEMPTS);
      } else {
        await loadVisiblePlannerRange({ background: true, force: true });
        focusTask(result.taskId, date);
      }
    } catch {
      const message = `A task could not be created from “${event.title}”. The calendar event is still visible.`;
      setNotice(message);
      setActionAnnouncement(message);
    } finally {
      setCalendarEventPending(event.id, false);
    }
  }

  async function setTimelineStart(
    taskId: string,
    plannedStartMinutes: number | null,
    date = selectedDate,
    options: { inlineFailure?: boolean; announcement?: string } = {}
  ): Promise<boolean> {
    if (!ensureWritable()) return false;
    const selectedTask = (groupsRef.current[date] ?? []).find((task) => task.id === taskId);
    if (!selectedTask) return false;
    const keys = [taskQueueKey(taskId)];
    const mutationId = beginMutation(
      { kind: "update", taskId, values: { plannedStartMinutes } },
      keys
    );
    setTimelinePendingTaskIds((current) => new Set(current).add(taskId));
    try {
      const saved = await enqueueMutationRef.current(keys, async () => {
        if (usesReplica) {
          return setTaskPlannedStart(
            { replica: currentReplica() },
            { taskId, plannedStartMinutes }
          );
        }
        if (selectedTask.parentTaskId) {
          return mode === "mock"
            ? {
                ...selectedTask,
                plannedStartMinutes,
                version: (selectedTask.version ?? 0) + 1
              }
            : patchTimelineStart(currentTask(selectedTask), plannedStartMinutes);
        }
        if (!usesLiveMutationTransport) {
          return {
            ...selectedTask,
            plannedStartMinutes,
            version: (selectedTask.version ?? 0) + 1
          };
        }
        return patchTimelineStart(currentTask(selectedTask), plannedStartMinutes);
      });
      confirmMutation(mutationId, saved ? [saved] : []);
      if (saved) mergeInspectedTaskResult(saved);
      if (usesReplica) void syncReplica();
      if (!options.inlineFailure) {
        setActionAnnouncement(
          options.announcement ??
            (plannedStartMinutes === null
              ? `${selectedTask.title} removed from the timeline.`
              : `${selectedTask.title} moved to ${String(Math.floor(plannedStartMinutes / 60)).padStart(2, "0")}:${String(plannedStartMinutes % 60).padStart(2, "0")}.`)
        );
      }
      return true;
    } catch (error) {
      failMutation(mutationId);
      reconcileTaskSystemConflict(error, { contextual: true });
      if (!options.inlineFailure) setNotice("Timeline placement was not changed. Try again.");
      return false;
    } finally {
      setTimelinePendingTaskIds((current) => {
        const next = new Set(current);
        next.delete(taskId);
        return next;
      });
    }
  }

  /**
   * Drops a task onto a timeline slot from anywhere in the planner. A task that
   * is not already on the target day is moved there first, because
   * `setTimelineStart` only patches a start time and would otherwise leave the
   * drop silently unapplied.
   */
  async function scheduleTaskOnTimeline(
    taskId: string,
    date: string,
    plannedStartMinutes: number
  ): Promise<boolean> {
    const task = flattenTaskGroups(groupsRef.current).find((candidate) => candidate.id === taskId);
    if (!task) return false;
    if (taskGroup(task) === date) return setTimelineStart(taskId, plannedStartMinutes, date);

    const time = `${String(Math.floor(plannedStartMinutes / 60)).padStart(2, "0")}:${String(
      plannedStartMinutes % 60
    ).padStart(2, "0")}`;
    try {
      await moveTaskToGroup(task, date, { announce: false });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The task was not moved. Try again.");
      return false;
    }
    return setTimelineStart(taskId, plannedStartMinutes, date, {
      announcement: `Moved ${task.title} to ${taskGroupLabel(date, "planning")} at ${time}.`
    });
  }

  async function setTimelineDuration(taskId: string, plannedMinutes: number, date = selectedDate) {
    const selectedTask = (groups[date] ?? []).find((task) => task.id === taskId);
    if (!selectedTask) return;
    setTimelinePendingTaskIds((current) => new Set(current).add(taskId));
    try {
      await updateTask(selectedTask, { plannedMinutes });
      setActionAnnouncement(`${selectedTask.title} resized to ${plannedMinutes} minutes.`);
    } catch {
      setNotice("Timeline duration was not changed. Try again.");
    } finally {
      setTimelinePendingTaskIds((current) => {
        const next = new Set(current);
        next.delete(taskId);
        return next;
      });
    }
  }

  async function correctCompletedTimeline(
    taskId: string,
    plannedStartMinutes: number,
    plannedMinutes: number,
    date = selectedDate
  ) {
    if (!ensureWritable()) return;
    const selectedTask = (groupsRef.current[date] ?? []).find((task) => task.id === taskId);
    const correction = selectedTask
      ? completedTimelineCorrection(
          selectedTask,
          plannedStartMinutes,
          plannedMinutes,
          user.timeZone
        )
      : null;
    if (!selectedTask || !correction) return;
    const { completedAt } = correction;
    const keys = [taskQueueKey(taskId)];
    const mutationId = beginMutation(
      {
        kind: "update",
        taskId,
        values: { plannedStartMinutes, plannedMinutes, completedAt }
      },
      keys
    );
    setTimelinePendingTaskIds((current) => new Set(current).add(taskId));
    try {
      const saved = await enqueueMutationRef.current(keys, async () => {
        if (usesReplica) {
          return correctCompletedTaskTimeline(
            { replica: currentReplica() },
            { taskId, correction }
          );
        }
        if (!usesLiveMutationTransport) {
          return {
            ...selectedTask,
            plannedStartMinutes,
            plannedMinutes,
            completedAt,
            version: (selectedTask.version ?? 0) + 1
          };
        }
        return patchCompletedTimeline(
          currentTask(selectedTask),
          plannedStartMinutes,
          plannedMinutes
        );
      });
      confirmMutation(mutationId, saved ? [saved] : []);
      if (saved) mergeInspectedTaskResult(saved);
      if (usesReplica) void syncReplica();
      setActionAnnouncement(
        `${selectedTask.title} corrected to ${String(Math.floor(plannedStartMinutes / 60)).padStart(2, "0")}:${String(plannedStartMinutes % 60).padStart(2, "0")} for ${plannedMinutes} minutes.`
      );
    } catch (error) {
      failMutation(mutationId);
      reconcileTaskSystemConflict(error, { contextual: true });
      setNotice("Completed Timeline timing was not changed. Try again.");
    } finally {
      setTimelinePendingTaskIds((current) => {
        const next = new Set(current);
        next.delete(taskId);
        return next;
      });
    }
  }

  const braindumpTerminalIndex = activeBraindumpTasks.length
    ? Math.max(
        0,
        braindumpTasks.findIndex((candidate) => candidate.id === activeBraindumpTasks.at(-1)?.id) +
          1
      )
    : 0;
  const renderBraindumpTask = (task: TaskCardTask) => {
    const plannerTask = task as PlannerTask;
    const taskIndex = Math.max(
      0,
      braindumpTasks.findIndex((candidate) => candidate.id === plannerTask.id)
    );
    return (
      <PlanningTaskRow
        key={task.id}
        externalInsertion={linearWorkDropBeforeTaskId === task.id}
        group={BRAINDUMP_GROUP}
        index={taskIndex}
        disabled={placementControlsDisabled}
        terminalIndex={
          !plannerTask.completed && plannerTask.id === displayedActiveBraindumpTasks.at(-1)?.id
            ? braindumpTerminalIndex
            : undefined
        }
      >
        <SortableTask
          {...sortableTaskProps(plannerTask, BRAINDUMP_GROUP, taskIndex, { readOnly })}
        />
      </PlanningTaskRow>
    );
  };

  function weeklyBacklogColumnClass(weekStart: string) {
    const expanded = expandedDesktopBacklogWeeks.has(weekStart);
    const primaryBacklog = weekStart === startDate;
    if (!expanded) {
      return cn(
        primaryBacklog && showWeeklyBacklog ? "block min-h-0 w-full max-w-full" : "hidden",
        "shrink-0 md:flex md:h-full md:w-[5.25rem] md:max-w-none md:items-start md:border-l md:border-border md:pl-2 md:snap-start md:first:border-l-0"
      );
    }
    return cn(
      "min-h-0 w-full max-w-full shrink-0 md:h-full md:w-[18rem] md:snap-start 2xl:w-[19.5rem]",
      primaryBacklog ? (showWeeklyBacklog ? "block" : "hidden md:block") : "hidden md:block"
    );
  }

  function renderWeeklyBacklogColumn(weekStart: string) {
    const group = weeklyBacklogGroup(weekStart);
    const canonicalTasks = groups[group] ?? [];
    const tasks = displayedPlannerGroups[group] ?? [];
    const loaded = usesReplica ? storageReady : mode !== "live" || loadedDates.has(weekStart);
    const failed = !loaded && failedDates.has(weekStart);
    const loading = !loaded && (loadingDates.has(weekStart) || !failed);
    const failureMessage = plannerRangeFailureMessage({
      destination: "backlog",
      loaded,
      failed
    });
    const remainingMinutes = loaded ? calculateRemainingMinutes(tasks) : null;
    const expanded = expandedDesktopBacklogWeeks.has(weekStart);
    const mobilePrimaryBacklog = isNarrowViewport && weekStart === startDate;
    const canExpand = !loaded || tasks.length > 0;
    const accessibleWeekStart = format(parseISO(weekStart), "MMMM d, yyyy");
    const relativeWeek = getPlannerWeekLabel(weekStart, today);
    const panelId = `desktop-weekly-backlog-${weekStart}`;
    const compactBacklogContent = (
      <>
        <span className="text-[0.625rem] font-medium leading-4">{relativeWeek}</span>
        <InboxIcon className="size-4" aria-hidden="true" />
        <span className="text-xs font-semibold">Backlog</span>
        <span className="text-[0.6875rem] tabular-nums" aria-hidden="true">
          {remainingMinutes === null ? "—" : formatPlannedDuration(remainingMinutes)}
        </span>
      </>
    );

    if (!expanded && !mobilePrimaryBacklog) {
      return canExpand ? (
        <button
          type="button"
          data-week-backlog-toggle={weekStart}
          aria-label={`Show Backlog for week of ${accessibleWeekStart}`}
          aria-description={
            remainingMinutes === null
              ? "Planned time loading"
              : `${formatPlannedDuration(remainingMinutes, "long")} remaining planned time`
          }
          aria-controls={panelId}
          aria-expanded={false}
          className="mt-1 flex min-h-28 w-full flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-center text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setDesktopBacklogExpanded(weekStart, true)}
        >
          {compactBacklogContent}
          <ChevronRightIcon className="size-3.5" aria-hidden="true" />
        </button>
      ) : (
        <div
          role="group"
          data-week-backlog-empty={weekStart}
          data-week-backlog-focus-target={weekStart}
          aria-label={`Backlog for week of ${accessibleWeekStart}`}
          aria-description="No tasks in this Backlog"
          tabIndex={-1}
          className="mt-1 flex min-h-28 w-full flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-2 text-center text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {compactBacklogContent}
        </div>
      );
    }

    return (
      <DropZone
        id={group}
        externalDropTarget={linearWorkDrag.destination?.key === group}
        controlsId={panelId}
        label={`Weekly backlog for ${accessibleWeekStart}`}
        dimension="planning"
        terminalIndex={canonicalTasks.length}
        busy={loading}
        disabled={
          placementControlsDisabled ||
          !loaded ||
          (mobilePrimaryBacklog &&
            (Boolean(activeInspectedTask) || mobileView !== "planner" || !showWeeklyBacklog))
        }
        className="h-full w-full"
      >
        <DayColumn
          destinationId={group}
          dateLabel="Backlog"
          dateSubLabel={relativeWeek}
          dateAccessibleLabel={`Weekly backlog for ${accessibleWeekStart}`}
          tasks={tasks}
          remainingMinutes={remainingMinutes}
          headerAction={
            <>
              <DayTaskSortMenu
                dateLabel={`Backlog for week of ${accessibleWeekStart}`}
                busy={sortingDay === group}
                listSortAvailable={listOrderAvailable}
                disabled={
                  readOnly ||
                  !loaded ||
                  plannerQuickLinkFilterActive ||
                  (placementControlsDisabled && sortingDay !== group) ||
                  !canSortUnscheduledDayTasks(tasks)
                }
                onSort={(option) => sortPlannerGroup(group, option)}
              />
              {!mobilePrimaryBacklog ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  data-week-backlog-toggle={weekStart}
                  aria-label={`Collapse Backlog for week of ${accessibleWeekStart}`}
                  aria-controls={panelId}
                  aria-expanded={true}
                  onClick={() => setDesktopBacklogExpanded(weekStart, false)}
                >
                  <ChevronLeftIcon aria-hidden="true" />
                </Button>
              ) : null}
            </>
          }
          readOnly={readOnly || !loaded}
          emptyTitle={loaded ? "Nothing waiting this week" : undefined}
          emptyDescription={
            loaded ? "Keep flexible work here until it belongs on a day." : undefined
          }
          onAddTask={
            loaded
              ? (title, options, operationKeys) =>
                  createContextualTask(group, title, options, operationKeys)
              : undefined
          }
          composerDueOptions={quickAddDueOptions}
          composerValue={contextualTaskComposerValue(group)}
          onComposerDraftChange={(value) => taskCreationDrafts.setContextualDraft(group, value)}
          composerOperation={taskCreationDrafts.contextualDraft(group).operation}
          onComposerOperationChange={(operation) =>
            taskCreationDrafts.setContextualOperation(group, operation)
          }
          composerDraftStorageError={taskCreationDrafts.storageError}
          composerListOptions={quickAddLists}
          composerLabelOptions={allTaskLabels}
          composerLabelsLoading={quickAddLabelsLoading}
          composerMetadataOffline={quickAddOffline && !usesReplica}
          composerListLabelsOffline={quickAddOffline}
          composerAttachmentsOffline={quickAddOffline}
          composerAttachmentsSavedOnDevice={captureSavesFiles}
          renderTask={(task, index) => {
            const { index: resolvedIndex, terminalIndex } = visiblePlannerTaskPlacement(
              canonicalTasks,
              task.id,
              index,
              tasks.length
            );
            return (
              <PlanningTaskRow
                key={task.id}
                externalInsertion={linearWorkDropBeforeTaskId === task.id}
                group={group}
                index={resolvedIndex}
                disabled={placementControlsDisabled || !loaded}
                terminalIndex={terminalIndex}
              >
                <SortableTask
                  {...sortableTaskProps(task as PlannerTask, group, resolvedIndex, {
                    readOnly: readOnly || !loaded
                  })}
                />
              </PlanningTaskRow>
            );
          }}
          className="h-full md:min-h-0"
        >
          {failureMessage && tasks.length === 0 ? (
            <div
              className="m-auto max-w-52 px-4 py-10 text-center text-sm leading-6 text-muted-foreground"
              role="alert"
              aria-live="polite"
            >
              {failureMessage}
            </div>
          ) : null}
        </DayColumn>
      </DropZone>
    );
  }

  const desktopBraindumpCollapsed = braindumpCollapsed && !isNarrowViewport;
  const activePlannerQuickLinkSource: PlannerQuickLinkSourceId | null = desktopBraindumpCollapsed
    ? null
    : activeWorkRailMode === "github"
      ? "source:github"
      : activeWorkRailMode === "linear"
        ? null
        : "source:braindump";

  function applyPlannerQuickLinkFilter(
    filter: PlannerQuickLinkTaskFilterId | null,
    displayEmptyDays = true
  ) {
    if (filter === "smart:today" && isNarrowViewport) {
      const nextWeekStart = getPlannerWeekStart(today);
      selectedDateRef.current = today;
      setSelectedDate(today);
      setStartDate(nextWeekStart);
      setShowWeeklyBacklog(false);
      setMobileView("planner");
    }
    setPlannerQuickLinkFilter(filter);
    setPlannerQuickLinkDisplayEmptyDays(displayEmptyDays);
    clearTaskSelection();
    setActionAnnouncement(
      filter ? "Planner quick link filter applied." : "Showing all Planner tasks."
    );
  }

  function openPlannerQuickLinkSource(source: PlannerQuickLinkSourceId) {
    const nextMode = source === "source:github" ? "github" : "braindump";
    setWorkRailMode(nextMode);
    setBraindumpCollapsed(false);
    if (isNarrowViewport) setMobileView("braindump");
    setActionAnnouncement(
      nextMode === "github" ? "Opened GitHub available work." : "Opened Braindump."
    );
    requestAnimationFrame(() => {
      document.querySelector<HTMLElement>(`[data-work-source-tab="${nextMode}"]`)?.focus();
    });
  }

  function setMobileQuickLinksOpenWithFocusReturn(open: boolean) {
    setMobileQuickLinksOpen(open);
    if (!open) {
      requestAnimationFrame(() => mobileQuickLinksTriggerRef.current?.focus());
    }
  }

  function renderBraindumpRail(railClassName: string) {
    if (desktopBraindumpCollapsed) return null;
    return (
      <DropZone
        id={BRAINDUMP_GROUP}
        externalDropTarget={
          activeWorkRailMode === "braindump" && linearWorkDrag.destination?.key === BRAINDUMP_GROUP
        }
        label="Braindump"
        dimension="planning"
        terminalIndex={braindumpTerminalIndex}
        leftRail
        disabled={placementControlsDisabled || (isNarrowViewport && mobileView !== "braindump")}
        className={cn("md:block", mobileView === "braindump" ? "block" : "hidden", railClassName)}
      >
        {activeWorkRailMode === "github" ? (
          <AvailableWorkPanel
            id="planner-available-work"
            className="h-full min-h-0 min-w-72"
            sourceNavigation={workSourceNavigation}
            items={availableWork.items}
            newItemIds={availableWork.newItemIds}
            destinations={[]}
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
            readOnly={readOnly || quickAddOffline}
            onClose={
              isNarrowViewport
                ? undefined
                : () => {
                    setWorkRailMode("braindump");
                    collapseBraindump();
                  }
            }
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
            id="planner-linear-available-work"
            className="h-full min-h-0 min-w-72"
            sourceNavigation={workSourceNavigation}
            destinations={[]}
            planningOptions={availableWorkPlanningOptions}
            defaultDestinationLabel={availableWorkDefaultDestinationLabel}
            readOnly={readOnly || quickAddOffline}
            onClose={
              isNarrowViewport
                ? undefined
                : () => {
                    setWorkRailMode("braindump");
                    collapseBraindump();
                  }
            }
          />
        ) : activeWorkRailMode === "azure_devops" ? (
          <AvailableWorkPanel
            {...azureDevOpsAvailableWorkPanelProps(azureDevOpsAvailableWork)}
            onItemDragStart={linearWorkDragEnabled ? linearWorkDrag.start : undefined}
            id="planner-azure-devops-available-work"
            className="h-full min-h-0 min-w-72"
            sourceNavigation={workSourceNavigation}
            destinations={[]}
            planningOptions={availableWorkPlanningOptions}
            defaultDestinationLabel={availableWorkDefaultDestinationLabel}
            readOnly={readOnly || quickAddOffline}
            onClose={
              isNarrowViewport
                ? undefined
                : () => {
                    setWorkRailMode("braindump");
                    collapseBraindump();
                  }
            }
          />
        ) : (
          <BraindumpPanel
            id="planner-desktop-braindump"
            sourceNavigation={workSourceNavigation}
            destinationId={BRAINDUMP_GROUP}
            tasks={displayedActiveBraindumpTasks.map((task) =>
              taskCardProjection(task, today, listsById.get(task.listId ?? ""))
            )}
            completedTasks={displayedCompletedBraindumpTasks.map((task) =>
              taskCardProjection(task, today, listsById.get(task.listId ?? ""))
            )}
            completedStatus={completedBraindumpStatus}
            onLoadCompleted={loadCompletedBraindump}
            onClose={isNarrowViewport ? undefined : collapseBraindump}
            headerAction={
              <DayTaskSortMenu
                dateLabel="Braindump"
                iconOnly
                busy={sortingDay === BRAINDUMP_GROUP}
                listSortAvailable={listOrderAvailable}
                disabled={
                  readOnly ||
                  plannerQuickLinkFilterActive ||
                  (placementControlsDisabled && sortingDay !== BRAINDUMP_GROUP) ||
                  !canSortUnscheduledDayTasks(braindumpTasks)
                }
                onSort={(option) => sortPlannerGroup(BRAINDUMP_GROUP, option)}
              />
            }
            footer={
              showRangePagination ? (
                <div className="space-y-3">
                  {currentRangePagination.exhaustedByUser ? (
                    <p
                      ref={loadMoreStatusRef}
                      role="status"
                      tabIndex={-1}
                      className="rounded-md px-3 py-2 text-center text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      All tasks in this planner range are loaded.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      <p className="px-2 text-center text-xs leading-5 text-muted-foreground">
                        Load all planner tasks to move or reorder them.
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full"
                        disabled={currentRangePagination.loading || replicaRangeSyncing}
                        onClick={() => void loadMoreVisiblePlannerRange()}
                      >
                        {replicaRangeSyncing
                          ? "Syncing tasks…"
                          : currentRangePagination.loading
                            ? "Loading more…"
                            : "Load more tasks"}
                      </Button>
                    </div>
                  )}
                </div>
              ) : undefined
            }
            readOnly={readOnly}
            onAddTask={(title, options, operationKeys) =>
              createContextualTask(BRAINDUMP_GROUP, title, options, operationKeys)
            }
            composerDueOptions={quickAddDueOptions}
            composerValue={contextualTaskComposerValue(BRAINDUMP_GROUP)}
            onComposerDraftChange={(value) =>
              taskCreationDrafts.setContextualDraft(BRAINDUMP_GROUP, value)
            }
            composerOperation={taskCreationDrafts.contextualDraft(BRAINDUMP_GROUP).operation}
            onComposerOperationChange={(operation) =>
              taskCreationDrafts.setContextualOperation(BRAINDUMP_GROUP, operation)
            }
            composerDraftStorageError={taskCreationDrafts.storageError}
            composerListOptions={quickAddLists}
            composerLabelOptions={allTaskLabels}
            composerLabelsLoading={quickAddLabelsLoading}
            composerMetadataOffline={quickAddOffline && !usesReplica}
            composerListLabelsOffline={quickAddOffline}
            composerAttachmentsOffline={quickAddOffline}
            composerAttachmentsSavedOnDevice={captureSavesFiles}
            renderTask={renderBraindumpTask}
            renderCompletedTask={renderBraindumpTask}
            className="h-full md:min-h-0"
          />
        )}
      </DropZone>
    );
  }
  const retainVirtualizedContent = keyboardDragActive || dragGroupsRef.current !== null;
  const dailyPlanningDisabledReason = readOnly
    ? "Daily planning is unavailable while Planner is read-only."
    : quickAddOffline
      ? "Reconnect to start or resume daily planning."
      : !dailyPlanningLoaded
        ? "Daily planning progress is loading."
        : undefined;
  const dailyPlanningAction = {
    label: dailyPlanningSession?.completedAt
      ? "Review today’s plan"
      : dailyPlanningSession
        ? "Resume planning"
        : "Plan today",
    onSelect: openDailyPlanning,
    disabled: dailyPlanningDisabledReason !== undefined,
    disabledReason: dailyPlanningDisabledReason
  };

  if (!replicaStartupReady) return <PlannerLoadingSkeleton />;

  const plannerContent = (
    <DragDropProvider
      sensors={(defaults) => [
        ...defaults.filter((sensor) => sensor !== PointerSensor),
        PointerSensor.configure({
          activatorElements(source) {
            return [source.element];
          },
          preventActivation(event) {
            const target = event.target;
            return (
              target instanceof Element && Boolean(target.closest(TASK_DRAG_INTERACTIVE_SELECTOR))
            );
          },
          activationConstraints(event) {
            return event.pointerType === "touch"
              ? [
                  new PointerActivationConstraints.Delay({
                    value: 250,
                    tolerance: 5
                  })
                ]
              : [new PointerActivationConstraints.Distance({ value: 5 })];
          }
        }),
        ...(defaults.includes(KeyboardSensor) ? [] : [KeyboardSensor])
      ]}
      onDragStart={handleDragStart}
      // The drag adapter wraps these callbacks in a transition. Keep interactive
      // feedback and placement updates outside that deferred rendering scope.
      onDragOver={(event) => queueMicrotask(() => handleDragOver(event))}
      onDragEnd={(event) => queueMicrotask(() => handleDragEnd(event))}
    >
      <div
        {...workSourceFocus}
        ref={plannerSelectionScopeRef}
        className="uredan-app-canvas flex min-h-[calc(100dvh-3rem-env(safe-area-inset-top))] flex-col text-foreground md:h-[calc(100dvh-3rem-env(safe-area-inset-top)-1px)] md:min-h-0 md:overflow-hidden"
        data-task-selection-scope="planner"
        data-uredan-theme-scope
        data-color-mode={plannerAppearance.colorMode}
        data-visual-theme={plannerAppearance.visualTheme}
        data-logo-phase={appearancePhase}
        data-planner-ready={storageReady ? "true" : "false"}
      >
        {appearance ? (
          <ThemePreferenceSync appearance={appearance} timeZone={user.timeZone} />
        ) : null}
        <TaskCompletionCelebration
          burst={completionCelebration.burst}
          origin={completionCelebration.origin}
          enabled={completionCelebrationEnabled}
        />
        <p id={instructionsId} className="sr-only">
          To move a task with the keyboard, focus its Move control and press Space or Enter. Use the
          arrow keys to choose a position, then press Space or Enter again to drop. Press Escape to
          cancel.
        </p>
        <p className="sr-only" role="status" aria-live="assertive" aria-atomic="true">
          {dragAnnouncement}
        </p>
        <p
          className="sr-only"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-planner-action-announcement
        >
          {actionAnnouncement}
        </p>

        <PlannerShellControls
          syncTriggerRef={syncTriggerRef}
          syncActivity={syncActivity}
          syncPendingCount={replicaSnapshot?.pendingCount ?? 0}
          syncOffline={replicaSnapshot?.phase === "offline" || offlineRestore}
          syncNeedsAttention={
            replicaSnapshot?.phase === "error" ||
            Boolean(replicaSnapshot?.conflicts.some((item) => item.status !== "paused"))
          }
          onReviewSync={
            replicaSnapshot &&
            (replicaSnapshot.pendingCount > 0 || replicaSnapshot.conflicts.length > 0)
              ? reviewReplicaConflicts
              : undefined
          }
          timeZone={user.timeZone}
          offlineCaptureEnabled={offlineCaptureEnabled}
          offlineItems={offlineQuickAdd.items.map(({ id, title, createdAt, status }) => ({
            id,
            title,
            createdAt,
            status
          }))}
          offlineOnline={offlineQuickAdd.online}
          onCopyOfflineItem={(title) => void copyOfflineCapture(title)}
          onDeleteOfflineItem={(itemId) => void deleteOfflineCapture(itemId)}
          navigationRange={plannerNavigationRange}
          onNavigateNext={() => shiftPlannerRange(1)}
          onNavigatePrevious={() => shiftPlannerRange(-1)}
          onRetryOfflineItem={(itemId) => void retryOfflineCapture(itemId)}
          onReturnToToday={returnToToday}
          onShowMobileViews={() => setMobileQuickLinksOpen(true)}
          onToggleTimeline={() => {
            setShowWeeklyBacklog(false);
            setTimelinePanelOpen((current) => {
              const next = !current;
              if (next) requestAnimationFrame(() => syncPlannerDateToScroll());
              return next;
            });
          }}
          plannerMode={plannerMode}
          showMobileViews={!activeInspectedTask}
          mobileViewsOpen={mobileQuickLinksOpen}
          mobileViewsTriggerRef={mobileQuickLinksTriggerRef}
          timelinePanelOpen={timelinePanelOpen}
          timelinePanelToggleRef={timelinePanelToggleRef}
        />

        <DismissibleAlphaBanner
          className="border-t-0"
          focusTargetId={AUTHENTICATED_PRODUCT_IDENTITY_ID}
        />

        {quickAddOpen ? (
          <QuickAddPopup onOpenChange={setQuickAddOpen} returnFocusRef={quickAddTriggerRef}>
            <QuickAddPanel
              listOptions={quickAddLists}
              labelOptions={allTaskLabels}
              labelsLoading={quickAddLabelsLoading}
              planningOptions={quickAddPlanningOptions}
              dueOptions={quickAddDueOptions}
              value={taskCreationDrafts.quickAddDraft.value}
              onDraftChange={taskCreationDrafts.setQuickAddDraft}
              operation={taskCreationDrafts.quickAddDraft.operation}
              onOperationChange={taskCreationDrafts.setQuickAddOperation}
              draftStorageError={taskCreationDrafts.storageError}
              initialFollowUps={quickAddFollowUps}
              onFollowUpsChange={setQuickAddFollowUps}
              readOnly={quickAddReadOnly}
              offline={quickAddOffline}
              attachmentsSavedOnDevice={captureSavesFiles}
              listLabelsOffline={captureListLabelsOffline}
              resolveSourceSuggestion={
                workSourcesEnabled && !quickAddOffline ? availableWork.resolveExactUrl : undefined
              }
              onSubmit={(value, operationKeys, attachments, source) =>
                createQuickTask(value, operationKeys, attachments, {}, source)
              }
            />
          </QuickAddPopup>
        ) : null}

        <PlannerMobileQuickLinks
          activeFilter={plannerQuickLinkFilter}
          activeSource={activePlannerQuickLinkSource}
          canConfigure={plannerQuickLinks.canConfigure}
          configuredItems={plannerQuickLinks.items}
          githubAvailable={workSourcesEnabled && availableWork.sourcesConfigured}
          lists={quickAddLists}
          onFilterChange={applyPlannerQuickLinkFilter}
          onItemsChange={plannerQuickLinks.setItems}
          onOpenChange={setMobileQuickLinksOpenWithFocusReturn}
          onOpenSource={openPlannerQuickLinkSource}
          open={mobileQuickLinksOpen}
        />

        <Dialog open={signOutWarningOpen} onOpenChange={setSignOutWarningOpen}>
          <DialogContent role="alertdialog" className="max-w-md">
            <DialogHeader>
              <DialogTitle>Local captures have not synced</DialogTitle>
              <DialogDescription>
                Signing out will discard {offlineQuickAdd.items.length} local{" "}
                {offlineQuickAdd.items.length === 1 ? "capture" : "captures"} and any other unsynced
                planner changes on this device. Copy the titles first if you need a backup.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setSignOutWarningOpen(false)}>
                Stay signed in
              </Button>
              <Button type="button" variant="outline" onClick={copyAllOfflineCaptures}>
                Copy all titles
              </Button>
              <Button type="button" variant="destructive" onClick={() => void signOut(true)}>
                Sign out anyway
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <main
          data-planner-main
          className={cn(
            "mx-auto flex w-full max-w-[192rem] flex-col gap-3 pb-[var(--uredan-mobile-navigation-clearance)] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] pt-0 sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))] md:min-h-0 md:flex-1 md:pb-4 md:pt-3",
            plannerMode === "tasks" &&
              "md:max-w-none md:pb-[env(safe-area-inset-bottom)] md:pl-[env(safe-area-inset-left)] md:pr-[env(safe-area-inset-right)] md:pt-0"
          )}
        >
          {usesReplica && replicaSnapshot ? (
            <PlannerSyncNotice
              phase={replicaSnapshot.phase}
              pendingCount={replicaSnapshot.pendingCount}
              pendingFileCount={replicaFileCounts.pending}
              conflictCount={
                replicaSnapshot.conflicts.filter((item) => item.status !== "paused").length
              }
              storageError={replicaSnapshot.storageError}
              durabilityWarning={replicaSnapshot.durabilityWarning}
              onRetry={retryReplicaSync}
              onReview={reviewReplicaConflicts}
              reviewOpen={syncReviewOpen}
            />
          ) : null}

          <PlannerMobileDayNavigation
            activeInspector={Boolean(activeInspectedTask)}
            backlogRemainingMinutes={backlogRemainingMinutes}
            dateLabels={dateLabels}
            dayTimeBreakdownItemsByDate={dayTimeBreakdownItemsByDate}
            groups={displayedPlannerGroups}
            loadedDates={loadedDates}
            mobileDates={mobileDates}
            mobileDayStripRef={mobileDayStripRef}
            mobileView={mobileView}
            mode={mode}
            onSelectBacklog={() => {
              setShowWeeklyBacklog(true);
              setMobileView("planner");
            }}
            onSelectDate={selectPlannerDate}
            plannedRepeatPreviewsByDate={plannedRepeatPreviewsByDate}
            selectedDate={selectedDate}
            showWeeklyBacklog={showWeeklyBacklog}
            startDate={startDate}
            today={today}
            dailyCapacityMinutes={dailyCapacityMinutes}
            planningAction={dailyPlanningAction}
          />

          {activePlannerQuickLinkOption && (mobileView === "braindump" || !showWeeklyBacklog) ? (
            <div className="flex justify-end md:hidden">
              <Button
                aria-label={`Clear ${activePlannerQuickLinkOption.label} view`}
                className="min-h-11 rounded-full px-3"
                data-planner-mobile-active-view
                onClick={() => applyPlannerQuickLinkFilter(null, true)}
                size="sm"
                type="button"
                variant="secondary"
              >
                <span aria-hidden="true" className="grid size-4 place-items-center [&_svg]:size-4">
                  {activePlannerQuickLinkOption.icon}
                </span>
                {activePlannerQuickLinkOption.label}
                <XIcon aria-hidden="true" className="size-4" />
              </Button>
            </div>
          ) : null}

          {plannerMode === "timeline" ? (
            <div className="flex min-h-0 flex-col gap-3 md:flex-1 md:flex-row">
              {renderBraindumpRail("w-full md:relative md:h-full md:min-h-0 md:w-80 md:shrink-0")}
              {mobileView === "planner" ? (
                <DayTimeline
                  tasks={selectedTimelineTasks}
                  events={selectedCalendarEvents}
                  eventStatus={selectedCalendarEventStatusMessage}
                  workingHours={workingHours}
                  heading={`${getPlannerDayLabel(selectedDate, today)} timeline`}
                  description={format(parseISO(selectedDate), "MMMM d")}
                  headerAction={
                    <Button
                      ref={planDoneButtonRef}
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={closeDayPlan}
                    >
                      <CheckIcon aria-hidden="true" />
                      Done
                    </Button>
                  }
                  taskList={selectedPlanTaskList}
                  renderTimelineDropTargets={({ hourHeight, planningIncrementMinutes }) => (
                    <TimelineDropTargets
                      date={selectedDate}
                      incrementMinutes={planningIncrementMinutes}
                      hourHeight={hourHeight}
                      disabled={
                        readOnly || placementControlsDisabled || !selectedPlannerGroupLoaded
                      }
                    />
                  )}
                  planningIncrementMinutes={planningIncrementMinutes}
                  currentMinutes={selectedDate === today ? currentLocalMinutes : null}
                  readOnly={readOnly}
                  pendingTaskIds={timelinePendingTaskIds}
                  pendingEventIds={calendarEventPendingIds}
                  eventActionsDisabled={
                    quickAddOffline || !selectedPlannerGroupLoaded || !calendarEventsEnabled
                  }
                  onCreateScheduledTask={
                    readOnly || placementControlsDisabled || !selectedPlannerGroupLoaded
                      ? undefined
                      : createScheduledTimelineTask
                  }
                  onCreateTaskFromEvent={(event) =>
                    createTaskFromCalendarEvent(event, selectedDate)
                  }
                  onChangeStart={async (taskId, startMinutes) => {
                    await setTimelineStart(taskId, startMinutes);
                  }}
                  onChangeDuration={setTimelineDuration}
                  onCorrectCompletedTiming={correctCompletedTimeline}
                  onOpenTask={(taskId) => {
                    const task = (groups[selectedDate] ?? []).find(
                      (candidate) => candidate.id === taskId
                    );
                    if (!task) return;
                    clearTaskSelection();
                    openInspectTask(task, selectedDate, "timeline");
                  }}
                  className="h-full min-h-0 flex-1"
                />
              ) : null}
            </div>
          ) : null}
          <div
            className={cn(
              "min-h-0 min-w-0 md:relative md:flex-1 md:gap-0",
              plannerMode === "timeline" ? "hidden" : "block md:flex"
            )}
          >
            {plannerQuickLinks.visible ? (
              <TooltipProvider>
                <PlannerQuickLinksSidebar
                  activeFilter={plannerQuickLinkFilter}
                  activeSource={activePlannerQuickLinkSource}
                  canConfigure={plannerQuickLinks.canConfigure}
                  configuredItems={plannerQuickLinks.items}
                  githubAvailable={workSourcesEnabled && availableWork.sourcesConfigured}
                  lists={quickAddLists}
                  onDismiss={() => plannerQuickLinks.setVisible(false)}
                  onFilterChange={applyPlannerQuickLinkFilter}
                  onItemsChange={plannerQuickLinks.setItems}
                  onOpenSource={openPlannerQuickLinkSource}
                />
              </TooltipProvider>
            ) : null}
            <div
              data-planner-scroll-container
              data-planner-pan-enabled={desktopFinePointer || undefined}
              data-planner-panning={plannerPanning || undefined}
              ref={plannerScrollRef}
              onPointerDown={handlePlannerPointerDown}
              onPointerMove={handlePlannerPointerMove}
              onPointerUp={(event) => finishPlannerPan(event.currentTarget, event.pointerId)}
              onPointerCancel={(event) => finishPlannerPan(event.currentTarget, event.pointerId)}
              onLostPointerCapture={(event) =>
                finishPlannerPan(event.currentTarget, event.pointerId)
              }
              onScroll={handlePlannerScrollWithEntryRelease}
              className={cn(
                "-mx-2 overflow-x-auto overscroll-x-contain px-2 pb-2 sm:-mx-4 sm:px-4 md:mx-0 md:min-h-0 md:min-w-0 md:flex-1 md:flex-col md:px-0 md:pb-0",
                !desktopBraindumpCollapsed && "md:pl-3",
                desktopFinePointer &&
                  "data-[planner-panning]:cursor-grabbing data-[planner-panning]:select-none data-[planner-panning]:[&_*]:cursor-grabbing",
                "md:flex"
              )}
            >
              {plannerMode === "tasks" ? (
                <div
                  data-planner-layout
                  className={cn(
                    "grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-3 md:h-full md:w-max md:py-3",
                    desktopBraindumpCollapsed
                      ? "md:grid-cols-[max-content]"
                      : "md:grid-cols-[20rem_max-content] md:pr-3"
                  )}
                >
                  {renderBraindumpRail(
                    "md:sticky md:left-0 md:top-[4.75rem] md:z-30 md:h-full md:min-h-0"
                  )}

                  <section
                    aria-label="Weekly planner"
                    data-planner-pan-surface
                    className={cn(
                      "min-h-0 min-w-0 md:h-full",
                      mobileView === "planner" && !activeInspectedTask ? "block" : "hidden md:block"
                    )}
                  >
                    <div className="flex min-w-0 gap-3 md:h-full md:min-h-0 md:w-max md:snap-x">
                      {dates.flatMap((date) => {
                        if (plannerQuickLinkTodayOnly && date !== today) return [];
                        const canonicalDayTasks = groups[date] ?? [];
                        const dayTasks = displayedPlannerGroups[date] ?? [];
                        const dayColumnClass = cn(
                          "min-h-0 w-full max-w-full shrink-0 md:h-full md:w-[18rem] md:snap-start 2xl:w-[19.5rem]",
                          !showWeeklyBacklog && date === selectedDate ? "block" : "hidden md:block"
                        );
                        const dateLoaded = usesReplica
                          ? storageReady
                          : mode !== "live" || loadedDates.has(date);
                        const dateFailed = !dateLoaded && failedDates.has(date);
                        const dateLoading =
                          !dateLoaded && (loadingDates.has(date) || !failedDates.has(date));
                        const dateFailureMessage = plannerRangeFailureMessage({
                          destination: "day",
                          loaded: dateLoaded,
                          failed: dateFailed
                        });
                        const dateCalendarEvents = (calendarEventsByDate[date] ?? []).filter(
                          (event) => event.plannerDisposition === "visible"
                        );
                        const dateCalendarStatus = calendarEventsStatusByDate[date] ?? "idle";
                        const calendarEventContent =
                          dateCalendarEvents.length > 0 ||
                          (dateCalendarStatus === "loading" && calendarEventsEnabled) ||
                          dateCalendarStatus === "error" ? (
                            <>
                              {dateCalendarStatus === "loading" &&
                              dateCalendarEvents.length === 0 ? (
                                <p role="status" aria-live="polite" className="sr-only">
                                  Loading calendar events…
                                </p>
                              ) : null}
                              {dateCalendarStatus === "error" ? (
                                <p
                                  role="status"
                                  aria-live="polite"
                                  className="rounded-lg border border-error-border bg-error-surface px-3 py-2 text-xs text-error-foreground"
                                >
                                  {dateCalendarEvents.length > 0
                                    ? "Calendar events could not be refreshed."
                                    : "Calendar events could not be loaded. Tasks are unaffected."}
                                </p>
                              ) : null}
                              {dateCalendarEvents.map((event) => (
                                <CalendarEventCard
                                  key={event.id}
                                  event={event}
                                  pending={calendarEventPendingIds.has(event.id)}
                                  disabled={
                                    readOnly ||
                                    !dateLoaded ||
                                    quickAddOffline ||
                                    event.stale ||
                                    !calendarEventsEnabled
                                  }
                                  onDismiss={(selectedEvent) =>
                                    setCalendarEventVisibility(selectedEvent, date, false)
                                  }
                                  onCreateTask={(selectedEvent) =>
                                    createTaskFromCalendarEvent(selectedEvent, date)
                                  }
                                />
                              ))}
                            </>
                          ) : undefined;
                        const hideEmptyPlannerDay =
                          !plannerQuickLinkTodayOnly &&
                          !isNarrowViewport &&
                          plannerQuickLinkFilter !== null &&
                          !plannerQuickLinkDisplayEmptyDays &&
                          dateLoaded &&
                          dateCalendarStatus !== "loading" &&
                          dateCalendarStatus !== "error" &&
                          dayTasks.length === 0 &&
                          (plannedRepeatPreviewsByDate[date] ?? []).length === 0 &&
                          dateCalendarEvents.length === 0;
                        const weekStart = date === getPlannerWeekStart(date);
                        const backlogExpanded = expandedDesktopBacklogWeeks.has(date);
                        const backlogContentExpanded =
                          (isNarrowViewport && date === startDate) || backlogExpanded;
                        const backlogItem =
                          weekStart && !plannerQuickLinkTodayOnly ? (
                            <PlannerVirtualItem
                              key={`backlog:${date}`}
                              alignmentGroup={weeklyBacklogGroup(date)}
                              rootRef={plannerScrollRef}
                              itemKey={`backlog:${date}`}
                              layoutKey={desktopBraindumpCollapsed}
                              placeholderGroup={
                                backlogContentExpanded ? weeklyBacklogGroup(date) : undefined
                              }
                              initiallyRendered={
                                date === startDate && showWeeklyBacklog && mobileView === "planner"
                              }
                              eager={
                                isNarrowViewport &&
                                date === startDate &&
                                showWeeklyBacklog &&
                                mobileView === "planner" &&
                                !activeInspectedTask
                              }
                              exclusive={isNarrowViewport}
                              retainContent={
                                retainVirtualizedContent ||
                                inspectedTaskViewGroup === weeklyBacklogGroup(date)
                              }
                              weekBacklogBoundary={date}
                              weekBacklogExpanded={backlogContentExpanded}
                              className={weeklyBacklogColumnClass(date)}
                            >
                              {renderWeeklyBacklogColumn(date)}
                            </PlannerVirtualItem>
                          ) : null;
                        if (hideEmptyPlannerDay) return [backlogItem];
                        return [
                          backlogItem,
                          <PlannerVirtualItem
                            key={date}
                            rootRef={plannerScrollRef}
                            itemKey={date}
                            layoutKey={desktopBraindumpCollapsed}
                            placeholderGroup={date}
                            initiallyRendered={date === selectedDate && mobileView === "planner"}
                            eager={
                              isNarrowViewport &&
                              date === selectedDate &&
                              mobileView === "planner" &&
                              !showWeeklyBacklog &&
                              !activeInspectedTask
                            }
                            exclusive={isNarrowViewport}
                            retainContent={
                              retainVirtualizedContent || inspectedTaskViewGroup === date
                            }
                            className={dayColumnClass}
                          >
                            <DropZone
                              id={date}
                              externalDropTarget={linearWorkDrag.destination?.key === date}
                              label={dateLabels[date] ?? date}
                              dimension="planning"
                              terminalIndex={canonicalDayTasks.length}
                              busy={dateLoading}
                              disabled={
                                placementControlsDisabled ||
                                !dateLoaded ||
                                (isNarrowViewport &&
                                  (Boolean(activeInspectedTask) ||
                                    mobileView !== "planner" ||
                                    showWeeklyBacklog ||
                                    date !== selectedDate))
                              }
                              className="h-full w-full"
                            >
                              <DayColumn
                                destinationId={date}
                                dateLabel={getPlannerDayLabel(date, today)}
                                dateSubLabel={format(parseISO(date), "MMMM d")}
                                dateAccessibleLabel={dateLabels[date] ?? date}
                                tasks={dayTasks}
                                calendarEvents={calendarEventContent}
                                notice={dateLoaded ? renderRolloverCoachingNotice(date) : undefined}
                                plannedRepeatPreviews={
                                  dateLoaded ? plannedRepeatPreviewsByDate[date] : undefined
                                }
                                onDismissPlannedRepeat={(preview) =>
                                  setPlannedRepeatVisibility(preview, false)
                                }
                                plannedRepeatDismissDisabled={readOnly || quickAddOffline}
                                plannedRepeatDismissDisabledReason={
                                  readOnly
                                    ? "Read-only access"
                                    : quickAddOffline
                                      ? "Reconnect to dismiss this planned repeat"
                                      : undefined
                                }
                                plannedRepeatPendingKeys={plannedRepeatPendingKeys}
                                timeBreakdownItems={
                                  dateLoaded ? (dayTimeBreakdownItemsByDate[date] ?? []) : []
                                }
                                dailyCapacityMinutes={
                                  date >= today ? dailyCapacityMinutes : undefined
                                }
                                planningAction={date === today ? dailyPlanningAction : undefined}
                                remainingMinutes={
                                  dateLoaded
                                    ? calculateRemainingMinutes(dayTasks) +
                                      calculatePlannedRepeatMinutes(
                                        plannedRepeatPreviewsByDate[date] ?? []
                                      )
                                    : null
                                }
                                headerAction={
                                  <div className="flex items-center gap-1">
                                    <DayTaskSortMenu
                                      dateLabel={dateLabels[date] ?? date}
                                      iconOnly
                                      busy={sortingDay === date}
                                      listSortAvailable={listOrderAvailable}
                                      disabled={
                                        readOnly ||
                                        plannerQuickLinkFilterActive ||
                                        (placementControlsDisabled && sortingDay !== date) ||
                                        !dateLoaded ||
                                        !canSortUnscheduledDayTasks(dayTasks)
                                      }
                                      onSort={(option) => sortPlannerGroup(date, option)}
                                    />
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      data-plan-day={date}
                                      aria-label={`Plan ${dateLabels[date] ?? date}`}
                                      title={`Plan ${dateLabels[date] ?? date}`}
                                      className="h-8 gap-1.5 px-2 text-xs"
                                      disabled={!dateLoaded}
                                      onClick={() => openDayPlan(date)}
                                    >
                                      <CalendarClockIcon className="size-3.5" aria-hidden="true" />
                                      Plan
                                    </Button>
                                  </div>
                                }
                                isToday={date === today}
                                isPast={date < today}
                                readOnly={readOnly || !dateLoaded}
                                onSwipePrevious={
                                  isNarrowViewport ? () => shiftSelectedDay(-1) : undefined
                                }
                                onSwipeNext={
                                  isNarrowViewport ? () => shiftSelectedDay(1) : undefined
                                }
                                onAddTask={
                                  dateLoaded
                                    ? (title, options, operationKeys) =>
                                        createContextualTask(date, title, options, operationKeys)
                                    : undefined
                                }
                                composerDueOptions={quickAddDueOptions}
                                composerValue={contextualTaskComposerValue(date)}
                                onComposerDraftChange={(value) =>
                                  taskCreationDrafts.setContextualDraft(date, value)
                                }
                                composerOperation={
                                  taskCreationDrafts.contextualDraft(date).operation
                                }
                                onComposerOperationChange={(operation) =>
                                  taskCreationDrafts.setContextualOperation(date, operation)
                                }
                                composerDraftStorageError={taskCreationDrafts.storageError}
                                composerListOptions={quickAddLists}
                                composerLabelOptions={allTaskLabels}
                                composerLabelsLoading={quickAddLabelsLoading}
                                composerMetadataOffline={quickAddOffline && !usesReplica}
                                composerListLabelsOffline={quickAddOffline}
                                composerAttachmentsOffline={quickAddOffline}
                                composerAttachmentsSavedOnDevice={captureSavesFiles}
                                renderTask={(task, index) => {
                                  const { index: resolvedIndex, terminalIndex } =
                                    visiblePlannerTaskPlacement(
                                      canonicalDayTasks,
                                      task.id,
                                      index,
                                      dayTasks.length
                                    );
                                  return (
                                    <PlanningTaskRow
                                      key={task.id}
                                      externalInsertion={linearWorkDropBeforeTaskId === task.id}
                                      group={date}
                                      index={resolvedIndex}
                                      disabled={placementControlsDisabled || !dateLoaded}
                                      terminalIndex={terminalIndex}
                                    >
                                      <SortableTask
                                        {...sortableTaskProps(
                                          task as PlannerTask,
                                          date,
                                          resolvedIndex,
                                          {
                                            readOnly: readOnly || !dateLoaded,
                                            deemphasized: date < today,
                                            scheduledTime: true
                                          }
                                        )}
                                      />
                                    </PlanningTaskRow>
                                  );
                                }}
                                className="h-full md:min-h-0"
                              >
                                {dateFailureMessage && dayTasks.length === 0 ? (
                                  <div
                                    className="m-auto max-w-52 px-4 py-10 text-center text-sm leading-6 text-muted-foreground"
                                    role="alert"
                                    aria-live="polite"
                                  >
                                    {dateFailureMessage}
                                  </div>
                                ) : null}
                              </DayColumn>
                            </DropZone>
                          </PlannerVirtualItem>
                        ];
                      })}
                    </div>
                  </section>
                </div>
              ) : null}
            </div>
            {timelinePanelOpen ? (
              <SidePanel
                id="planner-timeline-panel"
                ariaLabel={`Timeline for ${dateLabels[selectedDate] ?? selectedDate}`}
                side="right"
                heading={`${getPlannerDayLabel(selectedDate, today)} timeline`}
                description={format(parseISO(selectedDate), "MMMM d")}
                icon={<CalendarClockIcon data-timeline-panel-icon />}
                headerAction={
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Expand ${dateLabels[selectedDate] ?? selectedDate} to Plan view`}
                    title={`Expand ${dateLabels[selectedDate] ?? selectedDate} to Plan view`}
                    disabled={!selectedDateLoaded}
                    onClick={() => openDayPlan(selectedDate)}
                  >
                    <Maximize2Icon data-timeline-panel-expand-icon aria-hidden="true" />
                  </Button>
                }
                closeLabel="Collapse Timeline"
                onClose={() => {
                  setTimelinePanelOpen(false);
                  requestAnimationFrame(() => timelinePanelToggleRef.current?.focus());
                }}
                data-timeline-panel-surface
                className="absolute bottom-2 right-0 top-0 hidden w-[20rem] md:flex 2xl:w-[22rem]"
                contentClassName="overflow-hidden"
              >
                <DayTimeline
                  variant="panel"
                  tasks={selectedTimelineTasks}
                  events={selectedCalendarEvents}
                  eventStatus={selectedCalendarEventStatusMessage}
                  workingHours={workingHours}
                  planningIncrementMinutes={planningIncrementMinutes}
                  currentMinutes={selectedDate === today ? currentLocalMinutes : null}
                  readOnly={readOnly}
                  pendingTaskIds={timelinePendingTaskIds}
                  pendingEventIds={calendarEventPendingIds}
                  eventActionsDisabled={
                    quickAddOffline || !selectedPlannerGroupLoaded || !calendarEventsEnabled
                  }
                  onCreateScheduledTask={
                    readOnly || placementControlsDisabled || !selectedPlannerGroupLoaded
                      ? undefined
                      : createScheduledTimelineTask
                  }
                  onCreateTaskFromEvent={(event) =>
                    createTaskFromCalendarEvent(event, selectedDate)
                  }
                  onChangeStart={async (taskId, startMinutes) => {
                    await setTimelineStart(taskId, startMinutes, selectedDate);
                  }}
                  onChangeDuration={(taskId, durationMinutes) =>
                    setTimelineDuration(taskId, durationMinutes, selectedDate)
                  }
                  onCorrectCompletedTiming={(taskId, startMinutes, durationMinutes) =>
                    correctCompletedTimeline(taskId, startMinutes, durationMinutes, selectedDate)
                  }
                  onOpenTask={(taskId) => {
                    const task = (groups[selectedDate] ?? []).find(
                      (candidate) => candidate.id === taskId
                    );
                    if (!task) return;
                    clearTaskSelection();
                    openInspectTask(task, selectedDate, "timeline");
                  }}
                  className="min-h-0 flex-1"
                />
              </SidePanel>
            ) : null}
          </div>
        </main>

        <DailyPlanningRitual
          open={dailyPlanningOpen}
          step={dailyPlanningSession?.currentStep ?? "review"}
          completed={dailyPlanningSession?.completedAt !== null && dailyPlanningSession !== null}
          capacityMinutes={dailyCapacityMinutes}
          tasks={dailyPlanningTasks}
          busy={dailyPlanningPending}
          readOnly={readOnly || (quickAddOffline && !usesReplica)}
          braindumpPartial={plannerRangePlacementBlocked}
          error={dailyPlanningError}
          onOpenChange={(open) => {
            if (!open) closeDailyPlanning();
          }}
          onChangeStep={async (step) => {
            await saveDailyPlanningProgress(step, false);
          }}
          onFinish={async () => {
            await saveDailyPlanningProgress(dailyPlanningSession?.currentStep ?? "order", true);
          }}
          onAddToToday={(taskId) => moveDailyPlanningTask(taskId, today)}
          onMoveToBraindump={(taskId) => moveDailyPlanningTask(taskId, BRAINDUMP_GROUP)}
          onSetDuration={setDailyPlanningTaskDuration}
          onMoveTask={reorderDailyPlanningTask}
        />

        <Dialog
          open={weeklyReviewOpen}
          dismissible={!weeklyReviewSaving}
          onOpenChange={(open) => {
            if (!open) skipWeeklyReview();
          }}
        >
          {initialWeeklyReview ? (
            <DialogContent
              data-weekly-review-modal
              aria-modal="true"
              showCloseButton={false}
              className="inset-0 left-0 top-0 block h-[100dvh] max-h-none w-full max-w-none translate-x-0 translate-y-0 overflow-y-auto rounded-none border-0 bg-background p-0 shadow-none data-[ending-style]:scale-100 data-[starting-style]:scale-100"
            >
              <DialogTitle className="sr-only">Last week in review</DialogTitle>
              <WeeklyReviewStep
                prompt={initialWeeklyReview}
                completionPending={weeklyReviewSaving}
                completionError={weeklyReviewCompletionError}
                onContinue={() => void completeWeeklyReview()}
                onSkip={skipWeeklyReview}
                onRetry={() => window.location.reload()}
              />
            </DialogContent>
          ) : null}
        </Dialog>

        {activeInspectedTask ? (
          <TaskDetailsDialog open taskTitle={activeInspectedTask.title} onClose={closeInspector}>
            <TaskInspector
              key={inspectedTask?.id ?? activeInspectedTask.id}
              task={activeInspectedTask}
              today={today}
              timeZone={user.timeZone}
              mode={mode}
              online={mode === "mock" || offlineQuickAdd.online}
              ownerId={mode === "live" ? (user.id ?? null) : null}
              azureDevOpsSourcesEnabled={azureDevOpsTaskSourcesEnabled && mode === "live"}
              dayOptions={taskDayOptions}
              dueDayOptions={quickAddDueOptions}
              listOptions={quickAddLists}
              readOnly={readOnly}
              planningDisabled={placementControlsDisabled}
              planningDisabledReason={
                plannerRangePlacementBlocked
                  ? "Load all planner tasks before changing its date."
                  : undefined
              }
              dispatchSourceUnlink={(intent) =>
                enqueueMutationRef.current([taskQueueKey(intent.taskId)], () =>
                  detachTaskIntegrationSourceV2(intent)
                )
              }
              prepareTask={prepareTaskForCanonicalMutation}
              onSuggestDuration={
                aiTaskSuggestionsEnabled && !quickAddOffline && !readOnly
                  ? () => suggestTaskDuration(activeInspectedTask)
                  : undefined
              }
              onSuggestLabels={
                aiTaskSuggestionsEnabled && !quickAddOffline && !readOnly
                  ? () => suggestTaskLabels(activeInspectedTask)
                  : undefined
              }
              onClose={closeInspector}
              onUpdate={updateTask}
              onMove={moveTaskToGroup}
              onSetScheduledTime={async (task, plannedStartMinutes) => {
                if (!task.plannedDate) {
                  throw new Error("Plan this task for a day before setting its scheduled time.");
                }
                const saved = await setTimelineStart(
                  task.id,
                  plannedStartMinutes,
                  task.plannedDate,
                  {
                    inlineFailure: true
                  }
                );
                if (!saved) {
                  throw new Error("The scheduled time could not be changed. Try again.");
                }
              }}
              onSetDue={setTaskDue}
              onSetStatus={setTaskStatus}
              statusChoiceNeedsConnection={statusChoiceNeedsConnectionFor}
              statusPickerTask={statusPickerTaskFor}
              listLabelsNeedConnection={listLabelsNeedConnectionFor}
              onAssignList={assignTaskOrganization}
              labelOptions={allTaskLabels}
              onSetLabels={setInspectorTaskLabels}
              onAdvancedMetadataChange={updateAdvancedTaskMetadata}
              checklistReplica={quickAddReplica}
              attachmentReplica={quickAddReplica}
              onTaskCreated={mergeChecklistCreatedTask}
              onSplitDuration={splitInspectedTaskDuration}
              onOpenTask={openInspectTask}
              onToggleComplete={(task, origin) =>
                toggleTask(task, {
                  celebrationOrigin: origin,
                  focusFailure: false,
                  notifyFailure: false
                })
              }
              onUnlinkCalendar={unlinkTaskCalendarOrigin}
              onDelete={requestDeleteTask}
            />
          </TaskDetailsDialog>
        ) : null}

        {!activeInspectedTask ? (
          <div
            data-mobile-planner-actions
            className="fixed bottom-[var(--uredan-mobile-navigation-clearance)] right-[max(1rem,env(safe-area-inset-right))] z-30 flex items-center gap-2 md:hidden"
          >
            {plannerMode === "tasks" && mobileView === "planner" && !showWeeklyBacklog ? (
              <>
                <DayTaskSortMenu
                  variant="mobile"
                  dateLabel={dateLabels[selectedDate] ?? selectedDate}
                  busy={sortingDay === selectedDate}
                  listSortAvailable={listOrderAvailable}
                  disabled={
                    readOnly ||
                    (placementControlsDisabled && sortingDay !== selectedDate) ||
                    !selectedPlannerGroupLoaded ||
                    !canSortUnscheduledDayTasks(groups[selectedDate] ?? [])
                  }
                  onSort={(option) => sortPlannerGroup(selectedDate, option)}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  data-plan-day={selectedDate}
                  aria-label={`Plan ${dateLabels[selectedDate] ?? selectedDate}`}
                  title={`Plan ${dateLabels[selectedDate] ?? selectedDate}`}
                  disabled={!selectedPlannerGroupLoaded}
                  onClick={() => openDayPlan(selectedDate)}
                  className="size-10 rounded-full border border-border shadow-md"
                >
                  <CalendarClockIcon className="size-4" aria-hidden="true" />
                </Button>
              </>
            ) : null}
            <Button
              data-quick-add-trigger
              type="button"
              size="icon-lg"
              aria-label="Create a task"
              onClick={openMobileTaskComposer}
              disabled={readOnly || (mobileView === "planner" && !selectedPlannerGroupLoaded)}
              className="size-12 rounded-full shadow-lg"
            >
              <PlusIcon className="size-5" />
            </Button>
          </div>
        ) : null}

        <TaskGroupingDialog
          open={groupingDialogOpen}
          count={groupingTasks.length}
          saving={groupingSaving}
          error={groupingError}
          onSuggestTitle={
            aiTaskSuggestionsEnabled && !quickAddOffline && !readOnly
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

        <PlannerSyncConflictDialog
          returnFocusRef={syncTriggerRef}
          open={syncReviewOpen}
          conflicts={replicaSnapshot?.conflicts ?? []}
          canRetryReadOnly={!readOnly}
          referenceCatalog={syncReviewCatalog}
          statusCatalogs={statusWorkflows}
          currentTask={syncReviewTask}
          today={today}
          attachmentReview={syncReviewFiles}
          onOpenChange={updateSyncReviewOpen}
          onDiscard={discardSyncConflict}
          onRetry={retrySyncConflict}
          onResolveTakenName={async (conflict, decision) => {
            await resolveTakenName(currentReplica(), conflict, decision);
            await retryReplica();
          }}
          queuedChanges={replicaSnapshot?.queuedChanges ?? []}
          syncError={replicaSnapshot?.syncError}
          syncDisabled={
            offlineRestore ||
            replicaSnapshot?.phase === "offline" ||
            replicaSnapshot?.phase === "syncing"
          }
          queueDisabledReason={
            replicaSnapshot?.phase === "offline" || offlineRestore
              ? "Connect to check your synced planner before changing the queue."
              : replicaSnapshot?.phase === "syncing"
                ? "Wait for the current sync to finish before changing the queue."
                : typeof navigator !== "undefined" && !("locks" in navigator)
                  ? "This browser cannot safely coordinate queue recovery. Use Retry instead."
                  : null
          }
          onSyncRetry={async () => {
            if (!(await retryReplica()))
              throw new PlannerQueueRecoveryError(
                "Sync could not complete. Your changes are still saved on this device."
              );
          }}
          onSetAside={async (taskId, mutationIds) => {
            await currentReplica().setAsideQueuedTask(taskId, mutationIds);
            void syncReplica();
          }}
          onRestore={async (taskId) => {
            await currentReplica().restoreQueuedTask(taskId);
            void syncReplica();
          }}
        />

        <PlannerSignOutDialog
          open={signOutRecoveryOpen}
          pendingCount={replicaSnapshot?.pendingCount ?? 0}
          conflictCount={replicaSnapshot?.conflicts.length ?? 0}
          fileCount={replicaFileCounts.unsynced}
          signingOut={signingOut}
          error={signOutError}
          onOpenChange={updateSignOutRecoveryOpen}
          onDiscardAndSignOut={discardAndSignOut}
        />
      </div>
    </DragDropProvider>
  );

  return (
    <TaskThumbnailCacheProvider
      enabled={storageReady}
      offline={offlineRestore}
      replica={quickAddReplica}
    >
      {plannerContent}
    </TaskThumbnailCacheProvider>
  );
}

export type {
  CreateTaskInput,
  PlannerClientProps,
  PlannerMutationCallbacks,
  PlannerUser,
  ReorderList,
  ReorderedTask,
  UpdateTaskInput
} from "./planner-types";

export {
  placeTaskBlockInGroup,
  placeTaskInGroup,
  taskContextLabelGroups,
  visiblePlannerTaskPlacement
} from "./planner/planner-runtime";
