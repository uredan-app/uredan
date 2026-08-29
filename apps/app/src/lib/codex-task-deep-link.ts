import {
  assistantHandoffMessages,
  type AssistantHandoffMessages
} from "./assistant-handoff-preference";
import {
  prepareTaskAssistantHandoff,
  taskAssistantHandoffPrompt,
  type TaskAssistantHandoff
} from "./task-assistant-handoff";
import { requireExternalAiHandoffsEnabled } from "./external-ai-handoff-rollout";

const UREDAN_REPOSITORY_ORIGIN_URL = "https://github.com/uredan-app/uredan.git";

export type CodexTaskHandoff = TaskAssistantHandoff;

export function codexTaskPrompt(
  task: CodexTaskHandoff,
  messages?: AssistantHandoffMessages
): string {
  return taskAssistantHandoffPrompt(task, messages);
}

export function codexTaskDeepLink(
  task: CodexTaskHandoff,
  messages?: AssistantHandoffMessages
): string {
  const prompt = encodeURIComponent(codexTaskPrompt(task, messages));
  const originUrl = encodeURIComponent(UREDAN_REPOSITORY_ORIGIN_URL);
  return `codex://new?prompt=${prompt}&originUrl=${originUrl}`;
}

export async function openCodexTaskHandoff(
  task: CodexTaskHandoff,
  navigate: (href: string) => void = (href) => window.location.assign(href),
  messages: AssistantHandoffMessages = assistantHandoffMessages(),
  enabled?: boolean
): Promise<void> {
  requireExternalAiHandoffsEnabled(enabled);
  const preparedTask = await prepareTaskAssistantHandoff(task);
  navigate(codexTaskDeepLink(preparedTask, messages));
}
