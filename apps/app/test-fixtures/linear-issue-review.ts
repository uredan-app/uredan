import type {
  LinearClientAccounts,
  LinearClientCatalog,
  LinearClientScope
} from "../src/lib/linear-integrations-client";
import type { LinearIssueReview } from "../src/lib/linear-issue-review-client";
import { linearAvailableIds as f } from "./linear-available";
import { syntheticSeedId } from "./linear-drag/seeds";

export const reviewIds = {
  ...f,
  task: syntheticSeedId,
  viewer: "b1000000-0000-4000-8000-000000000001",
  workflowState: "b1000000-0000-4000-8000-000000000002"
};
export function linearReviewAccounts(): LinearClientAccounts {
  return {
    enabled: true,
    available: true,
    issueCreateAvailable: true,
    readOnly: false,
    accounts: [
      {
        id: f.account,
        provider: "linear",
        label: "Synthetic account",
        workspaceId: f.workspace,
        workspaceName: "Synthetic workspace",
        workspaceUrlKey: "synthetic",
        health: "healthy",
        state: null,
        statusReason: null,
        issueCreateGranted: false,
        selectedTeamCount: 1,
        scopeVersion: 1,
        lastConfirmedAt: "2026-10-09T18:00:00.000Z"
      }
    ]
  };
}
export function linearReviewScope(): LinearClientScope {
  return {
    accountId: f.account,
    workspaceId: f.workspace,
    scopeVersion: 1,
    grantRevision: 1,
    paused: false,
    available: true,
    readOnly: false,
    selectedScope: { teams: [{ teamId: f.team, projectIds: null, includeUnprojected: true }] }
  };
}
export function linearReviewCatalog(): LinearClientCatalog {
  return {
    accountId: f.account,
    scopeVersion: 1,
    grantRevision: 1,
    teams: [{ id: f.team, key: "SYN", name: "Synthetic team" }],
    selectedTeams: [{ id: f.team, key: "SYN", name: "Synthetic team" }],
    projects: [{ id: f.project, name: "Planner improvements", teamIds: [f.team] }],
    selectedProjects: [],
    teamHasMore: false,
    projectHasMore: false
  };
}
export function linearPreparedReview(
  input: {
    taskId: string;
    taskVersion: number;
    connectionId: string;
    teamId: string;
    projectId: string | null;
    fields: { title: string; description: string };
  } = {
    taskId: syntheticSeedId,
    taskVersion: 1,
    connectionId: f.account,
    teamId: f.team,
    projectId: null,
    fields: { title: "Existing synthetic task", description: "" }
  }
): LinearIssueReview {
  const taskBacklink = `https://app.uredan.example/planner?task=${input.taskId}`;
  return {
    taskId: input.taskId,
    taskVersion: input.taskVersion,
    connectionId: input.connectionId,
    fields: input.fields,
    provider: "linear",
    accountLabel: "Synthetic account",
    destination: {
      workspace: { id: f.workspace, name: "Synthetic workspace" },
      viewerId: reviewIds.viewer,
      team: { id: input.teamId, key: "SYN", name: "Synthetic team" },
      teamUpdatedAt: "2026-10-09T18:00:00.000Z",
      selectedTeam: { teamId: input.teamId, projectIds: null, includeUnprojected: true },
      apiDefaultCandidate: {
        id: reviewIds.workflowState,
        name: "Backlog",
        type: "backlog",
        basis: "documented_api_default"
      },
      catalogDigest: "a".repeat(64),
      lastConfirmedAt: "2026-10-09T18:00:00.000Z",
      liveVerified: false,
      publicationAuthorized: false
    },
    project: input.projectId ? { id: input.projectId, name: "Planner improvements" } : null,
    exportedDescription: `${input.fields.description}${input.fields.description ? "\n\n" : ""}[Open in Uredan](${taskBacklink})`,
    taskBacklink,
    creationPermission: "required",
    effect: "creates_visible_issue_may_notify",
    publicationAuthorized: false,
    contentDigest: "b".repeat(64),
    reviewDigest: "c".repeat(64),
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    reviewHandle: "synthetic-review-handle-".repeat(2)
  };
}

export function linearPreparedReviewV2(
  input?: Parameters<typeof linearPreparedReview>[0]
): import("../src/lib/linear-issue-review-v2-client").LinearIssueReviewV2 {
  const previous = linearPreparedReview(input);
  const { apiDefaultCandidate: _previousDefault, ...destination } = previous.destination;
  return {
    ...previous,
    destination: {
      ...destination,
      version: 2,
      triageEnabled: false,
      effectiveDefaultCandidate: {
        id: reviewIds.workflowState,
        name: "Todo",
        type: "unstarted",
        basis: "configured_team_default"
      }
    }
  };
}
