import type { PlannerTask } from "./planner";

type ChecklistItem = {
  title: string;
  completed: boolean;
};

export function duplicateTaskCreatePayload(source: PlannerTask, mutationId: string) {
  return {
    mutationId,
    title: source.title,
    notes: source.notes ?? null,
    plannedMinutes: source.plannedMinutes ?? null,
    priority: source.priority,
    listId: source.listId ?? null,
    plannedDate: source.plannedDate,
    backlogWeekStart: source.backlogWeekStart,
    dueDate: source.dueDate ?? null,
    dueTime: source.dueTime ?? null
  };
}

export function duplicateIncompleteChecklistItems(
  items: readonly ChecklistItem[],
  createId: () => string
): Array<{ id: string; title: string }> {
  return items.flatMap((item) => (item.completed ? [] : [{ id: createId(), title: item.title }]));
}
