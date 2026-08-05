"use client";

import { AlertCircleIcon, ListFilterIcon, LoaderCircleIcon, SearchIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useId, useRef } from "react";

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
};

export type TaskLibraryActionSurface = "desktop" | "compact";

export type TaskLibraryNavigationSection = {
  id: string;
  label: string;
  items: TaskLibraryNavigationItem[];
  action?: ReactNode | ((surface: TaskLibraryActionSurface) => ReactNode);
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
  resultCount?: number;
  resultUnit?: {
    singular: string;
    plural: string;
  };
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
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
  resultCount,
  resultUnit = { singular: "task", plural: "tasks" },
  loading = false,
  error,
  onRetry,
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

  const selectedItem = sections
    .flatMap((section) => section.items)
    .find((item) => item.id === selectedId);
  const sectionActions = sections.filter((section) => section.action);

  return (
    <section
      aria-label="Tasks"
      data-slot="task-library"
      data-read-only={readOnly || undefined}
      className={cn(
        "grid min-h-[calc(100dvh-5rem)] min-w-0 grid-cols-1 bg-transparent md:min-h-[calc(100dvh-5.5rem-env(safe-area-inset-top))] md:grid-cols-[15rem_minmax(0,1fr)] md:gap-3",
        className
      )}
    >
      <aside
        data-slot="task-library-navigation"
        className="hidden p-3 md:block md:rounded-xl md:border md:border-border md:bg-background/80 md:backdrop-blur-xl"
      >
        <nav aria-label="Task views" className="sticky top-20 grid gap-5">
          {sections.map((section) => (
            <div key={section.id}>
              <div className="mb-1 flex min-h-8 items-center justify-between gap-2 px-2">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {section.label}
                </h2>
                {renderSectionAction(section.action, "desktop")}
              </div>
              <ul className="grid gap-0.5">
                {section.items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-current={selectedId === item.id ? "page" : undefined}
                      onClick={() => onSelectedIdChange(item.id)}
                      className={cn(
                        "flex min-h-10 w-full items-center justify-between gap-3 rounded-lg px-2.5 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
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
        </nav>
      </aside>

      <div
        data-slot="task-library-content"
        className="min-w-0 md:overflow-clip md:rounded-xl md:border md:border-border md:bg-background/80 md:backdrop-blur-xl"
      >
        <div className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-20 border-b border-border bg-background/95 px-3 py-3 backdrop-blur md:px-6">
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
                size="sm"
                variant={filtersOpen ? "secondary" : "outline"}
                className="max-sm:px-0"
                aria-label={
                  activeFilterCount > 0
                    ? `Filters, ${activeFilterCount} active ${activeFilterCount === 1 ? "criterion" : "criteria"}`
                    : "Filters"
                }
                aria-expanded={filtersOpen}
                aria-controls={filtersId}
                onClick={() => onFiltersOpenChange(!filtersOpen)}
              >
                <ListFilterIcon aria-hidden="true" />
                <span className="max-sm:hidden">Filters</span>
                {activeFilterCount > 0 ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="rounded-full bg-foreground/10 px-1.5 text-[0.6875rem] tabular-nums max-sm:hidden"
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
            </div>
          </div>

          <div className="mb-3 md:hidden">
            <label className="grid gap-1 text-xs font-medium">
              Task view
              <Select
                value={selectedId}
                onValueChange={(nextId) => {
                  if (nextId) onSelectedIdChange(nextId);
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
                        <SelectItem key={item.id} value={item.id}>
                          <span className="flex items-center gap-2">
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

        <div data-task-library-results className="mx-auto w-full max-w-4xl p-3 pb-24 md:p-6">
          {readOnly ? (
            <p className="mb-3 rounded-lg border border-border bg-background px-3 py-2 text-sm text-muted-foreground">
              Your tasks remain available, but changes are disabled until write access is restored.
            </p>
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
          ) : !hasResults && empty ? (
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
        </div>
      </div>
    </section>
  );
}

export { TaskLibrary };
