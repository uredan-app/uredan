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
  orderScheduledTasksChronologically,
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
import { dateInTimeZone } from "@/lib/zoned-date";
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
import type { BackgroundRefreshFocusSnapshot } from "@/lib/background-refresh-focus";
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
import { taskListIdentityProps } from "@/lib/task-list-presentation";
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

import { PRICING_DIALOG_NOTIFICATION_TOASTER_ID, PricingDialog } from "../pricing-dialog";
import type { CreateTaskInput, PlannerClientProps, UpdateTaskInput } from "../planner-types";
import { PlannerSignOutDialog } from "../planner-sign-out-dialog";
import { PlannerSyncConflictDialog } from "../planner-sync-conflict-dialog";
import { PlannerSyncNotice } from "../planner-sync-notice";
import { PlannerLoadingSkeleton } from "../planner-loading-skeleton";
import { TaskInspector } from "../task-inspector";
import { TaskAdvancedProperties } from "../task-advanced-properties";
import { ThemePreferenceSync, useThemeRuntime } from "../theme-runtime";
import { WeeklyReviewStep } from "../weekly-review-step";
import { TASK_CLIENT_PRIORITY_OPTIONS } from "../task-client/task-client-priority";
import { readPlannerJson } from "../task-client/task-client-request";
import {
  captureTaskClientBackgroundFocus,
  findTaskClientBackgroundFocusTarget,
  hasStableTaskClientFocus
} from "../task-client/task-client-background-focus";
export type TaskGroups = PlannerTaskGroups;
export type PlannerMode = "tasks" | "timeline";
export type TaskDragDimension = "organization" | "planning";

export type PlannerRangeRequest = {
  key: string;
  controller: AbortController;
  promise: Promise<boolean>;
};

export type PlannerRangePagination = {
  key: string;
  nextCursor: string | null;
  loading: boolean;
  exhaustedByUser: boolean;
};

export type PlannerRangePageRequest = {
  key: string;
  cursor: string;
};

export type PlannerBackgroundFocusSnapshot = {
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

export function minutesInTimeZone(timeZone: string, instant = new Date()): number {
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

export function completedAtMinutesForPlannedDate(
  timeZone: string,
  plannedDate: string,
  instant: Date
): number {
  const minutes = minutesInTimeZone(timeZone, instant);
  const following = format(addDays(parseISO(plannedDate), 1), "yyyy-MM-dd");
  return dateInTimeZone(instant, timeZone) === following && minutes === 0 ? 1440 : minutes;
}

export type TaskDragData = {
  taskId: string;
  taskIds: string[];
  title: string;
  group: string;
  dimension: TaskDragDimension;
  cardHeight?: number;
};

export type TimelineDropData = {
  timelineDate: string;
  timelineStartMinutes: number;
};

export type TaskOrganizationList = QuickAddListOption & {
  version: number;
};

export const LOCAL_STORAGE_VERSION = 1;
export const PLANNER_RECYCLE_DAYS = 7;
export const PLANNER_SCROLL_EDGE_PX = 160;
// Keep this at the day-rail gap so mounted earlier columns remain outside the viewport.
export const PLANNER_DATE_ALIGNMENT_INSET_PX = 12;
export const PLANNER_LEADING_DATE_PROBE_PX = 72;
export const BULK_PRIORITY_OPTIONS = TASK_CLIENT_PRIORITY_OPTIONS;
export const PLANNER_PAN_DISTANCE_PX = 5;
export const PLANNER_NOTIFICATION_IDS = [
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
export const SORTABLE_TASK_PLUGINS = [SortableKeyboardPlugin];
export { TASK_DRAG_INTERACTIVE_SELECTOR } from "@/lib/task-drag";
export const PLANNER_SELECTION_EXCLUDED_SELECTOR =
  'a, button, input, textarea, select, summary, label, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [data-task-id]';
export const PLANNER_PAN_EXCLUDED_SELECTOR =
  'a, button, input, textarea, select, summary, label, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [data-task-id], [data-planner-left-rail], [data-no-planner-pan]';
export const PLANNER_TABBABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

export type PlannerPanOrigin = {
  pointerId: number;
  startX: number;
  startY: number;
  startScrollLeft: number;
  panning: boolean;
};

export function isVisibleTabStop(element: HTMLElement): boolean {
  if (element.tabIndex < 0 || element.closest("[inert]")) return false;
  if (element.getClientRects().length === 0) return false;
  const style = window.getComputedStyle(element);
  return style.visibility !== "hidden" && style.display !== "none";
}

export function plannerVisibleRailEdge(container: HTMLElement): number {
  const containerRect = container.getBoundingClientRect();
  const pinnedRail = container.querySelector<HTMLElement>("[data-planner-left-rail]");
  // Sticky Braindump is inside the scroller; Quick Links sit outside it, so the
  // scroller's left edge is already the first visible planner column edge.
  return pinnedRail?.getBoundingClientRect().right ?? containerRect.left;
}

export function plannerAlignmentAnchorLeft(container: HTMLElement): number {
  return plannerVisibleRailEdge(container) + PLANNER_DATE_ALIGNMENT_INSET_PX;
}

export function leadingPlannerAlignmentGroup(container: HTMLElement): string | null {
  const anchorLeft = plannerAlignmentAnchorLeft(container);
  const nodes = container.querySelectorAll<HTMLElement>(
    "[data-planner-alignment-group], [data-task-group]"
  );
  for (const node of nodes) {
    const group = node.dataset.plannerAlignmentGroup ?? node.dataset.taskGroup;
    if (!group || group === BRAINDUMP_GROUP) continue;
    if (node.getBoundingClientRect().left >= anchorLeft - 1) return group;
  }
  return null;
}

export function plannerKeyboardAnchorLeft(container: HTMLElement): number {
  return plannerVisibleRailEdge(container);
}

export function plannerGroupIsHiddenLeft(element: HTMLElement, container: HTMLElement): boolean {
  const group = element.closest<HTMLElement>("[data-task-group]");
  if (!group) return false;
  const bounds = group.getBoundingClientRect();
  const anchorLeft = plannerKeyboardAnchorLeft(container);
  return group.dataset.taskGroup === BRAINDUMP_GROUP
    ? bounds.right <= anchorLeft + 1
    : bounds.left < anchorLeft - 1;
}

export function leadingVisiblePlannerDay(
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

export function plannerDayEntryTarget(day: HTMLElement): HTMLElement | null {
  return (
    Array.from(
      day.querySelectorAll<HTMLElement>(
        "[data-task-composer-title]:not([disabled]), [data-task-composer] input:not([disabled])"
      )
    ).find(isVisibleTabStop) ??
    Array.from(day.querySelectorAll<HTMLElement>(PLANNER_TABBABLE_SELECTOR)).find(
      isVisibleTabStop
    ) ??
    day.querySelector<HTMLElement>('[data-slot="day-column"]')
  );
}

export function focusLeadingVisiblePlannerDay(
  container: HTMLElement,
  dates: readonly string[]
): boolean {
  const leadingDay = leadingVisiblePlannerDay(container, dates);
  if (!leadingDay) return false;

  const target = plannerDayEntryTarget(leadingDay);
  if (!target) return false;
  target.focus({ preventScroll: true });
  return true;
}

export function pointerTargetsNativeScrollbar(target: Element, clientX: number, clientY: number) {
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

export const leftRailCollisionDetector = createLivePointerCollisionDetector(20, {
  keyboardLeftTarget: true,
  ignoreSourceGroup: BRAINDUMP_GROUP
});
export const planningInsertionCollisionDetector = createLivePointerCollisionDetector(22, {
  pointerOnly: true,
  verticalHitSlop: 6
});

export function plannerRangeKey(startDate: string, days: number): string {
  return `${startDate}:${days}`;
}

export function capturePlannerBackgroundFocus(): PlannerBackgroundFocusSnapshot | null {
  const activeElement = document.activeElement;
  if (!(activeElement instanceof HTMLElement)) return null;

  const focus = captureTaskClientBackgroundFocus(
    {
      itemSelector: "[data-task-view]",
      itemDataAttribute: "taskView",
      groupSelector: "[data-task-group]"
    },
    activeElement
  );
  if (!focus) return null;
  const group = activeElement.closest<HTMLElement>("[data-task-group]");

  return {
    focus,
    group: group?.dataset.taskGroup ?? null,
    groupElement: group
  };
}

export function restorePlannerBackgroundFocus(snapshot: PlannerBackgroundFocusSnapshot): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (hasStableTaskClientFocus()) return;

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
      const targetView = findTaskClientBackgroundFocusTarget(
        snapshot.focus,
        {
          itemSelector: "[data-task-view]",
          itemDataAttribute: "taskView"
        },
        group ?? document
      );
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

export function formatAccessibleDate(date: string): string {
  return format(parseISO(date), "EEEE, MMMM d, yyyy");
}

export function taskCardProjection(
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
    ...taskListIdentityProps(list),
    labelColorTokens: task.labelIds?.map(
      (labelId) => labelsById?.get(labelId)?.colorToken ?? "stone"
    ),
    labelIcons: task.labelIds?.map((labelId) => labelsById?.get(labelId)?.icon ?? null),
    labelCustomIconUrls: task.labelIds?.map(
      (labelId) => labelsById?.get(labelId)?.customIconUrl ?? null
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

export function dayTimeBreakdownItemProjection(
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

export function plannedRepeatTimeBreakdownItem(
  preview: PlannedRepeatPreview
): DayTimeBreakdownItem {
  return {
    ...(preview.plannedMinutes == null ? {} : { plannedMinutes: preview.plannedMinutes }),
    completed: false,
    priority: preview.priority,
    ...(preview.listName ? { listName: preview.listName } : {}),
    ...(preview.labels?.length ? { labels: preview.labels } : {})
  };
}

export function restoreFocusAfterPendingAction(element: Element | null) {
  if (!(element instanceof HTMLElement)) return;
  window.requestAnimationFrame(() => {
    if (element.isConnected) element.focus();
  });
}

export function restoreFocusAfterNotificationDismissal(element: Element | null) {
  const activeElement = document.activeElement;
  if (!(activeElement instanceof HTMLElement) || !activeElement.closest("[data-sonner-toaster]")) {
    return;
  }
  restoreFocusAfterPendingAction(element);
}

export function initials(name: string | null | undefined, email: string): string {
  const source = name?.trim() || email.split("@")[0] || "N";
  return source
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
}

export function taskGroupLabel(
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

export function createTaskDayOptions(dates: string[], today: string): TaskDayOption[] {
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

export function createTaskId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function isEditableOrOverlayTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      "input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']"
    )
  );
}

export function taskDragDimension(_group: string): TaskDragDimension {
  return "planning";
}

export function taskViewId(group: string, taskId: string): string {
  return `${taskDragDimension(group)}:${group}:${taskId}`;
}

export function taskDragType(dimension: TaskDragDimension): string {
  return `${dimension}-task`;
}

export function acceptedTaskDragTypes(dimension: TaskDragDimension): string | string[] {
  return dimension === "planning"
    ? [taskDragType("planning"), taskDragType("organization")]
    : taskDragType("organization");
}

export function taskDragData(value: unknown): TaskDragData | null {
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
  if (
    candidate.cardHeight !== undefined &&
    (!Number.isFinite(candidate.cardHeight) || candidate.cardHeight <= 0)
  ) {
    return null;
  }
  return candidate as TaskDragData;
}

export function timelineDropData(value: unknown): TimelineDropData | null {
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

export function taskDragDimensionForOperation(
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

export type InsertionTarget = {
  group: string;
  dimension: TaskDragDimension;
  insertionIndex?: number;
};

export function insertionTarget(targetData: unknown): InsertionTarget | null {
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

export function dragInsertionTarget(event: DragOverEvent | DragEndEvent): InsertionTarget | null {
  return insertionTarget(event.operation.target?.data);
}

export function moveTaskGroups(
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
  return normalizeMovedGroups(next);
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

export function findTask(groups: TaskGroups, taskId: string): PlannerTask | undefined {
  return Object.values(groups)
    .flat()
    .find((task) => task.id === taskId);
}

export function findTaskGroup(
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

export function addEmptyDateGroups(groups: TaskGroups, dates: string[]): TaskGroups {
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

export function addDates(current: ReadonlySet<string>, dates: string[]): ReadonlySet<string> {
  const next = new Set(current);
  let changed = false;
  for (const date of dates) {
    if (next.has(date)) continue;
    next.add(date);
    changed = true;
  }
  return changed ? next : current;
}

export function removeDates(current: ReadonlySet<string>, dates: string[]): ReadonlySet<string> {
  const next = new Set(current);
  let changed = false;
  for (const date of dates) {
    changed = next.delete(date) || changed;
  }
  return changed ? next : current;
}

export function toReorderLists(groups: TaskGroups, groupNames: string[]): PlannerReorderList[] {
  return Array.from(new Set(groupNames)).map((group) => {
    const placement = placementForGroup(group);
    const groupTasks = groups[group] ?? [];
    const orderedTasks =
      group === BRAINDUMP_GROUP || isWeeklyBacklogGroup(group)
        ? groupTasks
        : orderScheduledTasksChronologically(groupTasks);
    return {
      ...placement,
      taskIds: orderedTasks.filter((task) => taskGroup(task) === group).map((task) => task.id)
    };
  });
}

export function normalizeMovedGroups(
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
        (group === BRAINDUMP_GROUP || isWeeklyBacklogGroup(group)
          ? tasks
          : orderScheduledTasksChronologically(tasks)
        ).map((task, index) =>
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

export function visiblePlannerTaskPlacement(
  canonicalTasks: readonly { id: string }[],
  visibleTaskId: string,
  visibleIndex: number,
  visibleCount: number
): { index: number; terminalIndex?: number } {
  const canonicalIndex = canonicalTasks.findIndex((task) => task.id === visibleTaskId);
  return {
    index: canonicalIndex >= 0 ? canonicalIndex : visibleIndex,
    ...(visibleIndex === visibleCount - 1 ? { terminalIndex: canonicalTasks.length } : {})
  };
}

export function placeTaskInGroup(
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

export function toOptimisticTaskUpdate(values: UpdateTaskInput): Partial<PlannerTask> {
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

export function toReplicaTaskPatch(values: UpdateTaskInput): PlannerReplicaPatch {
  return {
    ...(values.title !== undefined ? { title: values.title } : {}),
    ...("notes" in values ? { notes: values.notes ?? null } : {}),
    ...("plannedMinutes" in values ? { plannedMinutes: values.plannedMinutes ?? null } : {}),
    ...(values.priority !== undefined ? { priority: values.priority } : {})
  };
}

export function isStoredTask(value: unknown): value is PlannerTask {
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

export const readJson = <T,>(response: Response) => readPlannerJson<T>(response);

export async function fetchPlannerRange(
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

export async function fetchCompletedBraindumpTasks(): Promise<PlannerTask[]> {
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
      if (task.listId === null && !task.parentTaskId) {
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

export async function postTask(input: CreateTaskInput): Promise<PlannerTask> {
  const { plannedStartMinutes: _plannedStartMinutes, ...createInput } = input;
  const response = await fetch("/api/task-system/tasks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mutationId: createTaskId(),
      ...createInput,
      listId: null,
      dueDate: input.dueDate ?? null,
      dueTime: input.dueTime ?? null
    })
  });
  const body = await readJson<{ task: TaskSystemTaskPayload }>(response);
  return taskSystemTaskToPlannerTask(body.task);
}

export async function groupTasksAsChecklist(
  title: string,
  sourceTasks: PlannerTask[]
): Promise<{
  parent: PlannerTask;
  parentListId: string | null;
  sourceTaskVersions: Record<string, number>;
}> {
  const response = await fetch("/api/task-system/tasks/group-as-checklist-tasks-v3", {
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
  const result = await readJson<{
    parentTaskId: string;
    parentListId: string | null;
    sourceTaskVersions: Record<string, number>;
  }>(response);
  const parent = await readJson<{ task: TaskSystemTaskPayload }>(
    await fetch(`/api/task-system/tasks/${encodeURIComponent(result.parentTaskId)}`, {
      cache: "no-store"
    })
  );
  return {
    parent: taskSystemTaskToPlannerTask(parent.task),
    parentListId: result.parentListId,
    sourceTaskVersions: result.sourceTaskVersions
  };
}

export async function splitTaskDuration(
  task: PlannerTask,
  originalPlannedMinutes: number,
  createdPlannedMinutes: number
): Promise<{ source: PlannerTask; created: PlannerTask }> {
  const response = await fetch(
    `/api/task-system/tasks/${encodeURIComponent(task.id)}/split-duration`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        idempotencyKey: createTaskId(),
        createdTaskId: createTaskId(),
        expectedVersion: task.version ?? 0,
        originalPlannedMinutes,
        createdPlannedMinutes
      })
    }
  );
  const result = await readJson<{ sourceTaskId: string; createdTaskId: string }>(response);
  const [sourcePayload, createdPayload] = await Promise.all(
    [result.sourceTaskId, result.createdTaskId].map((taskId) =>
      fetch(`/api/task-system/tasks/${encodeURIComponent(taskId)}`, { cache: "no-store" }).then(
        (taskResponse) => readJson<{ task: TaskSystemTaskPayload }>(taskResponse)
      )
    )
  );
  return {
    source: taskSystemTaskToPlannerTask(sourcePayload.task),
    created: taskSystemTaskToPlannerTask(createdPayload.task)
  };
}

export async function patchTask(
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

export async function patchTimelineStart(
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

export async function patchCompletedTimeline(
  task: PlannerTask,
  plannedStartMinutes: number,
  plannedMinutes: number
): Promise<PlannerTask> {
  const response = await fetch("/api/task-system/planning/timeline/completed", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mutationId: createTaskId(),
      taskId: task.id,
      expectedVersion: task.version ?? 0,
      plannedStartMinutes,
      plannedMinutes
    })
  });
  const payload = await readJson<{ task: TaskSystemTaskPayload }>(response);
  return taskSystemTaskToPlannerTask(payload.task);
}

export async function changeTaskTrashState(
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

export async function reorderTaskLists(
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

export async function reorderTaskOrganization(
  tasks: PlannerTask[],
  listId: string | null = null
): Promise<PlannerTask[]> {
  const response = await fetch("/api/task-system/organization/reorder", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mutationId: createTaskId(),
      listId,
      taskIds: tasks.map((task) => task.id),
      expectedVersions: Object.fromEntries(tasks.map((task) => [task.id, task.version ?? 0]))
    })
  });
  const payload = await readJson<{ tasks: TaskSystemTaskPayload[] }>(response);
  return payload.tasks.map(taskSystemTaskToPlannerTask);
}
