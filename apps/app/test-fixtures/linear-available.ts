import type { LinearAvailableWorkFilters } from "@uredan/ui";

export const linearAvailableIds = {
  issue: "a0000000-0000-4000-8000-000000000001",
  project: "a0000000-0000-4000-8000-000000000002",
  workspace: "a0000000-0000-4000-8000-000000000003",
  team: "a0000000-0000-4000-8000-000000000004",
  account: "a0000000-0000-4000-8000-000000000005",
  receipt: "a0000000-0000-4000-8000-000000000006",
  task: "a0000000-0000-4000-8000-000000000007",
  link: "a0000000-0000-4000-8000-000000000008"
};

export const linearAvailableFilters: LinearAvailableWorkFilters & { query: string } = {
  query: "",
  facetQuery: "",
  itemKind: "all",
  workspaceId: "all",
  connectionId: "all",
  teamId: "all",
  projectId: "all",
  unprojectedOnly: false,
  state: "active",
  relationship: "all",
  subIssues: "all",
  includeArchived: false,
  updated: "any"
};

export function linearAvailableFixture() {
  const f = linearAvailableIds;
  const workspace = { id: f.workspace, name: "Synthetic workspace" };
  const team = { id: f.team, key: "SYN", name: "Synthetic team" };
  const now = "2026-10-09T03:00:00.000Z";
  const issue = {
    id: f.issue,
    provider: "linear" as const,
    itemKind: "issue" as const,
    title: "Review planner interactions",
    identifier: "SYN-42",
    workspace,
    teams: [team],
    project: { id: f.project, name: "Planner improvements" },
    parentIdentifier: "SYN-1",
    providerState: { name: "In progress", type: "started" as const },
    relationships: ["assigned" as const],
    priority: 2,
    estimatePoints: 5,
    dueDate: "2026-10-12",
    startDate: null,
    targetDate: null,
    archivedAt: null,
    accountLabels: ["Synthetic account"],
    externalUrl: "https://linear.app/synthetic/issue/SYN-42",
    providerUpdatedAt: now,
    lastConfirmedAt: now,
    stale: false,
    captureHandle: "synthetic.issue.handle"
  };
  const project = {
    ...issue,
    id: f.project,
    itemKind: "project" as const,
    title: "Planner improvements",
    identifier: null,
    project: null,
    parentIdentifier: null,
    providerState: { name: "Planned", type: "planned" as const },
    relationships: ["lead" as const, "member" as const],
    priority: null,
    estimatePoints: null,
    dueDate: null,
    targetDate: { kind: "timeframe" as const, label: "Q4 2026", precision: "quarter" as const },
    externalUrl: "https://linear.app/synthetic/project/planner-improvements/overview",
    captureHandle: "synthetic.project.handle"
  };
  return {
    provider: "linear" as const,
    items: [issue, project],
    sourcesConfigured: true,
    nextCursor: "synthetic.cursor",
    facets: {
      workspaces: [workspace],
      accounts: [
        {
          connectionId: f.account,
          workspaceId: f.workspace,
          label: "Synthetic account",
          state: "healthy" as const
        }
      ],
      teams: [{ ...team, workspaceId: f.workspace }],
      projects: [{ id: f.project, workspaceId: f.workspace, name: project.title }],
      limited: { teams: false, projects: false }
    }
  };
}
