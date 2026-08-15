const TASK_INSPECTOR_HISTORY_KEY = "__uredanTaskInspector";
const TASK_INSPECTOR_QUERY_PARAMETER = "task";
const MAX_TASK_INSPECTOR_ID_LENGTH = 200;

type HistoryRecord = Record<string, unknown>;

function historyRecord(value: unknown): HistoryRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as HistoryRecord)
    : {};
}

export function taskInspectorHistoryTaskId(state: unknown): string | null {
  const record = historyRecord(state);
  const marker = record[TASK_INSPECTOR_HISTORY_KEY];
  if (marker === null || typeof marker !== "object" || Array.isArray(marker)) return null;
  const taskId = (marker as HistoryRecord).taskId;
  return typeof taskId === "string" && taskId.length > 0 ? taskId : null;
}

export function taskInspectorUrlTaskId(url: string | URL): string | null {
  const values = new URL(url).searchParams.getAll(TASK_INSPECTOR_QUERY_PARAMETER);
  if (values.length !== 1) return null;
  const taskId = values[0];
  if (
    !taskId ||
    taskId.length > MAX_TASK_INSPECTOR_ID_LENGTH ||
    taskId.trim() !== taskId ||
    /\s/u.test(taskId)
  ) {
    return null;
  }
  return taskId;
}

export function taskInspectorUrlHasTask(url: string | URL): boolean {
  return new URL(url).searchParams.has(TASK_INSPECTOR_QUERY_PARAMETER);
}

export function withTaskInspectorUrl(url: string | URL, taskId: string | null): string {
  const next = new URL(url);
  if (taskId) next.searchParams.set(TASK_INSPECTOR_QUERY_PARAMETER, taskId);
  else next.searchParams.delete(TASK_INSPECTOR_QUERY_PARAMETER);
  return next.href;
}

export function withTaskInspectorHistory(state: unknown, taskId: string): HistoryRecord {
  const next: HistoryRecord = {
    ...historyRecord(state),
    [TASK_INSPECTOR_HISTORY_KEY]: { taskId }
  };
  // Next's public pushState/replaceState patch copies these fields itself. Passing
  // them back marks the call as an internal router write and drops custom state.
  delete next.__NA;
  delete next.__PRIVATE_NEXTJS_INTERNALS_TREE;
  delete next._N;
  return next;
}

export function withoutTaskInspectorHistory(state: unknown): HistoryRecord {
  const next = { ...historyRecord(state) };
  delete next[TASK_INSPECTOR_HISTORY_KEY];
  return next;
}
