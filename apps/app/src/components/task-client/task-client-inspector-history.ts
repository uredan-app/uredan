import { taskInspectorHistoryTaskId, withTaskInspectorHistory } from "@/lib/task-inspector-history";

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
  const currentTaskId = taskInspectorHistoryTaskId(window.history.state);
  const nextState = withTaskInspectorHistory(window.history.state, taskId);
  if (currentTaskId) window.history.replaceState(nextState, "", window.location.href);
  else window.history.pushState(nextState, "", window.location.href);
}

export function consumeTaskInspectorHistory(): boolean {
  if (!taskInspectorHistoryTaskId(window.history.state)) return false;
  window.history.back();
  return true;
}
