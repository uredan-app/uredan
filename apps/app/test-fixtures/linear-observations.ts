import { linearKeyVersion } from "../src/lib/linear-secret-envelope";

export const linearObservationFixture = {
  ownerId: "a1000000-0000-4000-8000-000000000001",
  accountId: "a2000000-0000-4000-8000-000000000001",
  workspaceId: "a3000000-0000-4000-8000-000000000001",
  viewerId: "a4000000-0000-4000-8000-000000000001",
  teamId: "a5000000-0000-4000-8000-000000000001",
  issueId: "a6000000-0000-4000-8000-000000000001",
  projectId: "a6000000-0000-4000-8000-000000000002",
  claimToken: "a7000000-0000-4000-8000-000000000001",
  stateId: "a8000000-0000-4000-8000-000000000001"
} as const;
export function linearObservationEnvironment() {
  const credentialKey = Buffer.alloc(32, 71);
  const identityKey = Buffer.alloc(32, 72);
  return {
    UREDAN_WORK_SOURCES_ENABLED: "true",
    UREDAN_LINEAR_ENABLED: "true",
    UREDAN_LINEAR_MODE: "live",
    UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "false",
    UREDAN_LINEAR_ROLLOUT_OWNER_IDS: linearObservationFixture.ownerId,
    NEXT_PUBLIC_APP_URL: "https://preview.uredan.test",
    VERCEL_ENV: "preview",
    LINEAR_OAUTH_CLIENT_ID: "synthetic-client",
    LINEAR_OAUTH_CLIENT_SECRET: "synthetic-secret",
    UREDAN_LINEAR_CREDENTIAL_ACTIVE_KEY: linearKeyVersion(credentialKey),
    UREDAN_LINEAR_CREDENTIAL_KEYS: JSON.stringify({
      [linearKeyVersion(credentialKey)]: credentialKey.toString("base64url")
    }),
    UREDAN_LINEAR_IDENTITY_ACTIVE_KEY: linearKeyVersion(identityKey),
    UREDAN_LINEAR_IDENTITY_KEYS: JSON.stringify({
      [linearKeyVersion(identityKey)]: identityKey.toString("base64url")
    })
  };
}
export function linearObservationWire(now = new Date()) {
  const f = linearObservationFixture;
  const pageInfo = { hasNextPage: false, endCursor: null };
  const organization = { id: f.workspaceId, name: "Synthetic workspace", urlKey: "synthetic" };
  const viewer = { id: f.viewerId, organization };
  const team = {
    id: f.teamId,
    key: "SYN",
    name: "Synthetic team",
    organization: { id: f.workspaceId }
  };
  const identity = {
    viewerId: f.viewerId,
    viewerName: "Synthetic user",
    workspaceId: f.workspaceId,
    workspaceName: organization.name,
    workspaceUrlKey: organization.urlKey
  };
  const issue = {
    id: f.issueId,
    identifier: "SYN-1",
    title: "Synthetic issue",
    updatedAt: new Date(now.getTime() - 60_000).toISOString(),
    archivedAt: null,
    dueDate: null,
    priority: 0,
    estimate: 5,
    url: "https://linear.app/synthetic/issue/SYN-1",
    team,
    project: null,
    parent: null,
    state: { id: f.stateId, name: "Triage", type: "triage" },
    assignee: null,
    creator: { id: f.viewerId }
  };
  const project = {
    id: f.projectId,
    name: "Synthetic project",
    updatedAt: issue.updatedAt,
    archivedAt: null,
    priority: 0,
    url: "https://linear.app/synthetic/project/synthetic-project/overview",
    startDate: null,
    startDateResolution: null,
    targetDate: null,
    targetDateResolution: null,
    status: { id: f.stateId, name: "Planned", type: "planned" },
    lead: null,
    creator: null,
    members: { nodes: [], pageInfo },
    teams: { nodes: [team], pageInfo }
  };
  return { pageInfo, viewer, team, identity, issue, project };
}
