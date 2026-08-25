"use client";

import { Tabs } from "@base-ui/react/tabs";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleDotIcon,
  GitPullRequestIcon,
  ListFilterIcon
} from "lucide-react";
import type { DragEvent, ReactNode } from "react";

import { cn } from "../lib/utils";
import { Button, buttonVariants } from "./button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from "./dropdown-menu";
import { InlineError } from "./inline-error";
import { Input } from "./input";
import { SidePanel } from "./side-panel";

export type AvailableWorkItem = Readonly<{
  id: string;
  provider: "github";
  title: string;
  itemKind: "issue" | "pull_request";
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

export type AvailableWorkPanelProps = {
  id?: string;
  items: readonly AvailableWorkItem[];
  destinations: readonly AvailableWorkDestination[];
  busyItemId?: string | null;
  readOnly?: boolean;
  loading?: boolean;
  loadingMore?: boolean;
  error?: string | null;
  query?: string;
  itemKind?: "all" | AvailableWorkItem["itemKind"];
  relationship?: "all" | AvailableWorkItem["relationship"];
  defaultDestinationLabel?: string;
  hasMore?: boolean;
  className?: string;
  sourceNavigation?: ReactNode;
  onAdd: (item: AvailableWorkItem) => void;
  onAddTo: (item: AvailableWorkItem, destinationId: string) => void;
  onRetry?: () => void;
  onQueryChange?: (query: string) => void;
  onItemKindChange?: (itemKind: "all" | AvailableWorkItem["itemKind"]) => void;
  onRelationshipChange?: (relationship: "all" | AvailableWorkItem["relationship"]) => void;
  onLoadMore?: () => void;
  onItemDragStart?: (item: AvailableWorkItem, event: DragEvent<HTMLElement>) => void;
  onClose?: () => void;
  footer?: ReactNode;
};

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

export function AvailableWorkPanel({
  id,
  items,
  destinations,
  busyItemId = null,
  readOnly = false,
  loading = false,
  loadingMore = false,
  error = null,
  query = "",
  itemKind = "all",
  relationship = "all",
  defaultDestinationLabel = "Braindump",
  hasMore = false,
  className,
  sourceNavigation,
  onAdd,
  onAddTo,
  onRetry,
  onQueryChange,
  onItemKindChange,
  onRelationshipChange,
  onLoadMore,
  onItemDragStart,
  onClose,
  footer
}: AvailableWorkPanelProps) {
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
                className={cn(relationship !== "all" && "bg-accent text-accent-foreground")}
                disabled={!onRelationshipChange}
                aria-label={`Filter GitHub work, Relationship: ${relationshipFilterLabels[relationship]}`}
                aria-pressed={relationship !== "all"}
                data-filter-active={relationship !== "all" || undefined}
              />
            }
          >
            <ListFilterIcon aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" aria-label="Filter GitHub work">
            <DropdownMenuLabel>Relationship</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={relationship}
              onValueChange={(value) => onRelationshipChange?.(value as typeof relationship)}
            >
              {Object.entries(relationshipFilterLabels).map(([value, label]) => (
                <DropdownMenuRadioItem
                  key={value}
                  value={value}
                  closeOnClick
                  icon={<CircleDotIcon />}
                >
                  {value === "all" ? "All relationships" : label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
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
            if (value === "all" || value === "issue" || value === "pull_request") {
              onItemKindChange?.(value);
            }
          }}
        >
          <Tabs.List
            aria-label="GitHub work type"
            activateOnFocus
            className="grid grid-cols-3 rounded-lg bg-muted/70 p-1"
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
          {query || itemKind !== "all" || relationship !== "all"
            ? "No available work matches these filters."
            : "Nothing available. Linked items stay with their tasks, including in Trash."}
        </p>
      ) : (
        <>
          <ul className="space-y-2">
            {items.map((item) => {
              const Icon = item.itemKind === "issue" ? CircleDotIcon : GitPullRequestIcon;
              const busy = item.id === busyItemId;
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
                      <Icon
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <a
                          href={item.externalUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="line-clamp-2 text-sm font-medium outline-none hover:underline focus-visible:underline"
                        >
                          {item.title}
                        </a>
                        <p className="mt-1 text-[0.6875rem] leading-4 text-muted-foreground">
                          {item.repository.owner}/{item.repository.name}#{item.repository.number} ·{" "}
                          {item.itemKind === "pull_request" ? "Pull request" : "Issue"} ·{" "}
                          {item.lifecycleState[0]!.toUpperCase() + item.lifecycleState.slice(1)} ·{" "}
                          {relationshipLabel(item.relationship)}
                          {item.stale ? " · Last confirmed data" : ""}
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-end gap-1">
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              type="button"
                              size="xs"
                              variant="ghost"
                              disabled={readOnly || busy || item.stale || destinations.length === 0}
                              aria-label={`Add ${item.title} to another destination`}
                            />
                          }
                        >
                          Add to…
                          <ChevronDownIcon aria-hidden="true" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start">
                          {destinations.map((destination) => (
                            <DropdownMenuItem
                              key={destination.id}
                              onClick={() => onAddTo(item, destination.id)}
                            >
                              {destination.label}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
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
