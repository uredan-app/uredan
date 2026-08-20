export const TASK_LIBRARY_VIEWS = [
  "today",
  "upcoming",
  "all",
  "important",
  "overdue",
  "completed",
  "files",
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
  | "status_asc"
  | "completed_desc"
  | "created_desc";

const TASK_LIBRARY_LIST_VIEW_PATTERN =
  /^list:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseTaskLibraryView(value: string): TaskLibraryView | null {
  let decodedValue: string;
  try {
    decodedValue = decodeURIComponent(value);
  } catch {
    return null;
  }

  if (TASK_LIBRARY_VIEWS.includes(decodedValue as (typeof TASK_LIBRARY_VIEWS)[number])) {
    return decodedValue as TaskLibraryView;
  }
  return TASK_LIBRARY_LIST_VIEW_PATTERN.test(decodedValue)
    ? (decodedValue as TaskLibraryView)
    : null;
}
