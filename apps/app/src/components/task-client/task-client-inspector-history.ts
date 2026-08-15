import {
  taskInspectorHistoryTaskId,
  taskInspectorUrlTaskId,
  withTaskInspectorHistory,
  withoutTaskInspectorHistory,
  withTaskInspectorUrl
} from "@/lib/task-inspector-history";

export function focusTaskInspectorClose(): void {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.querySelector<HTMLButtonElement>("[data-task-inspector-close]")?.focus();
    });
  });
}

export function blurTaskInspectorFocus(): void {
  const activeElement = document.activeElement;
  if (activeElement instanceof HTMLElement && activeElement.closest("[data-task-inspector]")) {
    activeElement.blur();
  }
}

export function openTaskInspectorHistory(taskId: string): void {
  const currentTaskId =
    taskInspectorUrlTaskId(window.location.href) ??
    taskInspectorHistoryTaskId(window.history.state);
  const nextState = withTaskInspectorHistory(window.history.state, taskId);
  const nextUrl = withTaskInspectorUrl(window.location.href, taskId);
  if (currentTaskId) window.history.replaceState(nextState, "", nextUrl);
  else window.history.pushState(nextState, "", nextUrl);
}

export function replaceTaskInspectorHistory(taskId: string): void {
  window.history.replaceState(
    withTaskInspectorHistory(window.history.state, taskId),
    "",
    withTaskInspectorUrl(window.location.href, taskId)
  );
}

export function clearTaskInspectorHistory(): void {
  window.history.replaceState(
    withoutTaskInspectorHistory(window.history.state),
    "",
    withTaskInspectorUrl(window.location.href, null)
  );
}

export function establishTaskInspectorHistory(taskId: string): void {
  const taskUrl = withTaskInspectorUrl(window.location.href, taskId);
  window.history.replaceState(
    withoutTaskInspectorHistory(window.history.state),
    "",
    withTaskInspectorUrl(window.location.href, null)
  );
  window.history.pushState(withTaskInspectorHistory(window.history.state, taskId), "", taskUrl);
}

export function consumeTaskInspectorHistory(): boolean {
  const stateTaskId = taskInspectorHistoryTaskId(window.history.state);
  const urlTaskId = taskInspectorUrlTaskId(window.location.href);
  if (!stateTaskId && !urlTaskId) return false;
  if (stateTaskId && urlTaskId) window.history.back();
  else clearTaskInspectorHistory();
  return true;
}
