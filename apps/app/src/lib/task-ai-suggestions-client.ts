import { readTaskSystemJson } from "./task-system-request";

export type TaskSuggestionInput =
  | { kind: "duration" | "labels"; taskId: string; expectedVersion: number }
  | {
      kind: "grouping_title";
      sourceTaskIds: string[];
      expectedVersions: Record<string, number>;
    };

export type TaskSuggestionOutput =
  | { kind: "duration"; taskId: string; taskVersion: number; minutes: number }
  | {
      kind: "labels";
      taskId: string;
      taskVersion: number;
      labels: { id: string; name: string }[];
    }
  | { kind: "grouping_title"; sourceTaskIds: string[]; title: string };

export async function requestTaskSuggestion(
  input: TaskSuggestionInput
): Promise<TaskSuggestionOutput> {
  const result = await readTaskSystemJson<{ suggestion: TaskSuggestionOutput }>(
    await fetch("/api/task-system/tasks/suggestions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input)
    }),
    "The AI suggestion could not be generated."
  );
  return result.suggestion;
}
