"use client";

import { CircleAlertIcon, CloudUploadIcon, LoaderCircleIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { TASK_ATTACHMENT_SAVED_ON_DEVICE_MESSAGE } from "./task-attachment-drafts";

/**
 * How an attachment that has not reached the server yet appears (ADR 0056):
 *
 * - `waiting`: the file is kept on this device and uploads when the connection returns;
 * - `uploading`: the device is online and the file is on its way;
 * - `needs-attention`: the server refused it, and Review explains why.
 *
 * Saved attachments show no state. Healthy online uploads stay quiet: no progress bar.
 */
export type TaskAttachmentSyncState = "waiting" | "uploading" | "needs-attention";

const STATE_LABELS: Record<TaskAttachmentSyncState, string> = {
  waiting: TASK_ATTACHMENT_SAVED_ON_DEVICE_MESSAGE,
  uploading: "Uploading",
  "needs-attention": "Needs review"
};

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
  const Icon =
    state === "uploading"
      ? LoaderCircleIcon
      : state === "needs-attention"
        ? CircleAlertIcon
        : CloudUploadIcon;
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
