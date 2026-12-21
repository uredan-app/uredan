"use client";

import { AlertCircleIcon, ListFilterIcon, LoaderCircleIcon, SearchIcon } from "lucide-react";
import {
  type DragEvent,
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import { EmptyState } from "./empty-state";
import { Input } from "./input";
import { InlineError } from "./inline-error";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from "./select";

export type TaskLibraryNavigationItem = {
  id: string;
  label: string;
  count?: number;
  visual?: ReactNode;
  depth?: number;
};

export type TaskLibraryActionSurface = "desktop" | "compact";

export type TaskLibraryNavigationPlacement = {
  id: string;
  parentId: string | null;
};

const MAX_NESTABLE_NAVIGATION_DEPTH = 4;

/** The compact picker's selection as of the last commit, with the items it was chosen among. */
type CommittedPickerSelection = { selectedId: string; itemIds: readonly string[] };

/**
 * Whether the picker's last committed selection was one of its items and no longer is. Base UI
 * then resets the Select to the value it mounted with, in the same commit and before the new
 * `selectedId` reaches it, and reports that as a change with reason "none". Typing on the closed
 * trigger reports "none" too, so the reason alone cannot tell the reset from a choice.
 */
function pickerSelectionLeftItems(
  committed: CommittedPickerSelection,
  items: readonly TaskLibraryNavigationItem[]
): boolean {
  return (
    committed.itemIds.includes(committed.selectedId) &&
    !items.some((item) => item.id === committed.selectedId)
  );
}

function navigationItemDepth(item: TaskLibraryNavigationItem): number {
  return item.depth ?? 0;
}

function subtreeEndIndex(items: readonly TaskLibraryNavigationItem[], startIndex: number): number {
  const base = navigationItemDepth(items[startIndex]!);
  let end = startIndex + 1;
  while (end < items.length && navigationItemDepth(items[end]!) > base) end += 1;
  return end;
}

function subtreeRelativeDepth(
  items: readonly TaskLibraryNavigationItem[],
  startIndex: number
): number {
  const base = navigationItemDepth(items[startIndex]!);
  let deepest = 0;
  for (let index = startIndex + 1; index < subtreeEndIndex(items, startIndex); index += 1) {
    deepest = Math.max(deepest, navigationItemDepth(items[index]!) - base);
  }
  return deepest;
}

function parentIdAt(items: readonly TaskLibraryNavigationItem[], index: number): string | null {
  const depth = navigationItemDepth(items[index]!);
  if (depth <= 0) return null;
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    if (navigationItemDepth(items[cursor]!) === depth - 1) return items[cursor]!.id;
  }
  return null;
}

function placementsFromItems(
  items: readonly TaskLibraryNavigationItem[]
): TaskLibraryNavigationPlacement[] {
  return items.map((item, index) => ({
    id: item.id,
    parentId: parentIdAt(items, index)
  }));
}

function canNestOnto(
  items: readonly TaskLibraryNavigationItem[],
  draggedIndex: number,
  targetIndex: number
): boolean {
  if (draggedIndex === targetIndex) return false;
  if (targetIndex > draggedIndex && targetIndex < subtreeEndIndex(items, draggedIndex)) {
    return false;
  }
  return (
    navigationItemDepth(items[targetIndex]!) + 1 + subtreeRelativeDepth(items, draggedIndex) <=
    MAX_NESTABLE_NAVIGATION_DEPTH
  );
}

type NavigationDropIntent = "before" | "after" | "nest";

function dropIntentFromEvent(
  event: DragEvent<HTMLButtonElement>,
  nestable: boolean,
  canNest: boolean
): NavigationDropIntent {
  if (!nestable) return "after";
  const rect = event.currentTarget.getBoundingClientRect();
  if (!rect.height) return canNest ? "nest" : "after";
  const ratio = (event.clientY - rect.top) / rect.height;
  if (ratio < 0.25) return "before";
  if (ratio > 0.75) return "after";
  return canNest ? "nest" : ratio < 0.5 ? "before" : "after";
}

function placeNavigationSubtree(
  items: readonly TaskLibraryNavigationItem[],
  draggedId: string,
  targetId: string,
  intent: NavigationDropIntent
): TaskLibraryNavigationItem[] {
  const draggedIndex = items.findIndex(({ id }) => id === draggedId);
  const targetIndex = items.findIndex(({ id }) => id === targetId);
  if (draggedIndex < 0 || targetIndex < 0) return [...items];
  const draggedEnd = subtreeEndIndex(items, draggedIndex);
  const subtree = items.slice(draggedIndex, draggedEnd);
  const remaining = [...items.slice(0, draggedIndex), ...items.slice(draggedEnd)];
  const remainingTargetIndex = remaining.findIndex(({ id }) => id === targetId);
  if (remainingTargetIndex < 0 || subtree.length === 0) return [...items];
  const target = remaining[remainingTargetIndex]!;
  const targetEnd = subtreeEndIndex(remaining, remainingTargetIndex);
  const newDepth =
    intent === "nest" ? navigationItemDepth(target) + 1 : navigationItemDepth(target);
  const insertAt = intent === "before" ? remainingTargetIndex : targetEnd;
  const depthDelta = newDepth - navigationItemDepth(subtree[0]!);
  const moved = subtree.map((item) => ({
    ...item,
    depth: navigationItemDepth(item) + depthDelta
  }));
  return [...remaining.slice(0, insertAt), ...moved, ...remaining.slice(insertAt)];
}

export type TaskLibraryNavigationSection = {
  id: string;
  label: string;
  items: TaskLibraryNavigationItem[];
  action?: ReactNode | ((surface: TaskLibraryActionSurface) => ReactNode);
  reorder?: {
    disabled?: boolean;
    nestable?: boolean;
    onReorder: (
      itemIds: string[],
      placements?: TaskLibraryNavigationPlacement[]
    ) => void | Promise<void>;
  };
};

export type TaskLibraryProps = {
  sections: TaskLibraryNavigationSection[];
  selectedId: string;
  onSelectedIdChange: (id: string) => void;
  title: string;
  description?: string;
  searchValue: string;
  onSearchValueChange: (value: string) => void;
  onSearch?: (value: string) => void;
  filterControls?: ReactNode;
  filterLayout?: "inline" | "stacked";
  filtersOpen: boolean;
  onFiltersOpenChange: (open: boolean) => void;
  activeFilterCount?: number;
  actions?: ReactNode;
  overflowAction?: ReactNode;
  resultCount?: number;
  resultUnit?: {
    singular: string;
    plural: string;
  };
  loading?: boolean;
  /** The view could not load: shown in place of the results, with `onRetry`. */
  error?: string | null;
  onRetry?: () => void;
  /**
   * A command's failure. Shown above the preserved results (or the empty state) and announced,
   * without a reload and without taking focus. It stays mounted while the results reload. A load
   * `error` takes precedence.
   */
  commandError?: string | null;
  /** Identifies one failure: a new value announces `commandError` again, even with the same text. */
  commandErrorId?: number | string;
  empty?: {
    title: string;
    description?: string;
    action?: ReactNode;
  };
  hasResults?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  readOnly?: boolean;
  children?: ReactNode;
  className?: string;
};

function TaskLibrary({
  sections,
  selectedId,
  onSelectedIdChange,
  title,
  description,
  searchValue,
  onSearchValueChange,
  onSearch,
  filterControls,
  filterLayout = "inline",
  filtersOpen,
  onFiltersOpenChange,
  activeFilterCount = 0,
  actions,
  overflowAction,
  resultCount,
  resultUnit = { singular: "task", plural: "tasks" },
  loading = false,
  error,
  onRetry,
  commandError,
  commandErrorId,
  empty,
  hasResults = true,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  readOnly = false,
  children,
  className
}: TaskLibraryProps) {
  const searchId = useId();
  const filtersId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const filtersRef = useRef<HTMLDivElement>(null);
  const filtersTriggerRef = useRef<HTMLButtonElement>(null);
  const previousFiltersOpenRef = useRef(filtersOpen);
  const draggedNavigationItemRef = useRef<{ itemId: string; sectionId: string } | null>(null);
  const [dragOverNavigation, setDragOverNavigation] = useState<{
    itemId: string;
    intent: NavigationDropIntent;
  } | null>(null);
  const [reorderAnnouncement, setReorderAnnouncement] = useState("");

  useEffect(() => {
    if (
      previousFiltersOpenRef.current &&
      !filtersOpen &&
      filtersRef.current?.contains(document.activeElement)
    ) {
      filtersTriggerRef.current?.focus();
    }
    previousFiltersOpenRef.current = filtersOpen;
  }, [filtersOpen]);

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = searchValue.trim();
    onSearch?.(query);
  }

  function renderSectionAction(
    action: TaskLibraryNavigationSection["action"],
    surface: TaskLibraryActionSurface
  ) {
    return typeof action === "function" ? action(surface) : action;
  }

  function beginNavigationDrag(
    event: DragEvent<HTMLButtonElement>,
    sectionId: string,
    itemId: string
  ) {
    draggedNavigationItemRef.current = { sectionId, itemId };
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", itemId);
  }

  function finishNavigationDrop(
    event: DragEvent<HTMLButtonElement>,
    section: TaskLibraryNavigationSection,
    targetItemId: string
  ) {
    event.preventDefault();
    const dragged = draggedNavigationItemRef.current;
    draggedNavigationItemRef.current = null;
    setDragOverNavigation(null);
    if (!dragged || dragged.sectionId !== section.id || dragged.itemId === targetItemId) return;

    const sourceIndex = section.items.findIndex(({ id }) => id === dragged.itemId);
    const targetIndex = section.items.findIndex(({ id }) => id === targetItemId);
    if (sourceIndex < 0 || targetIndex < 0) return;

    if (section.reorder?.nestable) {
      const canNest = canNestOnto(section.items, sourceIndex, targetIndex);
      const intent = dropIntentFromEvent(event, true, canNest);
      const nextItems = placeNavigationSubtree(section.items, dragged.itemId, targetItemId, intent);
      const movedItem = nextItems.find(({ id }) => id === dragged.itemId);
      if (!movedItem) return;
      void section.reorder.onReorder(
        nextItems.map(({ id }) => id),
        placementsFromItems(nextItems)
      );
      const targetItem = section.items[targetIndex];
      setReorderAnnouncement(
        intent === "nest" && targetItem
          ? `${movedItem.label} nested under ${targetItem.label}.`
          : `${movedItem.label} moved in ${section.label}.`
      );
      return;
    }

    const nextItems = [...section.items];
    const [movedItem] = nextItems.splice(sourceIndex, 1);
    if (!movedItem) return;
    nextItems.splice(targetIndex, 0, movedItem);
    void section.reorder?.onReorder(nextItems.map(({ id }) => id));
    setReorderAnnouncement(
      `${movedItem.label} moved to position ${targetIndex + 1} of ${nextItems.length} in ${section.label}.`
    );
  }

  const navigationItems = sections.flatMap((section) => section.items);
  const selectedItem = navigationItems.find((item) => item.id === selectedId);
  // Updated after the picker's own layout effects, so a reset during this commit still sees the
  // selection it is resetting.
  const committedPickerSelectionRef = useRef<CommittedPickerSelection>({
    selectedId,
    itemIds: navigationItems.map(({ id }) => id)
  });
  useLayoutEffect(() => {
    committedPickerSelectionRef.current = {
      selectedId,
      itemIds: navigationItems.map(({ id }) => id)
    };
  });
  const sectionActions = sections.filter((section) => section.action);

  return (
    <section
      aria-label="Tasks"
      data-slot="task-library"
      data-read-only={readOnly || undefined}
      className={cn(
        "grid min-h-[calc(100dvh-4rem)] min-w-0 grid-cols-1 bg-transparent md:min-h-[calc(100dvh-4.5rem-env(safe-area-inset-top))] md:grid-cols-[15rem_minmax(0,1fr)] md:gap-3",
        className
      )}
    >
      <aside
        data-slot="task-library-navigation"
        className="hidden p-3 md:block md:rounded-xl md:border md:border-border md:bg-background/80 md:backdrop-blur-xl"
      >
        <nav aria-label="Task views" className="sticky top-16 grid gap-5">
          {sections.map((section) => (
            <div key={section.id}>
              <div className="mb-1 flex min-h-8 items-center justify-between gap-2 px-2">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {section.label}
                </h2>
                {renderSectionAction(section.action, "desktop")}
              </div>
              <ul className="grid gap-0.5">
                {section.items.map((item, itemIndex) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      draggable={Boolean(section.reorder && !section.reorder.disabled)}
                      data-task-library-reorder-item={
                        section.reorder && !section.reorder.disabled ? item.id : undefined
                      }
                      data-depth={navigationItemDepth(item)}
                      data-drop-intent={
                        dragOverNavigation?.itemId === item.id
                          ? dragOverNavigation.intent
                          : undefined
                      }
                      aria-current={selectedId === item.id ? "page" : undefined}
                      title={
                        section.reorder && !section.reorder.disabled
                          ? section.reorder.nestable
                            ? `Open ${item.label}. Drag to reorder or nest within ${section.label}.`
                            : `Open ${item.label}. Drag to reorder within ${section.label}.`
                          : undefined
                      }
                      onClick={() => onSelectedIdChange(item.id)}
                      onDragStart={(event) => beginNavigationDrag(event, section.id, item.id)}
                      onDragOver={(event) => {
                        const dragged = draggedNavigationItemRef.current;
                        if (dragged?.sectionId !== section.id) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = "move";
                        const draggedIndex = section.items.findIndex(
                          ({ id }) => id === dragged.itemId
                        );
                        const canNest =
                          Boolean(section.reorder?.nestable) &&
                          draggedIndex >= 0 &&
                          canNestOnto(section.items, draggedIndex, itemIndex);
                        setDragOverNavigation({
                          itemId: item.id,
                          intent: dropIntentFromEvent(
                            event,
                            Boolean(section.reorder?.nestable),
                            canNest
                          )
                        });
                      }}
                      onDragLeave={() => {
                        setDragOverNavigation((current) =>
                          current?.itemId === item.id ? null : current
                        );
                      }}
                      onDrop={(event) => finishNavigationDrop(event, section, item.id)}
                      onDragEnd={() => {
                        draggedNavigationItemRef.current = null;
                        setDragOverNavigation(null);
                      }}
                      style={
                        navigationItemDepth(item) > 0
                          ? {
                              paddingInlineStart: `${0.625 + navigationItemDepth(item) * 0.75}rem`
                            }
                          : undefined
                      }
                      className={cn(
                        "flex min-h-10 w-full items-center justify-between gap-3 rounded-lg px-2.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                        section.reorder &&
                          !section.reorder.disabled &&
                          "cursor-grab active:cursor-grabbing",
                        dragOverNavigation?.itemId === item.id &&
                          dragOverNavigation.intent === "nest" &&
                          "ring-2 ring-inset ring-ring",
                        dragOverNavigation?.itemId === item.id &&
                          dragOverNavigation.intent === "before" &&
                          "shadow-[inset_0_2px_0_0_var(--ring)]",
                        dragOverNavigation?.itemId === item.id &&
                          dragOverNavigation.intent === "after" &&
                          "shadow-[inset_0_-2px_0_0_var(--ring)]",
                        selectedId === item.id && "bg-accent font-medium text-accent-foreground"
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {item.visual ? (
                          <span className="grid shrink-0 place-items-center" aria-hidden="true">
                            {item.visual}
                          </span>
                        ) : null}
                        <span className="truncate">{item.label}</span>
                      </span>
                      {item.count !== undefined ? (
                        <span className="tabular-nums text-xs text-muted-foreground">
                          {item.count}
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className="sr-only" role="status" aria-live="polite">
            {reorderAnnouncement}
          </p>
        </nav>
      </aside>

      <div
        data-slot="task-library-content"
        className="min-w-0 md:overflow-clip md:rounded-xl md:border md:border-border md:bg-background/80 md:backdrop-blur-xl"
      >
        <div className="sticky top-[calc(3rem+env(safe-area-inset-top))] z-20 border-b border-border bg-background/95 px-3 py-3 backdrop-blur md:px-6">
          <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-4">
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1>
              {description ? (
                <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{description}</p>
              ) : null}
            </div>
            <div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-1 lg:w-auto lg:shrink-0">
              {actions}
              <Button
                ref={filtersTriggerRef}
                type="button"
                size="icon-sm"
                variant="ghost"
                data-active={filtersOpen || activeFilterCount > 0 || undefined}
                className={cn(
                  "relative size-11 border-0 md:size-8",
                  (filtersOpen || activeFilterCount > 0) && "bg-accent text-accent-foreground"
                )}
                aria-label={
                  activeFilterCount > 0
                    ? `Filters, ${activeFilterCount} active ${activeFilterCount === 1 ? "criterion" : "criteria"}`
                    : "Filters"
                }
                aria-expanded={filtersOpen}
                aria-controls={filtersId}
                onClick={() => onFiltersOpenChange(!filtersOpen)}
                title="Filters"
              >
                <ListFilterIcon aria-hidden="true" />
                {activeFilterCount > 0 ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="absolute -right-0.5 -top-0.5 grid min-h-3.5 min-w-3.5 place-items-center rounded-full bg-primary px-0.5 text-[0.5625rem] leading-none text-primary-foreground tabular-nums"
                    >
                      {activeFilterCount}
                    </span>
                    <span className="sr-only">
                      , {activeFilterCount} active{" "}
                      {activeFilterCount === 1 ? "criterion" : "criteria"}
                    </span>
                  </>
                ) : null}
              </Button>
              {overflowAction}
            </div>
          </div>

          <div className="mb-3 md:hidden">
            <label className="grid gap-1 text-xs font-medium">
              Task view
              <Select
                value={selectedId}
                onValueChange={(nextId, eventDetails) => {
                  if (!nextId) return;
                  // Removing the current List or label is not a choice of another view.
                  if (
                    eventDetails.reason === "none" &&
                    pickerSelectionLeftItems(committedPickerSelectionRef.current, navigationItems)
                  ) {
                    return;
                  }
                  onSelectedIdChange(nextId);
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue className="inline-flex items-center gap-2">
                    {selectedItem?.visual ? (
                      <span className="grid shrink-0 place-items-center" aria-hidden="true">
                        {selectedItem.visual}
                      </span>
                    ) : null}
                    <span>{selectedItem?.label ?? title}</span>
                  </SelectValue>
                </SelectTrigger>
                <SelectContent align="start">
                  {sections.map((section) => (
                    <SelectGroup key={section.id}>
                      <SelectLabel>{section.label}</SelectLabel>
                      {section.items.map((item) => (
                        <SelectItem
                          key={item.id}
                          value={item.id}
                          data-depth={navigationItemDepth(item)}
                        >
                          <span
                            className="flex items-center gap-2"
                            style={
                              navigationItemDepth(item) > 0
                                ? { paddingInlineStart: `${navigationItemDepth(item) * 0.75}rem` }
                                : undefined
                            }
                          >
                            {item.visual ? (
                              <span className="grid shrink-0 place-items-center" aria-hidden="true">
                                {item.visual}
                              </span>
                            ) : null}
                            <span>
                              {item.label}
                              {item.count !== undefined ? ` (${item.count})` : ""}
                            </span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  ))}
                </SelectContent>
              </Select>
            </label>
            {sectionActions.length > 0 ? (
              <div
                aria-label="Create task organization"
                className="mt-2 flex min-h-11 items-center gap-1 overflow-x-auto"
              >
                {sectionActions.map((section) => (
                  <div key={section.id} className="shrink-0">
                    {renderSectionAction(section.action, "compact")}
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {filtersOpen ? (
            <div ref={filtersRef} id={filtersId}>
              <div
                className={cn("flex flex-col gap-2", filterLayout === "inline" && "sm:flex-row")}
              >
                <form onSubmit={submitSearch} className="relative min-w-0 flex-1">
                  <label htmlFor={searchId} className="sr-only">
                    Search tasks
                  </label>
                  <SearchIcon
                    className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    ref={searchRef}
                    id={searchId}
                    type="search"
                    value={searchValue}
                    autoComplete="off"
                    placeholder="Search tasks, Lists, labels, and checklists"
                    className="pl-9"
                    onChange={(event) => onSearchValueChange(event.currentTarget.value)}
                  />
                  <button type="submit" className="sr-only">
                    Search
                  </button>
                </form>
                {filterControls ? (
                  <div
                    className={cn(
                      "flex min-w-0 flex-wrap items-center gap-2",
                      filterLayout === "inline" && "shrink-0"
                    )}
                  >
                    {filterControls}
                  </div>
                ) : null}
              </div>

              <div className="mt-2 flex min-h-5 items-center justify-between gap-3 text-xs text-muted-foreground">
                <span role="status" aria-live="polite">
                  {searchValue.trim()
                    ? `Results for “${searchValue.trim()}”`
                    : "All matching tasks"}
                </span>
                {resultCount !== undefined ? (
                  <span className="tabular-nums">
                    {resultCount} {resultCount === 1 ? resultUnit.singular : resultUnit.plural}
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        <div
          data-task-library-results
          className="mx-auto w-full max-w-4xl p-3 pb-[var(--uredan-mobile-navigation-clearance,6rem)] md:p-6"
        >
          {readOnly ? (
            <p className="mb-3 rounded-lg border border-border bg-background px-3 py-2 text-sm text-muted-foreground">
              Your tasks remain available, but changes are disabled until write access is restored.
            </p>
          ) : null}

          {/* Outside the loading branch, so a reload's skeleton does not remount and re-announce it. */}
          {commandError && !error ? (
            <InlineError
              key={commandErrorId}
              data-slot="task-library-command-error"
              className="mb-3 flex items-start gap-2"
            >
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{commandError}</span>
            </InlineError>
          ) : null}

          {loading ? (
            <div role="status" aria-live="polite" className="grid gap-2">
              <span className="sr-only">Loading tasks…</span>
              {Array.from({ length: 5 }, (_, index) => (
                <div
                  key={index}
                  className="h-16 animate-pulse rounded-lg border border-border bg-background motion-reduce:animate-none"
                />
              ))}
            </div>
          ) : error ? (
            <InlineError className="flex items-start justify-between gap-4">
              <span className="flex items-start gap-2">
                <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {error}
              </span>
              {onRetry ? (
                <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                  Try again
                </Button>
              ) : null}
            </InlineError>
          ) : (
            <>
              {!hasResults && empty ? (
                <EmptyState
                  title={empty.title}
                  description={empty.description}
                  action={empty.action}
                  headingLevel={2}
                />
              ) : (
                <>
                  {children}
                  {hasMore && onLoadMore ? (
                    <div className="mt-5 flex justify-center">
                      <Button
                        type="button"
                        variant="outline"
                        disabled={loadingMore}
                        onClick={onLoadMore}
                      >
                        {loadingMore ? (
                          <LoaderCircleIcon
                            className="animate-spin motion-reduce:animate-none"
                            aria-hidden="true"
                          />
                        ) : null}
                        {loadingMore ? "Loading…" : "Load more"}
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export { TaskLibrary };
