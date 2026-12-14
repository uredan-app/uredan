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
import { useTaskCreationDrafts } from "@/hooks/use-task-creation-drafts";
import type { BackgroundRefreshFocusSnapshot } from "@/lib/background-refresh-focus";
import {
  assignTaskStatus as assignCanonicalTaskStatus,
  enrichPlannerTasksWithStatuses,
  taskSystemTaskToPlannerTask,
  transitionRecurringTask,
  type TaskSystemTaskPayload
} from "@/lib/task-system-client";
import {
  isTaskSystemConflict,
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
  mergePlannerReplicaSnapshotTask,
  waitForPlannerReplicaCreateAcknowledgement
} from "@/lib/planner-mutations";
import {
  taskLibraryPageCount,
  type TASK_LIBRARY_VIEWS,
  type TaskLibraryDueFilter,
  type TaskLibraryPlacementFilter,
  type TaskLibraryPriorityFilter,
  type TaskLibrarySort,
  type TaskLibraryView
} from "@/lib/task-library-views";
import { expandListIdsWithDescendants } from "@/lib/task-list-hierarchy";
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
  type TaskComposerDraftValue,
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

import {
  captureTaskClientBackgroundFocus,
  captureTaskClientItemFocus,
  focusTaskClientItem,
  restoreTaskClientCapturedFocus,
  restoreTaskClientBackgroundFocus
} from "../task-client/task-client-background-focus";
import { TASK_CLIENT_PRIORITY_OPTIONS } from "../task-client/task-client-priority";
import { readTaskLibraryJson } from "../task-client/task-client-request";
import type { UpdateTaskInput } from "../planner-types";
import { ListLabelManager, type ListLabelManagerLabel } from "../list-label-manager";
import { TaskAdvancedProperties } from "../task-advanced-properties";
import { TaskInspector } from "../task-inspector";

export type TaskLibraryUrlState = {
  query: string;
  priorities: TaskLibraryPriority[];
  listIds: string[];
  includeDescendants?: boolean;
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

export type TaskLibraryPriority = Exclude<TaskLibraryPriorityFilter, "any">;
export type TaskLibraryCompletionFilter = "any" | "active" | "completed";
export type TaskLibraryDateCriterion = {
  operator: "before" | "on" | "after" | "between";
  date: string;
  through?: string;
};

export const PRIORITY_FILTER_VALUE_LABELS: Record<TaskLibraryPriorityFilter, string> = {
  any: "Any",
  none: "No priority",
  low: "Low",
  medium: "Medium",
  high: "High"
};

export const BULK_PRIORITY_OPTIONS = TASK_CLIENT_PRIORITY_OPTIONS;

export const PLACEMENT_FILTER_VALUE_LABELS: Record<TaskLibraryPlacementFilter, string> = {
  any: "Any",
  unscheduled: "Unscheduled",
  planned: "Planned",
  backlog: "Weekly backlog"
};

export const DUE_FILTER_VALUE_LABELS: Record<TaskLibraryDueFilter, string> = {
  any: "Any",
  none: "No due date",
  overdue: "Overdue",
  today: "Today",
  upcoming: "Later"
};

export const SORT_VALUE_LABELS: Record<TaskLibrarySort, string> = {
  default: "Default",
  title_asc: "Title A–Z",
  planned_asc: "Planned date",
  due_asc: "Due date",
  priority_desc: "Priority",
  status_asc: "Status",
  completed_desc: "Completion",
  created_desc: "Newest created"
};

export const COMPLETION_FILTER_VALUE_LABELS: Record<TaskLibraryCompletionFilter, string> = {
  any: "Any",
  active: "Active",
  completed: "Completed"
};

export const TASK_LIBRARY_EDITOR_CLASS_NAME =
  "fixed inset-x-3 bottom-[var(--uredan-mobile-navigation-clearance)] z-50 mx-auto grid max-h-[min(32rem,calc(100dvh-7rem))] w-auto max-w-md gap-3 overflow-y-auto rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl outline-none motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 md:inset-x-auto md:bottom-auto md:right-5 md:top-[calc(4rem+env(safe-area-inset-top))] md:w-[24rem]";

export type TaskLoadRequest = {
  key: string;
  controller: AbortController;
  promise: Promise<void>;
};

export type TaskLibraryList = {
  id: string;
  name: string;
  icon: TaskListIconName | null;
  colorToken: TaskListColorToken | null;
  customIconUrl?: string | null;
  hasCustomIcon?: boolean;
  parentListId: string | null;
  sortKey: number;
  archivedAt: string | null;
  version: number;
};

export type ListUndo =
  | { kind: "archive"; list: TaskLibraryList }
  | {
      kind: "remove_empty";
      list: TaskLibraryList;
      restoreMutationId: string;
    };

export type TaskLibraryLabel = {
  id: string;
  name: string;
  normalizedName: string;
  colorToken: TaskLabelColorToken;
  icon?: TaskLabelOption["icon"];
  customIconUrl?: string | null;
  hasCustomIcon?: boolean;
  listId?: string | null;
  archived: boolean;
  version: number;
};

export type SavedViewFilter =
  | { field: "search"; query: string }
  | { field: "label"; operator: "has_any" | "has_all"; ids: string[] }
  | { field: "placement"; value: Exclude<TaskLibraryPlacementFilter, "any"> }
  | { field: "due_state"; value: Exclude<TaskLibraryDueFilter, "any"> }
  | { field: "priority"; values: Exclude<TaskLibraryPriorityFilter, "any">[] }
  | {
      field: "list";
      operator: "is_any_of";
      ids: string[];
      includeDescendants?: boolean;
    }
  | {
      field: "planned_date" | "due_date";
      operator: "before" | "on" | "after" | "between";
      date: string;
      through?: string;
    }
  | { field: "completion"; value: "active" | "completed" };

export type SavedViewDefinition = {
  base: "today" | "upcoming" | "all" | "important" | "overdue" | "completed";
  filters: SavedViewFilter[];
  sort: TaskLibrarySort;
};

export type TaskLibrarySavedView = {
  id: string;
  name: string;
  normalizedName: string;
  definition: SavedViewDefinition;
  archived: boolean;
  version: number;
};

export type TasksClientProps = {
  initialTasks: PlannerTask[];
  aiTaskSuggestionsEnabled?: boolean;
  /**
   * Owner preference for automatic new-task duration. It only decides whether a
   * new card shows duration progress; the server remains authoritative.
   */
  automaticDurationEnabled?: boolean;
  workSourcesEnabled?: boolean;
  /** Enables Linear reads only for the exact registered manifest and protected owner. */
  linearWorkSourcesEnabled?: boolean;
  azureDevOpsWorkSourcesEnabled?: boolean;
  /** Reads retained Azure DevOps provenance in task details for eligible owners only. */
  azureDevOpsTaskSourcesEnabled?: boolean;
  initialView: TaskLibraryView;
  initialQuery?: string;
  initialPriorities?: TaskLibraryPriority[];
  initialListIds?: string[];
  initialIncludeDescendants?: boolean;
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
  user: { id: string; name: string | null; email: string };
  offlineReplicaOwnerId?: string | null;
  offlineReplicaSessionBinding?: string | null;
  offlineRestore?: boolean;
};

export type TaskPagePayload = {
  tasks: TaskSystemTaskPayload[];
  nextCursor: string | null;
  total?: number;
};

export type LoadedTaskPageWindow = {
  tasks: PlannerTask[];
  nextCursor: string | null;
  total?: number;
  loadedPageCount: number;
};

export const MAX_TASK_SELECTION_SIZE = 10_000;
const TASK_LIBRARY_DETAILS_CONTROL = 'button[aria-label^="View details"]:not([disabled])';

export function resolveLoadedTaskPageCount(
  currentPageCount: number,
  options: { append: boolean; replacementPageCount: number }
): number {
  return options.append
    ? Math.max(1, currentPageCount) + 1
    : Math.max(1, options.replacementPageCount);
}

export function captureTaskLibraryBackgroundFocus(): BackgroundRefreshFocusSnapshot | null {
  return captureTaskClientBackgroundFocus({
    itemSelector: "[data-task-library-view]",
    itemDataAttribute: "taskLibraryView",
    groupSelector: "[data-task-library-group]"
  });
}

export function captureTaskLibraryTaskFocus(taskId: string): BackgroundRefreshFocusSnapshot | null {
  const taskRow = Array.from(
    document.querySelectorAll<HTMLElement>("[data-task-library-task]")
  ).find((row) => row.dataset.taskLibraryTask === taskId);
  if (!taskRow?.closest<HTMLElement>("[data-task-library-group]")) return null;
  return captureTaskClientItemFocus(taskRow, {
    itemSelector: "[data-task-library-view]",
    itemDataAttribute: "taskLibraryView",
    groupSelector: "[data-task-library-group]"
  });
}

export function restoreTaskLibraryBackgroundFocus(snapshot: BackgroundRefreshFocusSnapshot): void {
  restoreTaskClientBackgroundFocus(snapshot, {
    itemSelector: "[data-task-library-view]",
    itemDataAttribute: "taskLibraryView",
    fallbackSelector: "[data-task-library-add-control]:not([disabled])",
    controlSelector: TASK_LIBRARY_DETAILS_CONTROL
  });
}

export function restoreTaskLibraryCapturedFocus(snapshot: BackgroundRefreshFocusSnapshot): void {
  restoreTaskClientCapturedFocus(snapshot, {
    itemSelector: "[data-task-library-view]",
    itemDataAttribute: "taskLibraryView",
    fallbackSelector: "[data-task-library-add-control]:not([disabled])",
    controlSelector: TASK_LIBRARY_DETAILS_CONTROL
  });
}

export function focusTaskLibraryTask(taskId: string): void {
  focusTaskClientItem(taskId, {
    itemSelector: "[data-task-library-task]",
    itemDataAttribute: "taskLibraryTask",
    controlSelector: 'button[aria-label^="View details"]'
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

export const TASKS_NOTIFICATION_IDS = [
  "tasks-offline-capture-error",
  "tasks-offline-delete-undo",
  "tasks-task-trash-undo",
  "tasks-task-duplicate",
  "tasks-task-duplicate-details",
  "tasks-task-busy",
  "tasks-list-archive-undo",
  "tasks-list-remove-undo",
  "tasks-label-undo",
  "tasks-saved-view-undo",
  "tasks-unavailable-filters",
  "tasks-sign-out",
  "tasks-task-trash-restoring"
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

export const VIEW_COPY: Record<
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

export type TaskViewComposerConfiguration = {
  destinationId: string;
  destinationLabel: string;
  inheritedDraft: TaskComposerDraftValue;
  plannedDestination: string | null;
};

export type TaskViewComposerMetadata = {
  activeListIds: readonly string[];
  activeLabels: ReadonlyArray<Pick<TaskLibraryLabel, "id" | "listId">>;
};

function taskViewComposerCandidate(
  view: TaskLibraryView,
  state: TaskLibraryUrlState,
  today: string,
  seed: { plannedDate: string | null; dueDate: string | null }
): { draft: TaskComposerDraftValue; plannedDestination: string | null } | null {
  const priority = state.priorities[0] ?? (view === "important" ? "high" : "none");
  const listId = state.listIds[0] ?? (view.startsWith("list:") ? view.slice("list:".length) : null);
  const plannedDate =
    state.plannedDate?.operator === "on" ? state.plannedDate.date : seed.plannedDate;
  const dueDate = state.dueDate?.operator === "on" ? state.dueDate.date : seed.dueDate;
  const task: PlannerTask = {
    id: "task-view-composer-candidate",
    title: "New task",
    priority,
    plannedDate: state.placement === "unscheduled" ? null : plannedDate,
    backlogWeekStart: null,
    listId,
    dueDate: state.due === "none" ? null : state.due === "today" ? today : dueDate,
    dueTime: null,
    labelIds: state.labelIds,
    labels: [],
    completed: false,
    rolloverCount: 0,
    sortKey: 1024,
    organizationSortKey: 1024,
    version: 1
  };

  if (
    filterMockTasks([task], view, "", today, {
      priorities: state.priorities,
      listIds: state.listIds,
      placement: state.placement,
      due: state.due,
      plannedDate: state.plannedDate,
      dueDate: state.dueDate,
      completion: state.completion,
      labelIds: state.labelIds,
      labelMatch: state.labelMatch,
      sort: state.sort
    }).length === 0
  ) {
    return null;
  }

  return {
    draft: {
      title: "",
      priority,
      plannedMinutes: null,
      listId,
      dueDate: task.dueDate ?? null,
      labelIds: [...state.labelIds]
    },
    plannedDestination: task.plannedDate ?? null
  };
}

export function taskViewComposerConfiguration(
  view: TaskLibraryView,
  state: TaskLibraryUrlState,
  today: string,
  destinationLabel: string,
  metadata?: TaskViewComposerMetadata
): TaskViewComposerConfiguration | null {
  if (
    view === "files" ||
    view === "archived" ||
    view === "trash" ||
    view === "completed" ||
    state.query.trim() ||
    state.priorities.length > 1 ||
    state.listIds.length > 1 ||
    state.placement === "backlog" ||
    state.completion === "completed" ||
    (state.labelMatch === "any" && state.labelIds.length > 1)
  ) {
    return null;
  }

  const seeds =
    view === "today"
      ? [
          { plannedDate: today, dueDate: null },
          { plannedDate: null, dueDate: today }
        ]
      : [{ plannedDate: null, dueDate: null }];
  const candidate = seeds
    .map((seed) => taskViewComposerCandidate(view, state, today, seed))
    .find((result) => result !== null);
  if (!candidate) return null;
  if (
    candidate.draft.listId &&
    metadata &&
    !metadata.activeListIds.includes(candidate.draft.listId)
  ) {
    return null;
  }
  if (metadata) {
    const activeLabelsById = new Map(metadata.activeLabels.map((label) => [label.id, label]));
    const inheritedLabels = candidate.draft.labelIds.map((labelId) =>
      activeLabelsById.get(labelId)
    );
    if (
      inheritedLabels.some(
        (label) =>
          !label || (label.listId && label.listId !== (candidate.draft.listId ?? undefined))
      )
    ) {
      return null;
    }
  }

  return {
    destinationId: `tasks-view:${taskLibraryUrl(view, state)}`,
    destinationLabel,
    inheritedDraft: candidate.draft,
    plannedDestination: candidate.plannedDestination
  };
}

export function isTaskLabelColorToken(value: string | null): value is TaskLabelColorToken {
  return TASK_LABEL_COLOR_TOKENS.some((token) => token === value);
}

export function LabelColorOption({ colorToken }: { colorToken: TaskLabelColorToken }) {
  return (
    <span className="flex items-center gap-2">
      <LabelColorIcon colorToken={colorToken} />
      {TASK_LABEL_COLOR_NAMES[colorToken]}
    </span>
  );
}

export function createMutationId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest(
      "input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox']"
    )
  );
}

export function matchesView(
  task: PlannerTask,
  view: TaskLibraryView,
  today: string,
  trashedTaskIds?: ReadonlySet<string>,
  completionOverride?: "active" | "completed",
  includeCompletedByDefault = false,
  viewListIds?: readonly string[]
): boolean {
  const trashed = trashedTaskIds?.has(task.id) ?? false;
  if (view === "trash") return trashed;
  if (trashed) return false;
  if (view.startsWith("list:")) {
    const listId = view.slice("list:".length);
    const membership = viewListIds && viewListIds.length > 0 ? viewListIds : [listId];
    return typeof task.listId === "string" && membership.includes(task.listId);
  }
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

export function filterMockTasks(
  tasks: PlannerTask[],
  view: TaskLibraryView,
  query: string,
  today: string,
  filters: {
    priorities: TaskLibraryPriority[];
    listIds: string[];
    includeDescendants?: boolean;
    lists?: ReadonlyArray<{ id: string; parentListId: string | null }>;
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
  const viewListIds =
    view.startsWith("list:") && filters.includeDescendants && filters.lists
      ? expandListIdsWithDescendants(filters.lists, [view.slice("list:".length)])
      : undefined;
  const filterListIds =
    filters.includeDescendants && filters.lists && filters.listIds.length > 0
      ? expandListIdsWithDescendants(filters.lists, filters.listIds)
      : filters.listIds;
  return tasks
    .filter(
      (task) =>
        (!task.parentTaskId || task.plannedDate !== null || task.backlogWeekStart !== null) &&
        matchesView(
          task,
          view,
          today,
          trashedTaskIds,
          filters.completion === "any" ? undefined : filters.completion,
          view === "all" && filters.labelIds.length > 0,
          viewListIds
        ) &&
        (filters.priorities.length === 0 || filters.priorities.includes(task.priority ?? "none")) &&
        (filterListIds.length === 0 ||
          (typeof task.listId === "string" && filterListIds.includes(task.listId))) &&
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
      if (filters.sort === "status_asc") {
        const categoryRank = { not_started: 0, in_progress: 1, complete: 2 };
        const leftStatus = effectivePlannerTaskStatus(left);
        const rightStatus = effectivePlannerTaskStatus(right);
        return (
          (leftStatus ? categoryRank[leftStatus.category] : 3) -
            (rightStatus ? categoryRank[rightStatus.category] : 3) ||
          (leftStatus?.position ?? Number.MAX_SAFE_INTEGER) -
            (rightStatus?.position ?? Number.MAX_SAFE_INTEGER) ||
          (left.organizationSortKey ?? left.sortKey) -
            (right.organizationSortKey ?? right.sortKey) ||
          left.id.localeCompare(right.id)
        );
      }
      if (filters.sort === "completed_desc") {
        return (
          Number(right.completed) - Number(left.completed) ||
          compareTaskLibraryCompletedAt(left, right) ||
          left.id.localeCompare(right.id)
        );
      }
      if (filters.sort === "created_desc") return compareTaskLibraryCreatedAt(left, right);
      return compareTaskLibraryViewOrder(left, right, view, today);
    });
}

function compareTaskLibraryCreatedAt(left: PlannerTask, right: PlannerTask): number {
  return (
    (right.createdAt ?? "").localeCompare(left.createdAt ?? "") || left.id.localeCompare(right.id)
  );
}

function compareTaskLibraryCompletedAt(left: PlannerTask, right: PlannerTask): number {
  return (right.completedAt ?? "").localeCompare(left.completedAt ?? "");
}

function taskLibraryOrganizationSortKey(task: PlannerTask): number {
  return task.organizationSortKey ?? task.sortKey;
}

/**
 * Mirrors the unsorted server ordering for a Task Library view so the local
 * replica projection and a freshly loaded server page agree. When the two
 * disagree, every background load reshuffles the visible list and a task the
 * owner just created appears to jump.
 */
export function compareTaskLibraryViewOrder(
  left: PlannerTask,
  right: PlannerTask,
  view: TaskLibraryView,
  today: string
): number {
  if (view === "completed") {
    return compareTaskLibraryCompletedAt(left, right) || left.id.localeCompare(right.id);
  }
  if (view.startsWith("list:")) {
    return (
      Number(left.completed) - Number(right.completed) ||
      compareTaskLibraryCompletedAt(left, right) ||
      taskLibraryOrganizationSortKey(left) - taskLibraryOrganizationSortKey(right) ||
      left.id.localeCompare(right.id)
    );
  }
  if (view === "today") {
    const bucket = (task: PlannerTask) => {
      if (task.dueDate && task.dueDate < today) return 0;
      if (task.dueDate === today) return 1;
      if (task.plannedDate === today) return 2;
      return 3;
    };
    return bucket(left) - bucket(right) || left.id.localeCompare(right.id);
  }
  if (view === "upcoming") {
    const soonest = (task: PlannerTask) => {
      const due = task.dueDate && task.dueDate > today ? task.dueDate : "9999-12-31";
      const planned =
        task.plannedDate && task.plannedDate > today ? task.plannedDate : "9999-12-31";
      return due < planned ? due : planned;
    };
    return soonest(left).localeCompare(soonest(right)) || left.id.localeCompare(right.id);
  }
  if (view === "overdue") {
    return (
      (left.dueDate ?? "9999-12-31").localeCompare(right.dueDate ?? "9999-12-31") ||
      left.id.localeCompare(right.id)
    );
  }
  // "trash" keeps its server deletion order, which the client cannot derive.
  if (view === "trash") return 0;
  return compareTaskLibraryCreatedAt(left, right);
}

/**
 * Rebuilds the visible list from the offline replica projection while keeping
 * metadata the projection does not carry. The projection is ordered by
 * `compareTaskLibraryViewOrder`, so adopting its order keeps a locally created
 * task where the next server page will also put it.
 */
export function applyLocalTaskProjection(
  current: PlannerTask[],
  projection: PlannerTask[]
): PlannerTask[] {
  const currentById = new Map(current.map((task) => [task.id, task] as const));
  return projection.map((task) => {
    const existing = currentById.get(task.id);
    return existing ? mergeTaskRecord(existing, task) : task;
  });
}

export type TaskLibraryLocalChanges = {
  /** Every task the offline replica currently projects, including unsynced edits. */
  tasks: readonly PlannerTask[];
  /** Tasks whose replica projection is ahead of the server. */
  pendingTaskIds: readonly string[];
};

/**
 * Applies a freshly loaded server page without regressing local changes the
 * replica has not pushed yet. A page fetched while the outbox still holds a
 * completion or a creation describes an older world, so replaying it verbatim
 * makes a completed task reappear and a new task jump position until the next
 * replica projection lands.
 */
export function reconcileTaskPageWithLocalChanges(
  current: PlannerTask[],
  page: PlannerTask[],
  local: TaskLibraryLocalChanges | null,
  isVisible: (task: PlannerTask) => boolean = () => true
): PlannerTask[] {
  const pending = new Set(local?.pendingTaskIds ?? []);
  if (pending.size === 0) return page;

  const localById = new Map((local?.tasks ?? []).map((task) => [task.id, task] as const));
  const localRecord = (task: PlannerTask): PlannerTask | null => {
    // A pending delete removes the task locally while the stale page still lists it.
    const localTask = localById.get(task.id);
    if (!localTask) return null;
    const merged = mergeTaskRecord(task, localTask);
    // A pending completion can also take the task out of the loaded view.
    return isVisible(merged) ? merged : null;
  };

  const reconciled = page.flatMap((task) => {
    if (!pending.has(task.id)) return [task];
    const merged = localRecord(task);
    return merged ? [merged] : [];
  });

  const present = new Set(reconciled.map((task) => task.id));
  const retained = [...reconciled];
  // Keep locally created tasks the page predates at the position they already
  // occupy, so the list does not visibly reshuffle around them.
  for (const [index, task] of current.entries()) {
    if (present.has(task.id) || !pending.has(task.id)) continue;
    const merged = localRecord(task);
    present.add(task.id);
    if (!merged) continue;
    retained.splice(Math.min(index, retained.length), 0, merged);
  }
  return retained;
}

export function matchesClientDateCriterion(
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

export function clientDateCriterionFromUrl(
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

export function TaskLibraryDateFilterControl({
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
  if (state.includeDescendants) parameters.set("includeDescendants", "1");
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
  if (state.includeDescendants) parameters.set("includeDescendants", "1");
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

export function mergeTaskRecord(existing: PlannerTask, incoming: PlannerTask): PlannerTask {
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
    ...(!Object.hasOwn(incoming, "statusOptions") ? { statusOptions: existing.statusOptions } : {}),
    ...(!Object.hasOwn(incoming, "workSessions") ? { workSessions: existing.workSessions } : {})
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
    filters.push({
      field: "list",
      operator: "is_any_of",
      ids: state.listIds,
      ...(state.includeDescendants ? { includeDescendants: true } : {})
    });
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
    includeDescendants: false,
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
      state.includeDescendants = filter.includeDescendants === true;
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

/**
 * Folds an offline capture the replica just synced into the current page. The callback runs
 * after the sync settles, so the page may already hold a newer server version of the task; that
 * record and its position win instead of reverting to the replica's older copy.
 */
export function mergeSyncedTaskIntoPage(
  current: PlannerTask[],
  synced: PlannerTask,
  visible: boolean
): PlannerTask[] {
  const existing = current.find((task) => task.id === synced.id);
  if (
    existing?.version !== undefined &&
    synced.version !== undefined &&
    existing.version > synced.version
  ) {
    return current;
  }
  return visible
    ? mergeTasksInStableOrder(current, [synced], "prepend")
    : current.filter((task) => task.id !== synced.id);
}

/**
 * The current List catalog when a refetch returned the same Lists, so that filters and loaders
 * derived from it keep their identity and do not re-run against an unchanged catalog.
 */
export function retainUnchangedLists(
  current: TaskLibraryList[],
  loaded: TaskLibraryList[]
): TaskLibraryList[] {
  if (current.length !== loaded.length) return loaded;
  const same = current.every((list, index) => {
    const next = loaded[index]!;
    const keys = Object.keys(list) as (keyof TaskLibraryList)[];
    return (
      keys.length === Object.keys(next).length &&
      keys.every((key) => Object.hasOwn(next, key) && Object.is(list[key], next[key]))
    );
  });
  return same ? current : loaded;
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

/**
 * Bring the replica up to date immediately before a canonical (online) task call. A task whose
 * create is still uploading is waited for, with bounded fresh synchronization attempts, instead
 * of failing with "still being saved" (ADR 0025).
 */
export async function synchronizeTaskLibraryCanonicalTask(
  task: PlannerTask,
  replica: Pick<PlannerReplica, "sync" | "getSnapshot" | "subscribe">
): Promise<PlannerTask> {
  const snapshot = await waitForPlannerReplicaCreateAcknowledgement(replica, task.id);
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

/**
 * Why completing or trashing one task must wait for a save in progress, or null. A bulk action
 * blocks only the tasks it covers and a List change only the tasks in that List, so unrelated
 * tasks stay interactive and a blocked command is announced instead of ignored (LF-22).
 */
export function taskLibraryTaskChangeBlockedReason(
  task: Pick<PlannerTask, "id" | "title" | "listId">,
  saving: { batchSavingTaskIds: ReadonlySet<string>; savingListId: string | null }
): string | null {
  if (saving.batchSavingTaskIds.has(task.id)) {
    return `${task.title} is still saving a bulk change. Try again when it finishes.`;
  }
  if (saving.savingListId && task.listId === saving.savingListId) {
    return `${task.title} is in a List that is still saving. Try again when it finishes.`;
  }
  return null;
}

/**
 * Why the selected tasks cannot be assigned to a List together, or null. A checklist task takes
 * its List from its parent, so the toolbar is gated exactly like the task menus are.
 */
export function bulkListAssignmentBlockedReason(
  tasks: readonly Pick<PlannerTask, "parentTaskId">[]
): string | null {
  return tasks.some(({ parentTaskId }) => Boolean(parentTaskId))
    ? "Checklist tasks take their List from their parent task."
    : null;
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

export const readJson = <T,>(response: Response) => readTaskLibraryJson<T>(response);

export type TaskLibraryRequest = (
  input: RequestInfo | URL,
  init?: RequestInit
) => Promise<Response>;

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

export function taskDueLabel(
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

export function isBraindumpProjection(task: PlannerTask): boolean {
  return (
    !task.parentTaskId && task.plannedDate === null && (task.backlogWeekStart ?? null) === null
  );
}

export function sortBraindumpProjection(tasks: PlannerTask[]): PlannerTask[] {
  return [...tasks].sort(
    (left, right) =>
      (left.organizationSortKey ?? left.sortKey) - (right.organizationSortKey ?? right.sortKey) ||
      left.id.localeCompare(right.id)
  );
}
