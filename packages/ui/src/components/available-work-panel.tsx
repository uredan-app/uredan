"use client";

import { Tabs } from "@base-ui/react/tabs";
import {
  BookOpenIcon,
  Building2Icon,
  CalendarDaysIcon,
  ChevronRightIcon,
  CircleDotIcon,
  ClipboardListIcon,
  FolderIcon,
  GitPullRequestIcon,
  ListFilterIcon,
  MessagesSquareIcon,
  UserRoundCheckIcon
} from "lucide-react";
import { useEffect, useRef, type DragEvent, type ReactNode } from "react";

import { cn } from "../lib/utils";
import { Button, buttonVariants } from "./button";
import { AzureDevOpsWorkFilters } from "./available-work-azure-devops-filters";
import { LinearWorkFilters } from "./available-work-linear-filters";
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

export type GithubAvailableWorkItem = Readonly<{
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

/** Retained compatibility name for the original GitHub presentation. */
export type AvailableWorkItem = GithubAvailableWorkItem;
export type LinearAvailableWorkItem = Readonly<{
  id: string;
  provider: "linear";
  title: string;
  itemKind: "issue" | "project";
  identifier: string | null;
  workspace: { id: string; name: string };
  teams: readonly { id: string; key: string; name: string }[];
  project: { id: string; name: string } | null;
  parentIdentifier: string | null;
  providerState: {
    name: string;
    type: Exclude<LinearAvailableWorkFilters["state"], "active" | "all">;
  };
  relationships: readonly ("assigned" | "author" | "lead" | "member")[];
  priority: number | null;
  estimatePoints: number | null;
  dueDate: string | null;
  startDate:
    | { kind: "exact"; value: string }
    | { kind: "timeframe"; label: string; precision: "month" | "quarter" | "half_year" | "year" }
    | null;
  targetDate:
    | { kind: "exact"; value: string }
    | { kind: "timeframe"; label: string; precision: "month" | "quarter" | "half_year" | "year" }
    | null;
  archivedAt: string | null;
  accountLabels: readonly string[];
  externalUrl: string | null;
  stale: boolean;
  captureHandle: string | null;
}>;
export type AzureDevOpsAvailableWorkItem = Readonly<{
  id: string;
  provider: "azure_devops";
  title: string;
  itemKind: "work_item" | "pull_request";
  number: number;
  typeLabel: string;
  state: Readonly<{
    label: string;
    category:
      "proposed" | "in_progress" | "resolved" | "active" | "completed" | "removed" | "abandoned";
  }>;
  draft: boolean;
  relationship: "none" | "assigned" | "author" | "review_requested";
  organization: Readonly<{ id: string; name: string }>;
  project: Readonly<{ id: string; name: string }>;
  repository: Readonly<{ id: string; name: string }> | null;
  accountLabels: readonly string[];
  externalUrl: string;
  stale: boolean;
}>;
export type AvailableWorkSourceItem =
  GithubAvailableWorkItem | LinearAvailableWorkItem | AzureDevOpsAvailableWorkItem;
export type AzureDevOpsAvailableWorkFilters = Readonly<{
  itemKind: "all" | "work_item" | "pull_request";
  connectionId: string;
  organizationId: string;
  projectId: string;
  repositoryId: string;
  workItemType: string;
  state: "active" | "proposed" | "in_progress" | "resolved" | "draft";
  relationship: "all" | "none" | "assigned" | "author" | "review_requested";
  updated: "any" | "day" | "week" | "month";
}>;
export type AzureDevOpsAvailableWorkRefinements = Readonly<{
  filters: AzureDevOpsAvailableWorkFilters;
  accounts: readonly { connectionId: string; label: string; state: "healthy" | "degraded" }[];
  organizations: readonly { id: string; name: string }[];
  projects: readonly { id: string; organizationId: string; name: string }[];
  repositories: readonly { id: string; projectId: string; name: string }[];
  workItemTypes: readonly string[];
  /** Directions enabled by the Boards and Repos switches. */
  itemKinds: readonly ("work_item" | "pull_request")[];
  loading?: boolean;
  onChange: (patch: Partial<AzureDevOpsAvailableWorkFilters>) => void;
}>;
export type LinearAvailableWorkFilters = Readonly<{
  itemKind: "all" | "issue" | "project";
  workspaceId: string;
  connectionId: string;
  teamId: string;
  projectId: string;
  unprojectedOnly: boolean;
  state:
    | "active"
    | "all"
    | "triage"
    | "backlog"
    | "unstarted"
    | "started"
    | "planned"
    | "paused"
    | "completed"
    | "canceled"
    | "unknown";
  relationship: "all" | "none" | "assigned" | "author" | "lead" | "member";
  subIssues: "all" | "parents" | "sub_issues";
  includeArchived: boolean;
  updated: "any" | "day" | "week" | "month";
  facetQuery: string;
}>;
export type LinearAvailableWorkRefinements = Readonly<{
  filters: LinearAvailableWorkFilters;
  workspaces: readonly { id: string; name: string }[];
  accounts: readonly { connectionId: string; workspaceId: string; label: string; state: string }[];
  teams: readonly { id: string; workspaceId: string; key: string; name: string }[];
  projects: readonly { id: string; workspaceId: string; name: string }[];
  limited: { teams: boolean; projects: boolean };
  loading?: boolean;
  onChange: (patch: Partial<LinearAvailableWorkFilters>) => void;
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

export type AvailableWorkCaptureState = Readonly<{
  title: string;
  destinationLabel: string;
  status: "adding" | "checking" | "unknown";
}>;
const EMPTY_CAPTURE_STATES: Readonly<Record<string, AvailableWorkCaptureState>> = {};

export type AvailableWorkPanelProps<T extends AvailableWorkSourceItem = GithubAvailableWorkItem> = {
  id?: string;
  provider?: T["provider"];
  items: readonly T[];
  linear?: LinearAvailableWorkRefinements;
  azureDevOps?: AzureDevOpsAvailableWorkRefinements;
  newItemIds?: readonly string[];
  destinations: readonly AvailableWorkDestination[];
  planningOptions: readonly TaskDayOption[];
  busyItemId?: string | null;
  busyItemIds?: readonly string[];
  rowErrors?: Readonly<Record<string, string | undefined>>;
  captureStates?: Readonly<Record<string, AvailableWorkCaptureState>>;
  defaultDestinationAvailable?: boolean;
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
  onAdd: (item: T) => void | Promise<void>;
  onAddTo: (item: T, destinationId: string) => void | Promise<void>;
  onAddToPlanning: (item: T, value: TaskDayValue) => void | Promise<void>;
  onRetry?: () => void;
  onRetryCapture?: (itemId: string) => void | Promise<void>;
  onQueryChange?: (query: string) => void;
  onItemKindChange?: (itemKind: "all" | AvailableWorkItem["itemKind"]) => void;
  onRelationshipChange?: (relationship: "all" | AvailableWorkItem["relationship"]) => void;
  onOrganizationChange?: (organization: "all" | string) => void;
  onRepositoryChange?: (repository: "all" | string) => void;
  onLifecycleChange?: (lifecycle: "active" | AvailableWorkItem["lifecycleState"]) => void;
  onUpdatedChange?: (updated: "any" | "day" | "week" | "month") => void;
  onLoadMore?: () => void;
  onItemDragStart?: (item: T, event: DragEvent<HTMLElement>) => void;
  onClose?: () => void;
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

const githubKindTabClassName = cn(
  buttonVariants({ variant: "ghost", size: "sm" }),
  "min-w-0 flex-1 gap-1 px-1.5 text-xs data-[active]:bg-background data-[active]:shadow-sm"
);

function relationshipLabel(value: AvailableWorkItem["relationship"]): string {
  return {
    none: "Available",
    assigned: "Assigned",
    review_requested: "Review requested",
    author: "Authored"
  }[value];
}

const azureRelationshipLabels = {
  none: null,
  assigned: "Assigned to me",
  author: "Created by me",
  review_requested: "Review requested"
} as const;

function WorkItemContext({ item }: { item: AvailableWorkSourceItem }) {
  if (item.provider === "azure_devops") {
    const location = [item.organization.name, item.project.name, item.repository?.name]
      .filter(Boolean)
      .join(" · ");
    const relationship =
      item.itemKind === "pull_request" && item.relationship === "author"
        ? "Authored"
        : azureRelationshipLabels[item.relationship];
    return (
      <div className="mt-1 space-y-1 text-[0.6875rem] leading-4 text-muted-foreground">
        <p className="truncate" title={location}>
          {location}
        </p>
        <p>
          {item.itemKind === "pull_request"
            ? `Pull request #${item.number}`
            : `${item.typeLabel} #${item.number}`}{" "}
          · {item.state.label}
          {item.draft ? " · Draft" : ""}
          {relationship ? ` · ${relationship}` : ""}
          {item.stale ? " · Last confirmed data" : ""}
        </p>
      </div>
    );
  }
  if (item.provider === "github")
    return (
      <p className="mt-1 text-[0.6875rem] leading-4 text-muted-foreground">
        {item.repository.owner}/{item.repository.name}#{item.repository.number} ·{" "}
        {githubWorkKindLabel(item.itemKind)} ·{" "}
        {item.lifecycleState[0]!.toUpperCase() + item.lifecycleState.slice(1)} ·{" "}
        {relationshipLabel(item.relationship)}
        {item.stale ? " · Last confirmed data" : ""}
      </p>
    );
  const roles = {
    assigned: "Assigned",
    author: "Authored",
    lead: "Project lead",
    member: "Project member"
  };
  const teamContext = item.teams
    .slice(0, 2)
    .map(({ key }) => key)
    .join(", ");
  const priority =
    item.priority === null || item.priority === 0
      ? null
      : [
          "No source priority",
          "Source priority: Urgent",
          "Source priority: High",
          "Source priority: Normal",
          "Source priority: Low"
        ][item.priority];
  const date = (value: LinearAvailableWorkItem["targetDate"]) =>
    value ? (value.kind === "exact" ? value.value : value.label) : null;
  const details = [
    item.estimatePoints === null
      ? null
      : `${item.estimatePoints} ${item.estimatePoints === 1 ? "point" : "points"}`,
    priority,
    item.dueDate ? `Source due: ${item.dueDate}` : null,
    item.startDate ? `Source start: ${date(item.startDate)}` : null,
    item.targetDate ? `Source target: ${date(item.targetDate)}` : null
  ].filter(Boolean);
  return (
    <div className="mt-1 space-y-1 text-[0.6875rem] leading-4 text-muted-foreground">
      <p
        className="truncate"
        title={[
          item.workspace.name,
          item.teams.map(({ name }) => name).join(", "),
          item.project?.name
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        {item.workspace.name} · {teamContext}
        {item.teams.length > 2 ? ` +${item.teams.length - 2} teams` : ""}
        {item.project ? ` · ${item.project.name}` : ""}
      </p>
      <p>
        {item.identifier ? `${item.identifier} · ` : ""}
        {item.itemKind === "project" ? "Project" : "Issue"} · {item.providerState.name}
        {item.relationships.length
          ? ` · ${item.relationships.map((value) => roles[value]).join(", ")}`
          : ""}
        {item.archivedAt ? " · Archived" : ""}
        {item.providerState.type === "unknown"
          ? " · Unsupported source status"
          : item.stale || !item.captureHandle
            ? " · Source needs confirmation"
            : ""}
      </p>
      {item.parentIdentifier ? <p>Sub-issue of {item.parentIdentifier}</p> : null}
      {details.length ? <p>{details.join(" · ")}</p> : null}
      {item.itemKind === "project" ? <p>Add creates one linked planning task.</p> : null}
    </div>
  );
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

export function AvailableWorkPanel<T extends AvailableWorkSourceItem = GithubAvailableWorkItem>({
  id,
  provider = "github",
  items,
  linear,
  azureDevOps,
  newItemIds = [],
  destinations,
  planningOptions,
  busyItemId = null,
  busyItemIds = [],
  rowErrors = {},
  captureStates = EMPTY_CAPTURE_STATES,
  defaultDestinationAvailable = true,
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
  onRetryCapture,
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
  footer
}: AvailableWorkPanelProps<T>) {
  const providerLabel =
    provider === "linear" ? "Linear" : provider === "azure_devops" ? "Azure DevOps" : "GitHub";
  const itemIds = new Set(items.map(({ id }) => id));
  const hiddenCaptures = Object.entries(captureStates).filter(([id]) => !itemIds.has(id));
  const searchRef = useRef<HTMLInputElement>(null);
  const focusedRow = useRef<string | null>(null);
  const previousIds = useRef([...items.map(({ id }) => id), ...hiddenCaptures.map(([id]) => id)]);
  const previousRows = useRef(new Set(items.map(({ id }) => id)));
  const panelRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const previous = previousIds.current;
    const previousRowIds = previousRows.current;
    const focused = focusedRow.current;
    const ids = [
      ...items.map(({ id }) => id),
      ...Object.keys(captureStates).filter((id) => !items.some((item) => item.id === id))
    ];
    previousIds.current = ids;
    const rowIds = new Set(items.map(({ id }) => id));
    previousRows.current = rowIds;
    if (!focused || (ids.includes(focused) && previousRowIds.has(focused) === rowIds.has(focused)))
      return;
    focusedRow.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const index = previous.indexOf(focused);
    const next = ids.includes(focused)
      ? focused
      : ids[Math.min(Math.max(0, index), ids.length - 1)];
    const row = next
      ? [
          ...(panelRef.current?.querySelectorAll<HTMLElement>("[data-available-work-item]") ?? [])
        ].find((element) => element.dataset.availableWorkItem === next)
      : null;
    const target = row?.querySelector<HTMLElement>("a,button:not(:disabled)") ?? searchRef.current;
    if (target && !(target instanceof HTMLInputElement && target.disabled)) target.focus();
    else panelRef.current?.focus();
  }, [captureStates, items]);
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
  const githubFilterCount = [
    relationship !== "all",
    organization !== "all",
    repository !== "all",
    lifecycle !== "active",
    updated !== "any"
  ].filter(Boolean).length;
  const activeFilterCount =
    provider === "azure_devops" && azureDevOps
      ? [
          azureDevOps.filters.connectionId !== "all",
          azureDevOps.filters.organizationId !== "all",
          azureDevOps.filters.projectId !== "all",
          azureDevOps.filters.repositoryId !== "all",
          azureDevOps.filters.workItemType !== "all",
          azureDevOps.filters.state !== "active",
          azureDevOps.filters.relationship !== "all",
          azureDevOps.filters.updated !== "any"
        ].filter(Boolean).length
      : provider === "linear" && linear
        ? [
            linear.filters.workspaceId !== "all",
            linear.filters.connectionId !== "all",
            linear.filters.teamId !== "all",
            linear.filters.projectId !== "all",
            linear.filters.unprojectedOnly,
            linear.filters.state !== "active",
            linear.filters.relationship !== "all",
            linear.filters.subIssues !== "all",
            linear.filters.includeArchived,
            linear.filters.updated !== "any"
          ].filter(Boolean).length
        : githubFilterCount;
  const displayedKind =
    provider === "linear"
      ? (linear?.filters.itemKind ?? "all")
      : provider === "azure_devops"
        ? (azureDevOps?.filters.itemKind ?? "all")
        : itemKind;
  const newItemIdSet = new Set(newItemIds);
  const filterTrigger = (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      className={cn(activeFilterCount > 0 && "bg-accent text-accent-foreground")}
      disabled={
        provider === "linear"
          ? !linear
          : provider === "azure_devops"
            ? !azureDevOps
            : !onRelationshipChange &&
              !onOrganizationChange &&
              !onRepositoryChange &&
              !onLifecycleChange &&
              !onUpdatedChange
      }
      aria-label={`Filter ${providerLabel} work, ${activeFilterCount === 0 ? "no additional filters" : `${activeFilterCount} active ${activeFilterCount === 1 ? "filter" : "filters"}`}`}
      aria-pressed={activeFilterCount > 0}
      data-filter-active={activeFilterCount > 0 || undefined}
    >
      <ListFilterIcon aria-hidden="true" />
    </Button>
  );
  return (
    <SidePanel
      id={id}
      tabIndex={-1}
      onFocusCapture={(event) => {
        panelRef.current = event.currentTarget;
        // A portaled picker still belongs to the focused row.
        if (!event.currentTarget.contains(event.target)) return;
        focusedRow.current =
          event.target instanceof Element
            ? (event.target.closest<HTMLElement>("[data-available-work-item]")?.dataset
                .availableWorkItem ?? null)
            : null;
      }}
      data-panel-kind="available-work"
      ariaLabel={`${providerLabel} available work`}
      side="left"
      topNavigation={sourceNavigation}
      headerAction={
        provider === "linear" ? (
          <LinearWorkFilters refinements={linear} trigger={filterTrigger} />
        ) : provider === "azure_devops" ? (
          <AzureDevOpsWorkFilters refinements={azureDevOps} trigger={filterTrigger} />
        ) : (
          <DropdownMenu>
            <DropdownMenuTrigger render={filterTrigger} />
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
        )
      }
      closeLabel={`Collapse ${providerLabel} source`}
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
            ref={searchRef}
            type="search"
            maxLength={provider === "github" ? undefined : 200}
            value={query}
            placeholder={
              provider === "linear"
                ? "Search title or identifier"
                : provider === "azure_devops"
                  ? "Search title or number"
                  : "Search title, repository, or number"
            }
            disabled={!onQueryChange}
            onChange={(event) => onQueryChange?.(event.currentTarget.value)}
          />
        </label>
        <Tabs.Root
          value={displayedKind}
          onValueChange={(value) => {
            if (provider === "azure_devops") {
              if (value === "all" || value === "work_item" || value === "pull_request")
                azureDevOps?.onChange({
                  itemKind: value,
                  ...(value === "pull_request"
                    ? {
                        workItemType: "all",
                        ...(["proposed", "in_progress", "resolved"].includes(
                          azureDevOps.filters.state
                        )
                          ? { state: "active" as const }
                          : {}),
                        ...(azureDevOps.filters.relationship === "assigned"
                          ? { relationship: "all" as const }
                          : {})
                      }
                    : value === "work_item"
                      ? {
                          repositoryId: "all",
                          ...(azureDevOps.filters.state === "draft"
                            ? { state: "active" as const }
                            : {}),
                          ...(azureDevOps.filters.relationship === "review_requested"
                            ? { relationship: "all" as const }
                            : {})
                        }
                      : {})
                });
              return;
            }
            if (provider === "linear") {
              if (value === "all" || value === "issue" || value === "project")
                linear?.onChange({
                  itemKind: value,
                  ...(value === "project"
                    ? {
                        projectId: "all",
                        unprojectedOnly: false,
                        subIssues: "all",
                        ...(linear.filters.relationship === "assigned"
                          ? { relationship: "all" as const }
                          : {}),
                        ...(["triage", "unstarted"].includes(linear.filters.state)
                          ? { state: "active" as const }
                          : {})
                      }
                    : value === "issue"
                      ? {
                          ...(["lead", "member"].includes(linear.filters.relationship)
                            ? { relationship: "all" as const }
                            : {}),
                          ...(["planned", "paused"].includes(linear.filters.state)
                            ? { state: "active" as const }
                            : {})
                        }
                      : {})
                });
              return;
            }
            if (
              value === "all" ||
              value === "issue" ||
              value === "pull_request" ||
              value === "discussion"
            ) {
              onItemKindChange?.(value);
            }
          }}
        >
          <Tabs.List
            aria-label={`${providerLabel} work type`}
            activateOnFocus
            className="flex min-w-0 rounded-lg bg-muted/70 p-1"
          >
            <Tabs.Tab
              value="all"
              disabled={
                provider === "linear"
                  ? !linear
                  : provider === "azure_devops"
                    ? !azureDevOps
                    : !onItemKindChange
              }
              className={githubKindTabClassName}
            >
              <span className="truncate">All</span>
            </Tabs.Tab>
            {provider === "azure_devops" ? (
              <>
                <Tabs.Tab
                  value="work_item"
                  aria-label="Work items"
                  disabled={!azureDevOps?.itemKinds.includes("work_item")}
                  className={githubKindTabClassName}
                >
                  <ClipboardListIcon data-work-kind-icon="work-item" aria-hidden="true" />
                  <span className="truncate">Items</span>
                </Tabs.Tab>
                <Tabs.Tab
                  value="pull_request"
                  aria-label="PRs, Pull requests"
                  disabled={!azureDevOps?.itemKinds.includes("pull_request")}
                  className={githubKindTabClassName}
                >
                  <GitPullRequestIcon data-work-kind-icon="pull-request" aria-hidden="true" />
                  <span className="truncate">PRs</span>
                </Tabs.Tab>
              </>
            ) : null}
            {provider === "azure_devops" ? null : (
              <Tabs.Tab
                value="issue"
                aria-label="Issues"
                disabled={provider === "linear" ? !linear : !onItemKindChange}
                className={githubKindTabClassName}
              >
                <CircleDotIcon data-work-kind-icon="issue" aria-hidden="true" />
                <span className="truncate">Issues</span>
              </Tabs.Tab>
            )}
            {provider === "azure_devops" ? null : provider === "linear" ? (
              <Tabs.Tab
                value="project"
                aria-label="Projects"
                disabled={!linear}
                className={githubKindTabClassName}
              >
                <FolderIcon data-work-kind-icon="project" aria-hidden="true" />
                <span className="truncate">Projects</span>
              </Tabs.Tab>
            ) : (
              <>
                <Tabs.Tab
                  value="pull_request"
                  aria-label="PRs, Pull requests"
                  disabled={!onItemKindChange}
                  className={githubKindTabClassName}
                >
                  <GitPullRequestIcon data-work-kind-icon="pull-request" aria-hidden="true" />
                  <span className="truncate">PRs</span>
                </Tabs.Tab>
                <Tabs.Tab
                  value="discussion"
                  aria-label="Discuss, Discussions"
                  disabled={!onItemKindChange}
                  className={githubKindTabClassName}
                >
                  <MessagesSquareIcon data-work-kind-icon="discussion" aria-hidden="true" />
                  <span className="truncate">Discuss</span>
                </Tabs.Tab>
              </>
            )}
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
          Loading {providerLabel} work…
        </p>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-dashed p-3 text-xs leading-5 text-muted-foreground">
          {query || displayedKind !== "all" || activeFilterCount > 0
            ? "No available work matches these filters."
            : "Nothing available. Linked items stay with their tasks, including in Trash."}
        </p>
      ) : (
        <>
          <ul className="space-y-2">
            {items.map((item) => {
              const capture = captureStates[item.id];
              const retrying = capture?.status === "unknown";
              const busy =
                item.id === busyItemId ||
                busyItemIds.includes(item.id) ||
                Boolean(capture && capture.status !== "unknown");
              const isNew = newItemIdSet.has(item.id);
              const capturable =
                !item.stale &&
                (item.provider !== "linear" ||
                  (Boolean(item.captureHandle) && item.providerState.type !== "unknown"));
              return (
                <li key={item.id}>
                  <article
                    draggable={
                      Boolean(onItemDragStart) && !readOnly && !busy && !capture && capturable
                    }
                    onDragStart={(event) => {
                      if (readOnly || busy || capture || !capturable) {
                        event.preventDefault();
                        return;
                      }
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
                      {item.provider === "github" ? (
                        <GithubWorkKindIcon itemKind={item.itemKind} />
                      ) : item.provider === "azure_devops" ? (
                        item.itemKind === "pull_request" ? (
                          <GitPullRequestIcon
                            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                        ) : (
                          <ClipboardListIcon
                            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                        )
                      ) : item.itemKind === "project" ? (
                        <FolderIcon
                          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      ) : (
                        <CircleDotIcon
                          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        {item.externalUrl ? (
                          <a
                            href={item.externalUrl}
                            aria-label={
                              item.provider === "github"
                                ? undefined
                                : `${isNew ? "New item: " : ""}Open ${item.title} in ${providerLabel}`
                            }
                            target="_blank"
                            rel="noreferrer"
                            className="line-clamp-2 text-sm font-medium outline-none hover:underline focus-visible:underline"
                          >
                            {isNew ? <span className="sr-only">New item: </span> : null}
                            {item.title}
                          </a>
                        ) : (
                          <p className="line-clamp-2 text-sm font-medium">
                            {isNew ? <span className="sr-only">New item: </span> : null}
                            {item.title}
                          </p>
                        )}
                        <WorkItemContext item={item} />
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
                        triggerLabel={`Add to another destination for ${item.title}`}
                        title="Add to"
                        description={item.title}
                        customDateLabel="Choose a planned date"
                        selectionErrorMessage={`The ${providerLabel} item could not be added. Try again.`}
                        disabled={
                          readOnly ||
                          busy ||
                          Boolean(capture) ||
                          !capturable ||
                          addToOptions.length === 0
                        }
                        className="h-8 gap-1 px-2 text-xs font-normal text-foreground"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={
                          readOnly ||
                          busy ||
                          (retrying ? !onRetryCapture : !capturable || !defaultDestinationAvailable)
                        }
                        aria-label={`${capture?.status === "checking" ? "Checking capture of" : retrying ? "Retry capture of" : busy ? "Adding" : "Add"} ${item.title} to ${capture?.destinationLabel ?? defaultDestinationLabel}`}
                        onClick={() => (retrying ? onRetryCapture?.(item.id) : onAdd(item))}
                      >
                        {capture?.status === "checking"
                          ? "Checking…"
                          : retrying
                            ? "Retry capture"
                            : busy
                              ? "Adding…"
                              : "Add"}
                        {busy || retrying ? null : <ChevronRightIcon aria-hidden="true" />}
                      </Button>
                    </div>
                    {capture ? (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Original destination: {capture.destinationLabel}.
                      </p>
                    ) : null}
                    {rowErrors[item.id] ? (
                      <div className="mt-2">
                        <InlineError>{rowErrors[item.id]}</InlineError>
                      </div>
                    ) : null}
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
      {!defaultDestinationAvailable && !readOnly && items.length > 0 ? (
        <p className="text-xs leading-5 text-muted-foreground">
          Choose Add to… to select a destination in this view.
        </p>
      ) : null}
      {hiddenCaptures.length > 0 ? (
        <section aria-label="Capture status" className="space-y-2">
          {hiddenCaptures.map(([id, capture]) => (
            <article
              key={id}
              data-available-work-item={id}
              className="rounded-lg border bg-background p-3"
            >
              <p role="status" className="break-words text-xs leading-5">
                {capture.status === "unknown"
                  ? "Unconfirmed capture of"
                  : capture.status === "checking"
                    ? "Checking capture of"
                    : "Adding"}{" "}
                {capture.title} to {capture.destinationLabel}.
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="mt-2"
                disabled={readOnly || capture.status !== "unknown" || !onRetryCapture}
                aria-label={`${capture.status === "unknown" ? "Retry capture of" : capture.status === "checking" ? "Checking capture of" : "Adding"} ${capture.title} to ${capture.destinationLabel}`}
                onClick={() => onRetryCapture?.(id)}
              >
                {capture.status === "checking"
                  ? "Checking…"
                  : capture.status === "adding"
                    ? "Adding…"
                    : "Retry capture"}
              </Button>
            </article>
          ))}
        </section>
      ) : null}
      {footer}
    </SidePanel>
  );
}
