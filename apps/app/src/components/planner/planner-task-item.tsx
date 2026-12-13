"use client";

import { readAndMigrateStorageValue } from "@/lib/browser-storage-migration";
import {
  calendarEventsForDate,
  parseCalendarEventsListResponse
} from "@/lib/calendar-events-client";
import {
  AUTHENTICATED_PRODUCT_IDENTITY_ID,
  ProductShellActions,
  ProductShellCenter,
  useAuthenticatedProductShell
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
  mergePlannerReplicaSnapshotTask,
  mergePlannerTaskMetadata,
  plannerListKey,
  plannerOrganizationKey,
  plannerTaskKey,
  resolvePlannerTaskId,
  resolvePlannerTaskReference,
  type PlannerMutationState,
  type PlannerOptimisticChange,
  type PlannerReorderList,
  type PlannerTaskGroups
} from "@/lib/planner-mutations";
import { tomorrowTaskInsertionIndex } from "@/lib/tomorrow-task-order";
import {
  createPlannerReplica,
  recoverPlannerReplicaSession,
  type PlannerReplica,
  type PlannerReplicaConflict,
  type PlannerReplicaPatch,
  type PlannerReplicaSnapshot
} from "@/lib/planner-replica";
import {
  taskInspectorHistoryTaskId,
  withTaskInspectorHistory,
  withoutTaskInspectorHistory
} from "@/lib/task-inspector-history";
import { useActivePageRevalidation } from "@/hooks/use-active-page-revalidation";
import { useDesktopFinePointer } from "@/hooks/use-desktop-fine-pointer";
import { useOfflineQuickAdd } from "@/hooks/use-offline-quick-add";
import { useTaskCreationDrafts } from "@/hooks/use-task-creation-drafts";
import { assignQuickAddLabels, assignQuickAddListLabels } from "@/lib/quick-add-labels";
import {
  resolveBackgroundRefreshFocusTarget,
  type BackgroundRefreshFocusSnapshot
} from "@/lib/background-refresh-focus";
import {
  assignTaskStatus as assignCanonicalTaskStatus,
  enrichPlannerTasksWithStatuses,
  taskSystemTaskToPlannerTask,
  transitionRecurringTask,
  type TaskSystemTaskPayload
} from "@/lib/task-system-client";
import {
  canReuseInitialPlannerRange,
  collectCompletePlannerRange,
  plannerRangeFailureMessage,
  plannerRangeLoadMoreNeedsRefresh,
  plannerRangePlacementIsBlocked
} from "@/lib/planner-range-pagination";
import { createDueDateOptions } from "@/lib/task-date-options";
import { attachDraftsToTask } from "@/lib/task-attachments-client";
import { copyTasksToClipboard } from "@/lib/task-copy";
import {
  duplicateIncompleteChecklistItems,
  duplicateTaskCreatePayload
} from "@/lib/task-duplication";
import {
  changeTaskSelection,
  isTextEditingTarget,
  selectionForContextMenu,
  visibleTaskIds
} from "@/lib/task-selection";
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
import { taskLabelSelectionState } from "@/lib/task-label-context";
import { sharedTaskStatusOptions, sharedTaskStatusValue } from "@/lib/task-status-context";
import { groupMenuState } from "@/lib/task-commands/checklist";
import {
  isTaskSystemConflict,
  readTaskSystemJson,
  taskSystemConflictMessage,
  taskSystemConflictTask
} from "@/lib/task-system-request";
import { millisecondsUntilNextDateInTimeZone } from "@/lib/zoned-date";
import { useCompletionCelebrationPreference } from "@/lib/completion-celebration-preference";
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
  Button,
  CalendarEventCard,
  calculatePlannedRepeatMinutes,
  calculateRemainingMinutes,
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DayColumn,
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
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  formatPlannedDuration,
  formatTimelineTime,
  OfflineCaptureStatus,
  QuickAddPanel,
  QuickAddPopup,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SidePanel,
  LabelColorIcon,
  TaskActionsContextMenuContent,
  TaskActionsDropdownMenu,
  TaskCompletionCelebration,
  TaskDayPicker,
  TaskDurationPicker,
  TaskGroupingDialog,
  TaskLabelPickerPopover,
  TaskLabelContextMenuSubmenu,
  TaskLabelDropdownMenuSubmenu,
  TaskList,
  TaskListContextMenuSubmenu,
  TaskListDropdownMenuSubmenu,
  TaskListIcon,
  TaskPlanContextMenuSubmenu,
  TaskPlanDropdownMenuSubmenu,
  TaskPriorityContextMenuSubmenu,
  TaskPriorityDropdownMenuSubmenu,
  TaskPriorityPicker,
  TaskRecurrencePopover,
  TaskScheduledTimePicker,
  TaskStatusContextMenu,
  TaskStatusDropdownMenu,
  TaskStatusPicker,
  TaskDueContextMenuSubmenu,
  TaskDueDropdownMenuSubmenu,
  buttonVariants,
  cn,
  notifications,
  type PlannedRepeatPreview,
  type QuickAddListOption,
  type QuickAddValue,
  type QuickAddFollowUp,
  type QuickAddOperationKeys,
  type QuickAddSubmitResult,
  type BraindumpCompletedStatus,
  type DayTimeBreakdownItem,
  type DayTimelineEvent,
  type TaskLabelOption,
  type TaskCardTask,
  type TaskCompletionOrigin,
  type TaskComposerOperationKeys,
  type TaskComposerSubmitOptions,
  type TaskDayOption,
  type TaskAttachmentDraft
} from "@uredan/ui";
import { TaskCard } from "../task-card";
import { addDays, format, parseISO } from "date-fns";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CreditCardIcon,
  InboxIcon,
  LogOutIcon,
  Maximize2Icon,
  PlusIcon,
  SettingsIcon,
  SparklesIcon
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
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";

import type { CreateTaskInput, PlannerClientProps, UpdateTaskInput } from "../planner-types";
import { PlannerSignOutDialog } from "../planner-sign-out-dialog";
import { PlannerSyncConflictDialog } from "../planner-sync-conflict-dialog";
import { PlannerSyncNotice } from "../planner-sync-notice";
import { PlannerLoadingSkeleton } from "../planner-loading-skeleton";
import { TaskInspector } from "../task-inspector";
import { TaskAdvancedProperties } from "../task-advanced-properties";
import { ThemePreferenceSync, useThemeRuntime } from "../theme-runtime";
import { WeeklyReviewStep } from "../weekly-review-step";
import { suggestTaskDuration, suggestTaskLabels } from "../task-client/task-client-suggestions";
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
  taskContextLabelGroups,
  minutesInTimeZone,
  LOCAL_STORAGE_VERSION,
  PLANNER_RECYCLE_DAYS,
  PLANNER_SCROLL_EDGE_PX,
  PLANNER_DATE_ALIGNMENT_INSET_PX,
  PLANNER_LEADING_DATE_PROBE_PX,
  PLANNER_PAN_DISTANCE_PX,
  PLANNER_NOTIFICATION_IDS,
  SORTABLE_TASK_PLUGINS,
  TASK_DRAG_INTERACTIVE_SELECTOR,
  PLANNER_SELECTION_EXCLUDED_SELECTOR,
  PLANNER_PAN_EXCLUDED_SELECTOR,
  PLANNER_TABBABLE_SELECTOR,
  isVisibleTabStop,
  plannerKeyboardAnchorLeft,
  plannerGroupIsHiddenLeft,
  leadingVisiblePlannerDay,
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
  initials,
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
  isStoredTask,
  readJson,
  fetchPlannerRange,
  fetchCompletedBraindumpTasks,
  postTask,
  groupTasksAsChecklist,
  patchTask,
  patchTimelineStart,
  changeTaskTrashState,
  reorderTaskLists,
  reorderTaskOrganization
} from "./planner-core";
export type DropZoneProps = {
  id: string;
  controlsId?: string;
  label: string;
  dimension: TaskDragDimension;
  terminalIndex?: number;
  className?: string;
  disabled?: boolean;
  busy?: boolean;
  externalDropTarget?: boolean;
  leftRail?: boolean;
  children: ReactNode;
};

export type PlanningInsertionSlotProps = {
  group: string;
  index: number;
  disabled?: boolean;
  terminal?: boolean;
};

type PlanningTaskRowProps = {
  group: string;
  index: number;
  disabled?: boolean;
  terminalIndex?: number;
  externalInsertion?: boolean;
  children: ReactNode;
};

export type TaskCardInsertionTargetsProps = {
  group: string;
  index: number;
  disabled: boolean;
};

export type DuplicateChecklistPayload = {
  taskVersion: number;
  items: Array<{
    id: string;
    title: string;
    completed: boolean;
    version: number;
  }>;
};

export function DropZone({
  id,
  controlsId,
  label,
  dimension,
  terminalIndex,
  className,
  disabled = false,
  busy = false,
  externalDropTarget = false,
  leftRail = false,
  children
}: DropZoneProps) {
  const droppableData = useMemo(
    () => ({
      label,
      group: id,
      dimension,
      ...(terminalIndex === undefined ? {} : { insertionIndex: terminalIndex })
    }),
    [dimension, id, label, terminalIndex]
  );
  const { ref, isDropTarget } = useDroppable({
    id,
    type: "task-group",
    accept: acceptedTaskDragTypes(dimension),
    collisionDetector: leftRail ? leftRailCollisionDetector : undefined,
    disabled,
    data: droppableData
  });

  return (
    <div
      ref={ref}
      id={controlsId}
      data-task-group={id}
      data-work-source-drop-group={!disabled && !busy && dimension === "planning" ? id : undefined}
      data-work-source-drop-label={label}
      data-planner-left-rail={leftRail || undefined}
      data-planner-ambient-mask={leftRail || undefined}
      data-drop-target={isDropTarget || externalDropTarget || undefined}
      aria-busy={busy || undefined}
      className={cn(
        "rounded-xl outline-none transition-[background-color,box-shadow] data-[drop-target]:bg-muted/35 data-[drop-target]:shadow-[inset_0_0_0_1px_var(--border)] motion-reduce:transition-none",
        externalDropTarget &&
          "relative after:pointer-events-none after:absolute after:inset-0 after:z-10 after:rounded-[inherit] after:border after:border-border-strong",
        className
      )}
    >
      {children}
    </div>
  );
}

export function PlanningInsertionSlot({
  group,
  index,
  disabled = false,
  terminal = false
}: PlanningInsertionSlotProps) {
  const dragOperation = useDragOperation();
  const droppableData = useMemo(
    () => ({ group, dimension: "planning" as const, insertionIndex: index }),
    [group, index]
  );
  const { ref, isDropTarget } = useDroppable({
    id: `planning-insertion:${group}:${index}`,
    type: "task-group",
    accept: taskDragType("planning"),
    collisionDetector: planningInsertionCollisionDetector,
    disabled,
    data: droppableData
  });
  const projectedInsertionTarget = insertionTarget(dragOperation.target?.data);
  const draggedCardHeight = taskDragData(dragOperation.source?.data)?.cardHeight ?? 80;
  const isMirroredInsertionTarget = Boolean(
    projectedInsertionTarget?.group === group && projectedInsertionTarget.insertionIndex === index
  );
  const active = isDropTarget || isMirroredInsertionTarget;

  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-planning-insertion={`${group}:${index}`}
      data-drop-target={active || undefined}
      className={cn(
        "rounded-md bg-transparent transition-[margin,height,background-color] motion-reduce:transition-none",
        active && "bg-muted/50",
        terminal ? (active ? "mt-0" : "-mt-5 mb-0 h-5") : !active && "h-0"
      )}
      style={active ? { height: draggedCardHeight } : undefined}
    />
  );
}

export function PlanningTaskRow({
  group,
  index,
  disabled = false,
  terminalIndex,
  externalInsertion = false,
  children
}: PlanningTaskRowProps) {
  return (
    <div
      data-slot="planner-task-row"
      data-work-source-insertion={externalInsertion || undefined}
      className={cn(
        "relative grid min-w-0",
        externalInsertion &&
          "before:pointer-events-none before:absolute before:inset-x-1 before:top-0 before:z-10 before:h-0.5 before:rounded-full before:bg-foreground/40"
      )}
    >
      <PlanningInsertionSlot group={group} index={index} disabled={disabled} />
      {children}
      {terminalIndex === undefined ? null : (
        <PlanningInsertionSlot group={group} index={terminalIndex} disabled={disabled} terminal />
      )}
    </div>
  );
}

export function TaskCardInsertionTargets({
  group,
  index,
  disabled
}: TaskCardInsertionTargetsProps) {
  const beforeId = `${group}:${index}:before`;
  const afterId = `${group}:${index}:after`;
  const beforeData = useMemo(
    () => ({
      group,
      dimension: "planning" as const,
      cardIndex: index,
      insertionIndex: index
    }),
    [group, index]
  );
  const afterData = useMemo(
    () => ({
      group,
      dimension: "planning" as const,
      cardIndex: index,
      insertionIndex: index + 1
    }),
    [group, index]
  );
  const { ref: beforeRef } = useDroppable({
    id: `task-card-insertion:${beforeId}`,
    type: "task-group",
    accept: taskDragType("planning"),
    collisionDetector: taskCardInsertionCollisionDetector,
    disabled,
    data: beforeData
  });
  const { ref: afterRef } = useDroppable({
    id: `task-card-insertion:${afterId}`,
    type: "task-group",
    accept: taskDragType("planning"),
    collisionDetector: taskCardInsertionCollisionDetector,
    disabled,
    data: afterData
  });

  return (
    <>
      <span
        ref={beforeRef}
        aria-hidden="true"
        data-task-card-insertion={beforeId}
        data-task-card-insertion-enabled={!disabled || undefined}
        data-task-card-index={index}
        data-task-card-insertion-index={index}
        className="pointer-events-none absolute inset-0"
      />
      <span
        ref={afterRef}
        aria-hidden="true"
        data-task-card-insertion={afterId}
        data-task-card-insertion-enabled={!disabled || undefined}
        data-task-card-index={index}
        data-task-card-insertion-index={index + 1}
        className="pointer-events-none absolute inset-0"
      />
    </>
  );
}

export type TimelineDropSlotProps = {
  date: string;
  startMinutes: number;
  incrementMinutes: 5 | 10 | 15 | 30 | 60;
  hourHeight: number;
  disabled: boolean;
};

export function TimelineDropSlot({
  date,
  startMinutes,
  incrementMinutes,
  hourHeight,
  disabled
}: TimelineDropSlotProps) {
  const droppableData = useMemo<TimelineDropData>(
    () => ({
      timelineDate: date,
      timelineStartMinutes: startMinutes
    }),
    [date, startMinutes]
  );
  const { ref, isDropTarget } = useDroppable({
    id: `timeline-slot:${date}:${startMinutes}`,
    type: "timeline-slot",
    accept: taskDragType("planning"),
    disabled,
    data: droppableData
  });

  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-timeline-drop-slot={`${date}:${startMinutes}`}
      data-drop-target={isDropTarget || undefined}
      className="pointer-events-none absolute inset-x-0 z-[15] rounded-sm bg-transparent data-[drop-target]:bg-accent/70 data-[drop-target]:shadow-[inset_0_0_0_1px_var(--border)]"
      style={{
        top: (startMinutes / 60) * hourHeight,
        height: (incrementMinutes / 60) * hourHeight
      }}
    />
  );
}

export function TimelineDropTargets({
  date,
  incrementMinutes,
  hourHeight,
  disabled
}: Omit<TimelineDropSlotProps, "startMinutes">) {
  return Array.from({ length: 1440 / incrementMinutes }, (_, index) => {
    const startMinutes = index * incrementMinutes;
    return (
      <TimelineDropSlot
        key={startMinutes}
        date={date}
        startMinutes={startMinutes}
        incrementMinutes={incrementMinutes}
        hourHeight={hourHeight}
        disabled={disabled}
      />
    );
  });
}

export type SortableTaskProps = {
  task: PlannerTask;
  aiSuggestionsEnabled: boolean;
  /** Shows automatic-duration progress while the server estimates a planned time. */
  durationPending?: boolean;
  list?: QuickAddListOption;
  selectionList?: QuickAddListOption;
  today: string;
  currentMinutes: number;
  index: number;
  group: string;
  readOnly: boolean;
  reorderDisabled?: boolean;
  deemphasized?: boolean;
  selected: boolean;
  bulkSelected: boolean;
  selectionTaskIds: readonly string[];
  selectionTasks: readonly PlannerTask[];
  contextMenuEnabled: boolean;
  contextSelectionCount: number;
  contextSelectionAllCompleted: boolean;
  placementPending: boolean;
  keyboardDragActive: boolean;
  dayOptions: TaskDayOption[];
  dueOptions: TaskDayOption[];
  labelOptions: TaskLabelOption[];
  listOptions: QuickAddListOption[];
  labelsById: ReadonlyMap<string, TaskLabelOption>;
  labelsLoading: boolean;
  labelsOffline: boolean;
  listLabelsOffline: boolean;
  /**
   * Whether a Status choice for a task needs a connection now (`statusChoiceNeedsConnection`):
   * for this task in its picker, and for every task the context menu would change.
   */
  statusChoiceNeedsConnection: (task: PlannerTask) => boolean;
  /**
   * The task as its Status controls show it (`statusPickerTask`): a capture's options and Status
   * come from the cached workflow until its create syncs.
   */
  statusPickerTask: (task: PlannerTask) => PlannerTask;
  instructionsId: string;
  onToggle: (task: PlannerTask, origin: TaskCompletionOrigin) => void;
  onEdit: (task: PlannerTask, event?: ReactMouseEvent<HTMLElement>) => void;
  onContextMenuOpen: (task: PlannerTask) => void;
  onCopyForAssistant: (task: PlannerTask) => void | Promise<void>;
  onOpenInCodex: (task: PlannerTask) => void | Promise<void>;
  onCopyTask: (task: PlannerTask, format: "markdown" | "plain") => void | Promise<void>;
  onCopySelection: (format: "markdown" | "plain") => void | Promise<void>;
  onDuplicate: (task: PlannerTask) => void | Promise<void>;
  duplicateDisabled: boolean;
  onGroupSelection: () => void;
  /** Grouping is off for every selection here, such as read-only or a pending placement. */
  groupingUnavailable: boolean;
  /** Grouping needs a connection: offline, without `group-as-checklist` advertised. */
  groupingNeedsConnection: boolean;
  onToggleSelectionCompletion: () => void | Promise<void>;
  onToggleFromMenu: (task: PlannerTask) => void | Promise<void>;
  onMoveSelection: (destination: string | null) => void | Promise<void>;
  onAssignSelectionList: (listId: string | null) => void | Promise<void>;
  onToggleSelectionLabel: (label: TaskLabelOption, selected: boolean) => void | Promise<void>;
  onSetSelectionPriority: (priority: PlannerTask["priority"]) => void | Promise<void>;
  onSetSelectionStatus: (status: NonNullable<PlannerTask["status"]>) => void | Promise<void>;
  onSetSelectionDue: (dueDate: string | null) => void | Promise<void>;
  onUpdate: (task: PlannerTask, values: UpdateTaskInput) => void | Promise<void>;
  onSetScheduledTime?: (task: PlannerTask, plannedStartMinutes: number | null) => Promise<void>;
  onSetDue: (
    task: PlannerTask,
    dueDate: string | null,
    dueTime: string | null
  ) => void | Promise<void>;
  onSetStatus: (task: PlannerTask, status: NonNullable<PlannerTask["status"]>) => Promise<void>;
  onToggleLabel: (
    task: PlannerTask,
    label: TaskLabelOption,
    selected: boolean
  ) => void | Promise<void>;
  onAssignList: (task: PlannerTask, listId: string | null) => void | Promise<void>;
  onMove: (task: PlannerTask, destination: string | null) => void | Promise<void>;
  renderRecurrenceControl?: (disabled: boolean) => ReactNode;
  renderChecklistControl?: (disabled: boolean) => ReactNode;
};

export function SortableTask({
  task,
  aiSuggestionsEnabled,
  durationPending = false,
  list,
  selectionList,
  today,
  currentMinutes,
  index,
  group,
  readOnly,
  reorderDisabled = false,
  deemphasized = false,
  selected,
  bulkSelected,
  selectionTaskIds,
  selectionTasks,
  contextMenuEnabled,
  contextSelectionCount,
  contextSelectionAllCompleted,
  placementPending,
  keyboardDragActive,
  dayOptions,
  dueOptions,
  labelOptions,
  listOptions,
  labelsById,
  labelsLoading,
  labelsOffline,
  listLabelsOffline,
  statusChoiceNeedsConnection,
  statusPickerTask,
  instructionsId,
  onToggle,
  onEdit,
  onContextMenuOpen,
  onCopyForAssistant,
  onOpenInCodex,
  onCopyTask,
  onCopySelection,
  onDuplicate,
  duplicateDisabled,
  onGroupSelection,
  groupingUnavailable,
  groupingNeedsConnection,
  onToggleSelectionCompletion,
  onToggleFromMenu,
  onMoveSelection,
  onAssignSelectionList,
  onToggleSelectionLabel,
  onSetSelectionPriority,
  onSetSelectionStatus,
  onSetSelectionDue,
  onUpdate,
  onSetScheduledTime,
  onSetDue,
  onSetStatus,
  onToggleLabel,
  onAssignList,
  onMove,
  renderRecurrenceControl,
  renderChecklistControl
}: SortableTaskProps) {
  const dimension = taskDragDimension(group);
  const dragDisabled =
    readOnly || reorderDisabled || placementPending || (selected && !bulkSelected);
  const inlinePropertiesDisabled = readOnly || selected;
  const dueLabel = task.dueDate ? format(parseISO(task.dueDate), "MMM d") : null;
  const dueState = task.dueDate
    ? task.dueDate < today
      ? "overdue"
      : task.dueDate === today
        ? "today"
        : "upcoming"
    : null;
  const dueAccessibleValue = task.dueDate
    ? `${dueState === "overdue" ? "Overdue" : dueState === "today" ? "Due today" : "Due"}, ${formatAccessibleDate(task.dueDate)}`
    : "Not set";
  const missingAssignedLabelOptions = (task.labelIds ?? []).flatMap((labelId, index) => {
    if (labelsById.has(labelId)) return [];
    const name = task.labels?.[index];
    return name
      ? [
          {
            id: labelId,
            name,
            version: 1,
            colorToken: "stone" as const,
            archived: true
          }
        ]
      : [];
  });
  const resolvedLabelOptions =
    missingAssignedLabelOptions.length > 0
      ? [...labelOptions, ...missingAssignedLabelOptions]
      : labelOptions;
  const cardContainerRef = useRef<HTMLDivElement>(null);
  const [cardHeight, setCardHeight] = useState(80);

  useLayoutEffect(() => {
    const element = cardContainerRef.current;
    if (!element) return;
    const update = () => {
      const height = element.getBoundingClientRect().height;
      if (height > 0) setCardHeight(height);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const sortableData = useMemo<TaskDragData>(
    () => ({
      taskId: task.id,
      taskIds: bulkSelected ? [...selectionTaskIds] : [task.id],
      title: task.title,
      group,
      dimension,
      cardHeight
    }),
    [bulkSelected, cardHeight, dimension, group, selectionTaskIds, task.id, task.title]
  );
  const { ref, handleRef, isDragging, isDropping } = useSortable({
    id: taskViewId(group, task.id),
    index,
    group,
    type: taskDragType(dimension),
    accept: taskDragType(dimension),
    plugins: SORTABLE_TASK_PLUGINS,
    disabled: dragDisabled,
    data: sortableData
  });

  // The card shows the Status its controls offer, which for a capture comes from the cache.
  const statusTask = statusPickerTask(task);
  const projectedTask = taskCardProjection(statusTask, today, list, labelsById, currentMinutes);
  const contextTaskCount = bulkSelected ? contextSelectionCount : 1;
  const multipleTasksSelected = contextTaskCount > 1;
  const contextTasks = bulkSelected ? selectionTasks : [task];
  const statusOffline = statusChoiceNeedsConnection(task);
  // A bulk choice runs the Status command for each task, so it needs a connection if any does.
  const contextStatusOffline = contextTasks.some(statusChoiceNeedsConnection);
  const contextList = multipleTasksSelected ? selectionList : list;
  const { globalLabels: contextGlobalLabels, listLabels: contextListLabels } =
    taskContextLabelGroups(labelOptions, contextList?.id ?? null);
  const contextLabelCount = contextGlobalLabels.length + contextListLabels.length;
  const contextStatusTasks = bulkSelected ? selectionTasks.map(statusPickerTask) : [statusTask];
  const contextStatusOptions = sharedTaskStatusOptions(contextStatusTasks);
  const contextStatusValue = multipleTasksSelected
    ? sharedTaskStatusValue(contextStatusTasks, contextStatusOptions)
    : (projectedTask.status ?? null);
  const { globalLabels: mobileGlobalLabels, listLabels: mobileListLabels } = taskContextLabelGroups(
    resolvedLabelOptions,
    list?.id ?? null
  );
  const mobileLabelCount = mobileGlobalLabels.length + mobileListLabels.length;

  return (
    <div
      ref={cardContainerRef}
      data-task-id={task.id}
      data-task-dragging={isDragging || undefined}
      data-task-dropping={isDropping || undefined}
      className={cn(
        "relative w-full min-w-0 max-w-full",
        !dragDisabled &&
          "cursor-grab [&_button]:cursor-pointer [&_[data-task-card-details]]:cursor-grab",
        isDropping && "opacity-70",
        isDragging && !keyboardDragActive && "h-0 overflow-visible"
      )}
    >
      <ContextMenu
        disabled={!contextMenuEnabled}
        onOpenChange={(open) => {
          if (open) onContextMenuOpen(task);
        }}
      >
        <ContextMenuTrigger
          render={
            <div
              ref={ref}
              data-task-view={taskViewId(group, task.id)}
              data-task-selection-id={task.id}
              className={cn(
                "relative transition-opacity motion-reduce:transition-none",
                isDragging && "z-20 opacity-95"
              )}
            />
          }
        >
          <TaskCard
            task={projectedTask}
            showPlannedStart
            durationPending={durationPending}
            deemphasized={deemphasized}
            readOnly={readOnly}
            selected={selected}
            keyboardShortcuts={PLANNER_TASK_ARIA_KEYSHORTCUTS}
            onToggle={(_, origin) => onToggle(task, origin)}
            onEdit={(_, event) => onEdit(task, event)}
            plannedStartControl={
              readOnly || task.plannedStartMinutes == null || !onSetScheduledTime ? undefined : (
                <TaskScheduledTimePicker
                  value={task.plannedStartMinutes}
                  taskTitle={task.title}
                  state={projectedTask.plannedStartPassed && !task.completed ? "past" : "scheduled"}
                  disabled={inlinePropertiesDisabled}
                  onSelect={(plannedStartMinutes) => onSetScheduledTime(task, plannedStartMinutes)}
                />
              )
            }
            durationControl={
              readOnly ? undefined : (
                <TaskDurationPicker
                  value={task.plannedMinutes ?? null}
                  taskTitle={task.title}
                  disabled={inlinePropertiesDisabled}
                  showIcon={task.plannedMinutes == null}
                  pending={durationPending}
                  onSuggest={aiSuggestionsEnabled ? () => suggestTaskDuration(task) : undefined}
                  onSelect={(plannedMinutes) => onUpdate(task, { plannedMinutes })}
                />
              )
            }
            priorityControl={
              readOnly ? undefined : (
                <TaskPriorityPicker
                  value={task.priority}
                  taskTitle={task.title}
                  disabled={inlinePropertiesDisabled}
                  onSelect={(priority) => onUpdate(task, { priority })}
                />
              )
            }
            statusControl={
              readOnly || !statusTask.statusOptions ? undefined : (
                <TaskStatusPicker
                  taskTitle={task.title}
                  value={projectedTask.status ?? null}
                  options={statusTask.statusOptions}
                  readOnly={inlinePropertiesDisabled}
                  offline={statusOffline}
                  onSelect={(status) => onSetStatus(task, status)}
                />
              )
            }
            dueControl={
              readOnly ? undefined : (
                <TaskDayPicker
                  value={task.dueDate ?? null}
                  options={dueOptions}
                  trigger="icon"
                  triggerText={dueLabel}
                  triggerLabel={`Due date for ${task.title}: ${dueAccessibleValue}`}
                  title="Due date"
                  customDateLabel="Choose a due date"
                  selectionErrorMessage="Due date could not be changed. Try again."
                  disabled={inlinePropertiesDisabled}
                  className={cn(
                    "gap-1 px-2",
                    dueState === "overdue"
                      ? "text-error-foreground"
                      : dueState === "today"
                        ? "text-warning-foreground"
                        : "text-muted-foreground"
                  )}
                  onSelect={(dueDate) =>
                    onSetDue(task, dueDate, dueDate ? (task.dueTime ?? null) : null)
                  }
                />
              )
            }
            labelControl={
              readOnly ? undefined : (
                <TaskLabelPickerPopover
                  taskTitle={task.title}
                  labels={resolvedLabelOptions}
                  list={list ? { id: list.id, name: list.name } : null}
                  selectedIds={task.labelIds ?? []}
                  loading={labelsLoading}
                  offline={labelsOffline}
                  listLabelsOffline={listLabelsOffline}
                  readOnly={inlinePropertiesDisabled}
                  allowCreate={false}
                  onSuggest={aiSuggestionsEnabled ? () => suggestTaskLabels(task) : undefined}
                  onToggle={(label, isSelected) => onToggleLabel(task, label, isSelected)}
                />
              )
            }
            recurrenceControl={
              readOnly || !task.recurrenceStatus
                ? undefined
                : renderRecurrenceControl?.(inlinePropertiesDisabled)
            }
            checklistExpandedContent={
              task.checklistProgress
                ? renderChecklistControl?.(inlinePropertiesDisabled)
                : undefined
            }
            listControl={
              readOnly || task.parentTaskId ? undefined : (
                <Select
                  value={task.listId ?? "none"}
                  disabled={inlinePropertiesDisabled}
                  onValueChange={(value) => {
                    if (!value) return;
                    void Promise.resolve(onAssignList(task, value === "none" ? null : value)).catch(
                      () => undefined
                    );
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    showChevron={false}
                    aria-label={`List for ${task.title}: ${list?.name ?? "No list"}`}
                    className="uredan-task-card-expandable-action h-8 w-auto min-w-0 gap-1 border-0 bg-transparent px-2 text-muted-foreground shadow-none hover:bg-accent"
                  >
                    <TaskListIcon
                      icon={list?.icon}
                      colorToken={list?.colorToken}
                      customIconUrl={list?.customIconUrl}
                    />
                    <span
                      className={cn(
                        "uredan-task-card-action-text max-w-20 truncate text-[0.6875rem]",
                        !list && "hidden"
                      )}
                    >
                      {list?.name ?? "No list"}
                    </span>
                  </SelectTrigger>
                  <SelectContent align="start">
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
                  </SelectContent>
                </Select>
              )
            }
            planningControl={
              <TaskActionsDropdownMenu
                taskTitle={task.title}
                completed={task.completed}
                mutationDisabled={inlinePropertiesDisabled}
                duplicate={{
                  disabled: duplicateDisabled,
                  onSelect: () => onDuplicate(task)
                }}
                onCopyForAssistant={() => onCopyForAssistant(task)}
                onOpenInCodex={() => onOpenInCodex(task)}
                onOpenDetails={() => onEdit(task)}
                onToggleCompletion={() => onToggleFromMenu(task)}
                onCopy={(format) => onCopyTask(task, format)}
                className="md:hidden"
              >
                <TaskListDropdownMenuSubmenu
                  options={listOptions}
                  disabled={inlinePropertiesDisabled || Boolean(task.parentTaskId)}
                  onSelect={(listId) => onAssignList(task, listId)}
                />
                <TaskLabelDropdownMenuSubmenu
                  disabled={
                    inlinePropertiesDisabled ||
                    labelsLoading ||
                    labelsOffline ||
                    mobileLabelCount === 0
                  }
                >
                  {mobileGlobalLabels.length > 0 ? (
                    <DropdownMenuLabel>Global labels</DropdownMenuLabel>
                  ) : null}
                  {mobileGlobalLabels.map((labelOption) => (
                    <DropdownMenuCheckboxItem
                      key={labelOption.id}
                      checked={task.labelIds?.includes(labelOption.id) ?? false}
                      icon={
                        <LabelColorIcon
                          colorToken={labelOption.colorToken ?? "stone"}
                          icon={labelOption.icon}
                          customIconUrl={labelOption.customIconUrl}
                        />
                      }
                      disabled={inlinePropertiesDisabled || labelsLoading || labelsOffline}
                      onCheckedChange={(checked) => {
                        void Promise.resolve(onToggleLabel(task, labelOption, checked)).catch(
                          () => undefined
                        );
                      }}
                    >
                      {labelOption.name}
                    </DropdownMenuCheckboxItem>
                  ))}
                  {mobileGlobalLabels.length > 0 && mobileListLabels.length > 0 ? (
                    <DropdownMenuSeparator />
                  ) : null}
                  {mobileListLabels.length > 0 ? (
                    <DropdownMenuLabel>{list?.name} labels</DropdownMenuLabel>
                  ) : null}
                  {mobileListLabels.map((labelOption) => (
                    <DropdownMenuCheckboxItem
                      key={labelOption.id}
                      checked={task.labelIds?.includes(labelOption.id) ?? false}
                      icon={
                        <LabelColorIcon
                          colorToken={labelOption.colorToken ?? "stone"}
                          icon={labelOption.icon}
                          customIconUrl={labelOption.customIconUrl}
                        />
                      }
                      disabled={
                        inlinePropertiesDisabled ||
                        labelsLoading ||
                        labelsOffline ||
                        listLabelsOffline
                      }
                      onCheckedChange={(checked) => {
                        void Promise.resolve(onToggleLabel(task, labelOption, checked)).catch(
                          () => undefined
                        );
                      }}
                    >
                      {labelOption.name}
                    </DropdownMenuCheckboxItem>
                  ))}
                </TaskLabelDropdownMenuSubmenu>
                <TaskPriorityDropdownMenuSubmenu
                  disabled={inlinePropertiesDisabled}
                  onSelect={(priority) => onUpdate(task, { priority })}
                />
                <TaskStatusDropdownMenu
                  value={projectedTask.status ?? null}
                  options={statusTask.statusOptions ?? []}
                  disabled={inlinePropertiesDisabled || statusOffline}
                  onSelect={(status) => onSetStatus(task, status)}
                />
                <TaskPlanDropdownMenuSubmenu
                  options={dayOptions}
                  disabled={inlinePropertiesDisabled || placementPending}
                  onSelect={(destination) => onMove(task, destination)}
                />
                <TaskDueDropdownMenuSubmenu
                  options={dueOptions}
                  disabled={inlinePropertiesDisabled}
                  onSelect={(dueDate) =>
                    onSetDue(task, dueDate, dueDate ? (task.dueTime ?? null) : null)
                  }
                />
              </TaskActionsDropdownMenu>
            }
          />
          <button
            ref={handleRef}
            type="button"
            disabled={dragDisabled}
            data-task-keyboard-move-control
            aria-label={`Move ${task.title}. Current list: ${taskGroupLabel(group)}`}
            aria-describedby={instructionsId}
            aria-keyshortcuts="Space Enter ArrowUp ArrowDown ArrowLeft ArrowRight Escape"
            className="pointer-events-none absolute inset-0 z-20 rounded-lg bg-transparent opacity-0 outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
          <TaskCardInsertionTargets
            group={group}
            index={index}
            disabled={keyboardDragActive || dragDisabled || isDragging}
          />
        </ContextMenuTrigger>
        <TaskActionsContextMenuContent
          taskTitle={task.title}
          selectionCount={contextTaskCount}
          allCompleted={contextSelectionAllCompleted}
          mutationDisabled={readOnly}
          duplicate={{ disabled: duplicateDisabled, onSelect: () => onDuplicate(task) }}
          group={{
            ...groupMenuState({
              tasks: contextTasks,
              unavailable: groupingUnavailable,
              needsConnection: groupingNeedsConnection
            }),
            onSelect: onGroupSelection
          }}
          onCopyForAssistant={() => onCopyForAssistant(task)}
          onOpenInCodex={() => onOpenInCodex(task)}
          onOpenDetails={() => onEdit(task)}
          onToggleCompletion={onToggleSelectionCompletion}
          onCopy={onCopySelection}
        >
          <TaskListContextMenuSubmenu
            options={listOptions}
            disabled={readOnly || contextTasks.some(({ parentTaskId }) => Boolean(parentTaskId))}
            onSelect={onAssignSelectionList}
          />
          <TaskLabelContextMenuSubmenu
            disabled={readOnly || labelsLoading || labelsOffline || contextLabelCount === 0}
          >
            {contextGlobalLabels.length > 0 ? (
              <ContextMenuLabel>Global labels</ContextMenuLabel>
            ) : null}
            {contextGlobalLabels.map((labelOption) => {
              const state = taskLabelSelectionState(contextTasks, labelOption.id);
              return (
                <ContextMenuCheckboxItem
                  key={labelOption.id}
                  checked={state === "mixed" ? "mixed" : state === "all"}
                  icon={
                    <LabelColorIcon
                      colorToken={labelOption.colorToken ?? "stone"}
                      icon={labelOption.icon}
                      customIconUrl={labelOption.customIconUrl}
                    />
                  }
                  disabled={readOnly || labelsLoading || labelsOffline}
                  onCheckedChange={(checked) => void onToggleSelectionLabel(labelOption, checked)}
                >
                  {labelOption.name}
                </ContextMenuCheckboxItem>
              );
            })}
            {contextGlobalLabels.length > 0 && contextListLabels.length > 0 ? (
              <ContextMenuSeparator />
            ) : null}
            {contextListLabels.length > 0 ? (
              <ContextMenuLabel>{contextList?.name} labels</ContextMenuLabel>
            ) : null}
            {contextListLabels.map((labelOption) => {
              const state = taskLabelSelectionState(contextTasks, labelOption.id);
              return (
                <ContextMenuCheckboxItem
                  key={labelOption.id}
                  checked={state === "mixed" ? "mixed" : state === "all"}
                  icon={
                    <LabelColorIcon
                      colorToken={labelOption.colorToken ?? "stone"}
                      icon={labelOption.icon}
                      customIconUrl={labelOption.customIconUrl}
                    />
                  }
                  disabled={readOnly || labelsLoading || labelsOffline || listLabelsOffline}
                  onCheckedChange={(checked) => void onToggleSelectionLabel(labelOption, checked)}
                >
                  {labelOption.name}
                </ContextMenuCheckboxItem>
              );
            })}
          </TaskLabelContextMenuSubmenu>
          <TaskPriorityContextMenuSubmenu disabled={readOnly} onSelect={onSetSelectionPriority} />
          <TaskStatusContextMenu
            value={contextStatusValue}
            options={contextStatusOptions}
            disabled={readOnly || contextStatusOffline}
            onSelect={(status) =>
              multipleTasksSelected ? onSetSelectionStatus(status) : onSetStatus(task, status)
            }
          />
          <TaskPlanContextMenuSubmenu
            options={dayOptions}
            disabled={readOnly || placementPending}
            onSelect={onMoveSelection}
          />
          <TaskDueContextMenuSubmenu
            options={dueOptions}
            disabled={readOnly}
            onSelect={onSetSelectionDue}
          />
        </TaskActionsContextMenuContent>
      </ContextMenu>
    </div>
  );
}
