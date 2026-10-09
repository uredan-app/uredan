import { addDays, differenceInCalendarWeeks, format, parseISO, startOfWeek } from "date-fns";

export type TaskPriority = "none" | "low" | "medium" | "high";

export type PlannerTaskStatus = {
  id: string;
  name: string;
  colorToken: "stone" | "blue" | "teal" | "green" | "amber" | "orange" | "rose" | "violet";
  category: "not_started" | "in_progress" | "complete";
  isDefault: boolean;
  position: number;
};

export const DEFAULT_PLANNER_TASK_STATUSES: PlannerTaskStatus[] = [
  {
    id: "10000000-0000-4000-8000-000000000011",
    name: "New",
    colorToken: "blue",
    category: "not_started",
    isDefault: true,
    position: 0
  },
  {
    id: "10000000-0000-4000-8000-000000000012",
    name: "To Do",
    colorToken: "stone",
    category: "not_started",
    isDefault: false,
    position: 1
  },
  {
    id: "10000000-0000-4000-8000-000000000013",
    name: "Doing",
    colorToken: "amber",
    category: "in_progress",
    isDefault: false,
    position: 2
  },
  {
    id: "10000000-0000-4000-8000-000000000014",
    name: "Done",
    colorToken: "green",
    category: "complete",
    isDefault: true,
    position: 3
  }
];

export function effectivePlannerTaskStatus(task: PlannerTask): PlannerTaskStatus | undefined {
  const selected = task.status;
  if (!selected) return undefined;
  if (selected && (selected.category === "complete") === task.completed) return selected;
  return task.statusOptions?.find(
    ({ category, isDefault }) => (category === "complete") === task.completed && isDefault
  );
}

export type PlannerTaskReminder = {
  localDate: string;
  localTime: string;
  timezone: string;
  status: "scheduled" | "suspended";
};

export type PlannerTaskWorkSession = {
  id: string;
  taskId: string;
  provider: string;
  clientName: string;
  role: "worker" | "reviewer" | "verifier";
  status: "working" | "waiting" | "completed" | "failed" | "cancelled";
  referenceId: string | null;
  referenceUrl: string | null;
  version: number;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
};

export type PlannerRecurrencePreviewTemplate = {
  title: string;
  notes: string | null;
  plannedMinutes: number | null;
  priority: TaskPriority;
  listId: string | null;
  labelIds: string[];
  checklistTotal: number;
  reminder: {
    dayOffsetFromAnchor: number;
    localTime: string;
    timezone: string;
  } | null;
};

export function plannerRecurrencePreviewTemplate(series: {
  timezone: string;
  template: {
    title: string;
    notes: string | null;
    plannedMinutes: number | null;
    plannedStartMinutes?: number | null;
    priority: TaskPriority;
    organization: { kind: "braindump" } | { kind: "list"; listId: string };
    labelIds: string[];
    checklistTitles: string[];
    reminder: { dayOffsetFromAnchor: number; localTime: string } | null;
  };
}): PlannerRecurrencePreviewTemplate {
  return {
    title: series.template.title,
    notes: series.template.notes,
    plannedMinutes: series.template.plannedMinutes,
    priority: series.template.priority,
    listId:
      series.template.organization.kind === "list" ? series.template.organization.listId : null,
    labelIds: series.template.labelIds,
    checklistTotal: series.template.checklistTitles.length,
    reminder: series.template.reminder
      ? { ...series.template.reminder, timezone: series.timezone }
      : null
  };
}

export interface PlannerTask {
  id: string;
  parentTaskId?: string;
  title: string;
  notes?: string;
  plannedMinutes?: number;
  plannedStartMinutes?: number | null;
  priority: TaskPriority;
  plannedDate: string | null;
  backlogWeekStart: string | null;
  completed: boolean;
  completedAt?: string | null;
  rolloverCount: number;
  sortKey: number;
  createdAt?: string;
  version?: number;
  listId?: string | null;
  organizationSortKey?: number;
  dueDate?: string | null;
  dueTime?: string | null;
  checklistProgress?: { completed: number; total: number } | null;
  checklistPlannedMinutes?: number | null;
  checklistItems?: Array<{
    id: string;
    taskId?: string | null;
    title: string;
    completed: boolean;
    version: number;
  }>;
  checklistTasks?: PlannerTask[];
  labels?: string[];
  labelIds?: string[];
  recurrenceStatus?: "active" | "paused" | null;
  recurrenceFutureDates?: string[];
  recurrencePreviewTemplate?: PlannerRecurrencePreviewTemplate;
  reminder?: PlannerTaskReminder | null;
  attachmentPreview?: {
    id: string;
    filename: string;
    contentType: string;
  } | null;
  origin?:
    | { kind: "google_calendar"; externalHref: string | null }
    | {
        kind: "github";
        externalHref: string;
        repositoryOwner: string;
        repositoryName: string;
        itemNumber: number;
        itemKind: "issue" | "pull_request" | "discussion";
        lifecycleState: "open" | "draft" | "closed" | "merged";
        relationship: "none" | "assigned" | "review_requested" | "author";
        stale: boolean;
        linkVersion: number;
      }
    | {
        kind: "gmail";
        linkId: string;
        externalHref: string | null;
        accountLabel: string | null;
        connectionState: "connected" | "disconnected";
        sourceState: "available" | "unavailable";
        draftThreadAvailable: boolean;
        capturedAt: string;
        lastConfirmedAt: string;
        linkVersion: number;
      }
    | null;
  trashed?: boolean;
  status?: PlannerTaskStatus;
  statusOptions?: PlannerTaskStatus[];
  workSessions?: PlannerTaskWorkSession[];
}

export interface EntitlementView {
  state: "trialing" | "active" | "past_due" | "expired" | "read_only";
  canWrite: boolean;
  trialEndsAt?: string;
  currentPeriodEnd?: string;
}

export const BRAINDUMP_GROUP = "braindump";
export const WEEKLY_BACKLOG_PREFIX = "backlog:";
export const PLANNER_WINDOW_DAYS = 28;

export type TaskPlacement = {
  plannedDate: string | null;
  backlogWeekStart: string | null;
};

export function getDateOnly(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

export function getPlannerDates(startDate: string, count = 7): string[] {
  const start = parseISO(startDate);
  return Array.from({ length: count }, (_, index) => getDateOnly(addDays(start, index)));
}

export function getPlannerWeekStart(date: string): string {
  return getDateOnly(startOfWeek(parseISO(date), { weekStartsOn: 1 }));
}

export function getPlannerWeekDates(date: string): string[] {
  return getPlannerDates(getPlannerWeekStart(date));
}

export function weeklyBacklogGroup(weekStart: string): string {
  return `${WEEKLY_BACKLOG_PREFIX}${getPlannerWeekStart(weekStart)}`;
}

export function isWeeklyBacklogGroup(group: string): boolean {
  return group.startsWith(WEEKLY_BACKLOG_PREFIX);
}

export function placementForGroup(group: string): TaskPlacement {
  if (group === BRAINDUMP_GROUP) {
    return { plannedDate: null, backlogWeekStart: null };
  }
  if (isWeeklyBacklogGroup(group)) {
    return {
      plannedDate: null,
      backlogWeekStart: getPlannerWeekStart(group.slice(WEEKLY_BACKLOG_PREFIX.length))
    };
  }
  return { plannedDate: group, backlogWeekStart: null };
}

export function getPlannerWeekLabel(weekDate: string, today: string): string {
  const difference = differenceInCalendarWeeks(
    parseISO(getPlannerWeekStart(weekDate)),
    parseISO(getPlannerWeekStart(today)),
    { weekStartsOn: 1 }
  );

  if (difference === 0) return "This week";
  if (difference === -1) return "Last week";
  if (difference === 1) return "Next week";
  if (difference < 0) return `${Math.abs(difference)} weeks ago`;
  return `In ${difference} weeks`;
}

export function getPlannerDayLabel(date: string, today: string): string {
  if (date === today) return "Today";
  if (date === getDateOnly(addDays(parseISO(today), 1))) return "Tomorrow";
  return format(parseISO(date), "EEEE");
}

export function taskGroup(task: Pick<PlannerTask, "plannedDate" | "backlogWeekStart">): string {
  if (task.plannedDate) return task.plannedDate;
  if (task.backlogWeekStart) return weeklyBacklogGroup(task.backlogWeekStart);
  return BRAINDUMP_GROUP;
}

export function taskProjectionGroups(task: PlannerTask): string[] {
  if (task.parentTaskId && !task.plannedDate && !task.backlogWeekStart) return [];
  return [taskGroup(task)];
}

export function orderScheduledTasksChronologically(tasks: readonly PlannerTask[]): PlannerTask[] {
  const scheduledActive = tasks.filter(
    (task) => !task.completed && task.plannedStartMinutes != null
  );
  scheduledActive.sort((left, right) => left.plannedStartMinutes! - right.plannedStartMinutes!);

  let nextScheduledIndex = 0;
  return tasks.map((task) => {
    if (task.completed || task.plannedStartMinutes == null) return task;
    return scheduledActive[nextScheduledIndex++] ?? task;
  });
}

export function groupTasks(
  tasks: PlannerTask[],
  dateRange: string[]
): Record<string, PlannerTask[]> {
  const groups: Record<string, PlannerTask[]> = {
    [BRAINDUMP_GROUP]: []
  };

  for (const date of dateRange) groups[date] = [];
  for (const weekStart of new Set(dateRange.map(getPlannerWeekStart))) {
    groups[weeklyBacklogGroup(weekStart)] = [];
  }

  const taskById = new Map(tasks.map((task) => [task.id, task]));
  for (const task of taskById.values()) {
    for (const group of taskProjectionGroups(task)) {
      if (!groups[group]) groups[group] = [];
      groups[group].push(task);
    }
  }

  for (const [groupName, group] of Object.entries(groups)) {
    group.sort((left, right) => {
      return left.sortKey - right.sortKey;
    });
    if (groupName !== BRAINDUMP_GROUP && !isWeeklyBacklogGroup(groupName)) {
      groups[groupName] = orderScheduledTasksChronologically(group);
    }
  }

  return groups;
}

export function flattenTaskGroups(groups: Record<string, PlannerTask[]>): PlannerTask[] {
  const tasksById = new Map<string, PlannerTask>();

  for (const [group, groupTasks] of Object.entries(groups)) {
    for (const [index, task] of groupTasks.entries()) {
      const existing = tasksById.get(task.id) ?? task;
      tasksById.set(task.id, {
        ...existing,
        ...placementForGroup(group),
        sortKey: (index + 1) * 1024
      });
    }
  }

  return Array.from(tasksById.values());
}

export function moveTaskToGroup(
  tasks: PlannerTask[],
  taskId: string,
  destination: string
): PlannerTask[] {
  const destinationTasks = tasks
    .filter((task) => taskGroup(task) === destination && task.id !== taskId)
    .sort((left, right) => left.sortKey - right.sortKey);
  const nextSortKey = (destinationTasks.at(-1)?.sortKey ?? 0) + 1024;

  return tasks.map((task) =>
    task.id === taskId
      ? {
          ...task,
          ...placementForGroup(destination),
          sortKey: nextSortKey
        }
      : task
  );
}

export function createDemoTasks(today: string): PlannerTask[] {
  const [tomorrow] = getPlannerDates(today, 2).slice(1);

  const tasks: PlannerTask[] = [
    {
      id: "demo-focus",
      title: "Shape the day before it shapes you",
      notes: "Choose the one outcome that would make today feel complete.",
      plannedMinutes: 45,
      priority: "high",
      listId: "demo-planning",
      plannedDate: today,
      backlogWeekStart: null,
      completed: false,
      rolloverCount: 0,
      sortKey: 1024,
      createdAt: "2026-07-27T06:00:00.000Z"
    },
    {
      id: "demo-review",
      title: "Review launch notes",
      plannedMinutes: 25,
      priority: "medium",
      listId: "demo-planning",
      plannedDate: today,
      backlogWeekStart: null,
      completed: false,
      rolloverCount: 1,
      sortKey: 2048,
      createdAt: "2026-07-27T07:00:00.000Z"
    },
    {
      id: "demo-walk",
      title: "Take a screen-free walk",
      plannedMinutes: 30,
      priority: "low",
      listId: "demo-planning",
      plannedDate: tomorrow ?? today,
      backlogWeekStart: null,
      completed: false,
      rolloverCount: 0,
      sortKey: 1024,
      createdAt: "2026-07-27T08:00:00.000Z"
    },
    {
      id: "demo-week",
      title: "Outline next week",
      plannedMinutes: 20,
      priority: "none",
      listId: "demo-planning",
      plannedDate: null,
      backlogWeekStart: getPlannerWeekStart(today),
      completed: false,
      rolloverCount: 0,
      sortKey: 1024,
      createdAt: "2026-07-27T09:00:00.000Z"
    },
    {
      id: "demo-book",
      title: "Book the dentist appointment",
      priority: "none",
      listId: null,
      plannedDate: null,
      backlogWeekStart: null,
      completed: false,
      rolloverCount: 0,
      sortKey: 1024,
      createdAt: "2026-07-27T10:00:00.000Z"
    },
    {
      id: "demo-idea",
      title: "Capture ideas for the quarterly reset",
      notes: "Keep this loose until there is a day for it.",
      priority: "low",
      listId: null,
      plannedDate: null,
      backlogWeekStart: null,
      completed: false,
      rolloverCount: 0,
      sortKey: 2048,
      createdAt: "2026-07-27T11:00:00.000Z"
    }
  ];
  return tasks.map((task) =>
    task.listId
      ? {
          ...task,
          status: DEFAULT_PLANNER_TASK_STATUSES[0],
          statusOptions: DEFAULT_PLANNER_TASK_STATUSES
        }
      : task
  );
}
