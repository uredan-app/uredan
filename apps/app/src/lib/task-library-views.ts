export const TASK_LIBRARY_VIEWS = [
  "today",
  "upcoming",
  "all",
  "important",
  "overdue",
  "completed",
  "archived",
  "trash"
] as const;

export const TASK_LIBRARY_MAX_PAGE_COUNT = 20;

export function taskLibraryPageCount(value: string | null | undefined): number {
  if (!value || !/^\d+$/.test(value)) return 1;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return 1;
  return Math.min(parsed, TASK_LIBRARY_MAX_PAGE_COUNT);
}

export type TaskLibraryView = (typeof TASK_LIBRARY_VIEWS)[number] | `list:${string}`;
export type TaskLibraryPriorityFilter = "any" | "none" | "low" | "medium" | "high";
export type TaskLibraryPlacementFilter = "any" | "unscheduled" | "planned" | "backlog";
export type TaskLibraryDueFilter = "any" | "none" | "overdue" | "today" | "upcoming";
export type TaskLibrarySort =
  | "default"
  | "title_asc"
  | "planned_asc"
  | "due_asc"
  | "priority_desc"
  | "completed_desc"
  | "created_desc";
