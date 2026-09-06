"use client";

import { Tabs } from "@base-ui/react/tabs";
import {
  BookOpenIcon,
  Building2Icon,
  CalendarDaysIcon,
  ChevronRightIcon,
  CircleDotIcon,
  GitPullRequestIcon,
  ListFilterIcon,
  MessagesSquareIcon,
  UserRoundCheckIcon
} from "lucide-react";
import type { DragEvent, ReactNode } from "react";

import { cn } from "../lib/utils";
import { Button, buttonVariants } from "./button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from "./dropdown-menu";
import { InlineError } from "./inline-error";
import { Input } from "./input";
import { SidePanel } from "./side-panel";
import { TaskDayPicker, type TaskDayOption, type TaskDayValue } from "./task-day-picker";

export type AvailableWorkItem = Readonly<{
  id: string;
  provider: "github";
  title: string;
  itemKind: "issue" | "pull_request" | "discussion";
  lifecycleState: "open" | "draft" | "closed" | "merged";
  relationship: "none" | "assigned" | "review_requested" | "author";
  repository: { owner: string; name: string; number: number };
  accountLabels: string[];
  externalUrl: string;
  stale: boolean;
}>;

export type AvailableWorkDestination = Readonly<{
  id: string;
  label: string;
}>;

export type AvailableWorkRepositoryFilter = Readonly<{
  owner: string;
  name: string;
  sourceContainer: string;
}>;

export type AvailableWorkPanelProps = {
  id?: string;
  items: readonly AvailableWorkItem[];
  newItemIds?: readonly string[];
  destinations: readonly AvailableWorkDestination[];
  planningOptions: readonly TaskDayOption[];
  busyItemId?: string | null;
  readOnly?: boolean;
  loading?: boolean;
  loadingMore?: boolean;
  error?: string | null;
  query?: string;
  itemKind?: "all" | AvailableWorkItem["itemKind"];
  relationship?: "all" | AvailableWorkItem["relationship"];
  organization?: "all" | string;
  repository?: "all" | string;
  lifecycle?: "active" | AvailableWorkItem["lifecycleState"];
  updated?: "any" | "day" | "week" | "month";
  organizations?: readonly string[];
  repositories?: readonly AvailableWorkRepositoryFilter[];
  defaultDestinationLabel?: string;
  hasMore?: boolean;
  className?: string;
  sourceNavigation?: ReactNode;
  onAdd: (item: AvailableWorkItem) => void | Promise<void>;
  onAddTo: (item: AvailableWorkItem, destinationId: string) => void | Promise<void>;
  onAddToPlanning: (item: AvailableWorkItem, value: TaskDayValue) => void | Promise<void>;
  onRetry?: () => void;
  onQueryChange?: (query: string) => void;
  onItemKindChange?: (itemKind: "all" | AvailableWorkItem["itemKind"]) => void;
  onRelationshipChange?: (relationship: "all" | AvailableWorkItem["relationship"]) => void;
  onOrganizationChange?: (organization: "all" | string) => void;
  onRepositoryChange?: (repository: "all" | string) => void;
  onLifecycleChange?: (lifecycle: "active" | AvailableWorkItem["lifecycleState"]) => void;
  onUpdatedChange?: (updated: "any" | "day" | "week" | "month") => void;
  onLoadMore?: () => void;
  onItemDragStart?: (item: AvailableWorkItem, event: DragEvent<HTMLElement>) => void;
  onClose?: () => void;
  discussionsEnabled?: boolean;
  footer?: ReactNode;
};

function githubWorkKindLabel(itemKind: AvailableWorkItem["itemKind"]): string {
  return itemKind === "issue"
    ? "Issue"
    : itemKind === "pull_request"
      ? "Pull request"
      : "Discussion";
}

function GithubWorkKindIcon({ itemKind }: { itemKind: AvailableWorkItem["itemKind"] }) {
  const Icon =
    itemKind === "issue"
      ? CircleDotIcon
      : itemKind === "pull_request"
        ? GitPullRequestIcon
        : MessagesSquareIcon;
  return <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
}

function relationshipLabel(value: AvailableWorkItem["relationship"]): string {
  return {
    none: "Available",
    assigned: "Assigned",
    review_requested: "Review requested",
    author: "Authored"
  }[value];
}

const relationshipFilterLabels = {
  all: "All",
  review_requested: "Review requested",
  assigned: "Assigned",
  author: "Authored",
  none: "Available"
} as const;

const lifecycleFilterLabels = {
  active: "Active",
  open: "Open",
  draft: "Draft",
  closed: "Closed",
  merged: "Merged"
} as const;

const updatedFilterLabels = {
  any: "Any time",
  day: "Past 24 hours",
  week: "Past 7 days",
  month: "Past 30 days"
} as const;

export function AvailableWorkPanel({
  id,
  items,
  newItemIds = [],
  destinations,
  planningOptions,
  busyItemId = null,
  readOnly = false,
  loading = false,
  loadingMore = false,
  error = null,
  query = "",
  itemKind = "all",
  relationship = "all",
  organization = "all",
  repository = "all",
  lifecycle = "active",
  updated = "any",
  organizations = [],
  repositories = [],
  defaultDestinationLabel = "Braindump",
  hasMore = false,
  className,
  sourceNavigation,
  onAdd,
  onAddTo,
  onAddToPlanning,
  onRetry,
  onQueryChange,
  onItemKindChange,
  onRelationshipChange,
  onOrganizationChange,
  onRepositoryChange,
  onLifecycleChange,
  onUpdatedChange,
  onLoadMore,
  onItemDragStart,
  onClose,
  discussionsEnabled = false,
  footer
}: AvailableWorkPanelProps) {
  const destinationValuePrefix = "available-work-destination:";
  const addToOptions: TaskDayOption[] = [
    ...destinations.map((destination) => ({
      label: destination.label,
      value: `${destinationValuePrefix}${destination.id}`
    })),
    ...planningOptions
  ];
  const filteredRepositories =
    organization === "all"
      ? repositories
      : repositories.filter((candidate) => candidate.owner === organization);
  const activeFilterCount = [
    relationship !== "all",
    organization !== "all",
    repository !== "all",
    lifecycle !== "active",
    updated !== "any"
  ].filter(Boolean).length;
  const newItemIdSet = new Set(newItemIds);
  return (
    <SidePanel
      id={id}
      data-panel-kind="available-work"
      ariaLabel="GitHub available work"
      side="left"
      topNavigation={sourceNavigation}
      headerAction={
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className={cn(activeFilterCount > 0 && "bg-accent text-accent-foreground")}
                disabled={
                  !onRelationshipChange &&
                  !onOrganizationChange &&
                  !onRepositoryChange &&
                  !onLifecycleChange &&
                  !onUpdatedChange
                }
                aria-label={`Filter GitHub work, ${activeFilterCount === 0 ? "no additional filters" : `${activeFilterCount} active ${activeFilterCount === 1 ? "filter" : "filters"}`}`}
                aria-pressed={activeFilterCount > 0}
                data-filter-active={activeFilterCount > 0 || undefined}
              />
            }
          >
            <ListFilterIcon aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64" aria-label="Filter GitHub work">
            <DropdownMenuLabel>Additional filters</DropdownMenuLabel>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger icon={<UserRoundCheckIcon />}>
                <span className="min-w-0 flex-1">Relationship</span>
                <span className="max-w-28 truncate text-xs text-muted-foreground">
                  {relationshipFilterLabels[relationship]}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent aria-label="Relationship filter">
                <DropdownMenuRadioGroup
                  value={relationship}
                  onValueChange={(value) => onRelationshipChange?.(value as typeof relationship)}
                >
                  {Object.entries(relationshipFilterLabels).map(([value, label]) => (
                    <DropdownMenuRadioItem key={value} value={value} closeOnClick>
                      {value === "all" ? "All relationships" : label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger icon={<Building2Icon />}>
                <span className="min-w-0 flex-1">Organization</span>
                <span className="max-w-28 truncate text-xs text-muted-foreground">
                  {organization === "all" ? "All" : organization}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent aria-label="Organization filter">
                <DropdownMenuRadioGroup
                  value={organization}
                  onValueChange={(value) => onOrganizationChange?.(value)}
                >
                  <DropdownMenuRadioItem value="all" closeOnClick>
                    All organizations
                  </DropdownMenuRadioItem>
                  {organizations.map((value) => (
                    <DropdownMenuRadioItem key={value} value={value} closeOnClick>
                      {value}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger icon={<BookOpenIcon />}>
                <span className="min-w-0 flex-1">Repository</span>
                <span className="max-w-28 truncate text-xs text-muted-foreground">
                  {repository === "all" ? "All" : repository}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent aria-label="Repository filter">
                <DropdownMenuRadioGroup
                  value={repository}
                  onValueChange={(value) => onRepositoryChange?.(value)}
                >
                  <DropdownMenuRadioItem value="all" closeOnClick>
                    All repositories
                  </DropdownMenuRadioItem>
                  {filteredRepositories.map((candidate) => (
                    <DropdownMenuRadioItem
                      key={candidate.sourceContainer}
                      value={candidate.sourceContainer}
                      closeOnClick
                    >
                      {candidate.owner}/{candidate.name}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger icon={<CircleDotIcon />}>
                <span className="min-w-0 flex-1">Status</span>
                <span className="max-w-28 truncate text-xs text-muted-foreground">
                  {lifecycleFilterLabels[lifecycle]}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent aria-label="Status filter">
                <DropdownMenuRadioGroup
                  value={lifecycle}
                  onValueChange={(value) => onLifecycleChange?.(value as typeof lifecycle)}
                >
                  {Object.entries(lifecycleFilterLabels).map(([value, label]) => (
                    <DropdownMenuRadioItem key={value} value={value} closeOnClick>
                      {label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger icon={<CalendarDaysIcon />}>
                <span className="min-w-0 flex-1">Updated</span>
                <span className="max-w-28 truncate text-xs text-muted-foreground">
                  {updatedFilterLabels[updated]}
                </span>
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent aria-label="Updated filter">
                <DropdownMenuRadioGroup
                  value={updated}
                  onValueChange={(value) => onUpdatedChange?.(value as typeof updated)}
                >
                  {Object.entries(updatedFilterLabels).map(([value, label]) => (
                    <DropdownMenuRadioItem key={value} value={value} closeOnClick>
                      {label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </DropdownMenuContent>
        </DropdownMenu>
      }
      closeLabel="Collapse GitHub source"
      onClose={onClose}
      showHeader={false}
      surface="responsive"
      className={cn("md:min-w-72", className)}
      contentId={id ? `${id}-content` : undefined}
      contentClassName="scroll-fade gap-2 overflow-y-auto p-2.5"
    >
      <div className="grid gap-2 pb-1">
        <label>
          <span className="sr-only">Search available work</span>
          <Input
            type="search"
            value={query}
            placeholder="Search title, repository, or number"
            disabled={!onQueryChange}
            onChange={(event) => onQueryChange?.(event.currentTarget.value)}
          />
        </label>
        <Tabs.Root
          value={itemKind}
          onValueChange={(value) => {
            if (
              value === "all" ||
              value === "issue" ||
              value === "pull_request" ||
              (discussionsEnabled && value === "discussion")
            ) {
              onItemKindChange?.(value);
            }
          }}
        >
          <Tabs.List
            aria-label="GitHub work type"
            activateOnFocus
            className={cn(
              "grid rounded-lg bg-muted/70 p-1",
              discussionsEnabled ? "grid-cols-4" : "grid-cols-3"
            )}
          >
            <Tabs.Tab
              value="all"
              disabled={!onItemKindChange}
              className={cn(
                buttonVariants({ variant: "ghost", size: "sm" }),
                "min-w-0 px-2 text-xs data-[active]:bg-background data-[active]:shadow-sm"
              )}
            >
              All
            </Tabs.Tab>
            <Tabs.Tab
              value="issue"
              aria-label="Issues"
              disabled={!onItemKindChange}
              className={cn(
                buttonVariants({ variant: "ghost", size: "sm" }),
                "min-w-0 gap-1 px-2 text-xs data-[active]:bg-background data-[active]:shadow-sm"
              )}
            >
              <CircleDotIcon data-work-kind-icon="issue" aria-hidden="true" />
              Issues
            </Tabs.Tab>
            <Tabs.Tab
              value="pull_request"
              aria-label="Pull requests"
              disabled={!onItemKindChange}
              className={cn(
                buttonVariants({ variant: "ghost", size: "sm" }),
                "min-w-0 gap-1 px-2 text-xs data-[active]:bg-background data-[active]:shadow-sm"
              )}
            >
              <GitPullRequestIcon data-work-kind-icon="pull-request" aria-hidden="true" />
              PRs
            </Tabs.Tab>
            {discussionsEnabled ? (
              <Tabs.Tab
                value="discussion"
                aria-label="Discussions"
                disabled={!onItemKindChange}
                className={cn(
                  buttonVariants({ variant: "ghost", size: "sm" }),
                  "min-w-0 gap-1 px-2 text-xs data-[active]:bg-background data-[active]:shadow-sm"
                )}
              >
                <MessagesSquareIcon data-work-kind-icon="discussion" aria-hidden="true" />
                Discuss
              </Tabs.Tab>
            ) : null}
          </Tabs.List>
        </Tabs.Root>
      </div>
      {error ? (
        <div className="space-y-2 pb-3">
          <InlineError>{error}</InlineError>
          {onRetry ? (
            <Button type="button" size="sm" variant="outline" className="w-full" onClick={onRetry}>
              Retry
            </Button>
          ) : null}
        </div>
      ) : null}
      {loading && items.length === 0 ? (
        <p
          role="status"
          className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground"
        >
          Loading GitHub work…
        </p>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-dashed p-3 text-xs leading-5 text-muted-foreground">
          {query || itemKind !== "all" || activeFilterCount > 0
            ? "No available work matches these filters."
            : "Nothing available. Linked items stay with their tasks, including in Trash."}
        </p>
      ) : (
        <>
          <ul className="space-y-2">
            {items.map((item) => {
              const busy = item.id === busyItemId;
              const isNew = newItemIdSet.has(item.id);
              return (
                <li key={item.id}>
                  <article
                    draggable={Boolean(onItemDragStart) && !readOnly && !busy}
                    onDragStart={(event) => {
                      const target = event.target instanceof Element ? event.target : null;
                      if (target?.closest("a, button, input, [role='menuitem']")) {
                        event.preventDefault();
                        return;
                      }
                      onItemDragStart?.(item, event);
                    }}
                    data-available-work-item={item.id}
                    className="rounded-lg border bg-background p-3 outline-none focus-within:ring-2 focus-within:ring-ring"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <GithubWorkKindIcon itemKind={item.itemKind} />
                      <div className="min-w-0 flex-1">
                        <a
                          href={item.externalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="line-clamp-2 text-sm font-medium outline-none hover:underline focus-visible:underline"
                        >
                          {isNew ? <span className="sr-only">New item: </span> : null}
                          {item.title}
                        </a>
                        <p className="mt-1 text-[0.6875rem] leading-4 text-muted-foreground">
                          {item.repository.owner}/{item.repository.name}#{item.repository.number} ·{" "}
                          {githubWorkKindLabel(item.itemKind)} ·{" "}
                          {item.lifecycleState[0]!.toUpperCase() + item.lifecycleState.slice(1)} ·{" "}
                          {relationshipLabel(item.relationship)}
                          {item.stale ? " · Last confirmed data" : ""}
                        </p>
                      </div>
                      {isNew ? (
                        <span
                          data-available-work-new-item={item.id}
                          aria-hidden="true"
                          className="mt-1 inline-flex size-1.5 shrink-0 rounded-full bg-info ring-1 ring-background"
                        />
                      ) : null}
                    </div>
                    <div className="mt-3 flex items-center justify-end gap-1">
                      <TaskDayPicker
                        options={addToOptions}
                        onSelect={(value) => {
                          if (
                            typeof value === "string" &&
                            value.startsWith(destinationValuePrefix)
                          ) {
                            return onAddTo(item, value.slice(destinationValuePrefix.length));
                          }
                          return onAddToPlanning(item, value);
                        }}
                        trigger="icon"
                        triggerText="Add to…"
                        triggerLabel={`Add ${item.title} to another destination`}
                        title="Add to"
                        description={item.title}
                        customDateLabel="Choose a planned date"
                        selectionErrorMessage="The GitHub item could not be added. Try again."
                        disabled={readOnly || busy || item.stale || addToOptions.length === 0}
                        className="h-8 gap-1 px-2 text-xs font-normal text-foreground"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={readOnly || busy || item.stale}
                        aria-label={`${busy ? "Adding" : "Add"} ${item.title} to ${defaultDestinationLabel}`}
                        onClick={() => onAdd(item)}
                      >
                        {busy ? "Adding…" : "Add"}
                        {busy ? null : <ChevronRightIcon aria-hidden="true" />}
                      </Button>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
          {hasMore && onLoadMore ? (
            <Button
              type="button"
              variant="outline"
              className="mt-3 w-full"
              disabled={loadingMore}
              onClick={onLoadMore}
            >
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          ) : null}
        </>
      )}
      {footer}
    </SidePanel>
  );
}
