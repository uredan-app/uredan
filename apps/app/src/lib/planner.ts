import { addDays, differenceInCalendarWeeks, format, parseISO, startOfWeek } from "date-fns";

export type TaskPriority = "none" | "low" | "medium" | "high";

export interface PlannerTask {
  id: string;
  title: string;
  notes?: string;
  plannedMinutes?: number;
  priority: TaskPriority;
  plannedDate: string | null;
  completed: boolean;
  rolloverCount: number;
  sortKey: number;
}

export interface EntitlementView {
  state: "trialing" | "active" | "past_due" | "expired" | "read_only";
  canWrite: boolean;
  trialEndsAt?: string;
  currentPeriodEnd?: string;
}

export const BRAINDUMP_GROUP = "braindump";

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

export function taskGroup(task: PlannerTask): string {
  return task.plannedDate ?? BRAINDUMP_GROUP;
}

export function groupTasks(
  tasks: PlannerTask[],
  dateRange: string[]
): Record<string, PlannerTask[]> {
  const groups: Record<string, PlannerTask[]> = {
    [BRAINDUMP_GROUP]: []
  };

  for (const date of dateRange) groups[date] = [];

  for (const task of tasks) {
    const group = taskGroup(task);
    if (!groups[group]) groups[group] = [];
    groups[group].push(task);
  }

  for (const group of Object.values(groups)) {
    group.sort((left, right) => left.sortKey - right.sortKey);
  }

  return groups;
}

export function flattenTaskGroups(groups: Record<string, PlannerTask[]>): PlannerTask[] {
  return Object.entries(groups).flatMap(([group, tasks]) =>
    tasks.map((task, index) => ({
      ...task,
      plannedDate: group === BRAINDUMP_GROUP ? null : group,
      sortKey: (index + 1) * 1024
    }))
  );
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
          plannedDate: destination === BRAINDUMP_GROUP ? null : destination,
          sortKey: nextSortKey
        }
      : task
  );
}

export function createDemoTasks(today: string): PlannerTask[] {
  const [tomorrow, later] = getPlannerDates(today, 3).slice(1);

  return [
    {
      id: "demo-focus",
      title: "Shape the day before it shapes you",
      notes: "Choose the one outcome that would make today feel complete.",
      plannedMinutes: 45,
      priority: "high",
      plannedDate: today,
      completed: false,
      rolloverCount: 0,
      sortKey: 1024
    },
    {
      id: "demo-review",
      title: "Review launch notes",
      plannedMinutes: 25,
      priority: "medium",
      plannedDate: today,
      completed: false,
      rolloverCount: 1,
      sortKey: 2048
    },
    {
      id: "demo-walk",
      title: "Take a screen-free walk",
      plannedMinutes: 30,
      priority: "low",
      plannedDate: tomorrow ?? today,
      completed: false,
      rolloverCount: 0,
      sortKey: 1024
    },
    {
      id: "demo-week",
      title: "Outline next week",
      plannedMinutes: 20,
      priority: "none",
      plannedDate: later ?? today,
      completed: false,
      rolloverCount: 0,
      sortKey: 1024
    },
    {
      id: "demo-book",
      title: "Book the dentist appointment",
      priority: "none",
      plannedDate: null,
      completed: false,
      rolloverCount: 0,
      sortKey: 1024
    },
    {
      id: "demo-idea",
      title: "Capture ideas for the quarterly reset",
      notes: "Keep this loose until there is a day for it.",
      priority: "low",
      plannedDate: null,
      completed: false,
      rolloverCount: 0,
      sortKey: 2048
    }
  ];
}
