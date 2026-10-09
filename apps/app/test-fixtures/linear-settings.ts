export const linearAccountId = "a2000000-0000-4000-8000-000000000001";
export const linearWorkspaceId = "a3000000-0000-4000-8000-000000000001";
export const linearTeamId = "a4000000-0000-4000-8000-000000000001";
export const linearOtherTeamId = "a4000000-0000-4000-8000-000000000002";
export const linearLostTeamId = "a4000000-0000-4000-8000-000000000003";
export const linearProjectId = "a5000000-0000-4000-8000-000000000001";
export const linearSettingsAccount = {
  id: linearAccountId,
  provider: "linear" as const,
  label: "Synthetic user",
  workspaceId: linearWorkspaceId,
  workspaceName: "Synthetic workspace",
  workspaceUrlKey: "synthetic",
  health: "healthy" as const,
  state: "stale" as const,
  statusReason: "scope_changed",
  issueCreateGranted: false,
  selectedTeamCount: 1,
  scopeVersion: 1,
  lastConfirmedAt: null
};
export const linearSettingsAccounts = {
  enabled: true,
  available: true,
  issueCreateAvailable: false,
  readOnly: false,
  accounts: [linearSettingsAccount]
};
export const linearSettingsScope = {
  accountId: linearAccountId,
  workspaceId: linearWorkspaceId,
  scopeVersion: 1,
  grantRevision: 2,
  paused: false,
  selectedScope: {
    teams: [{ teamId: linearTeamId, projectIds: null as string[] | null, includeUnprojected: true }]
  },
  available: true,
  readOnly: false
};
export const linearSettingsTeam = { id: linearTeamId, name: "Engineering", key: "ENG" };
export const linearSettingsProject = {
  id: linearProjectId,
  name: "Release planning",
  teamIds: [linearTeamId]
};
export const linearSettingsCatalog = {
  accountId: linearAccountId,
  scopeVersion: 1,
  grantRevision: 2,
  teams: [linearSettingsTeam, { id: linearOtherTeamId, name: "Product", key: "PROD" }],
  projects: [linearSettingsProject],
  teamHasMore: false,
  projectHasMore: false,
  selectedTeams: [linearSettingsTeam],
  selectedProjects: [] as (typeof linearSettingsProject)[]
};
