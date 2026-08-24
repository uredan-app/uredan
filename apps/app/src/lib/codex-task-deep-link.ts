import {
  prepareTaskAssistantHandoff,
  taskAssistantHandoffPrompt,
  type TaskAssistantHandoff
} from "./task-assistant-handoff";

const UREDAN_REPOSITORY_ORIGIN_URL = "https://github.com/uredan-app/uredan.git";

export type CodexTaskHandoff = TaskAssistantHandoff;

export function codexTaskPrompt(task: CodexTaskHandoff): string {
  return taskAssistantHandoffPrompt(task);
}

export function codexTaskDeepLink(task: CodexTaskHandoff): string {
  const prompt = encodeURIComponent(codexTaskPrompt(task));
  const originUrl = encodeURIComponent(UREDAN_REPOSITORY_ORIGIN_URL);
  return `codex://new?prompt=${prompt}&originUrl=${originUrl}`;
}

export async function openCodexTaskHandoff(
  task: CodexTaskHandoff,
  navigate: (href: string) => void = (href) => window.location.assign(href)
): Promise<void> {
  const taskWithChecklist = await prepareTaskAssistantHandoff(task);
  navigate(codexTaskDeepLink(taskWithChecklist));
}
