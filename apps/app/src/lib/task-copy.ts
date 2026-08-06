export type CopyableTask = {
  id: string;
  title: string;
  completed: boolean;
};

export function tasksAsMarkdown(tasks: readonly CopyableTask[]): string {
  return tasks
    .map((task) => `- [${task.completed ? "x" : " "}] ${task.title.replaceAll("\n", " ").trim()}`)
    .join("\n");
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
