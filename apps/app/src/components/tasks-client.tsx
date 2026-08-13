"use client";

import {
  AUTHENTICATED_PRODUCT_IDENTITY_ID,
  ProductShellActions,
  useAuthenticatedProductShell
} from "@/components/authenticated-product-shell";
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
import { tomorrowTaskInsertionIndex } from "@/lib/tomorrow-task-order";
import { useActivePageRevalidation } from "@/hooks/use-active-page-revalidation";
import { useDesktopFinePointer } from "@/hooks/use-desktop-fine-pointer";
import { useOfflineQuickAdd } from "@/hooks/use-offline-quick-add";
import { useResourceLifetime } from "@/hooks/use-resource-lifetime";
import { useTaskCreationDrafts } from "@/hooks/use-task-creation-drafts";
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
  isTaskSystemConflict,
  readTaskSystemJson,
  taskSystemConflictMessage,
  taskSystemConflictTask
} from "@/lib/task-system-request";
import { createDueDateOptions } from "@/lib/task-date-options";
import { attachDraftsToTask, type ClientTaskAttachment } from "@/lib/task-attachments-client";
import { copyTasksToClipboard } from "@/lib/task-copy";
import { sharedTaskListId, taskLabelSelectionState } from "@/lib/task-label-context";
import { requestTaskSuggestion } from "@/lib/task-ai-suggestions-client";
import { changeTaskSelection, selectionForContextMenu, visibleTaskIds } from "@/lib/task-selection";
import {
  openTaskContextMenuFromKeyboard,
  TASK_ARIA_KEYSHORTCUTS,
  taskKeyboardShortcutAction
} from "@/lib/task-keyboard-shortcuts";
import {
  taskInspectorHistoryTaskId,
  withTaskInspectorHistory,
  withoutTaskInspectorHistory
} from "@/lib/task-inspector-history";
import { assignQuickAddLabels, assignQuickAddListLabels } from "@/lib/quick-add-labels";
import { createPlannerReplica, type PlannerReplica } from "@/lib/planner-replica";
import {
  createPlannerMutationQueue,
  mergePlannerReplicaSnapshotTask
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
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DismissibleAlphaBanner,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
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
  TaskCard,
  TaskChecklistPopover,
  TaskDayPicker,
  TaskDurationPicker,
  TaskGroupingDialog,
  LabelColorIcon,
  TaskLabelPickerPopover,
  TaskListIcon,
  TaskList,
  TaskPriorityIndicator,
  TaskPriorityPicker,
  TaskRecurrencePopover,
  TaskScheduledTimePicker,
  TaskStatusContextMenu,
  TaskStatusPicker,
  TaskLibrary,
  TASK_LABEL_COLOR_NAMES,
  TASK_LABEL_COLOR_TOKENS,
  taskListIconOptions,
  buttonVariants,
  cn,
  notifications,
  type QuickAddFollowUp,
  type QuickAddOperationKeys,
  type QuickAddSubmitResult,
  type QuickAddValue,
  type BraindumpCompletedStatus,
  type TaskCardTask,
  type TaskComposerOperationKeys,
  type TaskComposerSubmitOptions,
  type TaskDayOption,
  type TaskLabelColorToken,
  type TaskLabelOption,
  type TaskLibraryActionSurface,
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
  CircleUserRoundIcon,
  InboxIcon,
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
  FileTextIcon,
  PencilIcon,
  ListPlusIcon,
  ListChecksIcon,
  ImagesIcon,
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
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";
import type { SetStateAction } from "react";

import type { UpdateTaskInput } from "./planner-types";
import { ListLabelManager, type ListLabelManagerLabel } from "./list-label-manager";
import { TaskAdvancedProperties } from "./task-advanced-properties";
import { TaskInspector } from "./task-inspector";

type TaskLibraryUrlState = {
  query: string;
  priorities: TaskLibraryPriority[];
  listIds: string[];
  placement: TaskLibraryPlacementFilter;
  due: TaskLibraryDueFilter;
  plannedDate: TaskLibraryDateCriterion | null;
  dueDate: TaskLibraryDateCriterion | null;
  completion: TaskLibraryCompletionFilter;
  labelIds: string[];
  labelMatch: "any" | "all";
  sort: TaskLibrarySort;
  savedViewId?: string | null;
};

type TaskLibraryPriority = Exclude<TaskLibraryPriorityFilter, "any">;
type TaskLibraryCompletionFilter = "any" | "active" | "completed";
type TaskLibraryDateCriterion = {
  operator: "before" | "on" | "after" | "between";
  date: string;
  through?: string;
};

const PRIORITY_FILTER_VALUE_LABELS: Record<TaskLibraryPriorityFilter, string> = {
  any: "Any",
  none: "No priority",
  low: "Low",
  medium: "Medium",
  high: "High"
};

const BULK_PRIORITY_OPTIONS = [
  { value: "none", label: "No priority" },
  { value: "low", label: "Low priority" },
  { value: "medium", label: "Medium priority" },
  { value: "high", label: "High priority" }
] as const;

const PLACEMENT_FILTER_VALUE_LABELS: Record<TaskLibraryPlacementFilter, string> = {
  any: "Any",
  unscheduled: "Unscheduled",
  planned: "Planned",
  backlog: "Weekly backlog"
};

const DUE_FILTER_VALUE_LABELS: Record<TaskLibraryDueFilter, string> = {
  any: "Any",
  none: "No due date",
  overdue: "Overdue",
  today: "Today",
  upcoming: "Later"
};

const SORT_VALUE_LABELS: Record<TaskLibrarySort, string> = {
  default: "Default",
  title_asc: "Title A–Z",
  planned_asc: "Planned date",
  due_asc: "Due date",
  priority_desc: "Priority",
  completed_desc: "Completion",
  created_desc: "Newest created"
};

const COMPLETION_FILTER_VALUE_LABELS: Record<TaskLibraryCompletionFilter, string> = {
  any: "Any",
  active: "Active",
  completed: "Completed"
};

const TASK_LIBRARY_EDITOR_CLASS_NAME =
  "fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 mx-auto grid max-h-[min(32rem,calc(100dvh-7rem))] w-auto max-w-md gap-3 overflow-y-auto rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl outline-none motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 md:inset-x-auto md:bottom-auto md:right-5 md:top-[calc(5rem+env(safe-area-inset-top))] md:w-[24rem]";

type TaskLoadRequest = {
  key: string;
  controller: AbortController;
  promise: Promise<void>;
};

export type TaskLibraryList = {
  id: string;
  name: string;
  icon: TaskListIconName | null;
  colorToken: TaskListColorToken | null;
  sortKey: number;
  archivedAt: string | null;
  version: number;
};

type ListUndo =
  | { kind: "archive"; list: TaskLibraryList }
  | {
      kind: "remove_empty";
      list: TaskLibraryList;
      restoreMutationId: string;
    };

type TaskLibraryLabel = {
  id: string;
  name: string;
  normalizedName: string;
  colorToken: TaskLabelColorToken;
  listId?: string | null;
  archived: boolean;
  version: number;
};

type SavedViewFilter =
  | { field: "search"; query: string }
  | { field: "label"; operator: "has_any" | "has_all"; ids: string[] }
  | { field: "placement"; value: Exclude<TaskLibraryPlacementFilter, "any"> }
  | { field: "due_state"; value: Exclude<TaskLibraryDueFilter, "any"> }
  | { field: "priority"; values: Exclude<TaskLibraryPriorityFilter, "any">[] }
  | {
      field: "list";
      operator: "is_any_of";
      ids: string[];
    }
  | {
      field: "planned_date" | "due_date";
      operator: "before" | "on" | "after" | "between";
      date: string;
      through?: string;
    }
  | { field: "completion"; value: "active" | "completed" };

type SavedViewDefinition = {
  base: "today" | "upcoming" | "all" | "important" | "overdue" | "completed";
  filters: SavedViewFilter[];
  sort: TaskLibrarySort;
};

type TaskLibrarySavedView = {
  id: string;
  name: string;
  normalizedName: string;
  definition: SavedViewDefinition;
  archived: boolean;
  version: number;
};

type TasksClientProps = {
  initialTasks: PlannerTask[];
  aiTaskSuggestionsEnabled?: boolean;
  initialView: TaskLibraryView;
  initialQuery?: string;
  initialPriorities?: TaskLibraryPriority[];
  initialListIds?: string[];
  initialPlacement?: TaskLibraryPlacementFilter;
  initialDue?: TaskLibraryDueFilter;
  initialPlannedDate?: TaskLibraryDateCriterion | null;
  initialDueDate?: TaskLibraryDateCriterion | null;
  initialCompletion?: TaskLibraryCompletionFilter;
  initialLabelIds?: string[];
  initialLabelMatch?: "any" | "all";
  initialSort?: TaskLibrarySort;
  initialSavedViewId?: string;
  initialPageCount?: number;
  today: string;
  timeZone: string;
  mode: "mock" | "live";
  entitlement: EntitlementView;
  offlineReplicaOwnerId?: string | null;
  offlineReplicaSessionBinding?: string | null;
  offlineRestore?: boolean;
};

type TaskPagePayload = {
  tasks: TaskSystemTaskPayload[];
  nextCursor: string | null;
  total?: number;
};

type LoadedTaskPageWindow = {
  tasks: PlannerTask[];
  nextCursor: string | null;
  total?: number;
  loadedPageCount: number;
};

const MAX_TASK_SELECTION_SIZE = 10_000;

export function resolveLoadedTaskPageCount(
  currentPageCount: number,
  options: { append: boolean; replacementPageCount: number }
): number {
  return options.append
    ? Math.max(1, currentPageCount) + 1
    : Math.max(1, options.replacementPageCount);
}

function captureTaskLibraryBackgroundFocus(): BackgroundRefreshFocusSnapshot | null {
  const activeElement = document.activeElement;
  if (!(activeElement instanceof HTMLElement)) return null;

  const taskRow = activeElement.closest<HTMLElement>("[data-task-library-view]");
  const itemId = taskRow?.dataset.taskLibraryView;
  if (!itemId) return null;
  const group = activeElement.closest<HTMLElement>("[data-task-library-group]");

  return {
    itemId,
    orderedItemIds: Array.from(
      group?.querySelectorAll<HTMLElement>("[data-task-library-view]") ?? []
    ).flatMap((row) => (row.dataset.taskLibraryView ? [row.dataset.taskLibraryView] : []))
  };
}

function captureTaskLibraryTaskFocus(taskId: string): BackgroundRefreshFocusSnapshot | null {
  const taskRow = Array.from(
    document.querySelectorAll<HTMLElement>("[data-task-library-task]")
  ).find((row) => row.dataset.taskLibraryTask === taskId);
  const itemId = taskRow?.dataset.taskLibraryView;
  const group = taskRow?.closest<HTMLElement>("[data-task-library-group]");
  if (!itemId || !group) return null;

  return {
    itemId,
    orderedItemIds: Array.from(
      group.querySelectorAll<HTMLElement>("[data-task-library-view]")
    ).flatMap((row) => (row.dataset.taskLibraryView ? [row.dataset.taskLibraryView] : []))
  };
}

function restoreTaskLibraryBackgroundFocus(snapshot: BackgroundRefreshFocusSnapshot): void {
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

      const taskRows = Array.from(
        document.querySelectorAll<HTMLElement>("[data-task-library-view]")
      );
      const targetId = resolveBackgroundRefreshFocusTarget(
        snapshot,
        taskRows.flatMap((row) =>
          row.dataset.taskLibraryView ? [row.dataset.taskLibraryView] : []
        )
      );
      const targetRow = targetId
        ? taskRows.find((row) => row.dataset.taskLibraryView === targetId)
        : null;
      const taskControl = targetRow?.querySelector<HTMLElement>(
        'button[aria-label^="View details"]:not([disabled]), button:not([disabled]), input:not([disabled])'
      );
      if (taskControl?.getClientRects().length) {
        taskControl.focus();
        return;
      }

      document
        .querySelector<HTMLElement>("[data-task-library-add-control]:not([disabled])")
        ?.focus();
    });
  });
}

function focusTaskLibraryTask(taskId: string): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLButtonElement>(
          `[data-task-library-task="${taskId}"] button[aria-label^="View details"]`
        )
        ?.focus();
    });
  });
}

export type TaskLibraryGroup = {
  id: "tasks" | "overdue" | "due-today" | "planned-today" | "active" | "completed";
  label: string;
  tasks: PlannerTask[];
};

export const SMART_VIEW_ITEMS = [
  { id: "today", label: "Today" },
  { id: "upcoming", label: "Upcoming" },
  { id: "all", label: "All" },
  { id: "important", label: "Important" },
  { id: "overdue", label: "Overdue" },
  { id: "completed", label: "Completed" }
] as const;

export type PredefinedSmartViewId = (typeof SMART_VIEW_ITEMS)[number]["id"];

export function isPredefinedSmartViewId(value: string): value is PredefinedSmartViewId {
  return SMART_VIEW_ITEMS.some(({ id }) => id === value);
}

export const HIDDEN_SMART_VIEWS_STORAGE_KEY = "uredan:tasks:hidden-smart-views:v1";

const TASKS_NOTIFICATION_IDS = [
  "tasks-offline-capture-error",
  "tasks-offline-delete-undo",
  "tasks-task-trash-undo",
  "tasks-list-archive-undo",
  "tasks-list-remove-undo",
  "tasks-label-undo",
  "tasks-saved-view-undo",
  "tasks-unavailable-filters"
] as const;

export function parseHiddenSmartViews(value: string | null): Set<PredefinedSmartViewId> {
  if (!value) return new Set();
  try {
    const parsed = JSON.parse(value) as { version?: unknown; ids?: unknown };
    if (parsed.version !== 1 || !Array.isArray(parsed.ids)) return new Set();
    const validIds = new Set<string>(SMART_VIEW_ITEMS.map(({ id }) => id));
    return new Set(
      parsed.ids.filter(
        (id): id is PredefinedSmartViewId => typeof id === "string" && validIds.has(id)
      )
    );
  } catch {
    return new Set();
  }
}

export function serializeHiddenSmartViews(ids: ReadonlySet<PredefinedSmartViewId>): string {
  return JSON.stringify({
    version: 1,
    ids: SMART_VIEW_ITEMS.flatMap(({ id }) => (ids.has(id) ? [id] : []))
  });
}

export function exactListVersions(
  lists: ReadonlyArray<Pick<TaskLibraryList, "id" | "version">>
): Record<string, number> {
  return Object.fromEntries(lists.map(({ id, version }) => [id, version]));
}

export function exactLabelVersions(
  labels: ReadonlyArray<Pick<TaskLibraryLabel, "id" | "version">>
): Record<string, number> {
  return Object.fromEntries(labels.map(({ id, version }) => [id, version]));
}

const VIEW_COPY: Record<
  (typeof TASK_LIBRARY_VIEWS)[number],
  { title: string; description: string }
> = {
  today: {
    title: "Today",
    description: "Overdue, due today, and planned today—each task shown once."
  },
  upcoming: {
    title: "Upcoming",
    description: "Active work with a future due or planned date."
  },
  all: {
    title: "All tasks",
    description: "Every active task, independent of List or planning placement."
  },
  important: {
    title: "Important",
    description: "Incomplete high-priority tasks."
  },
  overdue: {
    title: "Overdue",
    description: "Incomplete tasks whose due date has passed."
  },
  completed: {
    title: "Completed",
    description: "Recently completed work, newest first."
  },
  files: {
    title: "Files",
    description: "Photos and files from active, completed, and trashed tasks."
  },
  archived: {
    title: "Archived items",
    description: "Restore Lists, labels, and saved views without changing their tasks or filters."
  },
  trash: {
    title: "Trash",
    description: "Restore tasks or permanently delete them."
  }
};

function isTaskLabelColorToken(value: string | null): value is TaskLabelColorToken {
  return TASK_LABEL_COLOR_TOKENS.some((token) => token === value);
}

function LabelColorOption({ colorToken }: { colorToken: TaskLabelColorToken }) {
  return (
    <span className="flex items-center gap-2">
      <LabelColorIcon colorToken={colorToken} />
      {TASK_LABEL_COLOR_NAMES[colorToken]}
    </span>
  );
}

function createMutationId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      "input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']"
    )
  );
}

function matchesView(
  task: PlannerTask,
  view: TaskLibraryView,
  today: string,
  trashedTaskIds?: ReadonlySet<string>,
  completionOverride?: "active" | "completed",
  includeCompletedByDefault = false
): boolean {
  const trashed = trashedTaskIds?.has(task.id) ?? false;
  if (view === "trash") return trashed;
  if (trashed) return false;
  if (view.startsWith("list:")) return task.listId === view.slice("list:".length);
  if (view === "archived") return false;
  if (view === "files") return false;
  if (view === "completed") return completionOverride === undefined ? task.completed : true;
  if (completionOverride === undefined && task.completed && !includeCompletedByDefault) {
    return false;
  }
  if (view === "all") return true;
  if (view === "important") return task.priority === "high";
  if (view === "overdue") return Boolean(task.dueDate && task.dueDate < today);
  if (view === "today") {
    return Boolean((task.dueDate && task.dueDate <= today) || task.plannedDate === today);
  }
  if (view === "upcoming") {
    return Boolean(
      (task.dueDate && task.dueDate > today) || (task.plannedDate && task.plannedDate > today)
    );
  }
  return false;
}

function filterMockTasks(
  tasks: PlannerTask[],
  view: TaskLibraryView,
  query: string,
  today: string,
  filters: {
    priorities: TaskLibraryPriority[];
    listIds: string[];
    placement: TaskLibraryPlacementFilter;
    due: TaskLibraryDueFilter;
    plannedDate: TaskLibraryDateCriterion | null;
    dueDate: TaskLibraryDateCriterion | null;
    completion: TaskLibraryCompletionFilter;
    labelIds: string[];
    labelMatch: "any" | "all";
    sort: TaskLibrarySort;
  },
  trashedTaskIds?: ReadonlySet<string>
): PlannerTask[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const priorityRank = { none: 0, low: 1, medium: 2, high: 3 };
  return tasks
    .filter(
      (task) =>
        matchesView(
          task,
          view,
          today,
          trashedTaskIds,
          filters.completion === "any" ? undefined : filters.completion,
          view === "all" && filters.labelIds.length > 0
        ) &&
        (filters.priorities.length === 0 || filters.priorities.includes(task.priority ?? "none")) &&
        (filters.listIds.length === 0 ||
          (typeof task.listId === "string" && filters.listIds.includes(task.listId))) &&
        (filters.placement === "any" ||
          (filters.placement === "unscheduled" &&
            task.plannedDate === null &&
            task.backlogWeekStart === null) ||
          (filters.placement === "planned" && task.plannedDate !== null) ||
          (filters.placement === "backlog" && task.backlogWeekStart !== null)) &&
        (filters.due === "any" ||
          (filters.due === "none" && !task.dueDate) ||
          (filters.due === "overdue" && Boolean(task.dueDate && task.dueDate < today)) ||
          (filters.due === "today" && task.dueDate === today) ||
          (filters.due === "upcoming" && Boolean(task.dueDate && task.dueDate > today))) &&
        matchesClientDateCriterion(task.plannedDate ?? null, filters.plannedDate) &&
        matchesClientDateCriterion(task.dueDate ?? null, filters.dueDate) &&
        (filters.completion === "any" ||
          (filters.completion === "active" && !task.completed) ||
          (filters.completion === "completed" && task.completed)) &&
        (filters.labelIds.length === 0 ||
          (filters.labelMatch === "any"
            ? filters.labelIds.some((labelId) => task.labelIds?.includes(labelId))
            : filters.labelIds.every((labelId) => task.labelIds?.includes(labelId)))) &&
        (!normalizedQuery ||
          task.title.toLocaleLowerCase().includes(normalizedQuery) ||
          task.notes?.toLocaleLowerCase().includes(normalizedQuery))
    )
    .sort((left, right) => {
      if (filters.sort === "title_asc") {
        return (
          left.title.localeCompare(right.title, "en", { sensitivity: "base" }) ||
          left.id.localeCompare(right.id)
        );
      }
      if (filters.sort === "planned_asc") {
        return (
          (left.plannedDate ?? "9999-12-31").localeCompare(right.plannedDate ?? "9999-12-31") ||
          left.sortKey - right.sortKey
        );
      }
      if (filters.sort === "due_asc") {
        return (
          (left.dueDate ?? "9999-12-31").localeCompare(right.dueDate ?? "9999-12-31") ||
          (left.dueTime ?? "23:59").localeCompare(right.dueTime ?? "23:59")
        );
      }
      if (filters.sort === "priority_desc") {
        return priorityRank[right.priority] - priorityRank[left.priority];
      }
      if (filters.sort === "completed_desc") {
        return Number(right.completed) - Number(left.completed);
      }
      if (filters.sort === "created_desc") return right.id.localeCompare(left.id);
      return 0;
    });
}

function matchesClientDateCriterion(
  value: string | null,
  criterion: TaskLibraryDateCriterion | null
): boolean {
  if (!criterion) return true;
  if (!value) return false;
  if (criterion.operator === "before") return value < criterion.date;
  if (criterion.operator === "on") return value === criterion.date;
  if (criterion.operator === "after") return value > criterion.date;
  return value >= criterion.date && value <= criterion.through!;
}

function clientDateCriterionFromUrl(
  parameters: URLSearchParams,
  prefix: "planned" | "dueDate"
): TaskLibraryDateCriterion | null {
  const operator = parameters.get(`${prefix}Op`);
  const date = parameters.get(prefix === "planned" ? "plannedDate" : "dueDate");
  const through = parameters.get(`${prefix}Through`);
  if (
    !date ||
    !["before", "on", "after", "between"].includes(operator ?? "") ||
    (operator === "between" && !through)
  ) {
    return null;
  }
  return {
    operator: operator as TaskLibraryDateCriterion["operator"],
    date,
    ...(operator === "between" && through ? { through } : {})
  };
}

function TaskLibraryDateFilterControl({
  label,
  value,
  options,
  onChange
}: {
  label: string;
  value: TaskLibraryDateCriterion | null;
  options: TaskDayOption[];
  onChange: (value: TaskLibraryDateCriterion | null) => void;
}) {
  return (
    <fieldset className="grid gap-2 rounded-md border border-border p-2">
      <legend className="px-1 text-xs font-medium">{label}</legend>
      <Select
        value={value?.operator ?? "on"}
        onValueChange={(operator) => {
          if (!value || !operator) return;
          const nextOperator = operator as TaskLibraryDateCriterion["operator"];
          onChange({
            operator: nextOperator,
            date: value.date,
            ...(nextOperator === "between" ? { through: value.through ?? value.date } : {})
          });
        }}
      >
        <SelectTrigger size="sm" aria-label={`${label} operator`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start">
          <SelectItem value="before">Before</SelectItem>
          <SelectItem value="on">On</SelectItem>
          <SelectItem value="after">After</SelectItem>
          <SelectItem value="between">Between</SelectItem>
        </SelectContent>
      </Select>
      <TaskDayPicker
        value={value?.date ?? null}
        options={options}
        triggerLabel={`Choose ${label.toLocaleLowerCase()} date`}
        title={label}
        customDateLabel="Choose a date"
        onSelect={(date) =>
          onChange(
            date
              ? {
                  operator: value?.operator ?? "on",
                  date,
                  ...(value?.operator === "between" ? { through: value.through ?? date } : {})
                }
              : null
          )
        }
      />
      {value?.operator === "between" ? (
        <TaskDayPicker
          value={value.through ?? value.date}
          options={options.filter(({ value: optionValue }) => optionValue !== null)}
          triggerLabel={`Choose ${label.toLocaleLowerCase()} ending date`}
          title={`${label} ending date`}
          customDateLabel="Choose an ending date"
          onSelect={(through) => {
            if (!through || through < value.date) return;
            onChange({ ...value, through });
          }}
        />
      ) : null}
    </fieldset>
  );
}

export function taskLibraryGroups(
  tasks: PlannerTask[],
  view: TaskLibraryView,
  today: string
): TaskLibraryGroup[] {
  if (view === "today") {
    const overdue: PlannerTask[] = [];
    const dueToday: PlannerTask[] = [];
    const plannedToday: PlannerTask[] = [];
    for (const task of tasks) {
      if (task.dueDate && task.dueDate < today) {
        overdue.push(task);
      } else if (task.dueDate === today) {
        dueToday.push(task);
      } else if (task.plannedDate === today) {
        plannedToday.push(task);
      }
    }
    return [
      { id: "overdue", label: "Overdue", tasks: overdue },
      { id: "due-today", label: "Due today", tasks: dueToday },
      { id: "planned-today", label: "Planned today", tasks: plannedToday }
    ].filter((group) => group.tasks.length > 0) as TaskLibraryGroup[];
  }
  if (view.startsWith("list:")) {
    return [
      {
        id: "active",
        label: "Active",
        tasks: tasks.filter((task) => !task.completed)
      },
      {
        id: "completed",
        label: "Completed",
        tasks: tasks.filter((task) => task.completed)
      }
    ];
  }
  return [{ id: "tasks", label: "Tasks", tasks }];
}

export function exactTaskVersions(tasks: PlannerTask[]): Record<string, number> {
  return Object.fromEntries(tasks.map((task) => [task.id, task.version ?? 0]));
}

export function taskLibraryUrl(
  view: TaskLibraryView,
  state: TaskLibraryUrlState,
  loadedPageCount = 1
): string {
  const parameters = new URLSearchParams();
  const query = state.query.trim();
  if (query) parameters.set("query", query);
  for (const priority of state.priorities) parameters.append("priority", priority);
  for (const listId of state.listIds) parameters.append("list", listId);
  if (state.placement !== "any") parameters.set("placement", state.placement);
  if (state.due !== "any") parameters.set("due", state.due);
  if (state.plannedDate) {
    parameters.set("plannedOp", state.plannedDate.operator);
    parameters.set("plannedDate", state.plannedDate.date);
    if (state.plannedDate.through) {
      parameters.set("plannedThrough", state.plannedDate.through);
    }
  }
  if (state.dueDate) {
    parameters.set("dueDateOp", state.dueDate.operator);
    parameters.set("dueDate", state.dueDate.date);
    if (state.dueDate.through) parameters.set("dueDateThrough", state.dueDate.through);
  }
  if (state.completion !== "any") parameters.set("completion", state.completion);
  for (const labelId of state.labelIds) parameters.append("label", labelId);
  if (state.labelIds.length > 0 && state.labelMatch !== "any") {
    parameters.set("labelMatch", state.labelMatch);
  }
  if (state.sort !== "default") parameters.set("sort", state.sort);
  if (state.savedViewId) parameters.set("saved", state.savedViewId);
  const pageCount = taskLibraryPageCount(String(loadedPageCount));
  if (pageCount > 1) parameters.set("pages", String(pageCount));
  return `/tasks/${encodeURIComponent(view)}${parameters.size ? `?${parameters}` : ""}`;
}

export function taskLibraryQueryParameters(
  view: TaskLibraryView,
  state: TaskLibraryUrlState,
  limit = 50
): URLSearchParams {
  const parameters = new URLSearchParams({
    view: view.startsWith("list:") ? "list" : view,
    limit: String(limit)
  });
  if (view.startsWith("list:")) parameters.set("listId", view.slice("list:".length));
  if (state.savedViewId) parameters.set("saved", state.savedViewId);
  const query = state.query.trim();
  if (query) parameters.set("query", query);
  for (const priority of state.priorities) parameters.append("priority", priority);
  for (const listId of state.listIds) parameters.append("list", listId);
  if (state.placement !== "any") parameters.set("placement", state.placement);
  if (state.due !== "any") parameters.set("due", state.due);
  if (state.plannedDate) {
    parameters.set("plannedOp", state.plannedDate.operator);
    parameters.set("plannedDate", state.plannedDate.date);
    if (state.plannedDate.through) parameters.set("plannedThrough", state.plannedDate.through);
  }
  if (state.dueDate) {
    parameters.set("dueDateOp", state.dueDate.operator);
    parameters.set("dueDate", state.dueDate.date);
    if (state.dueDate.through) parameters.set("dueDateThrough", state.dueDate.through);
  }
  if (state.completion !== "any") parameters.set("completion", state.completion);
  for (const labelId of state.labelIds) parameters.append("label", labelId);
  if (state.labelIds.length > 0 && state.labelMatch !== "any") {
    parameters.set("labelMatch", state.labelMatch);
  }
  if (state.sort !== "default") parameters.set("sort", state.sort);
  return parameters;
}

function mergeTaskRecord(existing: PlannerTask, incoming: PlannerTask): PlannerTask {
  return {
    ...incoming,
    ...(incoming.checklistProgress === undefined
      ? { checklistProgress: existing.checklistProgress }
      : {}),
    ...(incoming.labels === undefined ? { labels: existing.labels } : {}),
    ...(incoming.labelIds === undefined ? { labelIds: existing.labelIds } : {}),
    ...(incoming.recurrenceStatus === undefined
      ? { recurrenceStatus: existing.recurrenceStatus }
      : {}),
    ...(incoming.reminder === undefined ? { reminder: existing.reminder } : {}),
    ...(!Object.hasOwn(incoming, "status") ? { status: existing.status } : {}),
    ...(!Object.hasOwn(incoming, "statusOptions") ? { statusOptions: existing.statusOptions } : {})
  };
}

export function savedViewDefinition(
  view: TaskLibraryView,
  state: TaskLibraryUrlState
): SavedViewDefinition | null {
  if (
    view === "archived" ||
    view === "trash" ||
    view.startsWith("list:") ||
    !SMART_VIEW_ITEMS.some(({ id }) => id === view)
  ) {
    return null;
  }
  const base = view as SavedViewDefinition["base"];

  const filters: SavedViewFilter[] = [];
  const query = state.query.trim();
  if (query) filters.push({ field: "search", query });
  if (state.priorities.length > 0) {
    filters.push({ field: "priority", values: state.priorities });
  }
  if (state.listIds.length > 0) {
    filters.push({ field: "list", operator: "is_any_of", ids: state.listIds });
  }
  if (state.placement !== "any") {
    filters.push({ field: "placement", value: state.placement });
  }
  if (state.due !== "any") {
    filters.push({ field: "due_state", value: state.due });
  }
  if (state.plannedDate) {
    filters.push({ field: "planned_date", ...state.plannedDate });
  }
  if (state.dueDate) {
    filters.push({ field: "due_date", ...state.dueDate });
  }
  if (state.completion !== "any") {
    filters.push({ field: "completion", value: state.completion });
  }
  if (state.labelIds.length > 0) {
    filters.push({
      field: "label",
      operator: state.labelMatch === "all" ? "has_all" : "has_any",
      ids: state.labelIds
    });
  }
  return {
    base,
    filters,
    sort: state.sort
  };
}

export function urlStateFromSavedView(
  view: TaskLibrarySavedView
): { view: TaskLibraryView; state: TaskLibraryUrlState } | { error: string } {
  const state: TaskLibraryUrlState = {
    query: "",
    priorities: [],
    listIds: [],
    placement: "any",
    due: "any",
    plannedDate: null,
    dueDate: null,
    completion: "any",
    labelIds: [],
    labelMatch: "any",
    sort: view.definition.sort,
    savedViewId: view.id
  };

  for (const filter of view.definition.filters) {
    if (filter.field === "search") {
      state.query = filter.query;
    } else if (filter.field === "priority") {
      state.priorities = filter.values;
    } else if (filter.field === "list") {
      state.listIds = filter.ids;
    } else if (filter.field === "placement") {
      state.placement = filter.value;
    } else if (filter.field === "due_state") {
      state.due = filter.value;
    } else if (filter.field === "label") {
      state.labelIds = filter.ids;
      state.labelMatch = filter.operator === "has_all" ? "all" : "any";
    } else if (filter.field === "planned_date") {
      state.plannedDate = {
        operator: filter.operator,
        date: filter.date,
        ...(filter.through ? { through: filter.through } : {})
      };
    } else if (filter.field === "due_date") {
      state.dueDate = {
        operator: filter.operator,
        date: filter.date,
        ...(filter.through ? { through: filter.through } : {})
      };
    } else if (filter.field === "completion") {
      state.completion = filter.value;
    }
  }

  return { view: view.definition.base, state };
}

export function mergeUniqueTasks(
  current: PlannerTask[],
  incoming: PlannerTask[],
  placement: "append" | "prepend"
): PlannerTask[] {
  const incomingIds = new Set(incoming.map((task) => task.id));
  const currentById = new Map(current.map((task) => [task.id, task]));
  const mergedIncoming = incoming.map((task) => {
    const existing = currentById.get(task.id);
    if (!existing) return task;
    return mergeTaskRecord(existing, task);
  });
  const retained = current.filter((task) => !incomingIds.has(task.id));
  return placement === "append"
    ? [...retained, ...mergedIncoming]
    : [...mergedIncoming, ...retained];
}

export function mergeTasksInStableOrder(
  current: PlannerTask[],
  incoming: PlannerTask[],
  newTaskPlacement: "prepend" | "append" = "prepend",
  removeMissing = false
): PlannerTask[] {
  const incomingById = new Map(incoming.map((task) => [task.id, task] as const));
  const currentIds = new Set(current.map((task) => task.id));
  const retained = current.flatMap((task) => {
    const replacement = incomingById.get(task.id);
    if (replacement) return [mergeTaskRecord(task, replacement)];
    return removeMissing ? [] : [task];
  });
  const added = incoming.filter((task) => !currentIds.has(task.id));
  return newTaskPlacement === "prepend" ? [...added, ...retained] : [...retained, ...added];
}

export function removeLabelAssignmentFromTask(task: PlannerTask, labelId: string): PlannerTask {
  const assignedIds = task.labelIds ?? [];
  if (!assignedIds.includes(labelId)) return task;
  const retainedIndexes = assignedIds.flatMap((id, index) => (id === labelId ? [] : [index]));
  return {
    ...task,
    labelIds: retainedIndexes.map((index) => assignedIds[index]!),
    ...(task.labels
      ? {
          labels: retainedIndexes.flatMap((index) => {
            const name = task.labels?.[index];
            return name === undefined ? [] : [name];
          })
        }
      : {}),
    version: (task.version ?? 0) + 1
  };
}

export async function synchronizeTaskLibraryCanonicalTask(
  task: PlannerTask,
  replica: Pick<PlannerReplica, "sync">
): Promise<PlannerTask> {
  const snapshot = await replica.sync();
  if (snapshot.pendingCreates.some(({ taskId }) => taskId === task.id)) {
    throw new Error("This task is still being saved. Try again when synchronization finishes.");
  }
  const syncedTask = snapshot.tasks.find(({ id }) => id === task.id);
  if (!syncedTask) {
    throw new Error("This task could not be prepared for the recurring change.");
  }
  return mergePlannerReplicaSnapshotTask(syncedTask, task);
}

export function archivedLabelFocusAfterRemoval(
  visibleLabelIds: readonly string[],
  removedLabelId: string
): string | null {
  const removedIndex = visibleLabelIds.indexOf(removedLabelId);
  if (removedIndex < 0) return null;
  return visibleLabelIds[removedIndex + 1] ?? visibleLabelIds[removedIndex - 1] ?? null;
}

export function taskLibraryTaskReadOnly(
  entitlementReadOnly: boolean,
  view: TaskLibraryView,
  lists: readonly Pick<TaskLibraryList, "archivedAt" | "id">[],
  listMetadataResolved = true
): boolean {
  if (entitlementReadOnly) return true;
  if (!view.startsWith("list:")) return false;
  if (!listMetadataResolved) return true;
  const listId = view.slice("list:".length);
  return Boolean(lists.find((candidate) => candidate.id === listId)?.archivedAt);
}

const readJson = <T,>(response: Response) =>
  readTaskSystemJson<T>(response, "The task request could not be completed.");

type TaskLibraryRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export async function loadTaskPageWindow(
  parameters: URLSearchParams,
  pageCount: number,
  request: TaskLibraryRequest = fetch,
  signal?: AbortSignal
): Promise<LoadedTaskPageWindow> {
  let tasks: PlannerTask[] = [];
  let cursor: string | null = null;
  let nextCursor: string | null = null;
  let total: number | undefined;
  let loadedPageCount = 0;
  const seenCursors = new Set<string>();

  for (let pageIndex = 0; pageIndex < Math.max(1, Math.floor(pageCount)); pageIndex += 1) {
    const pageParameters = new URLSearchParams(parameters);
    if (cursor) pageParameters.set("cursor", cursor);
    else pageParameters.delete("cursor");

    const payload = await readJson<TaskPagePayload>(
      await request(`/api/task-system/tasks?${pageParameters}`, {
        cache: "no-store",
        signal
      })
    );
    const pageTasks = await enrichPlannerTasksWithStatuses(
      payload.tasks.map(taskSystemTaskToPlannerTask)
    );
    tasks = mergeUniqueTasks(tasks, pageTasks, "append");
    loadedPageCount += 1;
    nextCursor = payload.nextCursor;
    total = payload.total ?? total;

    if (!nextCursor) break;
    if (seenCursors.has(nextCursor)) {
      throw new Error("The task list returned a repeated page. Refresh and try again.");
    }
    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }

  return { tasks, nextCursor, total, loadedPageCount };
}

export async function loadEveryTaskPage(
  parameters: URLSearchParams,
  request: TaskLibraryRequest = fetch,
  maximumTaskCount = Number.POSITIVE_INFINITY
): Promise<PlannerTask[]> {
  let loaded: PlannerTask[] = [];
  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const pageParameters = new URLSearchParams(parameters);
    pageParameters.set("limit", "100");
    if (cursor) pageParameters.set("cursor", cursor);
    const payload = await readJson<TaskPagePayload>(
      await request(`/api/task-system/tasks?${pageParameters}`, { cache: "no-store" })
    );
    if (payload.total !== undefined && payload.total > maximumTaskCount) {
      throw new Error(
        `Select all supports up to ${maximumTaskCount.toLocaleString("en-US")} tasks. Narrow the current filters and try again.`
      );
    }
    const pageTasks = await enrichPlannerTasksWithStatuses(
      payload.tasks.map(taskSystemTaskToPlannerTask)
    );
    loaded = mergeUniqueTasks(loaded, pageTasks, "append");
    if (loaded.length > maximumTaskCount) {
      throw new Error(
        `Select all supports up to ${maximumTaskCount.toLocaleString("en-US")} tasks. Narrow the current filters and try again.`
      );
    }
    cursor = payload.nextCursor;
    if (cursor && seenCursors.has(cursor)) {
      throw new Error("The task list returned a repeated page. Refresh and try again.");
    }
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  return loaded;
}

export async function resolveListTaskScope(
  listId: string,
  request: TaskLibraryRequest = fetch
): Promise<{ expectedTaskVersions: Record<string, number>; taskCount: number }> {
  const [active, trash] = await Promise.all([
    loadEveryTaskPage(new URLSearchParams({ view: "list", listId }), request),
    loadEveryTaskPage(new URLSearchParams({ view: "trash" }), request)
  ]);
  const members = [...active, ...trash.filter((task) => task.listId === listId)];
  if (members.length > 10_000) {
    throw new Error("This List is too large to remove safely in one operation.");
  }
  return {
    expectedTaskVersions: exactTaskVersions(members),
    taskCount: members.length
  };
}

function taskDueLabel(
  task: PlannerTask,
  today: string
): {
  label: string;
  state: "overdue" | "today" | "upcoming";
} | null {
  if (!task.dueDate) return null;
  return {
    label: format(parseISO(task.dueDate), "MMM d"),
    state: task.dueDate < today ? "overdue" : task.dueDate === today ? "today" : "upcoming"
  };
}

function isBraindumpProjection(task: PlannerTask): boolean {
  return task.plannedDate === null && (task.backlogWeekStart ?? null) === null;
}

function sortBraindumpProjection(tasks: PlannerTask[]): PlannerTask[] {
  return [...tasks].sort(
    (left, right) =>
      (left.organizationSortKey ?? left.sortKey) - (right.organizationSortKey ?? right.sortKey) ||
      left.id.localeCompare(right.id)
  );
}

export function TasksClient({
  initialTasks,
  aiTaskSuggestionsEnabled = false,
  initialView,
  initialQuery = "",
  initialPriorities = [],
  initialListIds = [],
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
  offlineReplicaOwnerId,
  offlineReplicaSessionBinding,
  offlineRestore = false
}: TasksClientProps) {
  const router = useRouter();
  const productShell = useAuthenticatedProductShell();
  const {
    braindumpCollapsed,
    focusBraindumpToggle,
    setBraindumpCollapsed,
    setBraindumpCount,
    setMobileNavigationHidden
  } = productShell;
  const quickAddTriggerRef = useRef<HTMLButtonElement>(null);
  const managementTriggerRef = useRef<HTMLButtonElement | null>(null);
  const taskLibraryOverflowTriggerRef = useRef<HTMLButtonElement | null>(null);
  const restoredTaskFocusRef = useRef<string | null>(null);
  const inspectedTaskRef = useRef<PlannerTask | null>(null);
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
  const tasksNotificationsActiveRef = useRef(false);
  const loadedTaskPageCountRef = useRef(taskLibraryPageCount(String(initialPageCount)));
  const requestedTaskPageCountRef = useRef(taskLibraryPageCount(String(initialPageCount)));
  const hydratedSavedViewIdRef = useRef<string | null>(null);
  const archivedLabelsHeadingRef = useRef<HTMLHeadingElement>(null);
  const pendingArchivedLabelFocusRef = useRef<{ labelId: string | null } | null>(null);
  const mockTasksRef = useRef([...initialTasks]);
  const mockTrashIdsRef = useRef(new Set<string>());
  const [selectedView, setSelectedView] = useState<TaskLibraryView>(initialView);
  const [queryDraft, setQueryDraft] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [priorityFilters, setPriorityFilters] = useState<TaskLibraryPriority[]>(initialPriorities);
  const [listFilterIds, setListFilterIds] = useState(initialListIds);
  const [placementFilter, setPlacementFilter] =
    useState<TaskLibraryPlacementFilter>(initialPlacement);
  const [dueFilter, setDueFilter] = useState<TaskLibraryDueFilter>(initialDue);
  const [plannedDateFilter, setPlannedDateFilter] = useState<TaskLibraryDateCriterion | null>(
    initialPlannedDate
  );
  const [dueDateFilter, setDueDateFilter] = useState<TaskLibraryDateCriterion | null>(
    initialDueDate
  );
  const [completionFilter, setCompletionFilter] =
    useState<TaskLibraryCompletionFilter>(initialCompletion);
  const [labelIds, setLabelIds] = useState(initialLabelIds);
  const [labelMatch, setLabelMatch] = useState<"any" | "all">(initialLabelMatch);
  const [sort, setSort] = useState<TaskLibrarySort>(initialSort);
  const [activeSavedViewId, setActiveSavedViewId] = useState<string | null>(
    initialSavedViewId ?? null
  );
  const [tasks, setTasks] = useState<PlannerTask[]>(() =>
    mode === "mock"
      ? filterMockTasks(initialTasks, initialView, initialQuery, today, {
          priorities: initialPriorities,
          listIds: initialListIds,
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
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [total, setTotal] = useState<number | undefined>(tasks.length);
  const [fileCategory, setFileCategory] = useState<"photos" | "files">("photos");
  const [fileItems, setFileItems] = useState<ClientTaskAttachment[]>([]);
  const [fileCursor, setFileCursor] = useState<string | null>(null);
  const [fileTotal, setFileTotal] = useState(0);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filesLoadingMore, setFilesLoadingMore] = useState(false);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [loading, setLoading] = useState(mode === "live");
  const [listsLoading, setListsLoading] = useState(mode === "live");
  const [listMetadataResolved, setListMetadataResolved] = useState(mode === "mock");
  const [metadataLoading, setMetadataLoading] = useState(mode === "live");
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(
    initialQuery.trim().length > 0 ||
      initialPriorities.length > 0 ||
      initialListIds.length > 0 ||
      initialPlacement !== "any" ||
      initialDue !== "any" ||
      initialPlannedDate !== null ||
      initialDueDate !== null ||
      initialCompletion !== "any" ||
      initialLabelIds.length > 0 ||
      initialSort !== "default"
  );
  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(
    initialListIds.length > 0 ||
      initialPriorities.length > 1 ||
      initialPlannedDate !== null ||
      initialDueDate !== null ||
      initialCompletion !== "any"
  );
  const [taskViewLoadResolved, setTaskViewLoadResolved] = useState(mode === "mock");
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddFollowUps, setQuickAddFollowUps] = useState<QuickAddFollowUp[]>([]);
  const [listComposerSurface, setListComposerSurface] = useState<TaskLibraryActionSurface | null>(
    null
  );
  const [listName, setListName] = useState("");
  const [listIcon, setListIcon] = useState<TaskListIconName | null>(null);
  const [listColorToken, setListColorToken] = useState<TaskListColorToken | null>(null);
  const [listSaving, setListSaving] = useState(false);
  const [listRenameOpen, setListRenameOpen] = useState(false);
  const [listRename, setListRename] = useState("");
  const [listRenameIcon, setListRenameIcon] = useState<TaskListIconName | null>(null);
  const [listRenameColorToken, setListRenameColorToken] = useState<TaskListColorToken | null>(null);
  const [listUndo, setListUndo] = useState<ListUndo | null>(null);
  const [labelComposerSurface, setLabelComposerSurface] = useState<TaskLibraryActionSurface | null>(
    null
  );
  const [listLabelManagerOpen, setListLabelManagerOpen] = useState(false);
  const [listLabelManagerLoading, setListLabelManagerLoading] = useState(false);
  const [listLabelManagerError, setListLabelManagerError] = useState<string | null>(null);
  const [listLabelSaving, setListLabelSaving] = useState(false);
  const [labelName, setLabelName] = useState("");
  const [labelColorToken, setLabelColorToken] = useState<TaskLabelColorToken>("stone");
  const [labelRenameOpen, setLabelRenameOpen] = useState(false);
  const [labelRename, setLabelRename] = useState("");
  const [labelColorOpen, setLabelColorOpen] = useState(false);
  const [labelRecolorToken, setLabelRecolorToken] = useState<TaskLabelColorToken>("stone");
  const [labelSaving, setLabelSaving] = useState(false);
  const [labelUndo, setLabelUndo] = useState<TaskLibraryLabel | null>(null);
  const [labelRemovalIntent, setLabelRemovalIntent] = useState<TaskLibraryLabel | null>(null);
  const [labelRemovalConfirmation, setLabelRemovalConfirmation] = useState("");
  const [retainArchivedLabelsHeading, setRetainArchivedLabelsHeading] = useState(false);
  const [savedViewComposerOpen, setSavedViewComposerOpen] = useState(false);
  const [savedViewName, setSavedViewName] = useState("");
  const [savedViewRenameOpen, setSavedViewRenameOpen] = useState(false);
  const [savedViewRename, setSavedViewRename] = useState("");
  const [savedViewSaving, setSavedViewSaving] = useState(false);
  const [managementError, setManagementError] = useState<string | null>(null);
  const [refreshRevision, setRefreshRevision] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingTaskId, setPendingTaskId] = useState<string | null>(null);
  const [inspectedTask, setInspectedTaskValue] = useState<PlannerTask | null>(null);
  const [permanentDeleteTask, setPermanentDeleteTask] = useState<PlannerTask | null>(null);
  const [permanentDeleteConfirmation, setPermanentDeleteConfirmation] = useState("");
  const [listRemovalIntent, setListRemovalIntent] = useState<{
    list: TaskLibraryList;
    expectedTaskVersions: Record<string, number>;
    taskCount: number;
  } | null>(null);
  const [listRemovalConfirmation, setListRemovalConfirmation] = useState("");
  const [selectionMode, setSelectionMode] = useState(false);
  const desktopFinePointer = useDesktopFinePointer();
  const taskSelectionScopeRef = useRef<HTMLDivElement>(null);
  const selectionAnchorRef = useRef<string | null>(null);
  const selectedTaskOrderRef = useRef<string[] | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(() => new Set());
  const [groupingTasks, setGroupingTasks] = useState<PlannerTask[]>([]);
  const [groupingDialogOpen, setGroupingDialogOpen] = useState(false);
  const [groupingSaving, setGroupingSaving] = useState(false);
  const [groupingError, setGroupingError] = useState<string | null>(null);
  const [batchSaving, setBatchSaving] = useState(false);
  const [selectingAllFiltered, setSelectingAllFiltered] = useState(false);
  const [completedGroupExpanded, setCompletedGroupExpanded] = useState(true);
  const [offlineDeleteUndo, setOfflineDeleteUndo] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [trashUndo, setTrashUndo] = useState<PlannerTask | null>(null);
  const [hiddenSmartViews, setHiddenSmartViews] = useState<Set<PredefinedSmartViewId>>(
    () => new Set()
  );
  const clearTaskSelection = useCallback(() => {
    selectAllControllerRef.current?.abort();
    selectAllControllerRef.current = null;
    setSelectingAllFiltered(false);
    selectionAnchorRef.current = null;
    selectedTaskOrderRef.current = null;
    setSelectionMode(false);
    setSelectedTaskIds(new Set());
  }, []);

  const showTasksNotification = useCallback((show: () => void) => {
    if (tasksNotificationsActiveRef.current) show();
  }, []);

  useEffect(() => {
    tasksNotificationsActiveRef.current = true;
    return () => {
      tasksNotificationsActiveRef.current = false;
      for (const id of TASKS_NOTIFICATION_IDS) notifications.dismiss(id);
    };
  }, []);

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
    setSavedViewComposerOpen(false);
    setSavedViewRenameOpen(false);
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
      labelIds,
      labelMatch,
      listFilterIds,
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
  const hasActiveFilters =
    priorityFilters.length > 0 ||
    listFilterIds.length > 0 ||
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
    placementFilter !== "any",
    dueFilter !== "any",
    plannedDateFilter !== null,
    dueDateFilter !== null,
    completionFilter !== "any",
    labelIds.length > 0,
    sort !== "default"
  ].filter(Boolean).length;

  const activeLists = useMemo(
    () =>
      lists.filter((list) => !list.archivedAt).sort((left, right) => left.sortKey - right.sortKey),
    [lists]
  );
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
  useEffect(() => {
    setBraindumpCount(braindumpTasks.length);
    return () => setBraindumpCount(0);
  }, [braindumpTasks.length, setBraindumpCount]);
  useEffect(() => {
    setMobileNavigationHidden(Boolean(activeInspectedTask));
    return () => setMobileNavigationHidden(false);
  }, [activeInspectedTask, setMobileNavigationHidden]);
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
      notifications.info(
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
  const dueOptions = useMemo<TaskDayOption[]>(() => createDueDateOptions(today), [today]);
  const offlineCaptureEnabled =
    mode === "live" &&
    Boolean(offlineReplicaOwnerId) &&
    (Boolean(offlineReplicaSessionBinding) || offlineRestore);
  const quickAddReplica = useMemo(
    () =>
      createPlannerReplica({
        ownerId: offlineReplicaOwnerId ?? "offline-quick-add-disabled",
        mode: offlineCaptureEnabled ? "live" : "mock",
        initialTasks,
        entitlement,
        syncScopeToken: offlineCaptureEnabled ? offlineReplicaSessionBinding : null
      }),
    [
      entitlement,
      initialTasks,
      offlineCaptureEnabled,
      offlineReplicaOwnerId,
      offlineReplicaSessionBinding
    ]
  );
  const localReplicaSnapshot = useSyncExternalStore(
    quickAddReplica.subscribe,
    quickAddReplica.getSnapshot,
    quickAddReplica.getSnapshot
  );
  const mergeSyncedOfflineTask = useCallback(
    (task: PlannerTask) => {
      setTasks((current) => {
        const isVisible =
          filterMockTasks([task], selectedView, query, today, filters, mockTrashIdsRef.current)
            .length === 1;
        return isVisible
          ? mergeTasksInStableOrder(current, [task], "prepend")
          : current.filter((candidate) => candidate.id !== task.id);
      });
      setRefreshRevision((current) => current + 1);
    },
    [filters, query, selectedView, setRefreshRevision, today]
  );
  const offlineQuickAdd = useOfflineQuickAdd({
    replica: quickAddReplica,
    authenticatedOnlineBefore: offlineCaptureEnabled,
    canWrite: offlineCaptureEnabled && entitlement.canWrite,
    onSyncedTask: mergeSyncedOfflineTask
  });
  const quickAddOffline = mode === "live" && !offlineQuickAdd.online;
  const quickAddReadOnly = readOnly || (quickAddOffline && !offlineCaptureEnabled);
  const offlineCaptureError = offlineCaptureEnabled
    ? (offlineQuickAdd.storageError ?? offlineQuickAdd.lastError)
    : null;
  const taskCreationDrafts = useTaskCreationDrafts({
    ownerId: offlineReplicaOwnerId ?? null,
    sessionBinding: offlineReplicaSessionBinding ?? null,
    enabled: localReplicaSnapshot.initialized
  });
  const destructiveChangesDisabled = taskViewReadOnly || batchSaving || listSaving;
  const serverOnlyTaskChangesDisabled =
    destructiveChangesDisabled || (mode === "live" && !offlineQuickAdd.online);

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
    if (selectedView === "trash" || selectedView === "files") return;
    const localView = filterMockTasks(localTasks, selectedView, query, today, filters);
    const sameQuery = replicaTaskQueryRef.current === taskQueryIdentity;
    replicaTaskQueryRef.current = taskQueryIdentity;
    setTasks((current) =>
      sameQuery ? mergeTasksInStableOrder(current, localView, "prepend", true) : localView
    );
    setTotal(localView.length);
    setLoading(false);
  }, [filters, localReplicaSnapshot, mode, query, selectedView, taskQueryIdentity, today]);

  useResourceLifetime(quickAddReplica, (replica) => replica.close());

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

  const focusInspectorClose = useCallback(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.querySelector<HTMLButtonElement>("[data-task-inspector-close]")?.focus();
      });
    });
  }, []);

  function openTaskInspector(task: PlannerTask) {
    const activeElement = document.activeElement;
    const braindumpTrigger =
      activeElement instanceof HTMLElement && activeElement.closest("[data-desktop-braindump-task]")
        ? activeElement
        : null;
    inspectorTriggerRef.current = braindumpTrigger;
    inspectorFocusSnapshotRef.current = braindumpTrigger
      ? null
      : (captureTaskLibraryBackgroundFocus() ?? captureTaskLibraryTaskFocus(task.id));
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

  function closeTaskInspector() {
    const currentInspector = inspectedTaskRef.current;
    const focusSnapshot =
      inspectorFocusSnapshotRef.current ??
      (currentInspector ? captureTaskLibraryTaskFocus(currentInspector.id) : null);
    const consumesHistoryEntry = Boolean(taskInspectorHistoryTaskId(window.history.state));
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && activeElement.closest("[data-task-inspector]")) {
      activeElement.blur();
    }
    setInspectedTask(null);
    if (consumesHistoryEntry) window.history.back();
    const trigger = inspectorTriggerRef.current;
    inspectorTriggerRef.current = null;
    if (trigger) {
      requestAnimationFrame(() => {
        if (trigger?.isConnected) trigger.focus();
      });
    } else if (focusSnapshot) {
      restoreTaskLibraryBackgroundFocus(focusSnapshot);
    }
  }

  function mergeBraindumpTaskLocally(task: PlannerTask) {
    setBraindumpTasks((current) => {
      const withoutTask = current.filter((candidate) => candidate.id !== task.id);
      return !task.completed && isBraindumpProjection(task)
        ? sortBraindumpProjection([...withoutTask, task])
        : withoutTask;
    });
    setCompletedBraindumpTasks((current) => {
      const withoutTask = current.filter((candidate) => candidate.id !== task.id);
      return completedBraindumpStatus === "loaded" && task.completed && isBraindumpProjection(task)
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
      if (mode === "mock") {
        return filterMockTasks(
          mockTasksRef.current,
          selectedView,
          query,
          today,
          filters,
          mockTrashIdsRef.current
        );
      }
      return current.some((candidate) => candidate.id === task.id)
        ? mergeTasksInStableOrder(current, [task], "append")
        : current;
    });
    setInspectedTask((current) =>
      current?.id === task.id ? mergeTasksInStableOrder([current], [task], "append")[0]! : current
    );
    mergeBraindumpTaskLocally(task);
  }

  function updateTaskMetadata(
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
      >
    >
  ) {
    if (mode === "mock") {
      mockTasksRef.current = mockTasksRef.current.map((task) =>
        task.id === taskId ? { ...task, ...values } : task
      );
    }
    setTasks((current) => {
      const next = current.map((task) => (task.id === taskId ? { ...task, ...values } : task));
      tasksRef.current = next;
      return next;
    });
    setInspectedTask((current) => (current?.id === taskId ? { ...current, ...values } : current));
    setBraindumpTasks((current) =>
      current.map((task) => (task.id === taskId ? { ...task, ...values } : task))
    );
    setCompletedBraindumpTasks((current) =>
      current.map((task) => (task.id === taskId ? { ...task, ...values } : task))
    );
  }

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
    return (
      <TaskChecklistPopover
        taskTitle={task.title}
        completed={progress.completed}
        total={progress.total}
      >
        <TaskAdvancedProperties
          task={task}
          today={today}
          timeZone={timeZone}
          mode={mode}
          readOnly={disabled}
          online={mode === "mock" || offlineQuickAdd.online}
          display="checklist"
          onTaskCreated={mergeChecklistCreatedTask}
          onTaskMetadataChange={updateTaskMetadata}
        />
      </TaskChecklistPopover>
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
    if (!isTaskSystemConflict(error)) return null;

    const currentPayload = taskSystemConflictTask<TaskSystemTaskPayload>(error);
    if (currentPayload) {
      mergeTaskLocally(taskSystemTaskToPlannerTask({ ...currentPayload }));
    }
    const message =
      taskSystemConflictMessage(error, { draftPreserved: options.draftPreserved }) ??
      "This item changed elsewhere. Review the latest version and try again.";
    if (options.surfaceError !== false) {
      setError(message);
      setStatusMessage(null);
    }
    setRefreshRevision((current) => current + 1);
    return message;
  }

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
        setError(null);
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
        setError(null);
        setTaskViewLoadResolved(true);
        return;
      }

      const parameters = taskLibraryQueryParameters(selectedView, {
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
      if (!background) setError(null);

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
              fetch,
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
              fetch,
              controller.signal
            );
            loadedTasks = pageWindow.tasks;
            loadedNextCursor = pageWindow.nextCursor;
            loadedTotal = pageWindow.total;
            loadedPageCount = pageWindow.loadedPageCount;
          } else {
            const payload = await readJson<TaskPagePayload>(
              await fetch(`/api/task-system/tasks?${parameters}`, {
                cache: "no-store",
                signal: controller.signal
              })
            );
            loadedTasks = await enrichPlannerTasksWithStatuses(
              payload.tasks.map(taskSystemTaskToPlannerTask),
              fetch
            );
            loadedNextCursor = payload.nextCursor;
            loadedTotal = payload.total;
          }
          if (controller.signal.aborted) return;
          setTasks((current) =>
            options.append ? mergeUniqueTasks(current, loadedTasks, "append") : loadedTasks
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
          setError(null);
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
            setError(loadError instanceof Error ? loadError.message : "Tasks could not be loaded.");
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
      sort,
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

  const loadFiles = useCallback(
    async (options: { append?: boolean; cursor?: string | null } = {}) => {
      if (selectedView !== "files") return;
      if (mode === "mock") {
        setFileItems([]);
        setFileCursor(null);
        setFileTotal(0);
        setFilesLoading(false);
        setFilesLoadingMore(false);
        setFilesError(null);
        setTaskViewLoadResolved(true);
        return;
      }
      if (options.append) setFilesLoadingMore(true);
      else setFilesLoading(true);
      setFilesError(null);
      try {
        const parameters = new URLSearchParams({ category: fileCategory, limit: "50" });
        if (query) parameters.set("query", query);
        if (options.cursor) parameters.set("cursor", options.cursor);
        const payload = await readJson<{
          attachments: ClientTaskAttachment[];
          nextCursor: string | null;
          total: number;
        }>(await fetch(`/api/task-attachments?${parameters}`, { cache: "no-store" }));
        setFileItems((current) =>
          options.append
            ? [
                ...current,
                ...payload.attachments.filter(
                  ({ id }) => !current.some((attachment) => attachment.id === id)
                )
              ]
            : payload.attachments
        );
        setFileCursor(payload.nextCursor);
        setFileTotal(payload.total);
      } catch (loadError) {
        setFilesError(
          loadError instanceof Error ? loadError.message : "Files could not be loaded."
        );
      } finally {
        setFilesLoading(false);
        setFilesLoadingMore(false);
        setTaskViewLoadResolved(true);
      }
    },
    [fileCategory, mode, query, selectedView]
  );

  useEffect(() => {
    if (selectedView !== "files") return;
    void refreshRevision;
    void loadFiles();
  }, [loadFiles, refreshRevision, selectedView]);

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
        (input, init) => fetch(input, { ...init, signal: controller.signal })
      )
        .then((loaded) => {
          if (controller.signal.aborted) return;
          setBraindumpTasks(sortBraindumpProjection(loaded));
          setBraindumpError(null);
        })
        .catch((loadError: unknown) => {
          if (loadError instanceof DOMException && loadError.name === "AbortError") return;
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
  }, [braindumpRefreshRevision, localReplicaSnapshot.initialized, mode, refreshRevision]);

  useEffect(() => {
    const taskId = restoredTaskFocusRef.current;
    if (!taskId) return;
    const trigger = document.querySelector<HTMLButtonElement>(
      `[data-task-library-task="${taskId}"] button[aria-label^="View details"]`
    );
    if (!trigger) return;
    restoredTaskFocusRef.current = null;
    trigger.focus();
  }, [tasks]);

  useEffect(() => {
    void refreshRevision;
    if (mode === "mock") return;
    const controller = new AbortController();
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setListsLoading(true);
      setListMetadataResolved(false);
    });
    void Promise.all(
      ["false", "true"].map((archived) =>
        fetch(`/api/task-system/lists?archived=${archived}`, {
          cache: "no-store",
          signal: controller.signal
        }).then((response) => readJson<{ lists: TaskLibraryList[] }>(response))
      )
    )
      .then(([active, archived]) => {
        if (cancelled) return;
        const loadedLists = [...active.lists, ...archived.lists];
        setLists(loadedLists);
        setListMetadataResolved(true);
        if (selectedView === "archived") setTotal(archived.lists.length);
      })
      .catch((listError: unknown) => {
        if (listError instanceof DOMException && listError.name === "AbortError") return;
        if (cancelled) return;
        setError(listError instanceof Error ? listError.message : "Lists could not be loaded.");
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
  }, [mode, refreshRevision, selectedView]);

  useEffect(() => {
    void refreshRevision;
    if (mode === "mock") return;
    if (activeLists.length === 0) {
      setListLabels([]);
      return;
    }
    const controller = new AbortController();
    void Promise.all(
      activeLists.map((list) =>
        fetch(`/api/task-system/lists/${encodeURIComponent(list.id)}/labels?archived=false`, {
          cache: "no-store",
          signal: controller.signal
        }).then((response) => readJson<{ labels: TaskLibraryLabel[] }>(response))
      )
    )
      .then((payloads) => {
        if (!controller.signal.aborted) {
          setListLabels(payloads.flatMap(({ labels: scopedLabels }) => scopedLabels));
        }
      })
      .catch((listLabelError: unknown) => {
        if (listLabelError instanceof DOMException && listLabelError.name === "AbortError") return;
        setError(
          listLabelError instanceof Error
            ? listLabelError.message
            : "List labels could not be loaded."
        );
      });
    return () => controller.abort();
  }, [activeLists, mode, refreshRevision]);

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
      fetch(path, {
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
        setLabels([...activeLabelsPayload.labels, ...archivedLabelsPayload.labels]);
        setSavedViews([...activePayload.views, ...archivedPayload.views]);
      })
      .catch((metadataError: unknown) => {
        if (metadataError instanceof DOMException && metadataError.name === "AbortError") return;
        setError(
          metadataError instanceof Error
            ? metadataError.message
            : "Labels and saved views could not be loaded."
        );
      })
      .finally(() => setMetadataLoading(false));
    return () => controller.abort();
  }, [mode, refreshRevision]);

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
          setError(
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
      queueMicrotask(() => setError(resolved.error));
      return;
    }
    hydratedSavedViewIdRef.current = savedView.id;
    queueMicrotask(() => {
      setSelectedView(resolved.view);
      setQueryDraft(resolved.state.query);
      setQuery(resolved.state.query);
      setPriorityFilters(resolved.state.priorities);
      setListFilterIds(resolved.state.listIds);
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
      setError(null);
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
      setQuickAddOpen(true);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [quickAddReadOnly]);

  useEffect(() => {
    function onTaskShortcut(event: KeyboardEvent) {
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
        taskViewReadOnly || selectedView === "trash" || pendingTaskId === task.id || batchSaving;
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
    }

    document.addEventListener("keydown", onTaskShortcut);
    return () => document.removeEventListener("keydown", onTaskShortcut);
  });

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
      const focusSnapshot =
        inspectorFocusSnapshotRef.current ?? captureTaskLibraryTaskFocus(closingTask.id);
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLElement && activeElement.closest("[data-task-inspector]")) {
        activeElement.blur();
      }
      setInspectedTask(null);
      const trigger = inspectorTriggerRef.current;
      inspectorTriggerRef.current = null;
      if (trigger) {
        requestAnimationFrame(() => {
          if (trigger.isConnected) trigger.focus();
        });
      } else if (focusSnapshot) {
        restoreTaskLibraryBackgroundFocus(focusSnapshot);
      }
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
  }, [focusInspectorClose, setInspectedTask]);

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
    sort
  ]);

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
      if (!taskInspectorHistoryTaskId(window.history.state)) setInspectedTask(null);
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

  function currentUrlState(overrides: Partial<TaskLibraryUrlState> = {}): TaskLibraryUrlState {
    return {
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
      savedViewId: activeSavedViewId,
      ...overrides
    };
  }

  function resetTaskPageWindow() {
    requestedTaskPageCountRef.current = 1;
    loadedTaskPageCountRef.current = 1;
    setNextCursor(null);
  }

  function pushLibraryUrl(url: string) {
    if (mode === "mock") {
      window.history.pushState({}, "", url);
    } else {
      router.push(url);
    }
  }

  function replaceLibraryUrl(url: string) {
    if (mode === "mock") {
      window.history.replaceState({}, "", url);
    } else {
      router.replace(url);
    }
  }

  function navigateToView(nextId: string) {
    setRetainArchivedLabelsHeading(false);
    clearTaskSelection();
    setCompletedGroupExpanded(true);
    setInspectedTask(null);
    closeManagementEditors(false);
    if (nextId.startsWith("label:")) {
      const labelId = nextId.slice("label:".length);
      const label = activeLabels.find((candidate) => candidate.id === labelId);
      if (!label) {
        setError("The label is unavailable.");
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
      setError(null);
      pushLibraryUrl(taskLibraryUrl("all", state));
      return;
    }
    if (nextId.startsWith("saved:")) {
      const savedView = activeSavedViews.find(
        (candidate) => candidate.id === nextId.slice("saved:".length)
      );
      if (!savedView) {
        setError("The saved view is unavailable.");
        return;
      }
      const resolved = urlStateFromSavedView(savedView);
      if ("error" in resolved) {
        setError(resolved.error);
        return;
      }
      setSelectedView(resolved.view);
      setQueryDraft(resolved.state.query);
      setQuery(resolved.state.query);
      setPriorityFilters(resolved.state.priorities);
      setListFilterIds(resolved.state.listIds);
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
      setError(null);
      pushLibraryUrl(taskLibraryUrl(resolved.view, resolved.state));
      return;
    }
    const nextView = nextId as TaskLibraryView;
    setSelectedView(nextView);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    pushLibraryUrl(taskLibraryUrl(nextView, currentUrlState({ savedViewId: null })));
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

  function submitSearch(nextQuery: string) {
    setQuery(nextQuery);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, currentUrlState({ query: nextQuery, savedViewId: null }))
    );
  }

  function changePriority(nextPriority: TaskLibraryPriorityFilter) {
    const priorities = nextPriority === "any" ? [] : [nextPriority];
    setPriorityFilters(priorities);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, currentUrlState({ priorities, savedViewId: null }))
    );
  }

  function changeStructuredFilters(
    changes: Pick<
      TaskLibraryUrlState,
      "priorities" | "listIds" | "plannedDate" | "dueDate" | "completion"
    >
  ) {
    setPriorityFilters(changes.priorities);
    setListFilterIds(changes.listIds);
    setPlannedDateFilter(changes.plannedDate);
    setDueDateFilter(changes.dueDate);
    setCompletionFilter(changes.completion);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, currentUrlState({ ...changes, savedViewId: null }))
    );
  }

  function changePlacement(nextPlacement: TaskLibraryPlacementFilter) {
    setPlacementFilter(nextPlacement);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, currentUrlState({ placement: nextPlacement, savedViewId: null }))
    );
  }

  function changeDue(nextDue: TaskLibraryDueFilter) {
    setDueFilter(nextDue);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, currentUrlState({ due: nextDue, savedViewId: null }))
    );
  }

  function changeLabels(nextLabelIds: string[]) {
    changeLabelCriteria(nextLabelIds, "any");
  }

  function changeLabelCriteria(nextLabelIds: string[], nextLabelMatch: "any" | "all") {
    setLabelIds(nextLabelIds);
    setLabelMatch(nextLabelMatch);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(
        selectedView,
        currentUrlState({
          labelIds: nextLabelIds,
          labelMatch: nextLabelMatch,
          savedViewId: null
        })
      )
    );
  }

  function changeSort(nextSort: TaskLibrarySort) {
    setSort(nextSort);
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, currentUrlState({ sort: nextSort, savedViewId: null }))
    );
  }

  function clearFilters() {
    setQueryDraft("");
    setQuery("");
    setPriorityFilters([]);
    setListFilterIds([]);
    setPlacementFilter("any");
    setDueFilter("any");
    setPlannedDateFilter(null);
    setDueDateFilter(null);
    setCompletionFilter("any");
    setLabelIds([]);
    setLabelMatch("any");
    setSort("default");
    setActiveSavedViewId(null);
    resetTaskPageWindow();
    replaceLibraryUrl(
      taskLibraryUrl(selectedView, {
        query: "",
        priorities: [],
        listIds: [],
        placement: "any",
        due: "any",
        plannedDate: null,
        dueDate: null,
        completion: "any",
        labelIds: [],
        labelMatch: "any",
        sort: "default",
        savedViewId: null
      })
    );
  }

  async function createList(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = listName.trim();
    if (!name || listSaving || readOnly) return;
    setListSaving(true);
    try {
      if (mode === "mock") {
        const list: TaskLibraryList = {
          id: createMutationId(),
          name,
          icon: listIcon,
          colorToken: listColorToken,
          sortKey: (lists.at(-1)?.sortKey ?? 0) + 1024,
          archivedAt: null,
          version: 1
        };
        setLists((current) => [...current, list]);
        navigateToView(`list:${list.id}`);
      } else {
        const { list } = await readJson<{ list: TaskLibraryList }>(
          await fetch("/api/task-system/lists", {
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
      const withoutUpdated = current.filter((list) => list.id !== nextList.id);
      return [...withoutUpdated, nextList];
    });
  }

  async function mutateList(
    list: TaskLibraryList,
    action: "rename" | "archive" | "restore",
    update?: {
      name: string;
      icon: TaskListIconName | null;
      colorToken: TaskListColorToken | null;
    }
  ): Promise<TaskLibraryList> {
    if (readOnly) throw new Error("Lists are read-only.");
    if (mode === "mock") {
      const nextList: TaskLibraryList = {
        ...list,
        name: action === "rename" && update ? update.name : list.name,
        icon: action === "rename" && update ? update.icon : list.icon,
        colorToken: action === "rename" && update ? update.colorToken : list.colorToken,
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

    const { list: nextList } = await readJson<{ list: TaskLibraryList }>(
      await fetch(`/api/task-system/lists/${encodeURIComponent(list.id)}`, {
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
    if (!selectedList || !name || listSaving || readOnly) return;
    setListSaving(true);
    try {
      await mutateList(selectedList, "rename", {
        name,
        icon: listRenameIcon,
        colorToken: listRenameColorToken
      });
      closeManagementEditors();
      setError(null);
    } catch (renameError) {
      setManagementError(
        renameError instanceof Error ? renameError.message : "The List could not be renamed."
      );
    } finally {
      setListSaving(false);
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
                await fetch("/api/task-system/lists", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    mutationId: createMutationId(),
                    name: change.list.name,
                    icon: change.list.icon,
                    colorToken: change.list.colorToken,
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

  async function reorderActiveLists(itemIds: string[]) {
    if (listSaving || readOnly) return;
    const listIds = itemIds.map((itemId) => itemId.replace(/^list:/, ""));
    const byId = new Map(activeLists.map((list) => [list.id, list]));
    const nextOrder = listIds
      .map((listId) => byId.get(listId))
      .filter(Boolean) as TaskLibraryList[];
    if (
      nextOrder.length !== activeLists.length ||
      nextOrder.every((list, index) => list.id === activeLists[index]?.id)
    ) {
      return;
    }
    setListSaving(true);
    try {
      let reordered: TaskLibraryList[];
      if (mode === "mock") {
        reordered = nextOrder.map((list, index) => ({
          ...list,
          sortKey: (index + 1) * 1024,
          version: list.version + 1
        }));
      } else {
        ({ lists: reordered } = await readJson<{ lists: TaskLibraryList[] }>(
          await fetch("/api/task-system/lists/reorder", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              mutationId: createMutationId(),
              listIds: nextOrder.map((list) => list.id),
              expectedVersions: exactListVersions(activeLists)
            })
          })
        ));
      }
      const activeIds = new Set(reordered.map(({ id }) => id));
      setLists((current) => [...reordered, ...current.filter(({ id }) => !activeIds.has(id))]);
      setError(null);
      setStatusMessage("List order updated.");
    } catch (reorderError) {
      setError(
        reorderError instanceof Error ? reorderError.message : "The Lists could not be reordered."
      );
    } finally {
      setListSaving(false);
    }
  }

  async function moveSelectedList(direction: -1 | 1) {
    if (!selectedList || listSaving || readOnly) return;
    const currentIndex = activeLists.findIndex((list) => list.id === selectedList.id);
    const targetIndex = currentIndex + direction;
    if (currentIndex < 0 || targetIndex < 0 || targetIndex >= activeLists.length) return;
    const nextOrder = [...activeLists];
    [nextOrder[currentIndex], nextOrder[targetIndex]] = [
      nextOrder[targetIndex]!,
      nextOrder[currentIndex]!
    ];
    await reorderActiveLists(nextOrder.map(({ id }) => id));
  }

  function removeListLocally(listId: string) {
    setLists((current) => current.filter((list) => list.id !== listId));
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
    const removalMutationId = createMutationId();
    if (mode === "live") {
      await readJson<{ listId: string; removed: boolean; unassignedTaskCount: number }>(
        await fetch(`/api/task-system/lists/${encodeURIComponent(intent.list.id)}`, {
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
          : await resolveListTaskScope(selectedList.id);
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
      } else {
        const parameters = taskLibraryQueryParameters(selectedView, currentUrlState(), 100);
        filteredTasks = await loadEveryTaskPage(
          parameters,
          (input, init) => fetch(input, { ...init, signal: controller.signal }),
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
      const next = changeTaskSelection(
        selectedTaskIds,
        task.id,
        visibleTaskIds(taskSelectionScopeRef.current),
        selectionAnchorRef.current,
        event
      );
      selectionAnchorRef.current = next.anchorId;
      setSelectionMode(next.selectedIds.size > 0);
      setSelectedTaskIds(next.selectedIds);
      setStatusMessage(
        `${next.selectedIds.size} ${next.selectedIds.size === 1 ? "task" : "tasks"} selected.`
      );
      return;
    }

    clearTaskSelection();
    openTaskInspector(task);
  }

  function handleTaskContextMenuOpen(task: PlannerTask) {
    if (!selectedTaskIds.has(task.id)) selectedTaskOrderRef.current = null;
    const next = selectionForContextMenu(selectedTaskIds, task.id);
    selectionAnchorRef.current = next.anchorId;
    setSelectionMode(true);
    setSelectedTaskIds(next.selectedIds);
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

  function openGroupingDialog() {
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length < 2) return;
    setGroupingTasks(selectedTasks);
    setGroupingError(null);
    setGroupingDialogOpen(true);
  }

  async function suggestDuration(task: PlannerTask): Promise<number> {
    const result = await requestTaskSuggestion({
      kind: "duration",
      taskId: task.id,
      expectedVersion: task.version ?? 0
    });
    if (result.kind !== "duration") throw new Error("Unexpected suggestion");
    return result.minutes;
  }

  async function suggestLabels(task: PlannerTask): Promise<readonly string[]> {
    const result = await requestTaskSuggestion({
      kind: "labels",
      taskId: task.id,
      expectedVersion: task.version ?? 0
    });
    if (result.kind !== "labels") throw new Error("Unexpected suggestion");
    return result.labels.map(({ id }) => id);
  }

  async function suggestGroupingTitle(): Promise<string> {
    const result = await requestTaskSuggestion({
      kind: "grouping_title",
      sourceTaskIds: groupingTasks.map(({ id }) => id),
      expectedVersions: exactTaskVersions(groupingTasks)
    });
    if (result.kind !== "grouping_title") throw new Error("Unexpected suggestion");
    return result.title;
  }

  async function submitTaskGrouping(title: string) {
    if (groupingTasks.length < 2 || groupingSaving) return;
    if (mode === "mock" || !offlineQuickAdd.online) {
      setGroupingError("Grouping tasks is unavailable while offline.");
      return;
    }
    setGroupingSaving(true);
    setGroupingError(null);
    try {
      const result = await readJson<{ parentTaskId: string }>(
        await fetch("/api/task-system/tasks/group-as-checklist", {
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
        await fetch(`/api/task-system/tasks/${encodeURIComponent(result.parentTaskId)}`, {
          cache: "no-store"
        })
      );
      const parent = taskSystemTaskToPlannerTask(payload.task);
      const sourceIds = new Set(groupingTasks.map(({ id }) => id));
      setTasks((current) => [
        parent,
        ...current.filter((task) => !sourceIds.has(task.id) && task.id !== parent.id)
      ]);
      for (const source of groupingTasks) removeBraindumpTaskLocally(source.id);
      mergeBraindumpTaskLocally(parent);
      clearTaskSelection();
      setGroupingDialogOpen(false);
      setGroupingTasks([]);
      setStatusMessage(`Created ${parent.title} with ${groupingTasks.length} checklist items.`);
      setRefreshRevision((current) => current + 1);
      openTaskInspector(parent);
    } catch {
      setGroupingError("The tasks could not be grouped. Refresh and try again.");
    } finally {
      setGroupingSaving(false);
    }
  }

  async function toggleSelectedTasksCompletion() {
    const selectedTasks = selectedTasksInVisibleOrder();
    const completed = !selectedTasks.every((task) => task.completed);
    for (const task of selectedTasks) {
      if (task.completed !== completed) {
        await mutateTask(task, "complete", { completed }, false);
      }
    }
    clearTaskSelection();
  }

  async function tomorrowDestinationIndex(
    destinationGroup: string,
    destinationTasks: readonly PlannerTask[],
    movingTasks: readonly PlannerTask[]
  ): Promise<number> {
    const tomorrow = format(addDays(parseISO(today), 1), "yyyy-MM-dd");
    if (destinationGroup !== tomorrow) return destinationTasks.length;
    let workdayStartMinutes = 9 * 60;
    let planningIncrementMinutes: 5 | 10 | 15 | 30 | 60 = 5;
    if (mode === "live" && offlineQuickAdd.online) {
      try {
        const [workingHoursResponse, incrementResponse] = await Promise.all([
          fetch("/api/preferences/working-hours", { headers: { accept: "application/json" } }),
          fetch("/api/preferences/planning-increment", { headers: { accept: "application/json" } })
        ]);
        if (workingHoursResponse.ok && incrementResponse.ok) {
          const [workingHoursPayload, incrementPayload] = (await Promise.all([
            workingHoursResponse.json(),
            incrementResponse.json()
          ])) as [
            { workingHours?: { startMinutes: number } },
            { planningIncrementMinutes?: 5 | 10 | 15 | 30 | 60 }
          ];
          workdayStartMinutes =
            workingHoursPayload.workingHours?.startMinutes ?? workdayStartMinutes;
          planningIncrementMinutes =
            incrementPayload.planningIncrementMinutes ?? planningIncrementMinutes;
        }
      } catch {
        // The saved preference read is advisory; offline movement uses accepted defaults.
      }
    }
    return tomorrowTaskInsertionIndex(destinationTasks, movingTasks, {
      workdayStartMinutes,
      planningIncrementMinutes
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
    const firstIndex = await tomorrowDestinationIndex(
      destinationGroup,
      destinationTasks,
      selectedTasks
    );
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

  async function assignSelectedTasks(listId: string | null) {
    if (batchSaving || taskViewReadOnly || selectedView === "trash") return;
    const selectedTasks = selectedTasksInVisibleOrder();
    if (selectedTasks.length === 0) return;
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
    try {
      let assignedTasks: PlannerTask[];
      if (mode === "mock") {
        mockTasksRef.current = mockTasksRef.current.map((task) =>
          selectedTaskIds.has(task.id)
            ? { ...task, listId, version: (task.version ?? 0) + 1 }
            : task
        );
        assignedTasks = mockTasksRef.current.filter((task) => selectedTaskIds.has(task.id));
      } else {
        const payload = await readJson<{ tasks: TaskSystemTaskPayload[] }>(
          await fetch("/api/task-system/organization/assign", {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              mutationId: createMutationId(),
              taskIds: selectedTasks.map((task) => task.id),
              listId,
              expectedVersions: exactTaskVersions(selectedTasks),
              ...(targetList ? { expectedListVersion: targetList.version } : {})
            })
          })
        );
        assignedTasks = payload.tasks.map(taskSystemTaskToPlannerTask);
      }
      for (const assignedTask of assignedTasks) mergeTaskLocally(assignedTask);
      clearTaskSelection();
      setError(null);
      setStatusMessage(
        `Moved ${assignedTasks.length} ${
          assignedTasks.length === 1 ? "task" : "tasks"
        } to ${targetList?.name ?? "No list"}.`
      );
      setRefreshRevision((current) => current + 1);
    } catch (assignError) {
      mockTasksRef.current = previousMockTasks;
      setTasks(previousTasks);
      if (!reconcileTaskSystemConflict(assignError)) {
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
        const results = await Promise.allSettled(
          selectedTasks.map(async (task) => {
            const payload = await readJson<{
              taskId: string;
              taskVersion: number;
              labels: TaskLibraryLabel[];
            }>(
              await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}/labels`, {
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
        labeledTasks = results.map(
          (result) => (result as PromiseFulfilledResult<PlannerTask>).value
        );
      }
      for (const labeledTask of labeledTasks) mergeTaskLocally(labeledTask);
      clearTaskSelection();
      setError(null);
      setStatusMessage(
        `Added ${label.name} to ${labeledTasks.length} ${
          labeledTasks.length === 1 ? "task" : "tasks"
        }.`
      );
      setRefreshRevision((current) => current + 1);
    } catch (labelError) {
      mockTasksRef.current = previousMockTasks;
      setTasks(previousTasks);
      if (!reconcileTaskSystemConflict(labelError)) {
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
    if (mode === "mock" || !offlineQuickAdd.online) {
      setListLabelManagerLoading(false);
      return;
    }
    setListLabelManagerLoading(true);
    try {
      const payload = await readJson<{ labels: TaskLibraryLabel[] }>(
        await fetch(`/api/task-system/lists/${encodeURIComponent(list.id)}/labels?archived=all`, {
          cache: "no-store"
        })
      );
      setListLabels((current) => [
        ...current.filter((label) => label.listId !== list.id),
        ...payload.labels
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
      nextLabel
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
          kind: "archive" | "restore";
          idempotencyKey: string;
          labelId: string;
          expectedVersion: number;
        }
  ): Promise<TaskLibraryLabel> {
    if (readOnly || (mode === "live" && !offlineQuickAdd.online)) {
      throw new Error("List-label changes are unavailable while Tasks is read-only or offline.");
    }
    if (mode === "live") {
      const { label } = await readJson<{ label: TaskLibraryLabel }>(
        await fetch(`/api/task-system/lists/${encodeURIComponent(list.id)}/labels`, {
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
    colorToken: TaskLabelColorToken
  ): Promise<TaskLibraryLabel> {
    if (!selectedList) throw new Error("The selected List is no longer available.");
    return withListLabelSaving(async () => {
      const label = await applyListLabelCommand(selectedList, {
        kind: "create",
        expectedCount: selectedListLabels.length,
        idempotencyKey: createMutationId(),
        id: createMutationId(),
        name,
        colorToken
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

  async function setManagedListLabelArchived(label: ListLabelManagerLabel, archived: boolean) {
    if (!selectedList) throw new Error("The selected List is no longer available.");
    await withListLabelSaving(async () => {
      await applyListLabelCommand(selectedList, {
        kind: archived ? "archive" : "restore",
        idempotencyKey: createMutationId(),
        labelId: label.id,
        expectedVersion: label.version
      });
      setStatusMessage(`${archived ? "Archived" : "Restored"} ${label.name}.`);
    });
  }

  async function permanentlyRemoveManagedListLabel(label: ListLabelManagerLabel) {
    if (!selectedList) throw new Error("The selected List is no longer available.");
    await withListLabelSaving(async () => {
      if (mode === "live") {
        await readJson<{ labelId: string; removed: true; version: number }>(
          await fetch(`/api/task-system/list-labels/${encodeURIComponent(label.id)}`, {
            method: "DELETE",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              idempotencyKey: createMutationId(),
              expectedVersion: label.version
            })
          })
        );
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
    setLabels((current) => [...current.filter((label) => label.id !== nextLabel.id), nextLabel]);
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
          kind: "archive" | "restore";
          idempotencyKey: string;
          labelId: string;
          expectedVersion: number;
        }
  ): Promise<TaskLibraryLabel> {
    if (readOnly || (mode === "live" && !offlineQuickAdd.online)) {
      throw new Error("Label changes are unavailable while Tasks is read-only or offline.");
    }
    if (mode === "live") {
      const { label } = await readJson<{ label: TaskLibraryLabel }>(
        await fetch("/api/task-system/labels", {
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

  const labelChangesDisabled =
    readOnly || metadataLoading || (mode === "live" && !offlineQuickAdd.online) || labelSaving;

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
      let reordered: TaskLibraryLabel[];
      if (mode === "mock") {
        reordered = nextOrder.map((label) => ({ ...label, version: label.version + 1 }));
      } else {
        ({ labels: reordered } = await readJson<{ labels: TaskLibraryLabel[] }>(
          await fetch("/api/task-system/labels/reorder", {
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
        colorToken: labelColorToken
      });
      setLabelName("");
      setLabelColorToken("stone");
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
    } catch (renameError) {
      setManagementError(
        renameError instanceof Error ? renameError.message : "The label could not be renamed."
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
      destructiveChangesDisabled
    ) {
      return;
    }
    setLabelSaving(true);
    try {
      if (mode === "live") {
        await readJson<{ labelId: string; removed: true; version: number }>(
          await fetch(`/api/task-system/labels/${encodeURIComponent(label.id)}`, {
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
    if (readOnly || (mode === "live" && !offlineQuickAdd.online)) {
      throw new Error("Saved-view changes are unavailable while Tasks is read-only or offline.");
    }

    if (mode === "live") {
      const { view } = await readJson<{ view: TaskLibrarySavedView }>(
        await fetch("/api/task-system/saved-views", {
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
    readOnly || metadataLoading || (mode === "live" && !offlineQuickAdd.online) || savedViewSaving;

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
    } catch (renameError) {
      setManagementError(
        renameError instanceof Error ? renameError.message : "The saved view could not be renamed."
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
    attachments: TaskAttachmentDraft[]
  ): Promise<QuickAddSubmitResult> {
    const placement = placementForGroup(value.plannedDestination ?? BRAINDUMP_GROUP);
    if (mode === "live" && offlineCaptureEnabled) {
      await quickAddReplica.initialize();
      const selectedLabels = value.labelIds.flatMap((labelId) => {
        const label = allLabelsById.get(labelId);
        return label ? [label] : [];
      });
      const selectedListId = value.listId;
      const globalLabels = selectedLabels.filter((label) => !label.listId);
      const listLabels = selectedListId
        ? selectedLabels.filter((label) => label.listId === selectedListId)
        : [];
      let created = await quickAddReplica.create({
        title: value.title,
        plannedMinutes: value.plannedMinutes,
        priority: value.priority,
        plannedDate: placement.plannedDate,
        backlogWeekStart: placement.backlogWeekStart,
        dueDate: value.dueDate,
        dueTime: value.dueTime
      });
      if (value.listId) {
        const targetList = activeLists.find(({ id }) => id === value.listId);
        if (!targetList) throw new Error("The selected List is no longer available.");
        created = await quickAddReplica.assignList(created.id, value.listId, targetList.version);
      }
      if (globalLabels.length > 0) {
        created = await quickAddReplica.setLabels(
          created.id,
          globalLabels.map(({ id, name }) => ({ id, name }))
        );
      }
      mergeBraindumpTaskLocally(created);
      mergeTaskLocally(created);
      setError(null);
      const drain = offlineQuickAdd.drain();
      if (attachments.length > 0 && offlineReplicaOwnerId) {
        const attachmentDrafts = [...attachments];
        void drain
          .then(() => attachDraftsToTask(offlineReplicaOwnerId, created.id, attachmentDrafts))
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
        void drain;
      }
      if (selectedListId && listLabels.length > 0) {
        const applyListLabels = async (pendingDrain = offlineQuickAdd.drain()) => {
          await pendingDrain;
          const snapshot = await quickAddReplica.sync();
          if (snapshot.pendingCreates.some(({ taskId }) => taskId === created.id)) {
            throw new Error("The task is still waiting to sync.");
          }
          const syncedTask = snapshot.tasks.find(({ id }) => id === created.id);
          if (!syncedTask) throw new Error("The created task could not be refreshed.");
          await assignQuickAddListLabels({
            taskId: created.id,
            expectedTaskVersion: syncedTask.version ?? 0,
            listId: selectedListId,
            labelIds: listLabels.map(({ id }) => id),
            idempotencyKey: operationKeys.labelAssignmentIdempotencyKey
          });
          await quickAddReplica.sync();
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
      return;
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
    mergeBraindumpTaskLocally(savedTask);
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
      showTasksNotification(() => {
        notifications.action(`Deleted “${item.title}” from this device`, {
          id: "tasks-offline-delete-undo",
          action: {
            label: "Undo",
            onClick: () => {
              notifications.dismiss("tasks-offline-delete-undo");
              void undoOfflineCaptureDelete(undo);
            }
          }
        });
      });
      setError(null);
    } catch (deleteError) {
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "The local capture could not be deleted."
      );
    }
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
        const patch = {
          ...(values.title !== undefined ? { title: values.title } : {}),
          ...(values.notes !== undefined ? { notes: values.notes } : {}),
          ...(values.plannedMinutes !== undefined ? { plannedMinutes: values.plannedMinutes } : {}),
          ...(values.priority !== undefined ? { priority: values.priority } : {})
        };
        if (Object.keys(patch).length > 0) updated = await quickAddReplica.patch(task.id, patch);
        if (values.completed !== undefined) {
          updated = await quickAddReplica.setCompletion(task.id, values.completed);
        }
      }
      mergeTaskLocally(updated);
      setError(null);
      if (mode === "live") void offlineQuickAdd.drain();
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
              return quickAddReplica.patch(task.id, { plannedStartMinutes });
            })();
      mergeTaskLocally(updated);
      setError(null);
      if (mode === "live") void offlineQuickAdd.drain();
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
            const scopedLabelIds = nextLabelIds.filter(
              (labelId) => allLabelsById.get(labelId)?.listId === label.listId
            );
            const payload = await readJson<{
              taskId: string;
              taskVersion: number;
              labels: TaskLibraryLabel[];
            }>(
              await fetch(
                `/api/task-system/tasks/${encodeURIComponent(currentTask.id)}/list-labels`,
                {
                  method: "PUT",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    idempotencyKey: createMutationId(),
                    expectedTaskVersion: authoritative.version,
                    listId: label.listId,
                    labelIds: scopedLabelIds
                  })
                }
              )
            );
            const authoritativeById = new Map(
              [
                ...nextLabelIds.flatMap((labelId) => {
                  const option = allLabelsById.get(labelId);
                  return option ? [option] : [];
                }),
                ...payload.labels
              ].map((option) => [option.id, option] as const)
            );
            return {
              taskId: payload.taskId,
              taskVersion: payload.taskVersion,
              labels: nextLabelIds.flatMap((labelId) => {
                const option = authoritativeById.get(labelId);
                return option ? [option] : [];
              })
            };
          }
          await quickAddReplica.initialize();
          const saved = await quickAddReplica.setLabels(
            currentTask.id,
            nextLabelIds.flatMap((labelId) => {
              const option = allLabelsById.get(labelId);
              return option && !option.listId ? [{ id: option.id, name: option.name }] : [];
            })
          );
          void offlineQuickAdd.drain();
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
        destinationIndex ??
        (await tomorrowDestinationIndex(destinationGroup, destinationTasks, [task]));
      const updated =
        mode === "mock"
          ? {
              ...task,
              ...placement,
              sortKey: (index + 1) * 1024,
              version: (task.version ?? 0) + 1
            }
          : await quickAddReplica.place(task.id, { ...placement, index });
      mergeTaskLocally(updated);
      setError(null);
      if (mode === "live") void offlineQuickAdd.drain();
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
          : await quickAddReplica.patch(task.id, {
              dueDate,
              dueTime: normalizedDueTime
            });
      mergeTaskLocally(updated);
      setError(null);
      if (mode === "live") void offlineQuickAdd.drain();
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
    if (mode === "live" && !offlineQuickAdd.online) {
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
    mergeTaskLocally({
      ...currentTask,
      status,
      completed,
      completedAt: completed ? (currentTask.completedAt ?? new Date().toISOString()) : null
    });
    try {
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
          : await assignCanonicalTaskStatus(
              await synchronizeTaskLibraryCanonicalTask(currentTask, quickAddReplica),
              status
            );
      if (taskStatusMutationRevisionRef.current.get(task.id) === revision) {
        mergeTaskLocally(saved);
      }
      setError(null);
      setStatusMessage(`${currentTask.title} moved to ${status.name}.`);
      if (mode === "live") {
        void offlineQuickAdd.drain();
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
          : {
              ...(await quickAddReplica.assignList(task.id, listId, targetList?.version)),
              status: undefined,
              statusOptions: undefined
            };
      mergeTaskLocally(updated);
      setError(null);
      if (mode === "live") {
        void offlineQuickAdd
          .drain()
          .then(async () => {
            const [enriched] = await enrichPlannerTasksWithStatuses([updated]);
            const latest =
              tasksRef.current.find((candidate) => candidate.id === task.id) ??
              braindumpTasksRef.current.find((candidate) => candidate.id === task.id);
            if (enriched && (latest?.listId ?? null) === listId) mergeTaskLocally(enriched);
            setRefreshRevision((current) => current + 1);
          })
          .catch(() => {
            setRefreshRevision((current) => current + 1);
          });
      }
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
      const previousIds = new Set(currentTask.labelIds ?? []);
      const nextIds = new Set(nextLabels.map(({ id }) => id));
      const changedLabelId = [...new Set([...previousIds, ...nextIds])].find(
        (labelId) => previousIds.has(labelId) !== nextIds.has(labelId)
      );
      const changedLabel = changedLabelId
        ? (nextLabels.find(({ id }) => id === changedLabelId) ?? allLabelsById.get(changedLabelId))
        : undefined;
      const effectiveScopeListId =
        changedScopeListId === undefined ? (changedLabel?.listId ?? null) : changedScopeListId;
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
        const payload = await readJson<{
          taskId: string;
          taskVersion: number;
          labels: TaskLibraryLabel[];
        }>(
          await fetch(`/api/task-system/tasks/${encodeURIComponent(currentTask.id)}/list-labels`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              idempotencyKey: createMutationId(),
              expectedTaskVersion: currentTask.version ?? 0,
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
        saved = {
          ...currentTask,
          version: payload.taskVersion,
          labelIds: authoritativeLabels.map(({ id }) => id),
          labels: authoritativeLabels.map(({ name }) => name)
        };
      } else {
        await quickAddReplica.initialize();
        const globallySaved = await quickAddReplica.setLabels(
          currentTask.id,
          nextLabels.filter((label) => !label.listId).map(({ id, name }) => ({ id, name }))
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
      if (mode === "live") void offlineQuickAdd.drain();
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
    surfaceFailure = true
  ): Promise<boolean> {
    const mutationDisabled = viewScoped
      ? destructiveChangesDisabled
      : readOnly || batchSaving || listSaving;
    if (
      mutationDisabled ||
      pendingTaskId === task.id ||
      (action === "restore" && mode === "live" && !offlineQuickAdd.online)
    ) {
      return false;
    }
    const showAuthoritativeProgress = action === "restore" || Boolean(task.recurrenceStatus);
    if (showAuthoritativeProgress) setPendingTaskId(task.id);
    try {
      let savedTask: PlannerTask | null = null;
      if (mode === "mock") {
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
            if (action === "complete") clearTaskSelection();
            return true;
          }
        }
        if (action === "complete") {
          savedTask = await quickAddReplica.setCompletion(task.id, Boolean(values.completed));
          void offlineQuickAdd.drain();
        } else if (action === "trash") {
          await quickAddReplica.delete(task.id);
          savedTask = task;
          void offlineQuickAdd.drain();
        } else {
          const payload = await readJson<{ task: TaskSystemTaskPayload }>(
            await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}`, {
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
      if (action === "complete") clearTaskSelection();
      return true;
    } catch (mutationError) {
      if (!reconcileTaskSystemConflict(mutationError, { surfaceError: surfaceFailure })) {
        if (surfaceFailure) {
          setError(
            mutationError instanceof Error
              ? mutationError.message
              : "The task could not be changed."
          );
        }
        setRefreshRevision((current) => current + 1);
      }
      return false;
    } finally {
      if (showAuthoritativeProgress) setPendingTaskId(null);
    }
  }

  async function trashInspectedTask(task: PlannerTask) {
    if (await mutateTask(task, "trash")) closeTaskInspector();
  }

  async function undoTaskTrash(trashedTask: PlannerTask | null = trashUndo) {
    const task = trashedTask;
    if (!task) return;
    restoredTaskFocusRef.current = task.id;
    if (await mutateTask(task, "restore")) {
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
          await fetch(`/api/task-system/tasks/${encodeURIComponent(task.id)}`, {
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
              fetch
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

    const renderLabelChoice = (labelOption: TaskLibraryLabel) => {
      const selectionState = taskLabelSelectionState(contextTasks, labelOption.id);
      return (
        <ContextMenuCheckboxItem
          key={labelOption.id}
          checked={selectionState === "mixed" ? "mixed" : selectionState === "all"}
          icon={<LabelColorIcon colorToken={labelOption.colorToken} />}
          disabled={
            contextMutationDisabled ||
            contextLabelsLoading ||
            (Boolean(labelOption.listId) && mode === "live" && !offlineQuickAdd.online)
          }
          onCheckedChange={(checked) => void toggleLabelForSelectedTasks(labelOption.id, checked)}
        >
          {labelOption.name}
        </ContextMenuCheckboxItem>
      );
    };

    return (
      <ContextMenuContent
        aria-label={`Actions for ${multipleTasksSelected ? `${contextTaskCount} selected tasks` : task.title}`}
      >
        <ContextMenuLabel className="max-w-72 truncate">
          {multipleTasksSelected ? `${contextTaskCount} tasks selected` : task.title}
        </ContextMenuLabel>
        {!multipleTasksSelected ? (
          <ContextMenuItem icon={<FileTextIcon />} onClick={() => handleTaskActivation(task)}>
            Open details
          </ContextMenuItem>
        ) : null}
        {multipleTasksSelected ? (
          <ContextMenuItem
            icon={<ListChecksIcon />}
            disabled={contextMutationDisabled || mode === "mock" || !offlineQuickAdd.online}
            onClick={openGroupingDialog}
          >
            Group as checklist
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem
          icon={<CheckIcon />}
          disabled={contextMutationDisabled}
          onClick={() => void toggleSelectedTasksCompletion()}
        >
          {contextSelectionAllCompleted ? "Reopen" : "Mark complete"}
          <ContextMenuShortcut keys={["E"]} />
        </ContextMenuItem>
        <ContextMenuItem icon={<CopyIcon />} onClick={() => void copySelectedTasks("markdown")}>
          Copy as Markdown
          <ContextMenuShortcut keys={["mod", "C"]} />
        </ContextMenuItem>
        <ContextMenuItem icon={<CopyIcon />} onClick={() => void copySelectedTasks("plain")}>
          Copy as plain text
        </ContextMenuItem>
        <ContextMenuSeparator />
        <>
          <ContextMenuLabel>Properties</ContextMenuLabel>
          <ContextMenuSub>
            <ContextMenuSubTrigger icon={<FolderInputIcon />} disabled={contextMutationDisabled}>
              List
            </ContextMenuSubTrigger>
            <ContextMenuSubContent aria-label="Assign List">
              <ContextMenuItem
                icon={<TaskListIcon variant="none" />}
                disabled={contextMutationDisabled}
                onClick={() => void assignSelectedTasks(null)}
              >
                No list
              </ContextMenuItem>
              {activeLists.map((listOption) => (
                <ContextMenuItem
                  key={listOption.id}
                  icon={<TaskListIcon icon={listOption.icon} colorToken={listOption.colorToken} />}
                  disabled={contextMutationDisabled}
                  onClick={() => void assignSelectedTasks(listOption.id)}
                >
                  {listOption.name}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSub>
            <ContextMenuSubTrigger
              icon={<TagIcon />}
              disabled={contextMutationDisabled || contextLabelsLoading || !contextLabelsAvailable}
            >
              Label
            </ContextMenuSubTrigger>
            <ContextMenuSubContent aria-label="Change labels">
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
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSub>
            <ContextMenuSubTrigger icon={<FlagIcon />} disabled={contextMutationDisabled}>
              Priority
            </ContextMenuSubTrigger>
            <ContextMenuSubContent aria-label="Set priority">
              {BULK_PRIORITY_OPTIONS.map((priorityOption) => (
                <ContextMenuItem
                  key={priorityOption.value}
                  icon={<TaskPriorityIndicator priority={priorityOption.value} decorative />}
                  disabled={contextMutationDisabled}
                  onClick={() => void setPriorityForSelectedTasks(priorityOption.value)}
                >
                  {priorityOption.label}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          {!multipleTasksSelected ? (
            <TaskStatusContextMenu
              value={effectivePlannerTaskStatus(task) ?? null}
              options={task.statusOptions ?? []}
              disabled={contextMutationDisabled || (mode === "live" && !offlineQuickAdd.online)}
              onSelect={(status) => setInspectedTaskStatus(task, status)}
            />
          ) : null}
          <ContextMenuSub>
            <ContextMenuSubTrigger icon={<CalendarDaysIcon />} disabled={contextMutationDisabled}>
              Plan
            </ContextMenuSubTrigger>
            <ContextMenuSubContent aria-label="Set planned date">
              {planningOptions.map((option) => (
                <ContextMenuItem
                  key={option.value ?? "none"}
                  icon={option.value === null ? <CalendarMinusIcon /> : <CalendarDaysIcon />}
                  disabled={contextMutationDisabled}
                  onClick={() => void moveSelectedTasks(option.value)}
                >
                  {option.label}
                  {option.label === "Tomorrow" ? <ContextMenuShortcut keys={["T"]} /> : null}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSub>
            <ContextMenuSubTrigger icon={<CalendarClockIcon />} disabled={contextMutationDisabled}>
              Due date
            </ContextMenuSubTrigger>
            <ContextMenuSubContent aria-label="Set due date">
              {dueOptions.map((option) => (
                <ContextMenuItem
                  key={option.value ?? "none"}
                  icon={option.value === null ? <CalendarMinusIcon /> : <CalendarClockIcon />}
                  disabled={contextMutationDisabled}
                  onClick={() => void setDueDateForSelectedTasks(option.value)}
                >
                  {option.label}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
        </>
      </ContextMenuContent>
    );
  }

  function renderDesktopBraindumpTask(task: TaskCardTask) {
    const plannerTask = task as PlannerTask;
    const due = taskDueLabel(plannerTask, today);
    const list = lists.find((candidate) => candidate.id === plannerTask.listId);
    const selected = selectedTaskIds.has(plannerTask.id);
    const taskCardReadOnly = readOnly || taskSelectionMode;
    const contextMutationDisabled =
      taskViewReadOnly || pendingTaskId === plannerTask.id || batchSaving;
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
                status: effectivePlannerTaskStatus(plannerTask),
                listName: list?.name ?? null,
                listIcon: list?.icon ?? null,
                listColorToken: list?.colorToken ?? null,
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
                taskCardReadOnly || !plannerTask.statusOptions ? undefined : (
                  <TaskStatusPicker
                    taskTitle={plannerTask.title}
                    value={effectivePlannerTaskStatus(plannerTask) ?? null}
                    options={plannerTask.statusOptions}
                    offline={mode === "live" && !offlineQuickAdd.online}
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
                    listLabelsOffline={mode === "live" && !offlineQuickAdd.online}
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
              checklistControl={
                plannerTask.checklistProgress
                  ? renderTaskChecklistControl(plannerTask, taskCardReadOnly)
                  : undefined
              }
              listControl={
                taskCardReadOnly ? undefined : (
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
                      {activeLists.map((listOption) => (
                        <SelectItem key={listOption.id} value={listOption.id}>
                          <span className="flex items-center gap-2">
                            <TaskListIcon
                              icon={listOption.icon}
                              colorToken={listOption.colorToken}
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

  const selectedListIndex = selectedList
    ? activeLists.findIndex((list) => list.id === selectedList.id)
    : -1;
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
        title={readOnly ? "Lists are read-only" : "Create a List"}
        disabled={readOnly || listSaving}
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
              disabled={listSaving}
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
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-end gap-2">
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
        visual: <TaskListIcon icon={list.icon} colorToken={list.colorToken} />
      })),
      action: listCreateAction,
      reorder: {
        disabled: readOnly || listSaving,
        onReorder: reorderActiveLists
      }
    },
    {
      id: "labels",
      label: "Labels",
      items: activeLabels.map((label) => ({
        id: `label:${label.id}`,
        label: label.name,
        visual: <LabelColorIcon colorToken={label.colorToken} />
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
                batchSaving || selectingAllFiltered || selectedTaskIds.size === 0 || readOnly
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
                      <TaskListIcon icon={list.icon} colorToken={list.colorToken} />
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
              disabled={readOnly || listSaving}
              onClick={() => {
                const trigger = taskLibraryOverflowTriggerRef.current;
                if (!trigger) return;
                openManagementEditor(trigger, () => {
                  setListRename(selectedList.name);
                  setListRenameIcon(selectedList.icon);
                  setListRenameColorToken(selectedList.colorToken);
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
              disabled={readOnly || listSaving || selectedListIndex <= 0}
              onClick={() => void moveSelectedList(-1)}
            >
              <ArrowUpIcon />
              Move up
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={
                readOnly ||
                listSaving ||
                selectedListIndex < 0 ||
                selectedListIndex >= activeLists.length - 1
              }
              onClick={() => void moveSelectedList(1)}
            >
              <ArrowDownIcon />
              Move down
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={readOnly || listSaving}
              onClick={() => void archiveSelectedList()}
            >
              <ArchiveIcon />
              Archive List
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              disabled={destructiveChangesDisabled}
              onClick={() => void prepareSelectedListRemoval()}
            >
              <Trash2Icon />
              Delete List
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
              <LabelColorIcon colorToken={selectedLabel.colorToken} />
              Change color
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
  return (
    <div
      ref={taskSelectionScopeRef}
      data-tasks-shell
      data-task-selection-scope="tasks"
      data-tasks-ready={clientReady ? "true" : "false"}
      data-uredan-theme-scope
      className="uredan-app-canvas min-h-[calc(100dvh-4rem-env(safe-area-inset-top))] w-full max-w-full overflow-x-clip text-foreground"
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
          <Button
            ref={quickAddTriggerRef}
            data-task-library-add-control
            type="button"
            size="sm"
            disabled={quickAddReadOnly}
            aria-expanded={quickAddOpen}
            aria-keyshortcuts="Q"
            onClick={() => setQuickAddOpen((current) => !current)}
          >
            <PlusIcon />
            New task
            <span className="hidden text-[0.625rem] opacity-70 sm:inline">Q</span>
          </Button>
          <Link
            href="/settings/profile"
            aria-label="Open account settings"
            title="Open account settings"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
          >
            <CircleUserRoundIcon />
          </Link>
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
            listLabelsOffline={quickAddOffline}
            onSubmit={createQuickTask}
          />
        </QuickAddPopup>
      ) : null}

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
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            List name
            <Input
              autoFocus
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
            <Button type="submit" size="sm" disabled={listSaving || !listRename.trim()}>
              <CheckIcon />
              {listSaving ? "Saving…" : "Save"}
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
          disabled={
            readOnly ||
            (mode === "live" && !offlineQuickAdd.online) ||
            Boolean(listLabelManagerError)
          }
          disabledReason={
            readOnly
              ? "List labels are read-only."
              : mode === "live" && !offlineQuickAdd.online
                ? "Connect to the internet to change List labels."
                : listLabelManagerError
                  ? "Retry loading before changing List labels."
                  : undefined
          }
          error={listLabelManagerError}
          className={TASK_LIBRARY_EDITOR_CLASS_NAME}
          onRetry={() => void loadListLabelCatalog(selectedList)}
          onClose={() => closeManagementEditors()}
          onCreate={createManagedListLabel}
          onRename={renameManagedListLabel}
          onSetColor={recolorManagedListLabel}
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
          {managementError ? <InlineError>{managementError}</InlineError> : null}
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            Rename label
            <Input
              autoFocus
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
            <Button type="submit" size="sm" disabled={labelChangesDisabled || !labelRename.trim()}>
              <CheckIcon />
              {labelSaving ? "Saving…" : "Save"}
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
          {managementError ? <InlineError>{managementError}</InlineError> : null}
          <label className="grid min-w-0 flex-1 gap-1 text-xs font-medium">
            Rename saved view
            <Input
              autoFocus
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
              size="sm"
              disabled={savedViewChangesDisabled || !savedViewRename.trim()}
            >
              <CheckIcon />
              {savedViewSaving ? "Saving…" : "Save"}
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
                  destructiveChangesDisabled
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
          <div className="hidden md:sticky md:top-20 md:block md:h-[calc(100dvh-5.5rem-env(safe-area-inset-top))] md:min-h-0">
            <BraindumpPanel
              id="tasks-desktop-braindump"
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
              composerListOptions={activeLists.map(({ id, name, icon, colorToken }) => ({
                id,
                name,
                icon,
                colorToken
              }))}
              composerLabelOptions={allActiveLabels}
              composerLabelsLoading={metadataLoading}
              composerMetadataOffline={
                mode === "live" && !offlineQuickAdd.online && !offlineCaptureEnabled
              }
              composerListLabelsOffline={mode === "live" && !offlineQuickAdd.online}
              composerAttachmentsOffline={mode === "live" && !offlineQuickAdd.online}
              renderTask={renderDesktopBraindumpTask}
              renderCompletedTask={renderDesktopBraindumpTask}
              onClose={collapseDesktopBraindump}
              readOnly={quickAddReadOnly}
              className="h-full min-h-0"
              footer={
                braindumpError ? (
                  <div className="space-y-2 px-1 py-1">
                    {braindumpTasks.length > 0 ? <InlineError>{braindumpError}</InlineError> : null}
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
                ) : undefined
              }
            >
              {braindumpError && braindumpTasks.length === 0 ? (
                <InlineError>{braindumpError}</InlineError>
              ) : undefined}
            </BraindumpPanel>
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
                        <LabelColorIcon colorToken={selectedLabel.colorToken} />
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
                          <LabelColorIcon colorToken={label.colorToken} />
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
                              <TaskListIcon icon={list.icon} colorToken={list.colorToken} />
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
                                  <TaskListIcon icon={list.icon} colorToken={list.colorToken} />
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
                              <LabelColorIcon colorToken={label.colorToken} />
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
          actions={
            selectedView === "files" ? (
              <div
                data-slot="file-category-tabs"
                role="group"
                aria-label="File category"
                className="inline-flex h-11 overflow-hidden rounded-md bg-muted/50 ring-1 ring-inset ring-border sm:h-8"
              >
                <Button
                  type="button"
                  size="sm"
                  variant={fileCategory === "photos" ? "secondary" : "ghost"}
                  className="h-full min-h-0 rounded-none"
                  aria-pressed={fileCategory === "photos"}
                  onClick={() => setFileCategory("photos")}
                >
                  <ImagesIcon aria-hidden="true" />
                  Photos
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={fileCategory === "files" ? "secondary" : "ghost"}
                  className="h-full min-h-0 rounded-none"
                  aria-pressed={fileCategory === "files"}
                  onClick={() => setFileCategory("files")}
                >
                  <FileTextIcon aria-hidden="true" />
                  Files
                </Button>
              </div>
            ) : (
              taskLibraryActions
            )
          }
          overflowAction={taskLibraryOverflowAction}
          resultCount={
            selectedView === "files"
              ? fileTotal
              : selectedView === "archived"
                ? visibleArchivedLists.length +
                  visibleArchivedLabels.length +
                  visibleArchivedSavedViews.length
                : total
          }
          resultUnit={
            selectedView === "files"
              ? { singular: "file", plural: "files" }
              : selectedView === "archived"
                ? { singular: "item", plural: "items" }
                : { singular: "task", plural: "tasks" }
          }
          loading={
            selectedView === "files"
              ? filesLoading
              : loading || (selectedView === "archived" && (listsLoading || metadataLoading))
          }
          loadingMore={selectedView === "files" ? filesLoadingMore : loadingMore}
          error={selectedView === "files" ? filesError : error}
          onRetry={() =>
            selectedView === "files"
              ? void loadFiles()
              : setRefreshRevision((current) => current + 1)
          }
          hasResults={
            selectedView === "files"
              ? fileItems.length > 0
              : selectedView === "archived"
                ? visibleArchivedLists.length +
                    visibleArchivedLabels.length +
                    visibleArchivedSavedViews.length >
                    0 || retainArchivedLabelsHeading
                : tasks.length > 0 || archivedListView
          }
          hasMore={selectedView === "files" ? Boolean(fileCursor) : Boolean(nextCursor)}
          onLoadMore={() =>
            selectedView === "files"
              ? void loadFiles({ append: true, cursor: fileCursor })
              : void loadTasks({ append: true, cursor: nextCursor })
          }
          readOnly={readOnly}
          empty={{
            title:
              selectedView === "files"
                ? query
                  ? `No matching ${fileCategory}`
                  : fileCategory === "photos"
                    ? "No photos attached"
                    : "No files attached"
                : selectedView === "archived"
                  ? query
                    ? "No matching archived items"
                    : "No archived items"
                  : selectedView === "trash"
                    ? "Trash is empty"
                    : query
                      ? "No matching tasks"
                      : `No tasks in ${viewCopy?.title ?? "this view"}`,
            description:
              selectedView === "files"
                ? query
                  ? "Try another search or clear the current query."
                  : "Attachments from active, completed, and trashed tasks will appear here."
                : selectedView === "archived"
                  ? query
                    ? "Try another search or clear the current query."
                    : "Lists, labels, and saved views you archive will remain recoverable here."
                  : selectedView === "trash"
                    ? "Tasks moved to Trash stay recoverable until you permanently delete them."
                    : query
                      ? "Try another search or clear the current query."
                      : "Capture a task when something belongs here."
          }}
        >
          {selectedView === "files" ? (
            <div
              className={cn(
                fileCategory === "photos"
                  ? "grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
                  : "grid gap-2"
              )}
            >
              {fileItems.map((attachment) => {
                const taskView = attachment.taskTrashed
                  ? "trash"
                  : attachment.taskCompleted
                    ? "completed"
                    : "all";
                const taskStatus = attachment.taskTrashed
                  ? "Trash"
                  : attachment.taskCompleted
                    ? "Completed"
                    : "Active";
                return fileCategory === "photos" ? (
                  <article
                    key={attachment.id}
                    className="min-w-0 overflow-hidden rounded-xl border border-border bg-background shadow-sm"
                  >
                    <a
                      href={attachment.contentUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="block outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <img
                        src={attachment.contentUrl}
                        alt={attachment.filename}
                        className="aspect-[4/3] w-full object-cover"
                      />
                    </a>
                    <div className="grid gap-1 p-3">
                      <span className="truncate text-sm font-medium" title={attachment.filename}>
                        {attachment.filename}
                      </span>
                      <Link
                        href={`/tasks/${taskView}?query=${encodeURIComponent(attachment.taskTitle)}`}
                        className="truncate text-xs text-muted-foreground underline-offset-2 hover:underline"
                      >
                        {attachment.taskTitle} · {taskStatus}
                      </Link>
                    </div>
                  </article>
                ) : (
                  <article
                    key={attachment.id}
                    className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-background p-3"
                  >
                    <span className="grid size-10 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                      <FileTextIcon aria-hidden="true" />
                    </span>
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <a
                        href={`${attachment.contentUrl}?download=1`}
                        className="truncate text-sm font-medium underline-offset-2 hover:underline"
                      >
                        {attachment.filename}
                      </a>
                      <Link
                        href={`/tasks/${taskView}?query=${encodeURIComponent(attachment.taskTitle)}`}
                        className="truncate text-xs text-muted-foreground underline-offset-2 hover:underline"
                      >
                        {attachment.taskTitle} · {taskStatus}
                      </Link>
                    </span>
                    <Button
                      render={<a href={`${attachment.contentUrl}?download=1`} />}
                      variant="ghost"
                      size="sm"
                    >
                      Download
                    </Button>
                  </article>
                );
              })}
            </div>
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
                        <TaskListIcon icon={list.icon} colorToken={list.colorToken} />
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
                          disabled={readOnly || listSaving}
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
                  ) : null}
                  {visibleArchivedLabels.map((label) => (
                    <div
                      key={label.id}
                      data-archived-label-id={label.id}
                      className="flex min-h-14 flex-col items-stretch justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2 sm:flex-row sm:items-center"
                    >
                      <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
                        <LabelColorIcon colorToken={label.colorToken} />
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
                          disabled={labelChangesDisabled || destructiveChangesDisabled}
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
            <div className="grid gap-5">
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
                      <TaskList>
                        {group.tasks.map((task) => {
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
                            batchSaving;
                          return (
                            <div
                              key={task.id}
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
                                      status: effectivePlannerTaskStatus(task),
                                      listName: list?.name ?? null,
                                      listIcon: list?.icon ?? null,
                                      listColorToken: list?.colorToken ?? null,
                                      dueLabel: due?.label ?? null,
                                      dueState: due?.state ?? null,
                                      labels: task.labels,
                                      labelColorTokens: task.labelIds?.map(
                                        (labelId) =>
                                          allLabelsById.get(labelId)?.colorToken ?? "stone"
                                      ),
                                      reminderLabel: task.reminder
                                        ? `${format(parseISO(task.reminder.localDate), "MMM d")} · ${task.reminder.localTime}`
                                        : null,
                                      reminderStatus: task.reminder?.status ?? null,
                                      reminderTimeZone: task.reminder?.timezone ?? null
                                    }}
                                    selected={selected || activeInspectedTask?.id === task.id}
                                    showPlannedStart
                                    readOnly={taskCardReadOnly}
                                    keyboardShortcuts={TASK_ARIA_KEYSHORTCUTS}
                                    plannedStartControl={
                                      taskCardReadOnly ||
                                      task.plannedStartMinutes == null ? undefined : (
                                        <TaskScheduledTimePicker
                                          value={task.plannedStartMinutes}
                                          taskTitle={task.title}
                                          onSelect={(plannedStartMinutes) =>
                                            setInspectedTaskScheduledTime(task, plannedStartMinutes)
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
                                      taskCardReadOnly || !task.statusOptions ? undefined : (
                                        <TaskStatusPicker
                                          taskTitle={task.title}
                                          value={effectivePlannerTaskStatus(task) ?? null}
                                          options={task.statusOptions}
                                          offline={mode === "live" && !offlineQuickAdd.online}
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
                                          listLabelsOffline={
                                            mode === "live" && !offlineQuickAdd.online
                                          }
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
                                    checklistControl={
                                      task.checklistProgress
                                        ? renderTaskChecklistControl(task, taskCardReadOnly)
                                        : undefined
                                    }
                                    planningControl={
                                      taskCardReadOnly ? undefined : (
                                        <TaskDayPicker
                                          value={
                                            task.plannedDate ??
                                            (task.backlogWeekStart
                                              ? `backlog:${task.backlogWeekStart}`
                                              : null)
                                          }
                                          options={planningOptions}
                                          trigger="icon"
                                          triggerIcon={<EllipsisIcon aria-hidden="true" />}
                                          triggerLabel={`More actions for ${task.title}. Change planned date`}
                                          title="Plan task"
                                          className="md:hidden"
                                          onSelect={(destination) =>
                                            moveInspectedTask(task, destination)
                                          }
                                        />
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
                                    disabled={serverOnlyTaskChangesDisabled || taskPending}
                                    onClick={() => void mutateTask(task, "restore")}
                                  >
                                    Restore
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="destructive"
                                    size="sm"
                                    disabled={serverOnlyTaskChangesDisabled || taskPending}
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
                        })}
                      </TaskList>
                    ) : null}
                  </section>
                );
              })}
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

        <Dialog
          open={Boolean(activeInspectedTask)}
          onOpenChange={(open) => {
            if (!open && activeInspectedTask) closeTaskInspector();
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
                key={activeInspectedTask.id}
                task={activeInspectedTask}
                today={today}
                timeZone={timeZone}
                mode={mode}
                online={mode === "mock" || offlineQuickAdd.online}
                ownerId={mode === "live" ? (offlineReplicaOwnerId ?? null) : null}
                dayOptions={planningOptions}
                dueDayOptions={dueOptions}
                listOptions={activeLists.map(({ id, name, icon, colorToken }) => ({
                  id,
                  name,
                  icon,
                  colorToken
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
                onAssignList={assignInspectedTaskList}
                labelOptions={allActiveLabels}
                onSetLabels={setInspectedTaskLabels}
                onAdvancedMetadataChange={updateTaskMetadata}
                onTaskCreated={mergeChecklistCreatedTask}
                onToggleComplete={(task) =>
                  mutateTask(task, "complete", { completed: !task.completed }, true, false)
                }
                onDelete={trashInspectedTask}
              />
            </DialogContent>
          ) : null}
        </Dialog>
      </div>
    </div>
  );
}
