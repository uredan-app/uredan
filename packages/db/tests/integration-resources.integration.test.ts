import { createHash } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createIntegrationConnectionRepository,
  createIntegrationResourceRepository as createRawIntegrationResourceRepository,
  createProfileRepository,
  type AzureDevOpsResourceObservationInput,
  type ConfirmIntegrationConnectionInput,
  type IntegrationResourceRepository,
  type IntegrationProviderIdentityHash
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "b1000000-0000-4000-8000-000000000001";
const otherOwnerId = "b1000000-0000-4000-8000-000000000002";
const firstConnectionId = "b2000000-0000-4000-8000-000000000001";
const secondConnectionId = "b2000000-0000-4000-8000-000000000002";
const otherConnectionId = "b2000000-0000-4000-8000-000000000003";
const issuer = "https://login.microsoftonline.com/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/v2.0";
const organizationId = "11111111-1111-4111-8111-111111111111";
const projectId = "22222222-2222-4222-8222-222222222222";
const repositoryId = "33333333-3333-4333-8333-333333333333";
const otherOrganizationId = "44444444-4444-4444-8444-444444444444";
const now = new Date("2026-08-24T14:00:00.000Z");
const later = new Date("2026-08-24T14:05:00.000Z");
const grantedScopes = ["vso.profile", "vso.work", "vso.code"] as const;
const secret = {
  ciphertext: "A".repeat(32),
  nonce: "B".repeat(16),
  authTag: "C".repeat(22),
  keyVersion: "v1"
};

let harness: PostgresTestHarness;

type TestResourceConfirmation = Omit<
  Parameters<IntegrationResourceRepository["confirmResources"]>[2],
  "expectedDiscoveryClaimToken"
>;

function createIntegrationResourceRepository(database = harness.database) {
  const connections = createIntegrationConnectionRepository(database);
  const repository = createRawIntegrationResourceRepository(database);
  return {
    ...repository,
    async confirmResources(owner: string, connectionId: string, input: TestResourceConfirmation) {
      let claimToken = "00000000-0000-4000-8000-000000000000";
      try {
        const claim = await connections.claimConnectionDiscovery(owner, connectionId, {
          expectedGrantRevision: input.expectedGrantRevision,
          now: input.confirmedAt,
          leaseMilliseconds: 10 * 60_000
        });
        if (claim.kind !== "claimed") throw new Error("Expected a test discovery claim.");
        claimToken = claim.claim.claimToken;
      } catch {
        return repository.confirmResources(owner, connectionId, {
          ...input,
          expectedDiscoveryClaimToken: claimToken
        });
      }
      try {
        return await repository.confirmResources(owner, connectionId, {
          ...input,
          expectedDiscoveryClaimToken: claimToken
        });
      } finally {
        await connections.releaseConnectionDiscoveryClaim(owner, connectionId, {
          claimToken,
          now: input.confirmedAt
        });
      }
    }
  };
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function providerIdentity(value: string): IntegrationProviderIdentityHash {
  return { hash: digest(value), keyVersion: "v1" };
}

function sourceDigest(
  owner: string,
  providerInstanceId: string,
  resourceType: "organization" | "project" | "repository",
  immutableResourceId: string,
  provider = "azure_devops"
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-source-identity-v1",
        owner,
        provider,
        providerInstanceId,
        resourceType,
        immutableResourceId
      ]),
      "utf8"
    )
    .digest("hex");
}

function connectionConfirmation(
  id: string,
  subjectValue: string,
  accountValue: string,
  label: string
): ConfirmIntegrationConnectionInput {
  const subject = providerIdentity(subjectValue);
  const account = providerIdentity(accountValue);
  return {
    id,
    provider: "azure_devops",
    providerInstance: issuer,
    providerSubjectHash: subject.hash,
    providerSubjectKeyVersion: subject.keyVersion,
    providerSubjectCandidates: [subject],
    providerAccountHash: account.hash,
    providerAccountKeyVersion: account.keyVersion,
    providerAccountCandidates: [account],
    accountLabel: label,
    grantedScopes,
    secret,
    accessTokenExpiresAt: new Date(now.getTime() + 60 * 60_000),
    refreshTokenExpiresAt: new Date(now.getTime() + 90 * 24 * 60 * 60_000),
    now
  };
}

function resourceIdentity(
  owner: string,
  providerInstanceId: string,
  resourceType: "organization" | "project" | "repository",
  immutableResourceId: string
) {
  return {
    provider: "azure_devops" as const,
    providerInstanceId,
    resourceType,
    immutableResourceId,
    sourceIdentityDigest: sourceDigest(owner, providerInstanceId, resourceType, immutableResourceId)
  };
}

function resourceGraph(
  owner = ownerId,
  options: {
    organizationId?: string;
    projectId?: string;
    repositoryId?: string;
    projectLabel?: string;
    repositoryAvailable?: boolean;
  } = {}
): AzureDevOpsResourceObservationInput[] {
  const organization = options.organizationId ?? organizationId;
  const project = options.projectId ?? projectId;
  const repository = options.repositoryId ?? repositoryId;
  const organizationIdentity = resourceIdentity(owner, organization, "organization", organization);
  const projectIdentity = resourceIdentity(owner, organization, "project", project);
  const repositoryIdentity = resourceIdentity(owner, organization, "repository", repository);
  return [
    {
      identity: organizationIdentity,
      parentIdentity: null,
      label: "Uredan organization",
      providerAvailable: true
    },
    {
      identity: projectIdentity,
      parentIdentity: organizationIdentity,
      label: options.projectLabel ?? "Planner project",
      providerAvailable: true
    },
    {
      identity: repositoryIdentity,
      parentIdentity: projectIdentity,
      label: "uredan repository",
      providerAvailable: options.repositoryAvailable ?? true
    }
  ];
}

async function seedConnections() {
  const connections = createIntegrationConnectionRepository(harness.database);
  const first = await connections.confirmConnection(
    ownerId,
    connectionConfirmation(firstConnectionId, "entra-a", "profile-a", "Primary account")
  );
  const second = await connections.confirmConnection(
    ownerId,
    connectionConfirmation(secondConnectionId, "entra-b", "profile-b", "Guest account")
  );
  const other = await connections.confirmConnection(
    otherOwnerId,
    connectionConfirmation(otherConnectionId, "entra-other", "profile-other", "Other owner")
  );
  return {
    firstSubjectId: first.connection.providerSubjectId,
    secondSubjectId: second.connection.providerSubjectId,
    otherSubjectId: other.connection.providerSubjectId
  };
}

async function tableCount(table: string, owner = ownerId): Promise<number> {
  if (!/^[a-z_]+$/.test(table)) throw new Error("Unsafe test table name.");
  const [row] = await harness.queryRows<{ count: number }>(
    `select count(*)::integer as count from ${table} where owner_id = $1::uuid`,
    [owner]
  );
  return row?.count ?? 0;
}

async function waitUntilBlockedBy(
  blockerPid: number,
  label: string,
  timeoutMilliseconds = 2_000
): Promise<void> {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    const [result] = await harness.queryRows<{ blocked: number }>(
      `select count(*)::integer as blocked
         from pg_stat_activity
        where $1::integer = any(pg_blocking_pids(pid))`,
      [blockerPid]
    );
    if ((result?.blocked ?? 0) >= 1) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`${label} did not block within ${timeoutMilliseconds}ms.`);
}

describePostgres("provider-neutral integration resource persistence", () => {
  beforeAll(async () => {
    harness = await createPostgresTestHarness();
    await harness.assertMigrationsApplied();
  }, 30_000);

  afterAll(async () => {
    if (!harness) return;
    try {
      await harness.reset();
    } finally {
      await harness.close();
    }
  });

  beforeEach(async () => {
    await harness.reset();
    await harness.seedAuthUsers([ownerId, otherOwnerId]);
    for (const userId of [ownerId, otherOwnerId]) {
      await createProfileRepository(harness.database).ensureWithTrial({
        userId,
        timezone: "Europe/Zagreb",
        now
      });
    }
  });

  it("deduplicates canonical resources across connections while retaining exact observations", async () => {
    const { firstSubjectId, secondSubjectId, otherSubjectId } = await seedConnections();
    const resources = createIntegrationResourceRepository(harness.database);

    const first = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(),
      confirmedAt: now
    });
    expect(first).toMatchObject({
      createdResources: 3,
      createdObservations: 3,
      updatedObservations: 0
    });
    expect(first.resources).toHaveLength(3);
    expect(first.resources.every(({ version }) => version === 1)).toBe(true);

    const replay = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(),
      confirmedAt: now
    });
    expect(replay).toMatchObject({
      createdResources: 0,
      createdObservations: 0,
      updatedObservations: 0
    });
    expect(replay.resources.every(({ version }) => version === 1)).toBe(true);

    const freshReplay = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(),
      confirmedAt: later
    });
    expect(freshReplay).toMatchObject({
      createdResources: 0,
      createdObservations: 0,
      updatedObservations: 3
    });
    expect(freshReplay.resources.every(({ version }) => version === 1)).toBe(true);
    expect(
      freshReplay.resources.every(
        ({ lastConfirmedAt }) => lastConfirmedAt.getTime() === later.getTime()
      )
    ).toBe(true);

    const second = await resources.confirmResources(ownerId, secondConnectionId, {
      expectedProviderSubjectId: secondSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(ownerId, { projectLabel: "Planner through guest" }),
      confirmedAt: now
    });
    expect(second).toMatchObject({
      createdResources: 0,
      createdObservations: 3,
      updatedObservations: 0
    });
    expect(await tableCount("integration_source_resources")).toBe(3);
    expect(await tableCount("integration_resource_observations")).toBe(6);
    expect(
      (await resources.listResources(ownerId, firstConnectionId)).find(
        ({ resourceType }) => resourceType === "project"
      )?.label
    ).toBe("Planner project");
    expect(
      (await resources.listResources(ownerId, secondConnectionId)).find(
        ({ resourceType }) => resourceType === "project"
      )?.label
    ).toBe("Planner through guest");

    const otherOwner = await resources.confirmResources(otherOwnerId, otherConnectionId, {
      expectedProviderSubjectId: otherSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(otherOwnerId),
      confirmedAt: now
    });
    expect(otherOwner.createdResources).toBe(3);
    expect(await tableCount("integration_source_resources", otherOwnerId)).toBe(3);
    await expect(resources.listResources(otherOwnerId, firstConnectionId)).resolves.toEqual([]);
  });

  it("updates only one connection observation and rejects stale or inconsistent confirmation", async () => {
    const { firstSubjectId, secondSubjectId } = await seedConnections();
    const resources = createIntegrationResourceRepository(harness.database);
    for (const [connectionId, subjectId] of [
      [firstConnectionId, firstSubjectId],
      [secondConnectionId, secondSubjectId]
    ] as const) {
      await resources.confirmResources(ownerId, connectionId, {
        expectedProviderSubjectId: subjectId,
        expectedGrantRevision: 1,
        resources: resourceGraph(),
        confirmedAt: now
      });
    }

    const renamed = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(ownerId, { projectLabel: "Renamed project" }),
      confirmedAt: later
    });
    expect(renamed.updatedObservations).toBe(3);
    expect(renamed.resources.find(({ resourceType }) => resourceType === "project")).toMatchObject({
      label: "Renamed project",
      version: 2
    });
    expect(
      (await resources.listResources(ownerId, secondConnectionId)).find(
        ({ resourceType }) => resourceType === "project"
      )
    ).toMatchObject({ label: "Planner project", version: 1 });

    await expect(
      resources.confirmResources(ownerId, firstConnectionId, {
        expectedProviderSubjectId: firstSubjectId,
        expectedGrantRevision: 1,
        resources: resourceGraph(ownerId, { projectLabel: "Out of order" }),
        confirmedAt: now
      })
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      resources.confirmResources(ownerId, firstConnectionId, {
        expectedProviderSubjectId: firstSubjectId,
        expectedGrantRevision: 1,
        resources: resourceGraph(ownerId, { projectLabel: "Same-time conflict" }),
        confirmedAt: later
      })
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("marks resources omitted from a complete discovery unavailable and restores them later", async () => {
    const { firstSubjectId } = await seedConnections();
    const resources = createIntegrationResourceRepository(harness.database);
    await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(),
      confirmedAt: now
    });

    const omissionTime = new Date(later.getTime() + 1_000);
    const omitted = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph().slice(0, 2),
      confirmedAt: omissionTime
    });
    expect(omitted.resources).toHaveLength(3);
    expect(
      omitted.resources.find(({ resourceType }) => resourceType === "repository")
    ).toMatchObject({
      providerAvailable: false,
      health: "degraded",
      state: "paused",
      statusReason: "provider_unavailable",
      version: 2,
      lastConfirmedAt: omissionTime
    });

    const restoredTime = new Date(omissionTime.getTime() + 1_000);
    const restored = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(),
      confirmedAt: restoredTime
    });
    expect(
      restored.resources.find(({ resourceType }) => resourceType === "repository")
    ).toMatchObject({
      providerAvailable: true,
      health: "healthy",
      state: null,
      statusReason: null,
      version: 3,
      lastConfirmedAt: restoredTime
    });
  });

  it("retains resource-scoped permission loss distinctly from provider unavailability", async () => {
    const { firstSubjectId } = await seedConnections();
    const resources = createIntegrationResourceRepository(harness.database);
    const graph = resourceGraph();
    await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: graph,
      confirmedAt: now
    });
    const confirmed = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: graph.slice(0, 2),
      omissionScopes: [
        {
          parentIdentity: graph[1]!.identity,
          omittedResourceType: "repository",
          statusReason: "permission_required"
        }
      ],
      confirmedAt: later
    });

    expect(
      confirmed.resources.find(({ resourceType }) => resourceType === "repository")
    ).toMatchObject({
      providerAvailable: false,
      health: "reauthorization_required",
      state: "permission_required",
      statusReason: "permission_required"
    });
  });

  it("fences resource snapshots by discovery token and atomically persists and recovers first-time repository omissions", async () => {
    const { firstSubjectId } = await seedConnections();
    const connections = createIntegrationConnectionRepository(harness.database);
    const resources = createRawIntegrationResourceRepository(harness.database);
    const degradedAt = new Date(now.getTime() + 1_000);
    await expect(
      connections.updateConnectionHealth(ownerId, firstConnectionId, {
        expectedGrantRevision: 1,
        health: "degraded",
        state: "stale",
        statusReason: "provider_unavailable",
        consecutiveFailures: 1,
        retryNotBefore: null,
        now: degradedAt
      })
    ).resolves.toMatchObject({ health: "degraded", state: "stale" });

    const staleClaim = await connections.claimConnectionDiscovery(ownerId, firstConnectionId, {
      expectedGrantRevision: 1,
      now: degradedAt,
      leaseMilliseconds: 10_000
    });
    if (staleClaim.kind !== "claimed") throw new Error("Expected the initial discovery claim.");
    await harness.queryRows(
      `update integration_connection_discovery_claims
          set updated_at = clock_timestamp() - interval '2 seconds',
              claim_expires_at = clock_timestamp() - interval '1 second'
        where owner_id = $1::uuid and connection_id = $2::uuid`,
      [ownerId, firstConnectionId]
    );
    const reclaimedAt = new Date(degradedAt.getTime() + 10_000);
    const currentClaim = await connections.claimConnectionDiscovery(ownerId, firstConnectionId, {
      expectedGrantRevision: 1,
      now: reclaimedAt,
      leaseMilliseconds: 60_000
    });
    if (currentClaim.kind !== "claimed") throw new Error("Expected an expired-lease takeover.");
    expect(currentClaim.claim.claimToken).not.toBe(staleClaim.claim.claimToken);

    const graph = resourceGraph();
    await expect(
      resources.confirmResources(ownerId, firstConnectionId, {
        expectedProviderSubjectId: firstSubjectId,
        expectedGrantRevision: 1,
        expectedDiscoveryClaimToken: staleClaim.claim.claimToken,
        resources: graph.slice(0, 2),
        confirmedAt: reclaimedAt
      })
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await tableCount("integration_source_resources")).toBe(0);
    await expect(connections.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      health: "degraded",
      state: "stale",
      discoveryClaimToken: currentClaim.claim.claimToken
    });

    await harness.queryRows(
      `update integration_connection_discovery_claims
          set updated_at = clock_timestamp() - interval '2 seconds',
              claim_expires_at = clock_timestamp() - interval '1 second'
        where owner_id = $1::uuid and connection_id = $2::uuid`,
      [ownerId, firstConnectionId]
    );
    await expect(
      resources.confirmResources(ownerId, firstConnectionId, {
        expectedProviderSubjectId: firstSubjectId,
        expectedGrantRevision: 1,
        expectedDiscoveryClaimToken: currentClaim.claim.claimToken,
        resources: graph.slice(0, 2),
        confirmedAt: reclaimedAt
      })
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await tableCount("integration_source_resources")).toBe(0);
    await expect(connections.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      health: "degraded",
      state: "stale"
    });
    const publishClaim = await connections.claimConnectionDiscovery(ownerId, firstConnectionId, {
      expectedGrantRevision: 1,
      now: reclaimedAt,
      leaseMilliseconds: 60_000
    });
    if (publishClaim.kind !== "claimed") throw new Error("Expected the publishing claim.");

    const omittedAt = new Date(reclaimedAt.getTime() + 1_000);
    const omitted = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      expectedDiscoveryClaimToken: publishClaim.claim.claimToken,
      resources: graph.slice(0, 2),
      omissionScopes: [
        {
          parentIdentity: graph[0]!.identity,
          omittedResourceType: "repository",
          statusReason: "permission_required"
        },
        {
          parentIdentity: graph[1]!.identity,
          omittedResourceType: "repository",
          statusReason: "permission_required"
        }
      ],
      confirmedAt: omittedAt
    });
    expect(omitted.resources).toHaveLength(2);
    expect(
      omitted.resources.every(
        (resource) =>
          resource.providerAvailable &&
          resource.health === "healthy" &&
          resource.state === null &&
          resource.statusReason === null
      )
    ).toBe(true);
    const firstOmissions = await resources.listResourceOmissions(ownerId, firstConnectionId);
    expect(firstOmissions).toHaveLength(2);
    expect(firstOmissions.map(({ omittedResourceType }) => omittedResourceType)).toEqual([
      "repository",
      "repository"
    ]);
    expect(firstOmissions.map(({ statusReason }) => statusReason)).toEqual([
      "permission_required",
      "permission_required"
    ]);
    expect(new Set(firstOmissions.map(({ parentResourceId }) => parentResourceId))).toEqual(
      new Set(omitted.resources.map(({ resourceId }) => resourceId))
    );
    await expect(connections.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      health: "healthy",
      state: null,
      statusReason: null,
      consecutiveFailures: 0,
      lastConfirmedAt: omittedAt,
      discoveryClaimToken: null,
      discoveryClaimExpiresAt: null
    });
    expect(await tableCount("integration_connection_discovery_claims")).toBe(0);

    const recoveryAt = new Date(omittedAt.getTime() + 1_000);
    const recoveryClaim = await connections.claimConnectionDiscovery(ownerId, firstConnectionId, {
      expectedGrantRevision: 1,
      now: recoveryAt,
      leaseMilliseconds: 60_000
    });
    if (recoveryClaim.kind !== "claimed") throw new Error("Expected the recovery discovery claim.");
    const recovered = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      expectedDiscoveryClaimToken: recoveryClaim.claim.claimToken,
      resources: graph,
      confirmedAt: recoveryAt
    });

    expect(recovered.resources).toHaveLength(3);
    expect(
      recovered.resources.every(
        (resource) =>
          resource.providerAvailable &&
          resource.health === "healthy" &&
          resource.state === null &&
          resource.statusReason === null
      )
    ).toBe(true);
    await expect(resources.listResourceOmissions(ownerId, firstConnectionId)).resolves.toEqual([]);
    await expect(connections.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
      health: "healthy",
      state: null,
      statusReason: null,
      lastConfirmedAt: recoveryAt,
      discoveryClaimToken: null,
      discoveryClaimExpiresAt: null
    });
    expect(await tableCount("integration_connection_discovery_claims")).toBe(0);
  });

  it("enforces parent selection, monotonic selection CAS, cascade deselection, and availability", async () => {
    const { firstSubjectId } = await seedConnections();
    const resources = createIntegrationResourceRepository(harness.database);
    const confirmed = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(ownerId, { repositoryAvailable: false }),
      confirmedAt: now
    });
    const organization = confirmed.resources.find(
      ({ resourceType }) => resourceType === "organization"
    )!;
    const project = confirmed.resources.find(({ resourceType }) => resourceType === "project")!;
    const repository = confirmed.resources.find(
      ({ resourceType }) => resourceType === "repository"
    )!;

    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: project.resourceId,
        expectedVersion: 1,
        selected: true,
        enabledDirections: ["boards", "repos"],
        now: later
      })
    ).rejects.toMatchObject({ code: "parent_not_selected" });
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: repository.resourceId,
        expectedVersion: 1,
        selected: true,
        enabledDirections: ["boards", "repos"],
        now: later
      })
    ).rejects.toMatchObject({ code: "resource_unavailable" });

    const selectedOrganization = await resources.setResourceSelected(ownerId, firstConnectionId, {
      resourceId: organization.resourceId,
      expectedVersion: 1,
      selected: true,
      enabledDirections: ["boards", "repos"],
      now: later
    });
    expect(selectedOrganization).toMatchObject({ selected: true, version: 2 });
    const selectedProject = await resources.setResourceSelected(ownerId, firstConnectionId, {
      resourceId: project.resourceId,
      expectedVersion: 1,
      selected: true,
      enabledDirections: ["boards", "repos"],
      now: later
    });
    expect(selectedProject).toMatchObject({ selected: true, version: 2 });

    const unchanged = await resources.setResourceSelected(ownerId, firstConnectionId, {
      resourceId: project.resourceId,
      expectedVersion: 2,
      selected: true,
      enabledDirections: ["boards", "repos"],
      now: later
    });
    expect(unchanged.version).toBe(2);
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: project.resourceId,
        expectedVersion: 1,
        selected: false,
        enabledDirections: [],
        now: later
      })
    ).rejects.toMatchObject({ code: "conflict" });

    const deselected = await resources.setResourceSelected(ownerId, firstConnectionId, {
      resourceId: organization.resourceId,
      expectedVersion: 2,
      selected: false,
      enabledDirections: [],
      now: new Date(later.getTime() + 1_000)
    });
    expect(deselected).toMatchObject({ selected: false, version: 3 });
    expect(
      (await resources.listResources(ownerId, firstConnectionId)).find(
        ({ resourceId }) => resourceId === project.resourceId
      )
    ).toMatchObject({ selected: false, version: 3 });

    const contenders = await Promise.allSettled([
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: organization.resourceId,
        expectedVersion: 3,
        selected: true,
        enabledDirections: ["boards", "repos"],
        now: new Date(later.getTime() + 2_000)
      }),
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: organization.resourceId,
        expectedVersion: 3,
        selected: true,
        enabledDirections: ["boards", "repos"],
        now: new Date(later.getTime() + 2_000)
      })
    ]);
    expect(contenders.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(contenders.filter(({ status }) => status === "rejected")).toHaveLength(1);
    expect(contenders.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { code: "conflict" }
    });
  });

  it("authorizes selection directions and omission ancestry inside the owner-locked transaction", async () => {
    const { firstSubjectId } = await seedConnections();
    const connections = createIntegrationConnectionRepository(harness.database);
    const resources = createIntegrationResourceRepository(harness.database);
    const graph = resourceGraph().slice(0, 2);
    const organizationIdentity = graph[0]!.identity;
    const projectIdentity = graph[1]!.identity;
    const siblingProjectIdentity = resourceIdentity(
      ownerId,
      organizationId,
      "project",
      "55555555-5555-4555-8555-555555555555"
    );
    const confirmed = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: [
        ...graph,
        {
          identity: siblingProjectIdentity,
          parentIdentity: organizationIdentity,
          label: "Sibling project",
          providerAvailable: true
        }
      ],
      omissionScopes: [
        {
          parentIdentity: projectIdentity,
          omittedResourceType: "repository",
          statusReason: "permission_required"
        }
      ],
      confirmedAt: now
    });
    const organization = confirmed.resources.find(
      ({ immutableResourceId }) => immutableResourceId === organizationId
    )!;
    const project = confirmed.resources.find(
      ({ immutableResourceId }) => immutableResourceId === projectId
    )!;
    const siblingProject = confirmed.resources.find(
      ({ immutableResourceId }) =>
        immutableResourceId === siblingProjectIdentity.immutableResourceId
    )!;

    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: organization.resourceId,
        expectedVersion: 1,
        selected: true,
        enabledDirections: [],
        now: later
      })
    ).rejects.toMatchObject({ code: "resource_unavailable" });
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: organization.resourceId,
        expectedVersion: 1,
        selected: true,
        enabledDirections: ["repos"],
        now: later
      })
    ).resolves.toMatchObject({ selected: true, version: 2 });
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: project.resourceId,
        expectedVersion: 1,
        selected: true,
        enabledDirections: ["repos"],
        now: later
      })
    ).rejects.toMatchObject({ code: "resource_unavailable" });
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: siblingProject.resourceId,
        expectedVersion: 1,
        selected: true,
        enabledDirections: ["repos"],
        now: later
      })
    ).resolves.toMatchObject({ selected: true, version: 2 });
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: project.resourceId,
        expectedVersion: 1,
        selected: true,
        enabledDirections: ["boards", "repos"],
        now: later
      })
    ).resolves.toMatchObject({ selected: true, version: 2 });
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: project.resourceId,
        expectedVersion: 2,
        selected: false,
        enabledDirections: [],
        now: later
      })
    ).resolves.toMatchObject({ selected: false, version: 3 });

    await harness.queryRows(
      `update integration_resource_discovery_omissions
          set confirmed_grant_revision = 2,
              updated_at = $3
        where owner_id = $1::uuid and connection_id = $2::uuid`,
      [ownerId, firstConnectionId, later]
    );
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: project.resourceId,
        expectedVersion: 3,
        selected: true,
        enabledDirections: ["repos"],
        now: later
      })
    ).resolves.toMatchObject({ selected: true, version: 4 });
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: project.resourceId,
        expectedVersion: 4,
        selected: false,
        enabledDirections: [],
        now: later
      })
    ).resolves.toMatchObject({ selected: false, version: 5 });

    const activeClaim = await connections.claimConnectionDiscovery(ownerId, firstConnectionId, {
      expectedGrantRevision: 1,
      now: later,
      leaseMilliseconds: 60_000
    });
    if (activeClaim.kind !== "claimed") throw new Error("Expected the active discovery claim.");
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: project.resourceId,
        expectedVersion: 5,
        selected: true,
        enabledDirections: ["repos"],
        now: later
      })
    ).rejects.toMatchObject({ code: "connection_unavailable" });
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: project.resourceId,
        expectedVersion: 5,
        selected: false,
        enabledDirections: [],
        now: later
      })
    ).resolves.toMatchObject({ selected: false, version: 5 });
    await connections.releaseConnectionDiscoveryClaim(ownerId, firstConnectionId, {
      claimToken: activeClaim.claim.claimToken,
      now: later
    });

    const selectedBeforeReconnect = await resources.setResourceSelected(
      ownerId,
      firstConnectionId,
      {
        resourceId: project.resourceId,
        expectedVersion: 5,
        selected: true,
        enabledDirections: ["repos"],
        now: later
      }
    );
    await connections.confirmConnection(ownerId, {
      ...connectionConfirmation(firstConnectionId, "entra-a", "profile-a", "Primary account"),
      reconnectConnectionId: firstConnectionId,
      expectedGrantRevision: 1,
      secret: { ...secret, ciphertext: "D".repeat(32) },
      accessTokenExpiresAt: new Date(later.getTime() + 60 * 60_000),
      now: later
    });
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: project.resourceId,
        expectedVersion: selectedBeforeReconnect.version,
        selected: false,
        enabledDirections: [],
        now: new Date(later.getTime() + 1_000)
      })
    ).resolves.toMatchObject({ selected: false });
  });

  it("rolls back a resource publication when its claim expires after the locked fence", async () => {
    const { firstSubjectId } = await seedConnections();
    const connections = createIntegrationConnectionRepository(harness.database);
    const resources = createIntegrationResourceRepository(harness.database);
    const rawResources = createRawIntegrationResourceRepository(harness.database);
    await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(),
      confirmedAt: now
    });
    const claim = await connections.claimConnectionDiscovery(ownerId, firstConnectionId, {
      expectedGrantRevision: 1,
      now: later,
      leaseMilliseconds: 10_000
    });
    if (claim.kind !== "claimed") throw new Error("Expected the publication discovery claim.");
    await harness.queryRows(
      `update integration_connection_discovery_claims
          set updated_at = clock_timestamp(),
              claim_expires_at = clock_timestamp() + interval '2 seconds'
        where owner_id = $1::uuid and connection_id = $2::uuid`,
      [ownerId, firstConnectionId]
    );

    const blocker = await harness.connect();
    try {
      await blocker.queryRows("begin");
      const [backend] = await blocker.queryRows<{ pid: number }>("select pg_backend_pid() as pid");
      if (!backend) throw new Error("Expected a PostgreSQL blocker backend.");
      await blocker.queryRows(
        `select id
           from integration_resource_observations
          where owner_id = $1::uuid and connection_id = $2::uuid
          for update`,
        [ownerId, firstConnectionId]
      );
      const publication = rawResources
        .confirmResources(ownerId, firstConnectionId, {
          expectedProviderSubjectId: firstSubjectId,
          expectedGrantRevision: 1,
          expectedDiscoveryClaimToken: claim.claim.claimToken,
          resources: resourceGraph(ownerId, { projectLabel: "Late project label" }),
          confirmedAt: later
        })
        .then(
          (value) => ({ status: "fulfilled" as const, value }),
          (reason: unknown) => ({ status: "rejected" as const, reason })
        );
      await waitUntilBlockedBy(backend.pid, "resource publication");
      await new Promise((resolve) => setTimeout(resolve, 2_200));
      await blocker.queryRows("commit");

      await expect(publication).resolves.toMatchObject({
        status: "rejected",
        reason: { name: "IntegrationResourceError", code: "conflict" }
      });
      await expect(resources.listResources(ownerId, firstConnectionId)).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            resourceType: "project",
            label: "Planner project",
            lastConfirmedAt: now
          })
        ])
      );
      await expect(connections.getConnection(ownerId, firstConnectionId)).resolves.toMatchObject({
        health: "healthy",
        lastConfirmedAt: now,
        discoveryClaimToken: claim.claim.claimToken
      });
    } finally {
      await blocker.queryRows("rollback").catch(() => undefined);
      await blocker.close();
      await connections.releaseConnectionDiscoveryClaim(ownerId, firstConnectionId, {
        claimToken: claim.claim.claimToken,
        now: later
      });
    }
  });

  it("fences new selection by usable connection health while allowing deselection", async () => {
    const { firstSubjectId } = await seedConnections();
    const connections = createIntegrationConnectionRepository(harness.database);
    const resources = createIntegrationResourceRepository(harness.database);
    const confirmed = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(),
      confirmedAt: now
    });
    const organization = confirmed.resources.find(
      ({ resourceType }) => resourceType === "organization"
    )!;
    const selected = await resources.setResourceSelected(ownerId, firstConnectionId, {
      resourceId: organization.resourceId,
      expectedVersion: 1,
      selected: true,
      enabledDirections: ["boards", "repos"],
      now: later
    });
    const degradedAt = new Date(later.getTime() + 1_000);
    await connections.updateConnectionHealth(ownerId, firstConnectionId, {
      expectedGrantRevision: 1,
      health: "reauthorization_required",
      state: "permission_required",
      statusReason: "permission_required",
      consecutiveFailures: 1,
      retryNotBefore: null,
      now: degradedAt
    });

    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: organization.resourceId,
        expectedVersion: selected.version,
        selected: true,
        enabledDirections: ["boards", "repos"],
        now: new Date(degradedAt.getTime() + 1_000)
      })
    ).rejects.toMatchObject({ code: "connection_unavailable" });
    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: organization.resourceId,
        expectedVersion: selected.version,
        selected: false,
        enabledDirections: [],
        now: new Date(degradedAt.getTime() + 1_000)
      })
    ).resolves.toMatchObject({ selected: false });
  });

  it("rejects selection when the canonical resource is tombstoned", async () => {
    const { firstSubjectId } = await seedConnections();
    const resources = createIntegrationResourceRepository(harness.database);
    const confirmed = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(),
      confirmedAt: now
    });
    const organization = confirmed.resources.find(
      ({ resourceType }) => resourceType === "organization"
    )!;

    await harness.queryRows(
      `update integration_source_resources
          set lifecycle_state = 'tombstoned',
              lifecycle_version = lifecycle_version + 1,
              tombstoned_at = $3,
              tombstone_reason = 'provider_deleted',
              updated_at = $3
        where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, organization.resourceId, later]
    );

    await expect(
      resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: organization.resourceId,
        expectedVersion: 1,
        selected: true,
        enabledDirections: ["boards", "repos"],
        now: new Date(later.getTime() + 1_000)
      })
    ).rejects.toMatchObject({ code: "resource_tombstoned" });
  });

  it("fences writes by exact provider subject and current grant revision", async () => {
    const { firstSubjectId, secondSubjectId } = await seedConnections();
    const resources = createIntegrationResourceRepository(harness.database);
    await expect(
      resources.confirmResources(ownerId, firstConnectionId, {
        expectedProviderSubjectId: secondSubjectId,
        expectedGrantRevision: 1,
        resources: resourceGraph(),
        confirmedAt: now
      })
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await tableCount("integration_source_resources")).toBe(0);

    await harness.queryRows(
      `update integration_connections
          set grant_revision = grant_revision + 1
        where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, firstConnectionId]
    );
    await expect(
      resources.confirmResources(ownerId, firstConnectionId, {
        expectedProviderSubjectId: firstSubjectId,
        expectedGrantRevision: 1,
        resources: resourceGraph(),
        confirmedAt: now
      })
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await tableCount("integration_source_resources")).toBe(0);

    const current = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 2,
      resources: resourceGraph(),
      confirmedAt: later
    });
    expect(
      current.resources.every(({ confirmedGrantRevision }) => confirmedGrantRevision === 2)
    ).toBe(true);
  });

  it("rejects a connection whose retained subject is not Azure DevOps", async () => {
    const { firstSubjectId } = await seedConnections();
    const resources = createIntegrationResourceRepository(harness.database);
    await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(),
      confirmedAt: now
    });
    await harness.queryRows(
      `update integration_provider_subjects
          set provider = 'github', updated_at = $3
        where owner_id = $1::uuid and id = $2::uuid`,
      [ownerId, firstSubjectId, later]
    );

    await expect(
      resources.confirmResources(ownerId, firstConnectionId, {
        expectedProviderSubjectId: firstSubjectId,
        expectedGrantRevision: 1,
        resources: resourceGraph(),
        confirmedAt: later
      })
    ).rejects.toMatchObject({
      name: "IntegrationResourceError",
      code: "connection_not_found",
      message: "Integration resource operation failed."
    });
    await expect(resources.listResources(ownerId, firstConnectionId)).resolves.toEqual([]);
    expect(await tableCount("integration_source_resources")).toBe(3);
  });

  it("rejects invalid hierarchy, duplicate digest, and a 501st connection resource atomically", async () => {
    const { firstSubjectId } = await seedConnections();
    const resources = createIntegrationResourceRepository(harness.database);
    const invalidHierarchy = resourceGraph();
    invalidHierarchy[2] = {
      ...invalidHierarchy[2]!,
      parentIdentity: invalidHierarchy[0]!.identity
    };
    await expect(
      resources.confirmResources(ownerId, firstConnectionId, {
        expectedProviderSubjectId: firstSubjectId,
        expectedGrantRevision: 1,
        resources: invalidHierarchy,
        confirmedAt: now
      })
    ).rejects.toMatchObject({ code: "identity_mismatch" });

    const collision = resourceGraph().slice(0, 1);
    const secondOrganization = resourceIdentity(
      ownerId,
      otherOrganizationId,
      "organization",
      otherOrganizationId
    );
    secondOrganization.sourceIdentityDigest = collision[0]!.identity.sourceIdentityDigest;
    await expect(
      resources.confirmResources(ownerId, firstConnectionId, {
        expectedProviderSubjectId: firstSubjectId,
        expectedGrantRevision: 1,
        resources: [
          collision[0]!,
          {
            identity: secondOrganization,
            parentIdentity: null,
            label: "Collision organization",
            providerAvailable: true
          }
        ],
        confirmedAt: now
      })
    ).rejects.toMatchObject({ code: "identity_digest_collision" });

    const unsafeLabel = resourceGraph().slice(0, 1);
    unsafeLabel[0] = { ...unsafeLabel[0]!, label: "<unsafe-resource>" };
    await expect(
      resources.confirmResources(ownerId, firstConnectionId, {
        expectedProviderSubjectId: firstSubjectId,
        expectedGrantRevision: 1,
        resources: unsafeLabel,
        confirmedAt: now
      })
    ).rejects.toMatchObject({
      name: "IntegrationResourceError",
      code: "identity_mismatch",
      message: "Integration resource operation failed."
    });

    const tooMany = Array.from({ length: 501 }, (_, index) => {
      const suffix = index.toString(16).padStart(8, "0");
      const id = `${suffix}-0000-4000-8000-000000000001`;
      const identity = resourceIdentity(ownerId, id, "organization", id);
      return {
        identity,
        parentIdentity: null,
        label: `Organization ${index}`,
        providerAvailable: true
      } satisfies AzureDevOpsResourceObservationInput;
    });
    await expect(
      resources.confirmResources(ownerId, firstConnectionId, {
        expectedProviderSubjectId: firstSubjectId,
        expectedGrantRevision: 1,
        resources: tooMany,
        confirmedAt: now
      })
    ).rejects.toMatchObject({ code: "resource_limit" });
    expect(await tableCount("integration_source_resources")).toBe(0);
    expect(await tableCount("integration_resource_observations")).toBe(0);
  });

  it("enforces owner and same-connection hierarchy FKs independently of the repository", async () => {
    const { firstSubjectId, secondSubjectId, otherSubjectId } = await seedConnections();
    const resources = createIntegrationResourceRepository(harness.database);
    const first = await resources.confirmResources(ownerId, firstConnectionId, {
      expectedProviderSubjectId: firstSubjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(),
      confirmedAt: now
    });
    const firstOrganization = first.resources.find(
      ({ resourceType }) => resourceType === "organization"
    )!;
    const firstProject = first.resources.find(({ resourceType }) => resourceType === "project")!;

    await expect(
      harness.queryRows(
        `insert into integration_resource_observations (
           owner_id, connection_id, provider_subject_id, provider, resource_id, parent_resource_id,
           label, provider_available, confirmed_grant_revision, last_confirmed_at
         ) values ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6::uuid, $7, true, 1, $8)`,
        [
          ownerId,
          secondConnectionId,
          secondSubjectId,
          "azure_devops",
          firstProject.resourceId,
          firstOrganization.resourceId,
          "Cross-connection graft",
          now
        ]
      )
    ).rejects.toMatchObject({
      code: "23503",
      constraint: "integration_resource_observations_connection_parent_fk"
    });

    await expect(
      harness.queryRows(
        `insert into integration_resource_observations (
           owner_id, connection_id, provider_subject_id, provider, resource_id,
           label, provider_available, confirmed_grant_revision, last_confirmed_at
         ) values ($1::uuid, $2::uuid, $3::uuid, $4, $5::uuid, $6, true, 1, $7)`,
        [
          otherOwnerId,
          otherConnectionId,
          otherSubjectId,
          "azure_devops",
          firstOrganization.resourceId,
          "Cross-owner resource",
          now
        ]
      )
    ).rejects.toMatchObject({ code: "23503" });

    const githubResourceId = "55555555-5555-4555-8555-555555555555";
    const githubDigest = sourceDigest(
      ownerId,
      "github.com",
      "repository",
      githubResourceId,
      "github"
    );
    const [githubResource] = await harness.queryRows<{ id: string }>(
      `insert into integration_source_resources (
         owner_id, provider, provider_instance, resource_type, immutable_resource_id,
         source_identity_digest, created_at, updated_at
       ) values ($1::uuid, 'github', 'github.com', 'repository', $2, $3, $4, $4)
       returning id`,
      [ownerId, githubResourceId, githubDigest, now]
    );

    await expect(
      harness.queryRows(
        `insert into integration_resource_observations (
           owner_id, connection_id, provider_subject_id, provider, resource_id,
           label, provider_available, confirmed_grant_revision, last_confirmed_at
         ) values ($1::uuid, $2::uuid, $3::uuid, 'azure_devops', $4::uuid, $5, true, 1, $6)`,
        [
          ownerId,
          firstConnectionId,
          firstSubjectId,
          githubResource!.id,
          "Cross-provider resource",
          now
        ]
      )
    ).rejects.toMatchObject({
      code: "23503",
      constraint: "integration_resource_observations_resource_provider_fk"
    });
  });

  it("cascades only connection observations and retains content-free canonical identity", async () => {
    const { firstSubjectId, secondSubjectId } = await seedConnections();
    const connections = createIntegrationConnectionRepository(harness.database);
    const resources = createIntegrationResourceRepository(harness.database);
    for (const [connectionId, subjectId] of [
      [firstConnectionId, firstSubjectId],
      [secondConnectionId, secondSubjectId]
    ] as const) {
      await resources.confirmResources(ownerId, connectionId, {
        expectedProviderSubjectId: subjectId,
        expectedGrantRevision: 1,
        resources: resourceGraph(),
        confirmedAt: now
      });
    }

    await expect(connections.purgeConnection(ownerId, firstConnectionId)).resolves.toBe(true);
    expect(await tableCount("integration_resource_observations")).toBe(3);
    expect(await tableCount("integration_source_resources")).toBe(3);
    await expect(resources.listResources(ownerId, secondConnectionId)).resolves.toHaveLength(3);

    await expect(connections.purgeConnection(ownerId, secondConnectionId)).resolves.toBe(true);
    expect(await tableCount("integration_resource_observations")).toBe(0);
    expect(await tableCount("integration_source_resources")).toBe(3);

    await harness.queryRows(`delete from neon_auth."user" where id = $1::uuid`, [ownerId]);
    expect(await tableCount("integration_source_resources")).toBe(0);
  });
});
