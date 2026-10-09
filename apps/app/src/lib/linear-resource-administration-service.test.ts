import type { LinearSelectedScopeV1 } from "@uredan/application";
import type {
  IntegrationConnectionProjection,
  IntegrationConnectionRepository,
  LinearAdministrationRepository
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import { createLinearResourceAdministrationService } from "./linear-resource-administration-service";
import { linearKeyVersion } from "./linear-secret-envelope";
import { linearWorkQueries } from "./linear-work-provider";

const ownerId = "d1000000-0000-4000-8000-000000000001";
const accountId = "d2000000-0000-4000-8000-000000000001";
const workspaceId = "d3000000-0000-4000-8000-000000000001";
const viewerId = "d4000000-0000-4000-8000-000000000001";
const teamId = "d5000000-0000-4000-8000-000000000001";
const otherTeamId = "d5000000-0000-4000-8000-000000000002";
const projectId = "d6000000-0000-4000-8000-000000000001";
const otherProjectId = "d6000000-0000-4000-8000-000000000002";
const claimToken = "d7000000-0000-4000-8000-000000000001";
const now = new Date("2026-10-09T00:00:00Z");
const credentialKey = Buffer.alloc(32, 61);
const identityKey = Buffer.alloc(32, 63);
const pageInfo = { hasNextPage: false, endCursor: null };
const team = {
  id: teamId,
  key: "SYN",
  name: "Synthetic first team",
  organization: { id: workspaceId }
};
const otherTeam = { ...team, id: otherTeamId, key: "OTHER", name: "Synthetic second team" };
const viewer = {
  id: viewerId,
  organization: { id: workspaceId, name: "Synthetic workspace", urlKey: "synthetic" }
};
const identity = {
  workspaceId,
  viewerId,
  workspaceName: "Synthetic workspace",
  workspaceUrlKey: "synthetic",
  viewerName: "Synthetic user"
};
const defaultSelection: LinearSelectedScopeV1 = {
  teams: [{ teamId, projectIds: [projectId], includeUnprojected: true }]
};
type Scope = NonNullable<Awaited<ReturnType<LinearAdministrationRepository["getScope"]>>>;

function fixture(selectedScope: LinearSelectedScopeV1 = defaultSelection) {
  const environment = {
    UREDAN_WORK_SOURCES_ENABLED: "true",
    UREDAN_LINEAR_ENABLED: "true",
    UREDAN_LINEAR_MODE: "live",
    UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "false",
    UREDAN_LINEAR_ROLLOUT_OWNER_IDS: ownerId,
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
  const scope: Scope = {
    ownerId,
    connectionId: accountId,
    providerSubjectId: viewerId,
    workspaceId,
    viewerId,
    workspaceName: identity.workspaceName,
    workspaceUrlKey: "synthetic",
    paused: false,
    selectedScope: structuredClone(selectedScope),
    version: 1,
    grantRevision: 1,
    health: "healthy",
    createdAt: now,
    updatedAt: now
  };
  const getScope = vi.fn(async (owner: string, account: string) =>
    owner === ownerId && account === accountId ? structuredClone(scope) : null
  );
  const updateScope = vi.fn(
    async (
      _owner: string,
      _account: string,
      input: Parameters<LinearAdministrationRepository["updateScope"]>[2]
    ) => {
      if (input.selectedScope !== undefined) scope.selectedScope = input.selectedScope;
      if (input.paused !== undefined) scope.paused = input.paused;
      scope.version += 1;
      return structuredClone(scope);
    }
  );
  const administration = { getScope, updateScope } as unknown as LinearAdministrationRepository;
  const connection = {
    id: accountId,
    ownerId,
    grantRevision: 1,
    consecutiveFailures: 0
  } as IntegrationConnectionProjection;
  const connections = {
    getConnection: vi.fn(async () => connection),
    claimConnectionDiscovery: vi.fn(async () => ({
      kind: "claimed" as const,
      claim: { connection, claimToken, claimExpiresAt: new Date(now.getTime() + 120_000) }
    })),
    completeConnectionDiscoveryClaim: vi.fn(async () => connection),
    releaseConnectionDiscoveryClaim: vi.fn(async () => true)
  };
  const access = vi.fn(async () => ({
    accessToken: "synthetic-access",
    connectionId: accountId,
    grantRevision: 1,
    identity
  }));
  const ownerDeletionFence = { isCalendarOwnerDeletionInProgress: vi.fn(async () => false) };
  const teams = [team, otherTeam];
  const projects = [
    { id: projectId, name: "First project", teamIds: [teamId] },
    { id: otherProjectId, name: "Second project", teamIds: [otherTeamId] }
  ];
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_url, init) => {
    const { query, variables } = JSON.parse(init!.body as string);
    if (query === linearWorkQueries.teams) {
      const requestedIds: string[] | undefined = variables.filter?.id?.in;
      const search: string | undefined = variables.filter?.name?.containsIgnoreCase;
      const matching = teams.filter(
        (value) =>
          (!requestedIds || requestedIds.includes(value.id)) &&
          (!search || value.name.toLowerCase().includes(search.toLowerCase()))
      );
      const offset = variables.after ? Number(variables.after) : 0;
      const hasNextPage = matching.length > offset + 50;
      return Response.json({
        data: {
          viewer,
          teams: {
            nodes: matching.slice(offset, offset + 50),
            pageInfo: { hasNextPage, endCursor: hasNextPage ? String(offset + 50) : null }
          }
        }
      });
    }
    if (query === linearWorkQueries.projectCatalog) {
      const requestedIds: string[] | undefined = variables.filter.and?.find(
        (part: { id?: unknown }) => part.id
      )?.id?.in;
      const search: string | undefined = variables.filter.and?.find(
        (part: { name?: unknown }) => part.name
      )?.name?.containsIgnoreCase;
      const nodes = projects
        .filter(
          (value) =>
            value.teamIds.some(
              (id) => variables.teamIds.includes(id) && teams.some((team) => team.id === id)
            ) &&
            (!requestedIds || requestedIds.includes(value.id)) &&
            (!search || value.name.toLowerCase().includes(search.toLowerCase()))
        )
        .map((value) => ({
          id: value.id,
          name: value.name,
          teams: {
            nodes: teams.filter(
              (team) => value.teamIds.includes(team.id) && variables.teamIds.includes(team.id)
            ),
            pageInfo
          }
        }));
      return Response.json({ data: { viewer, projects: { nodes, pageInfo } } });
    }
    throw new Error("Unexpected synthetic operation.");
  });
  const service = createLinearResourceAdministrationService({
    administration,
    connections: connections as unknown as IntegrationConnectionRepository,
    access,
    environment,
    now: () => now,
    fetch,
    ownerDeletionFence
  });
  return {
    service,
    scope,
    environment,
    teams,
    projects,
    fetch,
    access,
    connections,
    getScope,
    updateScope,
    ownerDeletionFence
  };
}

describe("Linear resource administration", () => {
  it("returns only owned scope metadata and preserves read-only/offline cleanup visibility", async () => {
    const f = fixture();
    f.environment.UREDAN_LINEAR_ENABLED = "false";
    expect(await f.service.scope(ownerId, { accountId }, true)).toEqual({
      accountId,
      workspaceId,
      scopeVersion: 1,
      grantRevision: 1,
      selectedScope: defaultSelection,
      paused: false,
      readOnly: true,
      available: false
    });
    await expect(f.service.scope(viewerId, { accountId }, false)).rejects.toMatchObject({
      code: "not_found"
    });
    expect(f.access).not.toHaveBeenCalled();
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it("keeps selection context across catalog searches and never exposes provider tokens or work content", async () => {
    const f = fixture();
    const result = await f.service.catalog(ownerId, {
      accountId,
      teamIds: [otherTeamId],
      teamSearch: "second"
    });
    expect(result.teams.map(({ id }) => id)).toEqual([otherTeamId]);
    expect(result.projects.map(({ id }) => id)).toEqual([otherProjectId]);
    expect(result.selectedTeams.map(({ id }) => id)).toEqual([teamId]);
    expect(result.selectedProjects.map(({ id }) => id)).toEqual([projectId]);
    expect(JSON.stringify(result)).not.toMatch(/synthetic-access|description|organization|secret/);
    expect(f.updateScope).not.toHaveBeenCalled();
    expect(f.connections.releaseConnectionDiscoveryClaim).toHaveBeenCalledWith(ownerId, accountId, {
      claimToken
    });
  });

  it("bounds large choice lists and reports more results without changing the saved selection", async () => {
    const f = fixture({ teams: [] });
    f.teams.splice(
      0,
      f.teams.length,
      ...Array.from({ length: 150 }, (_, index) => ({
        ...team,
        id: `e1000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        name: `Synthetic team ${index}`
      }))
    );
    const result = await f.service.catalog(ownerId, { accountId, teamIds: [] });
    expect(result.teams).toHaveLength(100);
    expect(result.teamHasMore).toBe(true);
    expect(result.projects).toEqual([]);
    expect(f.fetch).toHaveBeenCalledTimes(2);
    expect(f.scope.selectedScope).toEqual({ teams: [] });
  });

  it("verifies exact accessible teams and per-team project membership before saving", async () => {
    const f = fixture();
    const selectedScope = {
      teams: [
        { teamId, projectIds: null, includeUnprojected: true },
        { teamId: otherTeamId, projectIds: [otherProjectId], includeUnprojected: false }
      ]
    };
    const result = await f.service.updateScope(
      ownerId,
      { accountId, expectedGrantRevision: 1, expectedScopeVersion: 1, selectedScope },
      true
    );
    expect(result.selectedScope).toEqual(selectedScope);
    expect(result.scopeVersion).toBe(2);
    expect(f.updateScope).toHaveBeenCalledWith(
      ownerId,
      accountId,
      expect.objectContaining({ expectedGrantRevision: 1, expectedScopeVersion: 1, selectedScope })
    );
    expect(f.environment.UREDAN_LINEAR_ISSUE_CREATE_ENABLED).toBe("false");
  });

  it("rejects inaccessible teams and wrong-team projects without changing local state", async () => {
    for (const selectedScope of [
      { teams: [{ teamId: viewerId, projectIds: null, includeUnprojected: true }] },
      { teams: [{ teamId, projectIds: [otherProjectId], includeUnprojected: true }] },
      {
        teams: [
          { teamId, projectIds: null, includeUnprojected: true },
          { teamId: otherTeamId, projectIds: [projectId], includeUnprojected: true }
        ]
      }
    ]) {
      const f = fixture();
      await expect(
        f.service.updateScope(
          ownerId,
          { accountId, expectedGrantRevision: 1, expectedScopeVersion: 1, selectedScope },
          true
        )
      ).rejects.toMatchObject({ code: "permission_required" });
      expect(f.updateScope).not.toHaveBeenCalled();
      expect(f.scope.selectedScope).toEqual(defaultSelection);
    }
  });

  it("preserves unavailable saved choices until the owner explicitly removes them", async () => {
    const f = fixture();
    f.teams.splice(0, 1);
    const catalog = await f.service.catalog(ownerId, { accountId, teamIds: [] });
    expect(catalog.selectedTeams).toEqual([]);
    expect(catalog.selectedProjects).toEqual([]);
    expect(f.scope.selectedScope).toEqual(defaultSelection);
    expect(f.updateScope).not.toHaveBeenCalled();
    const result = await f.service.updateScope(
      ownerId,
      {
        accountId,
        expectedGrantRevision: 1,
        expectedScopeVersion: 1,
        selectedScope: { teams: [] }
      },
      true
    );
    expect(result.selectedScope.teams).toEqual([]);
  });

  it("fences read-only, stale, paused, rollout-off and deletion states before provider work", async () => {
    const update = {
      accountId,
      expectedGrantRevision: 1,
      expectedScopeVersion: 1,
      selectedScope: defaultSelection
    };
    const readOnly = fixture();
    await expect(readOnly.service.updateScope(ownerId, update, false)).rejects.toMatchObject({
      code: "read_only"
    });
    const stale = fixture();
    await expect(
      stale.service.updateScope(ownerId, { ...update, expectedScopeVersion: 2 }, true)
    ).rejects.toMatchObject({ code: "conflict" });
    const paused = fixture();
    paused.scope.paused = true;
    await expect(paused.service.catalog(ownerId, { accountId, teamIds: [] })).rejects.toMatchObject(
      { code: "conflict" }
    );
    const disabled = fixture();
    disabled.environment.UREDAN_LINEAR_ENABLED = "false";
    await expect(
      disabled.service.catalog(ownerId, { accountId, teamIds: [] })
    ).rejects.toMatchObject({ code: "unavailable" });
    const deletion = fixture();
    deletion.ownerDeletionFence.isCalendarOwnerDeletionInProgress.mockResolvedValue(true);
    await expect(
      deletion.service.catalog(ownerId, { accountId, teamIds: [] })
    ).rejects.toMatchObject({ code: "conflict" });
    for (const f of [readOnly, stale, paused, disabled, deletion])
      expect(f.fetch).not.toHaveBeenCalled();
  });

  it("allows pause with rollout/write access off and does not resume without a valid writable gate", async () => {
    const f = fixture();
    f.environment.UREDAN_LINEAR_ENABLED = "false";
    expect(
      (
        await f.service.updatePause(
          ownerId,
          { accountId, expectedScopeVersion: 1, expectedGrantRevision: 1, paused: true },
          false
        )
      ).paused
    ).toBe(true);
    await expect(
      f.service.updatePause(
        ownerId,
        { accountId, expectedScopeVersion: 2, expectedGrantRevision: 1, paused: false },
        false
      )
    ).rejects.toMatchObject({ code: "read_only" });
    await expect(
      f.service.updatePause(
        ownerId,
        { accountId, expectedScopeVersion: 2, expectedGrantRevision: 1, paused: false },
        true
      )
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(f.access).not.toHaveBeenCalled();
  });

  it("drops an in-flight catalog if scope, pause, grant, rollout or deletion changes", async () => {
    for (const change of ["scope", "pause", "grant", "rollout", "deletion"] as const) {
      const f = fixture();
      const implementation = f.fetch.getMockImplementation()!;
      f.fetch.mockImplementationOnce(async (...args) => {
        const response = await implementation(...args);
        if (change === "scope") f.scope.version += 1;
        if (change === "pause") f.scope.paused = true;
        if (change === "grant") f.scope.grantRevision += 1;
        if (change === "rollout") f.environment.UREDAN_LINEAR_ENABLED = "false";
        if (change === "deletion")
          f.ownerDeletionFence.isCalendarOwnerDeletionInProgress.mockResolvedValue(true);
        return response;
      });
      await expect(
        f.service.catalog(ownerId, { accountId, teamIds: [teamId] })
      ).rejects.toMatchObject({ code: change === "rollout" ? "unavailable" : "conflict" });
      expect(f.fetch).toHaveBeenCalledTimes(1);
      expect(f.updateScope).not.toHaveBeenCalled();
      expect(f.connections.completeConnectionDiscoveryClaim).not.toHaveBeenCalled();
    }
  });

  it("coalesces a competing catalog and rejects cross-workspace identity with fenced recovery health", async () => {
    const f = fixture();
    f.connections.claimConnectionDiscovery.mockResolvedValueOnce({
      kind: "coalesced",
      retryAt: new Date(now.getTime() + 1_000)
    } as never);
    await expect(f.service.catalog(ownerId, { accountId, teamIds: [] })).rejects.toMatchObject({
      code: "rate_limited"
    });
    expect(f.fetch).not.toHaveBeenCalled();
    f.fetch.mockResolvedValueOnce(
      Response.json({
        data: { viewer: { ...viewer, id: ownerId }, teams: { nodes: [team], pageInfo } }
      })
    );
    await expect(f.service.catalog(ownerId, { accountId, teamIds: [] })).rejects.toMatchObject({
      code: "permission_required"
    });
    expect(f.connections.completeConnectionDiscoveryClaim).toHaveBeenCalledWith(
      ownerId,
      accountId,
      expect.objectContaining({
        claimToken,
        expectedGrantRevision: 1,
        health: "reauthorization_required",
        statusReason: "provider_identity_mismatch"
      })
    );
  });

  it("persists provider backoff and sanitizes partial failures without a scope write", async () => {
    const f = fixture();
    f.fetch.mockResolvedValueOnce(
      Response.json(
        { errors: [{ message: "private-provider-content", extensions: { code: "RATELIMITED" } }] },
        { status: 400 }
      )
    );
    await expect(f.service.catalog(ownerId, { accountId, teamIds: [] })).rejects.toMatchObject({
      code: "rate_limited",
      retryAt: new Date(now.getTime() + 60_000),
      message: "Linear integration could not complete the operation."
    });
    expect(f.connections.completeConnectionDiscoveryClaim).toHaveBeenCalledWith(
      ownerId,
      accountId,
      expect.objectContaining({
        retryNotBefore: new Date(now.getTime() + 60_000),
        health: "degraded",
        state: "stale"
      })
    );
    expect(f.updateScope).not.toHaveBeenCalled();
  });
});
