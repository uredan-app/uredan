"use client";

import {
  ArrowDownIcon,
  ArrowUpDownIcon,
  ArrowUpIcon,
  ChevronsDownIcon,
  ChevronsUpIcon,
  FlagTriangleRightIcon,
  ListIcon,
  LoaderCircleIcon
} from "lucide-react";
import { useState } from "react";

import { cn } from "../lib/utils";
import { buttonVariants } from "./button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from "./dropdown-menu";

export const DAY_TASK_SORT_OPTIONS = [
  { value: "priority", label: "Priority", icon: FlagTriangleRightIcon },
  { value: "shortest", label: "Shortest", icon: ChevronsDownIcon },
  { value: "longest", label: "Longest", icon: ChevronsUpIcon },
  { value: "newest", label: "Newest", icon: ArrowDownIcon },
  { value: "oldest", label: "Oldest", icon: ArrowUpIcon },
  { value: "list", label: "List", icon: ListIcon }
] as const;

export type DayTaskSortOption = (typeof DAY_TASK_SORT_OPTIONS)[number]["value"];

export type DayTaskSortMenuProps = {
  dateLabel: string;
  onSort: (option: DayTaskSortOption) => void | Promise<void>;
  variant?: "header" | "mobile";
  disabled?: boolean;
  busy?: boolean;
  listSortAvailable?: boolean;
  iconOnly?: boolean;
  className?: string;
};

function DayTaskSortMenu({
  dateLabel,
  onSort,
  variant = "header",
  disabled = false,
  busy = false,
  listSortAvailable = true,
  iconOnly = false,
  className
}: DayTaskSortMenuProps) {
  const [open, setOpen] = useState(false);
  const accessibleLabel = busy ? `Sorting tasks for ${dateLabel}` : `Sort tasks for ${dateLabel}`;
  const mobile = variant === "mobile";

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(nextOpen) => {
        if (!busy) {
          setOpen(nextOpen);
        }
      }}
    >
      <DropdownMenuTrigger
        data-day-task-sort-trigger
        aria-label={accessibleLabel}
        aria-disabled={busy || undefined}
        title={mobile || iconOnly ? accessibleLabel : undefined}
        disabled={disabled}
        className={cn(
          buttonVariants({
            variant: mobile ? "secondary" : "ghost",
            size: mobile ? "icon" : iconOnly ? "icon-sm" : "sm"
          }),
          mobile
            ? "size-10 rounded-full border border-border shadow-md"
            : iconOnly
              ? "size-8"
              : "h-8 gap-1.5 px-2 text-xs",
          className
        )}
      >
        {busy ? (
          <LoaderCircleIcon
            className="size-3.5 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : (
          <ArrowUpDownIcon className="size-3.5" aria-hidden="true" />
        )}
        {mobile || iconOnly ? null : <span>{busy ? "Sorting" : "Sort"}</span>}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        side={mobile ? "top" : "bottom"}
        aria-label={`Sort tasks for ${dateLabel}`}
      >
        <DropdownMenuLabel>Sort flexible tasks</DropdownMenuLabel>
        {DAY_TASK_SORT_OPTIONS.map((option) => {
          const OptionIcon = option.icon;
          return (
            <DropdownMenuItem
              key={option.value}
              disabled={option.value === "list" && !listSortAvailable}
              title={
                option.value === "list" && !listSortAvailable
                  ? "List order is unavailable"
                  : undefined
              }
              onClick={() => void onSort(option.value)}
            >
              <OptionIcon aria-hidden="true" />
              {option.label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export { DayTaskSortMenu };
