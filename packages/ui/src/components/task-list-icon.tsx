"use client";

import {
  BabyIcon,
  BookOpenIcon,
  BriefcaseIcon,
  Building2Icon,
  CalendarDaysIcon,
  CameraIcon,
  CarIcon,
  Code2Icon,
  CoffeeIcon,
  DumbbellIcon,
  Gamepad2Icon,
  HeartPulseIcon,
  HouseIcon,
  InboxIcon,
  LaptopIcon,
  LeafIcon,
  ListIcon,
  ListXIcon,
  MusicIcon,
  PaletteIcon,
  PawPrintIcon,
  PlaneIcon,
  ShoppingCartIcon,
  StarIcon,
  UsersIcon,
  UtensilsIcon,
  WalletCardsIcon,
  WrenchIcon,
  type LucideIcon
} from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "../lib/utils";
import { TASK_LABEL_COLOR_CLASS_NAMES, type TaskLabelColorToken } from "./task-label-picker";

export const taskListIconNames = [
  "briefcase",
  "home",
  "shopping-cart",
  "heart-pulse",
  "book-open",
  "dumbbell",
  "plane",
  "calendar-days",
  "laptop",
  "code-2",
  "palette",
  "music",
  "camera",
  "gamepad-2",
  "car",
  "utensils",
  "coffee",
  "baby",
  "paw-print",
  "leaf",
  "wrench",
  "building-2",
  "wallet-cards",
  "users",
  "star"
] as const;

export type TaskListIconName = (typeof taskListIconNames)[number];
export type TaskListColorToken = TaskLabelColorToken;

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
  { value: "plane", label: "Travel" },
  { value: "calendar-days", label: "Calendar" },
  { value: "laptop", label: "Computer" },
  { value: "code-2", label: "Development" },
  { value: "palette", label: "Creative" },
  { value: "music", label: "Music" },
  { value: "camera", label: "Photography" },
  { value: "gamepad-2", label: "Games" },
  { value: "car", label: "Car" },
  { value: "utensils", label: "Food" },
  { value: "coffee", label: "Coffee" },
  { value: "baby", label: "Family" },
  { value: "paw-print", label: "Pets" },
  { value: "leaf", label: "Garden" },
  { value: "wrench", label: "Maintenance" },
  { value: "building-2", label: "Business" },
  { value: "wallet-cards", label: "Finance" },
  { value: "users", label: "People" },
  { value: "star", label: "Favorites" }
];

const iconByName: Record<TaskListIconName, LucideIcon> = {
  briefcase: BriefcaseIcon,
  home: HouseIcon,
  "shopping-cart": ShoppingCartIcon,
  "heart-pulse": HeartPulseIcon,
  "book-open": BookOpenIcon,
  dumbbell: DumbbellIcon,
  plane: PlaneIcon,
  "calendar-days": CalendarDaysIcon,
  laptop: LaptopIcon,
  "code-2": Code2Icon,
  palette: PaletteIcon,
  music: MusicIcon,
  camera: CameraIcon,
  "gamepad-2": Gamepad2Icon,
  car: CarIcon,
  utensils: UtensilsIcon,
  coffee: CoffeeIcon,
  baby: BabyIcon,
  "paw-print": PawPrintIcon,
  leaf: LeafIcon,
  wrench: WrenchIcon,
  "building-2": Building2Icon,
  "wallet-cards": WalletCardsIcon,
  users: UsersIcon,
  star: StarIcon
};

export type TaskListIconProps = {
  icon?: TaskListIconName | null;
  colorToken?: TaskListColorToken | null;
  variant?: "list" | "braindump" | "none";
  customIconUrl?: string | null;
  className?: string;
};

export function TaskListIcon({
  icon = null,
  colorToken = null,
  variant = "list",
  customIconUrl = null,
  className
}: TaskListIconProps) {
  const [customIconAvailable, setCustomIconAvailable] = useState(Boolean(customIconUrl));
  useEffect(() => setCustomIconAvailable(Boolean(customIconUrl)), [customIconUrl]);
  if (variant === "list" && customIconUrl && customIconAvailable) {
    return (
      <img
        src={customIconUrl}
        alt=""
        aria-hidden="true"
        data-task-list-icon="custom"
        className={cn("size-4 shrink-0 rounded-sm object-cover", className)}
        onError={() => setCustomIconAvailable(false)}
      />
    );
  }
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
      data-task-list-color={variant === "list" ? (colorToken ?? "stone") : undefined}
      className={cn(
        "size-4 shrink-0",
        variant === "list" && TASK_LABEL_COLOR_CLASS_NAMES[colorToken ?? "stone"],
        className
      )}
    />
  );
}
