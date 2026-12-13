"use client";

import {
  CalendarClockIcon,
  CalendarDaysIcon,
  CalendarMinusIcon,
  CheckIcon,
  ClipboardCopyIcon,
  CopyIcon,
  CopyPlusIcon,
  ExternalLinkIcon,
  EllipsisIcon,
  FileTextIcon,
  FlagIcon,
  FolderInputIcon,
  ListChecksIcon,
  TagIcon
} from "lucide-react";
import { createContext, type ReactNode, useContext, useId, useState } from "react";

import { buttonVariants } from "./button";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from "./dropdown-menu";
import type { PopoverContentProps } from "./popover";
import { TaskDayPicker } from "./task-day-picker";
import type { TaskDayOption } from "./task-day-picker";
import { TaskListIcon, type TaskListColorToken, type TaskListIconName } from "./task-list-icon";
import { TASK_PRIORITY_OPTIONS, TaskPriorityIndicator } from "./task-property-controls";
import type { TaskPriority } from "./task-card";
import { cn } from "../lib/utils";

type TaskMenuAction = {
  disabled?: boolean;
  onSelect: () => void | Promise<void>;
};

type TaskGroupMenuAction = TaskMenuAction & {
  /**
   * Why grouping is unavailable, such as the connection it needs. While the item is disabled it
   * shows under the label and is the item's accessible description, since a disabled menu item
   * stays focusable.
   */
  disabledReason?: string;
};

function runTaskMenuAction(action: () => void | Promise<void>) {
  void Promise.resolve()
    .then(action)
    .catch(() => undefined);
}

type TaskPlanCalendarRequest = {
  anchor: PopoverContentProps["anchor"];
  disabled?: boolean;
  onSelect: (destination: string | null) => void | Promise<void>;
  options: readonly TaskDayOption[];
  returnFocus: HTMLElement | null;
};

const TaskPlanCalendarContext = createContext<((request: TaskPlanCalendarRequest) => void) | null>(
  null
);

function TaskPlanCalendarProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<TaskPlanCalendarRequest | null>(null);
  const [open, setOpen] = useState(false);

  return (
    <TaskPlanCalendarContext.Provider
      value={(nextRequest) => {
        setRequest(nextRequest);
        requestAnimationFrame(() => setOpen(true));
      }}
    >
      {children}
      {request ? (
        <TaskDayPicker
          options={request.options}
          onSelect={request.onSelect}
          open={open}
          onOpenChange={setOpen}
          anchor={request.anchor}
          finalFocus={() => {
            const returnFocus = request.returnFocus;
            return returnFocus?.isConnected ? returnFocus : false;
          }}
          showTrigger={false}
          showActionOptions={false}
          title="Choose a planned date"
          selectionErrorMessage="Task could not be planned. Try again."
          disabled={request.disabled}
        />
      ) : null}
    </TaskPlanCalendarContext.Provider>
  );
}

export type TaskActionsContextMenuContentProps = {
  taskTitle: string;
  selectionCount: number;
  allCompleted: boolean;
  mutationDisabled: boolean;
  duplicate: TaskMenuAction;
  group: TaskGroupMenuAction;
  onCopyForAssistant: () => void | Promise<void>;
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
  onCopyForAssistant,
  onOpenInCodex,
  onOpenDetails,
  onToggleCompletion,
  onCopy,
  children
}: TaskActionsContextMenuContentProps) {
  const groupReasonId = useId();
  const groupReason = group.disabled ? group.disabledReason : undefined;
  const count = Math.max(1, selectionCount);
  const multiple = count > 1;
  const label = multiple ? `${count} tasks selected` : taskTitle;

  return (
    <TaskPlanCalendarProvider>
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
            <ContextMenuItem icon={<ClipboardCopyIcon />} onClick={() => void onCopyForAssistant()}>
              Copy for assistant
            </ContextMenuItem>
            <ContextMenuItem icon={<ExternalLinkIcon />} onClick={() => void onOpenInCodex()}>
              Open in Codex
            </ContextMenuItem>
          </>
        ) : (
          <ContextMenuItem
            icon={<ListChecksIcon />}
            disabled={group.disabled}
            aria-describedby={groupReason ? groupReasonId : undefined}
            onClick={() => void group.onSelect()}
          >
            {groupReason ? (
              <span className="flex min-w-0 flex-col">
                <span>Group as checklist</span>
                {/* Hidden from the item's name; announced as its description instead. */}
                <span
                  id={groupReasonId}
                  aria-hidden="true"
                  className="text-xs text-muted-foreground"
                >
                  {groupReason}
                </span>
              </span>
            ) : (
              "Group as checklist"
            )}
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
    </TaskPlanCalendarProvider>
  );
}

export type TaskActionsDropdownMenuProps = {
  taskTitle: string;
  completed: boolean;
  mutationDisabled: boolean;
  duplicate: TaskMenuAction;
  onCopyForAssistant: () => void | Promise<void>;
  onOpenInCodex: () => void | Promise<void>;
  onOpenDetails: () => void;
  onToggleCompletion: () => void | Promise<void>;
  onCopy: (format: "markdown" | "plain") => void | Promise<void>;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  children: ReactNode;
};

export function TaskActionsDropdownMenu({
  taskTitle,
  completed,
  mutationDisabled,
  duplicate,
  onCopyForAssistant,
  onOpenInCodex,
  onOpenDetails,
  onToggleCompletion,
  onCopy,
  onOpenChange,
  className,
  children
}: TaskActionsDropdownMenuProps) {
  return (
    <TaskPlanCalendarProvider>
      <DropdownMenu onOpenChange={onOpenChange}>
        <DropdownMenuTrigger
          aria-label={`More actions for ${taskTitle}`}
          className={cn(buttonVariants({ variant: "ghost", size: "icon-sm" }), className)}
        >
          <EllipsisIcon aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          aria-label={`Actions for ${taskTitle}`}
          tabIndex={0}
          className="max-h-[var(--available-height)] w-[min(18rem,calc(100vw-1rem))] overscroll-contain overflow-y-auto"
        >
          <DropdownMenuLabel className="max-w-72 truncate">{taskTitle}</DropdownMenuLabel>
          <DropdownMenuItem icon={<FileTextIcon />} onClick={onOpenDetails}>
            Open details
          </DropdownMenuItem>
          <DropdownMenuItem
            icon={<CopyPlusIcon />}
            disabled={duplicate.disabled}
            onClick={() => runTaskMenuAction(duplicate.onSelect)}
          >
            Duplicate task
          </DropdownMenuItem>
          <DropdownMenuItem
            icon={<ClipboardCopyIcon />}
            onClick={() => runTaskMenuAction(onCopyForAssistant)}
          >
            Copy for assistant
          </DropdownMenuItem>
          <DropdownMenuItem
            icon={<ExternalLinkIcon />}
            onClick={() => runTaskMenuAction(onOpenInCodex)}
          >
            Open in Codex
          </DropdownMenuItem>
          <DropdownMenuItem
            icon={<CheckIcon />}
            disabled={mutationDisabled}
            onClick={() => runTaskMenuAction(onToggleCompletion)}
          >
            {completed ? "Reopen" : "Mark complete"}
          </DropdownMenuItem>
          <DropdownMenuItem
            icon={<CopyIcon />}
            onClick={() => runTaskMenuAction(() => onCopy("markdown"))}
          >
            Copy as Markdown
          </DropdownMenuItem>
          <DropdownMenuItem
            icon={<CopyIcon />}
            onClick={() => runTaskMenuAction(() => onCopy("plain"))}
          >
            Copy as plain text
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Properties</DropdownMenuLabel>
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </TaskPlanCalendarProvider>
  );
}

export type TaskContextMenuListOption = {
  id: string;
  name: string;
  icon?: TaskListIconName | null;
  colorToken?: TaskListColorToken | null;
  customIconUrl?: string | null;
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
            icon={
              <TaskListIcon
                icon={option.icon}
                colorToken={option.colorToken}
                customIconUrl={option.customIconUrl}
              />
            }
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
  const requestPlanCalendar = useContext(TaskPlanCalendarContext);

  return (
    <>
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
          {requestPlanCalendar ? (
            <>
              <ContextMenuSeparator />
              <ContextMenuItem
                icon={<CalendarDaysIcon />}
                disabled={disabled}
                onClick={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  const contextTrigger = document.querySelector<HTMLElement>(
                    '[data-slot="context-menu-trigger"][data-popup-open]'
                  );
                  requestPlanCalendar({
                    anchor: { getBoundingClientRect: () => rect },
                    disabled,
                    onSelect,
                    options,
                    returnFocus: contextTrigger
                  });
                }}
              >
                Choose a date…
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuSubContent>
      </ContextMenuSub>
    </>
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

export function TaskListDropdownMenuSubmenu({
  options,
  disabled,
  onSelect
}: {
  options: readonly TaskContextMenuListOption[];
  disabled?: boolean;
  onSelect: (listId: string | null) => void | Promise<void>;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger icon={<FolderInputIcon />} disabled={disabled}>
        List
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label="Assign List">
        <DropdownMenuItem
          icon={<TaskListIcon variant="none" />}
          disabled={disabled}
          onClick={() => runTaskMenuAction(() => onSelect(null))}
        >
          No list
        </DropdownMenuItem>
        {options.map((option) => (
          <DropdownMenuItem
            key={option.id}
            icon={
              <TaskListIcon
                icon={option.icon}
                colorToken={option.colorToken}
                customIconUrl={option.customIconUrl}
              />
            }
            disabled={disabled}
            onClick={() => runTaskMenuAction(() => onSelect(option.id))}
          >
            {option.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

export function TaskLabelDropdownMenuSubmenu({
  disabled,
  children
}: {
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger icon={<TagIcon />} disabled={disabled}>
        Label
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label="Change labels">{children}</DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

export function TaskPriorityDropdownMenuSubmenu({
  disabled,
  onSelect
}: {
  disabled?: boolean;
  onSelect: (priority: TaskPriority) => void | Promise<void>;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger icon={<FlagIcon />} disabled={disabled}>
        Priority
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label="Set priority">
        {TASK_PRIORITY_OPTIONS.map((option) => (
          <DropdownMenuItem
            key={option.value}
            icon={<TaskPriorityIndicator priority={option.value} decorative />}
            disabled={disabled}
            onClick={() => runTaskMenuAction(() => onSelect(option.value))}
          >
            {option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

export function TaskPlanDropdownMenuSubmenu({
  options,
  disabled,
  onSelect
}: {
  options: readonly TaskDayOption[];
  disabled?: boolean;
  onSelect: (destination: string | null) => void | Promise<void>;
}) {
  const requestPlanCalendar = useContext(TaskPlanCalendarContext);

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger icon={<CalendarDaysIcon />} disabled={disabled}>
        Plan
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label="Set planned date">
        {options.map((option) => (
          <DropdownMenuItem
            key={option.value ?? "none"}
            icon={option.value === null ? <CalendarMinusIcon /> : <CalendarDaysIcon />}
            disabled={disabled}
            onClick={() => runTaskMenuAction(() => onSelect(option.value))}
          >
            {option.label}
          </DropdownMenuItem>
        ))}
        {requestPlanCalendar ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              icon={<CalendarDaysIcon />}
              disabled={disabled}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                const dropdownTrigger = document.querySelector<HTMLElement>(
                  '[data-slot="dropdown-menu-trigger"][data-popup-open]'
                );
                requestPlanCalendar({
                  anchor: { getBoundingClientRect: () => rect },
                  disabled,
                  onSelect,
                  options,
                  returnFocus: dropdownTrigger
                });
              }}
            >
              Choose a date…
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

export function TaskDueDropdownMenuSubmenu({
  options,
  disabled,
  onSelect
}: {
  options: readonly TaskDayOption[];
  disabled?: boolean;
  onSelect: (dueDate: string | null) => void | Promise<void>;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger icon={<CalendarClockIcon />} disabled={disabled}>
        Due date
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent aria-label="Set due date">
        {options.map((option) => (
          <DropdownMenuItem
            key={option.value ?? "none"}
            icon={option.value === null ? <CalendarMinusIcon /> : <CalendarClockIcon />}
            disabled={disabled}
            onClick={() => runTaskMenuAction(() => onSelect(option.value))}
          >
            {option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
