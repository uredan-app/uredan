import { requestTaskSuggestion } from "@/lib/task-ai-suggestions-client";
import type { PlannerTask } from "@/lib/planner";

export async function suggestTaskDuration(task: PlannerTask): Promise<number> {
  const result = await requestTaskSuggestion({
    kind: "duration",
    taskId: task.id,
    expectedVersion: task.version ?? 0
  });
  if (result.kind !== "duration") throw new Error("Unexpected suggestion");
  return result.minutes;
}

export async function suggestTaskLabels(task: PlannerTask): Promise<readonly string[]> {
  const result = await requestTaskSuggestion({
    kind: "labels",
    taskId: task.id,
    expectedVersion: task.version ?? 0
  });
  if (result.kind !== "labels") throw new Error("Unexpected suggestion");
  return result.labels.map(({ id }) => id);
}

export async function suggestTaskGroupingTitle(tasks: readonly PlannerTask[]): Promise<string> {
  const result = await requestTaskSuggestion({
    kind: "grouping_title",
    sourceTaskIds: tasks.map(({ id }) => id),
    expectedVersions: Object.fromEntries(tasks.map(({ id, version }) => [id, version ?? 0]))
  });
  if (result.kind !== "grouping_title") throw new Error("Unexpected suggestion");
  return result.title;
}
