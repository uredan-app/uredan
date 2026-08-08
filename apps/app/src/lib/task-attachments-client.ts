"use client";

import { upload } from "@vercel/blob/client";
import type { TaskAttachmentDraft } from "@uredan/ui";

export const MAX_TASK_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export type ClientTaskAttachment = {
  id: string;
  taskId: string;
  taskTitle: string;
  taskCompleted: boolean;
  taskTrashed: boolean;
  filename: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
  contentUrl: string;
};

export type ClientTaskAttachmentItem = ClientTaskAttachment & {
  state: "saved" | "uploading";
  previewUrl: string | null;
};

export type TaskAttachmentBatchResult = {
  attachments: ClientTaskAttachment[];
  failures: Array<{ draft: TaskAttachmentDraft; error: Error }>;
};

function sanitizeFilename(value: string): string {
  const withoutControls = Array.from(value.normalize("NFKC"), (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 31 || codePoint === 127 ? "-" : character;
  }).join("");
  return (
    withoutControls
      .replace(/[/\\]+/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 240) || "attachment"
  );
}

export function savedTaskAttachmentItem(
  attachment: ClientTaskAttachment
): ClientTaskAttachmentItem {
  return { ...attachment, state: "saved", previewUrl: null };
}

export function pendingTaskAttachmentItem(
  task: Pick<ClientTaskAttachment, "taskId" | "taskTitle" | "taskCompleted" | "taskTrashed">,
  draft: TaskAttachmentDraft,
  previewUrl: string | null,
  createdAt = new Date().toISOString()
): ClientTaskAttachmentItem {
  const remoteHost =
    draft.kind === "image_url" ? new URL(draft.url).hostname.replace(/^www\./, "") : null;
  return {
    id: draft.id,
    ...task,
    filename: draft.kind === "file" ? sanitizeFilename(draft.file.name) : remoteHost || "Image",
    contentType:
      draft.kind === "file" ? draft.file.type || "application/octet-stream" : "image/remote",
    sizeBytes: draft.kind === "file" ? draft.file.size : 0,
    createdAt,
    contentUrl: "",
    state: "uploading",
    previewUrl
  };
}

export function reconcilePendingTaskAttachments(
  current: readonly ClientTaskAttachmentItem[],
  draftIds: readonly string[],
  saved: readonly ClientTaskAttachment[]
): ClientTaskAttachmentItem[] {
  const attemptedIds = new Set(draftIds);
  const savedById = new Map(saved.map((attachment) => [attachment.id, attachment]));
  return current.flatMap((attachment) => {
    if (!attemptedIds.has(attachment.id) || attachment.state !== "uploading") {
      return [attachment];
    }
    const authoritative = savedById.get(attachment.id);
    return authoritative ? [savedTaskAttachmentItem(authoritative)] : [];
  });
}

export function restoreTaskAttachment(
  current: readonly ClientTaskAttachmentItem[],
  attachment: ClientTaskAttachmentItem,
  index: number
): ClientTaskAttachmentItem[] {
  if (current.some(({ id }) => id === attachment.id)) return [...current];
  const next = [...current];
  next.splice(Math.max(0, Math.min(index, next.length)), 0, attachment);
  return next;
}

async function readAttachmentResponse(response: Response): Promise<ClientTaskAttachment> {
  const payload = (await response.json().catch(() => null)) as {
    attachment?: ClientTaskAttachment;
    error?: string;
  } | null;
  if (!response.ok || !payload?.attachment) {
    throw new Error(payload?.error ?? "The attachment could not be saved.");
  }
  return payload.attachment;
}

async function attachDraft(
  ownerId: string,
  taskId: string,
  draft: TaskAttachmentDraft
): Promise<ClientTaskAttachment> {
  if (draft.kind === "image_url") {
    return readAttachmentResponse(
      await fetch("/api/task-attachments", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          attachmentId: draft.id,
          taskId,
          source: { kind: "image_url", url: draft.url }
        })
      })
    );
  }

  if (draft.file.size < 1 || draft.file.size > MAX_TASK_ATTACHMENT_BYTES) {
    throw new Error("Each attachment must be smaller than 25 MB.");
  }
  const filename = sanitizeFilename(draft.file.name);
  const contentType = draft.file.type || "application/octet-stream";
  const pathname = `task-attachments/${ownerId}/${taskId}/${draft.id}/${filename}`;
  const blob = await upload(pathname, draft.file, {
    access: "private",
    handleUploadUrl: "/api/task-attachments/upload",
    contentType,
    multipart: draft.file.size >= 5 * 1024 * 1024,
    clientPayload: JSON.stringify({
      taskId,
      attachmentId: draft.id,
      filename,
      contentType,
      sizeBytes: draft.file.size
    })
  });
  return readAttachmentResponse(
    await fetch("/api/task-attachments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        attachmentId: draft.id,
        taskId,
        source: {
          kind: "uploaded_file",
          pathname: blob.pathname,
          filename,
          contentType,
          sizeBytes: draft.file.size
        }
      })
    })
  );
}

export async function attachDraftsToTask(
  ownerId: string,
  taskId: string,
  drafts: readonly TaskAttachmentDraft[]
): Promise<TaskAttachmentBatchResult> {
  const attachments: ClientTaskAttachment[] = [];
  const failures: TaskAttachmentBatchResult["failures"] = [];
  for (const draft of drafts) {
    try {
      attachments.push(await attachDraft(ownerId, taskId, draft));
    } catch (error) {
      failures.push({
        draft,
        error: error instanceof Error ? error : new Error("The attachment could not be saved.")
      });
    }
  }
  return { attachments, failures };
}
