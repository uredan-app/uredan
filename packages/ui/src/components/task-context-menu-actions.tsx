"use client";

import {
  CalendarClockIcon,
  CalendarDaysIcon,
  CalendarMinusIcon,
  CheckIcon,
  CopyIcon,
  CopyPlusIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FlagIcon,
  FolderInputIcon,
  ListChecksIcon,
  TagIcon
} from "lucide-react";
import type { ReactNode } from "react";

import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from "./context-menu";
import type { TaskDayOption } from "./task-day-picker";
import { TaskListIcon, type TaskListColorToken, type TaskListIconName } from "./task-list-icon";
import { TASK_PRIORITY_OPTIONS, TaskPriorityIndicator } from "./task-property-controls";
import type { TaskPriority } from "./task-card";

type TaskMenuAction = {
  disabled?: boolean;
  onSelect: () => void | Promise<void>;
};

export type TaskActionsContextMenuContentProps = {
  taskTitle: string;
  selectionCount: number;
  allCompleted: boolean;
  mutationDisabled: boolean;
  duplicate: TaskMenuAction;
  group: TaskMenuAction;
  onOpenInCodex: () => void | Promise<void>;
  onOpenDetails: () => void;
  onToggleCompletion: () => void | Promise<void>;
  onCopy: (format: "markdown" | "plain") => void | Promise<void>;
  children: ReactNode;
};

export function TaskActionsContextMenuContent({
  taskTitle,
  selectionCount,
  allCompleted,
  mutationDisabled,
  duplicate,
  group,
  onOpenInCodex,
  onOpenDetails,
  onToggleCompletion,
  onCopy,
  children
}: TaskActionsContextMenuContentProps) {
  const count = Math.max(1, selectionCount);
  const multiple = count > 1;
  const label = multiple ? `${count} tasks selected` : taskTitle;

  return (
    <ContextMenuContent aria-label={`Actions for ${label}`}>
      <ContextMenuLabel className="max-w-72 truncate">{label}</ContextMenuLabel>
      {!multiple ? (
        <>
          <ContextMenuItem icon={<FileTextIcon />} onClick={onOpenDetails}>
            Open details
          </ContextMenuItem>
          <ContextMenuItem
            icon={<CopyPlusIcon />}
            disabled={duplicate.disabled}
            onClick={() => void duplicate.onSelect()}
          >
            Duplicate task
            <ContextMenuShortcut keys={["shift", "D"]} />
          </ContextMenuItem>
          <ContextMenuItem icon={<ExternalLinkIcon />} onClick={() => void onOpenInCodex()}>
            Open in Codex
          </ContextMenuItem>
        </>
      ) : (
        <ContextMenuItem
          icon={<ListChecksIcon />}
          disabled={group.disabled}
          onClick={() => void group.onSelect()}
        >
          Group as checklist
        </ContextMenuItem>
      )}
      <ContextMenuItem
        icon={<CheckIcon />}
        disabled={mutationDisabled}
        onClick={() => void onToggleCompletion()}
      >
        {allCompleted ? "Reopen" : "Mark complete"}
        <ContextMenuShortcut keys={["E"]} />
      </ContextMenuItem>
      <ContextMenuItem icon={<CopyIcon />} onClick={() => void onCopy("markdown")}>
        Copy as Markdown
        <ContextMenuShortcut keys={["mod", "C"]} />
      </ContextMenuItem>
      <ContextMenuItem icon={<CopyIcon />} onClick={() => void onCopy("plain")}>
        Copy as plain text
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuLabel>Properties</ContextMenuLabel>
      {children}
    </ContextMenuContent>
  );
}

export type TaskContextMenuListOption = {
  id: string;
  name: string;
  icon?: TaskListIconName | null;
  colorToken?: TaskListColorToken | null;
};

export function TaskListContextMenuSubmenu({
  options,
  disabled,
  onSelect
}: {
  options: readonly TaskContextMenuListOption[];
  disabled?: boolean;
  onSelect: (listId: string | null) => void | Promise<void>;
}) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger icon={<FolderInputIcon />} disabled={disabled}>
        List
      </ContextMenuSubTrigger>
      <ContextMenuSubContent aria-label="Assign List">
        <ContextMenuItem
          icon={<TaskListIcon variant="none" />}
          disabled={disabled}
          onClick={() => void onSelect(null)}
        >
          No list
        </ContextMenuItem>
        {options.map((option) => (
          <ContextMenuItem
            key={option.id}
            icon={<TaskListIcon icon={option.icon} colorToken={option.colorToken} />}
            disabled={disabled}
            onClick={() => void onSelect(option.id)}
          >
            {option.name}
          </ContextMenuItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

export function TaskLabelContextMenuSubmenu({
  disabled,
  children
}: {
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger icon={<TagIcon />} disabled={disabled}>
        Label
      </ContextMenuSubTrigger>
      <ContextMenuSubContent aria-label="Change labels">{children}</ContextMenuSubContent>
    </ContextMenuSub>
  );
}

export function TaskPriorityContextMenuSubmenu({
  disabled,
  onSelect
}: {
  disabled?: boolean;
  onSelect: (priority: TaskPriority) => void | Promise<void>;
}) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger icon={<FlagIcon />} disabled={disabled}>
        Priority
      </ContextMenuSubTrigger>
      <ContextMenuSubContent aria-label="Set priority">
        {TASK_PRIORITY_OPTIONS.map((option) => (
          <ContextMenuItem
            key={option.value}
            icon={<TaskPriorityIndicator priority={option.value} decorative />}
            disabled={disabled}
            onClick={() => void onSelect(option.value)}
          >
            {option.label}
          </ContextMenuItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

export function TaskPlanContextMenuSubmenu({
  options,
  disabled,
  onSelect
}: {
  options: readonly TaskDayOption[];
  disabled?: boolean;
  onSelect: (destination: string | null) => void | Promise<void>;
}) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger icon={<CalendarDaysIcon />} disabled={disabled}>
        Plan
      </ContextMenuSubTrigger>
      <ContextMenuSubContent aria-label="Set planned date">
        {options.map((option) => (
          <ContextMenuItem
            key={option.value ?? "none"}
            icon={option.value === null ? <CalendarMinusIcon /> : <CalendarDaysIcon />}
            disabled={disabled}
            onClick={() => void onSelect(option.value)}
          >
            {option.label}
            {option.label === "Tomorrow" ? <ContextMenuShortcut keys={["T"]} /> : null}
            {option.label === "Next week’s backlog" ? <ContextMenuShortcut keys={["B"]} /> : null}
          </ContextMenuItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

export function TaskDueContextMenuSubmenu({
  options,
  disabled,
  onSelect
}: {
  options: readonly TaskDayOption[];
  disabled?: boolean;
  onSelect: (dueDate: string | null) => void | Promise<void>;
}) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger icon={<CalendarClockIcon />} disabled={disabled}>
        Due date
      </ContextMenuSubTrigger>
      <ContextMenuSubContent aria-label="Set due date">
        {options.map((option) => (
          <ContextMenuItem
            key={option.value ?? "none"}
            icon={option.value === null ? <CalendarMinusIcon /> : <CalendarClockIcon />}
            disabled={disabled}
            onClick={() => void onSelect(option.value)}
          >
            {option.label}
          </ContextMenuItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}
