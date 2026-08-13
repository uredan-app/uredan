"use client";

import { FileIcon, ImageIcon, XIcon } from "lucide-react";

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

export function draftsFromDataTransfer(
  dataTransfer: Pick<DataTransfer, "files" | "getData"> & Partial<Pick<DataTransfer, "items">>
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

  const uri = dataTransfer
    .getData("text/uri-list")
    .split(/\r?\n/)
    .find((line) => line && !line.startsWith("#"));
  const draft = draftForImageUrl(uri ?? dataTransfer.getData("text/plain"));
  return draft ? [draft] : [];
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
  onRemove
}: {
  drafts: readonly TaskAttachmentDraft[];
  disabled?: boolean;
  onRemove: (id: string) => void;
}) {
  if (drafts.length === 0) return null;

  return (
    <ul
      aria-label="Files to attach"
      className="grid gap-1 border-t border-border px-1 py-2 sm:grid-cols-2"
    >
      {drafts.map((draft) => {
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
        return (
          <li
            key={draft.id}
            className="flex min-w-0 items-center gap-2 rounded-md bg-muted/70 p-1.5 text-xs"
          >
            {draft.kind === "file" && draft.previewUrl ? (
              <img src={draft.previewUrl} alt="" className="size-8 shrink-0 rounded object-cover" />
            ) : image ? (
              <ImageIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            ) : (
              <FileIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1 truncate" title={label}>
              {label}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={disabled}
              aria-label={`Remove ${label}`}
              onClick={() => onRemove(draft.id)}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
