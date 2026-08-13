export type CopyableTask = {
  id: string;
  title: string;
  notes?: string | null;
  completed: boolean;
  checklistProgress?: { completed: number; total: number } | null;
  checklistItems?: readonly CopyableChecklistItem[];
};

export type CopyableChecklistItem = {
  title: string;
  completed: boolean;
};

export function checklistItemsAsMarkdown(items: readonly CopyableChecklistItem[]): string {
  return items
    .map((item) => {
      const title = item.title.replaceAll("\n", " ").trim();
      return `- [${item.completed ? "x" : " "}] ${title}`;
    })
    .join("\n");
}

function taskAsMarkdown(task: CopyableTask): string {
  const title = task.title.replaceAll("\n", " ").trim();
  const checklistItem = `- [${task.completed ? "x" : " "}] ${title}`;
  const notes = task.notes?.replaceAll("\r\n", "\n").trim();
  const context = [
    ...(notes ? notes.split("\n") : []),
    ...(task.checklistItems?.length
      ? checklistItemsAsMarkdown(task.checklistItems).split("\n")
      : [])
  ];
  return context.length === 0
    ? checklistItem
    : `${checklistItem}\n${context.map((line) => `    ${line}`).join("\n")}`;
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
  const tasksWithChecklists =
    format === "markdown"
      ? await Promise.all(
          tasks.map(async (task): Promise<CopyableTask> => {
            if (task.checklistItems !== undefined || !task.checklistProgress?.total) return task;
            const response = await fetch(
              `/api/task-system/tasks/${encodeURIComponent(task.id)}/checklist`,
              { cache: "no-store" }
            );
            if (!response.ok) throw new Error("The checklist could not be loaded for copying.");
            const payload = (await response.json()) as { items?: unknown };
            if (!Array.isArray(payload.items)) {
              throw new Error("The checklist could not be loaded for copying.");
            }
            const checklistItems = payload.items.map((item) => {
              if (
                typeof item !== "object" ||
                item === null ||
                typeof (item as { title?: unknown }).title !== "string" ||
                typeof (item as { completed?: unknown }).completed !== "boolean"
              ) {
                throw new Error("The checklist could not be loaded for copying.");
              }
              return {
                title: (item as { title: string }).title,
                completed: (item as { completed: boolean }).completed
              };
            });
            return { ...task, checklistItems };
          })
        )
      : tasks;
  const text =
    format === "markdown"
      ? tasksAsMarkdown(tasksWithChecklists)
      : tasksAsPlainText(tasksWithChecklists);
  await navigator.clipboard.writeText(text);
}
