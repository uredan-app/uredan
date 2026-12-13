"use client";

import { CheckIcon, ChevronDownIcon, CircleDotIcon, CircleIcon } from "lucide-react";
import { useId, useState } from "react";

import { cn } from "../lib/utils";
import { buttonVariants } from "./button";
import {
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from "./context-menu";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from "./dropdown-menu";
import { InlineError } from "./inline-error";
import { Popover, PopoverContent, PopoverDescription, PopoverTrigger } from "./popover";
import { TASK_LABEL_COLOR_CLASS_NAMES, type TaskLabelColorToken } from "./task-label-picker";

export type TaskStatusCategory = "not_started" | "in_progress" | "complete";

export type TaskStatusOption = {
  id: string;
  name: string;
  colorToken: TaskLabelColorToken;
  category: TaskStatusCategory;
  isDefault: boolean;
  position: number;
};

const categoryLabels: Record<TaskStatusCategory, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  complete: "Complete"
};
const statusCategories = ["not_started", "in_progress", "complete"] as const;

function TaskStatusIndicator({
  colorToken,
  className
}: {
  colorToken: TaskLabelColorToken;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-status-color={colorToken}
      className={cn(
        "size-2.5 shrink-0 rounded-full bg-current ring-2 ring-current/15",
        TASK_LABEL_COLOR_CLASS_NAMES[colorToken],
        className
      )}
    />
  );
}

export type TaskStatusPickerProps = {
  taskTitle: string;
  value: TaskStatusOption | null;
  options: readonly TaskStatusOption[];
  onSelect: (status: TaskStatusOption) => void | Promise<void>;
  loading?: boolean;
  pending?: boolean;
  readOnly?: boolean;
  offline?: boolean;
  error?: string | null;
  trigger?: "compact" | "field";
  className?: string;
};

export type TaskStatusContextMenuProps = {
  value: TaskStatusOption | null;
  options: readonly TaskStatusOption[];
  onSelect: (status: TaskStatusOption) => void | Promise<void>;
  disabled?: boolean;
};

function TaskStatusContextMenu({
  value,
  options,
  onSelect,
  disabled = false
}: TaskStatusContextMenuProps) {
  const unavailable = disabled || options.length === 0;

  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger icon={<CircleDotIcon />} disabled={unavailable}>
        Status
      </ContextMenuSubTrigger>
      <ContextMenuSubContent aria-label="Status">
        {statusCategories.map((category) => {
          const statuses = options.filter((option) => option.category === category);
          if (statuses.length === 0) return null;
          return (
            <div key={category} role="group" aria-label={categoryLabels[category]}>
              <ContextMenuLabel>{categoryLabels[category]}</ContextMenuLabel>
              {statuses.map((status) => (
                <ContextMenuItem
                  key={status.id}
                  icon={
                    <CircleIcon
                      className={cn(
                        "fill-current stroke-current",
                        TASK_LABEL_COLOR_CLASS_NAMES[status.colorToken]
                      )}
                    />
                  }
                  disabled={unavailable}
                  aria-current={status.id === value?.id ? "true" : undefined}
                  onClick={() => {
                    void Promise.resolve(onSelect(status)).catch(() => undefined);
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{status.name}</span>
                  {status.id === value?.id ? (
                    <CheckIcon
                      aria-hidden="true"
                      data-task-status-current
                      className="ml-auto size-4 shrink-0"
                    />
                  ) : null}
                </ContextMenuItem>
              ))}
            </div>
          );
        })}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

function TaskStatusDropdownMenu({
  value,
  options,
  onSelect,
  disabled = false
}: TaskStatusContextMenuProps) {
  const unavailable = disabled || options.length === 0;

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger icon={<CircleDotIcon />} disabled={unavailable}>
        Status
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label="Status">
        {statusCategories.map((category) => {
          const statuses = options.filter((option) => option.category === category);
          if (statuses.length === 0) return null;
          return (
            <div key={category} role="group" aria-label={categoryLabels[category]}>
              <DropdownMenuLabel>{categoryLabels[category]}</DropdownMenuLabel>
              {statuses.map((status) => (
                <DropdownMenuItem
                  key={status.id}
                  icon={
                    <CircleIcon
                      className={cn(
                        "fill-current stroke-current",
                        TASK_LABEL_COLOR_CLASS_NAMES[status.colorToken]
                      )}
                    />
                  }
                  disabled={unavailable}
                  aria-current={status.id === value?.id ? "true" : undefined}
                  onClick={() => {
                    void Promise.resolve(onSelect(status)).catch(() => undefined);
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{status.name}</span>
                  {status.id === value?.id ? (
                    <CheckIcon
                      aria-hidden="true"
                      data-task-status-current
                      className="ml-auto size-4 shrink-0"
                    />
                  ) : null}
                </DropdownMenuItem>
              ))}
            </div>
          );
        })}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function TaskStatusPicker({
  taskTitle,
  value,
  options,
  onSelect,
  loading = false,
  pending = false,
  readOnly = false,
  offline = false,
  error,
  trigger = "compact",
  className
}: TaskStatusPickerProps) {
  const [open, setOpen] = useState(false);
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const offlineReasonId = useId();
  // Offline keeps the trigger available, so its reason can be read and the popover can show it;
  // only the choices are disabled.
  const disabled = loading || pending || actionPending || readOnly;
  const choicesDisabled = disabled || offline;
  const label = loading ? "Loading status…" : (value?.name ?? "Add status");
  const showLabel = trigger === "field" || value !== null || loading;

  async function selectStatus(status: TaskStatusOption) {
    if (choicesDisabled || status.id === value?.id) {
      setOpen(false);
      return;
    }
    setActionPending(true);
    setActionError(null);
    setOpen(false);
    try {
      await onSelect(status);
    } catch {
      setActionError("Status could not be changed. Try again.");
      setOpen(true);
    } finally {
      setActionPending(false);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (actionPending && nextOpen) return;
        setOpen(nextOpen);
        if (!nextOpen) setActionError(null);
      }}
    >
      <PopoverTrigger
        disabled={disabled}
        aria-label={`Status for ${taskTitle}: ${label}`}
        aria-describedby={offline && !disabled ? offlineReasonId : undefined}
        data-task-status-trigger
        className={cn(
          buttonVariants({
            variant: trigger === "field" ? "outline" : "ghost",
            size: trigger === "compact" && !showLabel ? "icon-sm" : "sm"
          }),
          trigger === "field"
            ? "w-full min-w-0 justify-between px-3 font-normal"
            : showLabel
              ? "uredan-task-card-expandable-action min-w-0 gap-1.5 px-2 text-muted-foreground"
              : "uredan-task-card-expandable-action min-w-11 gap-1 px-0 text-muted-foreground sm:min-w-8",
          className
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {value ? (
            <TaskStatusIndicator colorToken={value.colorToken} />
          ) : (
            <CircleDotIcon aria-hidden="true" className="size-3.5 shrink-0" />
          )}
          {showLabel ? (
            <span className="uredan-task-card-action-text truncate text-[0.6875rem]">{label}</span>
          ) : (
            <span className="uredan-task-card-action-text hidden text-[0.6875rem]">{label}</span>
          )}
        </span>
        {trigger === "field" ? (
          <ChevronDownIcon aria-hidden="true" className="size-4 text-muted-foreground" />
        ) : null}
      </PopoverTrigger>
      {offline && !disabled ? (
        <span id={offlineReasonId} className="sr-only">
          Connect to the internet to change status.
        </span>
      ) : null}
      <PopoverContent
        align="start"
        aria-label={`Choose status for ${taskTitle}`}
        className="w-[min(18rem,calc(100vw-2rem))] p-2"
      >
        <div className="px-2 pb-2 pt-1">
          <p className="text-sm font-semibold">Status</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Complete statuses finish the task.</p>
        </div>
        {statusCategories.map((category) => {
          const statuses = options.filter((option) => option.category === category);
          if (statuses.length === 0) return null;
          return (
            <section key={category} aria-label={categoryLabels[category]} className="mb-1">
              <p className="px-2 py-1 text-[0.6875rem] font-medium uppercase tracking-wide text-muted-foreground">
                {categoryLabels[category]}
              </p>
              {statuses.map((status) => (
                <button
                  key={status.id}
                  type="button"
                  disabled={choicesDisabled}
                  aria-pressed={status.id === value?.id}
                  className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 motion-reduce:transition-none md:min-h-8"
                  onClick={() => void selectStatus(status)}
                >
                  <TaskStatusIndicator colorToken={status.colorToken} />
                  <span className="min-w-0 flex-1 truncate">{status.name}</span>
                  {status.id === value?.id ? (
                    <CheckIcon aria-hidden="true" className="size-4 shrink-0" />
                  ) : null}
                </button>
              ))}
            </section>
          );
        })}
        {offline ? (
          // The popover's description, so opening it announces why no choice is available.
          <PopoverDescription className="px-2 py-1">
            Connect to the internet to change status.
          </PopoverDescription>
        ) : null}
        {(actionError ?? error) ? <InlineError>{actionError ?? error}</InlineError> : null}
      </PopoverContent>
    </Popover>
  );
}

export { TaskStatusContextMenu, TaskStatusDropdownMenu, TaskStatusIndicator, TaskStatusPicker };
