"use client";

import { KeyboardSensor, PointerActivationConstraints, PointerSensor } from "@dnd-kit/dom";
import { SortableKeyboardPlugin } from "@dnd-kit/dom/sortable";
import { DragDropProvider, type DragEndEvent } from "@dnd-kit/react";
import { useSortable } from "@dnd-kit/react/sortable";
import {
  Button,
  Checkbox,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  type QuickAddListOption
} from "@uredan/ui";
import {
  ArrowLeftIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  GripVerticalIcon,
  PlusIcon,
  XIcon
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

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

type MobileQuickLinksMode = "views" | "manage" | "add";

type PlannerMobileQuickLinksProps = {
  activeFilter: PlannerQuickLinkTaskFilterId | null;
  activeSource: PlannerQuickLinkSourceId | null;
  canConfigure: boolean;
  configuredItems: PlannerQuickLinkItem[];
  githubAvailable: boolean;
  lists: readonly QuickAddListOption[];
  onFilterChange: (filter: PlannerQuickLinkTaskFilterId | null, displayEmptyDays?: boolean) => void;
  onItemsChange: (items: PlannerQuickLinkItem[]) => Promise<boolean>;
  onOpenChange: (open: boolean) => void;
  onOpenSource: (source: PlannerQuickLinkSourceId) => void;
  open: boolean;
};

function optionMap(options: PlannerQuickLinkOption[]) {
  return new Map(options.map((option) => [option.id, option]));
}

function MobileQuickLinkButton({
  active,
  onClick,
  option
}: {
  active: boolean;
  onClick: () => void;
  option: PlannerQuickLinkOption;
}) {
  return (
    <Button
      aria-pressed={active}
      className="min-h-12 justify-start gap-3 px-3"
      onClick={onClick}
      type="button"
      variant={active ? "secondary" : "outline"}
    >
      <span aria-hidden="true" className="grid size-5 place-items-center [&_svg]:size-5">
        {option.icon}
      </span>
      <span className="min-w-0 flex-1 truncate text-left">{option.label}</span>
      {active ? <CheckIcon aria-hidden="true" className="size-4" /> : null}
    </Button>
  );
}

function ManageQuickLinkRow({
  canConfigure,
  expanded,
  index,
  item,
  onExpand,
  onRemove,
  onUpdate,
  option,
  total
}: {
  canConfigure: boolean;
  expanded: boolean;
  index: number;
  item: PlannerQuickLinkItem;
  onExpand: () => void;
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
    group: "planner-mobile-quick-links",
    type: "planner-mobile-quick-link",
    accept: "planner-mobile-quick-link",
    disabled: !canConfigure || total < 2,
    plugins: [SortableKeyboardPlugin]
  });
  const source = isPlannerQuickLinkSourceId(item.id);

  return (
    <li
      ref={ref}
      className={cn(item.dividerAbove && "mt-2 border-t pt-2", isDragging && "opacity-45")}
      data-mobile-quick-link-item={item.id}
    >
      <div className="overflow-hidden rounded-lg border bg-background">
        <div className="flex min-h-12 items-center gap-1 px-1">
          <Button
            ref={handleRef}
            aria-label={`Move ${option.label}`}
            aria-details="planner-mobile-quick-links-instructions"
            className="size-11 shrink-0 cursor-grab touch-none active:cursor-grabbing"
            disabled={!canConfigure || total < 2}
            size="icon"
            type="button"
            variant="ghost"
          >
            <GripVerticalIcon aria-hidden="true" className="size-4" />
          </Button>
          <span aria-hidden="true" className="grid size-5 place-items-center [&_svg]:size-5">
            {option.icon}
          </span>
          <span className="min-w-0 flex-1 truncate px-2 text-sm font-medium">{option.label}</span>
          <Button
            aria-expanded={expanded}
            aria-label={`${expanded ? "Hide" : "Show"} options for ${option.label}`}
            className="size-11 shrink-0"
            onClick={onExpand}
            size="icon"
            type="button"
            variant="ghost"
          >
            {expanded ? (
              <ChevronUpIcon aria-hidden="true" className="size-4" />
            ) : (
              <ChevronDownIcon aria-hidden="true" className="size-4" />
            )}
          </Button>
        </div>
        {expanded ? (
          <div className="border-t px-3 py-2">
            {!source ? (
              <label className="flex min-h-12 items-center gap-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">Display empty days on desktop</span>
                  <span className="block text-xs text-muted-foreground">
                    Mobile always shows one selected day.
                  </span>
                </span>
                <Checkbox
                  checked={item.displayEmptyDays}
                  disabled={!canConfigure}
                  onCheckedChange={(checked) => onUpdate({ displayEmptyDays: checked === true })}
                />
              </label>
            ) : null}
            <label className="flex min-h-12 items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 font-medium">Divider above</span>
              <Checkbox
                checked={item.dividerAbove}
                disabled={!canConfigure}
                onCheckedChange={(checked) => onUpdate({ dividerAbove: checked === true })}
              />
            </label>
            <Button
              className="min-h-11 px-2 text-destructive hover:text-destructive"
              disabled={!canConfigure}
              onClick={onRemove}
              type="button"
              variant="ghost"
            >
              <XIcon aria-hidden="true" />
              Remove
            </Button>
          </div>
        ) : null}
      </div>
    </li>
  );
}

export function PlannerMobileQuickLinks({
  activeFilter,
  activeSource,
  canConfigure,
  configuredItems,
  githubAvailable,
  lists,
  onFilterChange,
  onItemsChange,
  onOpenChange,
  onOpenSource,
  open
}: PlannerMobileQuickLinksProps) {
  const [mode, setMode] = useState<MobileQuickLinksMode>("views");
  const [expandedId, setExpandedId] = useState<PlannerQuickLinkId | null>(null);
  const options = usePlannerQuickLinkOptions(githubAvailable, lists);
  const optionsById = useMemo(() => optionMap(options), [options]);
  const configuredIds = useMemo(
    () => new Set(configuredItems.map((item) => item.id)),
    [configuredItems]
  );
  const configuredOptions = configuredItems.flatMap((item) => {
    const option = optionsById.get(item.id);
    return option ? [option] : [];
  });
  const moreOptions = options.filter((option) => !configuredIds.has(option.id));

  useEffect(() => {
    if (!open) {
      setMode("views");
      setExpandedId(null);
    }
  }, [open]);

  const activate = (option: PlannerQuickLinkOption) => {
    if (isPlannerQuickLinkSourceId(option.id)) {
      onOpenSource(option.id);
    } else {
      const item = configuredItems.find((candidate) => candidate.id === option.id);
      const nextFilter = option.id === "smart:all" ? null : option.id;
      onFilterChange(nextFilter, item?.displayEmptyDays ?? true);
    }
    onOpenChange(false);
  };

  const removeItem = async (id: PlannerQuickLinkId) => {
    if (!(await onItemsChange(configuredItems.filter((item) => item.id !== id)))) return;
    if (activeFilter === id) onFilterChange(null, true);
    setExpandedId(null);
  };

  const updateItem = async (
    id: PlannerQuickLinkId,
    patch: Partial<Pick<PlannerQuickLinkItem, "displayEmptyDays" | "dividerAbove">>
  ) => {
    const nextItems = configuredItems.map((item) =>
      item.id === id ? { ...item, ...patch } : item
    );
    if (!(await onItemsChange(nextItems))) return;
    if (activeFilter === id && patch.displayEmptyDays !== undefined) {
      onFilterChange(id as PlannerQuickLinkTaskFilterId, patch.displayEmptyDays);
    }
  };

  const addItem = async (id: PlannerQuickLinkId) => {
    const defaultItem = DEFAULT_PLANNER_QUICK_LINK_ITEMS.find((item) => item.id === id);
    const saved = await onItemsChange([
      ...configuredItems,
      defaultItem ? { ...defaultItem } : { id, dividerAbove: false, displayEmptyDays: true }
    ]);
    if (saved) setMode("manage");
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    if (event.canceled) return;
    const sourceId = String(event.operation.source?.id ?? "") as PlannerQuickLinkId;
    const targetId = String(event.operation.target?.id ?? "") as PlannerQuickLinkId;
    const sourceIndex = configuredItems.findIndex((item) => item.id === sourceId);
    const targetIndex = configuredItems.findIndex((item) => item.id === targetId);
    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return;
    const nextItems = [...configuredItems];
    const [moved] = nextItems.splice(sourceIndex, 1);
    if (!moved) return;
    nextItems.splice(targetIndex, 0, moved);
    await onItemsChange(nextItems);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        id="planner-mobile-quick-links"
        aria-describedby="planner-mobile-quick-links-description"
        className={cn(
          "gap-3 rounded-t-2xl px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 md:hidden",
          mode === "views" ? "max-h-[82dvh]" : "h-[calc(100dvh-env(safe-area-inset-top))]"
        )}
        showCloseButton={false}
        side="bottom"
      >
        <span aria-hidden="true" className="mx-auto h-1 w-10 rounded-full bg-muted-foreground/35" />
        {mode === "views" ? (
          <>
            <SheetHeader className="flex-row items-center gap-3">
              <div className="min-w-0 flex-1">
                <SheetTitle>Views</SheetTitle>
                <SheetDescription id="planner-mobile-quick-links-description">
                  Filter this Planner or open an existing source.
                </SheetDescription>
              </div>
              <Button
                className="shrink-0"
                disabled={!canConfigure}
                onClick={() => setMode("manage")}
                type="button"
                variant="ghost"
              >
                Manage
              </Button>
            </SheetHeader>
            <section aria-labelledby="planner-mobile-configured-views">
              <h3
                className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                id="planner-mobile-configured-views"
              >
                Quick links
              </h3>
              <div className="grid grid-cols-2 gap-2">
                {configuredOptions.map((option) => (
                  <MobileQuickLinkButton
                    active={
                      isPlannerQuickLinkSourceId(option.id)
                        ? activeSource === option.id
                        : option.id === "smart:all"
                          ? activeFilter === null
                          : activeFilter === option.id
                    }
                    key={option.id}
                    onClick={() => activate(option)}
                    option={option}
                  />
                ))}
              </div>
            </section>
            {moreOptions.length > 0 ? (
              <section aria-labelledby="planner-mobile-more-views">
                <h3
                  className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
                  id="planner-mobile-more-views"
                >
                  More views
                </h3>
                <div className="grid gap-2">
                  {moreOptions.map((option) => (
                    <MobileQuickLinkButton
                      active={false}
                      key={option.id}
                      onClick={() => activate(option)}
                      option={option}
                    />
                  ))}
                </div>
              </section>
            ) : null}
          </>
        ) : mode === "add" ? (
          <>
            <SheetHeader className="flex-row items-start gap-2">
              <Button
                aria-label="Back to manage quick links"
                className="-ml-2 size-11 shrink-0"
                onClick={() => setMode("manage")}
                size="icon"
                type="button"
                variant="ghost"
              >
                <ArrowLeftIcon aria-hidden="true" />
              </Button>
              <div className="min-w-0 pt-2">
                <SheetTitle>Add quick link</SheetTitle>
                <SheetDescription id="planner-mobile-quick-links-description">
                  Add an account-synced shortcut to Planner.
                </SheetDescription>
              </div>
            </SheetHeader>
            <div className="grid gap-2 overflow-y-auto">
              {moreOptions.map((option) => (
                <MobileQuickLinkButton
                  active={false}
                  key={option.id}
                  onClick={() => void addItem(option.id)}
                  option={option}
                />
              ))}
            </div>
          </>
        ) : (
          <>
            <SheetHeader className="flex-row items-start gap-2">
              <Button
                aria-label="Back to views"
                className="-ml-2 size-11 shrink-0"
                onClick={() => setMode("views")}
                size="icon"
                type="button"
                variant="ghost"
              >
                <ArrowLeftIcon aria-hidden="true" />
              </Button>
              <div className="min-w-0 flex-1 pt-2">
                <SheetTitle>Manage quick links</SheetTitle>
                <SheetDescription id="planner-mobile-quick-links-description">
                  Drag to reorder. Changes sync across your devices.
                </SheetDescription>
              </div>
              <Button
                className="shrink-0"
                onClick={() => setMode("views")}
                type="button"
                variant="ghost"
              >
                Done
              </Button>
            </SheetHeader>
            <p className="sr-only" id="planner-mobile-quick-links-instructions">
              To reorder, focus a Move control and press Space or Enter, use the arrow keys, then
              press Space or Enter again.
            </p>
            <DragDropProvider
              onDragEnd={(event) => void handleDragEnd(event)}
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
              <ol className="grid gap-2 overflow-y-auto">
                {configuredItems.map((item, index) => {
                  const option = optionsById.get(item.id);
                  if (!option) return null;
                  return (
                    <ManageQuickLinkRow
                      canConfigure={canConfigure}
                      expanded={expandedId === item.id}
                      index={index}
                      item={item}
                      key={item.id}
                      onExpand={() =>
                        setExpandedId((current) => (current === item.id ? null : item.id))
                      }
                      onRemove={() => void removeItem(item.id)}
                      onUpdate={(patch) => void updateItem(item.id, patch)}
                      option={option}
                      total={configuredItems.length}
                    />
                  );
                })}
              </ol>
            </DragDropProvider>
            <Button
              className="mt-auto min-h-12"
              disabled={!canConfigure || moreOptions.length === 0}
              onClick={() => setMode("add")}
              type="button"
              variant="outline"
            >
              <PlusIcon aria-hidden="true" />
              Add quick link
            </Button>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
