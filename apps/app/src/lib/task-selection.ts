export type TaskSelectionModifiers = {
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
};

export type TaskSelectionChange = {
  selectedIds: Set<string>;
  anchorId: string | null;
};

export function changeTaskSelection(
  current: ReadonlySet<string>,
  taskId: string,
  visibleTaskIds: readonly string[],
  anchorId: string | null,
  modifiers: TaskSelectionModifiers
): TaskSelectionChange {
  const additive = Boolean(modifiers.metaKey || modifiers.ctrlKey);

  if (modifiers.shiftKey && anchorId) {
    const anchorIndex = visibleTaskIds.indexOf(anchorId);
    const taskIndex = visibleTaskIds.indexOf(taskId);
    if (anchorIndex >= 0 && taskIndex >= 0) {
      const start = Math.min(anchorIndex, taskIndex);
      const end = Math.max(anchorIndex, taskIndex);
      const next = additive ? new Set(current) : new Set<string>();
      for (const id of visibleTaskIds.slice(start, end + 1)) next.add(id);
      return { selectedIds: next, anchorId };
    }
  }

  if (additive) {
    const next = new Set(current);
    if (next.has(taskId)) next.delete(taskId);
    else next.add(taskId);
    return { selectedIds: next, anchorId: taskId };
  }

  return { selectedIds: new Set([taskId]), anchorId: taskId };
}

export function selectionForContextMenu(
  current: ReadonlySet<string>,
  taskId: string
): TaskSelectionChange {
  return current.has(taskId)
    ? { selectedIds: new Set(current), anchorId: taskId }
    : { selectedIds: new Set([taskId]), anchorId: taskId };
}

export function visibleTaskIds(scope: ParentNode | null): string[] {
  if (!scope) return [];
  const ids = new Set<string>();
  for (const element of scope.querySelectorAll<HTMLElement>("[data-task-selection-id]")) {
    if (element.getClientRects().length === 0) continue;
    const taskId = element.dataset.taskSelectionId;
    if (taskId) ids.add(taskId);
  }
  return [...ids];
}

export function isTextEditingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    Boolean(target.closest("input, textarea, select, [contenteditable='true']"))
  );
}
