"use client";

import {
  Building2Icon,
  CalendarDaysIcon,
  CircleDotIcon,
  FolderIcon,
  LayersIcon,
  UsersIcon
} from "lucide-react";
import { useRef, type ReactElement, type ReactNode } from "react";

import type {
  LinearAvailableWorkFilters,
  LinearAvailableWorkRefinements
} from "./available-work-panel";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "./popover";
import { Select, SelectContent, SelectItem, SelectTrigger } from "./select";

/** One labelled filter select inside an Available work filter popover. */
export function AvailableWorkFilterChoice({
  label,
  icon,
  value,
  choices,
  fallback,
  disabled = false,
  onChange
}: {
  label: string;
  icon: ReactNode;
  value: string;
  choices: readonly { id: string; label: string }[];
  fallback?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const selected = choices.find(({ id }) => id === value)?.label ?? fallback ?? "Selected";
  return (
    <Select
      disabled={disabled}
      value={value}
      onValueChange={(value) => value !== null && onChange(value)}
    >
      <SelectTrigger
        aria-label={label}
        className="w-full min-w-0 gap-2 border-0 bg-transparent px-2 data-[size=default]:h-11 md:data-[size=default]:h-9"
      >
        <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center [&_svg]:size-4">
          {icon}
        </span>
        <span className="min-w-0 flex-1 text-left text-xs">{label}</span>
        <span className="max-w-28 truncate text-xs text-muted-foreground">{selected}</span>
      </SelectTrigger>
      <SelectContent listLabel={`${label} filter`} align="end" alignItemWithTrigger={false}>
        {!choices.some(({ id }) => id === value) ? (
          <SelectItem value={value} disabled>
            {selected}
          </SelectItem>
        ) : null}
        {choices.map(({ id, label }) => (
          <SelectItem key={id} value={id}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
const states: Record<LinearAvailableWorkFilters["state"], string> = {
  active: "Active",
  all: "All statuses",
  triage: "Triage",
  backlog: "Backlog",
  unstarted: "Not started",
  started: "In progress",
  planned: "Planned",
  paused: "Paused",
  completed: "Completed",
  canceled: "Canceled",
  unknown: "Unknown status"
};
const relationships: Record<LinearAvailableWorkFilters["relationship"], string> = {
  all: "All relationships",
  none: "No relationship",
  assigned: "Assigned",
  author: "Authored",
  lead: "Project lead",
  member: "Project member"
};
const subIssues: Record<LinearAvailableWorkFilters["subIssues"], string> = {
  all: "Include sub-issues",
  parents: "Exclude sub-issues",
  sub_issues: "Only sub-issues"
};
const updated: Record<LinearAvailableWorkFilters["updated"], string> = {
  any: "Any time",
  day: "Past 24 hours",
  week: "Past 7 days",
  month: "Past 30 days"
};
const choices = (labels: Record<string, string>) =>
  Object.entries(labels).map(([id, label]) => ({ id, label }));

/** A filter form at the existing shared panel trigger. */
export function LinearWorkFilters({
  refinements: r,
  trigger
}: {
  refinements?: LinearAvailableWorkRefinements;
  trigger: ReactElement;
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  if (!r) return trigger;
  const f = r.filters;
  const withinWorkspace = (item: { workspaceId: string }) =>
    f.workspaceId === "all" || item.workspaceId === f.workspaceId;
  return (
    <Popover>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        align="end"
        initialFocus={searchRef}
        className="max-h-[min(36rem,80dvh,var(--available-height))] w-72 overflow-y-auto p-2"
      >
        <PopoverTitle className="px-2 py-1.5">Filter Linear work</PopoverTitle>
        <div className="px-2 py-1.5">
          <label className="block text-xs text-muted-foreground">
            Search teams and projects
            <Input
              ref={searchRef}
              type="search"
              maxLength={200}
              className="mt-1 h-11 md:h-9"
              value={f.facetQuery}
              onChange={(event) => r.onChange({ facetQuery: event.currentTarget.value })}
            />
          </label>
          {r.loading ? (
            <p role="status" className="mt-1 text-xs text-muted-foreground">
              Loading choices…
            </p>
          ) : null}
          {r.limited.teams || r.limited.projects ? (
            <p className="mt-1 text-xs text-muted-foreground">
              First 100 choices shown. Search names to find more.
            </p>
          ) : null}
        </div>
        <AvailableWorkFilterChoice
          label="Workspace"
          icon={<Building2Icon />}
          value={f.workspaceId}
          fallback="Selected workspace"
          choices={[
            { id: "all", label: "All workspaces" },
            ...r.workspaces.map(({ id, name }) => ({ id, label: name }))
          ]}
          onChange={(workspaceId) =>
            r.onChange({ workspaceId, connectionId: "all", teamId: "all", projectId: "all" })
          }
        />
        <AvailableWorkFilterChoice
          label="Account"
          icon={<UsersIcon />}
          value={f.connectionId}
          fallback="Selected account"
          choices={[
            { id: "all", label: "All accounts" },
            ...r.accounts.filter(withinWorkspace).map(({ connectionId, label, state }) => ({
              id: connectionId,
              label:
                state === "healthy"
                  ? label
                  : `${label} (${state === "paused" ? "Paused" : "Needs attention"})`
            }))
          ]}
          onChange={(connectionId) => r.onChange({ connectionId })}
        />
        <AvailableWorkFilterChoice
          label="Team"
          icon={<LayersIcon />}
          value={f.teamId}
          fallback="Selected team"
          choices={[
            { id: "all", label: "All teams" },
            ...r.teams
              .filter(withinWorkspace)
              .map(({ id, key, name }) => ({ id, label: `${key} · ${name}` }))
          ]}
          onChange={(teamId) => r.onChange({ teamId })}
        />
        <AvailableWorkFilterChoice
          label="Project"
          disabled={f.itemKind === "project"}
          icon={<FolderIcon />}
          value={f.projectId}
          fallback="Selected project"
          choices={[
            { id: "all", label: "All projects" },
            ...r.projects.filter(withinWorkspace).map(({ id, name }) => ({ id, label: name }))
          ]}
          onChange={(projectId) => r.onChange({ projectId, unprojectedOnly: false })}
        />
        <AvailableWorkFilterChoice
          label="Project membership"
          disabled={f.itemKind === "project"}
          icon={<FolderIcon />}
          value={f.unprojectedOnly ? "unprojected" : "all"}
          choices={[
            { id: "all", label: "All source work" },
            { id: "unprojected", label: "Issues without a project" }
          ]}
          onChange={(value) =>
            r.onChange({
              unprojectedOnly: value === "unprojected",
              ...(value === "unprojected" ? { projectId: "all", itemKind: "issue" as const } : {})
            })
          }
        />
        <AvailableWorkFilterChoice
          label="Status"
          icon={<CircleDotIcon />}
          value={f.state}
          choices={choices(states).filter(({ id }) =>
            f.itemKind === "project"
              ? !["triage", "unstarted"].includes(id)
              : f.itemKind === "issue"
                ? !["planned", "paused"].includes(id)
                : true
          )}
          onChange={(state) => r.onChange({ state: state as typeof f.state })}
        />
        <AvailableWorkFilterChoice
          label="Relationship"
          icon={<UsersIcon />}
          value={f.relationship}
          choices={choices(relationships).filter(({ id }) =>
            f.itemKind === "project"
              ? id !== "assigned"
              : f.itemKind === "issue"
                ? !["lead", "member"].includes(id)
                : true
          )}
          onChange={(relationship) =>
            r.onChange({ relationship: relationship as typeof f.relationship })
          }
        />
        <AvailableWorkFilterChoice
          label="Sub-issues"
          disabled={f.itemKind === "project"}
          icon={<LayersIcon />}
          value={f.subIssues}
          choices={choices(subIssues)}
          onChange={(subIssues) => r.onChange({ subIssues: subIssues as typeof f.subIssues })}
        />
        <AvailableWorkFilterChoice
          label="Archived"
          icon={<FolderIcon />}
          value={f.includeArchived ? "include" : "exclude"}
          choices={[
            { id: "exclude", label: "Hide archived work" },
            { id: "include", label: "Include archived work" }
          ]}
          onChange={(value) => r.onChange({ includeArchived: value === "include" })}
        />
        <AvailableWorkFilterChoice
          label="Updated"
          icon={<CalendarDaysIcon />}
          value={f.updated}
          choices={choices(updated)}
          onChange={(updated) => r.onChange({ updated: updated as typeof f.updated })}
        />
      </PopoverContent>
    </Popover>
  );
}
