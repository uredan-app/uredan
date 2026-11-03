import { createHash } from "node:crypto";

import {
  createIntegrationConnectionRepository,
  createIntegrationItemRepository,
  createIntegrationResourceRepository,
  createProfileRepository,
  type AzureDevOpsItemObservationInput
} from "../../src";
import type { PostgresTestHarness } from "../../src/testing";

export const azureFixture = {
  owner: "a1000000-0000-4000-8000-000000000001",
  otherOwner: "a1000000-0000-4000-8000-000000000002",
  firstConnection: "a2000000-0000-4000-8000-000000000001",
  secondConnection: "a2000000-0000-4000-8000-000000000002",
  otherConnection: "a2000000-0000-4000-8000-000000000003",
  organization: "11111111-1111-4111-8111-111111111111",
  project: "22222222-2222-4222-8222-222222222222",
  repository: "33333333-3333-4333-8333-333333333333"
} as const;

const issuer = "https://login.microsoftonline.com/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/v2.0";

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function sourceDigest(owner: string, resourceType: string, immutableResourceId: string): string {
  return digest(
    JSON.stringify([
      "uredan-source-identity-v1",
      owner,
      "azure_devops",
      azureFixture.organization,
      resourceType,
      immutableResourceId
    ])
  );
}

function resourceIdentity(
  owner: string,
  resourceType: "organization" | "project" | "repository",
  immutableResourceId: string
) {
  return {
    provider: "azure_devops" as const,
    providerInstanceId: azureFixture.organization,
    resourceType,
    immutableResourceId,
    sourceIdentityDigest: sourceDigest(owner, resourceType, immutableResourceId)
  };
}

export async function seedAzureOwners(harness: PostgresTestHarness, owners: readonly string[]) {
  await harness.seedAuthUsers(owners);
  for (const userId of owners)
    await createProfileRepository(harness.database).ensureWithTrial({
      userId,
      timezone: "Europe/Zagreb",
      now: new Date("2026-10-01T00:00:00.000Z")
    });
}

export type AzureScope = Readonly<{
  providerSubjectId: string;
  organizationResourceId: string;
  projectResourceId: string;
  repositoryResourceId: string;
}>;

/** Seeds one confirmed connection with a selected organization/project and,
 * optionally, a selected repository. */
export async function seedAzureConnection(
  harness: PostgresTestHarness,
  input: {
    owner: string;
    connectionId: string;
    label: string;
    confirmedAt: Date;
    selectRepository?: boolean;
  }
): Promise<AzureScope> {
  const connections = createIntegrationConnectionRepository(harness.database);
  const resources = createIntegrationResourceRepository(harness.database);
  const subject = { hash: digest(`subject-${input.connectionId}`), keyVersion: "v1" };
  const account = { hash: digest(`account-${input.connectionId}`), keyVersion: "v1" };
  const confirmed = await connections.confirmConnection(input.owner, {
    id: input.connectionId,
    provider: "azure_devops",
    providerInstance: issuer,
    providerSubjectHash: subject.hash,
    providerSubjectKeyVersion: subject.keyVersion,
    providerSubjectCandidates: [subject],
    providerAccountHash: account.hash,
    providerAccountKeyVersion: account.keyVersion,
    providerAccountCandidates: [account],
    accountLabel: input.label,
    grantedScopes: ["vso.profile", "vso.work", "vso.code"],
    secret: {
      ciphertext: "A".repeat(32),
      nonce: "B".repeat(16),
      authTag: "C".repeat(22),
      keyVersion: "v1"
    },
    accessTokenExpiresAt: new Date(input.confirmedAt.getTime() + 60 * 60_000),
    refreshTokenExpiresAt: null,
    now: input.confirmedAt
  });
  const providerSubjectId = confirmed.connection.providerSubjectId;
  const organization = resourceIdentity(input.owner, "organization", azureFixture.organization);
  const project = resourceIdentity(input.owner, "project", azureFixture.project);
  const repository = resourceIdentity(input.owner, "repository", azureFixture.repository);
  const claim = await connections.claimConnectionDiscovery(input.owner, input.connectionId, {
    expectedGrantRevision: 1,
    now: input.confirmedAt,
    leaseMilliseconds: 10 * 60_000
  });
  if (claim.kind !== "claimed") throw new Error("Expected a test discovery claim.");
  const result = await resources.confirmResources(input.owner, input.connectionId, {
    expectedProviderSubjectId: providerSubjectId,
    expectedGrantRevision: 1,
    expectedDiscoveryClaimToken: claim.claim.claimToken,
    resources: [
      { identity: organization, parentIdentity: null, label: "Contoso", providerAvailable: true },
      {
        identity: project,
        parentIdentity: organization,
        label: "Planner",
        providerAvailable: true
      },
      { identity: repository, parentIdentity: project, label: "web", providerAvailable: true }
    ],
    confirmedAt: input.confirmedAt
  });
  await connections.releaseConnectionDiscoveryClaim(input.owner, input.connectionId, {
    claimToken: claim.claim.claimToken,
    now: input.confirmedAt
  });
  // Resource confirmation leaves the connection syncing; the fixture models a
  // completed Settings refresh.
  await harness.queryRows(
    `update integration_connections set health = 'healthy', state = null, status_reason = null
      where owner_id = $1::uuid and id = $2::uuid`,
    [input.owner, input.connectionId]
  );
  const byType = (type: string) => {
    const found = result.resources.find(({ resourceType }) => resourceType === type);
    if (!found) throw new Error("The Azure fixture resource graph is incomplete.");
    return found;
  };
  for (const type of [
    "organization",
    "project",
    ...(input.selectRepository ? ["repository"] : [])
  ]) {
    const current = (await resources.listResources(input.owner, input.connectionId)).find(
      ({ resourceType }) => resourceType === type
    )!;
    await resources.setResourceSelected(input.owner, input.connectionId, {
      resourceId: current.resourceId,
      expectedVersion: current.version,
      selected: true,
      enabledDirections: ["boards", "repos"],
      now: input.confirmedAt
    });
  }
  return {
    providerSubjectId,
    organizationResourceId: byType("organization").resourceId,
    projectResourceId: byType("project").resourceId,
    repositoryResourceId: byType("repository").resourceId
  };
}

export function azureWorkItem(
  owner: string,
  number: number,
  options: {
    title?: string;
    type?: string;
    category?: "proposed" | "in_progress" | "resolved";
    relationship?: "none" | "assigned" | "author";
    updatedAt?: Date;
  } = {}
): AzureDevOpsItemObservationInput {
  const title = options.title ?? `Work item ${number}`;
  const category = options.category ?? "in_progress";
  return {
    identity: {
      provider: "azure_devops",
      providerInstanceId: azureFixture.organization,
      resourceType: "work_item",
      immutableResourceId: String(number),
      sourceIdentityDigest: sourceDigest(owner, "work_item", String(number))
    },
    itemKind: "work_item",
    sourceNumber: number,
    title,
    providerTypeLabel: options.type ?? "Task",
    providerState: { label: category === "proposed" ? "New" : "Active", category },
    lifecycleState: "open",
    relationship: options.relationship ?? "assigned",
    containers: [
      { kind: "organization", immutableId: azureFixture.organization, label: "Contoso" },
      { kind: "project", immutableId: azureFixture.project, label: "Planner" }
    ],
    externalUrl: `https://dev.azure.com/contoso/Planner/_workitems/edit/${number}`,
    revision: "rev:1",
    projectionDigest: `sha256:${digest(`${number}:${title}:${category}:${options.relationship}`)}`,
    providerCreatedAt: null,
    providerUpdatedAt: options.updatedAt ?? new Date("2026-10-01T10:00:00.000Z"),
    providerClosedAt: null,
    availableForCapture: true
  };
}

export function azurePullRequest(
  owner: string,
  number: number,
  options: { draft?: boolean; relationship?: "none" | "author" | "review_requested" } = {}
): AzureDevOpsItemObservationInput {
  const artifact = `vstfs:///Git/PullRequestId/${azureFixture.project}%2f${azureFixture.repository}%2f${number}`;
  return {
    identity: {
      provider: "azure_devops",
      providerInstanceId: azureFixture.organization,
      resourceType: "pull_request",
      immutableResourceId: artifact,
      sourceIdentityDigest: sourceDigest(owner, "pull_request", artifact)
    },
    itemKind: "pull_request",
    sourceNumber: number,
    title: `Pull request ${number}`,
    providerTypeLabel: "Pull request",
    providerState: { label: "active", category: "active" },
    lifecycleState: options.draft ? "draft" : "open",
    relationship: options.relationship ?? "review_requested",
    containers: [
      { kind: "organization", immutableId: azureFixture.organization, label: "Contoso" },
      { kind: "project", immutableId: azureFixture.project, label: "Planner" },
      { kind: "repository", immutableId: azureFixture.repository, label: "web" }
    ],
    externalUrl: `https://dev.azure.com/contoso/Planner/_git/web/pullrequest/${number}`,
    revision: `sha256:${digest(`pr-${number}-${options.draft}`)}`,
    projectionDigest: `sha256:${digest(`pr-${number}-${options.draft}`)}`,
    providerCreatedAt: new Date("2026-09-01T10:00:00.000Z"),
    providerUpdatedAt: null,
    providerClosedAt: null,
    availableForCapture: true
  };
}

export async function replaceAzureItems(
  harness: PostgresTestHarness,
  input: {
    owner: string;
    connectionId: string;
    scope: AzureScope;
    itemKind: "work_item" | "pull_request";
    items: readonly AzureDevOpsItemObservationInput[];
    confirmedAt: Date;
  }
) {
  const resources = await createIntegrationResourceRepository(harness.database).listResources(
    input.owner,
    input.connectionId
  );
  const version = (type: string) =>
    resources.find(({ resourceType }) => resourceType === type)!.version;
  return createIntegrationItemRepository(harness.database).replaceItems(
    input.owner,
    input.connectionId,
    {
      expectedProviderSubjectId: input.scope.providerSubjectId,
      expectedGrantRevision: 1,
      expectedScopeObservationVersions:
        input.itemKind === "work_item"
          ? { scope: version("project"), parent: version("organization"), root: null }
          : {
              scope: version("repository"),
              parent: version("project"),
              root: version("organization")
            },
      scope: {
        providerInstanceId: azureFixture.organization,
        resourceType: input.itemKind === "work_item" ? "project" : "repository",
        immutableResourceId:
          input.itemKind === "work_item" ? azureFixture.project : azureFixture.repository
      },
      itemKind: input.itemKind,
      items: input.items,
      confirmedAt: input.confirmedAt
    }
  );
}
