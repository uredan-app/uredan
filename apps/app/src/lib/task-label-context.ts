export function sharedTaskListId(tasks: readonly { listId?: string | null }[]): string | null {
  const listId = tasks[0]?.listId ?? null;
  if (!listId) return null;
  return tasks.every((task) => task.listId === listId) ? listId : null;
}
