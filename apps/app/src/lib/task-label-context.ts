export function sharedTaskListId(tasks: readonly { listId?: string | null }[]): string | null {
  const listId = tasks[0]?.listId ?? null;
  if (!listId) return null;
  return tasks.every((task) => task.listId === listId) ? listId : null;
}

export type TaskLabelSelectionState = "none" | "mixed" | "all";

export function taskLabelSelectionState(
  tasks: readonly { labelIds?: readonly string[] | null }[],
  labelId: string
): TaskLabelSelectionState {
  const assignedCount = tasks.reduce(
    (count, task) => count + (task.labelIds?.includes(labelId) ? 1 : 0),
    0
  );
  if (assignedCount === 0) return "none";
  return assignedCount === tasks.length ? "all" : "mixed";
}
