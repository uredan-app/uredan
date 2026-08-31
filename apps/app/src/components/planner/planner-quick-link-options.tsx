"use client";

import { GitHubIcon, TaskListIcon, type QuickAddListOption } from "@uredan/ui";
import {
  CalendarDaysIcon,
  CheckCircleIcon,
  CircleAlertIcon,
  FlagIcon,
  InboxIcon,
  ListChecksIcon
} from "lucide-react";
import { useMemo, type ReactNode } from "react";

import type { PlannerQuickLinkId, PlannerQuickLinkSourceId } from "@/lib/planner-quick-links";

export type PlannerQuickLinkOption = {
  id: PlannerQuickLinkId;
  label: string;
  icon: ReactNode;
  group: "Smart views" | "Priorities" | "Lists" | "Sources";
};

export function isPlannerQuickLinkSourceId(id: PlannerQuickLinkId): id is PlannerQuickLinkSourceId {
  return id === "source:braindump" || id === "source:github";
}

export function usePlannerQuickLinkOptions(
  githubAvailable: boolean,
  lists: readonly QuickAddListOption[]
): PlannerQuickLinkOption[] {
  return useMemo(
    () => [
      { id: "smart:all", label: "All tasks", icon: <ListChecksIcon />, group: "Smart views" },
      { id: "smart:today", label: "Today", icon: <CalendarDaysIcon />, group: "Smart views" },
      { id: "smart:upcoming", label: "Upcoming", icon: <CalendarDaysIcon />, group: "Smart views" },
      { id: "smart:important", label: "Important", icon: <FlagIcon />, group: "Smart views" },
      { id: "smart:overdue", label: "Overdue", icon: <CircleAlertIcon />, group: "Smart views" },
      {
        id: "smart:completed",
        label: "Completed",
        icon: <CheckCircleIcon />,
        group: "Smart views"
      },
      { id: "priority:high", label: "High priority", icon: <FlagIcon />, group: "Priorities" },
      {
        id: "priority:medium",
        label: "Medium priority",
        icon: <FlagIcon />,
        group: "Priorities"
      },
      { id: "priority:low", label: "Low priority", icon: <FlagIcon />, group: "Priorities" },
      ...lists.map((list) => ({
        id: `list:${list.id}` as PlannerQuickLinkId,
        label: list.name,
        icon: (
          <TaskListIcon
            colorToken={list.colorToken}
            customIconUrl={list.customIconUrl}
            icon={list.icon}
          />
        ),
        group: "Lists" as const
      })),
      { id: "source:braindump", label: "Braindump", icon: <InboxIcon />, group: "Sources" },
      ...(githubAvailable
        ? [
            {
              id: "source:github" as const,
              label: "GitHub",
              icon: <GitHubIcon />,
              group: "Sources" as const
            }
          ]
        : [])
    ],
    [githubAvailable, lists]
  );
}
