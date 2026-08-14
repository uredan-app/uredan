import { loadTaskChecklists, tasksAsMarkdown, type CopyableTask } from "./task-copy";

const UREDAN_REPOSITORY_ORIGIN_URL = "https://github.com/uredan-app/uredan.git";

export type CodexTaskHandoff = CopyableTask;

export function codexTaskPrompt(task: CodexTaskHandoff): string {
  const taskId = task.id.replaceAll(/[\r\n]/g, " ").trim();
  return [
    "Work on this Uredan task. Use the task ID to reference it through Uredan if needed.",
    "",
    `Uredan task ID: ${taskId}`,
    "",
    tasksAsMarkdown([task])
  ].join("\n");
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
  const [taskWithChecklist] = await loadTaskChecklists([task]);
  if (!taskWithChecklist) throw new Error("The task could not be prepared for Codex.");
  navigate(codexTaskDeepLink(taskWithChecklist));
}
