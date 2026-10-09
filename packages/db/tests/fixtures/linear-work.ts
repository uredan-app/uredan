import type { LinearObservationResourceInput } from "../../src";

export const linearFixture = {
  owner: "91000000-0000-4000-8000-000000000001",
  otherOwner: "91000000-0000-4000-8000-000000000002",
  workspace: "92000000-0000-4000-8000-000000000001",
  viewer: "93000000-0000-4000-8000-000000000001",
  otherViewer: "93000000-0000-4000-8000-000000000002",
  team: "94000000-0000-4000-8000-000000000001",
  otherTeam: "94000000-0000-4000-8000-000000000002",
  resource: "95000000-0000-4000-8000-000000000001",
  parent: "95000000-0000-4000-8000-000000000002",
  state: "96000000-0000-4000-8000-000000000001"
} as const;

export function syntheticLinearResource(
  kind: "issue" | "project" = "issue",
  overrides: Partial<LinearObservationResourceInput> = {}
): LinearObservationResourceInput {
  const { workspace, resource, team, state } = linearFixture;
  const now = new Date(Date.now() - 60_000).toISOString();
  return {
    identity: {
      provider: "linear",
      providerInstanceId: workspace,
      resourceType: kind,
      immutableResourceId: resource
    },
    title: kind === "issue" ? "Synthetic issue" : "Synthetic project",
    identifier: kind === "issue" ? "SYN-1" : null,
    workspace: { id: workspace, name: "Synthetic workspace" },
    teams: [{ id: team, key: "SYN", name: "Synthetic team" }],
    project: null,
    parentId: null,
    parentIdentifier: null,
    providerState: { id: state, name: "In progress", type: "started" },
    relationships: [],
    priority: null,
    estimate: null,
    dueDate: null,
    startDate: null,
    targetDate: null,
    externalUrl:
      kind === "issue"
        ? "https://linear.app/synthetic/issue/SYN-1/issue"
        : "https://linear.app/synthetic/project/synthetic-project/overview",
    archivedAt: null,
    providerUpdatedAt: now,
    lastConfirmedAt: now,
    ...overrides
  };
}
