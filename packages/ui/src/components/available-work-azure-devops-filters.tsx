"use client";

import {
  BookOpenIcon,
  Building2Icon,
  CalendarDaysIcon,
  CircleDotIcon,
  FolderIcon,
  TagIcon,
  UsersIcon
} from "lucide-react";
import type { ReactElement } from "react";

import { AvailableWorkFilterChoice as Choice } from "./available-work-linear-filters";
import type {
  AzureDevOpsAvailableWorkFilters,
  AzureDevOpsAvailableWorkRefinements
} from "./available-work-panel";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "./popover";

const states: Record<AzureDevOpsAvailableWorkFilters["state"], string> = {
  active: "All active",
  proposed: "Proposed",
  in_progress: "In progress",
  resolved: "Resolved",
  draft: "Draft pull requests"
};
const relationships: Record<AzureDevOpsAvailableWorkFilters["relationship"], string> = {
  all: "All relationships",
  none: "No relationship",
  assigned: "Assigned to me",
  author: "Created by me",
  review_requested: "Review requested"
};
const updated: Record<AzureDevOpsAvailableWorkFilters["updated"], string> = {
  any: "Any time",
  day: "Past 24 hours",
  week: "Past 7 days",
  month: "Past 30 days"
};
const choices = (labels: Record<string, string>) =>
  Object.entries(labels).map(([id, label]) => ({ id, label }));

/** Azure DevOps refinements at the shared Available work filter trigger. */
export function AzureDevOpsWorkFilters({
  refinements: r,
  trigger
}: {
  refinements?: AzureDevOpsAvailableWorkRefinements;
  trigger: ReactElement;
}) {
  if (!r) return trigger;
  const f = r.filters;
  const workItems = f.itemKind === "work_item";
  const pullRequests = f.itemKind === "pull_request";
  const projects = r.projects.filter(
    (project) => f.organizationId === "all" || project.organizationId === f.organizationId
  );
  const repositories = r.repositories.filter((repository) =>
    f.projectId === "all"
      ? projects.some(({ id }) => id === repository.projectId)
      : repository.projectId === f.projectId
  );
  return (
    <Popover>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        align="end"
        className="max-h-[min(36rem,80dvh,var(--available-height))] w-72 overflow-y-auto p-2"
      >
        <PopoverTitle className="px-2 py-1.5">Filter Azure DevOps work</PopoverTitle>
        {r.loading ? (
          <p role="status" className="px-2 pb-1 text-xs text-muted-foreground">
            Loading choices…
          </p>
        ) : null}
        <Choice
          label="Account"
          icon={<UsersIcon />}
          value={f.connectionId}
          fallback="Selected account"
          choices={[
            { id: "all", label: "All accounts" },
            ...r.accounts.map(({ connectionId, label, state }) => ({
              id: connectionId,
              label: state === "healthy" ? label : `${label} (Needs attention)`
            }))
          ]}
          onChange={(connectionId) => r.onChange({ connectionId })}
        />
        <Choice
          label="Organization"
          icon={<Building2Icon />}
          value={f.organizationId}
          fallback="Selected organization"
          choices={[
            { id: "all", label: "All organizations" },
            ...r.organizations.map(({ id, name }) => ({ id, label: name }))
          ]}
          onChange={(organizationId) =>
            r.onChange({ organizationId, projectId: "all", repositoryId: "all" })
          }
        />
        <Choice
          label="Project"
          icon={<FolderIcon />}
          value={f.projectId}
          fallback="Selected project"
          choices={[
            { id: "all", label: "All projects" },
            ...projects.map(({ id, name }) => ({ id, label: name }))
          ]}
          onChange={(projectId) => r.onChange({ projectId, repositoryId: "all" })}
        />
        <Choice
          label="Repository"
          disabled={workItems || !r.itemKinds.includes("pull_request")}
          icon={<BookOpenIcon />}
          value={f.repositoryId}
          fallback="Selected repository"
          choices={[
            { id: "all", label: "All repositories" },
            ...repositories.map(({ id, name }) => ({ id, label: name }))
          ]}
          onChange={(repositoryId) =>
            r.onChange({
              repositoryId,
              ...(repositoryId !== "all"
                ? { itemKind: "pull_request" as const, workItemType: "all" }
                : {})
            })
          }
        />
        <Choice
          label="Work item type"
          disabled={pullRequests || !r.itemKinds.includes("work_item")}
          icon={<TagIcon />}
          value={f.workItemType}
          fallback={f.workItemType}
          choices={[
            { id: "all", label: "All types" },
            ...r.workItemTypes.map((type) => ({ id: type, label: type }))
          ]}
          onChange={(workItemType) =>
            r.onChange({
              workItemType,
              ...(workItemType !== "all"
                ? { itemKind: "work_item" as const, repositoryId: "all" }
                : {})
            })
          }
        />
        <Choice
          label="Status"
          icon={<CircleDotIcon />}
          value={f.state}
          choices={choices(states).filter(({ id }) =>
            pullRequests ? ["active", "draft"].includes(id) : workItems ? id !== "draft" : true
          )}
          onChange={(state) => {
            const next = state as typeof f.state;
            r.onChange({
              state: next,
              ...(next === "draft"
                ? { itemKind: "pull_request" as const, workItemType: "all" }
                : next !== "active"
                  ? { itemKind: "work_item" as const, repositoryId: "all" }
                  : {})
            });
          }}
        />
        <Choice
          label="Relationship"
          icon={<UsersIcon />}
          value={f.relationship}
          choices={choices(relationships).filter(({ id }) =>
            pullRequests ? id !== "assigned" : workItems ? id !== "review_requested" : true
          )}
          onChange={(relationship) =>
            r.onChange({ relationship: relationship as typeof f.relationship })
          }
        />
        <Choice
          label="Updated"
          icon={<CalendarDaysIcon />}
          value={f.updated}
          choices={choices(updated)}
          onChange={(value) => r.onChange({ updated: value as typeof f.updated })}
        />
      </PopoverContent>
    </Popover>
  );
}
