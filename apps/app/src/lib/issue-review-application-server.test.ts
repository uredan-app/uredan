import {
  createIntegrationProviderRegistry,
  createTrustedBrowserPrincipal,
  linearProviderManifestV1
} from "@uredan/application";
import type {
  IntegrationConnectionProjection,
  IntegrationConnectionRepository,
  LinearAdministrationRepository,
  TaskView
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  linearObservationEnvironment,
  linearObservationFixture as f,
  linearObservationWire
} from "../../test-fixtures/linear-observations";
import { createIssueReviewApplicationRuntime } from "./issue-review-application-server";
import { linearWorkQueries } from "./linear-work-provider";

vi.mock("server-only", () => ({}));

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
const taskId = "b1000000-0000-4000-8000-000000000001";
const initial = new Date("2026-10-09T18:00:00.000Z");
const request = {
  provider: "linear" as const,
  taskId,
  taskVersion: 0,
  connectionId: f.accountId,
  teamId: f.teamId,
  projectId: null as string | null,
  fields: { title: "Reviewed task title", description: "Deliberately exported text" }
};
function fixture(version: 1 | 2 = 1) {
  let now = new Date(initial),
    registered = true,
    deleting = false,
    writable = true;
  const environment: Record<string, string> = {
    ...linearObservationEnvironment(),
    UREDAN_LINEAR_ISSUE_CREATE_ENABLED: "true"
  };
  const wire = linearObservationWire(initial);
  const selected = {
    teams: [{ teamId: f.teamId, projectIds: null as string[] | null, includeUnprojected: true }]
  };
  const scope: NonNullable<Awaited<ReturnType<LinearAdministrationRepository["getScope"]>>> = {
    ownerId: f.ownerId,
    connectionId: f.accountId,
    providerSubjectId: f.viewerId,
    workspaceId: f.workspaceId,
    viewerId: f.viewerId,
    workspaceName: "Synthetic workspace",
    workspaceUrlKey: "synthetic",
    paused: false,
    selectedScope: selected,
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
    accountLabel: "Synthetic account",
    grantRevision: 1,
    consecutiveFailures: 0,
    health: "healthy",
    state: null,
    retryNotBefore: null,
    discoveryClaimToken: null,
    discoveryClaimExpiresAt: null
  } as Mutable<IntegrationConnectionProjection>;
  const task = { id: taskId, version: 0, completedAt: null } as TaskView;
  let linked = false;
  const getScope = vi.fn<LinearAdministrationRepository["getScope"]>(async (owner, account) =>
    owner === f.ownerId && account === f.accountId ? structuredClone(scope) : null
  );
  const getConnection = vi.fn<IntegrationConnectionRepository["getConnection"]>(
    async (owner, account) =>
      owner === f.ownerId && account === f.accountId ? structuredClone(connection) : null
  );
  const claim = vi.fn<IntegrationConnectionRepository["claimConnectionDiscovery"]>(async () => {
    connection.discoveryClaimToken = f.claimToken;
    connection.discoveryClaimExpiresAt = new Date(now.getTime() + 120_000);
    return {
      kind: "claimed",
      claim: {
        connection,
        claimToken: f.claimToken,
        claimExpiresAt: connection.discoveryClaimExpiresAt
      }
    };
  });
  const complete = vi.fn<IntegrationConnectionRepository["completeConnectionDiscoveryClaim"]>(
    async (_owner, _id, outcome) => {
      if (
        connection.discoveryClaimToken !== outcome.claimToken ||
        connection.grantRevision !== outcome.expectedGrantRevision
      )
        return null;
      Object.assign(connection, outcome, {
        discoveryClaimToken: null,
        discoveryClaimExpiresAt: null
      });
      return connection;
    }
  );
  const release = vi.fn<IntegrationConnectionRepository["releaseConnectionDiscoveryClaim"]>(
    async () => true
  );
  const getTask = vi.fn(async (owner, id) =>
    owner === f.ownerId && id === taskId ? structuredClone(task) : null
  );
  const sources = vi.fn(async () => (linked ? ([{}] as never) : []));
  const registry = createIntegrationProviderRegistry([linearProviderManifestV1]);
  const access = vi.fn(async () => ({
    accessToken: "synthetic-token",
    connectionId: f.accountId,
    grantRevision: 1,
    identity: wire.identity
  }));
  const destinationTeam = {
    ...wire.team,
    updatedAt: initial.toISOString(),
    archivedAt: null,
    triageEnabled: false,
    triageIssueState: null,
    states: {
      nodes: [
        {
          id: f.stateId,
          name: "Backlog",
          type: "backlog",
          position: 1,
          updatedAt: initial.toISOString(),
          archivedAt: null,
          team: { id: f.teamId }
        }
      ],
      pageInfo: wire.pageInfo
    }
  };
  const todo = {
    ...destinationTeam.states.nodes[0]!,
    id: "b1000000-0000-4000-8000-000000000002",
    name: "Todo",
    type: "unstarted",
    position: 2
  };
  const destinationTeamV2 = {
    ...destinationTeam,
    defaultIssueState: todo,
    states: { ...destinationTeam.states, nodes: [...destinationTeam.states.nodes, todo] }
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    const { query } = JSON.parse(init!.body as string);
    if (
      query === linearWorkQueries.issueDestination ||
      query === linearWorkQueries.issueDestinationV2
    )
      return Response.json({
        data: {
          viewer: wire.viewer,
          team: query === linearWorkQueries.issueDestinationV2 ? destinationTeamV2 : destinationTeam
        }
      });
    if (query === linearWorkQueries.project)
      return Response.json({ data: { viewer: wire.viewer, project: wire.project } });
    throw new Error("Unexpected provider operation");
  });
  const runtime = createIssueReviewApplicationRuntime(
    { ownerId: f.ownerId, canWrite: true },
    {
      environment,
      registry: {
        ...registry,
        getExact: (provider, revision) =>
          registered ? registry.getExact(provider, revision) : null
      },
      now: () => now,
      tasks: { getById: getTask },
      sources: { listForTask: sources },
      administration: { getScope },
      connections: {
        getConnection,
        claimConnectionDiscovery: claim,
        completeConnectionDiscoveryClaim: complete,
        releaseConnectionDiscoveryClaim: release
      },
      ownerDeletionFence: { isCalendarOwnerDeletionInProgress: vi.fn(async () => deleting) },
      entitlements: { canWrite: vi.fn(async () => writable) },
      access,
      fetch
    }
  );
  const application = version === 1 ? runtime.application : runtime.applicationV2;
  return {
    application,
    principal: createTrustedBrowserPrincipal(f.ownerId),
    environment,
    scope,
    connection,
    task,
    fetch,
    getTask,
    getScope,
    getConnection,
    access,
    claim,
    complete,
    release,
    sources,
    destinationTeam,
    destinationTeamV2,
    wire,
    setRegistered(value: boolean) {
      registered = value;
    },
    setDeleting(value: boolean) {
      deleting = value;
    },
    setWritable(value: boolean) {
      writable = value;
    },
    setLinked(value: boolean) {
      linked = value;
    },
    setTime(value: Date) {
      now = value;
    }
  };
}
describe.each([1, 2] as const)("Linear issue-review runtime v%s", (version) => {
  if (version === 2) {
    it("binds configured Todo with a distinct review digest and rejects a changed default", async () => {
      const x = fixture(2);
      const review = await x.application.prepare(x.principal, request);
      expect(review.destination).toMatchObject({
        version: 2,
        effectiveDefaultCandidate: {
          name: "Todo",
          type: "unstarted",
          basis: "configured_team_default"
        },
        liveVerified: false,
        publicationAuthorized: false
      });
      const validated = await x.application.validateReview(
        x.principal,
        request,
        review.reviewHandle
      );
      expect(validated.binding.reviewVersion).toBe(2);
      const previous = await fixture(1).application.prepare(x.principal, request);
      expect(review.contentDigest).not.toBe(previous.contentDigest);
      expect(review.reviewDigest).not.toBe(previous.reviewDigest);
      await expect(
        x.application.validateReview(x.principal, request, previous.reviewHandle)
      ).rejects.toMatchObject({ code: "CONFLICT" });
      x.destinationTeamV2.defaultIssueState.name = "Ready";
      await expect(
        x.application.validateReview(x.principal, request, review.reviewHandle)
      ).rejects.toMatchObject({ code: "CONFLICT" });
    });
    it("uses Triage when configured and invalidates a handle on a Triage change", async () => {
      const x = fixture(2);
      const review = await x.application.prepare(x.principal, request);
      const triage = {
        ...x.destinationTeamV2.defaultIssueState,
        id: taskId,
        name: "Triage",
        type: "triage"
      };
      Object.assign(x.destinationTeamV2, { triageEnabled: true, triageIssueState: triage });
      x.destinationTeamV2.states.nodes.push(triage);
      await expect(
        x.application.validateReview(x.principal, request, review.reviewHandle)
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect((await x.application.prepare(x.principal, request)).destination).toMatchObject({
        effectiveDefaultCandidate: { name: "Triage", type: "triage", basis: "triage_configuration" }
      });
    });
  }
  it("reads only fixed metadata through a lease and prepares a real opaque review without a publishing operation", async () => {
    const x = fixture(version);
    const result = await x.application.prepare(x.principal, request);
    expect(result).toMatchObject({
      creationPermission: "required",
      publicationAuthorized: false,
      destination: { liveVerified: false }
    });
    expect(x.fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(x.fetch.mock.calls[0]![1]!.body as string)).toEqual({
      query:
        version === 1 ? linearWorkQueries.issueDestination : linearWorkQueries.issueDestinationV2,
      variables: { id: f.teamId }
    });
    expect(x.complete).toHaveBeenCalledWith(
      f.ownerId,
      f.accountId,
      expect.objectContaining({ health: "healthy", state: null, expectedGrantRevision: 1 })
    );
    expect(x.release).not.toHaveBeenCalled();
    expect(
      await x.application.validateReview(x.principal, request, result.reviewHandle)
    ).toMatchObject({
      binding: { taskVersion: 0, viewerId: f.viewerId, workspaceId: f.workspaceId }
    });
    expect(
      x.fetch.mock.calls.every(
        ([, init]) => !/\bmutation\b/.test(JSON.parse(init!.body as string).query)
      )
    ).toBe(true);
  });
  it("validates an exact compatible project through a second fixed read", async () => {
    const x = fixture(version);
    const result = await x.application.prepare(x.principal, { ...request, projectId: f.projectId });
    expect(result.project).toEqual({ id: f.projectId, name: "Synthetic project" });
    expect(x.fetch).toHaveBeenCalledTimes(2);
  });
  it("canonicalizes project-selection order without widening authority", async () => {
    const x = fixture(version);
    x.scope.selectedScope.teams[0]!.projectIds = [taskId, f.projectId];
    expect(
      (await x.application.prepare(x.principal, { ...request, projectId: f.projectId })).project?.id
    ).toBe(f.projectId);
  });
  it.each(["registry", "read_gate", "create_gate", "cohort", "readonly"])(
    "rejects %s before data/provider work",
    async (kind) => {
      const x = fixture(version);
      if (kind === "registry") x.setRegistered(false);
      if (kind === "read_gate") x.environment.UREDAN_LINEAR_ENABLED = "false";
      if (kind === "create_gate") x.environment.UREDAN_LINEAR_ISSUE_CREATE_ENABLED = "false";
      if (kind === "cohort") x.environment.UREDAN_LINEAR_ROLLOUT_OWNER_IDS = taskId;
      if (kind === "readonly") x.setWritable(false);
      await expect(x.application.prepare(x.principal, request)).rejects.toMatchObject({
        code: kind === "readonly" ? "READ_ONLY" : "UNAVAILABLE"
      });
      expect(x.getTask).not.toHaveBeenCalled();
      expect(x.access).not.toHaveBeenCalled();
      expect(x.fetch).not.toHaveBeenCalled();
    }
  );
  it("default runtime stays inert without environment credentials despite registration", async () => {
    const x = fixture(version);
    const app = createIssueReviewApplicationRuntime(
      { ownerId: f.ownerId, canWrite: true },
      {
        environment: {},
        tasks: { getById: x.getTask },
        sources: { listForTask: x.sources },
        fetch: x.fetch
      }
    ).application;
    await expect(app.prepare(x.principal, request)).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(x.getTask).not.toHaveBeenCalled();
    expect(x.fetch).not.toHaveBeenCalled();
  });
  it.each([
    "deleted_owner",
    "linked_task",
    "foreign_task",
    "foreign_account",
    "paused",
    "workspace",
    "subject",
    "grant",
    "permission",
    "backoff"
  ])("rejects %s before provider work", async (kind) => {
    const x = fixture(version);
    const input = { ...request };
    if (kind === "deleted_owner") x.setDeleting(true);
    if (kind === "linked_task") x.setLinked(true);
    if (kind === "foreign_task") input.taskId = f.issueId;
    if (kind === "foreign_account") input.connectionId = taskId as typeof f.accountId;
    if (kind === "paused") x.scope.paused = true;
    if (kind === "workspace") x.connection.providerInstance = taskId;
    if (kind === "subject") x.connection.providerSubjectId = taskId;
    if (kind === "grant") x.scope.grantRevision++;
    if (kind === "permission") x.connection.health = "reauthorization_required";
    if (kind === "backoff") x.connection.retryNotBefore = new Date(initial.getTime() + 60_000);
    await expect(x.application.prepare(x.principal, input)).rejects.toMatchObject({
      code: expect.any(String)
    });
    expect(x.fetch).not.toHaveBeenCalled();
  });
  it.each(["scope", "grant", "kill", "deletion", "lease", "readonly", "task", "source"])(
    "rejects mid-read %s replacement and releases the owned lease",
    async (kind) => {
      const x = fixture(version);
      const original = x.fetch.getMockImplementation()!;
      x.fetch.mockImplementation(async (...args) => {
        const response = await original(...args);
        if (kind === "scope") x.scope.version++;
        if (kind === "grant") x.scope.grantRevision++;
        if (kind === "kill") x.environment.UREDAN_LINEAR_ISSUE_CREATE_ENABLED = "false";
        if (kind === "deletion") x.setDeleting(true);
        if (kind === "lease") x.connection.discoveryClaimToken = taskId;
        if (kind === "readonly") x.setWritable(false);
        if (kind === "task") x.task.version++;
        if (kind === "source") x.setLinked(true);
        return response;
      });
      await expect(
        x.application.prepare(x.principal, { ...request, projectId: f.projectId })
      ).rejects.toMatchObject({ code: expect.any(String) });
      if (!["task", "source"].includes(kind)) expect(x.fetch).toHaveBeenCalledTimes(1);
      if (["task", "source"].includes(kind)) expect(x.connection.discoveryClaimToken).toBeNull();
      else expect(x.release).toHaveBeenCalled();
    }
  );
  it("fails closed on missing/incomplete destination and never records a review", async () => {
    const x = fixture(version);
    x.destinationTeam.states.pageInfo.hasNextPage = true;
    await expect(x.application.prepare(x.principal, request)).rejects.toMatchObject({
      code: "UNAVAILABLE"
    });
    expect(x.complete).toHaveBeenCalledWith(
      f.ownerId,
      f.accountId,
      expect.objectContaining({ health: "degraded", state: "stale" })
    );
  });
  it("records permission loss using bounded machine values", async () => {
    const x = fixture(version);
    x.fetch.mockResolvedValue(new Response("private raw provider body", { status: 403 }));
    await expect(x.application.prepare(x.principal, request)).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
    expect(x.complete).toHaveBeenCalledWith(
      f.ownerId,
      f.accountId,
      expect.objectContaining({
        health: "reauthorization_required",
        state: "permission_required",
        statusReason: "work_permission_required"
      })
    );
    expect(JSON.stringify(x.complete.mock.calls)).not.toContain("private raw");
  });
});
