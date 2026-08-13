export type CopyableTask = {
  id: string;
  title: string;
  notes?: string | null;
  completed: boolean;
};

function taskAsMarkdown(task: CopyableTask): string {
  const title = task.title.replaceAll("\n", " ").trim();
  const checklistItem = `- [${task.completed ? "x" : " "}] ${title}`;
  const notes = task.notes?.replaceAll("\r\n", "\n").trim();
  if (!notes) return checklistItem;
  return `${checklistItem}\n${notes
    .split("\n")
    .map((line) => `    ${line}`)
    .join("\n")}`;
}

export function tasksAsMarkdown(tasks: readonly CopyableTask[]): string {
  return tasks.map(taskAsMarkdown).join("\n");
}

export function tasksAsPlainText(tasks: readonly CopyableTask[]): string {
  return tasks.map((task) => task.title.replaceAll("\n", " ").trim()).join("\n");
}

export async function copyTasksToClipboard(
  tasks: readonly CopyableTask[],
  format: "markdown" | "plain"
): Promise<void> {
  const text = format === "markdown" ? tasksAsMarkdown(tasks) : tasksAsPlainText(tasks);
  await navigator.clipboard.writeText(text);
}
