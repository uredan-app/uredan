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
import { requestTaskSuggestion } from "@/lib/task-ai-suggestions-client";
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
import { sharedTaskListId } from "@/lib/task-label-context";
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
  OfflineCaptureStatus,
  QuickAddPanel,
  QuickAddPopup,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SidePanel,
  LabelColorIcon,
  TaskCard,
  TaskChecklistPopover,
  TaskCompletionCelebration,
  TaskDayPicker,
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
  TrialBanner,
  buttonVariants,
  cn,
  notifications,
  type PricingPlanKey,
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
  CreditCardIcon,
  EllipsisIcon,
  FileTextIcon,
  FlagIcon,
  FolderInputIcon,
  InboxIcon,
  ListChecksIcon,
  LogOutIcon,
  Maximize2Icon,
  PlusIcon,
  SettingsIcon,
  SparklesIcon,
  TagIcon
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

import { PRICING_DIALOG_NOTIFICATION_TOASTER_ID, PricingDialog } from "./pricing-dialog";
import type { CreateTaskInput, PlannerClientProps, UpdateTaskInput } from "./planner-types";
import { PlannerSignOutDialog } from "./planner-sign-out-dialog";
import { PlannerSyncConflictDialog } from "./planner-sync-conflict-dialog";
import { PlannerSyncNotice } from "./planner-sync-notice";
import { PlannerLoadingSkeleton } from "./planner-loading-skeleton";
import { TaskInspector } from "./task-inspector";
import { TaskAdvancedProperties } from "./task-advanced-properties";
import { ThemePreferenceSync, useThemeRuntime } from "./theme-runtime";
import { WeeklyReviewStep } from "./weekly-review-step";

type TaskGroups = PlannerTaskGroups;
type PlannerMode = "tasks" | "timeline";
type TaskDragDimension = "organization" | "planning";

type PlannerRangeRequest = {
  key: string;
  controller: AbortController;
  promise: Promise<boolean>;
};

type PlannerRangePagination = {
  key: string;
  nextCursor: string | null;
  loading: boolean;
  exhaustedByUser: boolean;
};

type PlannerRangePageRequest = {
  key: string;
  cursor: string;
};

type PlannerBackgroundFocusSnapshot = {
  focus: BackgroundRefreshFocusSnapshot;
  group: string | null;
  groupElement: HTMLElement | null;
};

export function taskContextLabelGroups(
  labelOptions: readonly TaskLabelOption[],
  listId: string | null
): { globalLabels: TaskLabelOption[]; listLabels: TaskLabelOption[] } {
  return {
    globalLabels: labelOptions.filter(
      (labelOption) => !labelOption.archived && !labelOption.listId
    ),
    listLabels: listId
      ? labelOptions.filter((labelOption) => !labelOption.archived && labelOption.listId === listId)
      : []
  };
}

function minutesInTimeZone(timeZone: string, instant = new Date()): number {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(instant);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

type TaskDragData = {
  taskId: string;
  taskIds: string[];
  title: string;
  group: string;
  dimension: TaskDragDimension;
};

type TimelineDropData = {
  timelineDate: string;
  timelineStartMinutes: number;
};

type TaskOrganizationList = QuickAddListOption & {
  version: number;
};

const LOCAL_STORAGE_VERSION = 1;
const PLANNER_RECYCLE_DAYS = 7;
const PLANNER_SCROLL_EDGE_PX = 160;
// Keep this at the day-rail gap so mounted earlier columns remain outside the viewport.
const PLANNER_DATE_ALIGNMENT_INSET_PX = 12;
const PLANNER_TIMELINE_DATE_PROBE_PX = 72;
const BULK_PRIORITY_OPTIONS = [
  { value: "none", label: "No priority" },
  { value: "low", label: "Low priority" },
  { value: "medium", label: "Medium priority" },
  { value: "high", label: "High priority" }
] as const;
const PLANNER_PAN_DISTANCE_PX = 5;
const PLANNER_NOTIFICATION_IDS = [
  "planner-notice",
  "planner-local-storage-error",
  "planner-offline-capture-error",
  "planner-offline-delete-undo",
  "planner-date-loading",
  "planner-task-toggle",
  "planner-task-duplicate",
  "planner-task-placement",
  "planner-task-trash-undo",
  "planner-task-trash-undo-failure",
  "planner-checkout",
  "planner-sign-out"
] as const;
const SORTABLE_TASK_PLUGINS = [SortableKeyboardPlugin];
const TASK_DRAG_INTERACTIVE_SELECTOR =
  'a, button:not([data-task-card-details]), input, textarea, select, summary, label, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [data-no-task-drag]';
const PLANNER_SELECTION_EXCLUDED_SELECTOR =
  'a, button, input, textarea, select, summary, label, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [data-task-id]';
const PLANNER_PAN_EXCLUDED_SELECTOR =
  'a, button, input, textarea, select, summary, label, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [data-task-id], [data-planner-left-rail], [data-no-planner-pan]';
const PLANNER_TABBABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

type PlannerPanOrigin = {
  pointerId: number;
  startX: number;
  startY: number;
  startScrollLeft: number;
  panning: boolean;
};

function isVisibleTabStop(element: HTMLElement): boolean {
  if (element.tabIndex < 0 || element.closest("[inert]")) return false;
  if (element.getClientRects().length === 0) return false;
  const style = window.getComputedStyle(element);
  return style.visibility !== "hidden" && style.display !== "none";
}

function plannerKeyboardAnchorLeft(container: HTMLElement): number {
  const containerRect = container.getBoundingClientRect();
  const pinnedRail = container.querySelector<HTMLElement>("[data-planner-left-rail]");
  return pinnedRail?.getBoundingClientRect().right ?? containerRect.left;
}

function plannerGroupIsHiddenLeft(element: HTMLElement, container: HTMLElement): boolean {
  const group = element.closest<HTMLElement>("[data-task-group]");
  return Boolean(
    group && group.getBoundingClientRect().right <= plannerKeyboardAnchorLeft(container) + 1
  );
}

function leadingVisiblePlannerDay(
  container: HTMLElement,
  dates: readonly string[]
): HTMLElement | null {
  const anchorLeft = plannerKeyboardAnchorLeft(container);
  const containerRight = container.getBoundingClientRect().right;
  return (
    dates
      .map((date) => container.querySelector<HTMLElement>(`[data-task-group="${date}"]`))
      .find((day) => {
        if (!day) return false;
        const bounds = day.getBoundingClientRect();
        return bounds.left >= anchorLeft - 1 && bounds.left < containerRight - 1;
      }) ?? null
  );
}

function focusLeadingVisiblePlannerDay(container: HTMLElement, dates: readonly string[]): boolean {
  const leadingDay = leadingVisiblePlannerDay(container, dates);
  if (!leadingDay) return false;

  const target =
    Array.from(leadingDay.querySelectorAll<HTMLElement>(PLANNER_TABBABLE_SELECTOR)).find(
      isVisibleTabStop
    ) ?? leadingDay.querySelector<HTMLElement>('[data-slot="day-column"]');
  if (!target) return false;
  target.focus({ preventScroll: true });
  return true;
}

function pointerTargetsNativeScrollbar(target: Element, clientX: number, clientY: number) {
  let current: HTMLElement | null = target instanceof HTMLElement ? target : target.parentElement;

  while (current) {
    const rect = current.getBoundingClientRect();
    const verticalScrollbarWidth = current.offsetWidth - current.clientWidth;
    const horizontalScrollbarHeight = current.offsetHeight - current.clientHeight;
    if (
      (current.scrollHeight > current.clientHeight &&
        verticalScrollbarWidth > 2 &&
        clientX >= rect.right - verticalScrollbarWidth) ||
      (current.scrollWidth > current.clientWidth &&
        horizontalScrollbarHeight > 2 &&
        clientY >= rect.bottom - horizontalScrollbarHeight)
    ) {
      return true;
    }

    current = current.parentElement;
  }

  return false;
}

const leftRailCollisionDetector = createLivePointerCollisionDetector(20, {
  keyboardLeftTarget: true,
  ignoreSourceGroup: BRAINDUMP_GROUP
});
const planningInsertionCollisionDetector = createLivePointerCollisionDetector(22, {
  pointerOnly: true,
  verticalHitSlop: 6
});

function plannerRangeKey(startDate: string, days: number): string {
  return `${startDate}:${days}`;
}

function capturePlannerBackgroundFocus(): PlannerBackgroundFocusSnapshot | null {
  const activeElement = document.activeElement;
  if (!(activeElement instanceof HTMLElement)) return null;

  const taskView = activeElement.closest<HTMLElement>("[data-task-view]");
  const itemId = taskView?.dataset.taskView;
  if (!itemId) return null;
  const group = activeElement.closest<HTMLElement>("[data-task-group]");

  return {
    focus: {
      itemId,
      orderedItemIds: Array.from(
        group?.querySelectorAll<HTMLElement>("[data-task-view]") ?? []
      ).flatMap((row) => (row.dataset.taskView ? [row.dataset.taskView] : []))
    },
    group: group?.dataset.taskGroup ?? null,
    groupElement: group
  };
}

function restorePlannerBackgroundFocus(snapshot: PlannerBackgroundFocusSnapshot): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      const activeElement = document.activeElement;
      if (
        activeElement instanceof HTMLElement &&
        activeElement !== document.body &&
        activeElement !== document.documentElement &&
        document.contains(activeElement)
      ) {
        return;
      }

      const group =
        snapshot.groupElement && document.contains(snapshot.groupElement)
          ? snapshot.groupElement
          : snapshot.group
            ? Array.from(document.querySelectorAll<HTMLElement>("[data-task-group]")).find(
                (candidate) =>
                  candidate.dataset.taskGroup === snapshot.group &&
                  candidate.getClientRects().length > 0
              )
            : null;
      const taskViews = Array.from(group?.querySelectorAll<HTMLElement>("[data-task-view]") ?? []);
      const targetId = resolveBackgroundRefreshFocusTarget(
        snapshot.focus,
        taskViews.flatMap((row) => (row.dataset.taskView ? [row.dataset.taskView] : []))
      );
      const targetView = targetId
        ? taskViews.find((row) => row.dataset.taskView === targetId)
        : null;
      const taskControl = targetView?.querySelector<HTMLElement>(
        'button[aria-label^="View details"]:not([disabled]), button:not([disabled]), input:not([disabled])'
      );
      if (taskControl?.getClientRects().length) {
        taskControl.focus();
        return;
      }

      const groupComposer = snapshot.group
        ? Array.from(document.querySelectorAll<HTMLElement>("[data-task-composer]")).find(
            (composer) =>
              composer.dataset.taskComposer === snapshot.group &&
              composer.getClientRects().length > 0
          )
        : null;
      const composerInput = groupComposer?.querySelector<HTMLElement>(
        "[data-task-composer-title]:not([disabled])"
      );
      if (composerInput?.getClientRects().length) {
        composerInput.focus();
        return;
      }

      Array.from(document.querySelectorAll<HTMLElement>("[data-quick-add-trigger]:not([disabled])"))
        .find((trigger) => trigger.getClientRects().length > 0)
        ?.focus();
    });
  });
}

function formatAccessibleDate(date: string): string {
  return format(parseISO(date), "EEEE, MMMM d, yyyy");
}

function taskCardProjection(
  task: PlannerTask,
  today: string,
  list?: QuickAddListOption,
  labelsById?: ReadonlyMap<string, TaskLabelOption>,
  currentMinutes?: number
) {
  const dueState = task.dueDate
    ? task.dueDate < today
      ? ("overdue" as const)
      : task.dueDate === today
        ? ("today" as const)
        : ("upcoming" as const)
    : null;
  return {
    ...task,
    status: effectivePlannerTaskStatus(task),
    listName: list?.name ?? null,
    listIcon: list?.icon ?? null,
    listColorToken: list?.colorToken ?? null,
    labelColorTokens: task.labelIds?.map(
      (labelId) => labelsById?.get(labelId)?.colorToken ?? "stone"
    ),
    plannedStartPassed:
      !task.completed &&
      task.plannedStartMinutes != null &&
      task.plannedDate === today &&
      currentMinutes != null &&
      task.plannedStartMinutes < currentMinutes,
    dueLabel: task.dueDate ? format(parseISO(task.dueDate), "MMM d") : null,
    dueState,
    reminderLabel: task.reminder
      ? `${format(parseISO(task.reminder.localDate), "MMM d")} · ${task.reminder.localTime}`
      : null,
    reminderStatus: task.reminder?.status ?? null,
    reminderTimeZone: task.reminder?.timezone ?? null
  };
}

function dayTimeBreakdownItemProjection(
  task: PlannerTask,
  list?: QuickAddListOption,
  labelsById?: ReadonlyMap<string, TaskLabelOption>
): DayTimeBreakdownItem {
  const labels = (task.labels ?? []).map((name, index) => {
    const labelId = task.labelIds?.[index];
    const colorToken = labelId ? labelsById?.get(labelId)?.colorToken : undefined;
    return colorToken ? { name, colorToken } : { name };
  });

  return {
    ...(task.plannedMinutes === undefined ? {} : { plannedMinutes: task.plannedMinutes }),
    completed: task.completed,
    priority: task.priority,
    ...(list ? { listName: list.name } : {}),
    ...(labels.length > 0 ? { labels } : {})
  };
}

function plannedRepeatTimeBreakdownItem(preview: PlannedRepeatPreview): DayTimeBreakdownItem {
  return {
    ...(preview.plannedMinutes == null ? {} : { plannedMinutes: preview.plannedMinutes }),
    completed: false,
    priority: preview.priority,
    ...(preview.listName ? { listName: preview.listName } : {}),
    ...(preview.labels?.length ? { labels: preview.labels } : {})
  };
}

function restoreFocusAfterPendingAction(element: Element | null) {
  if (!(element instanceof HTMLElement)) return;
  window.requestAnimationFrame(() => {
    if (element.isConnected) element.focus();
  });
}

function restoreFocusAfterNotificationDismissal(element: Element | null) {
  const activeElement = document.activeElement;
  if (!(activeElement instanceof HTMLElement) || !activeElement.closest("[data-sonner-toaster]")) {
    return;
  }
  restoreFocusAfterPendingAction(element);
}

function initials(name: string | null | undefined, email: string): string {
  const source = name?.trim() || email.split("@")[0] || "N";
  return source
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

function taskGroupLabel(
  group: string,
  _dimension: TaskDragDimension = taskDragDimension(group)
): string {
  if (group === BRAINDUMP_GROUP) {
    return "Braindump";
  }
  if (isWeeklyBacklogGroup(group)) {
    const { backlogWeekStart } = placementForGroup(group);
    return `Backlog for the week of ${format(parseISO(backlogWeekStart!), "MMMM d")}`;
  }
  return format(parseISO(group), "EEEE, MMMM d, yyyy");
}

function createTaskDayOptions(dates: string[], today: string): TaskDayOption[] {
  const tomorrow = format(addDays(parseISO(today), 1), "yyyy-MM-dd");
  const weekStart = getPlannerWeekStart(dates[0] ?? today);
  const currentWeekStart = getPlannerWeekStart(today);
  const nextWeekStart = format(addDays(parseISO(currentWeekStart), 7), "yyyy-MM-dd");
  const visibleBacklog: TaskDayOption = {
    value: weeklyBacklogGroup(weekStart),
    label:
      weekStart === currentWeekStart
        ? "This week’s backlog"
        : weekStart === nextWeekStart
          ? "Next week’s backlog"
          : `${format(parseISO(weekStart), "MMM d")} backlog`
  };
  const nextWeekBacklog: TaskDayOption = {
    value: weeklyBacklogGroup(nextWeekStart),
    label: "Next week’s backlog"
  };
  const currentWeekBacklog: TaskDayOption = {
    value: weeklyBacklogGroup(currentWeekStart),
    label: "This week’s backlog"
  };
  const backlogOptions = [currentWeekBacklog, visibleBacklog, nextWeekBacklog].filter(
    (option, index, options) =>
      options.findIndex((candidate) => candidate.value === option.value) === index
  );

  return [
    { value: today, label: "Today" },
    { value: tomorrow, label: "Tomorrow" },
    ...backlogOptions,
    {
      value: null,
      label: "Remove from plan"
    }
  ];
}

function createTaskId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isEditableOrOverlayTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      "input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']"
    )
  );
}

function taskDragDimension(_group: string): TaskDragDimension {
  return "planning";
}

function taskViewId(group: string, taskId: string): string {
  return `${taskDragDimension(group)}:${group}:${taskId}`;
}

function taskDragType(dimension: TaskDragDimension): string {
  return `${dimension}-task`;
}

function acceptedTaskDragTypes(dimension: TaskDragDimension): string | string[] {
  return dimension === "planning"
    ? [taskDragType("planning"), taskDragType("organization")]
    : taskDragType("organization");
}

function taskDragData(value: unknown): TaskDragData | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<TaskDragData>;
  if (
    typeof candidate.taskId !== "string" ||
    !Array.isArray(candidate.taskIds) ||
    candidate.taskIds.length === 0 ||
    candidate.taskIds.some((taskId) => typeof taskId !== "string") ||
    !candidate.taskIds.includes(candidate.taskId) ||
    typeof candidate.title !== "string" ||
    typeof candidate.group !== "string" ||
    (candidate.dimension !== "organization" && candidate.dimension !== "planning")
  ) {
    return null;
  }
  return candidate as TaskDragData;
}

function timelineDropData(value: unknown): TimelineDropData | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<TimelineDropData>;
  if (
    typeof candidate.timelineDate !== "string" ||
    typeof candidate.timelineStartMinutes !== "number"
  ) {
    return null;
  }
  return candidate as TimelineDropData;
}

function taskDragDimensionForOperation(
  event: DragOverEvent | DragEndEvent,
  data: TaskDragData
): TaskDragDimension {
  const targetData = event.operation.target?.data;
  const targetDimension =
    targetData &&
    typeof targetData === "object" &&
    "dimension" in targetData &&
    (targetData.dimension === "organization" || targetData.dimension === "planning")
      ? targetData.dimension
      : null;

  return data.dimension === "organization" && targetDimension !== "planning"
    ? "organization"
    : "planning";
}

type InsertionTarget = {
  group: string;
  dimension: TaskDragDimension;
  insertionIndex?: number;
};

function insertionTarget(targetData: unknown): InsertionTarget | null {
  if (
    !targetData ||
    typeof targetData !== "object" ||
    !("dimension" in targetData) ||
    (targetData.dimension !== "organization" && targetData.dimension !== "planning") ||
    !("group" in targetData) ||
    typeof targetData.group !== "string"
  ) {
    return null;
  }

  const insertionIndex =
    "insertionIndex" in targetData && typeof targetData.insertionIndex === "number"
      ? targetData.insertionIndex
      : undefined;

  return {
    group: targetData.group,
    dimension: targetData.dimension,
    insertionIndex
  };
}

function dragInsertionTarget(event: DragOverEvent | DragEndEvent): InsertionTarget | null {
  return insertionTarget(event.operation.target?.data);
}

function moveTaskGroups(
  groups: TaskGroups,
  event: DragOverEvent | DragEndEvent,
  data: TaskDragData
): TaskGroups {
  const projectedInsertionTarget = dragInsertionTarget(event);
  if (
    projectedInsertionTarget &&
    (projectedInsertionTarget.group !== data.group ||
      projectedInsertionTarget.insertionIndex !== undefined)
  ) {
    const task = groups[data.group]?.find((candidate) => candidate.id === data.taskId);
    if (!task) return groups;

    return placeTaskInGroup(
      groups,
      task,
      projectedInsertionTarget.group,
      projectedInsertionTarget.insertionIndex
    );
  }

  const sourceViewId = String(event.operation.source?.id ?? taskViewId(data.group, data.taskId));
  const taskByViewId = new Map<string, PlannerTask>();
  const viewGroups = Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.map((task) => {
        const activeProjection = task.id === data.taskId && group === data.group;
        const viewId = activeProjection ? sourceViewId : taskViewId(group, task.id);
        taskByViewId.set(viewId, task);
        return { ...task, id: viewId };
      })
    ])
  ) as TaskGroups;
  const movedViews = move(viewGroups, event) as TaskGroups;

  return Object.fromEntries(
    Object.entries(movedViews).map(([group, tasks]) => [
      group,
      tasks.map((task) => taskByViewId.get(task.id) ?? task)
    ])
  );
}

export function placeTaskBlockInGroup(
  groups: TaskGroups,
  taskIds: readonly string[],
  destinationGroup: string,
  requestedIndex?: number
): TaskGroups {
  const selectedIds = new Set(taskIds);
  const orderedTasks = flattenTaskGroups(groups).filter((task) => selectedIds.has(task.id));
  if (orderedTasks.length !== selectedIds.size) return groups;

  const next = Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.filter((task) => !selectedIds.has(task.id))
    ])
  ) as TaskGroups;
  const destination = next[destinationGroup] ?? [];
  const insertionIndex = Math.max(
    0,
    Math.min(requestedIndex ?? destination.length, destination.length)
  );
  next[destinationGroup] = [
    ...destination.slice(0, insertionIndex),
    ...orderedTasks.map((task) => ({ ...task, ...placementForGroup(destinationGroup) })),
    ...destination.slice(insertionIndex)
  ];
  return next;
}

export function moveTaskGroupBlock(
  groups: TaskGroups,
  event: DragOverEvent | DragEndEvent,
  data: TaskDragData
): TaskGroups {
  if (data.taskIds.length <= 1) return moveTaskGroups(groups, event, data);
  const primaryMoved = moveTaskGroups(groups, event, data);
  const destinationGroup = findTaskGroup(primaryMoved, data.taskId, data.dimension, data.group);
  const destination = primaryMoved[destinationGroup] ?? [];
  const primaryIndex = destination.findIndex((task) => task.id === data.taskId);
  if (primaryIndex < 0) return groups;
  const selectedIds = new Set(data.taskIds);
  const selectedBeforePrimary = destination
    .slice(0, primaryIndex)
    .filter((task) => selectedIds.has(task.id)).length;
  return placeTaskBlockInGroup(
    groups,
    data.taskIds,
    destinationGroup,
    primaryIndex - selectedBeforePrimary
  );
}

function findTask(groups: TaskGroups, taskId: string): PlannerTask | undefined {
  return Object.values(groups)
    .flat()
    .find((task) => task.id === taskId);
}

function findTaskGroup(
  groups: TaskGroups,
  taskId: string,
  dimension: TaskDragDimension,
  fallback: string
): string {
  if (dimension === "organization") return BRAINDUMP_GROUP;
  return (
    Object.entries(groups).find(([, tasks]) =>
      tasks.some((candidate) => candidate.id === taskId)
    )?.[0] ?? fallback
  );
}

function addEmptyDateGroups(groups: TaskGroups, dates: string[]): TaskGroups {
  const next = { ...groups };
  if (!next[BRAINDUMP_GROUP]) next[BRAINDUMP_GROUP] = [];
  for (const weekStart of new Set(dates.map(getPlannerWeekStart))) {
    const backlogGroup = weeklyBacklogGroup(weekStart);
    if (!next[backlogGroup]) next[backlogGroup] = [];
  }
  for (const date of dates) {
    if (!next[date]) next[date] = [];
  }
  return next;
}

function addDates(current: ReadonlySet<string>, dates: string[]): ReadonlySet<string> {
  const next = new Set(current);
  let changed = false;
  for (const date of dates) {
    if (next.has(date)) continue;
    next.add(date);
    changed = true;
  }
  return changed ? next : current;
}

function removeDates(current: ReadonlySet<string>, dates: string[]): ReadonlySet<string> {
  const next = new Set(current);
  let changed = false;
  for (const date of dates) {
    changed = next.delete(date) || changed;
  }
  return changed ? next : current;
}

function toReorderLists(groups: TaskGroups, groupNames: string[]): PlannerReorderList[] {
  return Array.from(new Set(groupNames)).map((group) => {
    const placement = placementForGroup(group);
    return {
      ...placement,
      taskIds: (groups[group] ?? [])
        .filter((task) => taskGroup(task) === group)
        .map((task) => task.id)
    };
  });
}

function normalizeMovedGroups(
  groups: TaskGroups,
  dimension: TaskDragDimension = "planning"
): TaskGroups {
  return Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => {
      if (dimension === "organization" && group !== BRAINDUMP_GROUP) {
        return [group, tasks];
      }

      return [
        group,
        tasks.map((task, index) =>
          dimension === "organization"
            ? {
                ...task,
                organizationSortKey: (index + 1) * 1024
              }
            : {
                ...task,
                ...placementForGroup(group),
                sortKey: (index + 1) * 1024
              }
        )
      ];
    })
  );
}

function placeTaskInGroup(
  groups: TaskGroups,
  task: PlannerTask,
  destinationGroup: string,
  requestedIndex?: number
): TaskGroups {
  const sourceEntry = Object.entries(groups).find(([, tasks]) =>
    tasks.some((candidate) => candidate.id === task.id)
  );
  const sourceGroup = sourceEntry?.[0];
  const sourceIndex = sourceEntry?.[1].findIndex((candidate) => candidate.id === task.id) ?? -1;
  const next = Object.fromEntries(
    Object.entries(groups).map(([group, tasks]) => [
      group,
      tasks.filter((candidate) => candidate.id !== task.id)
    ])
  ) as TaskGroups;
  const destinationTasks = [...(next[destinationGroup] ?? [])];
  const adjustedRequestedIndex =
    requestedIndex !== undefined &&
    sourceGroup === destinationGroup &&
    sourceIndex >= 0 &&
    sourceIndex < requestedIndex
      ? requestedIndex - 1
      : requestedIndex;
  const insertionIndex =
    adjustedRequestedIndex === undefined
      ? destinationTasks.length
      : Math.max(0, Math.min(adjustedRequestedIndex, destinationTasks.length));

  destinationTasks.splice(insertionIndex, 0, {
    ...task,
    ...placementForGroup(destinationGroup)
  });
  next[destinationGroup] = destinationTasks;
  return normalizeMovedGroups(next);
}

function toOptimisticTaskUpdate(values: UpdateTaskInput): Partial<PlannerTask> {
  const update: Partial<PlannerTask> = {};

  if (values.title !== undefined) update.title = values.title;
  if (values.priority !== undefined) update.priority = values.priority;
  if (values.plannedDate !== undefined) update.plannedDate = values.plannedDate;
  if (values.backlogWeekStart !== undefined) {
    update.backlogWeekStart = values.backlogWeekStart;
  }
  if (values.completed !== undefined) update.completed = values.completed;
  if ("notes" in values) update.notes = values.notes ?? undefined;
  if ("plannedMinutes" in values) {
    update.plannedMinutes = values.plannedMinutes ?? undefined;
  }

  return update;
}

function toReplicaTaskPatch(values: UpdateTaskInput): PlannerReplicaPatch {
  return {
    ...(values.title !== undefined ? { title: values.title } : {}),
    ...("notes" in values ? { notes: values.notes ?? null } : {}),
    ...("plannedMinutes" in values ? { plannedMinutes: values.plannedMinutes ?? null } : {}),
    ...(values.priority !== undefined ? { priority: values.priority } : {})
  };
}

function isStoredTask(value: unknown): value is PlannerTask {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<PlannerTask>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.title === "string" &&
    typeof candidate.completed === "boolean" &&
    typeof candidate.rolloverCount === "number" &&
    typeof candidate.sortKey === "number" &&
    (candidate.plannedDate === null || typeof candidate.plannedDate === "string") &&
    (candidate.backlogWeekStart === undefined ||
      candidate.backlogWeekStart === null ||
      typeof candidate.backlogWeekStart === "string") &&
    ["none", "low", "medium", "high"].includes(candidate.priority ?? "")
  );
}

const readJson = <T,>(response: Response) =>
  readTaskSystemJson<T>(response, "The request could not be completed.");

async function fetchPlannerRange(
  startDate: string,
  days: number,
  signal?: AbortSignal,
  cursor?: string
): Promise<{ tasks: PlannerTask[]; nextCursor: string | null }> {
  const query = new URLSearchParams({
    startDate,
    days: String(days),
    limit: "100",
    activeBraindumpOnly: "1"
  });
  if (cursor) query.set("cursor", cursor);
  const page = await readJson<{ tasks: PlannerTask[]; nextCursor?: string | null }>(
    await fetch(`/api/tasks?${query}`, { signal })
  );
  return {
    tasks: page.tasks,
    nextCursor: page.nextCursor ?? null
  };
}

async function fetchCompletedBraindumpTasks(): Promise<PlannerTask[]> {
  const tasks = new Map<string, PlannerTask>();
  const seenCursors = new Set<string>();
  let cursor: string | null = null;

  do {
    const query = new URLSearchParams({ view: "completed", limit: "100" });
    if (cursor) query.set("cursor", cursor);
    const page = await readJson<{
      tasks: TaskSystemTaskPayload[];
      nextCursor: string | null;
    }>(await fetch(`/api/task-system/tasks?${query}`, { cache: "no-store" }));

    for (const task of page.tasks) {
      if (task.listId === null) {
        const plannerTask = taskSystemTaskToPlannerTask(task);
        tasks.set(plannerTask.id, plannerTask);
      }
    }

    cursor = page.nextCursor;
    if (cursor) {
      if (seenCursors.has(cursor)) {
        throw new Error("Completed Braindump pagination returned a repeated cursor.");
      }
      seenCursors.add(cursor);
    }
  } while (cursor);

  return [...tasks.values()];
}

async function postTask(input: CreateTaskInput): Promise<PlannerTask> {
  const response = await fetch("/api/task-system/tasks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mutationId: createTaskId(),
      ...input,
      listId: null,
      dueDate: input.dueDate ?? null,
      dueTime: input.dueTime ?? null
    })
  });
  const body = await readJson<{ task: TaskSystemTaskPayload }>(response);
  return taskSystemTaskToPlannerTask(body.task);
}

async function groupTasksAsChecklist(
  title: string,
  sourceTasks: PlannerTask[]
): Promise<PlannerTask> {
  const response = await fetch("/api/task-system/tasks/group-as-checklist", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      idempotencyKey: createTaskId(),
      parentTaskId: createTaskId(),
      title,
      sourceTaskIds: sourceTasks.map(({ id }) => id),
      expectedVersions: Object.fromEntries(sourceTasks.map(({ id, version }) => [id, version ?? 0]))
    })
  });
  const result = await readJson<{ parentTaskId: string }>(response);
  const parent = await readJson<{ task: TaskSystemTaskPayload }>(
    await fetch(`/api/task-system/tasks/${encodeURIComponent(result.parentTaskId)}`, {
      cache: "no-store"
    })
  );
  return taskSystemTaskToPlannerTask(parent.task);
}

async function patchTask(
  task: PlannerTask,
  command: Record<string, unknown>
): Promise<PlannerTask> {
  const response = await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mutationId: createTaskId(),
      expectedVersion: task.version ?? 0,
      ...command
    })
  });
  const payload = await readJson<{ task: TaskSystemTaskPayload }>(response);
  return taskSystemTaskToPlannerTask(payload.task);
}

async function patchTimelineStart(
  task: PlannerTask,
  plannedStartMinutes: number | null
): Promise<PlannerTask> {
  const response = await fetch("/api/task-system/planning/timeline", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mutationId: createTaskId(),
      taskId: task.id,
      expectedVersion: task.version ?? 0,
      plannedStartMinutes
    })
  });
  const payload = await readJson<{
    entry: { taskVersion: number; plannedStartMinutes: number | null };
  }>(response);
  return {
    ...task,
    version: payload.entry.taskVersion,
    plannedStartMinutes: payload.entry.plannedStartMinutes
  };
}

async function changeTaskTrashState(
  task: PlannerTask,
  action: "restore" | "trash"
): Promise<PlannerTask> {
  const response = await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mutationId: createTaskId(),
      expectedVersion: task.version ?? 0,
      action
    })
  });
  const payload = await readJson<{ task: TaskSystemTaskPayload }>(response);
  return taskSystemTaskToPlannerTask(payload.task);
}

async function reorderTaskLists(
  lists: PlannerReorderList[],
  tasks: PlannerTask[]
): Promise<PlannerTask[]> {
  const response = await fetch("/api/task-system/planning/reorder", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mutationId: createTaskId(),
      lists,
      expectedVersions: Object.fromEntries(tasks.map((task) => [task.id, task.version ?? 0]))
    })
  });
  const payload = await readJson<{ tasks: TaskSystemTaskPayload[] }>(response);
  return payload.tasks.map(taskSystemTaskToPlannerTask);
}

async function reorderTaskOrganization(tasks: PlannerTask[]): Promise<PlannerTask[]> {
  const response = await fetch("/api/task-system/organization/reorder", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mutationId: createTaskId(),
      listId: null,
      taskIds: tasks.map((task) => task.id),
      expectedVersions: Object.fromEntries(tasks.map((task) => [task.id, task.version ?? 0]))
    })
  });
  const payload = await readJson<{ tasks: TaskSystemTaskPayload[] }>(response);
  return payload.tasks.map(taskSystemTaskToPlannerTask);
}

type DropZoneProps = {
  id: string;
  controlsId?: string;
  label: string;
  dimension: TaskDragDimension;
  terminalIndex?: number;
  className?: string;
  disabled?: boolean;
  busy?: boolean;
  leftRail?: boolean;
  children: ReactNode;
};

type PlanningInsertionSlotProps = {
  group: string;
  index: number;
  disabled?: boolean;
  terminal?: boolean;
};

type TaskCardInsertionTargetsProps = {
  group: string;
  index: number;
  disabled: boolean;
};

type DuplicateChecklistPayload = {
  taskVersion: number;
  items: Array<{
    id: string;
    title: string;
    completed: boolean;
    version: number;
  }>;
};

function DropZone({
  id,
  controlsId,
  label,
  dimension,
  terminalIndex,
  className,
  disabled = false,
  busy = false,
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
      data-planner-left-rail={leftRail || undefined}
      data-planner-ambient-mask={leftRail || undefined}
      data-drop-target={isDropTarget || undefined}
      aria-busy={busy || undefined}
      className={cn(
        "rounded-xl outline-none transition-[background-color,box-shadow] data-[drop-target]:bg-muted/35 data-[drop-target]:shadow-[inset_0_0_0_1px_var(--border)] motion-reduce:transition-none",
        className
      )}
    >
      {children}
    </div>
  );
}

function PlanningInsertionSlot({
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
        "rounded-md bg-transparent transition-[margin,height,background-color] data-[drop-target]:bg-muted/50 motion-reduce:transition-none",
        terminal
          ? "-mt-5 mb-0 h-5 data-[drop-target]:mt-0 data-[drop-target]:h-20"
          : "-my-0.5 h-0 data-[drop-target]:my-0 data-[drop-target]:h-20"
      )}
    />
  );
}

function TaskCardInsertionTargets({ group, index, disabled }: TaskCardInsertionTargetsProps) {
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

type TimelineDropSlotProps = {
  date: string;
  startMinutes: number;
  incrementMinutes: 5 | 10 | 15 | 30 | 60;
  hourHeight: number;
  disabled: boolean;
};

function TimelineDropSlot({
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

function TimelineDropTargets({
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

type SortableTaskProps = {
  task: PlannerTask;
  aiSuggestionsEnabled: boolean;
  list?: QuickAddListOption;
  selectionList?: QuickAddListOption;
  today: string;
  currentMinutes: number;
  index: number;
  group: string;
  readOnly: boolean;
  deemphasized?: boolean;
  selected: boolean;
  bulkSelected: boolean;
  selectionTaskIds: readonly string[];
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
  instructionsId: string;
  onToggle: (task: PlannerTask, origin: TaskCompletionOrigin) => void;
  onEdit: (task: PlannerTask, event?: ReactMouseEvent<HTMLElement>) => void;
  onContextMenuOpen: (task: PlannerTask) => void;
  onCopySelection: (format: "markdown" | "plain") => void | Promise<void>;
  onDuplicate: (task: PlannerTask) => void | Promise<void>;
  duplicateDisabled: boolean;
  onGroupSelection: () => void;
  groupingDisabled: boolean;
  onToggleSelectionCompletion: () => void | Promise<void>;
  onMoveSelection: (destination: string | null) => void | Promise<void>;
  onAssignSelectionList: (listId: string | null) => void | Promise<void>;
  onAddSelectionLabel: (label: TaskLabelOption) => void | Promise<void>;
  onSetSelectionPriority: (priority: PlannerTask["priority"]) => void | Promise<void>;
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

function SortableTask({
  task,
  aiSuggestionsEnabled,
  list,
  selectionList,
  today,
  currentMinutes,
  index,
  group,
  readOnly,
  deemphasized = false,
  selected,
  bulkSelected,
  selectionTaskIds,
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
  instructionsId,
  onToggle,
  onEdit,
  onContextMenuOpen,
  onCopySelection,
  onDuplicate,
  duplicateDisabled,
  onGroupSelection,
  groupingDisabled,
  onToggleSelectionCompletion,
  onMoveSelection,
  onAssignSelectionList,
  onAddSelectionLabel,
  onSetSelectionPriority,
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
  const dragDisabled = readOnly || placementPending || (selected && !bulkSelected);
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
  const sortableData = useMemo<TaskDragData>(
    () => ({
      taskId: task.id,
      taskIds: bulkSelected ? [...selectionTaskIds] : [task.id],
      title: task.title,
      group,
      dimension
    }),
    [bulkSelected, dimension, group, selectionTaskIds, task.id, task.title]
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

  const projectedTask = taskCardProjection(task, today, list, labelsById, currentMinutes);
  const contextTaskCount = bulkSelected ? contextSelectionCount : 1;
  const multipleTasksSelected = contextTaskCount > 1;
  const contextList = multipleTasksSelected ? selectionList : list;
  const { globalLabels: contextGlobalLabels, listLabels: contextListLabels } =
    taskContextLabelGroups(labelOptions, contextList?.id ?? null);
  const contextLabelCount = contextGlobalLabels.length + contextListLabels.length;

  return (
    <div
      data-task-id={task.id}
      data-task-dropping={isDropping || undefined}
      className={cn(
        "relative w-full min-w-0 max-w-full",
        !dragDisabled &&
          "cursor-grab [&_button]:cursor-pointer [&_[data-task-card-details]]:cursor-grab",
        isDropping && "opacity-70"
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
                  onSuggest={
                    aiSuggestionsEnabled
                      ? async () => {
                          const result = await requestTaskSuggestion({
                            kind: "duration",
                            taskId: task.id,
                            expectedVersion: task.version ?? 0
                          });
                          if (result.kind !== "duration") throw new Error("Unexpected suggestion");
                          return result.minutes;
                        }
                      : undefined
                  }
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
              readOnly || !task.statusOptions ? undefined : (
                <TaskStatusPicker
                  taskTitle={task.title}
                  value={projectedTask.status ?? null}
                  options={task.statusOptions}
                  readOnly={inlinePropertiesDisabled}
                  offline={listLabelsOffline}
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
                  onSuggest={
                    aiSuggestionsEnabled
                      ? async () => {
                          const result = await requestTaskSuggestion({
                            kind: "labels",
                            taskId: task.id,
                            expectedVersion: task.version ?? 0
                          });
                          if (result.kind !== "labels") throw new Error("Unexpected suggestion");
                          return result.labels.map(({ id }) => id);
                        }
                      : undefined
                  }
                  onToggle={(label, isSelected) => onToggleLabel(task, label, isSelected)}
                />
              )
            }
            recurrenceControl={
              readOnly || !task.recurrenceStatus
                ? undefined
                : renderRecurrenceControl?.(inlinePropertiesDisabled)
            }
            checklistControl={
              task.checklistProgress
                ? renderChecklistControl?.(inlinePropertiesDisabled)
                : undefined
            }
            listControl={
              readOnly ? undefined : (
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
                    className="h-8 w-auto min-w-0 gap-1 border-0 bg-transparent px-2 text-muted-foreground shadow-none hover:bg-accent"
                  >
                    <TaskListIcon icon={list?.icon} colorToken={list?.colorToken} />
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
                    {listOptions.map((list) => (
                      <SelectItem key={list.id} value={list.id}>
                        <span className="flex items-center gap-2">
                          <TaskListIcon icon={list.icon} colorToken={list.colorToken} />
                          {list.name}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )
            }
            planningControl={
              readOnly ? undefined : (
                <TaskDayPicker
                  value={taskGroup(task) === BRAINDUMP_GROUP ? null : taskGroup(task)}
                  options={dayOptions}
                  trigger="icon"
                  triggerIcon={<EllipsisIcon aria-hidden="true" />}
                  triggerLabel={`More actions for ${task.title}. Change planned date`}
                  title="Plan task"
                  disabled={inlinePropertiesDisabled || placementPending}
                  className="md:hidden"
                  onSelect={(destination) => onMove(task, destination)}
                />
              )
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
        <ContextMenuContent
          aria-label={`Actions for ${multipleTasksSelected ? `${contextTaskCount} selected tasks` : task.title}`}
        >
          <ContextMenuLabel className="max-w-72 truncate">
            {multipleTasksSelected ? `${contextTaskCount} tasks selected` : task.title}
          </ContextMenuLabel>
          {!multipleTasksSelected ? (
            <>
              <ContextMenuItem icon={<FileTextIcon />} onClick={() => onEdit(task)}>
                Open details
              </ContextMenuItem>
              <ContextMenuItem
                icon={<CopyPlusIcon />}
                disabled={duplicateDisabled}
                onClick={() => void onDuplicate(task)}
              >
                Duplicate task
                <ContextMenuShortcut keys={["shift", "D"]} />
              </ContextMenuItem>
            </>
          ) : null}
          {multipleTasksSelected ? (
            <ContextMenuItem
              icon={<ListChecksIcon />}
              disabled={groupingDisabled}
              onClick={onGroupSelection}
            >
              Group as checklist
            </ContextMenuItem>
          ) : null}
          <ContextMenuItem
            icon={<CheckIcon />}
            disabled={readOnly}
            onClick={() => void onToggleSelectionCompletion()}
          >
            {contextSelectionAllCompleted ? "Reopen" : "Mark complete"}
            <ContextMenuShortcut keys={["E"]} />
          </ContextMenuItem>
          <ContextMenuItem icon={<CopyIcon />} onClick={() => void onCopySelection("markdown")}>
            Copy as Markdown
            <ContextMenuShortcut keys={["mod", "C"]} />
          </ContextMenuItem>
          <ContextMenuItem icon={<CopyIcon />} onClick={() => void onCopySelection("plain")}>
            Copy as plain text
          </ContextMenuItem>
          <ContextMenuSeparator />
          <>
            <ContextMenuLabel>Properties</ContextMenuLabel>
            <ContextMenuSub>
              <ContextMenuSubTrigger icon={<FolderInputIcon />} disabled={readOnly}>
                List
              </ContextMenuSubTrigger>
              <ContextMenuSubContent aria-label="Assign List">
                <ContextMenuItem
                  icon={<TaskListIcon variant="none" />}
                  disabled={readOnly}
                  onClick={() => void onAssignSelectionList(null)}
                >
                  No list
                </ContextMenuItem>
                {listOptions.map((listOption) => (
                  <ContextMenuItem
                    key={listOption.id}
                    icon={
                      <TaskListIcon icon={listOption.icon} colorToken={listOption.colorToken} />
                    }
                    disabled={readOnly}
                    onClick={() => void onAssignSelectionList(listOption.id)}
                  >
                    {listOption.name}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSub>
              <ContextMenuSubTrigger
                icon={<TagIcon />}
                disabled={readOnly || labelsLoading || labelsOffline || contextLabelCount === 0}
              >
                Label
              </ContextMenuSubTrigger>
              <ContextMenuSubContent aria-label="Add label">
                {contextGlobalLabels.length > 0 ? (
                  <ContextMenuLabel>Global labels</ContextMenuLabel>
                ) : null}
                {contextGlobalLabels.map((labelOption) => (
                  <ContextMenuItem
                    key={labelOption.id}
                    icon={<LabelColorIcon colorToken={labelOption.colorToken ?? "stone"} />}
                    disabled={readOnly || labelsLoading || labelsOffline}
                    onClick={() => void onAddSelectionLabel(labelOption)}
                  >
                    {labelOption.name}
                  </ContextMenuItem>
                ))}
                {contextGlobalLabels.length > 0 && contextListLabels.length > 0 ? (
                  <ContextMenuSeparator />
                ) : null}
                {contextListLabels.length > 0 ? (
                  <ContextMenuLabel>{contextList?.name} labels</ContextMenuLabel>
                ) : null}
                {contextListLabels.map((labelOption) => (
                  <ContextMenuItem
                    key={labelOption.id}
                    icon={<LabelColorIcon colorToken={labelOption.colorToken ?? "stone"} />}
                    disabled={readOnly || labelsLoading || labelsOffline || listLabelsOffline}
                    onClick={() => void onAddSelectionLabel(labelOption)}
                  >
                    {labelOption.name}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSub>
              <ContextMenuSubTrigger icon={<FlagIcon />} disabled={readOnly}>
                Priority
              </ContextMenuSubTrigger>
              <ContextMenuSubContent aria-label="Set priority">
                {BULK_PRIORITY_OPTIONS.map((priorityOption) => (
                  <ContextMenuItem
                    key={priorityOption.value}
                    icon={<TaskPriorityIndicator priority={priorityOption.value} decorative />}
                    disabled={readOnly}
                    onClick={() => void onSetSelectionPriority(priorityOption.value)}
                  >
                    {priorityOption.label}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            {!multipleTasksSelected ? (
              <TaskStatusContextMenu
                value={projectedTask.status ?? null}
                options={task.statusOptions ?? []}
                disabled={readOnly || listLabelsOffline}
                onSelect={(status) => onSetStatus(task, status)}
              />
            ) : null}
            <ContextMenuSub>
              <ContextMenuSubTrigger
                icon={<CalendarDaysIcon />}
                disabled={readOnly || placementPending}
              >
                Plan
              </ContextMenuSubTrigger>
              <ContextMenuSubContent aria-label="Set planned date">
                {dayOptions.map((option) => (
                  <ContextMenuItem
                    key={option.value ?? "none"}
                    icon={option.value === null ? <CalendarMinusIcon /> : <CalendarDaysIcon />}
                    disabled={readOnly || placementPending}
                    onClick={() => void onMoveSelection(option.value)}
                  >
                    {option.label}
                    {option.label === "Tomorrow" ? <ContextMenuShortcut keys={["T"]} /> : null}
                    {option.label === "Next week’s backlog" ? (
                      <ContextMenuShortcut keys={["B"]} />
                    ) : null}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSub>
              <ContextMenuSubTrigger icon={<CalendarClockIcon />} disabled={readOnly}>
                Due date
              </ContextMenuSubTrigger>
              <ContextMenuSubContent aria-label="Set due date">
                {dueOptions.map((option) => (
                  <ContextMenuItem
                    key={option.value ?? "none"}
                    icon={option.value === null ? <CalendarMinusIcon /> : <CalendarClockIcon />}
                    disabled={readOnly}
                    onClick={() => void onSetSelectionDue(option.value)}
                  >
                    {option.label}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
          </>
        </ContextMenuContent>
      </ContextMenu>
      {isDragging ? (
        <div
          aria-hidden="true"
          data-task-drag-source-ghost
          className="pointer-events-none absolute inset-0 z-10 opacity-40"
        >
          <TaskCard
            task={projectedTask}
            showPlannedStart
            deemphasized={deemphasized}
            readOnly
            className="border-dashed border-border-strong"
          />
        </div>
      ) : null}
    </div>
  );
}

export function PlannerClient({
  initialTasks,
  aiTaskSuggestionsEnabled = false,
  calendarEventsEnabled = false,
  initialNextCursor = null,
  initialStartDate,
  initialToday,
  initialSelectedDate,
  initialWeeklyReview = null,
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
  billingMode = "mock",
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
    setBraindumpCount,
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
  const [selectedDate, setSelectedDate] = useState(() => {
    if (initialSelectedDate && initialDates.includes(initialSelectedDate)) {
      return initialSelectedDate;
    }
    return initialDates.includes(initialToday) ? initialToday : initialWeekStart;
  });
  const selectedDateRef = useRef(selectedDate);
  const [showWeeklyBacklog, setShowWeeklyBacklog] = useState(false);
  const [expandedDesktopBacklogWeeks, setExpandedDesktopBacklogWeeks] = useState<Set<string>>(
    () => new Set()
  );
  const [plannerMode, setPlannerMode] = useState<PlannerMode>("tasks");
  const [timelinePanelOpen, setTimelinePanelOpen] = useState(false);
  const [workingHours, setWorkingHours] = useState({ startMinutes: 540, endMinutes: 1020 });
  const [planningIncrementMinutes, setPlanningIncrementMinutes] = useState<5 | 10 | 15 | 30 | 60>(
    5
  );
  const [workingHoursLoaded, setWorkingHoursLoaded] = useState(mode !== "live");
  const [timelinePendingTaskIds, setTimelinePendingTaskIds] = useState<Set<string>>(new Set());
  const [calendarEventsByDate, setCalendarEventsByDate] = useState<
    Record<string, DayTimelineEvent[]>
  >({});
  const [calendarEventsStatusByDate, setCalendarEventsStatusByDate] = useState<
    Record<string, "idle" | "loading" | "ready" | "error">
  >({});
  const [calendarEventPendingIds, setCalendarEventPendingIds] = useState<Set<string>>(
    () => new Set()
  );
  const calendarEventsInitializedDatesRef = useRef(new Set<string>());
  const [calendarEventsRefreshVersion, setCalendarEventsRefreshVersion] = useState(0);
  const dates = useMemo(() => getPlannerDates(startDate, PLANNER_WINDOW_DAYS), [startDate]);
  const mobileDates = useMemo(() => getPlannerWeekDates(selectedDate), [selectedDate]);
  const visibleRangeKey = plannerRangeKey(startDate, PLANNER_WINDOW_DAYS);
  const backlogGroup = weeklyBacklogGroup(startDate);
  const dateKey = dates.join(",");
  const dateLabels = useMemo(
    () => Object.fromEntries(dates.map((date) => [date, formatAccessibleDate(date)])),
    [dates]
  );
  const [mutationState, setMutationStateValue] = useState<PlannerMutationState>(() =>
    createPlannerMutationState(initialTasks, initialDates)
  );
  const mutationStateRef = useRef(mutationState);
  const materializedGroups = useMemo(
    () => materializePlannerMutations(mutationState),
    [mutationState]
  );
  const [dragGroups, setDragGroupsValue] = useState<TaskGroups | null>(null);
  const [keyboardDragActive, setKeyboardDragActive] = useState(false);
  const dragGroupsRef = useRef<TaskGroups | null>(null);
  const groups = dragGroups ?? materializedGroups;
  const groupsRef = useRef(groups);
  const dragSnapshotRef = useRef<TaskGroups | null>(null);
  const mutationCounterRef = useRef(0);
  const mutationRevisionRef = useRef(0);
  const rangeRequestRef = useRef(0);
  const plannerRangeRequestRef = useRef<PlannerRangeRequest | null>(null);
  const loadMorePlannerRangeRef = useRef<PlannerRangePageRequest | null>(null);
  const visibleRangeKeyRef = useRef(visibleRangeKey);
  const rangePaginationKeyRef = useRef(plannerRangeKey(initialWeekStart, PLANNER_WINDOW_DAYS));
  const loadMoreStatusRef = useRef<HTMLParagraphElement>(null);
  const [rangePagination, setRangePagination] = useState<PlannerRangePagination>(() => ({
    key: plannerRangeKey(initialWeekStart, PLANNER_WINDOW_DAYS),
    nextCursor: initialNextCursor,
    loading: false,
    exhaustedByUser: false
  }));
  const requestPlannerRevalidationRef = useRef<() => void>(() => undefined);
  const loadedDatesRef = useRef(new Set(initialDates));
  const [loadedDates, setLoadedDates] = useState<ReadonlySet<string>>(() => new Set(initialDates));
  const [loadingDates, setLoadingDates] = useState<ReadonlySet<string>>(() => new Set());
  const [failedDates, setFailedDates] = useState<ReadonlySet<string>>(() => new Set());
  const resolvedTaskIdsRef = useRef(new Map<string, string>());
  const [resolvedTaskIds, setResolvedTaskIds] = useState<ReadonlyMap<string, string>>(
    () => new Map()
  );
  const enqueueMutationRef = useRef(createPlannerMutationQueue());
  const quickAddTriggerRef = useRef<HTMLButtonElement>(null);
  const [weeklyReviewOpen, setWeeklyReviewOpen] = useState(initialWeeklyReview !== null);
  const [weeklyReviewSaving, setWeeklyReviewSaving] = useState(false);
  const [weeklyReviewCompletionError, setWeeklyReviewCompletionError] = useState<string | null>(
    null
  );
  const inspectedTaskRef = useRef<PlannerTask | null>(null);
  const inspectedTaskFocusTargetRef = useRef<"card" | "timeline">("card");
  const [inspectedTask, setInspectedTaskValue] = useState<PlannerTask | null>(null);
  const [inspectedTaskViewGroup, setInspectedTaskViewGroup] = useState<string | null>(null);
  const desktopFinePointer = useDesktopFinePointer();
  const plannerSelectionScopeRef = useRef<HTMLDivElement>(null);
  const selectionAnchorRef = useRef<string | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(() => new Set());
  const [groupingTasks, setGroupingTasks] = useState<PlannerTask[]>([]);
  const [groupingDialogOpen, setGroupingDialogOpen] = useState(false);
  const [groupingSaving, setGroupingSaving] = useState(false);
  const [groupingError, setGroupingError] = useState<string | null>(null);
  const [isNarrowViewport, setIsNarrowViewport] = useState(false);
  const [deletingTask, setDeletingTask] = useState(false);
  const placementPendingRef = useRef(false);
  const [placementPending, setPlacementPending] = useState(false);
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
  const [pricingOpen, setPricingOpen] = useState(false);
  const pricingOpenRef = useRef(false);
  const [loadingPlan, setLoadingPlan] = useState<PricingPlanKey | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragAnnouncement, setDragAnnouncement] = useState("");
  const [actionAnnouncement, setActionAnnouncement] = useState("");
  const [storageReady, setStorageReady] = useState(!usesReplica && mode !== "mock");
  const [replicaStartupReady, setReplicaStartupReady] = useState(!usesReplica);
  const [localRestoreError, setLocalRestoreError] = useState<string | null>(null);
  const [localSaveError, setLocalSaveError] = useState<string | null>(null);
  const replicaRef = useRef<PlannerReplica | null>(null);
  const replicaInitializedRef = useRef(false);
  const signOutInProgressRef = useRef(false);
  const plannerNotificationsActiveRef = useRef(true);
  const [replicaSnapshot, setReplicaSnapshot] = useState<PlannerReplicaSnapshot | null>(null);
  const [replicaAccessExpired, setReplicaAccessExpired] = useState(false);
  const [offlineLeaseExpired, setOfflineLeaseExpired] = useState(false);
  const [syncReviewOpen, setSyncReviewOpen] = useState(false);
  const [signOutRecoveryOpen, setSignOutRecoveryOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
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
  const timelinePanelToggleRef = useRef<HTMLButtonElement>(null);
  const planDoneButtonRef = useRef<HTMLButtonElement>(null);
  const [completedBraindumpStatus, setCompletedBraindumpStatus] =
    useState<BraindumpCompletedStatus>(() =>
      mode === "mock" || offlineRestore ? "loaded" : "idle"
    );
  const completedBraindumpLoadRef = useRef<Promise<void> | null>(null);
  const scrollTargetDateRef = useRef<string | null>(initialToday);
  const scrollRecycleRef = useRef<{ left: number } | null>(null);
  const scrollRecycleLockedRef = useRef(false);

  const alignPlannerDate = useCallback((date: string) => {
    const container = plannerScrollRef.current;
    const target = container?.querySelector<HTMLElement>(`[data-task-group="${date}"]`);
    if (!container || !target) return;

    const containerRect = container.getBoundingClientRect();
    const pinnedRail = container.querySelector<HTMLElement>("[data-planner-left-rail]");
    const railRect = pinnedRail?.getBoundingClientRect();
    const anchorLeft = (railRect?.right ?? containerRect.left) + PLANNER_DATE_ALIGNMENT_INSET_PX;
    container.scrollLeft += target.getBoundingClientRect().left - anchorLeft;
    plannerScrollLeftRef.current = container.scrollLeft;
  }, []);

  const syncTimelinePanelDateToScroll = useCallback(() => {
    const container = plannerScrollRef.current;
    if (!container) return null;

    const containerRect = container.getBoundingClientRect();
    const pinnedRail = container.querySelector<HTMLElement>("[data-planner-left-rail]");
    const railRect = pinnedRail?.getBoundingClientRect();
    const anchorLeft = railRect ? railRect.right + 12 : containerRect.left;
    const probeLeft = Math.min(
      containerRect.right - 1,
      anchorLeft + PLANNER_TIMELINE_DATE_PROBE_PX
    );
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
  const replicaReadOnly = replicaSnapshot?.entitlement?.canWrite === false;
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
  const persistenceIdentity = persistenceKey ?? user.id ?? user.email;
  const localStorageKey = `uredan:planner:v${LOCAL_STORAGE_VERSION}:${persistenceIdentity}`;
  const legacyLocalStorageKey = `nunc:planner:v${LOCAL_STORAGE_VERSION}:${persistenceIdentity}`;
  const replicaOwnerId = user.id ?? persistenceKey ?? user.email;
  const replicaBootstrap = useMemo(
    () => ({
      schemaVersion: 1 as const,
      user: {
        id: replicaOwnerId,
        name: user.name ?? null,
        email: user.email,
        avatarUrl: user.avatarUrl ?? null,
        timeZone: user.timeZone
      },
      billingMode,
      mode,
      offlineAccessEndsAt
    }),
    [
      billingMode,
      mode,
      offlineAccessEndsAt,
      replicaOwnerId,
      user.avatarUrl,
      user.email,
      user.name,
      user.timeZone
    ]
  );
  const quickAddReplica = useMemo(
    () =>
      createPlannerReplica({
        ownerId: replicaOwnerId,
        mode,
        initialTasks,
        entitlement,
        bootstrap: replicaBootstrap,
        syncScopeToken,
        online: offlineRestore ? () => false : undefined
      }),
    [
      entitlement,
      initialTasks,
      mode,
      offlineRestore,
      replicaBootstrap,
      replicaOwnerId,
      syncScopeToken
    ]
  );
  const taskDayOptions = useMemo(() => createTaskDayOptions(dates, today), [dates, today]);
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
      const resolved: PlannerMutationState = {
        ...mutationStateRef.current,
        authoritative: applyPlannerChange(mutationStateRef.current.authoritative, {
          kind: "create",
          task
        })
      };
      mutationStateRef.current = resolved;
      if (!dragGroupsRef.current) {
        groupsRef.current = materializePlannerMutations(resolved);
      }
      setMutationStateValue(resolved);
      setActionAnnouncement(`Synced ${task.title} from this device.`);
    },
    [setActionAnnouncement, setMutationStateValue]
  );
  const offlineQuickAdd = useOfflineQuickAdd({
    replica: quickAddReplica,
    authenticatedOnlineBefore: offlineCaptureEnabled,
    canWrite: offlineCaptureEnabled && entitlement.canWrite,
    onSyncedTask: mergeSyncedOfflineTask
  });
  const quickAddOffline = (mode === "live" || offlineCaptureEnabled) && !offlineQuickAdd.online;
  const quickAddReadOnly = readOnly || (quickAddOffline && !offlineCaptureEnabled);
  const offlineCaptureError = offlineCaptureEnabled
    ? (offlineQuickAdd.storageError ?? offlineQuickAdd.lastError)
    : null;
  const taskCreationDrafts = useTaskCreationDrafts({
    ownerId: replicaOwnerId,
    sessionBinding: syncScopeToken ?? null,
    enabled: storageReady
  });

  useEffect(() => () => quickAddReplica.close(), [quickAddReplica]);

  const setInspectedTask = useCallback(
    (task: PlannerTask | null) => {
      inspectedTaskRef.current = task;
      if (!task) setInspectedTaskViewGroup(null);
      setInspectedTaskValue(task);
    },
    [setInspectedTaskValue, setInspectedTaskViewGroup]
  );

  const focusInspectorClose = useCallback(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.querySelector<HTMLButtonElement>("[data-task-inspector-close]")?.focus();
      });
    });
  }, []);

  const showPlannerNotification = useCallback((show: () => void) => {
    if (plannerNotificationsActiveRef.current) show();
  }, []);

  useEffect(() => {
    plannerNotificationsActiveRef.current = true;
    return () => {
      plannerNotificationsActiveRef.current = false;
      for (const id of PLANNER_NOTIFICATION_IDS) notifications.dismiss(id);
    };
  }, []);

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

  useLayoutEffect(() => {
    if (!replicaStartupReady) return;
    if (window.matchMedia("(max-width: 767px)").matches) return;
    const container = plannerScrollRef.current;
    if (!container) return;

    const recycle = scrollRecycleRef.current;
    if (recycle) {
      scrollRecycleRef.current = null;
      const previousLeft = container.scrollLeft;
      container.scrollLeft = Math.max(0, recycle.left);
      const panOrigin = plannerPanOriginRef.current;
      if (panOrigin?.panning) {
        panOrigin.startScrollLeft += container.scrollLeft - previousLeft;
      }
      plannerScrollLeftRef.current = container.scrollLeft;
    } else {
      const targetDate = scrollTargetDateRef.current;
      if (targetDate) {
        scrollTargetDateRef.current = null;
        alignPlannerDate(targetDate);
      }
    }

    requestAnimationFrame(() => {
      scrollRecycleLockedRef.current = false;
    });
  }, [alignPlannerDate, dateKey, replicaStartupReady]);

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
    visibleRangeKeyRef.current = visibleRangeKey;
    rangePaginationKeyRef.current = rangePagination.key;
  }, [rangePagination.key, visibleRangeKey]);

  useEffect(() => {
    if (mode !== "live" || offlineRestore) return;
    const controller = new AbortController();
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
            version: number;
            archivedAt?: string | null;
          }>;
        }>(response)
      )
      .then(({ lists }) =>
        setQuickAddLists(
          lists
            .filter((list) => !list.archivedAt)
            .map((list) => ({
              id: list.id,
              name: list.name,
              icon: list.icon,
              colorToken: list.colorToken,
              version: list.version
            }))
        )
      )
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setNotice("Lists could not be loaded for Quick Add. Default capture is still available.");
      });
    return () => controller.abort();
  }, [mode, offlineRestore]);

  useEffect(() => {
    void labelRefreshRevision;
    if (mode !== "live" || offlineRestore) return;
    if (quickAddLists.length === 0) {
      setListScopedLabels([]);
      return;
    }
    const controller = new AbortController();
    void Promise.all(
      quickAddLists.map((list) =>
        fetch(`/api/task-system/lists/${encodeURIComponent(list.id)}/labels?archived=false`, {
          cache: "no-store",
          signal: controller.signal
        }).then((response) =>
          readJson<{ labels: Array<TaskLabelOption & { archived: boolean }> }>(response)
        )
      )
    )
      .then((payloads) => {
        if (!controller.signal.aborted) {
          setListScopedLabels(
            payloads.flatMap(({ labels }) => labels.filter((label) => !label.archived))
          );
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setNotice("List labels could not be loaded. Global labels remain available.");
      });
    return () => controller.abort();
  }, [labelRefreshRevision, mode, offlineRestore, quickAddLists]);

  useEffect(() => {
    void labelRefreshRevision;
    if (mode !== "live" || offlineRestore) return;
    const controller = new AbortController();
    void fetch("/api/task-system/labels?archived=false", {
      cache: "no-store",
      signal: controller.signal
    })
      .then((response) =>
        readJson<{
          labels: Array<TaskLabelOption & { archived: boolean }>;
        }>(response)
      )
      .then(({ labels }) => setQuickAddLabels(labels.filter((label) => !label.archived)))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setNotice(
          "Labels could not be loaded. Task label actions are unavailable; capture still works."
        );
      })
      .finally(() => setQuickAddLabelsLoading(false));
    return () => controller.abort();
  }, [labelRefreshRevision, mode, offlineRestore]);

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
        const leadingTarget = leadingDay
          ? (Array.from(leadingDay.querySelectorAll<HTMLElement>(PLANNER_TABBABLE_SELECTOR)).find(
              isVisibleTabStop
            ) ?? leadingDay.querySelector<HTMLElement>('[data-slot="day-column"]'))
          : null;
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

  useEffect(() => {
    function onTaskShortcut(event: KeyboardEvent) {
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
      const task = flattenTaskGroups(groupsRef.current).find(
        (candidate) => candidate.id === taskId
      );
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

      if (placementControlsDisabled) {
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
      if (quickAddOffline) {
        setActionAnnouncement("Duplicate is unavailable while offline.");
        return;
      }
      void duplicateTask(task);
    }

    document.addEventListener("keydown", onTaskShortcut);
    return () => document.removeEventListener("keydown", onTaskShortcut);
  });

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

  const setMutationState = useCallback(
    (next: PlannerMutationState | ((current: PlannerMutationState) => PlannerMutationState)) => {
      const resolved = typeof next === "function" ? next(mutationStateRef.current) : next;
      mutationStateRef.current = resolved;
      if (!dragGroupsRef.current) {
        groupsRef.current = materializePlannerMutations(resolved);
      }
      setMutationStateValue(resolved);
    },
    [setMutationStateValue]
  );

  const setDragGroups = useCallback(
    (next: TaskGroups | null | ((current: TaskGroups) => TaskGroups)) => {
      const current = dragGroupsRef.current ?? groupsRef.current;
      const resolved = typeof next === "function" ? next(current) : next;
      dragGroupsRef.current = resolved;
      groupsRef.current = resolved ?? materializePlannerMutations(mutationStateRef.current);
      setDragGroupsValue(resolved);
    },
    [setDragGroupsValue]
  );

  const beginMutation = useCallback(
    (change: PlannerOptimisticChange, keys: string[]): number => {
      const id = ++mutationCounterRef.current;
      mutationRevisionRef.current += 1;
      setMutationState((current) =>
        beginPlannerMutation(current, { id, keys: Array.from(new Set(keys)), change })
      );
      return id;
    },
    [setMutationState]
  );

  const confirmMutation = useCallback(
    (id: number, tasks: PlannerTask[] = []) => {
      mutationRevisionRef.current += 1;
      setMutationState((current) => confirmPlannerMutation(current, id, tasks));
    },
    [setMutationState]
  );

  const failMutation = useCallback(
    (id: number) => {
      mutationRevisionRef.current += 1;
      setMutationState((current) => failPlannerMutation(current, id));
    },
    [setMutationState]
  );

  function reconcileTaskSystemConflict(
    error: unknown,
    options: { draftPreserved?: boolean; contextual?: boolean } = {}
  ): string | null {
    if (previewMutationFailures || !isTaskSystemConflict(error)) return null;

    const currentPayload = taskSystemConflictTask<TaskSystemTaskPayload>(error);
    if (currentPayload) {
      const currentTask = taskSystemTaskToPlannerTask({ ...currentPayload });
      mutationRevisionRef.current += 1;
      setMutationState((current) => ({
        ...current,
        authoritative: applyPlannerChange(current.authoritative, {
          kind: "create",
          task: currentTask
        })
      }));
    }
    requestPlannerRevalidationRef.current();

    const message =
      taskSystemConflictMessage(error, { draftPreserved: options.draftPreserved }) ??
      "This item changed elsewhere. Review the latest version and try again.";
    if (!options.contextual) {
      setNotice(message);
      setActionAnnouncement(message);
    }
    return message;
  }

  const resolveTaskId = useCallback(
    (taskId: string): string => resolvePlannerTaskId(taskId, resolvedTaskIdsRef.current),
    []
  );

  const markDatesLoading = useCallback(
    (nextDates: string[]) => {
      setLoadingDates((current) => addDates(current, nextDates));
      setFailedDates((current) => removeDates(current, nextDates));
    },
    [setFailedDates, setLoadingDates]
  );

  const markDatesLoaded = useCallback(
    (nextDates: string[]) => {
      for (const date of nextDates) loadedDatesRef.current.add(date);
      setLoadedDates((current) => addDates(current, nextDates));
      setLoadingDates((current) => removeDates(current, nextDates));
      setFailedDates((current) => removeDates(current, nextDates));
    },
    [setFailedDates, setLoadedDates, setLoadingDates]
  );

  const markDatesFailed = useCallback(
    (nextDates: string[]) => {
      const unloadedDates = nextDates.filter((date) => !loadedDatesRef.current.has(date));
      setLoadingDates((current) => removeDates(current, nextDates));
      setFailedDates((current) => addDates(current, unloadedDates));
    },
    [setFailedDates, setLoadingDates]
  );

  const syncReplica = useCallback(async (): Promise<boolean> => {
    const replica = replicaRef.current;
    if (!replica) return false;
    try {
      await replica.sync();
      return true;
    } catch {
      // The replica publishes a durable error state. Keeping this rejection
      // local prevents connectivity failures from becoming unhandled promises.
      return false;
    }
  }, []);

  useEffect(() => {
    if (!usesReplica) return;

    let cancelled = false;
    const replica = createPlannerReplica({
      ownerId: replicaOwnerId,
      mode,
      initialTasks,
      entitlement,
      bootstrap: replicaBootstrap,
      syncScopeToken,
      online: offlineRestore ? () => false : undefined
    });
    replicaRef.current = replica;
    replicaInitializedRef.current = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setStorageReady(false);
        setReplicaStartupReady(false);
      }
    });

    const applySnapshot = () => {
      if (cancelled) return;
      const snapshot = replica.getSnapshot();
      setReplicaSnapshot(snapshot);
      if (!snapshot.initialized) {
        if (replicaInitializedRef.current) {
          setStorageReady(false);
          setMutationState(createPlannerMutationState([], initialDates));
          if (!signOutInProgressRef.current) window.location.replace("/sign-in");
        }
        return;
      }

      replicaInitializedRef.current = true;
      setStorageReady(true);
      setMutationState((current) => {
        const currentTasks = new Map(
          flattenTaskGroups(current.authoritative).map((task) => [task.id, task])
        );
        const tasks = snapshot.tasks.map((task) =>
          mergePlannerReplicaSnapshotTask(task, currentTasks.get(task.id))
        );
        return {
          ...current,
          authoritative: createPlannerMutationState(
            tasks,
            Object.keys(current.authoritative).filter(
              (group) => group !== BRAINDUMP_GROUP && !isWeeklyBacklogGroup(group)
            )
          ).authoritative
        };
      });
    };
    const unsubscribe = replica.subscribe(applySnapshot);
    const unsubscribeCalendarEventPurges = replica.subscribeCalendarEventPurges(() => {
      if (cancelled) return;
      calendarEventsInitializedDatesRef.current.clear();
      setCalendarEventsByDate({});
      setCalendarEventsStatusByDate({});
    });
    const requestSync = () => {
      if (replicaInitializedRef.current) void syncReplica();
    };
    const requestVisibleSync = () => {
      if (document.visibilityState === "visible") requestSync();
    };

    void replica
      .initialize()
      .then(() => {
        if (!cancelled) setReplicaStartupReady(true);
      })
      .catch(() => {
        applySnapshot();
        if (!cancelled) setReplicaStartupReady(true);
      });

    if (!offlineRestore) {
      window.addEventListener("online", requestSync);
      window.addEventListener("offline", requestSync);
      window.addEventListener("focus", requestSync);
      document.addEventListener("visibilitychange", requestVisibleSync);
    }
    const intervalId = offlineRestore ? null : window.setInterval(requestVisibleSync, 30_000);

    return () => {
      cancelled = true;
      unsubscribe();
      unsubscribeCalendarEventPurges();
      if (!offlineRestore) {
        window.removeEventListener("online", requestSync);
        window.removeEventListener("offline", requestSync);
        window.removeEventListener("focus", requestSync);
        document.removeEventListener("visibilitychange", requestVisibleSync);
      }
      if (intervalId !== null) window.clearInterval(intervalId);
      if (replicaRef.current === replica) replicaRef.current = null;
      replica.close();
    };
  }, [
    entitlement,
    initialDates,
    initialTasks,
    mode,
    offlineRestore,
    replicaBootstrap,
    replicaOwnerId,
    syncScopeToken,
    setMutationState,
    syncReplica,
    usesReplica
  ]);

  useEffect(() => {
    if (!usesReplica || !replicaStartupReady || offlineRestore) return;
    void syncReplica();
  }, [offlineRestore, replicaStartupReady, syncReplica, usesReplica]);

  useEffect(() => {
    if (!offlineRestore) return;
    const validateSession = () => window.location.assign("/planner");
    window.addEventListener("online", validateSession);
    return () => window.removeEventListener("online", validateSession);
  }, [offlineRestore]);

  useEffect(() => {
    if (!offlineRestore) return;
    let timeoutId = 0;
    const enforceLease = () => {
      const remaining = new Date(offlineAccessEndsAt).getTime() - Date.now();
      if (remaining <= 0) {
        setOfflineLeaseExpired(true);
        window.location.replace("/offline");
        return;
      }
      setOfflineLeaseExpired(false);
      timeoutId = window.setTimeout(enforceLease, Math.min(remaining + 50, 2_147_000_000));
    };
    enforceLease();
    return () => window.clearTimeout(timeoutId);
  }, [offlineAccessEndsAt, offlineRestore]);

  useEffect(() => {
    const writeEndsAt = replicaSnapshot?.entitlement?.writeEndsAt;
    if (!writeEndsAt || replicaSnapshot?.entitlement?.canWrite === false) {
      queueMicrotask(() => setReplicaAccessExpired(false));
      return;
    }

    let timeoutId = 0;
    const update = () => {
      const remaining = new Date(writeEndsAt).getTime() - Date.now();
      if (remaining <= 0) {
        setReplicaAccessExpired(true);
        return;
      }
      setReplicaAccessExpired(false);
      timeoutId = window.setTimeout(update, Math.min(remaining + 50, 2_147_000_000));
    };
    update();
    return () => window.clearTimeout(timeoutId);
  }, [replicaSnapshot?.entitlement?.canWrite, replicaSnapshot?.entitlement?.writeEndsAt]);

  useEffect(() => {
    setMutationState((current) => ({
      ...current,
      authoritative: addEmptyDateGroups(current.authoritative, dates)
    }));
  }, [dateKey, dates, setMutationState]);

  useEffect(() => {
    if (!usesLocalPersistence) return;

    let cancelled = false;
    let restoredGroups: TaskGroups | null = null;
    let restoreFailed = false;

    try {
      const migration = readAndMigrateStorageValue(
        window.localStorage,
        localStorageKey,
        legacyLocalStorageKey
      );
      const stored = migration.value;
      restoreFailed = migration.migrationFailed;
      if (stored) {
        const parsed: unknown = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.every(isStoredTask)) {
          restoredGroups = createPlannerMutationState(
            parsed.map((task) => ({
              ...task,
              backlogWeekStart: task.backlogWeekStart ?? null
            })),
            dates
          ).authoritative;
        }
      }
    } catch {
      restoreFailed = true;
    }

    queueMicrotask(() => {
      if (cancelled) return;
      if (restoredGroups) {
        setMutationState({ authoritative: restoredGroups, pending: [] });
      }
      if (restoreFailed) {
        setLocalRestoreError(
          "Local preview tasks could not be restored. Reload the planner to try again."
        );
      } else {
        setLocalRestoreError(null);
      }
      setStorageReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, [dates, legacyLocalStorageKey, localStorageKey, setMutationState, usesLocalPersistence]);

  useEffect(() => {
    if (!storageReady || !usesLocalPersistence) return;
    let cancelled = false;
    let saveFailed = false;
    try {
      window.localStorage.setItem(
        localStorageKey,
        JSON.stringify(flattenTaskGroups(materializedGroups))
      );
      window.localStorage.removeItem(legacyLocalStorageKey);
    } catch {
      saveFailed = true;
    }
    queueMicrotask(() => {
      if (cancelled) return;
      setLocalSaveError(
        saveFailed
          ? "Local preview changes could not be saved. Keep this planner open and try the action again."
          : null
      );
    });
    return () => {
      cancelled = true;
    };
  }, [
    legacyLocalStorageKey,
    localStorageKey,
    materializedGroups,
    storageReady,
    usesLocalPersistence
  ]);

  const loadVisiblePlannerRange = useCallback(
    async (options: { background?: boolean; force?: boolean } = {}): Promise<boolean> => {
      if (mode !== "live" || usesReplica || offlineRestore) return false;

      const unloadedDates = dates.filter((date) => !loadedDatesRef.current.has(date));
      if (
        !options.force &&
        canReuseInitialPlannerRange({
          startDate,
          initialWeekStart,
          unloadedDateCount: unloadedDates.length,
          visibleRangeKey: plannerRangeKey(startDate, PLANNER_WINDOW_DAYS),
          paginationRangeKey: rangePaginationKeyRef.current
        })
      ) {
        return true;
      }

      const requestKey = `${startDate}:${dateKey}`;
      const existingRequest = plannerRangeRequestRef.current;
      if (existingRequest?.key === requestKey) return existingRequest.promise;
      existingRequest?.controller.abort();
      loadMorePlannerRangeRef.current = null;

      const backgroundFocus = options.background ? capturePlannerBackgroundFocus() : null;
      const controller = new AbortController();
      const requestId = ++rangeRequestRef.current;
      if (!options.background || unloadedDates.length > 0) {
        markDatesLoading(unloadedDates);
      }
      const promise = (async () => {
        try {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const mutationRevision = mutationRevisionRef.current;
            const page = await fetchPlannerRange(startDate, PLANNER_WINDOW_DAYS, controller.signal);
            if (requestId !== rangeRequestRef.current) return false;
            if (mutationRevision !== mutationRevisionRef.current) continue;

            setMutationState((current) => mergePlannerRange(current, page.tasks, dates));
            setRangePagination({
              key: plannerRangeKey(startDate, PLANNER_WINDOW_DAYS),
              nextCursor: page.nextCursor,
              loading: false,
              exhaustedByUser: false
            });
            markDatesLoaded(dates);
            if (backgroundFocus) restorePlannerBackgroundFocus(backgroundFocus);
            if (!options.background) setNotice(null);
            return true;
          }

          throw new Error("The planner changed while the date range was loading.");
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") return false;
          if (requestId !== rangeRequestRef.current) return false;
          if (!options.background || unloadedDates.length > 0) {
            markDatesFailed(unloadedDates);
            setNotice("This date range could not be loaded. Your current tasks are still visible.");
          }
          return false;
        }
      })();
      plannerRangeRequestRef.current = { key: requestKey, controller, promise };
      void promise.finally(() => {
        if (plannerRangeRequestRef.current?.promise === promise) {
          plannerRangeRequestRef.current = null;
        }
      });
      return promise;
    },
    [
      dateKey,
      dates,
      initialWeekStart,
      markDatesFailed,
      markDatesLoaded,
      markDatesLoading,
      mode,
      offlineRestore,
      setRangePagination,
      setMutationState,
      startDate,
      usesReplica
    ]
  );

  const loadMoreVisiblePlannerRange = useCallback(async (): Promise<void> => {
    const key = plannerRangeKey(startDate, PLANNER_WINDOW_DAYS);
    const cursor = rangePagination.key === key ? rangePagination.nextCursor : null;
    if (
      mode !== "live" ||
      offlineRestore ||
      cursor === null ||
      rangePagination.loading ||
      loadMorePlannerRangeRef.current !== null
    ) {
      return;
    }

    const request = { key, cursor };
    loadMorePlannerRangeRef.current = request;
    setRangePagination((current) =>
      current.key === key && current.nextCursor === cursor ? { ...current, loading: true } : current
    );

    try {
      const page = await fetchPlannerRange(startDate, PLANNER_WINDOW_DAYS, undefined, cursor);
      if (loadMorePlannerRangeRef.current !== request || visibleRangeKeyRef.current !== key) {
        return;
      }

      setMutationState((current) => appendPlannerRangePage(current, page.tasks, dates));
      setRangePagination((current) =>
        current.key === key && current.nextCursor === cursor
          ? {
              key,
              nextCursor: page.nextCursor,
              loading: false,
              exhaustedByUser: page.nextCursor === null
            }
          : current
      );
      setNotice(null);
      const message =
        page.nextCursor === null
          ? `Loaded ${page.tasks.length} more tasks. All tasks in this planner range are loaded.`
          : `Loaded ${page.tasks.length} more tasks.`;
      setActionAnnouncement(message);
      if (page.nextCursor === null) {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => loadMoreStatusRef.current?.focus());
        });
      }
    } catch (error) {
      if (loadMorePlannerRangeRef.current !== request) return;
      if (plannerRangeLoadMoreNeedsRefresh(isTaskSystemConflict(error) ? error.status : null)) {
        setRangePagination((current) =>
          current.key === key && current.nextCursor === cursor
            ? { ...current, loading: false }
            : current
        );
        const refreshingMessage =
          "The planner changed while loading more tasks. Refreshing its first page…";
        setNotice(refreshingMessage);
        setActionAnnouncement(refreshingMessage);
        const refreshed = await loadVisiblePlannerRange({
          background: true,
          force: true
        });
        const message = refreshed
          ? "The planner changed, so its first page was refreshed. Load more tasks again."
          : "The planner changed, but its first page could not be refreshed. Change weeks to retry.";
        setNotice(message);
        setActionAnnouncement(message);
        return;
      }
      const message =
        "More planner tasks could not be loaded. Your current tasks are still visible.";
      setRangePagination((current) =>
        current.key === key && current.nextCursor === cursor
          ? { ...current, loading: false }
          : current
      );
      setNotice(message);
      setActionAnnouncement(message);
    } finally {
      if (loadMorePlannerRangeRef.current === request) {
        loadMorePlannerRangeRef.current = null;
      }
    }
  }, [
    dates,
    loadVisiblePlannerRange,
    mode,
    offlineRestore,
    rangePagination.key,
    rangePagination.loading,
    rangePagination.nextCursor,
    setMutationState,
    startDate
  ]);

  const requestPlannerRevalidation = useActivePageRevalidation({
    enabled: mode === "live" && !usesReplica && !offlineRestore,
    blocked: placementPending || mutationState.pending.length > 0,
    onRevalidate: async () => {
      await loadVisiblePlannerRange({
        background: true,
        force: true
      });
    }
  });
  useEffect(() => {
    requestPlannerRevalidationRef.current = requestPlannerRevalidation;
  }, [requestPlannerRevalidation]);

  useEffect(() => {
    if (mode !== "live" || usesReplica || offlineRestore) return;
    void loadVisiblePlannerRange();
    const requestKey = `${startDate}:${dateKey}`;
    return () => {
      const request = plannerRangeRequestRef.current;
      if (request?.key !== requestKey) return;
      request.controller.abort();
      plannerRangeRequestRef.current = null;
    };
  }, [dateKey, loadVisiblePlannerRange, mode, offlineRestore, startDate, usesReplica]);

  useEffect(() => {
    if (mode !== "live" || offlineRestore) return;
    const onTaskSystemChanged = (event: Event) => {
      const closedTaskId = (event as CustomEvent<{ closedTaskId?: string }>).detail?.closedTaskId;
      if (closedTaskId && activeInspectedTask?.id === closedTaskId) setInspectedTask(null);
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
    updatePricingOpen(true);
    return false;
  }

  function acquirePlacementLock(): boolean {
    if (placementPendingRef.current) return false;
    placementPendingRef.current = true;
    setPlacementPending(true);
    return true;
  }

  function releasePlacementLock() {
    placementPendingRef.current = false;
    setPlacementPending(false);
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
    inspectedTaskFocusTargetRef.current = focusTarget;
    setInspectedTaskViewGroup(viewGroup);
    const currentHistoryTaskId = taskInspectorHistoryTaskId(window.history.state);
    const nextState = withTaskInspectorHistory(window.history.state, task.id);
    if (currentHistoryTaskId) {
      window.history.replaceState(nextState, "", window.location.href);
    } else {
      window.history.pushState(nextState, "", window.location.href);
    }
    setInspectedTask(task);
    focusInspectorClose();
  }

  function dismissInspector(restoreFocus = true) {
    const currentInspector = inspectedTaskRef.current;
    const taskId = currentInspector?.id;
    const focusTarget = inspectedTaskFocusTargetRef.current;
    const fallbackGroup =
      inspectedTaskViewGroup ?? (currentInspector ? taskGroup(currentInspector) : BRAINDUMP_GROUP);
    const consumesHistoryEntry = Boolean(taskInspectorHistoryTaskId(window.history.state));
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && activeElement.closest("[data-task-inspector]")) {
      activeElement.blur();
    }
    setInspectedTask(null);
    if (consumesHistoryEntry) window.history.back();
    if (restoreFocus) {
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

  function clearTaskSelection() {
    selectionAnchorRef.current = null;
    setSelectedTaskIds(new Set());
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
      const next = changeTaskSelection(
        selectedTaskIds,
        task.id,
        visibleTaskIds(plannerSelectionScopeRef.current),
        selectionAnchorRef.current,
        event
      );
      selectionAnchorRef.current = next.anchorId;
      setSelectedTaskIds(next.selectedIds);
      setActionAnnouncement(
        `${next.selectedIds.size} ${next.selectedIds.size === 1 ? "task" : "tasks"} selected.`
      );
      return;
    }

    clearTaskSelection();
    openInspectTask(task, viewGroup);
  }

  function handleTaskContextMenuOpen(task: PlannerTask) {
    const next = selectionForContextMenu(selectedTaskIds, task.id);
    selectionAnchorRef.current = next.anchorId;
    setSelectedTaskIds(next.selectedIds);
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

  function openGroupingDialog() {
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length < 2) return;
    setGroupingTasks(selectedTasks);
    setGroupingError(null);
    setGroupingDialogOpen(true);
  }

  async function suggestGroupingTitle(): Promise<string> {
    const sourceTaskIds = groupingTasks.map(({ id }) => id);
    const result = await requestTaskSuggestion({
      kind: "grouping_title",
      sourceTaskIds,
      expectedVersions: Object.fromEntries(
        groupingTasks.map(({ id, version }) => [id, version ?? 0])
      )
    });
    if (result.kind !== "grouping_title") throw new Error("Unexpected suggestion");
    return result.title;
  }

  async function submitTaskGrouping(title: string) {
    if (groupingTasks.length < 2 || groupingSaving) return;
    if (quickAddOffline) {
      setGroupingError("Grouping tasks is unavailable while offline.");
      return;
    }
    setGroupingSaving(true);
    setGroupingError(null);
    try {
      const parent = await groupTasksAsChecklist(title, groupingTasks);
      setMutationState((current) => {
        let authoritative = current.authoritative;
        for (const source of groupingTasks) {
          authoritative = applyPlannerChange(authoritative, {
            kind: "delete",
            taskId: source.id
          });
        }
        authoritative = applyPlannerChange(authoritative, { kind: "create", task: parent });
        return { ...current, authoritative };
      });
      clearTaskSelection();
      setGroupingDialogOpen(false);
      setGroupingTasks([]);
      setActionAnnouncement(
        `Created ${parent.title} with ${groupingTasks.length} checklist items.`
      );
      openInspectTask(parent, taskGroup(parent));
    } catch {
      setGroupingError("The tasks could not be grouped. Refresh and try again.");
    } finally {
      setGroupingSaving(false);
    }
  }

  async function toggleSelectedTasksCompletion() {
    const selectedTasks = selectedTasksInVisibleOrder();
    const completed = !selectedTasks.every((task) => task.completed);
    let changed = false;
    for (const task of selectedTasks) {
      if (task.completed !== completed) {
        changed = (await toggleTask(task, { celebrate: false })) || changed;
      }
    }
    if (completed && changed) {
      setCompletionCelebration((current) => ({ burst: current.burst + 1 }));
    }
  }

  async function moveSelectedTasks(destination: string | null) {
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length === 0 || !ensureWritable()) return;
    if (!requireCompletePlannerRangeForPlacement()) return;
    const destinationGroup = destination ?? BRAINDUMP_GROUP;
    if (!acquirePlacementLock()) {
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
      const tomorrow = format(addDays(parseISO(today), 1), "yyyy-MM-dd");
      const destinationIndex =
        destinationGroup === tomorrow
          ? tomorrowTaskInsertionIndex(destinationTasks, selectedTasks, {
              workdayStartMinutes: workingHours.startMinutes,
              planningIncrementMinutes
            })
          : destinationTasks.length;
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
      releasePlacementLock();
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

  async function addLabelToSelectedTasks(label: TaskLabelOption) {
    try {
      for (const task of selectedTasksInVisibleOrder()) {
        if (!currentTask(task).labelIds?.includes(label.id)) {
          await toggleTaskLabel(task, label, true);
        }
      }
    } catch {
      setNotice("The label could not be added to every selected task. Refresh and try again.");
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

  async function synchronizeCanonicalTask(task: PlannerTask): Promise<PlannerTask> {
    const selectedTask = currentTask(task);
    if (!usesReplica || mode !== "live") return selectedTask;
    if (!offlineQuickAdd.online) {
      throw new Error("This task property is unavailable while the planner is offline.");
    }

    const persistedTaskId = resolveTaskId(selectedTask.id);
    const snapshot = await currentReplica().sync();
    if (snapshot.pendingCreates.some(({ taskId }) => taskId === persistedTaskId)) {
      throw new Error("This task is still being saved. Try again when synchronization finishes.");
    }
    const syncedTask = snapshot.tasks.find(({ id }) => id === persistedTaskId);
    if (!syncedTask) {
      throw new Error("This task could not be prepared for the property change.");
    }

    return mergePlannerReplicaSnapshotTask(
      syncedTask,
      currentTask({ ...selectedTask, id: persistedTaskId })
    );
  }

  async function prepareTaskForCanonicalMutation(task: PlannerTask): Promise<PlannerTask> {
    const selectedTask = currentTask(task);
    if (!usesReplica || mode !== "live") return selectedTask;
    return enqueueMutationRef.current([taskQueueKey(selectedTask.id)], () =>
      synchronizeCanonicalTask(selectedTask)
    );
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
    (taskId: string | undefined, fallbackGroup?: string) => {
      if (!taskId) {
        if (fallbackGroup) focusGroupFallback(fallbackGroup);
        return;
      }
      const currentTaskId = resolveTaskId(taskId);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const preferredView = fallbackGroup
            ? `[data-task-view="${taskViewId(fallbackGroup, currentTaskId)}"] `
            : "";
          const taskControl =
            (preferredView
              ? document.querySelector<HTMLElement>(`${preferredView}button:not([disabled])`)
              : null) ??
            document.querySelector<HTMLElement>(
              `[data-task-id="${currentTaskId}"] button:not([disabled])`
            );
          if (taskControl?.getClientRects().length) {
            taskControl.focus();
            return;
          }
          if (fallbackGroup) focusGroupFallback(fallbackGroup);
        });
      });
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

  useEffect(() => {
    function restoreInspectorFromHistory(taskId: string): boolean {
      const resolvedTaskId = resolvePlannerTaskId(taskId, resolvedTaskIdsRef.current);
      const task = findTask(groupsRef.current, resolvedTaskId);
      if (!task) return false;
      inspectedTaskFocusTargetRef.current = "card";
      setInspectedTask(task);
      focusInspectorClose();
      return true;
    }

    function handlePopState(event: PopStateEvent) {
      const historyTaskId = taskInspectorHistoryTaskId(event.state);
      if (historyTaskId) {
        if (restoreInspectorFromHistory(historyTaskId)) return;
        window.history.replaceState(
          withoutTaskInspectorHistory(event.state),
          "",
          window.location.href
        );
      }

      const closingTask = inspectedTaskRef.current;
      if (!closingTask) return;
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLElement && activeElement.closest("[data-task-inspector]")) {
        activeElement.blur();
      }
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
    const initialTaskId = taskInspectorHistoryTaskId(window.history.state);
    if (initialTaskId && !restoreInspectorFromHistory(initialTaskId)) {
      window.history.replaceState(
        withoutTaskInspectorHistory(window.history.state),
        "",
        window.location.href
      );
    }
    return () => window.removeEventListener("popstate", handlePopState);
  }, [focusInspectorClose, focusTask, focusTimelineTask, setInspectedTask]);

  useEffect(() => {
    const activeTaskId = activeInspectedTask?.id;
    const historyTaskId = taskInspectorHistoryTaskId(window.history.state);
    if (!activeTaskId || !historyTaskId || activeTaskId === historyTaskId) return;
    window.history.replaceState(
      withTaskInspectorHistory(window.history.state, activeTaskId),
      "",
      window.location.href
    );
  }, [activeInspectedTask?.id]);

  async function createTask(
    input: CreateTaskInput,
    options: {
      openDetails?: boolean;
      attachments?: TaskAttachmentDraft[];
      projection?: Partial<
        Pick<PlannerTask, "listId" | "organizationSortKey" | "labels" | "labelIds">
      >;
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
      priority: input.priority,
      plannedDate: input.plannedDate,
      backlogWeekStart: input.backlogWeekStart,
      dueDate: input.dueDate ?? null,
      dueTime: input.dueTime ?? null,
      completed: false,
      rolloverCount: 0,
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

    try {
      const saved = await enqueueMutationRef.current(keys, async () => {
        if (usesReplica) {
          createdInReplica = true;
          let localTask = await currentReplica().create({ ...input, id: optimisticTask.id });
          if (options.projection?.listId) {
            const targetList = quickAddLists.find(({ id }) => id === options.projection?.listId);
            if (!targetList) throw new Error("The selected List is no longer available.");
            localTask = await currentReplica().assignList(
              localTask.id,
              options.projection.listId,
              targetList.version
            );
          }
          if (options.projection?.labelIds?.length) {
            localTask = await currentReplica().setLabels(
              localTask.id,
              options.projection.labelIds.flatMap((labelId) => {
                const label = quickAddLabelsById.get(labelId);
                return label ? [{ id: label.id, name: label.name }] : [];
              })
            );
          }
          return localTask;
        }
        return mutations?.onCreateTask
          ? mutations.onCreateTask(input)
          : usesLiveMutationTransport
            ? postTask(input)
            : undefined;
      });
      if (saved) {
        resolvedTaskIdsRef.current.set(optimisticTask.id, saved.id);
        setResolvedTaskIds(new Map(resolvedTaskIdsRef.current));
      }
      let authoritativeTask = saved ?? optimisticTask;
      let attachmentUploadFailed = false;
      if (options.attachments?.length) {
        if (mode === "live" && user.id && saved && createdInReplica) {
          const attachmentDrafts = [...options.attachments];
          const attachmentOwnerId = user.id;
          const attachmentTaskId = saved.id;
          void currentReplica()
            .sync()
            .then((snapshot) => {
              if (snapshot.pendingCreates.some(({ taskId }) => taskId === attachmentTaskId)) {
                throw new Error("The task is still waiting to sync.");
              }
              return attachDraftsToTask(attachmentOwnerId, attachmentTaskId, attachmentDrafts);
            })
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
      setActionAnnouncement(
        attachmentUploadFailed
          ? `Created ${input.title} in ${taskGroupLabel(group)}, but its attachments still need to be added.`
          : `Created ${input.title} in ${taskGroupLabel(group)}.`
      );
      if (attachmentUploadFailed) {
        setNotice(
          "The task was created, but one or more attachments could not be uploaded. Add the failed files again from task details."
        );
      }
      if (options.openDetails) openInspectTask(authoritativeTask, group);
      return authoritativeTask;
    } catch {
      failMutation(mutationId);
      if (inspectedTaskRef.current?.id === optimisticTask.id) {
        focusTaskComposer(group === BRAINDUMP_GROUP ? null : group);
      }
      throw new Error("Task creation failed");
    }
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
    options: { openDetails?: boolean; source?: "quick-add" | "contextual" } = {}
  ): Promise<QuickAddSubmitResult> {
    if (!ensureWritable()) throw new Error("Quick Add is unavailable.");
    if (usesReplica) {
      const placement = placementForGroup(value.plannedDestination ?? BRAINDUMP_GROUP);
      const selectedLabels = value.labelIds.flatMap((labelId) => {
        const label = allTaskLabelsById.get(labelId);
        return label ? [label] : [];
      });
      const selectedListId = value.listId;
      const globalLabels = selectedLabels.filter((label) => !label.listId);
      const listLabels = selectedListId
        ? selectedLabels.filter((label) => label.listId === selectedListId)
        : [];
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
          }
        }
      );
      setNotice(null);
      if (createdTask && selectedListId && listLabels.length > 0) {
        const applyListLabels = async () => {
          const replica = currentReplica();
          const snapshot = await replica.sync();
          if (snapshot.pendingCreates.some(({ taskId }) => taskId === createdTask.id)) {
            throw new Error("The task is still waiting to sync.");
          }
          const syncedTask = snapshot.tasks.find(({ id }) => id === createdTask.id);
          if (!syncedTask) throw new Error("The created task could not be refreshed.");
          await assignQuickAddListLabels({
            taskId: createdTask.id,
            expectedTaskVersion: syncedTask.version ?? 0,
            listId: selectedListId,
            labelIds: listLabels.map(({ id }) => id),
            idempotencyKey: operationKeys.labelAssignmentIdempotencyKey
          });
          await replica.sync();
        };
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

  async function duplicateTask(task: PlannerTask): Promise<void> {
    if (!ensureWritable() || quickAddOffline) return;
    const source = currentTask(task);
    const placement = taskGroup(source);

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
      const checklist = await readJson<DuplicateChecklistPayload>(
        await fetch(`/api/task-system/tasks/${encodeURIComponent(source.id)}/checklist`, {
          cache: "no-store"
        })
      );
      let duplicated = taskSystemTaskToPlannerTask(
        (
          await readJson<{ task: TaskSystemTaskPayload }>(
            await fetch("/api/task-system/tasks", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(duplicateTaskCreatePayload(source, createTaskId()))
            })
          )
        ).task
      );

      const metadataFailures: string[] = [];
      if ((source.labelIds?.length ?? 0) > 0) {
        try {
          const assignment = await assignQuickAddLabels({
            taskId: duplicated.id,
            expectedTaskVersion: duplicated.version ?? 0,
            labelIds: source.labelIds ?? [],
            idempotencyKey: createTaskId()
          });
          duplicated = {
            ...duplicated,
            version: assignment.taskVersion,
            labelIds: assignment.labels.map(({ id }) => id),
            labels: assignment.labels.map(({ name }) => name)
          };
        } catch {
          metadataFailures.push("labels");
        }
      }

      const checklistItems = duplicateIncompleteChecklistItems(checklist.items, createTaskId);
      if (checklistItems.length > 0) {
        try {
          const duplicatedChecklist = await readJson<DuplicateChecklistPayload>(
            await fetch(`/api/task-system/tasks/${encodeURIComponent(duplicated.id)}/checklist`, {
              method: "PATCH",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                expectedTaskVersion: duplicated.version ?? 0,
                command: {
                  kind: "add_many",
                  expectedItemCount: 0,
                  idempotencyKey: createTaskId(),
                  items: checklistItems
                }
              })
            })
          );
          duplicated = {
            ...duplicated,
            version: duplicatedChecklist.taskVersion,
            checklistProgress: {
              completed: 0,
              total: duplicatedChecklist.items.length
            }
          };
        } catch {
          metadataFailures.push("checklist");
        }
      }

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
          notifications.error("Task duplicated with fewer details", {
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

  const undoOfflineCaptureDelete = useCallback(async () => {
    if (!offlineDeleteUndo) return;
    try {
      await offlineQuickAdd.undoDelete(offlineDeleteUndo.id);
      setOfflineDeleteUndo(null);
      setNotice(null);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "The local capture could not be restored."
      );
    }
  }, [offlineDeleteUndo, offlineQuickAdd]);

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
          onClick: () => void undoOfflineCaptureDelete()
        }
      });
    });
  }, [offlineDeleteUndo, showPlannerNotification, undoOfflineCaptureDelete]);

  async function updateTask(task: PlannerTask, values: UpdateTaskInput): Promise<void> {
    if (!ensureWritable()) return;
    const selectedTask = currentTask(task);
    const taskId = selectedTask.id;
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
        if (usesReplica) {
          await currentReplica().patch(persistedTaskId, toReplicaTaskPatch(values));
          return undefined;
        }
        const persistedTask = currentTask({ ...selectedTask, id: persistedTaskId });
        return mutations?.onUpdateTask
          ? mutations.onUpdateTask(persistedTaskId, values)
          : usesLiveMutationTransport
            ? patchTask(persistedTask, {
                action: "update",
                values
              })
            : undefined;
      });
      confirmMutation(mutationId, saved ? [saved] : []);
      if (usesReplica) void syncReplica();
      setActionAnnouncement(`Saved changes to ${values.title ?? selectedTask.title}.`);
    } catch (error) {
      failMutation(mutationId);
      reconcileTaskSystemConflict(error, { draftPreserved: true, contextual: true });
      throw error instanceof Error ? error : new Error("Task update failed");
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
        >
      >
    ) => {
      setMutationState((current) => mergePlannerTaskMetadata(current, taskId, values));
    },
    [setMutationState]
  );

  const mergeChecklistCreatedTask = useCallback(
    async (task: PlannerTask) => {
      setMutationState((current) => ({
        ...current,
        authoritative: applyPlannerChange(current.authoritative, { kind: "create", task })
      }));
      setActionAnnouncement(`Created task ${task.title} from a checklist item.`);
    },
    [setMutationState]
  );

  function renderTaskChecklistControl(task: PlannerTask, disabled: boolean): ReactNode {
    const progress = task.checklistProgress;
    if (!progress) return null;
    return (
      <TaskChecklistPopover
        taskTitle={task.title}
        completed={progress.completed}
        total={progress.total}
      >
        <TaskAdvancedProperties
          task={task}
          today={today}
          timeZone={user.timeZone}
          mode={mode}
          readOnly={disabled}
          online={mode === "mock" || offlineQuickAdd.online}
          display="checklist"
          prepareTask={prepareTaskForCanonicalMutation}
          onTaskCreated={mergeChecklistCreatedTask}
          onTaskMetadataChange={updateAdvancedTaskMetadata}
        />
      </TaskChecklistPopover>
    );
  }

  function renderTaskRecurrenceControl(task: PlannerTask, disabled: boolean): ReactNode {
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
    } = {}
  ): Promise<boolean> {
    if (!ensureWritable()) return false;

    const selectedTask = currentTask(task);
    const completed = !selectedTask.completed;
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
          await currentReplica().setCompletion(persistedTaskId, completed);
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
      if (usesReplica) void syncReplica();
      setNotice(null);
      setActionAnnouncement(
        generatedNextOccurrence
          ? `${selectedTask.title} marked complete. The next occurrence was created.`
          : `${selectedTask.title} marked ${completed ? "complete" : "incomplete"}.`
      );
      if (completed && options.celebrate !== false) {
        setCompletionCelebration((current) => ({
          burst: current.burst + 1,
          origin: options.celebrationOrigin
        }));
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
          return currentReplica().patch(persistedTaskId, {
            dueDate,
            dueTime: normalizedDueTime
          });
        }
        const persistedTask = await synchronizeCanonicalTask({
          ...selectedTask,
          id: persistedTaskId
        });
        return mutations?.onSetTaskDue
          ? mutations.onSetTaskDue(persistedTaskId, dueDate, normalizedDueTime)
          : usesLiveMutationTransport
            ? patchTask(
                persistedTask,
                dueDate
                  ? {
                      action: "set_due",
                      dueDate,
                      dueTime: normalizedDueTime
                    }
                  : { action: "clear_due" }
              )
            : undefined;
      });
      confirmMutation(mutationId, saved ? [saved] : []);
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
    if (mode === "live" && quickAddOffline) {
      throw new Error("Connect to the internet to change status.");
    }
    const selectedTask = currentTask(task);
    if (selectedTask.status?.id === status.id) return;
    const completed = status.category === "complete";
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
        const canonical = usesReplica ? await synchronizeCanonicalTask(selectedTask) : selectedTask;
        return assignCanonicalTaskStatus(canonical, status);
      });
      confirmMutation(mutationId, [saved]);
      if (mode === "live" && usesReplica) void syncReplica();
      setActionAnnouncement(`${selectedTask.title} moved to ${status.name}.`);
    } catch (error) {
      failMutation(mutationId);
      reconcileTaskSystemConflict(error, { contextual: true });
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
          const scopedLabelIds = nextLabelIds.filter(
            (labelId) => allTaskLabelsById.get(labelId)?.listId === label.listId
          );
          const payload = await readJson<{
            taskId: string;
            taskVersion: number;
            labels: TaskLabelOption[];
          }>(
            await fetch(
              `/api/task-system/tasks/${encodeURIComponent(persistedTaskId)}/list-labels`,
              {
                method: "PUT",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  idempotencyKey: createTaskId(),
                  expectedTaskVersion: selectedTask.version ?? 0,
                  listId: label.listId,
                  labelIds: scopedLabelIds
                })
              }
            )
          );
          const authoritativeById = new Map(
            [
              ...nextLabelIds.flatMap((labelId) => {
                const option = allTaskLabelsById.get(labelId);
                return option ? [option] : [];
              }),
              ...payload.labels
            ].map((option) => [option.id, option] as const)
          );
          const labels = nextLabelIds.flatMap((labelId) => {
            const option = authoritativeById.get(labelId);
            return option ? [option] : [];
          });
          return {
            ...selectedTask,
            id: persistedTaskId,
            version: payload.taskVersion,
            labelIds: labels.map(({ id }) => id),
            labels: labels.map(({ name }) => name)
          };
        }
        if (usesReplica) {
          const replicaSaved = await currentReplica().setLabels(
            persistedTaskId,
            nextLabelIds.flatMap((labelId) => {
              const option = allTaskLabelsById.get(labelId);
              const name = option?.name ?? currentNamesById.get(labelId);
              return name && !option?.listId ? [{ id: labelId, name }] : [];
            })
          );
          return {
            ...replicaSaved,
            labelIds: nextLabelIds,
            labels: optimisticLabels
          };
        }
        const persistedTask = await synchronizeCanonicalTask({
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
    const previousIds = new Set(selectedTask.labelIds ?? []);
    const nextIds = new Set(nextLabels.map(({ id }) => id));
    const changedLabelId = [...new Set([...previousIds, ...nextIds])].find(
      (labelId) => previousIds.has(labelId) !== nextIds.has(labelId)
    );
    const changedLabel = changedLabelId
      ? (nextLabels.find(({ id }) => id === changedLabelId) ??
        allTaskLabelsById.get(changedLabelId))
      : undefined;
    const effectiveScopeListId =
      changedScopeListId === undefined ? (changedLabel?.listId ?? null) : changedScopeListId;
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
      const payload = await readJson<{
        taskId: string;
        taskVersion: number;
        labels: TaskLabelOption[];
      }>(
        await fetch(`/api/task-system/tasks/${encodeURIComponent(persistedTaskId)}/list-labels`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            idempotencyKey: createTaskId(),
            expectedTaskVersion: selectedTask.version ?? 0,
            listId: effectiveScopeListId,
            labelIds: nextLabels
              .filter((label) => label.listId === effectiveScopeListId)
              .map(({ id }) => id)
          })
        })
      );
      const authoritativeById = new Map(
        [...nextLabels, ...payload.labels].map((label) => [label.id, label] as const)
      );
      const authoritativeLabels = nextLabels.flatMap(({ id }) => {
        const label = authoritativeById.get(id);
        return label ? [label] : [];
      });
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
      const saved = await currentReplica().setLabels(
        persistedTaskId,
        nextLabels.filter((label) => !label.listId).map(({ id, name }) => ({ id, name }))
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
          const assigned = await currentReplica().assignList(
            persistedTaskId,
            listId,
            targetList?.version
          );
          return {
            ...assigned,
            status: undefined,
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
    } = {}
  ): Promise<boolean> {
    if (!requireCompletePlannerRangeForPlacement()) return false;
    const ownsPlacementLock = !options.lockHeld;
    if (ownsPlacementLock && !acquirePlacementLock()) {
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
            const movedTaskIds = (options.taskIds ?? (options.taskId ? [options.taskId] : [])).map(
              resolveTaskId
            );
            const destination = movedTaskIds.length
              ? resolvedLists.find((list) => movedTaskIds.every((id) => list.taskIds.includes(id)))
              : undefined;
            if (movedTaskIds.length === 0 || !destination) {
              throw new Error("The moved tasks could not be placed.");
            }
            const destinationPlacement = placementForGroup(
              destination.plannedDate ??
                (destination.backlogWeekStart
                  ? weeklyBacklogGroup(destination.backlogWeekStart)
                  : BRAINDUMP_GROUP)
            );
            for (const movedTaskId of movedTaskIds) {
              await currentReplica().place(movedTaskId, {
                ...destinationPlacement,
                index: destination.taskIds.indexOf(movedTaskId)
              });
            }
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
        if (options.announceSuccess !== false) setActionAnnouncement(successMessage);
        return true;
      } catch (error) {
        if (mutationId !== null) failMutation(mutationId);
        const conflictMessage = reconcileTaskSystemConflict(error, { contextual: true });
        if (options.notifyFailure !== false) {
          showPlannerNotification(() => {
            notifications.error("Task wasn’t moved", {
              id: "planner-task-placement",
              description: conflictMessage ?? failureDescription
            });
          });
        }
        return false;
      }
    } finally {
      if (ownsPlacementLock) releasePlacementLock();
    }
  }

  async function persistOrganizationReorder(
    orderedTasks: PlannerTask[],
    successMessage: string,
    failureMessage: string
  ): Promise<boolean> {
    if (!requireCompletePlannerRangeForPlacement()) return false;
    if (!acquirePlacementLock()) {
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
      releasePlacementLock();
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
          await currentReplica().delete(persistedTaskId);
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
            setCalendarEventsRefreshVersion((current) => current + 1);
          }
        });
      } else if (selectedTask.origin?.kind === "google_calendar") {
        setCalendarEventsRefreshVersion((current) => current + 1);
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
          `"${selectedTask.title}" was not moved to Trash. Other changes were kept.`
      );
    } finally {
      setDeletingTask(false);
    }
  }

  function showTrashUndo(task: PlannerTask): void {
    showPlannerNotification(() => {
      notifications.action(`Moved ${task.title} to Trash`, {
        id: "planner-task-trash-undo",
        description: "Undo restores its previous placement.",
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
    if (deletingTask) return;
    setDeletingTask(true);
    try {
      const restored = usesLiveMutationTransport
        ? await changeTaskTrashState(task, "restore")
        : { ...task, version: (task.version ?? 0) + 1 };
      const keys = [
        taskQueueKey(restored.id),
        plannerListKey(restored.plannedDate, restored.backlogWeekStart),
        plannerOrganizationKey()
      ];
      const mutationId = beginMutation({ kind: "create", task: restored }, keys);
      confirmMutation(mutationId, [restored]);
      if (restored.origin?.kind === "google_calendar") {
        setCalendarEventsRefreshVersion((current) => current + 1);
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
      setDeletingTask(false);
    }
  }

  function handleDragStart(event: DragStartEvent) {
    if (readOnly || plannerRangePlacementBlocked || placementPendingRef.current) return;
    setKeyboardDragActive(
      typeof KeyboardEvent !== "undefined" &&
        event.operation.activatorEvent instanceof KeyboardEvent
    );
    resetTaskCardInsertionRectangles();
    dragSnapshotRef.current = groupsRef.current;
    setDragGroups(groupsRef.current);
    const data = taskDragData(event.operation.source?.data);
    if (data) {
      setDragAnnouncement(
        data.taskIds.length > 1
          ? `Picked up ${data.taskIds.length} selected tasks.`
          : `Picked up ${data.title}.`
      );
    }
  }

  function handleDragOver(event: DragOverEvent) {
    if (
      readOnly ||
      plannerRangePlacementBlocked ||
      placementPendingRef.current ||
      !event.operation.target
    ) {
      return;
    }
    const data = taskDragData(event.operation.source?.data);
    if (!data) return;
    const timelineTarget = timelineDropData(event.operation.target.data);
    if (timelineTarget) {
      setDragAnnouncement(
        data.taskIds.length > 1
          ? "Selected tasks can move between Planner lists, but exact Timeline scheduling remains single-task."
          : `${data.title}, schedule at ${formatTimelineTime(timelineTarget.timelineStartMinutes)}.`
      );
      return;
    }
    const dimension = taskDragDimensionForOperation(event, data);
    const next = normalizeMovedGroups(
      moveTaskGroupBlock(dragSnapshotRef.current ?? groupsRef.current, event, data),
      dimension
    );
    const task = findTask(next, data.taskId);
    if (!task) return;
    const group = findTaskGroup(next, data.taskId, dimension, data.group);
    const position = (next[group]?.findIndex((candidate) => candidate.id === task.id) ?? 0) + 1;
    setDragAnnouncement(
      data.taskIds.length > 1
        ? `${data.taskIds.length} tasks, ${taskGroupLabel(group, dimension)}, starting at position ${position}.`
        : `${task.title}, ${taskGroupLabel(group, dimension)}, position ${position} of ${
            next[group]?.length ?? 1
          }.`
    );
  }

  function handleDragEnd(event: DragEndEvent) {
    setKeyboardDragActive(false);
    resetTaskCardInsertionRectangles();
    const previous = dragSnapshotRef.current ?? groupsRef.current;
    dragSnapshotRef.current = null;

    if (
      event.canceled ||
      readOnly ||
      plannerRangePlacementBlocked ||
      placementPendingRef.current ||
      !event.operation.source
    ) {
      setDragGroups(null);
      setDragAnnouncement(event.canceled ? "Move cancelled." : "");
      return;
    }

    const data = taskDragData(event.operation.source.data);
    if (!data) {
      setDragGroups(null);
      setDragAnnouncement("");
      return;
    }

    const sourceId = data.taskId;
    const timelineTarget = timelineDropData(event.operation.target?.data);
    if (timelineTarget) {
      setDragGroups(null);
      if (data.taskIds.length > 1) {
        setDragAnnouncement(
          "Move cancelled. Exact Timeline scheduling is available for one task at a time."
        );
        return;
      }
      setDragAnnouncement("");
      void setTimelineStart(
        sourceId,
        timelineTarget.timelineStartMinutes,
        timelineTarget.timelineDate
      );
      return;
    }
    const dimension = taskDragDimensionForOperation(event, data);
    const finalGroups = normalizeMovedGroups(
      addEmptyDateGroups(moveTaskGroupBlock(previous, event, data), dates),
      dimension
    );
    const sourceProjection = previous[data.group]?.find((candidate) => candidate.id === sourceId);
    const sourceGroup =
      dimension === "planning" && sourceProjection ? taskGroup(sourceProjection) : data.group;
    const destinationGroup = findTaskGroup(finalGroups, sourceId, dimension, sourceGroup);
    const movedTask = finalGroups[destinationGroup]?.find((candidate) => candidate.id === sourceId);
    setDragGroups(null);
    setDragAnnouncement("");

    if (dimension === "organization") {
      const orderedTasks = finalGroups[BRAINDUMP_GROUP] ?? [];
      void persistOrganizationReorder(
        orderedTasks,
        `Reordered ${data.title} in Braindump.`,
        "The Braindump reorder failed. Newer planner changes were kept."
      );
      return;
    }

    const sourceGroups = Object.entries(previous)
      .filter(([, tasks]) => tasks.some((task) => data.taskIds.includes(task.id)))
      .map(([group]) => group);
    const lists = toReorderLists(finalGroups, [...sourceGroups, sourceGroup, destinationGroup]);
    void persistReorder(
      lists,
      data.taskIds.length > 1
        ? `Moved ${data.taskIds.length} tasks to ${taskGroupLabel(destinationGroup, dimension)}.`
        : movedTask
          ? `Moved ${movedTask.title} to ${taskGroupLabel(destinationGroup, dimension)}.`
          : "Task moved.",
      "Your latest planner changes were kept. Try again.",
      {
        taskId: sourceId,
        taskIds: data.taskIds,
        announceSuccess: true
      }
    );
  }

  async function moveTaskToGroup(task: PlannerTask, destination: string | null): Promise<void> {
    if (!ensureWritable()) throw new Error("The planner is read-only.");
    if (!requireCompletePlannerRangeForPlacement()) {
      throw new Error("Load all planner tasks before moving or reordering them.");
    }
    const initialTask = currentTask(task);
    const destinationGroup = destination ?? BRAINDUMP_GROUP;
    if (taskGroup(initialTask) === destinationGroup) return;
    if (!acquirePlacementLock()) {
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
      const destinationTasks = (previous[destinationGroup] ?? []).filter(
        (candidate) => candidate.id !== selectedTask.id
      );
      const tomorrow = format(addDays(parseISO(today), 1), "yyyy-MM-dd");
      const destinationIndex =
        destinationGroup === tomorrow
          ? tomorrowTaskInsertionIndex(destinationTasks, [selectedTask], {
              workdayStartMinutes: workingHours.startMinutes,
              planningIncrementMinutes
            })
          : destinationTasks.length;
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
          announceSuccess: true
        }
      );
      if (!moved) throw new Error("The task was not moved.");

      if (activeInspectedTask?.id !== selectedTask.id) focusGroupFallback(sourceGroup);
    } finally {
      releasePlacementLock();
    }
  }

  function setDesktopBacklogExpanded(weekStart: string, expanded: boolean) {
    setExpandedDesktopBacklogWeeks((current) => {
      const mountedFutureWeeks = new Set(
        dates.filter((date) => date !== startDate && date === getPlannerWeekStart(date))
      );
      const next = new Set(
        Array.from(current).filter((candidate) => mountedFutureWeeks.has(candidate))
      );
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

  function shiftWeek(weeksToAdd: number) {
    const daysToAdd = weeksToAdd * 7;
    const nextStart = format(addDays(parseISO(startDate), daysToAdd), "yyyy-MM-dd");
    const nextSelected = format(addDays(parseISO(selectedDate), daysToAdd), "yyyy-MM-dd");
    scrollTargetDateRef.current = nextSelected;
    selectedDateRef.current = nextSelected;
    setStartDate(nextStart);
    setSelectedDate(nextSelected);
    setShowWeeklyBacklog(false);
    if (nextStart === startDate) {
      requestAnimationFrame(() => alignPlannerDate(nextSelected));
    }
  }

  function shiftSelectedDay(daysToAdd: number) {
    const nextSelected = format(addDays(parseISO(selectedDate), daysToAdd), "yyyy-MM-dd");
    const nextStart = getPlannerWeekStart(nextSelected);
    if (nextStart !== startDate) {
      setStartDate(nextStart);
    }
    selectedDateRef.current = nextSelected;
    setSelectedDate(nextSelected);
    setShowWeeklyBacklog(false);
    setMobileView("planner");
    setActionAnnouncement(`Showing ${formatAccessibleDate(nextSelected)}.`);
  }

  function returnToToday() {
    const todayWeekStart = getPlannerWeekStart(today);
    scrollTargetDateRef.current = today;
    selectedDateRef.current = today;
    setStartDate(todayWeekStart);
    setSelectedDate(today);
    setShowWeeklyBacklog(false);
    setMobileView("planner");
    if (todayWeekStart === startDate) {
      requestAnimationFrame(() => {
        scrollTargetDateRef.current = null;
        alignPlannerDate(today);
      });
    }
  }

  function finishPlannerPan(container: HTMLDivElement, pointerId: number) {
    const origin = plannerPanOriginRef.current;
    if (!origin || origin.pointerId !== pointerId) return;

    plannerPanOriginRef.current = null;
    if (origin.panning) setPlannerPanning(false);
    if (container.hasPointerCapture(pointerId)) {
      container.releasePointerCapture(pointerId);
    }
  }

  function handlePlannerPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const target = event.target instanceof Element ? event.target : null;
    const panSurface = target?.closest("[data-planner-pan-surface]");
    const panExcluded = target?.closest(PLANNER_PAN_EXCLUDED_SELECTOR);
    const selectionExcluded = target?.closest(PLANNER_SELECTION_EXCLUDED_SELECTOR);
    const plannerBackground = target?.closest("[data-planner-scroll-container]");

    if (
      selectedTaskIds.size > 0 &&
      plannerBackground &&
      !selectionExcluded &&
      event.isPrimary &&
      event.button === 0
    ) {
      clearTaskSelection();
      setActionAnnouncement("Task selection cleared.");
    }

    if (
      !desktopFinePointer ||
      plannerMode !== "tasks" ||
      event.pointerType !== "mouse" ||
      !event.isPrimary ||
      event.button !== 0 ||
      !target ||
      !panSurface ||
      panExcluded ||
      pointerTargetsNativeScrollbar(target, event.clientX, event.clientY)
    ) {
      return;
    }

    plannerPanOriginRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: event.currentTarget.scrollLeft,
      panning: false
    };
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePlannerPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const origin = plannerPanOriginRef.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    if ((event.buttons & 1) === 0) {
      finishPlannerPan(event.currentTarget, event.pointerId);
      return;
    }

    const horizontalDistance = event.clientX - origin.startX;
    const verticalDistance = event.clientY - origin.startY;
    if (!origin.panning) {
      if (
        Math.abs(horizontalDistance) <= PLANNER_PAN_DISTANCE_PX ||
        Math.abs(horizontalDistance) <= Math.abs(verticalDistance)
      ) {
        return;
      }

      origin.panning = true;
      setPlannerPanning(true);
    }

    event.preventDefault();
    event.currentTarget.scrollLeft = origin.startScrollLeft - horizontalDistance;
  }

  function handlePlannerScroll(event: UIEvent<HTMLDivElement>) {
    const container = event.currentTarget;
    const previousScrollLeft = plannerScrollLeftRef.current;
    plannerScrollLeftRef.current = container.scrollLeft;

    const leadingTimelineDate =
      timelinePanelOpen && !isNarrowViewport && !dragGroupsRef.current
        ? syncTimelinePanelDateToScroll()
        : null;

    if (
      isNarrowViewport ||
      scrollRecycleLockedRef.current ||
      dragGroupsRef.current ||
      container.scrollWidth <= container.clientWidth ||
      Math.abs(container.scrollLeft - previousScrollLeft) < 0.5
    ) {
      return;
    }

    const remaining = container.scrollWidth - container.clientWidth - container.scrollLeft;
    const direction =
      container.scrollLeft <= PLANNER_SCROLL_EDGE_PX
        ? -1
        : remaining <= PLANNER_SCROLL_EDGE_PX
          ? 1
          : 0;
    if (direction === 0) return;

    const firstDate = container.querySelector<HTMLElement>(`[data-task-group="${dates[0]}"]`);
    const nextWeekDate = container.querySelector<HTMLElement>(
      `[data-task-group="${dates[PLANNER_RECYCLE_DAYS]}"]`
    );
    if (!firstDate || !nextWeekDate) return;

    const weekWidth =
      nextWeekDate.getBoundingClientRect().left - firstDate.getBoundingClientRect().left;
    if (weekWidth <= 0) return;

    scrollRecycleLockedRef.current = true;
    scrollRecycleRef.current = {
      left: container.scrollLeft + (direction < 0 ? weekWidth : -weekWidth)
    };
    const nextStart = format(
      addDays(parseISO(startDate), direction * PLANNER_RECYCLE_DAYS),
      "yyyy-MM-dd"
    );
    const nextSelected =
      leadingTimelineDate ??
      (direction > 0 ? (dates[PLANNER_RECYCLE_DAYS] ?? nextStart) : startDate);
    selectedDateRef.current = nextSelected;
    setStartDate(nextStart);
    setSelectedDate(nextSelected);
    setShowWeeklyBacklog(false);
    setActionAnnouncement(`Showing dates from ${formatAccessibleDate(nextStart)}.`);
  }

  async function selectPlan(plan: PricingPlanKey) {
    if (billingMode === "disabled") {
      showPlannerNotification(() => {
        notifications.info("Subscriptions are not available yet", {
          id: "planner-checkout",
          toasterId: pricingOpenRef.current ? PRICING_DIALOG_NOTIFICATION_TOASTER_ID : undefined,
          description: "Please try again later."
        });
      });
      return;
    }

    const trigger = document.activeElement;
    setLoadingPlan(plan);
    try {
      const redirectUrl = mutations?.onCheckout
        ? await mutations.onCheckout(plan)
        : (
            await readJson<{ url: string }>(
              await fetch("/api/billing/checkout", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ plan })
              })
            )
          ).url;
      if (redirectUrl) {
        window.location.assign(redirectUrl);
        return;
      }
    } catch {
      showPlannerNotification(() => {
        notifications.error("Checkout could not be opened", {
          id: "planner-checkout",
          toasterId: pricingOpenRef.current ? PRICING_DIALOG_NOTIFICATION_TOASTER_ID : undefined,
          description: "Please try again.",
          onDismiss: () => restoreFocusAfterNotificationDismissal(trigger)
        });
      });
      restoreFocusAfterPendingAction(trigger);
    } finally {
      setLoadingPlan(null);
    }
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
    if (action === "retry") await syncReplica();
  }

  function retryReplicaSync() {
    void syncReplica();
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

  function openPricing() {
    updatePricingOpen(true);
  }

  function updatePricingOpen(nextOpen: boolean) {
    if (nextOpen) notifications.dismiss("planner-checkout");
    pricingOpenRef.current = nextOpen;
    setPricingOpen(nextOpen);
  }

  function openSelectedTaskComposer() {
    focusTaskComposer(selectedPlannerGroup);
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

  const weekLabel = getPlannerWeekLabel(startDate, today);
  const userInitials = initials(user.name, user.email);
  const braindumpTasks = groups[BRAINDUMP_GROUP] ?? [];
  const activeBraindumpTasks = braindumpTasks.filter((task) => !task.completed);
  const completedBraindumpTasks =
    completedBraindumpStatus === "loaded" ? braindumpTasks.filter((task) => task.completed) : [];
  useLayoutEffect(() => {
    if (mobileViewInitializedRef.current) return;
    mobileViewInitializedRef.current = true;
    initializeMobilePlannerView(initialMobileViewRef.current);
  }, [initializeMobilePlannerView]);
  useEffect(() => {
    setBraindumpCount(activeBraindumpTasks.length);
    return () => setBraindumpCount(0);
  }, [activeBraindumpTasks.length, setBraindumpCount]);
  useEffect(() => {
    setMobileNavigationHidden(Boolean(activeInspectedTask));
    return () => setMobileNavigationHidden(false);
  }, [activeInspectedTask, setMobileNavigationHidden]);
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
    for (const task of flattenTaskGroups(groups)) {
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
        if (date <= today) continue;
        const dayPreviews = previews[date] ?? [];
        const reminderDate = template.reminder
          ? addDays(parseISO(date), template.reminder.dayOffsetFromAnchor)
          : null;
        dayPreviews.push({
          key: `${task.id}:${date}`,
          title: template.title,
          notes: template.notes,
          plannedMinutes: template.plannedMinutes,
          priority: template.priority,
          listName: list?.name ?? null,
          listIcon: list?.icon ?? null,
          listColorToken: list?.colorToken ?? null,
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
    return previews;
  }, [allTaskLabelsById, groups, listsById, today]);
  const dayTimeBreakdownItemsByDate = useMemo(
    () =>
      Object.fromEntries(
        dates.map((date) => [
          date,
          [
            ...(groups[date] ?? []).map((task) =>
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
    [allTaskLabelsById, dates, groups, listsById, plannedRepeatPreviewsByDate]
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
            ? minutesInTimeZone(user.timeZone, new Date(task.completedAt))
            : null,
          priority: task.priority,
          listName: list?.name ?? null,
          listIcon: list?.icon ?? null,
          listColorToken: list?.colorToken ?? null,
          labels: task.labels,
          labelColorTokens: task.labelIds?.map(
            (labelId) => allTaskLabelsById.get(labelId)?.colorToken ?? "stone"
          ),
          originLabel: task.origin?.kind === "google_calendar" ? "Google Calendar" : null
        };
      }),
    [allTaskLabelsById, groups, listsById, selectedDate, user.timeZone]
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
  const selectedPlanTaskEntries = selectedPlanDayTasks
    .map((task, index) => ({ task, index }))
    .filter(({ task }) => !task.completed);
  const selectedPlanTaskList = (
    <DropZone
      id={selectedDate}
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
            <Fragment key={task.id}>
              <PlanningInsertionSlot
                group={selectedDate}
                index={index}
                disabled={placementControlsDisabled || !selectedPlannerGroupLoaded}
              />
              <SortableTask
                task={task}
                aiSuggestionsEnabled={aiTaskSuggestionsEnabled && !quickAddOffline}
                list={listsById.get(task.listId ?? "")}
                selectionList={selectedContextList}
                today={today}
                currentMinutes={currentLocalMinutes}
                index={index}
                group={selectedDate}
                readOnly={readOnly || !selectedPlannerGroupLoaded}
                selected={activeInspectedTask?.id === task.id || selectedTaskIds.has(task.id)}
                bulkSelected={selectedTaskIds.has(task.id)}
                selectionTaskIds={selectedVisibleTaskIds}
                contextMenuEnabled={desktopFinePointer}
                contextSelectionCount={selectedTaskIds.size}
                contextSelectionAllCompleted={contextSelectionAllCompleted}
                placementPending={placementControlsDisabled}
                keyboardDragActive={keyboardDragActive}
                dayOptions={taskDayOptions}
                dueOptions={quickAddDueOptions}
                labelOptions={allTaskLabels}
                listOptions={quickAddLists}
                labelsById={allTaskLabelsById}
                labelsLoading={quickAddLabelsLoading}
                labelsOffline={quickAddOffline && !usesReplica}
                listLabelsOffline={mode === "live" && quickAddOffline}
                instructionsId={instructionsId}
                onToggle={(selectedTask, origin) =>
                  void toggleTask(selectedTask, { celebrationOrigin: origin })
                }
                onEdit={(selectedTask, event) =>
                  handleTaskActivation(selectedTask, selectedDate, event)
                }
                onContextMenuOpen={handleTaskContextMenuOpen}
                onCopySelection={copySelectedTasks}
                onDuplicate={duplicateTask}
                duplicateDisabled={readOnly || quickAddOffline || placementControlsDisabled}
                onGroupSelection={openGroupingDialog}
                groupingDisabled={readOnly || quickAddOffline || placementControlsDisabled}
                onToggleSelectionCompletion={toggleSelectedTasksCompletion}
                onMoveSelection={moveSelectedTasks}
                onAssignSelectionList={assignSelectedTasksToList}
                onAddSelectionLabel={addLabelToSelectedTasks}
                onSetSelectionPriority={setSelectedTasksPriority}
                onSetSelectionDue={setSelectedTasksDueDate}
                onMove={moveTaskToGroup}
                onUpdate={updateTask}
                onSetScheduledTime={async (selectedTask, plannedStartMinutes) => {
                  const saved = await setTimelineStart(
                    selectedTask.id,
                    plannedStartMinutes,
                    selectedDate,
                    { inlineFailure: true }
                  );
                  if (!saved) {
                    throw new Error("The scheduled time could not be changed. Try again.");
                  }
                }}
                onToggleLabel={toggleTaskLabel}
                onAssignList={assignTaskOrganization}
                onSetDue={setTaskDue}
                onSetStatus={setTaskStatus}
                renderRecurrenceControl={(disabled) => renderTaskRecurrenceControl(task, disabled)}
                renderChecklistControl={(disabled) => renderTaskChecklistControl(task, disabled)}
              />
              {entryIndex === selectedPlanTaskEntries.length - 1 ? (
                <PlanningInsertionSlot
                  group={selectedDate}
                  index={selectedPlanDayTasks.length}
                  disabled={placementControlsDisabled || !selectedPlannerGroupLoaded}
                  terminal
                />
              ) : null}
            </Fragment>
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

  useEffect(() => {
    if (
      (plannerMode !== "timeline" && !timelinePanelOpen) ||
      workingHoursLoaded ||
      mode !== "live"
    ) {
      return;
    }
    let cancelled = false;
    void Promise.all([
      fetch("/api/preferences/working-hours", { headers: { accept: "application/json" } }),
      fetch("/api/preferences/planning-increment", { headers: { accept: "application/json" } })
    ])
      .then(async ([workingHoursResponse, planningIncrementResponse]) => {
        const [workingHoursPayload, planningIncrementPayload] = (await Promise.all([
          workingHoursResponse.json(),
          planningIncrementResponse.json()
        ])) as [
          { workingHours?: { startMinutes: number; endMinutes: number } },
          { planningIncrementMinutes?: 5 | 10 | 15 | 30 | 60 }
        ];
        if (
          !workingHoursResponse.ok ||
          !workingHoursPayload.workingHours ||
          !planningIncrementResponse.ok ||
          planningIncrementPayload.planningIncrementMinutes === undefined
        ) {
          throw new Error();
        }
        if (!cancelled) {
          setWorkingHours(workingHoursPayload.workingHours);
          setPlanningIncrementMinutes(planningIncrementPayload.planningIncrementMinutes);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setNotice(
            "Planning preferences could not be loaded. Plan is using 09:00–17:00 and 5-minute increments."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setWorkingHoursLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, plannerMode, timelinePanelOpen, workingHoursLoaded]);

  useEffect(() => {
    if (!calendarEventsEnabled && !offlineRestore) return;
    const requestRefresh = () => {
      if (document.visibilityState === "visible") {
        setCalendarEventsRefreshVersion((current) => current + 1);
      }
    };
    window.addEventListener("online", requestRefresh);
    window.addEventListener("focus", requestRefresh);
    document.addEventListener("visibilitychange", requestRefresh);
    const intervalId = window.setInterval(requestRefresh, 30_000);
    return () => {
      window.removeEventListener("online", requestRefresh);
      window.removeEventListener("focus", requestRefresh);
      document.removeEventListener("visibilitychange", requestRefresh);
      window.clearInterval(intervalId);
    };
  }, [calendarEventsEnabled, offlineRestore]);

  useEffect(() => {
    // Reading the revision makes focus/online/interval refreshes an explicit
    // dependency while preserving the selected date's current projection.
    void calendarEventsRefreshVersion;
    if ((!calendarEventsEnabled && !offlineRestore) || (usesReplica && !storageReady)) {
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    const requestStartDate = startDate;
    const requestEndDate = dates.at(-1)!;
    const initialLoad = dates.some((date) => !calendarEventsInitializedDatesRef.current.has(date));
    dates.forEach((date) => calendarEventsInitializedDatesRef.current.add(date));
    if (initialLoad) {
      setCalendarEventsStatusByDate((current) => ({
        ...current,
        ...Object.fromEntries(dates.map((date) => [date, "loading" as const]))
      }));
    }
    const projectRange = (
      events: Parameters<typeof calendarEventsForDate>[0],
      forceStale = false
    ) =>
      Object.fromEntries(
        dates.map((date) => [
          date,
          calendarEventsForDate(events, date, user.timeZone, { forceStale })
        ])
      );
    void (async () => {
      let cachedRangeFound = false;
      const replica = usesReplica ? replicaRef.current : null;
      if (replica) {
        try {
          const cachedRange = await replica.loadCalendarEventRange(
            requestStartDate,
            requestEndDate
          );
          if (cancelled || controller.signal.aborted) return;
          if (cachedRange) {
            cachedRangeFound = true;
            setCalendarEventsByDate((current) => ({
              ...current,
              ...projectRange(cachedRange.events, true)
            }));
          } else if (initialLoad) {
            setCalendarEventsByDate((current) => {
              const next = { ...current };
              dates.forEach((date) => delete next[date]);
              return next;
            });
          }
        } catch {
          if (initialLoad) {
            setCalendarEventsByDate((current) => {
              const next = { ...current };
              dates.forEach((date) => delete next[date]);
              return next;
            });
          }
        }
      }

      const browserOffline = typeof navigator !== "undefined" && !navigator.onLine;
      if (!calendarEventsEnabled || offlineRestore || browserOffline) {
        if (cancelled || controller.signal.aborted) return;
        setCalendarEventsStatusByDate((current) => ({
          ...current,
          ...Object.fromEntries(
            dates.map((date) => [date, cachedRangeFound ? ("ready" as const) : ("error" as const)])
          )
        }));
        return;
      }

      try {
        const response = await fetch(
          `/api/calendar/events/v2?start=${encodeURIComponent(requestStartDate)}&days=${dates.length}`,
          {
            method: "GET",
            headers: { accept: "application/json" },
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal
          }
        );
        if (!response.ok) throw new Error("Calendar events could not be loaded.");
        const { events, projectionEpoch } = parseCalendarEventsListResponse(await response.json());
        if (cancelled || controller.signal.aborted) return;
        if (replica) {
          const cached = await replica.cacheCalendarEventRange({
            startDate: requestStartDate,
            endDate: requestEndDate,
            projectionEpoch,
            events
          });
          if (!cached) {
            throw new Error("An older calendar projection was ignored.");
          }
        }
        if (cancelled || controller.signal.aborted) return;
        setCalendarEventsByDate((current) => ({
          ...current,
          ...projectRange(events)
        }));
        setCalendarEventsStatusByDate((current) => ({
          ...current,
          ...Object.fromEntries(dates.map((date) => [date, "ready" as const]))
        }));
      } catch {
        if (cancelled || controller.signal.aborted) return;
        setCalendarEventsStatusByDate((current) => ({
          ...current,
          ...Object.fromEntries(dates.map((date) => [date, "error" as const]))
        }));
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    calendarEventsEnabled,
    calendarEventsRefreshVersion,
    dates,
    offlineRestore,
    startDate,
    storageReady,
    user.timeZone,
    usesReplica
  ]);

  function setCalendarEventPending(eventId: string, pending: boolean): void {
    setCalendarEventPendingIds((current) => {
      const next = new Set(current);
      if (pending) next.add(eventId);
      else next.delete(eventId);
      return next;
    });
  }

  function setCalendarEventDisposition(
    eventId: string,
    plannerDisposition: "visible" | "dismissed" | "task_created"
  ): void {
    setCalendarEventsByDate((current) =>
      Object.fromEntries(
        Object.entries(current).map(([date, events]) => [
          date,
          events.map((event) => (event.id === eventId ? { ...event, plannerDisposition } : event))
        ])
      )
    );
  }

  function focusCalendarEvent(eventId: string, attempts = 12): void {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const control = document.querySelector<HTMLElement>(
          `[data-calendar-event-id="${eventId}"] button:not([disabled])`
        );
        if (control?.getClientRects().length) {
          control.focus();
          return;
        }
        if (attempts > 0) {
          window.setTimeout(() => focusCalendarEvent(eventId, attempts - 1), 50);
        }
      });
    });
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
        await syncReplica();
      } else {
        await loadVisiblePlannerRange({ background: true, force: true });
      }
      focusTask(result.taskId, date);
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
    options: { inlineFailure?: boolean } = {}
  ): Promise<boolean> {
    if (!ensureWritable()) return false;
    const selectedTask = (groups[date] ?? []).find((task) => task.id === taskId);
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
          return currentReplica().patch(taskId, { plannedStartMinutes });
        }
        if (!usesLiveMutationTransport) return { ...selectedTask, plannedStartMinutes };
        return patchTimelineStart(currentTask(selectedTask), plannedStartMinutes);
      });
      confirmMutation(mutationId, saved ? [saved] : []);
      if (usesReplica) void syncReplica();
      if (!options.inlineFailure) {
        setActionAnnouncement(
          plannedStartMinutes === null
            ? `${selectedTask.title} removed from the timeline.`
            : `${selectedTask.title} moved to ${String(Math.floor(plannedStartMinutes / 60)).padStart(2, "0")}:${String(plannedStartMinutes % 60).padStart(2, "0")}.`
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

  const renderBraindumpTask = (task: TaskCardTask) => {
    const plannerTask = task as PlannerTask;
    const taskIndex = Math.max(
      0,
      braindumpTasks.findIndex((candidate) => candidate.id === plannerTask.id)
    );
    return (
      <Fragment key={task.id}>
        <PlanningInsertionSlot
          group={BRAINDUMP_GROUP}
          index={taskIndex}
          disabled={placementControlsDisabled}
        />
        <SortableTask
          task={plannerTask}
          aiSuggestionsEnabled={aiTaskSuggestionsEnabled && !quickAddOffline}
          list={listsById.get(plannerTask.listId ?? "")}
          selectionList={selectedContextList}
          today={today}
          currentMinutes={currentLocalMinutes}
          index={taskIndex}
          group={BRAINDUMP_GROUP}
          readOnly={readOnly}
          selected={
            activeInspectedTask?.id === plannerTask.id || selectedTaskIds.has(plannerTask.id)
          }
          bulkSelected={selectedTaskIds.has(plannerTask.id)}
          selectionTaskIds={selectedVisibleTaskIds}
          contextMenuEnabled={desktopFinePointer}
          contextSelectionCount={selectedTaskIds.size}
          contextSelectionAllCompleted={contextSelectionAllCompleted}
          placementPending={placementControlsDisabled}
          keyboardDragActive={keyboardDragActive}
          dayOptions={taskDayOptions}
          dueOptions={quickAddDueOptions}
          labelOptions={allTaskLabels}
          listOptions={quickAddLists}
          labelsById={allTaskLabelsById}
          labelsLoading={quickAddLabelsLoading}
          labelsOffline={quickAddOffline && !usesReplica}
          listLabelsOffline={mode === "live" && quickAddOffline}
          instructionsId={instructionsId}
          onToggle={(selectedTask, origin) =>
            void toggleTask(selectedTask, { celebrationOrigin: origin })
          }
          onEdit={(selectedTask, event) =>
            handleTaskActivation(selectedTask, BRAINDUMP_GROUP, event)
          }
          onContextMenuOpen={handleTaskContextMenuOpen}
          onCopySelection={copySelectedTasks}
          onDuplicate={duplicateTask}
          duplicateDisabled={readOnly || quickAddOffline || placementControlsDisabled}
          onGroupSelection={openGroupingDialog}
          groupingDisabled={readOnly || quickAddOffline || placementControlsDisabled}
          onToggleSelectionCompletion={toggleSelectedTasksCompletion}
          onMoveSelection={moveSelectedTasks}
          onAssignSelectionList={assignSelectedTasksToList}
          onAddSelectionLabel={addLabelToSelectedTasks}
          onSetSelectionPriority={setSelectedTasksPriority}
          onSetSelectionDue={setSelectedTasksDueDate}
          onMove={moveTaskToGroup}
          onUpdate={updateTask}
          onSetDue={setTaskDue}
          onSetStatus={setTaskStatus}
          onToggleLabel={toggleTaskLabel}
          onAssignList={assignTaskOrganization}
          renderRecurrenceControl={(disabled) => renderTaskRecurrenceControl(plannerTask, disabled)}
          renderChecklistControl={(disabled) => renderTaskChecklistControl(plannerTask, disabled)}
        />
        {!plannerTask.completed && plannerTask.id === activeBraindumpTasks.at(-1)?.id ? (
          <PlanningInsertionSlot
            group={BRAINDUMP_GROUP}
            index={taskIndex + 1}
            disabled={placementControlsDisabled}
            terminal
          />
        ) : null}
      </Fragment>
    );
  };
  const braindumpTerminalIndex = activeBraindumpTasks.length
    ? Math.max(
        0,
        braindumpTasks.findIndex((candidate) => candidate.id === activeBraindumpTasks.at(-1)?.id) +
          1
      )
    : 0;

  function renderWeeklyBacklogColumn(weekStart: string, collapsible: boolean) {
    const group = weeklyBacklogGroup(weekStart);
    const tasks = groups[group] ?? [];
    const loaded = usesReplica ? storageReady : mode !== "live" || loadedDates.has(weekStart);
    const failed = !loaded && failedDates.has(weekStart);
    const loading = !loaded && (loadingDates.has(weekStart) || !failed);
    const failureMessage = plannerRangeFailureMessage({
      destination: "backlog",
      loaded,
      failed
    });
    const remainingMinutes = loaded ? calculateRemainingMinutes(tasks) : null;
    const expanded = !collapsible || expandedDesktopBacklogWeeks.has(weekStart);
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

    if (!expanded) {
      return (
        <div
          key={group}
          data-week-backlog-boundary={weekStart}
          data-week-backlog-expanded="false"
          className="hidden h-full w-[5.25rem] shrink-0 items-start border-l border-border pl-2 md:flex md:snap-start"
        >
          {canExpand ? (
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
          )}
        </div>
      );
    }

    return (
      <div
        key={group}
        data-week-backlog-boundary={weekStart}
        data-week-backlog-expanded="true"
        className={cn(
          "min-h-0 w-full max-w-full shrink-0 md:h-full md:w-[18rem] md:snap-start 2xl:w-[19.5rem]",
          collapsible ? "hidden md:block" : showWeeklyBacklog ? "block" : "hidden md:block"
        )}
      >
        <DropZone
          id={group}
          controlsId={panelId}
          label={`Weekly backlog for ${accessibleWeekStart}`}
          dimension="planning"
          terminalIndex={tasks.length}
          busy={loading}
          disabled={
            placementControlsDisabled ||
            !loaded ||
            (!collapsible &&
              isNarrowViewport &&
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
              collapsible ? (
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
              ) : undefined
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
            composerValue={taskCreationDrafts.contextualDraft(group).value}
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
            renderTask={(task, index) => (
              <Fragment key={task.id}>
                <PlanningInsertionSlot
                  group={group}
                  index={index}
                  disabled={placementControlsDisabled || !loaded}
                />
                <SortableTask
                  task={task as PlannerTask}
                  aiSuggestionsEnabled={aiTaskSuggestionsEnabled && !quickAddOffline}
                  list={listsById.get((task as PlannerTask).listId ?? "")}
                  selectionList={selectedContextList}
                  today={today}
                  currentMinutes={currentLocalMinutes}
                  index={index}
                  group={group}
                  readOnly={readOnly || !loaded}
                  selected={activeInspectedTask?.id === task.id || selectedTaskIds.has(task.id)}
                  bulkSelected={selectedTaskIds.has(task.id)}
                  selectionTaskIds={selectedVisibleTaskIds}
                  contextMenuEnabled={desktopFinePointer}
                  contextSelectionCount={selectedTaskIds.size}
                  contextSelectionAllCompleted={contextSelectionAllCompleted}
                  placementPending={placementControlsDisabled}
                  keyboardDragActive={keyboardDragActive}
                  dayOptions={taskDayOptions}
                  dueOptions={quickAddDueOptions}
                  labelOptions={allTaskLabels}
                  listOptions={quickAddLists}
                  labelsById={allTaskLabelsById}
                  labelsLoading={quickAddLabelsLoading}
                  labelsOffline={quickAddOffline && !usesReplica}
                  listLabelsOffline={mode === "live" && quickAddOffline}
                  instructionsId={instructionsId}
                  onToggle={(selectedTask, origin) =>
                    void toggleTask(selectedTask as PlannerTask, {
                      celebrationOrigin: origin
                    })
                  }
                  onEdit={(selectedTask, event) =>
                    handleTaskActivation(selectedTask as PlannerTask, group, event)
                  }
                  onContextMenuOpen={handleTaskContextMenuOpen}
                  onCopySelection={copySelectedTasks}
                  onDuplicate={duplicateTask}
                  duplicateDisabled={readOnly || quickAddOffline || placementControlsDisabled}
                  onGroupSelection={openGroupingDialog}
                  groupingDisabled={readOnly || quickAddOffline || placementControlsDisabled}
                  onToggleSelectionCompletion={toggleSelectedTasksCompletion}
                  onMoveSelection={moveSelectedTasks}
                  onAssignSelectionList={assignSelectedTasksToList}
                  onAddSelectionLabel={addLabelToSelectedTasks}
                  onSetSelectionPriority={setSelectedTasksPriority}
                  onSetSelectionDue={setSelectedTasksDueDate}
                  onMove={(selectedTask, destination) =>
                    moveTaskToGroup(selectedTask as PlannerTask, destination)
                  }
                  onUpdate={(selectedTask, values) =>
                    updateTask(selectedTask as PlannerTask, values)
                  }
                  onToggleLabel={(selectedTask, label, isSelected) =>
                    toggleTaskLabel(selectedTask as PlannerTask, label, isSelected)
                  }
                  onAssignList={(selectedTask, listId) =>
                    assignTaskOrganization(selectedTask as PlannerTask, listId)
                  }
                  onSetDue={(selectedTask, dueDate, dueTime) =>
                    setTaskDue(selectedTask as PlannerTask, dueDate, dueTime)
                  }
                  onSetStatus={setTaskStatus}
                  renderRecurrenceControl={(disabled) =>
                    renderTaskRecurrenceControl(task as PlannerTask, disabled)
                  }
                  renderChecklistControl={(disabled) =>
                    renderTaskChecklistControl(task as PlannerTask, disabled)
                  }
                />
                {index === tasks.length - 1 ? (
                  <PlanningInsertionSlot
                    group={group}
                    index={tasks.length}
                    disabled={placementControlsDisabled || !loaded}
                    terminal
                  />
                ) : null}
              </Fragment>
            )}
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
      </div>
    );
  }

  const desktopBraindumpCollapsed = braindumpCollapsed && !isNarrowViewport;

  if (!replicaStartupReady) return <PlannerLoadingSkeleton />;

  return (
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
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <div
        ref={plannerSelectionScopeRef}
        className="uredan-app-canvas flex min-h-[calc(100dvh-4rem-env(safe-area-inset-top))] flex-col text-foreground md:h-[calc(100dvh-4rem-env(safe-area-inset-top))] md:min-h-0 md:overflow-hidden"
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

        <ProductShellCenter>
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Go to previous week"
              onClick={() => shiftWeek(-1)}
            >
              <ChevronLeftIcon />
            </Button>
            <button
              data-planner-range-control
              type="button"
              onClick={returnToToday}
              title="Return to this week and Today"
              className="min-w-0 rounded-md px-3 py-2 text-center outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:min-w-36"
            >
              <span className="block truncate text-sm font-semibold">{weekLabel}</span>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Go to next week"
              onClick={() => shiftWeek(1)}
            >
              <ChevronRightIcon />
            </Button>
          </>
        </ProductShellCenter>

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

            {plannerMode === "tasks" ? (
              <Button
                ref={timelinePanelToggleRef}
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Timeline"
                aria-expanded={timelinePanelOpen}
                aria-controls="planner-timeline-panel"
                title="Timeline"
                className="hidden md:inline-flex"
                onClick={() => {
                  setShowWeeklyBacklog(false);
                  setTimelinePanelOpen((current) => {
                    const next = !current;
                    if (next) requestAnimationFrame(() => syncTimelinePanelDateToScroll());
                    return next;
                  });
                }}
              >
                <CalendarClockIcon aria-hidden="true" />
              </Button>
            ) : null}

            <Button
              data-quick-add-trigger
              type="button"
              size="sm"
              onClick={openSelectedTaskComposer}
              disabled={readOnly || !selectedPlannerGroupLoaded}
              className="hidden sm:inline-flex"
            >
              <PlusIcon />
              New task
              <span className="text-[0.625rem] opacity-70">Q</span>
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger
                className="grid size-9 place-content-center rounded-full border border-border bg-muted text-xs font-semibold outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Open account menu for ${user.email}`}
              >
                {userInitials}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>
                  <span className="block max-w-52 truncate text-foreground">
                    {user.name || "Your account"}
                  </span>
                  <span className="block max-w-52 truncate font-normal">{user.email}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={openPricing}>
                  <CreditCardIcon />
                  Plans and billing
                </DropdownMenuItem>
                <DropdownMenuItem onClick={openSettings}>
                  <SettingsIcon />
                  Settings
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => void signOut()}>
                  <LogOutIcon />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        </ProductShellActions>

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
              listLabelsOffline={quickAddOffline}
              onSubmit={createQuickTask}
            />
          </QuickAddPopup>
        ) : null}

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

        <main className="mx-auto flex w-full max-w-[192rem] flex-col gap-3 pb-[calc(5.25rem+env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] pt-0 sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))] md:min-h-0 md:flex-1 md:pb-4 md:pt-3">
          {billingMode === "live" && entitlement.state !== "active" ? (
            <TrialBanner
              status={entitlement.state}
              trialEndsAt={entitlement.trialEndsAt}
              onUpgrade={openPricing}
              compact
            />
          ) : null}

          {usesReplica && replicaSnapshot ? (
            <PlannerSyncNotice
              phase={replicaSnapshot.phase}
              pendingCount={replicaSnapshot.pendingCount}
              conflictCount={replicaSnapshot.conflicts.length}
              storageError={replicaSnapshot.storageError}
              onRetry={retryReplicaSync}
              onReview={reviewReplicaConflicts}
            />
          ) : null}

          <nav
            aria-label="Choose a planning list"
            className={cn(
              "sticky top-[calc(4rem+env(safe-area-inset-top))] z-30 -mx-2 flex border-b border-border bg-background/80 backdrop-blur-xl md:hidden",
              (mobileView !== "planner" || activeInspectedTask) && "hidden"
            )}
          >
            <div className="shrink-0 border-r border-border px-2 py-2">
              <button
                type="button"
                aria-label={`Weekly backlog for ${format(parseISO(startDate), "MMMM d, yyyy")}`}
                aria-description={
                  backlogRemainingMinutes === null
                    ? "Planned time loading"
                    : `${formatPlannedDuration(backlogRemainingMinutes, "long")} remaining planned time`
                }
                aria-current={showWeeklyBacklog ? "page" : undefined}
                onClick={() => {
                  setShowWeeklyBacklog(true);
                  setMobileView("planner");
                }}
                className={cn(
                  "w-[5.25rem] rounded-lg px-3 py-2.5 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  showWeeklyBacklog
                    ? "bg-primary text-primary-foreground"
                    : "bg-transparent text-muted-foreground hover:bg-accent"
                )}
              >
                <span className="block text-xs font-semibold">Backlog</span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 block text-[0.6875rem] tabular-nums",
                    showWeeklyBacklog ? "text-primary-foreground/75" : "text-muted-foreground"
                  )}
                >
                  {backlogRemainingMinutes === null
                    ? "—"
                    : formatPlannedDuration(backlogRemainingMinutes)}
                </span>
              </button>
            </div>
            <div
              ref={mobileDayStripRef}
              data-mobile-day-strip
              className="scrollbar-none flex min-w-0 flex-1 snap-x gap-1 overflow-x-auto px-2 py-2"
            >
              {mobileDates.map((date) => {
                const active = !showWeeklyBacklog && date === selectedDate;
                const dateLoaded = mode !== "live" || loadedDates.has(date);
                const dayTasks = groups[date] ?? [];
                const dayPreviews = plannedRepeatPreviewsByDate[date] ?? [];
                const remainingMinutes = dateLoaded
                  ? calculateRemainingMinutes(dayTasks) + calculatePlannedRepeatMinutes(dayPreviews)
                  : null;
                const timeBreakdownItems = dateLoaded
                  ? (dayTimeBreakdownItemsByDate[date] ?? [])
                  : [];
                const accessibleRemainingTime =
                  remainingMinutes === null
                    ? "Planned time loading"
                    : `${formatPlannedDuration(remainingMinutes, "long")} remaining planned time`;
                const mobileDateContent = (
                  <>
                    <span className="block text-xs font-semibold">
                      {getPlannerDayLabel(date, today)}
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "mt-0.5 block text-[0.6875rem] font-normal tabular-nums",
                        active ? "text-primary-foreground/75" : "text-muted-foreground"
                      )}
                    >
                      {remainingMinutes === null ? "—" : formatPlannedDuration(remainingMinutes)}
                    </span>
                  </>
                );
                return (
                  <div
                    key={date}
                    data-mobile-planner-date={date}
                    className={cn(
                      "min-w-28 snap-start rounded-lg transition-colors motion-reduce:transition-none",
                      active
                        ? "bg-primary text-primary-foreground"
                        : "bg-transparent text-muted-foreground"
                    )}
                  >
                    {active && remainingMinutes !== null ? (
                      <DayTimeBreakdown
                        dateLabel={dateLabels[date] ?? date}
                        items={timeBreakdownItems}
                        totalMinutes={remainingMinutes}
                        align="center"
                        triggerContent={mobileDateContent}
                        triggerAriaLabel={dateLabels[date] ?? date}
                        triggerAriaDescription={`${accessibleRemainingTime}. Show task progress`}
                        triggerAriaCurrent="date"
                        openOnHover={false}
                        triggerClassName="min-h-11 w-full flex-col rounded-lg bg-primary px-2 text-center text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
                      />
                    ) : (
                      <button
                        type="button"
                        aria-label={dateLabels[date] ?? date}
                        aria-description={accessibleRemainingTime}
                        aria-current={active ? "date" : undefined}
                        disabled={active}
                        onClick={() => {
                          selectPlannerDate(date);
                        }}
                        className={cn(
                          "min-h-11 w-full rounded-lg px-2 text-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default motion-reduce:transition-none",
                          active
                            ? "bg-primary text-primary-foreground"
                            : "hover:bg-accent hover:text-accent-foreground"
                        )}
                      >
                        {mobileDateContent}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </nav>

          {plannerMode === "timeline" && mobileView === "planner" && !activeInspectedTask ? (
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
                  disabled={readOnly || placementControlsDisabled || !selectedPlannerGroupLoaded}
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
              onCreateTaskFromEvent={(event) => createTaskFromCalendarEvent(event, selectedDate)}
              onChangeStart={async (taskId, startMinutes) => {
                await setTimelineStart(taskId, startMinutes);
              }}
              onChangeDuration={setTimelineDuration}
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
          <div
            className={cn(
              "min-h-0 min-w-0 md:relative md:flex-1",
              plannerMode === "timeline" ? "hidden" : "block md:flex"
            )}
          >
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
              onScroll={handlePlannerScroll}
              className={cn(
                "-mx-2 overflow-x-auto overscroll-x-contain px-2 pb-2 sm:-mx-4 sm:px-4 md:min-h-0 md:min-w-0 md:flex-1 md:flex-col",
                desktopFinePointer &&
                  "data-[planner-panning]:cursor-grabbing data-[planner-panning]:select-none data-[planner-panning]:[&_*]:cursor-grabbing",
                "md:flex"
              )}
            >
              {plannerMode === "tasks" ? (
                <div
                  data-planner-layout
                  className={cn(
                    "grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-3 md:h-full md:w-max",
                    desktopBraindumpCollapsed
                      ? "md:grid-cols-[max-content]"
                      : "md:grid-cols-[20rem_max-content]"
                  )}
                >
                  {!desktopBraindumpCollapsed ? (
                    <DropZone
                      id={BRAINDUMP_GROUP}
                      label="Braindump"
                      dimension="planning"
                      terminalIndex={braindumpTerminalIndex}
                      leftRail
                      disabled={
                        placementControlsDisabled ||
                        (isNarrowViewport && mobileView !== "braindump")
                      }
                      className={cn(
                        "md:sticky md:left-0 md:top-[5.75rem] md:z-30 md:block md:h-full md:min-h-0",
                        mobileView === "braindump" ? "block" : "hidden"
                      )}
                    >
                      <BraindumpPanel
                        id="planner-desktop-braindump"
                        destinationId={BRAINDUMP_GROUP}
                        tasks={activeBraindumpTasks.map((task) =>
                          taskCardProjection(task, today, listsById.get(task.listId ?? ""))
                        )}
                        completedTasks={completedBraindumpTasks.map((task) =>
                          taskCardProjection(task, today, listsById.get(task.listId ?? ""))
                        )}
                        completedStatus={completedBraindumpStatus}
                        onLoadCompleted={loadCompletedBraindump}
                        onClose={isNarrowViewport ? undefined : collapseBraindump}
                        footer={
                          showRangePagination ? (
                            currentRangePagination.exhaustedByUser ? (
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
                            )
                          ) : null
                        }
                        readOnly={readOnly}
                        onAddTask={(title, options, operationKeys) =>
                          createContextualTask(BRAINDUMP_GROUP, title, options, operationKeys)
                        }
                        composerDueOptions={quickAddDueOptions}
                        composerValue={taskCreationDrafts.contextualDraft(BRAINDUMP_GROUP).value}
                        onComposerDraftChange={(value) =>
                          taskCreationDrafts.setContextualDraft(BRAINDUMP_GROUP, value)
                        }
                        composerOperation={
                          taskCreationDrafts.contextualDraft(BRAINDUMP_GROUP).operation
                        }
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
                        renderTask={renderBraindumpTask}
                        renderCompletedTask={renderBraindumpTask}
                        className="h-full md:min-h-0"
                      />
                    </DropZone>
                  ) : null}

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
                        const dayTasks = groups[date] ?? [];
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
                                <p
                                  role="status"
                                  className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground"
                                >
                                  Loading calendar events…
                                </p>
                              ) : null}
                              {dateCalendarStatus === "error" ? (
                                <p
                                  role="alert"
                                  className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground"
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
                        return [
                          date === getPlannerWeekStart(date)
                            ? renderWeeklyBacklogColumn(date, date !== startDate)
                            : null,
                          <DropZone
                            key={date}
                            id={date}
                            label={dateLabels[date] ?? date}
                            dimension="planning"
                            terminalIndex={dayTasks.length}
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
                            className={cn(
                              "min-h-0 w-full max-w-full shrink-0 md:h-full md:w-[18rem] md:snap-start 2xl:w-[19.5rem]",
                              !showWeeklyBacklog && date === selectedDate
                                ? "block"
                                : "hidden md:block"
                            )}
                          >
                            <DayColumn
                              destinationId={date}
                              dateLabel={getPlannerDayLabel(date, today)}
                              dateSubLabel={format(parseISO(date), "MMMM d")}
                              dateAccessibleLabel={dateLabels[date] ?? date}
                              tasks={dayTasks}
                              calendarEvents={calendarEventContent}
                              plannedRepeatPreviews={
                                dateLoaded ? plannedRepeatPreviewsByDate[date] : undefined
                              }
                              timeBreakdownItems={
                                dateLoaded ? (dayTimeBreakdownItemsByDate[date] ?? []) : []
                              }
                              remainingMinutes={
                                dateLoaded
                                  ? calculateRemainingMinutes(dayTasks) +
                                    calculatePlannedRepeatMinutes(
                                      plannedRepeatPreviewsByDate[date] ?? []
                                    )
                                  : null
                              }
                              headerAction={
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
                              }
                              isToday={date === today}
                              isPast={date < today}
                              readOnly={readOnly || !dateLoaded}
                              onSwipePrevious={
                                isNarrowViewport ? () => shiftSelectedDay(-1) : undefined
                              }
                              onSwipeNext={isNarrowViewport ? () => shiftSelectedDay(1) : undefined}
                              onAddTask={
                                dateLoaded
                                  ? (title, options, operationKeys) =>
                                      createContextualTask(date, title, options, operationKeys)
                                  : undefined
                              }
                              composerDueOptions={quickAddDueOptions}
                              composerValue={taskCreationDrafts.contextualDraft(date).value}
                              onComposerDraftChange={(value) =>
                                taskCreationDrafts.setContextualDraft(date, value)
                              }
                              composerOperation={taskCreationDrafts.contextualDraft(date).operation}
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
                              renderTask={(task, index) => (
                                <Fragment key={task.id}>
                                  <PlanningInsertionSlot
                                    group={date}
                                    index={index}
                                    disabled={placementControlsDisabled || !dateLoaded}
                                  />
                                  <SortableTask
                                    task={task as PlannerTask}
                                    aiSuggestionsEnabled={
                                      aiTaskSuggestionsEnabled && !quickAddOffline
                                    }
                                    list={listsById.get((task as PlannerTask).listId ?? "")}
                                    selectionList={selectedContextList}
                                    today={today}
                                    currentMinutes={currentLocalMinutes}
                                    index={index}
                                    group={date}
                                    readOnly={readOnly || !dateLoaded}
                                    deemphasized={date < today}
                                    selected={
                                      activeInspectedTask?.id === task.id ||
                                      selectedTaskIds.has(task.id)
                                    }
                                    bulkSelected={selectedTaskIds.has(task.id)}
                                    selectionTaskIds={selectedVisibleTaskIds}
                                    contextMenuEnabled={desktopFinePointer}
                                    contextSelectionCount={selectedTaskIds.size}
                                    contextSelectionAllCompleted={contextSelectionAllCompleted}
                                    placementPending={placementControlsDisabled}
                                    keyboardDragActive={keyboardDragActive}
                                    dayOptions={taskDayOptions}
                                    dueOptions={quickAddDueOptions}
                                    labelOptions={allTaskLabels}
                                    listOptions={quickAddLists}
                                    labelsById={allTaskLabelsById}
                                    labelsLoading={quickAddLabelsLoading}
                                    labelsOffline={quickAddOffline && !usesReplica}
                                    listLabelsOffline={mode === "live" && quickAddOffline}
                                    instructionsId={instructionsId}
                                    onToggle={(selectedTask, origin) =>
                                      void toggleTask(selectedTask as PlannerTask, {
                                        celebrationOrigin: origin
                                      })
                                    }
                                    onEdit={(selectedTask, event) =>
                                      handleTaskActivation(selectedTask as PlannerTask, date, event)
                                    }
                                    onContextMenuOpen={handleTaskContextMenuOpen}
                                    onCopySelection={copySelectedTasks}
                                    onDuplicate={duplicateTask}
                                    duplicateDisabled={
                                      readOnly || quickAddOffline || placementControlsDisabled
                                    }
                                    onGroupSelection={openGroupingDialog}
                                    groupingDisabled={
                                      readOnly || quickAddOffline || placementControlsDisabled
                                    }
                                    onToggleSelectionCompletion={toggleSelectedTasksCompletion}
                                    onMoveSelection={moveSelectedTasks}
                                    onAssignSelectionList={assignSelectedTasksToList}
                                    onAddSelectionLabel={addLabelToSelectedTasks}
                                    onSetSelectionPriority={setSelectedTasksPriority}
                                    onSetSelectionDue={setSelectedTasksDueDate}
                                    onMove={(selectedTask, destination) =>
                                      moveTaskToGroup(selectedTask as PlannerTask, destination)
                                    }
                                    onUpdate={(selectedTask, values) =>
                                      updateTask(selectedTask as PlannerTask, values)
                                    }
                                    onSetScheduledTime={async (
                                      selectedTask,
                                      plannedStartMinutes
                                    ) => {
                                      const saved = await setTimelineStart(
                                        selectedTask.id,
                                        plannedStartMinutes,
                                        date,
                                        { inlineFailure: true }
                                      );
                                      if (!saved) {
                                        throw new Error(
                                          "The scheduled time could not be changed. Try again."
                                        );
                                      }
                                    }}
                                    onToggleLabel={(selectedTask, label, isSelected) =>
                                      toggleTaskLabel(
                                        selectedTask as PlannerTask,
                                        label,
                                        isSelected
                                      )
                                    }
                                    onAssignList={(selectedTask, listId) =>
                                      assignTaskOrganization(selectedTask as PlannerTask, listId)
                                    }
                                    onSetDue={(selectedTask, dueDate, dueTime) =>
                                      setTaskDue(selectedTask as PlannerTask, dueDate, dueTime)
                                    }
                                    onSetStatus={setTaskStatus}
                                    renderRecurrenceControl={(disabled) =>
                                      renderTaskRecurrenceControl(task as PlannerTask, disabled)
                                    }
                                    renderChecklistControl={(disabled) =>
                                      renderTaskChecklistControl(task as PlannerTask, disabled)
                                    }
                                  />
                                  {index === dayTasks.length - 1 ? (
                                    <PlanningInsertionSlot
                                      group={date}
                                      index={dayTasks.length}
                                      disabled={placementControlsDisabled || !dateLoaded}
                                      terminal
                                    />
                                  ) : null}
                                </Fragment>
                              )}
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
                  onCreateTaskFromEvent={(event) =>
                    createTaskFromCalendarEvent(event, selectedDate)
                  }
                  onChangeStart={async (taskId, startMinutes) => {
                    await setTimelineStart(taskId, startMinutes, selectedDate);
                  }}
                  onChangeDuration={(taskId, durationMinutes) =>
                    setTimelineDuration(taskId, durationMinutes, selectedDate)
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

        <Dialog
          open={Boolean(activeInspectedTask)}
          onOpenChange={(open) => {
            if (!open && activeInspectedTask) closeInspector();
          }}
        >
          {activeInspectedTask ? (
            <DialogContent
              data-task-details-dialog
              aria-modal="true"
              showCloseButton={false}
              className="gap-0 overflow-hidden p-0 max-md:left-0 max-md:top-0 max-md:h-[100dvh] max-md:max-h-none max-md:w-full max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none max-md:border-0 max-md:pb-[env(safe-area-inset-bottom)] max-md:pt-[env(safe-area-inset-top)] md:h-[min(46rem,calc(100dvh-3rem))] md:max-h-[calc(100dvh-3rem)] md:max-w-2xl"
            >
              <DialogTitle className="sr-only">
                Task details for {activeInspectedTask.title}
              </DialogTitle>
              <TaskInspector
                key={inspectedTask?.id ?? activeInspectedTask.id}
                task={activeInspectedTask}
                today={today}
                timeZone={user.timeZone}
                mode={mode}
                online={mode === "mock" || offlineQuickAdd.online}
                ownerId={mode === "live" ? (user.id ?? null) : null}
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
                prepareTask={prepareTaskForCanonicalMutation}
                onSuggestDuration={
                  aiTaskSuggestionsEnabled && !quickAddOffline && !readOnly
                    ? async () => {
                        const result = await requestTaskSuggestion({
                          kind: "duration",
                          taskId: activeInspectedTask.id,
                          expectedVersion: activeInspectedTask.version ?? 0
                        });
                        if (result.kind !== "duration") {
                          throw new Error("Unexpected suggestion");
                        }
                        return result.minutes;
                      }
                    : undefined
                }
                onSuggestLabels={
                  aiTaskSuggestionsEnabled && !quickAddOffline && !readOnly
                    ? async () => {
                        const result = await requestTaskSuggestion({
                          kind: "labels",
                          taskId: activeInspectedTask.id,
                          expectedVersion: activeInspectedTask.version ?? 0
                        });
                        if (result.kind !== "labels") {
                          throw new Error("Unexpected suggestion");
                        }
                        return result.labels.map(({ id }) => id);
                      }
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
                onAssignList={assignTaskOrganization}
                labelOptions={allTaskLabels}
                onSetLabels={setInspectorTaskLabels}
                onAdvancedMetadataChange={updateAdvancedTaskMetadata}
                onTaskCreated={mergeChecklistCreatedTask}
                onToggleComplete={(task, origin) =>
                  toggleTask(task, {
                    celebrationOrigin: origin,
                    focusFailure: false,
                    notifyFailure: false
                  })
                }
                onDelete={requestDeleteTask}
              />
            </DialogContent>
          ) : null}
        </Dialog>

        {!activeInspectedTask ? (
          <div
            data-mobile-planner-actions
            className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] z-30 flex items-center gap-2 md:hidden"
          >
            {plannerMode === "tasks" && mobileView === "planner" && !showWeeklyBacklog ? (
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

        {readOnly && !activeInspectedTask ? (
          <button
            type="button"
            onClick={openPricing}
            className="fixed bottom-[calc(5.4rem+env(safe-area-inset-bottom))] left-[max(1rem,env(safe-area-inset-left))] z-30 inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-3 py-2 text-xs font-medium shadow-md outline-none focus-visible:ring-2 focus-visible:ring-ring md:hidden"
          >
            <SparklesIcon className="size-3.5" aria-hidden="true" />
            Restore access
          </button>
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
          open={syncReviewOpen}
          conflicts={replicaSnapshot?.conflicts ?? []}
          canRetryReadOnly={!readOnly}
          onOpenChange={updateSyncReviewOpen}
          onDiscard={discardSyncConflict}
          onRetry={retrySyncConflict}
        />

        <PlannerSignOutDialog
          open={signOutRecoveryOpen}
          pendingCount={replicaSnapshot?.pendingCount ?? 0}
          conflictCount={replicaSnapshot?.conflicts.length ?? 0}
          signingOut={signingOut}
          error={signOutError}
          onOpenChange={updateSignOutRecoveryOpen}
          onDiscardAndSignOut={discardAndSignOut}
        />

        <PricingDialog
          open={pricingOpen}
          loadingPlan={loadingPlan}
          billingAvailable={billingMode !== "disabled"}
          onOpenChange={updatePricingOpen}
          onSelectPlan={selectPlan}
        />
      </div>
    </DragDropProvider>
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
