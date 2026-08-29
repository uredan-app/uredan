"use client";

import {
  setPlannerQuickLinkIds,
  setPlannerQuickLinksVisible,
  usePlannerQuickLinkIds,
  usePlannerQuickLinksVisible,
  type PlannerQuickLinkId,
  type PlannerQuickLinkSourceId,
  type PlannerQuickLinkTaskFilterId
} from "@/lib/planner-quick-links";
import {
  Button,
  GitHubIcon,
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  TaskListIcon,
  cn,
  type QuickAddListOption
} from "@uredan/ui";
import {
  CalendarDaysIcon,
  CheckCircle2Icon,
  CheckIcon,
  CircleAlertIcon,
  FlagIcon,
  InboxIcon,
  ListChecksIcon,
  PlusIcon,
  SparklesIcon,
  XIcon
} from "lucide-react";
import type { ReactNode } from "react";

type QuickLinkOption = {
  id: PlannerQuickLinkId;
  label: string;
  icon: ReactNode;
};

const smartViewOptions: readonly QuickLinkOption[] = [
  { id: "smart:all", label: "All tasks", icon: <ListChecksIcon /> },
  { id: "smart:today", label: "Today", icon: <CalendarDaysIcon /> },
  { id: "smart:upcoming", label: "Upcoming", icon: <CalendarDaysIcon /> },
  { id: "smart:important", label: "Important", icon: <FlagIcon /> },
  { id: "smart:overdue", label: "Overdue", icon: <CircleAlertIcon /> },
  { id: "smart:completed", label: "Completed", icon: <CheckCircle2Icon /> }
];

const priorityOptions: readonly QuickLinkOption[] = [
  { id: "priority:high", label: "High priority", icon: <FlagIcon /> },
  { id: "priority:medium", label: "Medium priority", icon: <FlagIcon /> },
  { id: "priority:low", label: "Low priority", icon: <FlagIcon /> }
];

function listOption(list: QuickAddListOption): QuickLinkOption {
  return {
    id: `list:${list.id}`,
    label: list.name,
    icon: (
      <TaskListIcon
        icon={list.icon}
        colorToken={list.colorToken}
        customIconUrl={list.customIconUrl}
      />
    )
  };
}

function sourceOptions(githubAvailable: boolean): readonly QuickLinkOption[] {
  return [
    { id: "source:braindump", label: "Braindump", icon: <InboxIcon /> },
    ...(githubAvailable
      ? [{ id: "source:github" as const, label: "GitHub", icon: <GitHubIcon /> }]
      : [])
  ];
}

function isSourceId(id: PlannerQuickLinkId): id is PlannerQuickLinkSourceId {
  return id === "source:braindump" || id === "source:github";
}

function ConfigurationGroup({
  label,
  options,
  selectedIds,
  onToggle
}: {
  label: string;
  options: readonly QuickLinkOption[];
  selectedIds: ReadonlySet<PlannerQuickLinkId>;
  onToggle: (id: PlannerQuickLinkId) => void;
}) {
  if (options.length === 0) return null;
  return (
    <section aria-label={label} className="space-y-1">
      <h3 className="px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </h3>
      <div className="grid gap-0.5">
        {options.map((option) => {
          const selected = selectedIds.has(option.id);
          return (
            <Button
              key={option.id}
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={selected}
              className="w-full justify-start gap-2 px-2 font-normal"
              onClick={() => onToggle(option.id)}
            >
              <span className="grid size-4 shrink-0 place-items-center [&_svg]:size-4">
                {option.icon}
              </span>
              <span className="min-w-0 flex-1 truncate text-left">{option.label}</span>
              {selected ? <CheckIcon className="size-4" aria-hidden="true" /> : null}
            </Button>
          );
        })}
      </div>
    </section>
  );
}

export type PlannerQuickLinksSidebarProps = {
  activeFilter: PlannerQuickLinkTaskFilterId | null;
  activeSource: PlannerQuickLinkSourceId | null;
  githubAvailable: boolean;
  lists: readonly QuickAddListOption[];
  onFilterChange: (filter: PlannerQuickLinkTaskFilterId | null) => void;
  onOpenSource: (source: PlannerQuickLinkSourceId) => void;
};

export function PlannerQuickLinksSidebar({
  activeFilter,
  activeSource,
  githubAvailable,
  lists,
  onFilterChange,
  onOpenSource
}: PlannerQuickLinksSidebarProps) {
  const visible = usePlannerQuickLinksVisible();
  const selectedIds = usePlannerQuickLinkIds();
  if (!visible) return null;

  const listOptions = lists.map(listOption);
  const sources = sourceOptions(githubAvailable);
  const availableOptions = [...smartViewOptions, ...priorityOptions, ...listOptions, ...sources];
  const optionsById = new Map(availableOptions.map((option) => [option.id, option]));
  const configuredOptions = selectedIds.flatMap((id) => {
    const option = optionsById.get(id);
    return option ? [option] : [];
  });
  const selectedIdSet = new Set(selectedIds);

  function toggleConfiguredItem(id: PlannerQuickLinkId) {
    if (selectedIdSet.has(id)) {
      setPlannerQuickLinkIds(selectedIds.filter((candidate) => candidate !== id));
      if (activeFilter === id) onFilterChange(null);
    } else {
      setPlannerQuickLinkIds([...selectedIds, id]);
    }
  }

  function activate(option: QuickLinkOption) {
    if (isSourceId(option.id)) {
      onOpenSource(option.id);
      return;
    }
    onFilterChange(option.id === "smart:all" || activeFilter === option.id ? null : option.id);
  }

  return (
    <Sidebar
      aria-label="Planner quick links"
      data-planner-quick-links-sidebar
      className="group/quick-links hidden h-full w-52 shrink-0 flex-col bg-background/72 md:flex"
    >
      <SidebarContent className="min-h-0 flex-1">
        <SidebarGroup className="min-h-0">
          <SidebarGroupLabel>
            <SparklesIcon className="mr-2 size-3.5" aria-hidden="true" />
            Quick links
          </SidebarGroupLabel>
          <SidebarMenu>
            {configuredOptions.map((option) => {
              const source = isSourceId(option.id);
              const active = source
                ? activeSource === option.id
                : option.id === "smart:all"
                  ? activeFilter === null
                  : activeFilter === option.id;
              return (
                <SidebarMenuItem key={option.id}>
                  <SidebarMenuButton
                    type="button"
                    isActive={active}
                    aria-pressed={source ? undefined : active}
                    aria-expanded={source ? active : undefined}
                    aria-controls={
                      option.id === "source:braindump"
                        ? "planner-desktop-braindump-content"
                        : option.id === "source:github"
                          ? "planner-available-work-content"
                          : undefined
                    }
                    data-planner-quick-link={option.id}
                    onClick={() => activate(option)}
                  >
                    {option.icon}
                    <span>{option.label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
            <SidebarMenuItem
              data-planner-quick-links-add-item
              className={cn(
                "pointer-events-none opacity-0 transition-opacity motion-reduce:transition-none",
                "group-hover/quick-links:pointer-events-auto group-hover/quick-links:opacity-100",
                "group-focus-within/quick-links:pointer-events-auto group-focus-within/quick-links:opacity-100"
              )}
            >
              <Popover>
                <PopoverTrigger
                  className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                  aria-label="Add or remove Planner quick links"
                  data-planner-quick-links-add
                >
                  <PlusIcon className="size-4" aria-hidden="true" />
                  <span>Add quick link</span>
                </PopoverTrigger>
                <PopoverContent
                  side="right"
                  align="end"
                  sideOffset={8}
                  className="max-h-[min(34rem,calc(100dvh-2rem))] w-80 overflow-y-auto p-3"
                >
                  <PopoverHeader>
                    <PopoverTitle>Configure quick links</PopoverTitle>
                    <PopoverDescription>
                      Choose the views, filters, and sources shown in this Planner sidebar.
                    </PopoverDescription>
                  </PopoverHeader>
                  <div className="space-y-4">
                    <ConfigurationGroup
                      label="Smart views"
                      options={smartViewOptions}
                      selectedIds={selectedIdSet}
                      onToggle={toggleConfiguredItem}
                    />
                    <ConfigurationGroup
                      label="Priority filters"
                      options={priorityOptions}
                      selectedIds={selectedIdSet}
                      onToggle={toggleConfiguredItem}
                    />
                    <ConfigurationGroup
                      label="List filters"
                      options={listOptions}
                      selectedIds={selectedIdSet}
                      onToggle={toggleConfiguredItem}
                    />
                    <ConfigurationGroup
                      label="Sources"
                      options={sources}
                      selectedIds={selectedIdSet}
                      onToggle={toggleConfiguredItem}
                    />
                  </div>
                </PopoverContent>
              </Popover>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <div className="mt-auto border-t border-border/70 pt-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-full justify-start text-muted-foreground"
          onClick={() => {
            onFilterChange(null);
            setPlannerQuickLinksVisible(false);
          }}
        >
          <XIcon aria-hidden="true" />
          Dismiss quick links
        </Button>
      </div>
    </Sidebar>
  );
}
