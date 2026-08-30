import { createHash } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createIntegrationConnectionRepository,
  createIntegrationItemRepository,
  createIntegrationResourceRepository,
  createProfileRepository,
  type AzureDevOpsItemObservationInput,
  type AzureDevOpsResourceObservationInput,
  type ConfirmIntegrationConnectionInput,
  type IntegrationResourceRepository,
  type IntegrationProviderIdentityHash
} from "../src";
import { createPostgresTestHarness, type PostgresTestHarness } from "../src/testing";

const enabled = process.env.UREDAN_RUN_DB_INTEGRATION === "1";
const describePostgres = enabled ? describe.sequential : describe.skip;
const ownerId = "c1000000-0000-4000-8000-000000000001";
const otherOwnerId = "c1000000-0000-4000-8000-000000000002";
const firstConnectionId = "c2000000-0000-4000-8000-000000000001";
const secondConnectionId = "c2000000-0000-4000-8000-000000000002";
const otherConnectionId = "c2000000-0000-4000-8000-000000000003";
const issuer = "https://login.microsoftonline.com/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/v2.0";
const organizationId = "11111111-1111-4111-8111-111111111111";
const projectId = "22222222-2222-4222-8222-222222222222";
const repositoryId = "33333333-3333-4333-8333-333333333333";
const missingProjectId = "44444444-4444-4444-8444-444444444444";
const now = new Date(Date.now() - 60 * 60_000);
const later = new Date(now.getTime() + 5 * 60_000);
const latest = new Date(now.getTime() + 10 * 60_000);
const finalConfirmation = new Date(now.getTime() + 15 * 60_000);
const reconnectTime = new Date(now.getTime() + 20 * 60_000);
const grantedScopes = ["vso.profile", "vso.work", "vso.code"] as const;
const secret = {
  ciphertext: "A".repeat(32),
  nonce: "B".repeat(16),
  authTag: "C".repeat(22),
  keyVersion: "v1"
};

let harness: PostgresTestHarness;

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function providerIdentity(value: string): IntegrationProviderIdentityHash {
  return { hash: digest(value), keyVersion: "v1" };
}

function sourceDigest(
  owner: string,
  providerInstanceId: string,
  resourceType: "organization" | "project" | "repository" | "work_item" | "pull_request",
  immutableResourceId: string
): string {
  return digest(
    JSON.stringify([
      "uredan-source-identity-v1",
      owner,
      "azure_devops",
      providerInstanceId,
      resourceType,
      immutableResourceId
    ])
  );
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
  resourceType: "organization" | "project" | "repository",
  immutableResourceId: string
) {
  return {
    provider: "azure_devops" as const,
    providerInstanceId: organizationId,
    resourceType,
    immutableResourceId,
    sourceIdentityDigest: sourceDigest(owner, organizationId, resourceType, immutableResourceId)
  };
}

function resourceGraph(
  owner: string,
  options: { projectAvailable?: boolean; projectLabel?: string } = {}
): AzureDevOpsResourceObservationInput[] {
  const organization = resourceIdentity(owner, "organization", organizationId);
  const project = resourceIdentity(owner, "project", projectId);
  const repository = resourceIdentity(owner, "repository", repositoryId);
  return [
    {
      identity: organization,
      parentIdentity: null,
      label: "Uredan organization",
      providerAvailable: true
    },
    {
      identity: project,
      parentIdentity: organization,
      label: options.projectLabel ?? "Planner project",
      providerAvailable: options.projectAvailable ?? true
    },
    {
      identity: repository,
      parentIdentity: project,
      label: "uredan repository",
      providerAvailable: true
    }
  ];
}

function scope(immutableResourceId = projectId) {
  return {
    providerInstanceId: organizationId,
    resourceType: "project" as const,
    immutableResourceId
  };
}

function repositoryScope() {
  return {
    providerInstanceId: organizationId,
    resourceType: "repository" as const,
    immutableResourceId: repositoryId
  };
}

function workItem(
  sourceNumber: number,
  confirmedAt: Date,
  options: {
    title?: string;
    revision?: number;
    relationship?: "none" | "assigned" | "author";
    providerUpdatedAt?: Date;
    projectionKey?: string;
    owner?: string;
    projectId?: string;
    projectLabel?: string;
  } = {}
) {
  const revision = options.revision ?? 1;
  const title = options.title ?? `Work item ${sourceNumber}`;
  const projectionKey =
    options.projectionKey ??
    `${sourceNumber}:${revision}:${title}:${options.relationship ?? "assigned"}`;
  return {
    identity: {
      provider: "azure_devops" as const,
      providerInstanceId: organizationId,
      resourceType: "work_item" as const,
      immutableResourceId: String(sourceNumber),
      sourceIdentityDigest: sourceDigest(
        options.owner ?? ownerId,
        organizationId,
        "work_item",
        String(sourceNumber)
      )
    },
    itemKind: "work_item" as const,
    sourceNumber,
    title,
    providerTypeLabel: "Task",
    providerState: { label: "Active", category: "in_progress" as const },
    lifecycleState: "open" as const,
    relationship: options.relationship ?? ("assigned" as const),
    containers: [
      { kind: "organization" as const, immutableId: organizationId, label: "Uredan organization" },
      {
        kind: "project" as const,
        immutableId: options.projectId ?? projectId,
        label: options.projectLabel ?? "Planner project"
      }
    ],
    externalUrl: `https://dev.azure.com/uredan/${encodeURIComponent(options.projectLabel ?? "Planner project")}/_workitems/edit/${sourceNumber}`,
    revision: `rev:${revision}`,
    projectionDigest: `sha256:${digest(projectionKey)}`,
    providerCreatedAt: null,
    providerUpdatedAt: options.providerUpdatedAt ?? confirmedAt,
    providerClosedAt: null,
    availableForCapture: true
  };
}

function pullRequest(
  sourceNumber: number,
  confirmedAt: Date,
  options: {
    status?: "active" | "completed" | "abandoned";
    draft?: boolean;
    projectionKey?: string;
  } = {}
) {
  const status = options.status ?? "active";
  const projectionDigest = `sha256:${digest(
    options.projectionKey ?? `${sourceNumber}:${status}:${options.draft ?? false}`
  )}`;
  return {
    identity: {
      provider: "azure_devops" as const,
      providerInstanceId: organizationId,
      resourceType: "pull_request" as const,
      immutableResourceId: `vstfs:///Git/PullRequestId/${projectId}%2f${repositoryId}%2f${sourceNumber}`,
      sourceIdentityDigest: sourceDigest(
        ownerId,
        organizationId,
        "pull_request",
        `vstfs:///Git/PullRequestId/${projectId}%2f${repositoryId}%2f${sourceNumber}`
      )
    },
    itemKind: "pull_request" as const,
    sourceNumber,
    title: `Pull request ${sourceNumber}`,
    providerTypeLabel: "Pull request",
    providerState: { label: status, category: status },
    lifecycleState:
      status === "active"
        ? options.draft
          ? ("draft" as const)
          : ("open" as const)
        : status === "completed"
          ? ("merged" as const)
          : ("closed" as const),
    relationship: "review_requested" as const,
    containers: [
      { kind: "organization" as const, immutableId: organizationId, label: "Uredan organization" },
      { kind: "project" as const, immutableId: projectId, label: "Planner project" },
      { kind: "repository" as const, immutableId: repositoryId, label: "uredan repository" }
    ],
    externalUrl: `https://dev.azure.com/uredan/Planner%20project/_git/uredan%20repository/pullrequest/${sourceNumber}`,
    revision: projectionDigest,
    projectionDigest,
    providerCreatedAt: now,
    providerUpdatedAt: null,
    providerClosedAt: status === "active" ? null : confirmedAt,
    availableForCapture: status === "active"
  };
}

async function seedConnection(
  owner: string,
  connectionId: string,
  identitySuffix: string
): Promise<string> {
  const result = await createIntegrationConnectionRepository(harness.database).confirmConnection(
    owner,
    connectionConfirmation(
      connectionId,
      `entra-${identitySuffix}`,
      `profile-${identitySuffix}`,
      `Account ${identitySuffix}`
    )
  );
  return result.connection.providerSubjectId;
}

async function confirmResourceSnapshot(
  owner: string,
  connectionId: string,
  input: Omit<
    Parameters<IntegrationResourceRepository["confirmResources"]>[2],
    "expectedDiscoveryClaimToken"
  >
) {
  const connections = createIntegrationConnectionRepository(harness.database);
  const repository = createIntegrationResourceRepository(harness.database);
  const claim = await connections.claimConnectionDiscovery(owner, connectionId, {
    expectedGrantRevision: input.expectedGrantRevision,
    now: input.confirmedAt,
    leaseMilliseconds: 10 * 60_000
  });
  if (claim.kind !== "claimed") throw new Error("Expected a test discovery claim.");
  try {
    return await repository.confirmResources(owner, connectionId, {
      ...input,
      expectedDiscoveryClaimToken: claim.claim.claimToken
    });
  } finally {
    await connections.releaseConnectionDiscoveryClaim(owner, connectionId, {
      claimToken: claim.claim.claimToken,
      now: input.confirmedAt
    });
  }
}

async function seedScope(input: {
  owner: string;
  connectionId: string;
  providerSubjectId: string;
  projectAvailable?: boolean;
  selectProject?: boolean;
  selectRepository?: boolean;
}) {
  const repository = createIntegrationResourceRepository(harness.database);
  const result = await confirmResourceSnapshot(input.owner, input.connectionId, {
    expectedProviderSubjectId: input.providerSubjectId,
    expectedGrantRevision: 1,
    resources: resourceGraph(input.owner, { projectAvailable: input.projectAvailable }),
    confirmedAt: now
  });
  const organization = result.resources.find(({ resourceType }) => resourceType === "organization");
  const project = result.resources.find(({ resourceType }) => resourceType === "project");
  const repositoryResource = result.resources.find(
    ({ resourceType }) => resourceType === "repository"
  );
  if (!organization || !project || !repositoryResource) {
    throw new Error("The integration test resource graph is incomplete.");
  }

  await repository.setResourceSelected(input.owner, input.connectionId, {
    resourceId: organization.resourceId,
    expectedVersion: organization.version,
    selected: true,
    enabledDirections: ["boards", "repos"],
    now
  });
  if (input.selectProject !== false && input.projectAvailable !== false) {
    await repository.setResourceSelected(input.owner, input.connectionId, {
      resourceId: project.resourceId,
      expectedVersion: project.version,
      selected: true,
      enabledDirections: ["boards", "repos"],
      now
    });
  }
  if (input.selectRepository) {
    await repository.setResourceSelected(input.owner, input.connectionId, {
      resourceId: repositoryResource.resourceId,
      expectedVersion: repositoryResource.version,
      selected: true,
      enabledDirections: ["boards", "repos"],
      now
    });
  }
  return {
    organizationResourceId: organization.resourceId,
    projectResourceId: project.resourceId,
    repositoryResourceId: repositoryResource.resourceId
  };
}

async function currentScopeObservationVersions(
  owner: string,
  connectionId: string,
  itemKind: "work_item" | "pull_request"
) {
  const resources = await createIntegrationResourceRepository(harness.database).listResources(
    owner,
    connectionId
  );
  const organization = resources.find(({ resourceType }) => resourceType === "organization");
  const project = resources.find(({ resourceType }) => resourceType === "project");
  const repository = resources.find(({ resourceType }) => resourceType === "repository");
  if (!organization || !project || (itemKind === "pull_request" && !repository)) {
    throw new Error("The integration test scope chain is incomplete.");
  }
  return itemKind === "work_item"
    ? { scope: project.version, parent: organization.version, root: null }
    : { scope: repository!.version, parent: project.version, root: organization.version };
}

async function collectionRow(connectionId = firstConnectionId) {
  const [row] = await harness.queryRows<{
    generation: number;
    lastConfirmedAt: Date;
    setDigest: string;
  }>(
    `select generation,
            last_confirmed_at as "lastConfirmedAt",
            set_digest as "setDigest"
       from integration_item_collections
      where owner_id = $1::uuid and connection_id = $2::uuid`,
    [ownerId, connectionId]
  );
  return row;
}

async function countRows(table: string, owner = ownerId): Promise<number> {
  if (!/^[a-z_]+$/.test(table)) throw new Error("Unsafe test table name.");
  const [row] = await harness.queryRows<{ count: number }>(
    `select count(*)::integer as count from ${table} where owner_id = $1::uuid`,
    [owner]
  );
  return row?.count ?? 0;
}

function replacementInput(
  providerSubjectId: string,
  items: readonly ReturnType<typeof workItem>[],
  confirmedAt: Date,
  scopeInput = scope(),
  expectedScopeObservationVersions: { scope: number; parent: number; root: number | null } = {
    scope: 2,
    parent: 2,
    root: null
  }
) {
  return {
    expectedProviderSubjectId: providerSubjectId,
    expectedGrantRevision: 1,
    expectedScopeObservationVersions,
    scope: scopeInput,
    itemKind: "work_item" as const,
    items,
    confirmedAt
  };
}

function pullRequestReplacementInput(
  providerSubjectId: string,
  items: readonly AzureDevOpsItemObservationInput[],
  confirmedAt: Date,
  expectedScopeObservationVersions: { scope: number; parent: number; root: number | null } = {
    scope: 2,
    parent: 2,
    root: 2
  }
) {
  return {
    expectedProviderSubjectId: providerSubjectId,
    expectedGrantRevision: 1,
    expectedScopeObservationVersions,
    scope: repositoryScope(),
    itemKind: "pull_request" as const,
    items,
    confirmedAt
  };
}

describePostgres("provider-neutral integration item persistence", () => {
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

  it("persists an empty replacement set and keeps exact and fresh replay generation-stable", async () => {
    const subjectId = await seedConnection(ownerId, firstConnectionId, "first");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: subjectId
    });
    const items = createIntegrationItemRepository(harness.database);

    await items.replaceItems(ownerId, firstConnectionId, replacementInput(subjectId, [], now));
    expect(await items.listItems(ownerId, firstConnectionId)).toEqual([]);
    expect(await collectionRow()).toMatchObject({ generation: 1, lastConfirmedAt: now });

    await items.replaceItems(ownerId, firstConnectionId, replacementInput(subjectId, [], now));
    expect(await collectionRow()).toMatchObject({ generation: 1, lastConfirmedAt: now });

    await items.replaceItems(ownerId, firstConnectionId, replacementInput(subjectId, [], later));
    const fresh = await collectionRow();
    expect(fresh).toMatchObject({ generation: 1, lastConfirmedAt: later });
    expect(fresh?.setDigest).toMatch(/^[a-f0-9]{64}$/);
  });

  it("deduplicates canonical identity while retaining complete observations per connection", async () => {
    const firstSubjectId = await seedConnection(ownerId, firstConnectionId, "first");
    const secondSubjectId = await seedConnection(ownerId, secondConnectionId, "second");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: firstSubjectId
    });
    await seedScope({
      owner: ownerId,
      connectionId: secondConnectionId,
      providerSubjectId: secondSubjectId
    });
    const items = createIntegrationItemRepository(harness.database);

    await items.replaceItems(
      ownerId,
      firstConnectionId,
      replacementInput(firstSubjectId, [workItem(101, now, { relationship: "assigned" })], now)
    );
    await items.replaceItems(
      ownerId,
      secondConnectionId,
      replacementInput(secondSubjectId, [workItem(101, now, { relationship: "author" })], now)
    );

    expect(
      await harness.queryRows<{ count: number }>(
        `select count(*)::integer as count
           from integration_source_resources
          where owner_id = $1::uuid and provider = 'azure_devops' and resource_type = 'work_item'`,
        [ownerId]
      )
    ).toEqual([{ count: 1 }]);
    expect(await countRows("integration_item_collections")).toBe(2);
    expect(await countRows("integration_item_observations")).toBe(2);
    expect(await items.listItems(ownerId, firstConnectionId)).toMatchObject([
      { sourceNumber: 101, relationship: "assigned" }
    ]);
    expect(await items.listItems(ownerId, secondConnectionId)).toMatchObject([
      { sourceNumber: 101, relationship: "author" }
    ]);
  });

  it("persists the bounded Azure Repos pull-request projection and lifecycle", async () => {
    const subjectId = await seedConnection(ownerId, firstConnectionId, "first");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: subjectId,
      selectRepository: true
    });
    const items = createIntegrationItemRepository(harness.database);

    const created = await items.replaceItems(
      ownerId,
      firstConnectionId,
      pullRequestReplacementInput(subjectId, [pullRequest(73, now, { draft: true })], now)
    );
    expect(created.items).toMatchObject([
      {
        itemKind: "pull_request",
        sourceNumber: 73,
        providerStateLabel: "active",
        providerStateCategory: "active",
        lifecycleState: "draft",
        relationship: "review_requested",
        stale: false,
        availableForCapture: true,
        providerCreatedAt: now,
        providerUpdatedAt: null,
        providerClosedAt: null
      }
    ]);

    const completed = await items.replaceItems(
      ownerId,
      firstConnectionId,
      pullRequestReplacementInput(
        subjectId,
        [pullRequest(73, later, { status: "completed" })],
        later
      )
    );
    expect(completed.collection.generation).toBe(2);
    expect(completed.items).toMatchObject([
      {
        providerStateLabel: "completed",
        providerStateCategory: "completed",
        lifecycleState: "merged",
        stale: false,
        availableForCapture: false,
        providerClosedAt: later,
        version: 2
      }
    ]);

    const invalidRelationship = {
      ...pullRequest(74, later),
      relationship: "assigned" as const
    };
    await expect(
      items.replaceItems(
        ownerId,
        firstConnectionId,
        pullRequestReplacementInput(subjectId, [invalidRelationship], later)
      )
    ).rejects.toMatchObject({ code: "invalid_item" });
  });

  it("increments one complete-set generation, stales omissions, and preserves versions on fresh replay", async () => {
    const subjectId = await seedConnection(ownerId, firstConnectionId, "first");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: subjectId
    });
    const items = createIntegrationItemRepository(harness.database);

    await items.replaceItems(
      ownerId,
      firstConnectionId,
      replacementInput(subjectId, [workItem(101, now), workItem(102, now)], now)
    );
    await items.replaceItems(
      ownerId,
      firstConnectionId,
      replacementInput(
        subjectId,
        [workItem(101, later, { title: "Updated work item", revision: 2 })],
        later
      )
    );

    expect(await collectionRow()).toMatchObject({ generation: 2, lastConfirmedAt: later });
    const changed = await items.listItems(ownerId, firstConnectionId);
    expect(changed).toHaveLength(2);
    expect(changed.find(({ sourceNumber }) => sourceNumber === 101)).toMatchObject({
      title: "Updated work item",
      revision: "rev:2",
      stale: false,
      availableForCapture: true,
      collectionGeneration: 2,
      version: 2,
      lastConfirmedAt: later
    });
    expect(changed.find(({ sourceNumber }) => sourceNumber === 102)).toMatchObject({
      stale: true,
      availableForCapture: false,
      collectionGeneration: 2,
      version: 2,
      lastConfirmedAt: now
    });

    await items.replaceItems(
      ownerId,
      firstConnectionId,
      replacementInput(
        subjectId,
        [
          workItem(101, latest, {
            title: "Updated work item",
            revision: 2,
            providerUpdatedAt: later
          })
        ],
        latest
      )
    );
    expect(await collectionRow()).toMatchObject({ generation: 2, lastConfirmedAt: latest });
    const replay = await items.listItems(ownerId, firstConnectionId);
    expect(replay.find(({ sourceNumber }) => sourceNumber === 101)).toMatchObject({
      collectionGeneration: 2,
      version: 2,
      lastConfirmedAt: latest
    });
    expect(replay.find(({ sourceNumber }) => sourceNumber === 102)).toMatchObject({
      collectionGeneration: 2,
      version: 2,
      lastConfirmedAt: now
    });
  });

  it("accepts a presentation refresh without inventing a newer Boards revision", async () => {
    const subjectId = await seedConnection(ownerId, firstConnectionId, "first");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: subjectId
    });
    const items = createIntegrationItemRepository(harness.database);

    await items.replaceItems(
      ownerId,
      firstConnectionId,
      replacementInput(subjectId, [workItem(101, now)], now)
    );
    await confirmResourceSnapshot(ownerId, firstConnectionId, {
      expectedProviderSubjectId: subjectId,
      expectedGrantRevision: 1,
      resources: resourceGraph(ownerId, { projectLabel: "Renamed project" }),
      confirmedAt: later
    });

    const refreshed = await items.replaceItems(
      ownerId,
      firstConnectionId,
      replacementInput(
        subjectId,
        [
          workItem(101, later, {
            projectLabel: "Renamed project",
            providerUpdatedAt: now,
            projectionKey: "101:1:renamed-project-presentation"
          })
        ],
        later,
        scope(),
        await currentScopeObservationVersions(ownerId, firstConnectionId, "work_item")
      )
    );

    expect(refreshed.outcome).toBe("applied");
    expect(refreshed.collection.generation).toBe(2);
    expect(refreshed.items).toMatchObject([
      {
        sourceNumber: 101,
        revision: "rev:1",
        externalUrl: "https://dev.azure.com/uredan/Renamed%20project/_workitems/edit/101",
        stale: false,
        availableForCapture: true,
        version: 2
      }
    ]);
  });

  it("rejects a regressed Boards revision without changing the retained observation", async () => {
    const subjectId = await seedConnection(ownerId, firstConnectionId, "first");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: subjectId
    });
    const items = createIntegrationItemRepository(harness.database);

    await items.replaceItems(
      ownerId,
      firstConnectionId,
      replacementInput(subjectId, [workItem(101, now, { revision: 2 })], now)
    );
    await expect(
      items.replaceItems(
        ownerId,
        firstConnectionId,
        replacementInput(subjectId, [workItem(101, later, { revision: 1 })], later)
      )
    ).rejects.toMatchObject({ code: "revision_regressed" });

    expect(await collectionRow()).toMatchObject({ generation: 1, lastConfirmedAt: now });
    expect(await items.listItems(ownerId, firstConnectionId)).toMatchObject([
      { sourceNumber: 101, revision: "rev:2", collectionGeneration: 1, version: 1 }
    ]);
  });

  it("serializes same-time conflicting sets without publishing a mixed generation", async () => {
    const subjectId = await seedConnection(ownerId, firstConnectionId, "first");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: subjectId
    });
    const items = createIntegrationItemRepository(harness.database);

    const settled = await Promise.allSettled([
      items.replaceItems(
        ownerId,
        firstConnectionId,
        replacementInput(subjectId, [workItem(101, now, { title: "First snapshot" })], now)
      ),
      items.replaceItems(
        ownerId,
        firstConnectionId,
        replacementInput(subjectId, [workItem(101, now, { title: "Second snapshot" })], now)
      )
    ]);
    expect(settled.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(settled.filter(({ status }) => status === "rejected")).toHaveLength(1);
    expect(settled.find(({ status }) => status === "rejected")).toMatchObject({
      reason: { code: "conflict" }
    });
    expect(await collectionRow()).toMatchObject({ generation: 1, lastConfirmedAt: now });
    expect(await items.listItems(ownerId, firstConnectionId)).toHaveLength(1);
  });

  it("fails capture eligibility closed after terminal or parent deselection and reconnect", async () => {
    const subjectId = await seedConnection(ownerId, firstConnectionId, "first");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: subjectId
    });
    const resources = createIntegrationResourceRepository(harness.database);
    const connections = createIntegrationConnectionRepository(harness.database);
    const items = createIntegrationItemRepository(harness.database);

    await items.replaceItems(
      ownerId,
      firstConnectionId,
      replacementInput(subjectId, [workItem(101, now)], now)
    );
    expect(await items.listItems(ownerId, firstConnectionId)).toMatchObject([
      { stale: false, availableForCapture: true }
    ]);
    const capturedScopeVersions = await currentScopeObservationVersions(
      ownerId,
      firstConnectionId,
      "work_item"
    );

    const setSelected = async (
      resourceType: "organization" | "project",
      selected: boolean,
      at: Date
    ) => {
      const current = (await resources.listResources(ownerId, firstConnectionId)).find(
        (resource) => resource.resourceType === resourceType
      );
      if (!current) throw new Error(`Missing ${resourceType} test resource.`);
      await resources.setResourceSelected(ownerId, firstConnectionId, {
        resourceId: current.resourceId,
        expectedVersion: current.version,
        selected,
        enabledDirections: ["boards", "repos"],
        now: at
      });
    };

    await setSelected("project", false, later);
    expect(await items.listItems(ownerId, firstConnectionId)).toMatchObject([
      { stale: true, availableForCapture: false }
    ]);
    await setSelected("project", true, later);
    expect(await items.listItems(ownerId, firstConnectionId)).toMatchObject([
      { stale: true, availableForCapture: false }
    ]);
    await expect(
      items.replaceItems(
        ownerId,
        firstConnectionId,
        replacementInput(
          subjectId,
          [workItem(101, latest, { providerUpdatedAt: now })],
          latest,
          scope(),
          capturedScopeVersions
        )
      )
    ).rejects.toMatchObject({ code: "conflict" });
    await items.replaceItems(
      ownerId,
      firstConnectionId,
      replacementInput(
        subjectId,
        [workItem(101, latest, { providerUpdatedAt: now })],
        latest,
        scope(),
        await currentScopeObservationVersions(ownerId, firstConnectionId, "work_item")
      )
    );
    expect(await items.listItems(ownerId, firstConnectionId)).toMatchObject([
      { stale: false, availableForCapture: true }
    ]);

    await setSelected("organization", false, latest);
    expect(await items.listItems(ownerId, firstConnectionId)).toMatchObject([
      { stale: true, availableForCapture: false }
    ]);
    await setSelected("organization", true, latest);
    await setSelected("project", true, latest);
    expect(await items.listItems(ownerId, firstConnectionId)).toMatchObject([
      { stale: true, availableForCapture: false }
    ]);
    await items.replaceItems(
      ownerId,
      firstConnectionId,
      replacementInput(
        subjectId,
        [workItem(101, finalConfirmation, { providerUpdatedAt: now })],
        finalConfirmation,
        scope(),
        await currentScopeObservationVersions(ownerId, firstConnectionId, "work_item")
      )
    );
    expect(await items.listItems(ownerId, firstConnectionId)).toMatchObject([
      { stale: false, availableForCapture: true }
    ]);

    await connections.confirmConnection(ownerId, {
      ...connectionConfirmation(firstConnectionId, "entra-first", "profile-first", "Account first"),
      reconnectConnectionId: firstConnectionId,
      expectedGrantRevision: 1,
      now: reconnectTime
    });
    expect(await items.listItems(ownerId, firstConnectionId)).toMatchObject([
      { stale: true, availableForCapture: false }
    ]);
  });

  it("suppresses retention-expired item observations at read time", async () => {
    const subjectId = await seedConnection(ownerId, firstConnectionId, "first");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: subjectId
    });
    const items = createIntegrationItemRepository(harness.database);

    await items.replaceItems(
      ownerId,
      firstConnectionId,
      replacementInput(subjectId, [workItem(101, now)], now)
    );
    await harness.queryRows(
      `update integration_item_observations
          set last_confirmed_at = current_timestamp - interval '8 days',
              retention_expires_at = current_timestamp - interval '1 day'
        where owner_id = $1::uuid and connection_id = $2::uuid
        returning id`,
      [ownerId, firstConnectionId]
    );
    expect(await items.listItems(ownerId, firstConnectionId)).toMatchObject([
      { stale: true, availableForCapture: false }
    ]);
  });

  it("suppresses a tombstoned canonical item even while its observation is fresh", async () => {
    const subjectId = await seedConnection(ownerId, firstConnectionId, "first");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: subjectId
    });
    const items = createIntegrationItemRepository(harness.database);

    await items.replaceItems(
      ownerId,
      firstConnectionId,
      replacementInput(subjectId, [workItem(101, now)], now)
    );
    await harness.queryRows(
      `update integration_source_resources
          set lifecycle_state = 'tombstoned',
              lifecycle_version = lifecycle_version + 1,
              tombstoned_at = current_timestamp,
              tombstone_reason = 'permission_lost',
              updated_at = current_timestamp
        where owner_id = $1::uuid and provider = 'azure_devops' and resource_type = 'work_item'
        returning id`,
      [ownerId]
    );
    expect(await items.listItems(ownerId, firstConnectionId)).toMatchObject([
      {
        sourceLifecycleState: "tombstoned",
        stale: true,
        availableForCapture: false
      }
    ]);
  });

  it("rejects a confirmation timestamp that can pin freshness in the future", async () => {
    const subjectId = await seedConnection(ownerId, firstConnectionId, "first");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: subjectId
    });
    const items = createIntegrationItemRepository(harness.database);
    const future = new Date(Date.now() + 60 * 60_000);

    await expect(
      items.replaceItems(
        ownerId,
        firstConnectionId,
        replacementInput(subjectId, [workItem(101, future)], future)
      )
    ).rejects.toMatchObject({ code: "invalid_item" });
    expect(await countRows("integration_item_collections")).toBe(0);
    expect(await countRows("integration_item_observations")).toBe(0);
  });

  it("fails closed across owner, scope, selection, and grant boundaries", async () => {
    const subjectId = await seedConnection(ownerId, firstConnectionId, "first");
    const otherSubjectId = await seedConnection(otherOwnerId, otherConnectionId, "other");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: subjectId,
      selectProject: false
    });
    await seedScope({
      owner: otherOwnerId,
      connectionId: otherConnectionId,
      providerSubjectId: otherSubjectId
    });
    const items = createIntegrationItemRepository(harness.database);

    expect(await items.listItems(otherOwnerId, firstConnectionId)).toEqual([]);
    await expect(
      items.replaceItems(
        otherOwnerId,
        firstConnectionId,
        replacementInput(subjectId, [workItem(101, now)], now)
      )
    ).rejects.toMatchObject({ code: "connection_not_found" });
    await expect(
      items.replaceItems(
        ownerId,
        firstConnectionId,
        replacementInput(
          subjectId,
          [workItem(101, now, { projectId: missingProjectId })],
          now,
          scope(missingProjectId)
        )
      )
    ).rejects.toMatchObject({ code: "scope_not_found" });
    await expect(
      items.replaceItems(
        ownerId,
        firstConnectionId,
        replacementInput(subjectId, [workItem(101, now)], now)
      )
    ).rejects.toMatchObject({ code: "scope_unavailable" });
    await expect(
      items.replaceItems(ownerId, firstConnectionId, {
        ...replacementInput(subjectId, [workItem(101, now)], now),
        expectedGrantRevision: 2
      })
    ).rejects.toMatchObject({ code: "conflict" });

    expect(await countRows("integration_item_collections")).toBe(0);
    expect(await countRows("integration_item_observations")).toBe(0);
  });

  it("rejects malformed projection digests and unsafe backlinks atomically", async () => {
    const subjectId = await seedConnection(ownerId, firstConnectionId, "first");
    await seedScope({
      owner: ownerId,
      connectionId: firstConnectionId,
      providerSubjectId: subjectId
    });
    const items = createIntegrationItemRepository(harness.database);
    const malformedDigest = { ...workItem(101, now), projectionDigest: "sha256:bad" };
    const unsafeUrl = {
      ...workItem(101, now),
      externalUrl: "http://dev.azure.com/uredan/Planner/_workitems/edit/101?token=secret"
    };

    await expect(
      items.replaceItems(
        ownerId,
        firstConnectionId,
        replacementInput(subjectId, [malformedDigest], now)
      )
    ).rejects.toMatchObject({ code: "invalid_item" });
    await expect(
      items.replaceItems(ownerId, firstConnectionId, replacementInput(subjectId, [unsafeUrl], now))
    ).rejects.toMatchObject({ code: "invalid_item" });

    expect(await countRows("integration_item_collections")).toBe(0);
    expect(await countRows("integration_item_observations")).toBe(0);
    expect(
      await harness.queryRows<{ count: number }>(
        `select count(*)::integer as count
           from integration_source_resources
          where owner_id = $1::uuid and resource_type = 'work_item'`,
        [ownerId]
      )
    ).toEqual([{ count: 0 }]);
  });
});
