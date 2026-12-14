"use client";

import { FileIcon, ImageIcon, XIcon } from "lucide-react";
import { useId, useRef } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";

export type TaskAttachmentDraft =
  | {
      id: string;
      kind: "file";
      file: File;
      previewUrl: string | null;
    }
  | {
      id: string;
      kind: "image_url";
      url: string;
    };

function createDraftId(): string {
  return globalThis.crypto.randomUUID();
}

export function draftsForFiles(files: readonly File[]): TaskAttachmentDraft[] {
  return files.map((file) => ({
    id: createDraftId(),
    kind: "file" as const,
    file,
    previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : null
  }));
}

export function exactHttpsUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" && url.username === "" && url.password === ""
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

export function draftForImageUrl(value: string): TaskAttachmentDraft | null {
  const url = exactHttpsUrl(value);
  return url ? { id: createDraftId(), kind: "image_url", url } : null;
}

type AttachmentDataTransfer = Pick<DataTransfer, "files" | "getData"> &
  Partial<Pick<DataTransfer, "items">>;

/** The one exact HTTPS URL a drag or drop carries, or null. */
export function imageUrlFromDataTransfer(dataTransfer: AttachmentDataTransfer): string | null {
  const uri = dataTransfer
    .getData("text/uri-list")
    .split(/\r?\n/)
    .find((line) => line && !line.startsWith("#"));
  return exactHttpsUrl(uri ?? dataTransfer.getData("text/plain"));
}

/**
 * Staged drafts for dropped or pasted data. With `imageUrls: false`, used while files are kept
 * on the device until they upload (ADR 0056), an image URL is not staged: the server must fetch
 * and check it at paste time, so it stays ordinary text.
 */
export function draftsFromDataTransfer(
  dataTransfer: AttachmentDataTransfer,
  options: { imageUrls?: boolean } = {}
): TaskAttachmentDraft[] {
  const directFiles = Array.from(dataTransfer.files);
  const files =
    directFiles.length > 0
      ? directFiles
      : Array.from(dataTransfer.items ?? []).flatMap((item) => {
          const file = item.kind === "file" ? item.getAsFile() : null;
          return file ? [file] : [];
        });
  if (files.length > 0) return draftsForFiles(files);
  if (options.imageUrls === false) return [];

  const url = imageUrlFromDataTransfer(dataTransfer);
  return url ? [{ id: createDraftId(), kind: "image_url", url }] : [];
}

/** The field-scoped refusal of a file the device has no room to keep until it uploads. */
export const TASK_ATTACHMENT_DEVICE_STORAGE_MESSAGE =
  "Not enough space on this device to keep this file until it uploads";

/** Shown when an image URL stays text because the device is offline. */
export const TASK_ATTACHMENT_IMAGE_URL_OFFLINE_MESSAGE = "Images from links are added when online.";

/** The secondary text of a file that is kept on the device until it uploads. */
export const TASK_ATTACHMENT_SAVED_ON_DEVICE_MESSAGE = "Uploads when online";

/**
 * The secondary text of an image-URL draft while offline. The server fetches the image when the
 * task is added, so it is never queued for later (ADR 0056); the draft waits for a connection.
 */
export const TASK_ATTACHMENT_IMAGE_URL_NEEDS_CONNECTION_MESSAGE = "Needs a connection";

/** The refusal on an image-URL draft when an offline task is added with it. */
export const TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE =
  "Reconnect to add this image, or remove it";

/** Whether text still holds an exact HTTPS URL, such as an image link pasted as text. */
export function containsHttpsUrl(text: string): boolean {
  return text.split(/\s+/).some((part) => exactHttpsUrl(part) !== null);
}

/**
 * The refusals of image-URL drafts for a task added offline (ADR 0056): an image URL is fetched
 * by the server when the task is added and is never queued for a later fetch.
 */
export function imageUrlDraftErrors(
  drafts: readonly TaskAttachmentDraft[]
): Record<string, string> {
  return Object.fromEntries(
    drafts
      .filter(({ kind }) => kind === "image_url")
      .map(({ id }) => [id, TASK_ATTACHMENT_IMAGE_URL_RECONNECT_MESSAGE])
  );
}

/**
 * A submit failure scoped to staged files, such as a file over the device's pending-file budget
 * (ADR 0056). A composer keeps the task text and every staged file, and shows the message on
 * each named file instead of its submit error.
 */
export class TaskAttachmentDraftError extends Error {
  readonly attachmentIds: readonly string[];

  constructor(message: string, attachmentIds: readonly string[]) {
    super(message);
    this.name = "TaskAttachmentDraftError";
    this.attachmentIds = [...attachmentIds];
  }
}

export function isTaskAttachmentDraftError(error: unknown): error is TaskAttachmentDraftError {
  return (
    error instanceof TaskAttachmentDraftError ||
    (error instanceof Error &&
      error.name === "TaskAttachmentDraftError" &&
      Array.isArray((error as { attachmentIds?: unknown }).attachmentIds))
  );
}

/** The per-file messages of a draft error, limited to drafts that are still staged. */
export function taskAttachmentDraftErrors(
  error: TaskAttachmentDraftError,
  drafts: readonly TaskAttachmentDraft[]
): Record<string, string> {
  const staged = new Set(drafts.map(({ id }) => id));
  return Object.fromEntries(
    error.attachmentIds.filter((id) => staged.has(id)).map((id) => [id, error.message])
  );
}

/**
 * The alert for a refused submit the composer cannot restore, because the user has already
 * started the next task: it names the task that was not added and, for a refused file, why.
 */
export function taskNotAddedMessage(title: string, error: unknown): string {
  const reason = isTaskAttachmentDraftError(error)
    ? error.message.replace(/\.?$/, ".")
    : "Try adding it again.";
  return `“${title}” was not added. ${reason}`;
}

export function releaseAttachmentDraft(draft: TaskAttachmentDraft): void {
  if (draft.kind === "file" && draft.previewUrl) URL.revokeObjectURL(draft.previewUrl);
}

export function appendAttachmentDrafts(
  current: readonly TaskAttachmentDraft[],
  next: readonly TaskAttachmentDraft[],
  limit = 20
): TaskAttachmentDraft[] {
  const available = Math.max(0, limit - current.length);
  for (const draft of next.slice(available)) releaseAttachmentDraft(draft);
  return [...current, ...next.slice(0, available)];
}

export function TaskAttachmentDraftList({
  drafts,
  disabled,
  savedOnDevice = false,
  errors,
  onRemove,
  focusAfterLastChip
}: {
  drafts: readonly TaskAttachmentDraft[];
  disabled?: boolean;
  /**
   * The device is offline and files are kept on it until they upload (ADR 0056): each file says
   * so, and each image-URL draft says it needs a connection.
   */
  savedOnDevice?: boolean;
  /** Field-scoped messages by draft ID, such as a file the device has no room for. */
  errors?: Readonly<Record<string, string>>;
  onRemove: (id: string) => void;
  /**
   * Moves focus when a removed chip has no chip after it, such as to the attach button. Removing
   * any other chip moves focus to the next chip's Remove button, so focus never falls to the page.
   */
  focusAfterLastChip?: () => void;
}) {
  const detailIdPrefix = useId();
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  if (drafts.length === 0) return null;

  function remove(index: number, id: string) {
    const next = drafts[index + 1];
    const nextButton = next ? removeButtons.current.get(next.id) : undefined;
    if (nextButton) nextButton.focus();
    else focusAfterLastChip?.();
    onRemove(id);
  }

  // Columns follow the composer's own width, not the viewport, so a narrow day column keeps one
  // readable chip per row.
  return (
    <div className="@container border-t border-border">
      <ul aria-label="Files to attach" className="grid gap-1 px-1 py-2 @sm:grid-cols-2">
        {drafts.map((draft, index) => {
          const label =
            draft.kind === "file"
              ? draft.file.name
              : (() => {
                  try {
                    return new URL(draft.url).hostname;
                  } catch {
                    return "Pasted image";
                  }
                })();
          const image = draft.kind === "image_url" || draft.file.type.startsWith("image/");
          const error = errors?.[draft.id];
          const detail =
            error ??
            (!savedOnDevice
              ? null
              : draft.kind === "image_url"
                ? TASK_ATTACHMENT_IMAGE_URL_NEEDS_CONNECTION_MESSAGE
                : TASK_ATTACHMENT_SAVED_ON_DEVICE_MESSAGE);
          const detailId = `${detailIdPrefix}-detail-${draft.id}`;
          return (
            <li
              key={draft.id}
              data-invalid={error ? true : undefined}
              className={cn(
                "flex min-w-0 items-center gap-2 rounded-md bg-muted/70 p-1.5 text-xs",
                error && "bg-error-surface ring-1 ring-error-border"
              )}
            >
              {draft.kind === "file" && draft.previewUrl ? (
                <img
                  src={draft.previewUrl}
                  alt=""
                  className="size-8 shrink-0 rounded object-cover"
                />
              ) : image ? (
                <ImageIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              ) : (
                <FileIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              )}
              {detail ? (
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate" title={label}>
                    {label}
                  </span>
                  {/* The reason wraps: touch has no hover tooltip to read a clipped one. */}
                  <span
                    id={detailId}
                    className={cn(
                      "text-[0.6875rem] leading-4 [overflow-wrap:anywhere]",
                      error ? "text-error-foreground" : "text-muted-foreground"
                    )}
                  >
                    {detail}
                  </span>
                </span>
              ) : (
                <span className="min-w-0 flex-1 truncate" title={label}>
                  {label}
                </span>
              )}
              <Button
                ref={(button: HTMLButtonElement | null) => {
                  if (button) removeButtons.current.set(draft.id, button);
                  else removeButtons.current.delete(draft.id);
                }}
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={disabled}
                aria-label={`Remove ${label}`}
                aria-describedby={detail ? detailId : undefined}
                onClick={() => remove(index, draft.id)}
              >
                <XIcon aria-hidden="true" />
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
