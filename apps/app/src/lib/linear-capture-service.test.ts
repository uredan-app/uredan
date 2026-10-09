import {
  createIntegrationProviderRegistry,
  linearProviderManifestV1,
  type LinearWorkResourceV1
} from "@uredan/application";
import {
  TaskConflictError,
  type IntegrationConnectionProjection,
  type IntegrationConnectionRepository,
  type LinearAdministrationRepository,
  type LinearCaptureResourceRepository,
  type TaskRepository,
  type createProfileRepository
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  linearObservationEnvironment,
  linearObservationFixture as f,
  linearObservationWire
} from "../../test-fixtures/linear-observations";
import { createLinearCaptureService } from "./linear-capture-service";
import { resolveLinearIntegrationConfig } from "./linear-integration-config";
import { createLinearWorkHandles } from "./linear-work-handles";
import { linearWorkQueries } from "./linear-work-provider";
import { annotateRouteTelemetry } from "./route-telemetry";
import type { createLinearIntegrationService } from "./linear-integration-service";

vi.mock("./route-telemetry", () => ({ annotateRouteTelemetry: vi.fn() }));
type Mutable<T> = { -readonly [Key in keyof T]: T[Key] };
type Scope = NonNullable<Awaited<ReturnType<LinearAdministrationRepository["getScope"]>>>;
const localResourceId = "b4000000-0000-4000-8000-000000000001";
const initialNow = new Date("2026-10-09T22:30:00Z");
function fixture(kind: "issue" | "project" = "issue") {
  const wire = linearObservationWire(initialNow),
    environment: Record<string, string> = linearObservationEnvironment();
  let clock = initialNow,
    registered = true,
    deleting = false,
    writable = true;
  const scope: Scope = {
    ownerId: f.ownerId,
    connectionId: f.accountId,
    providerSubjectId: f.viewerId,
    workspaceId: f.workspaceId,
    viewerId: f.viewerId,
    workspaceName: "Synthetic workspace",
    workspaceUrlKey: "synthetic",
    paused: false,
    selectedScope: { teams: [{ teamId: f.teamId, projectIds: null, includeUnprojected: true }] },
    version: 1,
    grantRevision: 1,
    health: "healthy",
    createdAt: clock,
    updatedAt: clock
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
    retryNotBefore: null,
    discoveryClaimToken: null,
    discoveryClaimExpiresAt: null
  } as Mutable<IntegrationConnectionProjection>;
  const resource: LinearWorkResourceV1 = {
    identity: {
      provider: "linear",
      providerInstanceId: f.workspaceId,
      resourceType: kind,
      immutableResourceId: kind === "issue" ? f.issueId : f.projectId
    },
    title: kind === "issue" ? wire.issue.title : wire.project.name,
    identifier: kind === "issue" ? "SYN-1" : null,
    workspace: { id: f.workspaceId, name: "Synthetic workspace" },
    teams: [{ id: f.teamId, key: "SYN", name: "Synthetic team" }],
    project: null,
    parentId: null,
    parentIdentifier: null,
    providerState: {
      id: f.stateId,
      name: kind === "issue" ? "Triage" : "Planned",
      type: kind === "issue" ? "triage" : "planned"
    },
    relationships: kind === "issue" ? ["author"] : [],
    priority: 0,
    estimate: kind === "issue" ? 5 : null,
    dueDate: null,
    startDate: null,
    targetDate: null,
    externalUrl: kind === "issue" ? wire.issue.url : wire.project.url,
    archivedAt: null,
    providerUpdatedAt: wire.issue.updatedAt,
    lastConfirmedAt: clock.toISOString()
  };
  const getScope = vi
    .fn<LinearAdministrationRepository["getScope"]>()
    .mockImplementation(async (owner, account) =>
      owner === f.ownerId && account === f.accountId ? structuredClone(scope) : null
    );
  const getConnection = vi
    .fn<IntegrationConnectionRepository["getConnection"]>()
    .mockImplementation(async () => structuredClone(connection));
  const claim = vi
    .fn<IntegrationConnectionRepository["claimConnectionDiscovery"]>()
    .mockImplementation(async () => {
      connection.discoveryClaimToken = f.claimToken;
      connection.discoveryClaimExpiresAt = new Date(clock.getTime() + 120_000);
      return {
        kind: "claimed",
        claim: {
          connection,
          claimToken: f.claimToken,
          claimExpiresAt: connection.discoveryClaimExpiresAt
        }
      };
    });
  const complete = vi
    .fn<IntegrationConnectionRepository["completeConnectionDiscoveryClaim"]>()
    .mockResolvedValue(connection);
  const release = vi
    .fn<IntegrationConnectionRepository["releaseConnectionDiscoveryClaim"]>()
    .mockResolvedValue(true);
  const access = vi
    .fn<ReturnType<typeof createLinearIntegrationService>["access"]>()
    .mockResolvedValue({
      accessToken: "synthetic-access",
      connectionId: f.accountId,
      grantRevision: 1,
      identity: wire.identity
    });
  const resolve = vi
    .fn<LinearCaptureResourceRepository["resolve"]>()
    .mockImplementation(async () => structuredClone(resource));
  const receipts = new Map<
    string,
    { digest: string; result: Awaited<ReturnType<TaskRepository["createFromLinearWorkResource"]>> }
  >();
  const create = vi
    .fn<TaskRepository["createFromLinearWorkResource"]>()
    .mockImplementation(async (_owner, input) => {
      const result = {
        taskId: "b1000000-0000-4000-8000-000000000001",
        resourceId: input.itemId,
        linkId: "b2000000-0000-4000-8000-000000000001",
        result: "created" as const
      };
      receipts.set(input.idempotencyKey, { digest: input.requestDigest, result });
      return result;
    });
  const receipt = vi
    .fn<TaskRepository["getLinearTaskCaptureReceipt"]>()
    .mockImplementation(async (_owner, key, digest) => {
      const saved = receipts.get(key);
      if (saved && saved.digest !== digest) throw new TaskConflictError();
      return saved?.result ?? null;
    });
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_url, init) => {
    const { query } = JSON.parse(init!.body as string);
    if (query !== linearWorkQueries[kind]) throw new Error("Unexpected query");
    return Response.json({ data: { viewer: wire.viewer, [kind]: wire[kind] } });
  });
  const canWrite = vi.fn(async () => writable);
  const profiles = {
    get: vi.fn(
      async () =>
        ({ userId: f.ownerId, timezone: "Europe/Zagreb" }) as NonNullable<
          Awaited<ReturnType<ReturnType<typeof createProfileRepository>["get"]>>
        >
    )
  };
  const registry = createIntegrationProviderRegistry([linearProviderManifestV1]);
  const options = {
    environment,
    now: () => clock,
    entitlements: { canWrite },
    profiles,
    administration: { getScope },
    connections: {
      getConnection,
      claimConnectionDiscovery: claim,
      completeConnectionDiscoveryClaim: complete,
      releaseConnectionDiscoveryClaim: release
    },
    resources: { resolve },
    tasks: { getLinearTaskCaptureReceipt: receipt, createFromLinearWorkResource: create },
    access,
    fetch,
    ownerDeletionFence: { isCalendarOwnerDeletionInProgress: async () => deleting },
    registry: { ...registry, getExact: () => (registered ? registry.getExact("linear", 1) : null) }
  };
  const secrets = resolveLinearIntegrationConfig(environment).secrets!;
  const handle = createLinearWorkHandles(secrets.identityKeys, () => clock).capture(f.ownerId, {
    resourceId: localResourceId,
    connectionId: f.accountId,
    grantRevision: 1,
    scopeVersion: 1,
    observationVersion: 1
  });
  const input = {
    provider: "linear" as const,
    captureHandle: handle,
    destination: { kind: "braindump" as const },
    idempotencyKey: "b3000000-0000-4000-8000-000000000001"
  };
  return {
    options,
    service: createLinearCaptureService(options),
    input,
    resource,
    scope,
    connection,
    wire,
    environment,
    create,
    receipt,
    resolve,
    claim,
    complete,
    release,
    access,
    fetch,
    canWrite,
    profiles,
    setClock: (value: Date) => {
      clock = value;
    },
    setRegistered: (value: boolean) => {
      registered = value;
    },
    setWritable: (value: boolean) => {
      writable = value;
    },
    setDeleting: (value: boolean) => {
      deleting = value;
    }
  };
}

describe("Linear canonical capture adapter", () => {
  it.each(["issue", "project"] as const)(
    "refetches only the exact %s and never maps source context to task properties",
    async (kind) => {
      const x = fixture(kind);
      const result = await x.service.capture(f.ownerId, x.input);
      expect(result).toMatchObject({
        provider: "linear",
        result: "created",
        requestedDestination: { kind: "braindump" }
      });
      expect(x.fetch).toHaveBeenCalledTimes(1);
      const request = JSON.parse(x.fetch.mock.calls[0]![1]!.body as string);
      expect(request.query).toBe(linearWorkQueries[kind]);
      expect(request.variables.id).toBe(x.resource.identity.immutableResourceId);
      expect(request.query).not.toContain("mutation");
      expect(x.create).toHaveBeenCalledWith(
        f.ownerId,
        expect.objectContaining({
          title: x.resource.title,
          notes: null,
          plannedMinutes: null,
          plannedDate: null,
          backlogWeekStart: null,
          listId: null,
          priority: "none",
          dueDate: null,
          authority: expect.objectContaining({
            resource: expect.objectContaining({ estimate: kind === "issue" ? 5 : null }),
            claimToken: f.claimToken,
            handleExpiresAt: new Date(initialNow.getTime() + 600_000)
          })
        })
      );
      expect(x.resolve).toHaveBeenCalledWith(f.ownerId, {
        resourceId: localResourceId,
        connectionId: f.accountId,
        grantRevision: 1,
        scopeVersion: 1,
        observationVersion: 1,
        expiresAt: new Date(initialNow.getTime() + 600_000)
      });
      expect(x.release).not.toHaveBeenCalled();
      expect(x.complete).not.toHaveBeenCalled();
    }
  );

  it("resolves Today from the persisted timezone and honors only explicit Quick Add properties", async () => {
    const x = fixture();
    await x.service.capture(f.ownerId, { ...x.input, destination: { kind: "today" } });
    expect(x.create.mock.calls[0]![1].plannedDate).toBe("2026-10-10");
    const y = fixture();
    await y.service.capture(f.ownerId, {
      ...y.input,
      destination: { kind: "quick_add" },
      taskDraft: {
        title: "Manual title",
        notes: "Explicit owner notes",
        plannedMinutes: 45,
        plannedDate: "2026-10-12",
        priority: "high",
        listId: f.teamId,
        dueDate: "2026-10-13",
        dueTime: "12:30",
        labelIds: [f.stateId]
      }
    });
    expect(y.create.mock.calls[0]![1]).toMatchObject({
      title: "Manual title",
      notes: "Explicit owner notes",
      plannedMinutes: 45,
      plannedDate: "2026-10-12",
      priority: "high",
      listId: f.teamId,
      dueDate: "2026-10-13",
      dueTime: "12:30",
      labelIds: [f.stateId]
    });
  });

  it("returns committed evidence after expiry, key loss and disabled rollout without provider I/O", async () => {
    const x = fixture();
    const result = await x.service.capture(f.ownerId, x.input);
    x.setClock(new Date(initialNow.getTime() + 3_600_000));
    x.setRegistered(false);
    x.environment.UREDAN_LINEAR_ENABLED = "false";
    x.environment.UREDAN_LINEAR_IDENTITY_KEYS = "{}";
    expect(await x.service.capture(f.ownerId, x.input)).toEqual(result);
    expect(x.fetch).toHaveBeenCalledTimes(1);
    expect(x.create).toHaveBeenCalledTimes(1);
    await expect(
      x.service.capture(f.ownerId, { ...x.input, destination: { kind: "today" } })
    ).rejects.toMatchObject({ code: "CONFLICT" });
    x.setWritable(false);
    await expect(x.service.capture(f.ownerId, x.input)).rejects.toMatchObject({
      code: "READ_ONLY"
    });
  });

  it.each(["unregistered", "disabled", "excluded", "forged", "expired", "foreign owner"])(
    "rejects %s authority before credential or provider I/O",
    async (kind) => {
      const x = fixture();
      let owner: string = f.ownerId;
      let input = x.input;
      if (kind === "unregistered") x.setRegistered(false);
      if (kind === "disabled") x.environment.UREDAN_LINEAR_ENABLED = "false";
      if (kind === "excluded") x.environment.UREDAN_LINEAR_ROLLOUT_OWNER_IDS = f.viewerId;
      if (kind === "forged") input = { ...input, captureHandle: "forged" };
      if (kind === "expired") x.setClock(new Date(initialNow.getTime() + 600_000));
      if (kind === "foreign owner") {
        owner = f.viewerId;
        x.environment.UREDAN_LINEAR_ROLLOUT_OWNER_IDS = [f.ownerId, f.viewerId].join(",");
      }
      await expect(x.service.capture(owner, input)).rejects.toThrow();
      expect(x.access).not.toHaveBeenCalled();
      expect(x.fetch).not.toHaveBeenCalled();
      expect(x.create).not.toHaveBeenCalled();
    }
  );

  it.each([
    "grant",
    "scope",
    "viewer",
    "pause",
    "permission",
    "rollout",
    "entitlement",
    "deleting",
    "lease",
    "slug"
  ])("fences changed %s after provider read without a task or fallback", async (kind) => {
    const x = fixture();
    x.fetch.mockImplementation(async () => {
      if (kind === "grant") x.connection.grantRevision = 2;
      if (kind === "scope") x.scope.version = 2;
      if (kind === "viewer") x.scope.viewerId = f.ownerId;
      if (kind === "pause") x.scope.paused = true;
      if (kind === "permission") x.connection.state = "permission_required";
      if (kind === "rollout") x.environment.UREDAN_LINEAR_ENABLED = "false";
      if (kind === "entitlement") x.setWritable(false);
      if (kind === "deleting") x.setDeleting(true);
      if (kind === "lease") x.connection.discoveryClaimToken = f.ownerId;
      if (kind === "slug") x.scope.workspaceUrlKey = "other";
      return Response.json({ data: { viewer: x.wire.viewer, issue: x.wire.issue } });
    });
    await expect(x.service.capture(f.ownerId, x.input)).rejects.toThrow();
    expect(x.create).not.toHaveBeenCalled();
    expect(x.complete).not.toHaveBeenCalled();
    expect(x.release).toHaveBeenCalledWith(f.ownerId, f.accountId, { claimToken: f.claimToken });
  });

  it.each(["missing", "partial", "wrong identity", "network"])(
    "rejects a %s response and keeps exact-source absence separate from account health",
    async (kind) => {
      const x = fixture();
      x.fetch.mockImplementation(async () => {
        if (kind === "network") throw new Error("raw-provider-token-and-task-content");
        return Response.json({
          data: {
            viewer: x.wire.viewer,
            issue:
              kind === "missing"
                ? null
                : kind === "wrong identity"
                  ? { ...x.wire.issue, id: f.projectId }
                  : x.wire.issue
          },
          ...(kind === "partial" ? { errors: [{ message: "raw-provider-content" }] } : {})
        });
      });
      await expect(x.service.capture(f.ownerId, x.input)).rejects.toThrow();
      expect(x.create).not.toHaveBeenCalled();
      if (kind === "missing") expect(x.complete).not.toHaveBeenCalled();
      else expect(x.complete).toHaveBeenCalled();
      expect(JSON.stringify(vi.mocked(annotateRouteTelemetry).mock.calls)).not.toContain(
        "raw-provider"
      );
      expect(x.release).toHaveBeenCalled();
    }
  );

  it.each(["coalesced", "deferred"] as const)(
    "respects a %s claim without obtaining credentials or dispatching GraphQL",
    async (kind) => {
      const x = fixture();
      x.claim.mockResolvedValue({ kind, retryAt: new Date(initialNow.getTime() + 60_000) });
      await expect(x.service.capture(f.ownerId, x.input)).rejects.toMatchObject({
        code: "RATE_LIMITED",
        retryAfterSeconds: 60
      });
      expect(x.access).not.toHaveBeenCalled();
      expect(x.fetch).not.toHaveBeenCalled();
      expect(x.release).not.toHaveBeenCalled();
    }
  );

  it("preserves exhausted successful-response quota as commit backoff", async () => {
    const x = fixture();
    x.fetch.mockResolvedValue(
      Response.json(
        { data: { viewer: x.wire.viewer, issue: x.wire.issue } },
        {
          headers: {
            "X-RateLimit-Requests-Remaining": "0",
            "X-RateLimit-Requests-Reset": String(initialNow.getTime() + 60_000)
          }
        }
      )
    );
    await x.service.capture(f.ownerId, x.input);
    expect(x.create.mock.calls[0]![1].authority.retryNotBefore).toEqual(
      new Date(initialNow.getTime() + 60_000)
    );
  });
  it("rejects an unsupported status from exact refetch without task or account-health mutation", async () => {
    const x = fixture();
    x.wire.issue.state.type = "future_status";
    await expect(x.service.capture(f.ownerId, x.input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(x.create).not.toHaveBeenCalled();
    expect(x.complete).not.toHaveBeenCalled();
    expect(x.release).toHaveBeenCalledOnce();
  });
});
