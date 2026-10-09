import type { WorkItemCreateTaskInput } from "@uredan/application";

export type WorkSourceTaskDestinationMetadata = Readonly<{
  plannedDate: string | null;
  backlogWeekStart: string | null;
  listId: string | null;
  priority: "none" | "low" | "medium" | "high";
  dueDate: string | null;
  labelIds: string[];
  beforeTaskId?: string;
  afterTaskId?: string;
}>;

export function workSourceTaskDestinationMetadata(
  input: Pick<WorkItemCreateTaskInput, "destination" | "taskDraft">,
  today: string
): WorkSourceTaskDestinationMetadata {
  const destination = input.destination;
  switch (destination.kind) {
    case "braindump":
      return {
        plannedDate: null,
        backlogWeekStart: null,
        listId: null,
        priority: "none" as const,
        dueDate: null,
        labelIds: [] as string[],
        beforeTaskId: destination.beforeTaskId,
        afterTaskId: destination.afterTaskId
      };
    case "planner_date":
      return {
        plannedDate: destination.plannedDate,
        backlogWeekStart: null,
        listId: null,
        priority: "none" as const,
        dueDate: null,
        labelIds: [] as string[],
        beforeTaskId: destination.beforeTaskId,
        afterTaskId: destination.afterTaskId
      };
    case "today":
      return {
        plannedDate: today,
        backlogWeekStart: null,
        listId: null,
        priority: "none" as const,
        dueDate: null,
        labelIds: [] as string[]
      };
    case "weekly_backlog":
      return {
        plannedDate: null,
        backlogWeekStart: destination.backlogWeekStart,
        listId: null,
        priority: "none" as const,
        dueDate: null,
        labelIds: [] as string[],
        beforeTaskId: destination.beforeTaskId,
        afterTaskId: destination.afterTaskId
      };
    case "important":
      return {
        plannedDate: null,
        backlogWeekStart: null,
        listId: null,
        priority: "high" as const,
        dueDate: null,
        labelIds: [] as string[]
      };
    case "list":
      return {
        plannedDate: null,
        backlogWeekStart: null,
        listId: destination.listId,
        priority: "none" as const,
        dueDate: null,
        labelIds: [] as string[]
      };
    case "quick_add":
      return {
        plannedDate: input.taskDraft?.plannedDate ?? null,
        backlogWeekStart: input.taskDraft?.backlogWeekStart ?? null,
        listId: input.taskDraft?.listId ?? null,
        priority: input.taskDraft?.priority ?? ("none" as const),
        dueDate: input.taskDraft?.dueDate ?? null,
        labelIds: input.taskDraft?.labelIds ?? []
      };
    case "all_tasks":
      return {
        plannedDate: null,
        backlogWeekStart: null,
        listId: null,
        priority: "none" as const,
        dueDate: null,
        labelIds: [] as string[]
      };
  }
}
