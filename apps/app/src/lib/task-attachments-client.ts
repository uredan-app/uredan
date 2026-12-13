"use client";

import { upload } from "@vercel/blob/client";
import type { TaskAttachmentDraft } from "@uredan/ui";

export const MAX_TASK_ATTACHMENT_BYTES = 25 * 1024 * 1024;
/** ADR 0024: a task holds at most 20 attachments, as the server's add enforces. */
export const MAX_TASK_ATTACHMENTS = 20;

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
  /**
   * `saved` is the server's; `uploading` is an online add in flight; `queued` is a file saved on
   * this device until it uploads (ADR 0056), which has no `contentUrl` yet; `stored` is the
   * server's file as this device stores it, listed offline, whose content needs a connection.
   */
  state: "saved" | "uploading" | "queued" | "stored";
  previewUrl: string | null;
};

/**
 * The task's version before an attachment write and the version the write left it at. They
 * differ only when the write changed the task's preview image. Module-private: a caller gets
 * a `TaskVersionAdoption` instead, so it cannot adopt a version without `adoptedTaskVersion`'s
 * check that each write started from the version it holds.
 */
type TaskAttachmentVersionReport = {
  previousTaskVersion: number;
  taskVersion: number;
};

/**
 * The version to adopt after attachment writes, given the version the caller holds, or null to
 * keep its own. It applies `adoptedTaskVersion` to the writes' reports.
 */
export type TaskVersionAdoption = (heldVersion: number | null | undefined) => number | null;

export type TaskAttachmentBatchResult = {
  attachments: ClientTaskAttachment[];
  failures: Array<{ draft: TaskAttachmentDraft; error: Error }>;
  /** Adopts the successful adds' versions, in the order they ran; see `TaskVersionAdoption`. */
  adoptTaskVersion: TaskVersionAdoption;
};

function versionAdoption(reports: readonly TaskAttachmentVersionReport[]): TaskVersionAdoption {
  return (heldVersion) => adoptedTaskVersion(heldVersion, reports);
}

/**
 * The version a client adopts from attachment writes it made, or null to keep its own. It
 * follows the reports only while each one starts from the version the client holds. A report
 * that starts elsewhere means another edit came between, which the client has not seen: it
 * keeps the version it can account for and lets the next pull bring the rest, so a command
 * that pins the version, such as an issue review, still refuses to act on stale content.
 */
function adoptedTaskVersion(
  heldVersion: number | null | undefined,
  reports: readonly TaskAttachmentVersionReport[]
): number | null {
  if (heldVersion === null || heldVersion === undefined) return null;
  let version = heldVersion;
  for (const report of reports) {
    if (report.previousTaskVersion !== version) break;
    version = report.taskVersion;
  }
  return version === heldVersion ? null : version;
}

/** The attachment a task card shows: its oldest image, as the server chooses it. */
export function taskAttachmentPreview(
  attachments: readonly ClientTaskAttachmentItem[]
): ClientTaskAttachmentItem | null {
  let preview: ClientTaskAttachmentItem | null = null;
  for (const attachment of attachments) {
    if (attachment.state !== "saved" || !/^image\//i.test(attachment.contentType)) continue;
    // Oldest first, then the lower ID, as `listPreviewsForTasks` orders them.
    const order = preview ? Date.parse(attachment.createdAt) - Date.parse(preview.createdAt) : -1;
    if (order < 0 || (order === 0 && attachment.id < preview!.id)) preview = attachment;
  }
  return preview;
}

function reportedTaskVersions(
  payload: { previousTaskVersion?: unknown; taskVersion?: unknown } | null
): TaskAttachmentVersionReport | null {
  const isVersion = (value: unknown): value is number =>
    typeof value === "number" && Number.isInteger(value) && value >= 0;
  const previousTaskVersion = payload?.previousTaskVersion;
  const taskVersion = payload?.taskVersion;
  return isVersion(previousTaskVersion) && isVersion(taskVersion)
    ? { previousTaskVersion, taskVersion }
    : null;
}

/**
 * The Blob storage path the token route expects for one attachment. The online upload and the
 * offline transfer (ADR 0056) both build it here, so the route's path check accepts either.
 */
export function taskAttachmentUploadPathname(input: {
  ownerId: string;
  taskId: string;
  attachmentId: string;
  filename: string;
}): string {
  return `task-attachments/${input.ownerId}/${input.taskId}/${input.attachmentId}/${sanitizeTaskAttachmentFilename(input.filename)}`;
}

/** The file name an attachment keeps: no control characters or slashes, at most 240 characters. */
export function sanitizeTaskAttachmentFilename(value: string): string {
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

/** A file the server has, as this device stores it, for task details offline (ADR 0056). */
export function storedTaskAttachmentItem(
  task: Pick<ClientTaskAttachment, "taskId" | "taskTitle" | "taskCompleted" | "taskTrashed">,
  file: Pick<ClientTaskAttachment, "id" | "filename" | "contentType" | "sizeBytes" | "createdAt">
): ClientTaskAttachmentItem {
  return {
    ...task,
    ...file,
    contentUrl: `/api/task-attachments/${encodeURIComponent(file.id)}/content`,
    state: "stored",
    previewUrl: null
  };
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
    filename:
      draft.kind === "file"
        ? sanitizeTaskAttachmentFilename(draft.file.name)
        : remoteHost || "Image",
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

type SavedTaskAttachment = {
  attachment: ClientTaskAttachment;
  versions: TaskAttachmentVersionReport | null;
};

async function readAttachmentResponse(response: Response): Promise<SavedTaskAttachment> {
  const payload = (await response.json().catch(() => null)) as {
    attachment?: ClientTaskAttachment;
    previousTaskVersion?: unknown;
    taskVersion?: unknown;
    error?: string;
  } | null;
  if (!response.ok || !payload?.attachment) {
    throw new Error(payload?.error ?? "The attachment could not be saved.");
  }
  return { attachment: payload.attachment, versions: reportedTaskVersions(payload) };
}

/**
 * Removes one saved attachment; resolves with the adoption of the version it left. Removing the
 * task's preview image bumps it. A response without both versions adopts nothing.
 */
export async function removeTaskAttachment(attachmentId: string): Promise<TaskVersionAdoption> {
  const response = await fetch(`/api/task-attachments/${encodeURIComponent(attachmentId)}`, {
    method: "DELETE"
  });
  const payload = (await response.json().catch(() => null)) as {
    previousTaskVersion?: unknown;
    taskVersion?: unknown;
    error?: string;
  } | null;
  if (!response.ok) {
    throw new Error(payload?.error ?? "The attachment could not be removed.");
  }
  const report = reportedTaskVersions(payload);
  return versionAdoption(report ? [report] : []);
}

async function attachDraft(
  ownerId: string,
  taskId: string,
  draft: TaskAttachmentDraft
): Promise<SavedTaskAttachment> {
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
  const filename = sanitizeTaskAttachmentFilename(draft.file.name);
  const contentType = draft.file.type || "application/octet-stream";
  const pathname = taskAttachmentUploadPathname({
    ownerId,
    taskId,
    attachmentId: draft.id,
    filename
  });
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
  const taskVersions: TaskAttachmentVersionReport[] = [];
  for (const draft of drafts) {
    try {
      const saved = await attachDraft(ownerId, taskId, draft);
      attachments.push(saved.attachment);
      if (saved.versions) taskVersions.push(saved.versions);
    } catch (error) {
      failures.push({
        draft,
        error: error instanceof Error ? error : new Error("The attachment could not be saved.")
      });
    }
  }
  return { attachments, failures, adoptTaskVersion: versionAdoption(taskVersions) };
}
