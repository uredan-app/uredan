"use client";

import { KeyboardSensor, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom";
import { SortableKeyboardPlugin } from "@dnd-kit/dom/sortable";
import {
  DragDropProvider,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent
} from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CalendarDaysIcon,
  CheckIcon,
  MinusIcon,
  PlusIcon,
  XIcon
} from "lucide-react";
import { useMemo, useState } from "react";

import {
  Button,
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
  type QuickAddListOption
} from "@uredan/ui";

import {
  DEFAULT_PLANNER_QUICK_LINK_ITEMS,
  type PlannerQuickLinkId,
  type PlannerQuickLinkItem,
  type PlannerQuickLinkSourceId,
  type PlannerQuickLinkTaskFilterId
} from "@/lib/planner-quick-links";
import {
  isPlannerQuickLinkSourceId,
  usePlannerQuickLinkOptions,
  type PlannerQuickLinkOption
} from "./planner-quick-link-options";

type PlannerQuickLinksSidebarProps = {
  activeFilter: PlannerQuickLinkTaskFilterId | null;
  activeSource: PlannerQuickLinkSourceId | null;
  canConfigure: boolean;
  configuredItems: PlannerQuickLinkItem[];
  githubAvailable: boolean;
  lists: readonly QuickAddListOption[];
  onDismiss: () => Promise<boolean>;
  onFilterChange: (filter: PlannerQuickLinkTaskFilterId | null, displayEmptyDays?: boolean) => void;
  onItemsChange: (items: PlannerQuickLinkItem[]) => Promise<boolean>;
  onOpenSource: (source: PlannerQuickLinkSourceId) => void;
};

function getItemLabel(
  id: PlannerQuickLinkId,
  optionsById: Map<PlannerQuickLinkId, PlannerQuickLinkOption>
) {
  return optionsById.get(id)?.label ?? id;
}

function ConfiguredQuickLink({
  active,
  canConfigure,
  index,
  item,
  onActivate,
  onMove,
  onRemove,
  onUpdate,
  option,
  total
}: {
  active: boolean;
  canConfigure: boolean;
  index: number;
  item: PlannerQuickLinkItem;
  onActivate: () => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
  onUpdate: (
    patch: Partial<Pick<PlannerQuickLinkItem, "displayEmptyDays" | "dividerAbove">>
  ) => void;
  option: PlannerQuickLinkOption;
  total: number;
}) {
  const { handleRef, isDragging, ref } = useSortable({
    id: item.id,
    index,
    group: "planner-quick-links",
    type: "planner-quick-link",
    accept: "planner-quick-link",
    disabled: !canConfigure || total < 2,
    plugins: [SortableKeyboardPlugin]
  });
  const isSource = isPlannerQuickLinkSourceId(item.id);

  return (
    <SidebarMenuItem
      ref={ref}
      className={cn("flex w-10 flex-col items-center", isDragging && "opacity-45")}
      data-planner-quick-link-item={item.id}
    >
      {item.dividerAbove ? (
        <span
          aria-hidden="true"
          className="mb-1 block h-px w-6 bg-border"
          data-planner-quick-link-divider="true"
        />
      ) : null}
      <Tooltip>
        <TooltipTrigger render={<span className="inline-flex" />}>
          <ContextMenu>
            <ContextMenuTrigger
              render={
                <SidebarMenuButton
                  ref={handleRef}
                  aria-controls={
                    item.id === "source:braindump"
                      ? "planner-desktop-braindump-content"
                      : item.id === "source:github"
                        ? "planner-available-work-content"
                        : undefined
                  }
                  aria-current={active ? "true" : undefined}
                  aria-details="planner-quick-links-instructions"
                  aria-expanded={isSource ? active : undefined}
                  aria-label={option.label}
                  className="size-8 min-h-0 w-8 cursor-grab touch-none justify-center gap-0 p-0 active:cursor-grabbing"
                  data-planner-quick-link={item.id}
                  isActive={active}
                  onClick={onActivate}
                />
              }
            >
              <span
                aria-hidden="true"
                className="grid size-4 shrink-0 place-items-center [&_svg]:size-4"
              >
                {option.icon}
              </span>
            </ContextMenuTrigger>
            <ContextMenuContent side="right" sideOffset={6}>
              <ContextMenuLabel>{option.label}</ContextMenuLabel>
              {!isSource ? (
                <>
                  <ContextMenuLabel>Planner</ContextMenuLabel>
                  <ContextMenuCheckboxItem
                    checked={item.displayEmptyDays}
                    disabled={!canConfigure}
                    icon={<CalendarDaysIcon aria-hidden="true" />}
                    onCheckedChange={(checked) => onUpdate({ displayEmptyDays: checked === true })}
                  >
                    Display empty days
                  </ContextMenuCheckboxItem>
                  <ContextMenuSeparator />
                </>
              ) : null}
              <ContextMenuCheckboxItem
                checked={item.dividerAbove}
                disabled={!canConfigure}
                icon={<MinusIcon aria-hidden="true" />}
                onCheckedChange={(checked) => onUpdate({ dividerAbove: checked === true })}
              >
                Add divider above
              </ContextMenuCheckboxItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                disabled={!canConfigure || index === 0}
                icon={<ArrowUpIcon aria-hidden="true" />}
                onClick={() => onMove(-1)}
              >
                Move up
              </ContextMenuItem>
              <ContextMenuItem
                disabled={!canConfigure || index === total - 1}
                icon={<ArrowDownIcon aria-hidden="true" />}
                onClick={() => onMove(1)}
              >
                Move down
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                icon={<XIcon aria-hidden="true" />}
                disabled={!canConfigure}
                onClick={onRemove}
                variant="destructive"
              >
                Remove quick link
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        </TooltipTrigger>
        <TooltipContent side="right">{option.label}</TooltipContent>
      </Tooltip>
    </SidebarMenuItem>
  );
}

function ConfigurationGroup({
  configuredIds,
  disabled,
  group,
  onToggle,
  options
}: {
  configuredIds: Set<PlannerQuickLinkId>;
  disabled: boolean;
  group: PlannerQuickLinkOption["group"];
  onToggle: (id: PlannerQuickLinkId) => void;
  options: PlannerQuickLinkOption[];
}) {
  const groupOptions = options.filter((option) => option.group === group);

  if (groupOptions.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby={`planner-quick-links-${group.toLowerCase().replace(" ", "-")}`}>
      <h3
        className="px-1 pb-1 pt-2 text-xs font-semibold text-muted-foreground first:pt-0"
        id={`planner-quick-links-${group.toLowerCase().replace(" ", "-")}`}
      >
        {group}
      </h3>
      <div className="grid gap-1">
        {groupOptions.map((option) => {
          const selected = configuredIds.has(option.id);

          return (
            <Button
              aria-pressed={selected}
              className="h-8 justify-start px-2"
              disabled={disabled}
              key={option.id}
              onClick={() => onToggle(option.id)}
              size="sm"
              type="button"
              variant={selected ? "secondary" : "ghost"}
            >
              <span
                aria-hidden="true"
                className="grid size-4 shrink-0 place-items-center [&_svg]:size-4"
              >
                {option.icon}
              </span>
              <span className="min-w-0 flex-1 truncate text-left">{option.label}</span>
              {selected ? <CheckIcon aria-hidden="true" className="size-4" /> : null}
            </Button>
          );
        })}
      </div>
    </section>
  );
}

export function PlannerQuickLinksSidebar({
  activeFilter,
  activeSource,
  canConfigure,
  configuredItems,
  githubAvailable,
  lists,
  onDismiss,
  onFilterChange,
  onItemsChange,
  onOpenSource
}: PlannerQuickLinksSidebarProps) {
  const [announcement, setAnnouncement] = useState("");
  const options = usePlannerQuickLinkOptions(githubAvailable, lists);
  const optionsById = useMemo(
    () => new Map(options.map((option) => [option.id, option])),
    [options]
  );
  const configuredIds = useMemo(
    () => new Set(configuredItems.map((item) => item.id)),
    [configuredItems]
  );

  const persistItems = (items: PlannerQuickLinkItem[]) => onItemsChange(items);

  const removeItem = async (id: PlannerQuickLinkId) => {
    if (!(await persistItems(configuredItems.filter((item) => item.id !== id)))) return;
    if (activeFilter === id) {
      onFilterChange(null, true);
    }
    setAnnouncement(`${getItemLabel(id, optionsById)} removed from Planner quick links.`);
  };

  const toggleConfiguredItem = async (id: PlannerQuickLinkId) => {
    if (configuredIds.has(id)) {
      await removeItem(id);
      return;
    }

    const defaultItem = DEFAULT_PLANNER_QUICK_LINK_ITEMS.find((item) => item.id === id);
    const saved = await persistItems([
      ...configuredItems,
      defaultItem ? { ...defaultItem } : { id, displayEmptyDays: true, dividerAbove: false }
    ]);
    if (!saved) return;
    setAnnouncement(`${getItemLabel(id, optionsById)} added to Planner quick links.`);
  };

  const updateItem = async (
    id: PlannerQuickLinkId,
    patch: Partial<Pick<PlannerQuickLinkItem, "displayEmptyDays" | "dividerAbove">>
  ) => {
    const nextItems = configuredItems.map((item) =>
      item.id === id ? { ...item, ...patch } : item
    );
    if (!(await persistItems(nextItems))) return;
    const nextItem = nextItems.find((item) => item.id === id);
    if (
      nextItem &&
      !isPlannerQuickLinkSourceId(id) &&
      (activeFilter === id || (id === "smart:all" && activeFilter === null)) &&
      patch.displayEmptyDays !== undefined
    ) {
      onFilterChange(id, nextItem.displayEmptyDays);
    }
    setAnnouncement(`${getItemLabel(id, optionsById)} options updated.`);
  };

  const moveItem = async (id: PlannerQuickLinkId, direction: -1 | 1) => {
    const sourceIndex = configuredItems.findIndex((item) => item.id === id);
    const targetIndex = sourceIndex + direction;
    if (sourceIndex < 0 || targetIndex < 0 || targetIndex >= configuredItems.length) {
      return;
    }
    const nextItems = [...configuredItems];
    const [movedItem] = nextItems.splice(sourceIndex, 1);
    if (!movedItem) {
      return;
    }
    nextItems.splice(targetIndex, 0, movedItem);
    if (!(await persistItems(nextItems))) return;
    setAnnouncement(
      `${getItemLabel(id, optionsById)} moved to position ${targetIndex + 1} of ${nextItems.length}.`
    );
  };

  const handleDragStart = (event: DragStartEvent) => {
    const id = String(event.operation.source?.id ?? "") as PlannerQuickLinkId;
    if (id) {
      setAnnouncement(`${getItemLabel(id, optionsById)} picked up.`);
    }
  };

  const handleDragOver = (event: DragOverEvent) => {
    const sourceId = String(event.operation.source?.id ?? "") as PlannerQuickLinkId;
    const targetId = String(event.operation.target?.id ?? "") as PlannerQuickLinkId;
    const targetIndex = configuredItems.findIndex((item) => item.id === targetId);
    if (sourceId && targetIndex >= 0) {
      setAnnouncement(
        `${getItemLabel(sourceId, optionsById)} over position ${targetIndex + 1} of ${configuredItems.length}.`
      );
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const sourceId = String(event.operation.source?.id ?? "") as PlannerQuickLinkId;
    const targetId = String(event.operation.target?.id ?? "") as PlannerQuickLinkId;
    const sourceIndex = configuredItems.findIndex((item) => item.id === sourceId);
    const targetIndex = configuredItems.findIndex((item) => item.id === targetId);
    if (event.canceled || sourceIndex < 0 || targetIndex < 0) {
      setAnnouncement(
        sourceId ? `${getItemLabel(sourceId, optionsById)} move cancelled.` : "Move cancelled."
      );
      return;
    }
    if (sourceIndex === targetIndex) {
      setAnnouncement(
        `${getItemLabel(sourceId, optionsById)} remains at position ${sourceIndex + 1} of ${configuredItems.length}.`
      );
      return;
    }
    const nextItems = [...configuredItems];
    const [movedItem] = nextItems.splice(sourceIndex, 1);
    if (!movedItem) {
      return;
    }
    nextItems.splice(targetIndex, 0, movedItem);
    if (!(await persistItems(nextItems))) return;
    setAnnouncement(
      `${getItemLabel(sourceId, optionsById)} moved to position ${targetIndex + 1} of ${nextItems.length}.`
    );
  };

  return (
    <Sidebar
      aria-label="Planner quick links"
      data-planner-quick-links-sidebar
      className="group/quick-links hidden h-full w-12 shrink-0 flex-col rounded-none border-y-0 border-l-0 bg-background/72 p-1 md:flex"
    >
      <p className="sr-only" id="planner-quick-links-instructions">
        Activate a quick link with Enter. To reorder it with the keyboard, press Space, use the
        arrow keys, then press Space again. Press Shift and F10 for item options.
      </p>
      <p aria-live="polite" className="sr-only" role="status">
        {announcement}
      </p>
      <SidebarContent className="overflow-visible">
        <SidebarGroup className="items-center p-0">
          <DragDropProvider
            onDragEnd={(event) => void handleDragEnd(event)}
            onDragOver={handleDragOver}
            onDragStart={handleDragStart}
            sensors={(defaults) => [
              ...defaults.filter((sensor) => sensor !== PointerSensor),
              PointerSensor.configure({
                activationConstraints(event) {
                  return event.pointerType === "touch"
                    ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
                    : [new PointerActivationConstraints.Distance({ value: 5 })];
                }
              }),
              ...(defaults.includes(KeyboardSensor) ? [] : [KeyboardSensor])
            ]}
          >
            <SidebarMenu className="items-center gap-1">
              {configuredItems.map((item, index) => {
                const option = optionsById.get(item.id);
                if (!option) {
                  return null;
                }
                const isSource = isPlannerQuickLinkSourceId(item.id);
                const active = isSource
                  ? activeSource === item.id
                  : item.id === "smart:all"
                    ? activeFilter === null || activeFilter === item.id
                    : activeFilter === item.id;

                return (
                  <ConfiguredQuickLink
                    active={active}
                    canConfigure={canConfigure}
                    index={index}
                    item={item}
                    key={item.id}
                    onActivate={() => {
                      if (isPlannerQuickLinkSourceId(item.id)) {
                        onOpenSource(item.id);
                        return;
                      }
                      if (activeFilter === item.id) {
                        onFilterChange(null, true);
                        return;
                      }
                      onFilterChange(item.id, item.displayEmptyDays);
                    }}
                    onMove={(direction) => void moveItem(item.id, direction)}
                    onRemove={() => void removeItem(item.id)}
                    onUpdate={(patch) => void updateItem(item.id, patch)}
                    option={option}
                    total={configuredItems.length}
                  />
                );
              })}
              <SidebarMenuItem
                className="flex w-10 justify-center"
                data-planner-quick-links-add-item
              >
                <Tooltip>
                  <TooltipTrigger render={<span className="inline-flex" />}>
                    <Popover>
                      <PopoverTrigger
                        render={
                          <SidebarMenuButton
                            aria-label="Add or remove Planner quick links"
                            disabled={!canConfigure}
                            className="pointer-events-none size-8 min-h-0 w-8 justify-center gap-0 p-0 opacity-0 transition-opacity group-focus-within/quick-links:pointer-events-auto group-focus-within/quick-links:opacity-100 group-hover/quick-links:pointer-events-auto group-hover/quick-links:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100"
                          />
                        }
                      >
                        <PlusIcon aria-hidden="true" className="size-4" />
                      </PopoverTrigger>
                      <PopoverContent
                        align="start"
                        className="max-h-[min(34rem,calc(100vh-6rem))] w-72 overflow-y-auto"
                        side="right"
                      >
                        <PopoverHeader>
                          <PopoverTitle>Configure quick links</PopoverTitle>
                          <PopoverDescription>
                            Choose account shortcuts. Drag the rail icons to reorder them.
                          </PopoverDescription>
                        </PopoverHeader>
                        {(["Smart views", "Priorities", "Lists", "Sources"] as const).map(
                          (group) => (
                            <ConfigurationGroup
                              configuredIds={configuredIds}
                              disabled={!canConfigure}
                              group={group}
                              key={group}
                              onToggle={(id) => void toggleConfiguredItem(id)}
                              options={options}
                            />
                          )
                        )}
                      </PopoverContent>
                    </Popover>
                  </TooltipTrigger>
                  <TooltipContent side="right">Add or remove quick links</TooltipContent>
                </Tooltip>
              </SidebarMenuItem>
            </SidebarMenu>
          </DragDropProvider>
        </SidebarGroup>
      </SidebarContent>
      <div className="mt-auto flex items-center justify-center border-t p-1 pt-2">
        <Tooltip>
          <TooltipTrigger
            render={
              <SidebarMenuButton
                aria-label="Dismiss quick links"
                tabIndex={0}
                className="size-8 min-h-0 w-8 justify-center gap-0 p-0 text-muted-foreground"
                disabled={!canConfigure}
                onClick={() => {
                  void onDismiss().then((saved) => {
                    if (saved) onFilterChange(null, true);
                  });
                }}
              />
            }
          >
            <XIcon aria-hidden="true" className="size-4" />
          </TooltipTrigger>
          <TooltipContent side="right">Dismiss quick links</TooltipContent>
        </Tooltip>
      </div>
    </Sidebar>
  );
}
