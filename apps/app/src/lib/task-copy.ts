export type CopyableTask = {
  id: string;
  title: string;
  notes?: string | null;
  completed: boolean;
  checklistProgress?: { completed: number; total: number } | null;
  checklistItems?: readonly CopyableChecklistItem[];
  attachments?: readonly CopyableAttachment[];
  attachmentPreview?: { filename: string } | null;
};

export type CopyableChecklistItem = {
  title: string;
  completed: boolean;
};

export type CopyableAttachment = {
  filename: string;
  contentType?: string | null;
  contentUrl?: string | null;
};

export function checklistItemsAsMarkdown(items: readonly CopyableChecklistItem[]): string {
  return items
    .map((item) => {
      const title = item.title.replaceAll("\n", " ").trim();
      return `- [${item.completed ? "x" : " "}] ${title}`;
    })
    .join("\n");
}

function markdownLinkLabel(value: string): string {
  return value.replaceAll(/[\\[\]]/g, "\\$&");
}

function markdownLinkTarget(url: string): string {
  return url.replaceAll(" ", "%20").replaceAll("(", "%28").replaceAll(")", "%29");
}

function isImageAttachment(contentType: string | null | undefined): boolean {
  return (contentType ?? "").trim().toLowerCase().startsWith("image/");
}

function attachmentAsMarkdown(attachment: CopyableAttachment): string {
  const filename = attachment.filename.replaceAll("\n", " ").trim();
  if (!filename) return "";
  const url = attachment.contentUrl?.trim();
  if (!url) return `- ${filename}`;
  const link = `[${markdownLinkLabel(filename)}](${markdownLinkTarget(url)})`;
  return isImageAttachment(attachment.contentType) ? `- !${link}` : `- ${link}`;
}

function attachmentsAsMarkdown(attachments: readonly CopyableAttachment[]): string {
  const lines = attachments.map(attachmentAsMarkdown).filter(Boolean);
  if (lines.length === 0) return "";
  return ["Attachments", ...lines].join("\n");
}

function taskAsMarkdown(task: CopyableTask): string {
  const title = task.title.replaceAll("\n", " ").trim();
  const checklistItem = `- [${task.completed ? "x" : " "}] ${title}`;
  const notes = task.notes?.replaceAll("\r\n", "\n").trim();
  const context = [
    ...(notes ? notes.split("\n") : []),
    ...(task.checklistItems?.length
      ? checklistItemsAsMarkdown(task.checklistItems).split("\n")
      : []),
    ...(task.attachments?.length ? attachmentsAsMarkdown(task.attachments).split("\n") : [])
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

export async function loadTaskChecklists(tasks: readonly CopyableTask[]): Promise<CopyableTask[]> {
  return Promise.all(
    tasks.map(async (task): Promise<CopyableTask> => {
      if (task.checklistItems !== undefined || !task.checklistProgress?.total) return task;
      const response = await fetch(
        `/api/task-system/tasks/${encodeURIComponent(task.id)}/checklist`,
        { cache: "no-store" }
      );
      if (!response.ok) throw new Error("The checklist could not be loaded.");
      const payload = (await response.json()) as { items?: unknown };
      if (!Array.isArray(payload.items)) {
        throw new Error("The checklist could not be loaded.");
      }
      const checklistItems = payload.items.map((item) => {
        if (
          typeof item !== "object" ||
          item === null ||
          typeof (item as { title?: unknown }).title !== "string" ||
          typeof (item as { completed?: unknown }).completed !== "boolean"
        ) {
          throw new Error("The checklist could not be loaded.");
        }
        return {
          title: (item as { title: string }).title,
          completed: (item as { completed: boolean }).completed
        };
      });
      return { ...task, checklistItems };
    })
  );
}

export function absoluteTaskAttachmentUrl(
  contentUrl: string,
  origin = typeof location === "undefined" ? undefined : location.origin
): string | null {
  if (contentUrl.trim().length === 0) return null;
  try {
    const resolved = new URL(contentUrl, origin);
    if (resolved.protocol !== "https:" && resolved.protocol !== "http:") return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

export async function loadTaskAttachments(tasks: readonly CopyableTask[]): Promise<CopyableTask[]> {
  return Promise.all(
    tasks.map(async (task): Promise<CopyableTask> => {
      if (task.attachments !== undefined) return task;
      if (!task.attachmentPreview) return { ...task, attachments: [] };
      const response = await fetch(
        `/api/task-attachments?taskId=${encodeURIComponent(task.id)}&limit=100`,
        { cache: "no-store" }
      );
      if (!response.ok) {
        throw new Error("The attachments could not be loaded.");
      }
      const payload = (await response.json()) as { attachments?: unknown };
      if (!Array.isArray(payload.attachments)) {
        throw new Error("The attachments could not be loaded.");
      }
      const attachments = payload.attachments.map((attachment) => {
        if (
          typeof attachment !== "object" ||
          attachment === null ||
          typeof (attachment as { filename?: unknown }).filename !== "string"
        ) {
          throw new Error("The attachments could not be loaded.");
        }
        const { contentType, contentUrl } = attachment as {
          contentType?: unknown;
          contentUrl?: unknown;
        };
        return {
          filename: (attachment as { filename: string }).filename,
          contentType: typeof contentType === "string" ? contentType : null,
          contentUrl: typeof contentUrl === "string" ? absoluteTaskAttachmentUrl(contentUrl) : null
        };
      });
      return { ...task, attachments };
    })
  );
}

export async function loadTaskCopyContext(tasks: readonly CopyableTask[]): Promise<CopyableTask[]> {
  const tasksWithChecklists = await loadTaskChecklists(tasks);
  return loadTaskAttachments(tasksWithChecklists);
}

export async function copyTasksToClipboard(
  tasks: readonly CopyableTask[],
  format: "markdown" | "plain"
): Promise<void> {
  const tasksWithContext = format === "markdown" ? await loadTaskCopyContext(tasks) : tasks;
  const text =
    format === "markdown" ? tasksAsMarkdown(tasksWithContext) : tasksAsPlainText(tasksWithContext);
  await navigator.clipboard.writeText(text);
}
