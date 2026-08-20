"use client";

import { ChevronDownIcon, CircleDotIcon, GitPullRequestIcon, XIcon } from "lucide-react";
import type { DragEvent, ReactNode } from "react";

import { cn } from "../lib/utils";
import { Button } from "./button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from "./dropdown-menu";
import { InlineError } from "./inline-error";
import { GitHubIcon } from "./github-icon";
import { Input } from "./input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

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
  hasMore?: boolean;
  className?: string;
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
  hasMore = false,
  className,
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
    <section
      id={id}
      aria-labelledby="available-work-heading"
      className={cn("rounded-xl border bg-card/95 p-3", className)}
    >
      <div className="flex items-center justify-between gap-2 px-1 py-1">
        <div className="flex items-center gap-2">
          <GitHubIcon className="size-4" />
          <h2 id="available-work-heading" className="text-sm font-semibold">
            Available work
          </h2>
        </div>
        {onClose ? (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Close Available work"
            onClick={onClose}
          >
            <XIcon aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      <p className="px-1 pb-2 text-xs leading-5 text-muted-foreground">
        Active GitHub items not yet linked to a task.
      </p>
      <div className="grid gap-2 pb-3">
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
        <div className="grid grid-cols-2 gap-2">
          <Select
            value={itemKind}
            onValueChange={(value) => onItemKindChange?.(value as typeof itemKind)}
          >
            <SelectTrigger aria-label="Filter by item type" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              <SelectItem value="all">All types</SelectItem>
              <SelectItem value="issue">Issues</SelectItem>
              <SelectItem value="pull_request">Pull requests</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={relationship}
            onValueChange={(value) => onRelationshipChange?.(value as typeof relationship)}
          >
            <SelectTrigger aria-label="Filter by relationship" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              <SelectItem value="all">All relationships</SelectItem>
              <SelectItem value="review_requested">Review requested</SelectItem>
              <SelectItem value="assigned">Assigned</SelectItem>
              <SelectItem value="author">Authored</SelectItem>
              <SelectItem value="none">Available</SelectItem>
            </SelectContent>
          </Select>
        </div>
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
                    <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={readOnly || busy || item.stale}
                        onClick={() => onAdd(item)}
                      >
                        {busy ? "Adding…" : "Add"}
                      </Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={readOnly || busy || item.stale || destinations.length === 0}
                              aria-label={`Add ${item.title} to another destination`}
                            />
                          }
                        >
                          Add to…
                          <ChevronDownIcon aria-hidden="true" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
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
      {footer ?? (
        <a
          href="/settings/integrations"
          className="mt-3 inline-flex min-h-11 items-center px-1 text-xs font-medium text-muted-foreground underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8"
        >
          Manage connections
        </a>
      )}
    </section>
  );
}
