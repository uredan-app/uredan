import { createIntegrationProviderRegistry, linearProviderManifestV1 } from "@uredan/application";
import type {
  IntegrationConnectionProjection,
  IntegrationConnectionRepository,
  LinearAdministrationRepository
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  linearObservationEnvironment,
  linearObservationFixture as f,
  linearObservationWire
} from "../../test-fixtures/linear-observations";
import { createLinearObservationService } from "./linear-observation-service";
import type { createLinearIntegrationService } from "./linear-integration-service";
import { linearWorkQueries } from "./linear-work-provider";
import { annotateRouteTelemetry } from "./route-telemetry";

vi.mock("./route-telemetry", () => ({ annotateRouteTelemetry: vi.fn() }));
type Scope = NonNullable<Awaited<ReturnType<LinearAdministrationRepository["getScope"]>>>;
const now = new Date("2026-10-09T02:00:00Z");
function fixture() {
  const wire = linearObservationWire(now);
  const environment = linearObservationEnvironment();
  let registered = true;
  let deleting = false;
  let clock = now;
  const scope: Scope = {
    ownerId: f.ownerId,
    connectionId: f.accountId,
    providerSubjectId: f.viewerId,
    workspaceId: f.workspaceId,
    viewerId: f.viewerId,
    workspaceName: wire.identity.workspaceName,
    workspaceUrlKey: "synthetic",
    paused: false,
    selectedScope: { teams: [{ teamId: f.teamId, projectIds: null, includeUnprojected: true }] },
    version: 1,
    grantRevision: 1,
    health: "healthy",
    createdAt: now,
    updatedAt: now
  };
  const connection = {
    id: f.accountId,
    ownerId: f.ownerId,
    provider: "linear",
    providerInstance: f.workspaceId,
    providerSubjectId: f.viewerId,
    grantedScopes: ["read"],
    grantRevision: 1,
    consecutiveFailures: 0,
    health: "healthy",
    state: null,
    retryNotBefore: null
  } as IntegrationConnectionProjection;
  const getScope = vi.fn(async (owner: string, account: string) =>
    owner === f.ownerId && account === f.accountId ? structuredClone(scope) : null
  );
  const getConnection = vi
    .fn<IntegrationConnectionRepository["getConnection"]>()
    .mockImplementation(async (owner, account) =>
      owner === f.ownerId && account === f.accountId ? structuredClone(connection) : null
    );
  const claim = vi
    .fn<IntegrationConnectionRepository["claimConnectionDiscovery"]>()
    .mockImplementation(async () => ({
      kind: "claimed",
      claim: {
        connection,
        claimToken: f.claimToken,
        claimExpiresAt: new Date(now.getTime() + 120_000)
      }
    }));
  const complete = vi
    .fn<IntegrationConnectionRepository["completeConnectionDiscoveryClaim"]>()
    .mockResolvedValue(connection);
  const release = vi
    .fn<IntegrationConnectionRepository["releaseConnectionDiscoveryClaim"]>()
    .mockResolvedValue(true);
  const listConnections = vi
    .fn<IntegrationConnectionRepository["listConnections"]>()
    .mockResolvedValue([connection]);
  const access = vi
    .fn<ReturnType<typeof createLinearIntegrationService>["access"]>()
    .mockImplementation(async () => ({
      accessToken: "synthetic-access",
      connectionId: f.accountId,
      grantRevision: 1,
      identity: wire.identity
    }));
  const confirm = vi.fn(async (_owner: string, _account: string, input: unknown) => ({
    connectionId: f.accountId,
    confirmedAt: now,
    resourceIds: (input as { resources: unknown[] }).resources.map(
      (_, index) => `resource-${index}`
    )
  }));
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_url, init) => {
    const { query } = JSON.parse(init!.body as string);
    if (query === linearWorkQueries.issues)
      return Response.json({
        data: { viewer: wire.viewer, issues: { nodes: [wire.issue], pageInfo: wire.pageInfo } }
      });
    if (query === linearWorkQueries.projects)
      return Response.json({
        data: { viewer: wire.viewer, projects: { nodes: [wire.project], pageInfo: wire.pageInfo } }
      });
    throw new Error("Unexpected query.");
  });
  const registry = createIntegrationProviderRegistry([linearProviderManifestV1]);
  const options = {
    environment,
    now: () => clock,
    administration: { getScope },
    connections: {
      getConnection,
      listConnections,
      claimConnectionDiscovery: claim,
      completeConnectionDiscoveryClaim: complete,
      releaseConnectionDiscoveryClaim: release
    },
    observations: { confirmSnapshot: confirm },
    access,
    fetch,
    registry: { ...registry, getExact: () => (registered ? registry.getExact("linear", 1) : null) },
    ownerDeletionFence: { isCalendarOwnerDeletionInProgress: async () => deleting }
  };
  return {
    wire,
    scope,
    connection,
    environment,
    options,
    fetch,
    claim,
    complete,
    release,
    access,
    confirm,
    getScope,
    getConnection,
    listConnections,
    service: createLinearObservationService(options),
    setRegistered: (value: boolean) => {
      registered = value;
    },
    setDeleting: (value: boolean) => {
      deleting = value;
    },
    setClock: (value: Date) => {
      clock = value;
    }
  };
}

describe("Linear authoritative complete refresh", () => {
  it("commits one fenced issue/project snapshot after both allowlisted reads", async () => {
    const t = fixture();
    await expect(t.service.refresh(f.ownerId, f.accountId)).resolves.toEqual({
      status: "confirmed",
      accountId: f.accountId,
      resourceCount: 2,
      confirmedAt: now.toISOString()
    });
    expect(t.fetch).toHaveBeenCalledTimes(2);
    expect(t.confirm).toHaveBeenCalledOnce();
    const [owner, account, input] = t.confirm.mock.calls[0]!;
    expect({ owner, account }).toEqual({ owner: f.ownerId, account: f.accountId });
    expect(input).toMatchObject({
      expectedProviderSubjectId: f.viewerId,
      expectedWorkspaceId: f.workspaceId,
      expectedViewerId: f.viewerId,
      expectedGrantRevision: 1,
      expectedScopeVersion: 1,
      claimToken: f.claimToken,
      retryNotBefore: null,
      resources: [
        { title: t.wire.issue.title, identity: { resourceType: "issue" }, estimate: 5 },
        { title: t.wire.project.name, identity: { resourceType: "project" } }
      ]
    });
    expect(t.complete).not.toHaveBeenCalled();
    expect(t.release).not.toHaveBeenCalled();
    for (const [url, init] of t.fetch.mock.calls)
      expect({ url, redirect: init?.redirect, cache: init?.cache }).toEqual({
        url: "https://api.linear.app/graphql",
        redirect: "error",
        cache: "no-store"
      });
  });

  it("accepts a verified workspace rename without changing UUID identity", async () => {
    const t = fixture();
    t.wire.viewer.organization.name = "Renamed workspace";
    t.wire.viewer.organization.urlKey = "renamed";
    t.wire.issue.url = "https://linear.app/renamed/issue/SYN-1";
    t.wire.project.url = "https://linear.app/renamed/project/synthetic-project/overview";
    await expect(t.service.refresh(f.ownerId, f.accountId)).resolves.toMatchObject({
      status: "confirmed",
      resourceCount: 2
    });
    expect(t.confirm.mock.calls[0]![2]).toMatchObject({
      verifiedWorkspace: {
        workspaceId: f.workspaceId,
        workspaceName: "Renamed workspace",
        workspaceUrlKey: "renamed"
      }
    });
  });

  it("keeps provider cursors private through pagination and rejects duplicate rows across pages", async () => {
    const t = fixture();
    t.fetch.mockResolvedValueOnce(
      Response.json({
        data: {
          viewer: t.wire.viewer,
          issues: {
            nodes: [t.wire.issue],
            pageInfo: { hasNextPage: true, endCursor: "private-next" }
          }
        }
      })
    );
    const second = {
      ...t.wire.issue,
      id: "a6000000-0000-4000-8000-000000000003",
      identifier: "SYN-2",
      url: "https://linear.app/synthetic/issue/SYN-2"
    };
    t.fetch.mockResolvedValueOnce(
      Response.json({
        data: { viewer: t.wire.viewer, issues: { nodes: [second], pageInfo: t.wire.pageInfo } }
      })
    );
    const result = await t.service.refresh(f.ownerId, f.accountId);
    expect(result).toMatchObject({ status: "confirmed", resourceCount: 3 });
    expect(JSON.parse(t.fetch.mock.calls[1]![1]!.body as string).variables.after).toBe(
      "private-next"
    );
    expect(JSON.stringify(result)).not.toContain("private-next");
    const duplicate = fixture();
    duplicate.fetch.mockResolvedValueOnce(
      Response.json({
        data: {
          viewer: duplicate.wire.viewer,
          issues: {
            nodes: [duplicate.wire.issue],
            pageInfo: { hasNextPage: true, endCursor: "next" }
          }
        }
      })
    );
    await expect(duplicate.service.refresh(f.ownerId, f.accountId)).rejects.toMatchObject({
      code: "unavailable"
    });
    expect(duplicate.confirm).not.toHaveBeenCalled();
  });

  it("preserves prior observations after HTTP 200 GraphQL errors and persists only safe health", async () => {
    const t = fixture();
    t.fetch.mockResolvedValueOnce(
      Response.json({
        data: {
          viewer: t.wire.viewer,
          issues: { nodes: [t.wire.issue], pageInfo: t.wire.pageInfo }
        }
      })
    );
    t.fetch.mockResolvedValueOnce(
      Response.json({ data: {}, errors: [{ message: "PRIVATE SOURCE CONTENT" }] })
    );
    await expect(t.service.refresh(f.ownerId, f.accountId)).rejects.toMatchObject({
      code: "unavailable",
      message: "Linear integration could not complete the operation."
    });
    expect(t.confirm).not.toHaveBeenCalled();
    expect(t.complete).toHaveBeenCalledWith(
      f.ownerId,
      f.accountId,
      expect.objectContaining({
        health: "degraded",
        state: "stale",
        consecutiveFailures: 1,
        retryNotBefore: new Date(now.getTime() + 30_000)
      })
    );
    expect(JSON.stringify(t.complete.mock.calls)).not.toContain("PRIVATE");
    expect(annotateRouteTelemetry).toHaveBeenCalledWith({
      provider: "linear",
      phase: "work_observation",
      reason: "unavailable"
    });
    expect(t.release).toHaveBeenCalledWith(f.ownerId, f.accountId, { claimToken: f.claimToken });
  });

  it.each(["coalesced", "deferred"] as const)(
    "does no credential or provider work for a %s lease",
    async (kind) => {
      const t = fixture();
      const retryAt = new Date(now.getTime() + 60_000);
      t.claim.mockResolvedValueOnce({ kind, retryAt });
      await expect(t.service.refresh(f.ownerId, f.accountId)).resolves.toEqual({
        status: kind,
        accountId: f.accountId,
        retryAt: retryAt.toISOString()
      });
      expect(t.access).not.toHaveBeenCalled();
      expect(t.fetch).not.toHaveBeenCalled();
      expect(t.confirm).not.toHaveBeenCalled();
      expect(t.release).not.toHaveBeenCalled();
    }
  );

  it("uses the actual registered read manifest only for the protected owner", async () => {
    const { registry: _, ...options } = fixture().options;
    const service = createLinearObservationService(options);
    await expect(service.refresh(f.ownerId, f.accountId)).resolves.toMatchObject({
      status: "confirmed",
      resourceCount: 2
    });
    const requests = options.fetch.mock.calls.length;
    expect(requests).toBeGreaterThan(0);
    await expect(service.refresh(f.viewerId, f.accountId)).rejects.toMatchObject({
      code: "unavailable"
    });
    expect(options.fetch).toHaveBeenCalledTimes(requests);
  });

  it("keeps empty selection inert and requires an exact registered manifest beyond valid flags", async () => {
    const t = fixture();
    t.scope.selectedScope = { teams: [] };
    await expect(t.service.refresh(f.ownerId, f.accountId)).resolves.toEqual({
      status: "not_configured",
      accountId: f.accountId
    });
    expect(t.claim).not.toHaveBeenCalled();
    expect(t.access).not.toHaveBeenCalled();
    t.scope.selectedScope = {
      teams: [{ teamId: f.teamId, projectIds: [], includeUnprojected: false }]
    };
    await expect(t.service.refresh(f.ownerId, f.accountId)).resolves.toMatchObject({
      status: "not_configured"
    });
    expect(t.claim).not.toHaveBeenCalled();
    const { registry: _, ...options } = fixture().options;
    await expect(
      createLinearObservationService({
        ...options,
        registry: createIntegrationProviderRegistry([])
      }).refresh(f.ownerId, f.accountId)
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(options.administration.getScope).not.toHaveBeenCalled();
    expect(options.fetch).not.toHaveBeenCalled();
    const changed = fixture();
    const modified = {
      ...linearProviderManifestV1,
      limits: { ...linearProviderManifestV1.limits, itemsPerSynchronization: 7_499 }
    };
    await expect(
      createLinearObservationService({
        ...changed.options,
        registry: createIntegrationProviderRegistry([modified])
      }).refresh(f.ownerId, f.accountId)
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(changed.fetch).not.toHaveBeenCalled();
  });

  it.each([
    "scope",
    "grant",
    "pause",
    "registry",
    "kill",
    "deleting",
    "backoff",
    "subject",
    "workspace_key"
  ])("stops a %s change after the first page without overwriting its health", async (kind) => {
    const t = fixture();
    t.fetch.mockImplementationOnce(async () => {
      if (kind === "scope") t.scope.version++;
      if (kind === "grant") {
        t.scope.grantRevision++;
        t.connection.grantRevision++;
      }
      if (kind === "pause") t.scope.paused = true;
      if (kind === "registry") t.setRegistered(false);
      if (kind === "kill") t.environment.UREDAN_LINEAR_ENABLED = "false";
      if (kind === "deleting") t.setDeleting(true);
      if (kind === "backoff") t.connection.retryNotBefore = new Date(now.getTime() + 60_000);
      if (kind === "subject") {
        t.scope.providerSubjectId = f.claimToken;
        t.connection.providerSubjectId = f.claimToken;
      }
      if (kind === "workspace_key") t.scope.workspaceUrlKey = "renamed";
      return Response.json({
        data: {
          viewer: t.wire.viewer,
          issues: { nodes: [t.wire.issue], pageInfo: t.wire.pageInfo }
        }
      });
    });
    await expect(t.service.refresh(f.ownerId, f.accountId)).rejects.toBeDefined();
    expect(t.fetch).toHaveBeenCalledOnce();
    expect(t.confirm).not.toHaveBeenCalled();
    expect(t.complete).not.toHaveBeenCalled();
    expect(t.release).toHaveBeenCalledOnce();
  });

  it("denies wrong owners and mismatched credential identities before provider I/O", async () => {
    const t = fixture();
    await expect(t.service.refresh(f.viewerId, f.accountId)).rejects.toMatchObject({
      code: "unavailable"
    });
    t.access.mockResolvedValueOnce({
      accessToken: "synthetic",
      connectionId: f.accountId,
      grantRevision: 1,
      identity: { ...t.wire.identity, viewerId: f.claimToken }
    });
    await expect(t.service.refresh(f.ownerId, f.accountId)).rejects.toMatchObject({
      code: "conflict"
    });
    expect(t.fetch).not.toHaveBeenCalled();
    expect(t.confirm).not.toHaveBeenCalled();
  });

  it("uses bounded backoff and a quiet circuit after three failures", async () => {
    const t = fixture();
    t.connection.consecutiveFailures = 2;
    t.fetch.mockResolvedValueOnce(
      Response.json({ errors: [{ message: "Transient" }] }, { status: 503 })
    );
    await expect(t.service.refresh(f.ownerId, f.accountId)).rejects.toMatchObject({
      code: "unavailable"
    });
    expect(t.complete).toHaveBeenCalledWith(
      f.ownerId,
      f.accountId,
      expect.objectContaining({
        consecutiveFailures: 3,
        retryNotBefore: new Date(now.getTime() + 900_000)
      })
    );
    const permission = fixture();
    permission.fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(permission.service.refresh(f.ownerId, f.accountId)).rejects.toMatchObject({
      code: "permission_required"
    });
    expect(permission.complete).toHaveBeenCalledWith(
      f.ownerId,
      f.accountId,
      expect.objectContaining({ health: "reauthorization_required", state: "permission_required" })
    );
  });

  it("retains the reset signal on a complete final page and never exceeds the fetch lease", async () => {
    const t = fixture();
    const reset = new Date(now.getTime() + 60_000);
    t.fetch.mockResolvedValueOnce(
      Response.json({
        data: {
          viewer: t.wire.viewer,
          issues: { nodes: [t.wire.issue], pageInfo: t.wire.pageInfo }
        }
      })
    );
    t.fetch.mockResolvedValueOnce(
      Response.json(
        {
          data: {
            viewer: t.wire.viewer,
            projects: { nodes: [t.wire.project], pageInfo: t.wire.pageInfo }
          }
        },
        {
          headers: {
            "X-RateLimit-Requests-Remaining": "0",
            "X-RateLimit-Requests-Reset": String(reset.getTime())
          }
        }
      )
    );
    await t.service.refresh(f.ownerId, f.accountId);
    expect(t.confirm.mock.calls[0]?.[2]).toMatchObject({ retryNotBefore: reset });
    const expired = fixture();
    expired.fetch.mockImplementationOnce(async () => {
      expired.setClock(new Date(now.getTime() + 120_001));
      return Response.json({
        data: {
          viewer: expired.wire.viewer,
          issues: { nodes: [expired.wire.issue], pageInfo: expired.wire.pageInfo }
        }
      });
    });
    await expect(expired.service.refresh(f.ownerId, f.accountId)).rejects.toMatchObject({
      code: "conflict"
    });
    expect(expired.fetch).toHaveBeenCalledOnce();
    expect(expired.confirm).not.toHaveBeenCalled();
  });

  it("bounds malformed continuation providers and preserves snapshots on persistence conflicts", async () => {
    const t = fixture();
    const forever = async () => ({
      items: [],
      complete: false,
      continuation: { kind: "linear_provider_continuation" as const },
      retryAt: null,
      confirmedAt: now
    });
    await expect(
      createLinearObservationService({
        ...t.options,
        providerFactory: () => ({
          listIssues: forever,
          listProjects: forever,
          getWorkspaceContext: () => ({
            workspaceId: f.workspaceId,
            viewerId: f.viewerId,
            workspaceName: "Synthetic workspace",
            workspaceUrlKey: "synthetic"
          })
        })
      }).refresh(f.ownerId, f.accountId)
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(t.confirm).not.toHaveBeenCalled();
    const stale = fixture();
    stale.confirm.mockRejectedValueOnce(new Error("Persistence failed with private data"));
    await expect(stale.service.refresh(f.ownerId, f.accountId)).rejects.toMatchObject({
      code: "unavailable"
    });
    expect(stale.complete).not.toHaveBeenCalled();
    expect(stale.release).toHaveBeenCalledOnce();
  });

  it("isolates account failures and bounds the owned account sweep", async () => {
    const t = fixture();
    const failedId = "a2000000-0000-4000-8000-000000000002";
    t.listConnections.mockResolvedValueOnce([{ ...t.connection, id: failedId }, t.connection]);
    await expect(t.service.refreshOwner(f.ownerId)).resolves.toEqual({
      accounts: [
        { status: "failed", accountId: failedId, reason: "not_found" },
        {
          status: "confirmed",
          accountId: f.accountId,
          resourceCount: 2,
          confirmedAt: now.toISOString()
        }
      ]
    });
    expect(t.confirm).toHaveBeenCalledOnce();
    const bounded = fixture();
    bounded.listConnections.mockResolvedValueOnce(Array(26).fill(bounded.connection));
    await expect(bounded.service.refreshOwner(f.ownerId)).rejects.toMatchObject({
      code: "conflict"
    });
    expect(bounded.fetch).not.toHaveBeenCalled();
    const deleting = fixture();
    deleting.setDeleting(true);
    await expect(deleting.service.refreshOwner(f.ownerId)).rejects.toMatchObject({
      code: "conflict"
    });
    expect(deleting.listConnections).not.toHaveBeenCalled();
  });
});
