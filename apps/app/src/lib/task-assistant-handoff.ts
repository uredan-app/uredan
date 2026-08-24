import { loadTaskChecklists, tasksAsMarkdown, type CopyableTask } from "./task-copy";

export type TaskAssistantHandoff = CopyableTask;

export function taskAssistantHandoffPrompt(task: TaskAssistantHandoff): string {
  const taskId = task.id.replaceAll(/[\r\n]/g, " ").trim();
  return [
    "Work on this Uredan task. Use the task ID to reference it through Uredan if needed.",
    "",
    `Uredan task ID: ${taskId}`,
    "",
    tasksAsMarkdown([task])
  ].join("\n");
}

export async function prepareTaskAssistantHandoff(
  task: TaskAssistantHandoff
): Promise<TaskAssistantHandoff> {
  const [taskWithChecklist] = await loadTaskChecklists([task]);
  if (!taskWithChecklist) throw new Error("The assistant handoff could not be prepared.");
  return taskWithChecklist;
}

export async function copyTaskAssistantHandoff(
  task: TaskAssistantHandoff,
  writeText: (text: string) => Promise<void> = (text) => navigator.clipboard.writeText(text)
): Promise<void> {
  const preparedTask = await prepareTaskAssistantHandoff(task);
  await writeText(taskAssistantHandoffPrompt(preparedTask));
}
