"use client";

import { CircleAlertIcon, CloudCheckIcon, CloudUploadIcon, LoaderCircleIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { TASK_ATTACHMENT_SAVED_ON_DEVICE_MESSAGE } from "./task-attachment-drafts";

/**
 * How an attachment that has not reached the server yet appears, by its ADR 0056 local state:
 *
 * - `pending`: the file is kept on this device and uploads when the connection returns;
 * - `uploading`: the device is online and the file is on its way;
 * - `uploaded`: the file is uploaded and adding it to the task is queued;
 * - `needs-attention`: the server refused it, and Review explains why.
 *
 * Saved (`synced`) attachments show no state, and a queued removal hides the attachment. Healthy
 * online uploads stay quiet: no progress bar.
 */
export type TaskAttachmentSyncState = "pending" | "uploading" | "uploaded" | "needs-attention";

const STATE_LABELS: Record<TaskAttachmentSyncState, string> = {
  pending: TASK_ATTACHMENT_SAVED_ON_DEVICE_MESSAGE,
  uploading: "Uploading",
  uploaded: "Finishing upload",
  "needs-attention": "Needs review"
};

const STATE_ICONS = {
  pending: CloudUploadIcon,
  uploading: LoaderCircleIcon,
  uploaded: CloudCheckIcon,
  "needs-attention": CircleAlertIcon
} satisfies Record<TaskAttachmentSyncState, unknown>;

export function taskAttachmentSyncStateLabel(state: TaskAttachmentSyncState): string {
  return STATE_LABELS[state];
}

export function TaskAttachmentState({
  state,
  className
}: {
  state: TaskAttachmentSyncState;
  className?: string;
}) {
  const Icon = STATE_ICONS[state];
  return (
    <span
      data-slot="task-attachment-state"
      data-state={state}
      className={cn(
        "inline-flex min-w-0 shrink-0 items-center gap-1 text-xs",
        state === "needs-attention" ? "text-warning-foreground" : "text-muted-foreground",
        className
      )}
    >
      <Icon
        className={cn(
          "size-3.5 shrink-0",
          state === "uploading" && "animate-spin motion-reduce:animate-none"
        )}
        aria-hidden="true"
      />
      <span className="truncate">{STATE_LABELS[state]}</span>
    </span>
  );
}
