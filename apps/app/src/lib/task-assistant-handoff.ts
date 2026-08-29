import {
  assistantHandoffMessages,
  type AssistantHandoffMessages
} from "./assistant-handoff-preference";
import { requireExternalAiHandoffsEnabled } from "./external-ai-handoff-rollout";
import { loadTaskCopyContext, tasksAsMarkdown, type CopyableTask } from "./task-copy";

export type TaskAssistantHandoff = CopyableTask;

export function taskAssistantHandoffPrompt(
  task: TaskAssistantHandoff,
  messages: AssistantHandoffMessages = { prefix: "", suffix: "" }
): string {
  const taskId = task.id.replaceAll(/[\r\n]/g, " ").trim();
  const body = [
    "Work on this Uredan task. Use the task ID to reference it through Uredan if needed.",
    "",
    `Uredan task ID: ${taskId}`,
    "",
    tasksAsMarkdown([task])
  ].join("\n");
  const prefix = messages.prefix.trim();
  const suffix = messages.suffix.trim();
  return [prefix, body, suffix].filter((part) => part.length > 0).join("\n\n");
}

export async function prepareTaskAssistantHandoff(
  task: TaskAssistantHandoff
): Promise<TaskAssistantHandoff> {
  const [preparedTask] = await loadTaskCopyContext([task]);
  if (!preparedTask) throw new Error("The assistant handoff could not be prepared.");
  return preparedTask;
}

export async function copyTaskAssistantHandoff(
  task: TaskAssistantHandoff,
  writeText: (text: string) => Promise<void> = (text) => navigator.clipboard.writeText(text),
  messages: AssistantHandoffMessages = assistantHandoffMessages(),
  enabled?: boolean
): Promise<void> {
  requireExternalAiHandoffsEnabled(enabled);
  const preparedTask = await prepareTaskAssistantHandoff(task);
  await writeText(taskAssistantHandoffPrompt(preparedTask, messages));
}
