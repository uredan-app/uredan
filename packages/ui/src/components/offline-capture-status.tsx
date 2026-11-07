"use client";

import {
  AlertTriangleIcon,
  CloudOffIcon,
  CloudUploadIcon,
  CopyIcon,
  RefreshCwIcon,
  Trash2Icon
} from "lucide-react";

import { cn } from "../lib/utils";
import { Button, buttonVariants } from "./button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger
} from "./popover";

export type OfflineCaptureStatusItem = {
  id: string;
  title: string;
  createdAt: string;
  status: "waiting" | "syncing" | "needs_attention";
};

export type OfflineCaptureStatusProps = {
  items: OfflineCaptureStatusItem[];
  online: boolean;
  onRetry?: (id: string) => void;
  onCopy?: (title: string) => void;
  onDelete?: (id: string) => void;
  className?: string;
};

function itemStatus(status: OfflineCaptureStatusItem["status"]): string {
  if (status === "syncing") return "Syncing";
  if (status === "needs_attention") return "Needs attention";
  return "Waiting";
}

function OfflineCaptureStatus({
  items,
  online,
  onRetry,
  onCopy,
  onDelete,
  className
}: OfflineCaptureStatusProps) {
  const attentionCount = items.filter((item) => item.status === "needs_attention").length;
  if (items.length === 0 || (online && attentionCount === 0)) return null;

  return (
    <Popover>
      <PopoverTrigger
        className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5", className)}
        aria-label={`${online ? "Sync" : "Offline"} status, ${items.length} ${
          items.length === 1 ? "capture" : "captures"
        } waiting, ${online ? "Sync" : "Offline"} · ${items.length} waiting`}
      >
        {attentionCount > 0 ? (
          <AlertTriangleIcon aria-hidden="true" />
        ) : online ? (
          <CloudUploadIcon aria-hidden="true" />
        ) : (
          <CloudOffIcon aria-hidden="true" />
        )}
        {online ? "Sync" : "Offline"} · {items.length} waiting
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(24rem,calc(100vw-1rem))] p-3">
        <PopoverHeader>
          <PopoverTitle>Device-local captures</PopoverTitle>
          <PopoverDescription>
            These titles are stored only in this browser until Uredan confirms a server task.
          </PopoverDescription>
        </PopoverHeader>
        <ul className="grid max-h-72 gap-2 overflow-y-auto" aria-label="Pending offline captures">
          {items.map((item) => (
            <li key={item.id} className="rounded-lg border border-border p-2.5">
              <p className="truncate text-sm font-medium">{item.title}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {itemStatus(item.status)} ·{" "}
                {new Date(item.createdAt).toLocaleString(undefined, {
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit"
                })}
              </p>
              <div className="mt-2 flex flex-wrap justify-end gap-1">
                {item.status === "needs_attention" && onRetry ? (
                  <Button type="button" variant="ghost" size="xs" onClick={() => onRetry(item.id)}>
                    <RefreshCwIcon />
                    Retry
                  </Button>
                ) : null}
                {onCopy ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => onCopy(item.title)}
                  >
                    <CopyIcon />
                    Copy
                  </Button>
                ) : null}
                {onDelete ? (
                  <Button type="button" variant="ghost" size="xs" onClick={() => onDelete(item.id)}>
                    <Trash2Icon />
                    Delete
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs leading-5 text-muted-foreground" role="status">
          {online
            ? attentionCount > 0
              ? `${attentionCount} ${
                  attentionCount === 1 ? "capture needs" : "captures need"
                } your attention.`
              : "Waiting captures sync oldest first."
            : "Reconnect to sync. Clearing site data can remove these titles."}
        </p>
      </PopoverContent>
    </Popover>
  );
}

export { OfflineCaptureStatus };
