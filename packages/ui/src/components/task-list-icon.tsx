import {
  BookOpenIcon,
  BriefcaseIcon,
  DumbbellIcon,
  HeartPulseIcon,
  HouseIcon,
  InboxIcon,
  ListIcon,
  ListXIcon,
  PlaneIcon,
  ShoppingCartIcon,
  type LucideIcon
} from "lucide-react";

import { cn } from "../lib/utils";

export const taskListIconNames = [
  "briefcase",
  "home",
  "shopping-cart",
  "heart-pulse",
  "book-open",
  "dumbbell",
  "plane"
] as const;

export type TaskListIconName = (typeof taskListIconNames)[number];

export const taskListIconOptions: ReadonlyArray<{
  value: TaskListIconName | null;
  label: string;
}> = [
  { value: null, label: "List" },
  { value: "briefcase", label: "Work" },
  { value: "home", label: "Home" },
  { value: "shopping-cart", label: "Shopping" },
  { value: "heart-pulse", label: "Health" },
  { value: "book-open", label: "Learning" },
  { value: "dumbbell", label: "Fitness" },
  { value: "plane", label: "Travel" }
];

const iconByName: Record<TaskListIconName, LucideIcon> = {
  briefcase: BriefcaseIcon,
  home: HouseIcon,
  "shopping-cart": ShoppingCartIcon,
  "heart-pulse": HeartPulseIcon,
  "book-open": BookOpenIcon,
  dumbbell: DumbbellIcon,
  plane: PlaneIcon
};

export type TaskListIconProps = {
  icon?: TaskListIconName | null;
  variant?: "list" | "braindump" | "none";
  className?: string;
};

export function TaskListIcon({ icon = null, variant = "list", className }: TaskListIconProps) {
  const Icon =
    variant === "braindump"
      ? InboxIcon
      : variant === "none"
        ? ListXIcon
        : icon
          ? iconByName[icon]
          : ListIcon;

  return (
    <Icon
      aria-hidden="true"
      data-task-list-icon={variant === "list" ? (icon ?? "default") : variant}
      className={cn("size-4 shrink-0", className)}
    />
  );
}
