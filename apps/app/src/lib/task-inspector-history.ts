const TASK_INSPECTOR_HISTORY_KEY = "__uredanTaskInspector";
const LEGACY_TASK_INSPECTOR_HISTORY_KEY = "__nuncTaskInspector";

type HistoryRecord = Record<string, unknown>;

function historyRecord(value: unknown): HistoryRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as HistoryRecord)
    : {};
}

export function taskInspectorHistoryTaskId(state: unknown): string | null {
  const record = historyRecord(state);
  const marker = record[TASK_INSPECTOR_HISTORY_KEY] ?? record[LEGACY_TASK_INSPECTOR_HISTORY_KEY];
  if (marker === null || typeof marker !== "object" || Array.isArray(marker)) return null;
  const taskId = (marker as HistoryRecord).taskId;
  return typeof taskId === "string" && taskId.length > 0 ? taskId : null;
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
  delete next[LEGACY_TASK_INSPECTOR_HISTORY_KEY];
  return next;
}

export function withoutTaskInspectorHistory(state: unknown): HistoryRecord {
  const next = { ...historyRecord(state) };
  delete next[TASK_INSPECTOR_HISTORY_KEY];
  delete next[LEGACY_TASK_INSPECTOR_HISTORY_KEY];
  return next;
}
