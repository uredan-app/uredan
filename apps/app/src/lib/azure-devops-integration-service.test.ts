import { createHash } from "node:crypto";

import { azureDevOpsResourceAreaIds, type AzureDevOpsReadPortV1 } from "@uredan/application";
import {
  IntegrationConnectionError,
  type IntegrationConnectionProjection,
  type IntegrationConnectionRepository,
  type IntegrationResourceDiscoveryOmissionProjection,
  type IntegrationResourceObservationProjection,
  type IntegrationResourceRepository
} from "@uredan/db";
import { describe, expect, it, vi } from "vitest";

import {
  AzureDevOpsEntraProviderError,
  type AzureDevOpsEntraTokenGrant
} from "./azure-devops-entra-provider";
import {
  resolveAzureDevOpsIntegrationConfig,
  type AzureDevOpsIntegrationEnvironment
} from "./azure-devops-integration-config";
import { createAzureDevOpsIntegrationService } from "./azure-devops-integration-service";
import { AzureDevOpsReadProviderError } from "./azure-devops-read-provider";
import { decryptWorkSourceSecret } from "./work-source-secret-envelope";

const ownerId = "11111111-1111-4111-8111-111111111111";
const sessionId = "session-for-owner";
const connectionId = "22222222-2222-4222-8222-222222222222";
const transactionId = "33333333-3333-4333-8333-333333333333";
const subjectId = "44444444-4444-4444-8444-444444444444";
const profileId = "55555555-5555-4555-8555-555555555555";
const organizationId = "66666666-6666-4666-8666-666666666666";
const otherOrganizationId = "66666666-6666-4666-8666-666666666667";
const projectId = "77777777-7777-4777-8777-777777777777";
const repositoryId = "88888888-8888-4888-8888-888888888888";
const resourceId = "89999999-9999-4999-8999-999999999999";
const organizationResourceId = "89999999-9999-4999-8999-999999999990";
const projectResourceId = "89999999-9999-4999-8999-999999999991";
const repositoryResourceId = "89999999-9999-4999-8999-999999999992";
const discoveryClaimToken = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const credentialKeyVersion = "sha256-8OOLgw69ilBmFezR";
const identityKeyVersion = "sha256-ln6-NZYdlASzk1R7";
const fixedNow = new Date("2026-08-30T00:00:00.000Z");

type OAuthTransaction = Awaited<
  ReturnType<IntegrationConnectionRepository["createOAuthTransaction"]>
>;
type CreateOAuthTransactionInput = Parameters<
  IntegrationConnectionRepository["createOAuthTransaction"]
>[1];
type FinalizeOAuthConnectionInput = Parameters<
  IntegrationConnectionRepository["finalizeOAuthConnection"]
>[2];
type OAuthFailureOutcome = Parameters<
  IntegrationConnectionRepository["completeOAuthTransaction"]
>[2];
type UpdateConnectionHealthInput = Parameters<
  IntegrationConnectionRepository["updateConnectionHealth"]
>[2];
type ConfirmConnectionInput = Parameters<IntegrationConnectionRepository["confirmConnection"]>[1];
type ConfirmResourcesInput = Parameters<IntegrationResourceRepository["confirmResources"]>[2];
type ConfirmedResourceInput = ConfirmResourcesInput["resources"][number];

function environment(): AzureDevOpsIntegrationEnvironment {
  return {
    NEXT_PUBLIC_APP_URL: "https://app.uredan.example",
    UREDAN_WORK_SOURCES_ENABLED: "true",
    UREDAN_AZURE_DEVOPS_ENABLED: "true",
    UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "true",
    UREDAN_AZURE_DEVOPS_REPOS_ENABLED: "true",
    AZURE_DEVOPS_ENTRA_CLIENT_ID: "99999999-9999-4999-8999-999999999999",
    AZURE_DEVOPS_ENTRA_CLIENT_SECRET: "entra-client-secret-value",
    UREDAN_WORK_SOURCES_CREDENTIAL_ACTIVE_KEY: credentialKeyVersion,
    UREDAN_WORK_SOURCES_CREDENTIAL_KEYS: JSON.stringify({
      [credentialKeyVersion]: Buffer.alloc(32, 11).toString("base64url")
    }),
    UREDAN_WORK_SOURCES_IDENTITY_ACTIVE_KEY: identityKeyVersion,
    UREDAN_WORK_SOURCES_IDENTITY_KEYS: JSON.stringify({
      [identityKeyVersion]: Buffer.alloc(32, 13).toString("base64url")
    })
  };
}

function readResult<T>(value: T) {
  return Promise.resolve({
    value,
    rateLimit: {
      limit: null,
      remaining: null,
      resetUnixTime: null,
      retryAfterSeconds: null,
      delaySeconds: null,
      cost: null
    },
    nextRequestNotBefore: null
  });
}

function readProvider(): Pick<
  AzureDevOpsReadPortV1,
  "getProfile" | "listAccounts" | "resolveResourceArea" | "listProjectsPage" | "listRepositories"
> {
  return {
    getProfile: vi.fn(() => readResult({ id: profileId, displayName: "Alex Example" })),
    listAccounts: vi.fn(() =>
      readResult([
        {
          id: organizationId,
          label: "Example org",
          status: "enabled" as const,
          selectable: true
        }
      ])
    ),
    resolveResourceArea: vi.fn(({ organizationId: requested, resourceAreaId }) =>
      readResult({
        organizationId: requested,
        resourceAreaId,
        serviceBase: `https://dev.azure.com/example/${resourceAreaId}/`
      })
    ),
    listProjectsPage: vi.fn(() =>
      readResult({
        projects: [
          {
            id: projectId,
            label: "Planner",
            state: "wellFormed" as const,
            selectable: true
          }
        ],
        continuationToken: null,
        complete: true
      })
    ),
    listRepositories: vi.fn(() =>
      readResult([
        {
          id: repositoryId,
          label: "uredan",
          project: { id: projectId, label: "Planner" },
          selectable: true
        }
      ])
    )
  };
}

function grant(): AzureDevOpsEntraTokenGrant {
  return {
    accessToken: "azure-access-token",
    refreshToken: "azure-refresh-token",
    expiresAt: new Date("2026-08-30T01:00:00.000Z"),
    grantedPermissions: ["vso.profile", "vso.work", "vso.code"],
    identity: {
      issuer: "https://login.microsoftonline.com/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/v2.0",
      tenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      objectId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      subject: "entra-subject",
      displayName: "Alex Example"
    }
  };
}

function connectionProjection(
  changes: Partial<IntegrationConnectionProjection> = {}
): IntegrationConnectionProjection {
  return {
    id: connectionId,
    ownerId,
    providerSubjectId: subjectId,
    providerAccountHash: "a".repeat(64),
    providerAccountKeyVersion: identityKeyVersion,
    grantRevision: 1,
    accountLabel: "Alex Example",
    grantedScopes: ["vso.profile", "vso.work", "vso.code"],
    secretCiphertext: "A".repeat(32),
    secretNonce: "B".repeat(16),
    secretAuthTag: "C".repeat(22),
    secretKeyVersion: credentialKeyVersion,
    accessTokenExpiresAt: new Date("2026-08-30T01:00:00.000Z"),
    refreshTokenExpiresAt: null,
    health: "healthy",
    state: null,
    statusReason: null,
    consecutiveFailures: 0,
    retryNotBefore: null,
    connectedAt: fixedNow,
    lastConfirmedAt: fixedNow,
    createdAt: fixedNow,
    updatedAt: fixedNow,
    provider: "azure_devops",
    providerInstance: "https://login.microsoftonline.com/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/v2.0",
    providerSubjectHash: "b".repeat(64),
    providerSubjectKeyVersion: identityKeyVersion,
    discoveryClaimToken: null,
    discoveryClaimExpiresAt: null,
    ...changes
  } as IntegrationConnectionProjection;
}

function fakeRepositories(initialConnection: IntegrationConnectionProjection | null = null) {
  let transaction: OAuthTransaction | null = null;
  let connection: IntegrationConnectionProjection | null = initialConnection;
  let discoveryClaim: { claimToken: string; claimExpiresAt: Date } | null = null;
  let resourceRows: IntegrationResourceObservationProjection[] = [];
  let omissionRows: IntegrationResourceDiscoveryOmissionProjection[] = [];

  function applyDiscoveryClaim() {
    if (!connection) return;
    connection = {
      ...connection,
      discoveryClaimToken: discoveryClaim?.claimToken ?? null,
      discoveryClaimExpiresAt: discoveryClaim?.claimExpiresAt ?? null
    };
  }

  function internalResourceId(resource: ConfirmedResourceInput): string {
    if (resource.identity.resourceType === "organization") return organizationResourceId;
    if (resource.identity.resourceType === "project") return projectResourceId;
    return repositoryResourceId;
  }

  function resourceProjectionFromInput(
    resource: ConfirmedResourceInput,
    expectedGrantRevision: number,
    confirmedAt: Date
  ): IntegrationResourceObservationProjection {
    const statusReason = resource.providerAvailable
      ? null
      : (resource.statusReason ?? "provider_unavailable");
    return {
      id: internalResourceId(resource),
      ownerId,
      connectionId,
      providerSubjectId: subjectId,
      provider: "azure_devops",
      resourceId: internalResourceId(resource),
      parentResourceId: resource.parentIdentity
        ? internalResourceId({
            ...resource,
            identity: resource.parentIdentity,
            parentIdentity: null
          })
        : null,
      label: resource.label,
      selected: false,
      providerAvailable: resource.providerAvailable,
      confirmedGrantRevision: expectedGrantRevision,
      health: resource.providerAvailable
        ? "healthy"
        : statusReason === "permission_required"
          ? "reauthorization_required"
          : "degraded",
      state: resource.providerAvailable
        ? null
        : statusReason === "permission_required"
          ? "permission_required"
          : "paused",
      statusReason,
      consecutiveFailures: 0,
      retryNotBefore: null,
      version: 1,
      lastConfirmedAt: confirmedAt,
      createdAt: confirmedAt,
      updatedAt: confirmedAt,
      providerInstance: resource.identity.providerInstanceId,
      resourceType: resource.identity.resourceType,
      immutableResourceId: resource.identity.immutableResourceId,
      sourceIdentityDigest: resource.identity.sourceIdentityDigest,
      lifecycleState: "available",
      lifecycleVersion: 1,
      tombstonedAt: null,
      tombstoneReason: null
    } as IntegrationResourceObservationProjection;
  }
  const createOAuthTransaction = vi.fn(
    async (_ownerId: string, input: CreateOAuthTransactionInput) => {
      transaction = {
        id: input.id,
        ownerId,
        provider: "azure_devops",
        stateHash: input.stateHash,
        sessionIdHash: input.sessionIdHash,
        sessionIdKeyVersion: input.sessionIdKeyVersion,
        mode: input.mode,
        authorizationIntent: input.authorizationIntent,
        expectedConnectionId: input.expectedConnectionId ?? null,
        expectedProviderSubjectId: null,
        expectedGrantRevision: null,
        payloadCiphertext: input.payload.ciphertext,
        payloadNonce: input.payload.nonce,
        payloadAuthTag: input.payload.authTag,
        payloadKeyVersion: input.payload.keyVersion,
        expiresAt: input.expiresAt,
        consumedAt: null,
        outcome: null,
        resultingConnectionId: null,
        createdAt: input.now ?? fixedNow,
        updatedAt: input.now ?? fixedNow
      };
      return transaction;
    }
  );
  const consumeOAuthTransaction = vi.fn(async () => {
    if (!transaction) return null;
    transaction.consumedAt = fixedNow;
    return transaction;
  });
  const completeOAuthTransaction = vi.fn(
    async (_owner: string, _transaction: string, outcome: OAuthFailureOutcome) => {
      if (!transaction) throw new Error("Missing transaction");
      transaction.outcome = outcome;
      return transaction;
    }
  );
  const finalizeOAuthConnection = vi.fn(
    async (_owner: string, _transaction: string, input: FinalizeOAuthConnectionInput) => {
      if (!transaction) throw new Error("Missing transaction");
      connection = {
        id: input.id,
        ownerId,
        providerSubjectId: subjectId,
        providerAccountHash: input.providerAccountHash,
        providerAccountKeyVersion: input.providerAccountKeyVersion,
        grantRevision: 1,
        accountLabel: input.accountLabel,
        grantedScopes: input.grantedScopes,
        secretCiphertext: input.secret.ciphertext,
        secretNonce: input.secret.nonce,
        secretAuthTag: input.secret.authTag,
        secretKeyVersion: input.secret.keyVersion,
        accessTokenExpiresAt: input.accessTokenExpiresAt,
        refreshTokenExpiresAt: null,
        health: input.initialStatus?.health ?? "healthy",
        state: input.initialStatus?.state ?? null,
        statusReason: input.initialStatus?.statusReason ?? null,
        consecutiveFailures: 0,
        retryNotBefore: null,
        connectedAt: fixedNow,
        lastConfirmedAt: fixedNow,
        createdAt: fixedNow,
        updatedAt: fixedNow,
        provider: "azure_devops",
        providerInstance: input.providerInstance,
        providerSubjectHash: input.providerSubjectHash,
        providerSubjectKeyVersion: input.providerSubjectKeyVersion,
        discoveryClaimToken: null,
        discoveryClaimExpiresAt: null
      } as IntegrationConnectionProjection;
      discoveryClaim = null;
      transaction.outcome = "connected";
      transaction.resultingConnectionId = input.id;
      return transaction;
    }
  );
  const confirmConnection = vi.fn(async (_owner: string, input: ConfirmConnectionInput) => {
    if (
      !connection ||
      input.reconnectConnectionId !== connection.id ||
      input.expectedGrantRevision !== connection.grantRevision ||
      (input.discoveryClaimToken !== undefined &&
        input.discoveryClaimToken !== discoveryClaim?.claimToken)
    ) {
      throw new IntegrationConnectionError("conflict");
    }
    if (input.discoveryClaimToken === undefined) discoveryClaim = null;
    connection = {
      ...connection,
      providerAccountHash: input.providerAccountHash,
      providerAccountKeyVersion: input.providerAccountKeyVersion,
      grantRevision: connection.grantRevision + 1,
      accountLabel: input.accountLabel,
      grantedScopes: [...input.grantedScopes],
      secretCiphertext: input.secret.ciphertext,
      secretNonce: input.secret.nonce,
      secretAuthTag: input.secret.authTag,
      secretKeyVersion: input.secret.keyVersion,
      accessTokenExpiresAt: input.accessTokenExpiresAt,
      refreshTokenExpiresAt: input.refreshTokenExpiresAt,
      health: input.initialStatus?.health ?? "healthy",
      state: input.initialStatus?.state ?? null,
      statusReason: input.initialStatus?.statusReason ?? null,
      consecutiveFailures: 0,
      retryNotBefore: null,
      lastConfirmedAt: input.now ?? fixedNow,
      updatedAt: input.now ?? fixedNow,
      discoveryClaimToken: discoveryClaim?.claimToken ?? null,
      discoveryClaimExpiresAt: discoveryClaim?.claimExpiresAt ?? null
    };
    return { connection, replayed: false };
  });
  const claimConnectionDiscovery = vi.fn(
    async (
      _owner: string,
      id: string,
      input: { expectedGrantRevision: number; now?: Date; leaseMilliseconds?: number }
    ) => {
      const claimedAt = input.now ?? fixedNow;
      if (!connection || connection.id !== id) {
        throw new IntegrationConnectionError("conflict");
      }
      if (discoveryClaim && discoveryClaim.claimExpiresAt > claimedAt) {
        return { kind: "coalesced" as const, retryAt: discoveryClaim.claimExpiresAt };
      }
      if (connection.grantRevision !== input.expectedGrantRevision) {
        throw new IntegrationConnectionError("conflict");
      }
      if (connection.retryNotBefore && connection.retryNotBefore > claimedAt) {
        return { kind: "deferred" as const, retryAt: connection.retryNotBefore };
      }
      discoveryClaim = {
        claimToken: discoveryClaimToken,
        claimExpiresAt: new Date(claimedAt.getTime() + (input.leaseMilliseconds ?? 5 * 60_000))
      };
      applyDiscoveryClaim();
      return {
        kind: "claimed" as const,
        claim: {
          connection: connection!,
          claimToken: discoveryClaim.claimToken,
          claimExpiresAt: discoveryClaim.claimExpiresAt
        }
      };
    }
  );
  const renewConnectionDiscoveryClaim = vi.fn(
    async (
      _owner: string,
      id: string,
      input: {
        claimToken: string;
        expectedGrantRevision: number;
        now?: Date;
        leaseMilliseconds?: number;
      }
    ) => {
      const renewedAt = input.now ?? fixedNow;
      if (
        !connection ||
        connection.id !== id ||
        connection.grantRevision !== input.expectedGrantRevision ||
        !discoveryClaim ||
        discoveryClaim.claimToken !== input.claimToken ||
        discoveryClaim.claimExpiresAt <= renewedAt
      ) {
        return null;
      }
      discoveryClaim = {
        ...discoveryClaim,
        claimExpiresAt: new Date(renewedAt.getTime() + (input.leaseMilliseconds ?? 5 * 60_000))
      };
      applyDiscoveryClaim();
      return discoveryClaim.claimExpiresAt;
    }
  );
  const completeConnectionDiscoveryClaim = vi.fn(
    async (
      _owner: string,
      id: string,
      input: {
        claimToken: string;
        expectedGrantRevision: number;
        health: IntegrationConnectionProjection["health"];
        state: IntegrationConnectionProjection["state"];
        statusReason: string | null;
        consecutiveFailures: number;
        retryNotBefore: Date | null;
        confirmedAt?: Date;
        now?: Date;
      }
    ) => {
      const completedAt = input.now ?? fixedNow;
      if (
        !connection ||
        connection.id !== id ||
        connection.grantRevision !== input.expectedGrantRevision ||
        !discoveryClaim ||
        discoveryClaim.claimToken !== input.claimToken ||
        discoveryClaim.claimExpiresAt <= completedAt
      ) {
        return null;
      }
      discoveryClaim = null;
      connection = {
        ...connection,
        health: input.health,
        state: input.state,
        statusReason: input.statusReason,
        consecutiveFailures: input.consecutiveFailures,
        retryNotBefore: input.retryNotBefore,
        lastConfirmedAt: input.confirmedAt ?? connection.lastConfirmedAt,
        updatedAt: completedAt,
        discoveryClaimToken: null,
        discoveryClaimExpiresAt: null
      };
      return connection;
    }
  );
  const releaseConnectionDiscoveryClaim = vi.fn(
    async (_owner: string, id: string, input: { claimToken: string }) => {
      if (
        !connection ||
        connection.id !== id ||
        !discoveryClaim ||
        discoveryClaim.claimToken !== input.claimToken
      ) {
        return false;
      }
      discoveryClaim = null;
      applyDiscoveryClaim();
      return true;
    }
  );
  const connections = {
    createOAuthTransaction,
    consumeOAuthTransaction,
    completeOAuthTransaction,
    finalizeOAuthConnection,
    getOAuthTransactionResult: vi.fn(async () => transaction),
    getConnection: vi.fn(async (_owner: string, id: string) =>
      connection?.id === id ? connection : null
    ),
    listConnections: vi.fn(async () => (connection ? [connection] : [])),
    confirmConnection,
    claimConnectionDiscovery,
    renewConnectionDiscoveryClaim,
    completeConnectionDiscoveryClaim,
    releaseConnectionDiscoveryClaim,
    updateConnectionHealth: vi.fn(
      async (_owner: string, id: string, input: UpdateConnectionHealthInput) => {
        if (
          !connection ||
          connection.id !== id ||
          connection.grantRevision !== input.expectedGrantRevision
        ) {
          return null;
        }
        connection = {
          ...connection,
          health: input.health,
          state: input.state,
          statusReason: input.statusReason,
          consecutiveFailures: input.consecutiveFailures,
          retryNotBefore: input.retryNotBefore,
          lastConfirmedAt: input.confirmedAt ?? connection.lastConfirmedAt,
          updatedAt: input.now ?? fixedNow
        };
        return connection;
      }
    ),
    purgeConnection: vi.fn(async () => {
      connection = null;
      return true;
    })
  } as unknown as IntegrationConnectionRepository;
  const confirmedResources: ConfirmedResourceInput[] = [];
  const resources = {
    confirmResources: vi.fn(
      async (_owner: string, _connection: string, input: ConfirmResourcesInput) => {
        if (
          !connection ||
          connection.providerSubjectId !== input.expectedProviderSubjectId ||
          connection.grantRevision !== input.expectedGrantRevision ||
          !discoveryClaim ||
          discoveryClaim.claimToken !== input.expectedDiscoveryClaimToken ||
          discoveryClaim.claimExpiresAt <= input.confirmedAt
        ) {
          throw new IntegrationConnectionError("conflict");
        }
        confirmedResources.splice(0, confirmedResources.length, ...input.resources);
        resourceRows = input.resources.map((resource) =>
          resourceProjectionFromInput(resource, input.expectedGrantRevision, input.confirmedAt)
        );
        omissionRows = (input.omissionScopes ?? []).map((scope, index) => {
          const parent = resourceRows.find(
            (resource) =>
              resource.resourceType === scope.parentIdentity.resourceType &&
              resource.immutableResourceId === scope.parentIdentity.immutableResourceId
          );
          if (!parent) throw new IntegrationConnectionError("conflict");
          return {
            id: `89999999-9999-4999-8999-9999999999${10 + index}`,
            ownerId,
            connectionId,
            provider: "azure_devops",
            parentResourceId: parent.resourceId,
            omittedResourceType: scope.omittedResourceType,
            confirmedGrantRevision: input.expectedGrantRevision,
            statusReason: scope.statusReason,
            lastConfirmedAt: input.confirmedAt,
            createdAt: input.confirmedAt,
            updatedAt: input.confirmedAt
          } as IntegrationResourceDiscoveryOmissionProjection;
        });
        discoveryClaim = null;
        connection = {
          ...connection,
          health: "healthy",
          state: null,
          statusReason: null,
          consecutiveFailures: 0,
          retryNotBefore: null,
          lastConfirmedAt: input.confirmedAt,
          updatedAt: input.confirmedAt,
          discoveryClaimToken: null,
          discoveryClaimExpiresAt: null
        };
        return {
          resources: resourceRows,
          createdResources: input.resources.length,
          createdObservations: input.resources.length,
          updatedObservations: 0
        };
      }
    ),
    listResources: vi.fn(async () => resourceRows),
    listResourceOmissions: vi.fn(async () => omissionRows),
    setResourceSelected: vi.fn()
  } as unknown as IntegrationResourceRepository;
  return {
    connections,
    resources,
    createOAuthTransaction,
    consumeOAuthTransaction,
    completeOAuthTransaction,
    finalizeOAuthConnection,
    confirmedResources,
    getConfirmedOmissions: () => omissionRows,
    patchConnection(changes: Partial<IntegrationConnectionProjection>) {
      if (!connection) throw new Error("Missing connection");
      connection = { ...connection, ...changes };
    }
  };
}

function deterministicUuid() {
  const values = [connectionId, transactionId];
  return () => values.shift() ?? transactionId;
}

function resourceProjection(
  resourceType: "organization" | "project" | "repository",
  selected = false
): IntegrationResourceObservationProjection {
  return {
    resourceId,
    resourceType,
    selected,
    version: 2,
    providerAvailable: true,
    lifecycleState: "available",
    confirmedGrantRevision: 1,
    health: "healthy",
    state: null,
    statusReason: null
  } as unknown as IntegrationResourceObservationProjection;
}

describe("Azure DevOps integration service", () => {
  it("creates a durable owner/session-bound Entra transaction and exact callback", async () => {
    const repositories = fakeRepositories();
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 7)
    });

    const result = await service.beginAuthorization({
      ownerId,
      sessionId,
      canWrite: true
    });
    const url = new URL(result.authorizationUrl);

    expect(url.origin).toBe("https://login.microsoftonline.com");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://app.uredan.example/api/integrations/azure-devops/callback"
    );
    expect(url.searchParams.get("scope")).toContain(
      "499b84ac-1321-427f-aa17-267ca6975798/.default"
    );
    expect(repositories.createOAuthTransaction).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        id: transactionId,
        provider: "azure_devops",
        mode: "connect",
        stateHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        sessionIdHash: expect.stringMatching(/^[a-f0-9]{64}$/)
      })
    );
    const persisted = repositories.createOAuthTransaction.mock.calls[0]?.[1];
    expect(JSON.stringify(persisted)).not.toContain(sessionId);
    expect(JSON.stringify(persisted)).not.toContain("verifier");
  });

  it("can force provider consent when a first connection returns a partial grant", async () => {
    const repositories = fakeRepositories();
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 7)
    });

    const result = await service.beginAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      forceConsent: true
    });
    const url = new URL(result.authorizationUrl);

    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(repositories.createOAuthTransaction).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        mode: "connect",
        authorizationIntent: "repair_permissions"
      })
    );
  });

  it("fails a new authorization closed when the bounded transaction window is full", async () => {
    const repositories = fakeRepositories();
    vi.mocked(repositories.connections.createOAuthTransaction).mockRejectedValueOnce(
      new IntegrationConnectionError("oauth_transaction_limit")
    );
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 7)
    });

    await expect(
      service.beginAuthorization({ ownerId, sessionId, canWrite: true })
    ).rejects.toMatchObject({ code: "unavailable" });
  });

  it("fails the callback closed when its owner leaves the rollout cohort", async () => {
    const repositories = fakeRepositories();
    const rolloutEnvironment = environment();
    Object.assign(rolloutEnvironment, { UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS: ownerId });
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: rolloutEnvironment,
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 7)
    });
    const result = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });
    Object.assign(rolloutEnvironment, {
      UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS: "c11df663-f531-4d6d-abd9-65d3301b5321"
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId,
        canWrite: true,
        state: new URL(result.authorizationUrl).searchParams.get("state")!,
        code: "authorization-code",
        error: null
      })
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(repositories.consumeOAuthTransaction).not.toHaveBeenCalled();
  });

  it("confirms identity, encrypted grant, and the bounded organization hierarchy", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    const exchangeAuthorizationCode = vi.fn(async () => grant());
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode,
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });
    const state = new URL(started.authorizationUrl).searchParams.get("state");
    expect(state).not.toBeNull();

    const outcome = await service.completeAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      state: state!,
      code: "authorization-code",
      error: null
    });

    expect(outcome).toEqual({ kind: "connected", accountId: connectionId });
    expect(repositories.finalizeOAuthConnection).toHaveBeenCalledWith(
      ownerId,
      transactionId,
      expect.objectContaining({
        id: connectionId,
        provider: "azure_devops",
        providerInstance:
          "https://login.microsoftonline.com/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/v2.0",
        grantedScopes: ["vso.profile", "vso.work", "vso.code"],
        accountLabel: "Alex Example",
        initialStatus: {
          health: "degraded",
          state: "syncing",
          statusReason: "resource_discovery_pending"
        }
      })
    );
    const confirmation = repositories.finalizeOAuthConnection.mock.calls[0]?.[2];
    expect(JSON.stringify(confirmation)).not.toContain("azure-access-token");
    const persistedGrant = JSON.parse(
      decryptWorkSourceSecret(
        confirmation!.secret,
        { ownerId, connectionId, purpose: "provider-token" },
        resolveAzureDevOpsIntegrationConfig(environment()).secrets!.credentialKeys
      )
    ) as { identity: Record<string, unknown> };
    expect(persistedGrant.identity).toEqual({
      issuer: "https://login.microsoftonline.com/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/v2.0",
      objectId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    });
    expect(persistedGrant.identity).not.toHaveProperty("tenantId");
    expect(persistedGrant.identity).not.toHaveProperty("subject");
    expect(persistedGrant.identity).not.toHaveProperty("displayName");
    expect(repositories.confirmedResources).toHaveLength(3);
    expect(
      repositories.confirmedResources.map((resource) => resource.identity.resourceType)
    ).toEqual(["organization", "project", "repository"]);
    expect(repositories.confirmedResources[1]?.parentIdentity?.immutableResourceId).toBe(
      organizationId
    );
    expect(repositories.confirmedResources[2]?.parentIdentity?.immutableResourceId).toBe(projectId);
    expect(provider.resolveResourceArea).toHaveBeenCalledWith({
      organizationId,
      resourceAreaId: azureDevOpsResourceAreaIds.git
    });
    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      accounts: [
        {
          id: connectionId,
          health: "healthy",
          state: null,
          statusReason: null
        }
      ]
    });
  });

  it("does not use a duplicate grant to rediscover or mark an existing connection healthy", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    const identifiers = [
      connectionId,
      transactionId,
      "21111111-1111-4111-8111-111111111111",
      "31111111-1111-4111-8111-111111111111"
    ];
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: () => identifiers.shift() ?? transactionId,
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => grant()),
      createReadProvider: () => provider
    });
    const first = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });
    await service.completeAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      state: new URL(first.authorizationUrl).searchParams.get("state")!,
      code: "authorization-code",
      error: null
    });
    repositories.confirmedResources.splice(0);
    vi.mocked(repositories.connections.updateConnectionHealth).mockClear();
    repositories.finalizeOAuthConnection.mockResolvedValueOnce({
      id: "31111111-1111-4111-8111-111111111111",
      ownerId,
      provider: "azure_devops",
      stateHash: "0".repeat(64),
      sessionIdHash: "1".repeat(64),
      sessionIdKeyVersion: identityKeyVersion,
      mode: "connect",
      authorizationIntent: "connect",
      expectedConnectionId: null,
      expectedProviderSubjectId: null,
      expectedGrantRevision: null,
      payloadCiphertext: "A".repeat(32),
      payloadNonce: "B".repeat(16),
      payloadAuthTag: "C".repeat(22),
      payloadKeyVersion: credentialKeyVersion,
      expiresAt: new Date(fixedNow.getTime() + 60_000),
      consumedAt: fixedNow,
      outcome: "already_connected",
      resultingConnectionId: connectionId,
      createdAt: fixedNow,
      updatedAt: fixedNow
    });
    const duplicate = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId,
        canWrite: true,
        state: new URL(duplicate.authorizationUrl).searchParams.get("state")!,
        code: "authorization-code",
        error: null
      })
    ).resolves.toEqual({ kind: "already_connected", accountId: connectionId });
    expect(repositories.confirmedResources).toEqual([]);
    expect(repositories.connections.updateConnectionHealth).not.toHaveBeenCalled();
  });

  it("uses the validated Azure profile label instead of an unsafe Entra display name", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    const entraGrant = grant();
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => ({
        ...entraGrant,
        identity: { ...entraGrant.identity, displayName: "<Alex\u202e>" }
      })),
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });

    await service.completeAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      state: new URL(started.authorizationUrl).searchParams.get("state")!,
      code: "authorization-code",
      error: null
    });

    expect(repositories.finalizeOAuthConnection).toHaveBeenCalledWith(
      ownerId,
      transactionId,
      expect.objectContaining({ accountLabel: "Alex Example" })
    );
    const confirmation = repositories.finalizeOAuthConnection.mock.calls[0]?.[2];
    const persisted = JSON.parse(
      decryptWorkSourceSecret(
        confirmation!.secret,
        { ownerId, connectionId, purpose: "provider-token" },
        resolveAzureDevOpsIntegrationConfig(environment()).secrets!.credentialKeys
      )
    ) as { accountLabel: string };
    expect(persisted.accountLabel).toBe("Alex Example");
  });

  it("persists reconnect recovery when Azure returns a different semantic profile", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    vi.mocked(provider.getProfile)
      .mockResolvedValueOnce(await readResult({ id: profileId, displayName: "Alex Example" }))
      .mockResolvedValueOnce(
        await readResult({
          id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          displayName: "Different profile"
        })
      );
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => grant()),
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId,
        canWrite: true,
        state: new URL(started.authorizationUrl).searchParams.get("state")!,
        code: "authorization-code",
        error: null
      })
    ).resolves.toEqual({ kind: "connected", accountId: connectionId });

    expect(repositories.connections.completeConnectionDiscoveryClaim).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({
        health: "reauthorization_required",
        state: "permission_required",
        statusReason: "identity_mismatch"
      })
    );
    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      accounts: [
        {
          health: "reauthorization_required",
          state: "permission_required",
          statusReason: "identity_mismatch"
        }
      ]
    });
  });

  it("bounds project pagination before another provider request or resource accumulation", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    vi.mocked(provider.listProjectsPage).mockImplementation(async () => {
      const page = vi.mocked(provider.listProjectsPage).mock.calls.length;
      return readResult({
        projects: [
          {
            id: `77777777-7777-4777-8777-${String(page).padStart(12, "0")}`,
            label: `Project ${page}`,
            state: "wellFormed" as const,
            selectable: true
          }
        ],
        continuationToken: page,
        complete: false
      });
    });
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => grant()),
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });

    await service.completeAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      state: new URL(started.authorizationUrl).searchParams.get("state")!,
      code: "authorization-code",
      error: null
    });

    expect(provider.listProjectsPage).toHaveBeenCalledTimes(10);
    expect(repositories.resources.confirmResources).not.toHaveBeenCalled();
    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      accounts: [
        {
          health: "degraded",
          state: "needs_attention",
          statusReason: "resource_discovery_failed"
        }
      ]
    });
  });

  it("persists degraded discovery health and discards a stale retry timestamp", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    vi.mocked(provider.listAccounts).mockRejectedValue(
      new AzureDevOpsReadProviderError(
        "rate_limited",
        "accounts_list",
        new Date("2026-08-29T23:59:00.000Z")
      )
    );
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => grant()),
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId,
        canWrite: true,
        state: new URL(started.authorizationUrl).searchParams.get("state")!,
        code: "authorization-code",
        error: null
      })
    ).resolves.toEqual({ kind: "connected", accountId: connectionId });
    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      accounts: [
        {
          id: connectionId,
          health: "degraded",
          state: "needs_attention",
          statusReason: "rate_limited"
        }
      ]
    });
    expect(repositories.connections.completeConnectionDiscoveryClaim).toHaveBeenLastCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({ retryNotBefore: null })
    );
  });

  it("stops a serialized discovery at a future provider retry hint", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    const accountsResult = await readResult([
      { id: organizationId, label: "Example org", status: "enabled" as const, selectable: true }
    ]);
    const retryAt = new Date("2026-08-30T00:02:00.000Z");
    vi.mocked(provider.listAccounts).mockResolvedValue({
      ...accountsResult,
      nextRequestNotBefore: retryAt
    });
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => grant()),
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });

    await service.completeAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      state: new URL(started.authorizationUrl).searchParams.get("state")!,
      code: "authorization-code",
      error: null
    });

    expect(provider.resolveResourceArea).not.toHaveBeenCalled();
    expect(repositories.connections.completeConnectionDiscoveryClaim).toHaveBeenLastCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({
        health: "degraded",
        state: "stale",
        statusReason: "rate_limited",
        retryNotBefore: retryAt
      })
    );
  });

  it("does not call Azure again before a persisted retry deadline", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => grant()),
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });
    await service.completeAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      state: new URL(started.authorizationUrl).searchParams.get("state")!,
      code: "authorization-code",
      error: null
    });
    const retryAt = new Date(fixedNow.getTime() + 120_000);
    await repositories.connections.updateConnectionHealth(ownerId, connectionId, {
      expectedGrantRevision: 1,
      health: "degraded",
      state: "stale",
      statusReason: "rate_limited",
      consecutiveFailures: 1,
      retryNotBefore: retryAt,
      now: fixedNow
    });
    vi.mocked(provider.getProfile).mockClear();

    await expect(service.refresh(ownerId, connectionId)).rejects.toMatchObject({
      code: "rate_limited",
      retryAt
    });
    expect(provider.getProfile).not.toHaveBeenCalled();
  });

  it("serializes refresh and coalesces a concurrent follower before provider work", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    const refreshNow = new Date("2026-08-30T00:59:30.000Z");
    const refreshAccessToken = vi.fn(async () => ({
      accessToken: `refreshed-access-token-${refreshAccessToken.mock.calls.length}`,
      refreshToken: `refreshed-refresh-token-${refreshAccessToken.mock.calls.length}`,
      expiresAt: new Date(refreshNow.getTime() + 60 * 60_000),
      grantedPermissions: ["vso.profile", "vso.work", "vso.code"] as const
    }));
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => refreshNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => grant()),
      refreshAccessToken,
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });
    await service.completeAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      state: new URL(started.authorizationUrl).searchParams.get("state")!,
      code: "authorization-code",
      error: null
    });
    vi.mocked(provider.getProfile).mockClear();
    vi.mocked(provider.listAccounts).mockClear();
    vi.mocked(provider.resolveResourceArea).mockClear();
    vi.mocked(provider.listProjectsPage).mockClear();
    vi.mocked(provider.listRepositories).mockClear();
    vi.mocked(repositories.resources.confirmResources).mockClear();

    const results = await Promise.allSettled([
      service.refresh(ownerId, connectionId),
      service.refresh(ownerId, connectionId)
    ]);

    expect(refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(results).toEqual(
      expect.arrayContaining([
        { status: "fulfilled", value: { refreshed: true, coalesced: false } },
        { status: "fulfilled", value: { refreshed: false, coalesced: true } }
      ])
    );
    expect(provider.getProfile).toHaveBeenCalledTimes(1);
    expect(provider.listAccounts).toHaveBeenCalledTimes(1);
    expect(provider.listProjectsPage).toHaveBeenCalledTimes(1);
    expect(provider.listRepositories).toHaveBeenCalledTimes(1);
    expect(repositories.resources.confirmResources).toHaveBeenCalledTimes(1);
    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      accounts: [{ health: "healthy", state: null }]
    });
  });

  it("records post-refresh discovery failure against the refreshed grant revision", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    const refreshNow = new Date("2026-08-30T00:59:30.000Z");
    const retryAt = new Date(refreshNow.getTime() + 120_000);
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => refreshNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => grant()),
      refreshAccessToken: vi.fn(async () => ({
        accessToken: "refreshed-access-token",
        refreshToken: "refreshed-refresh-token",
        expiresAt: new Date(refreshNow.getTime() + 60 * 60_000),
        grantedPermissions: ["vso.profile", "vso.work", "vso.code"] as const
      })),
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });
    await service.completeAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      state: new URL(started.authorizationUrl).searchParams.get("state")!,
      code: "authorization-code",
      error: null
    });
    vi.mocked(repositories.connections.completeConnectionDiscoveryClaim).mockClear();
    vi.mocked(provider.getProfile).mockRejectedValueOnce(
      new AzureDevOpsReadProviderError("rate_limited", "profile_get", retryAt)
    );

    await expect(service.refresh(ownerId, connectionId)).rejects.toMatchObject({
      code: "rate_limited",
      retryAt
    });
    expect(repositories.connections.completeConnectionDiscoveryClaim).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({
        expectedGrantRevision: 2,
        health: "degraded",
        state: "stale",
        statusReason: "rate_limited",
        retryNotBefore: retryAt
      })
    );
    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      accounts: [{ health: "degraded", state: "stale", statusReason: "rate_limited" }]
    });
  });

  it("keeps connection health usable when one organization loses permission", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    vi.mocked(provider.listAccounts).mockResolvedValue(
      await readResult([
        { id: organizationId, label: "Unavailable org", status: "enabled", selectable: true },
        {
          id: otherOrganizationId,
          label: "Available org",
          status: "enabled",
          selectable: true
        }
      ])
    );
    vi.mocked(provider.resolveResourceArea).mockImplementation(
      ({ organizationId: requested, resourceAreaId }) => {
        if (requested === organizationId) {
          return Promise.reject(
            new AzureDevOpsReadProviderError("permission_required", "resource_area_get")
          );
        }
        return readResult({
          organizationId: requested,
          resourceAreaId,
          serviceBase: `https://dev.azure.com/example/${resourceAreaId}/`
        });
      }
    );
    const boardsEnvironment = environment();
    Object.assign(boardsEnvironment, { UREDAN_AZURE_DEVOPS_REPOS_ENABLED: "false" });
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: boardsEnvironment,
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => grant()),
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });

    await service.completeAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      state: new URL(started.authorizationUrl).searchParams.get("state")!,
      code: "authorization-code",
      error: null
    });

    expect(
      repositories.confirmedResources.find(
        (resource) => resource.identity.immutableResourceId === organizationId
      )
    ).toMatchObject({ providerAvailable: false, statusReason: "permission_required" });
    expect(
      repositories.confirmedResources.find(
        (resource) => resource.identity.immutableResourceId === otherOrganizationId
      )
    ).toMatchObject({ providerAvailable: true });
    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      accounts: [{ health: "healthy", state: null }]
    });
  });

  it("projects first-connect Repos permission recovery without disabling Boards and clears it", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    let currentNow = fixedNow;
    vi.mocked(provider.resolveResourceArea).mockImplementation(
      ({ organizationId: requested, resourceAreaId }) => {
        if (resourceAreaId === azureDevOpsResourceAreaIds.git) {
          return Promise.reject(
            new AzureDevOpsReadProviderError("permission_required", "resource_area_get")
          );
        }
        return readResult({
          organizationId: requested,
          resourceAreaId,
          serviceBase: `https://dev.azure.com/example/${resourceAreaId}/`
        });
      }
    );
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => currentNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => grant()),
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });

    await service.completeAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      state: new URL(started.authorizationUrl).searchParams.get("state")!,
      code: "authorization-code",
      error: null
    });

    expect(repositories.resources.confirmResources).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({
        omissionScopes: expect.arrayContaining([
          expect.objectContaining({
            omittedResourceType: "repository",
            parentIdentity: expect.objectContaining({
              resourceType: "organization",
              immutableResourceId: organizationId
            }),
            statusReason: "permission_required"
          }),
          expect.objectContaining({
            omittedResourceType: "repository",
            parentIdentity: expect.objectContaining({
              resourceType: "project",
              immutableResourceId: projectId
            }),
            statusReason: "permission_required"
          })
        ])
      })
    );
    expect(repositories.confirmedResources.map(({ identity }) => identity.resourceType)).toEqual([
      "organization",
      "project"
    ]);
    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      boardsEnabled: true,
      reposEnabled: true,
      accounts: [
        {
          health: "healthy",
          state: null,
          omissions: expect.arrayContaining([
            expect.objectContaining({
              parentId: organizationResourceId,
              type: "repository",
              statusReason: "permission_required"
            }),
            expect.objectContaining({
              parentId: projectResourceId,
              type: "repository",
              statusReason: "permission_required"
            })
          ]),
          resources: expect.arrayContaining([
            expect.objectContaining({
              id: projectResourceId,
              type: "project",
              available: true,
              boardsAvailable: true,
              reposAvailable: false
            })
          ])
        }
      ]
    });

    vi.mocked(provider.resolveResourceArea).mockImplementation(
      ({ organizationId: requested, resourceAreaId }) =>
        readResult({
          organizationId: requested,
          resourceAreaId,
          serviceBase: `https://dev.azure.com/example/${resourceAreaId}/`
        })
    );
    currentNow = new Date(fixedNow.getTime() + 5 * 60_000);

    await expect(service.refresh(ownerId, connectionId)).resolves.toEqual({
      refreshed: true,
      coalesced: false
    });
    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      accounts: [
        {
          health: "healthy",
          omissions: [],
          resources: expect.arrayContaining([
            expect.objectContaining({
              id: projectResourceId,
              available: true,
              boardsAvailable: true,
              reposAvailable: true
            }),
            expect.objectContaining({
              id: repositoryResourceId,
              type: "repository",
              available: true,
              reposAvailable: true
            })
          ])
        }
      ]
    });
  });

  it("keeps a Repos-only hierarchy unavailable while its permission is missing", async () => {
    const repositories = fakeRepositories();
    const provider = readProvider();
    vi.mocked(provider.resolveResourceArea).mockImplementation(
      ({ organizationId: requested, resourceAreaId }) => {
        if (resourceAreaId === azureDevOpsResourceAreaIds.git) {
          return Promise.reject(
            new AzureDevOpsReadProviderError("permission_required", "resource_area_get")
          );
        }
        return readResult({
          organizationId: requested,
          resourceAreaId,
          serviceBase: `https://dev.azure.com/example/${resourceAreaId}/`
        });
      }
    );
    const reposOnlyEnvironment = environment();
    Object.assign(reposOnlyEnvironment, { UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "false" });
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: reposOnlyEnvironment,
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => grant()),
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });
    await service.completeAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      state: new URL(started.authorizationUrl).searchParams.get("state")!,
      code: "authorization-code",
      error: null
    });

    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      boardsEnabled: false,
      reposEnabled: true,
      accounts: [
        {
          health: "healthy",
          resources: expect.arrayContaining([
            expect.objectContaining({
              id: projectResourceId,
              available: false,
              boardsAvailable: true,
              reposAvailable: false
            })
          ])
        }
      ]
    });
  });

  it("enforces direction gates while preserving the Repos-only parent hierarchy", async () => {
    const repositories = fakeRepositories(connectionProjection());
    vi.mocked(repositories.resources.listResources).mockResolvedValue([
      resourceProjection("repository")
    ]);
    vi.mocked(repositories.resources.setResourceSelected).mockResolvedValue(
      resourceProjection("repository", true)
    );
    const boardsOnlyEnvironment = environment();
    Object.assign(boardsOnlyEnvironment, { UREDAN_AZURE_DEVOPS_REPOS_ENABLED: "false" });
    const boardsOnly = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: boardsOnlyEnvironment,
      now: () => fixedNow
    });

    await expect(
      boardsOnly.setResourceSelection(ownerId, connectionId, resourceId, {
        selected: true,
        expectedVersion: 2
      })
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(repositories.resources.setResourceSelected).not.toHaveBeenCalled();

    const reposOnlyEnvironment = environment();
    Object.assign(reposOnlyEnvironment, { UREDAN_AZURE_DEVOPS_BOARDS_ENABLED: "false" });
    vi.mocked(repositories.resources.listResources).mockResolvedValue([
      resourceProjection("project")
    ]);
    vi.mocked(repositories.resources.setResourceSelected).mockResolvedValue(
      resourceProjection("project", true)
    );
    const reposOnly = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: reposOnlyEnvironment,
      now: () => fixedNow
    });

    await expect(
      reposOnly.setResourceSelection(ownerId, connectionId, resourceId, {
        selected: true,
        expectedVersion: 2
      })
    ).resolves.toEqual({ selected: true, version: 2 });
    expect(repositories.resources.setResourceSelected).toHaveBeenLastCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({ enabledDirections: ["repos"] })
    );
  });

  it("blocks new selection on an unusable connection while preserving deselection cleanup", async () => {
    const repositories = fakeRepositories(
      connectionProjection({
        health: "reauthorization_required",
        state: "permission_required",
        statusReason: "permission_required"
      })
    );
    vi.mocked(repositories.resources.listResources).mockResolvedValue([
      resourceProjection("organization", true)
    ]);
    vi.mocked(repositories.resources.setResourceSelected).mockResolvedValue(
      resourceProjection("organization", false)
    );
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow
    });

    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      accounts: [
        {
          resources: [{ available: false, statusReason: null }]
        }
      ]
    });
    await expect(
      service.setResourceSelection(ownerId, connectionId, resourceId, {
        selected: true,
        expectedVersion: 2
      })
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(repositories.resources.setResourceSelected).not.toHaveBeenCalled();

    await expect(
      service.setResourceSelection(ownerId, connectionId, resourceId, {
        selected: false,
        expectedVersion: 2
      })
    ).resolves.toEqual({ selected: false, version: 2 });
    expect(repositories.resources.setResourceSelected).toHaveBeenLastCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({ enabledDirections: ["boards", "repos"], selected: false })
    );
  });

  it("records an unsupported work-or-school account outcome without a connection", async () => {
    const repositories = fakeRepositories();
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 5),
      exchangeAuthorizationCode: vi.fn(async () => {
        throw new AzureDevOpsEntraProviderError("unsupported_account", "Unsupported account.");
      })
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });
    const state = new URL(started.authorizationUrl).searchParams.get("state")!;

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId,
        canWrite: true,
        state,
        code: "authorization-code",
        error: null
      })
    ).resolves.toEqual({ kind: "unsupported_account", accountId: null });
    expect(repositories.completeOAuthTransaction).toHaveBeenCalledWith(
      ownerId,
      transactionId,
      "unsupported_account",
      fixedNow
    );
    expect(repositories.finalizeOAuthConnection).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid_grant", "error"],
    ["consent_required", "permission_required"]
  ] as const)(
    "classifies an invalid authorization grant with %s reason as %s",
    async (failureReason, expectedOutcome) => {
      const repositories = fakeRepositories();
      const service = createAzureDevOpsIntegrationService({
        ...repositories,
        environment: environment(),
        now: () => fixedNow,
        randomUuid: deterministicUuid(),
        randomBytes: (size) => Buffer.alloc(size, 5),
        exchangeAuthorizationCode: vi.fn(async () => {
          throw new AzureDevOpsEntraProviderError(
            "invalid_grant",
            "Microsoft Entra rejected the authorization grant.",
            failureReason
          );
        })
      });
      const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });

      await expect(
        service.completeAuthorization({
          ownerId,
          sessionId,
          canWrite: true,
          state: new URL(started.authorizationUrl).searchParams.get("state")!,
          code: "authorization-code",
          error: null
        })
      ).resolves.toEqual({ kind: expectedOutcome, accountId: null });
      expect(repositories.completeOAuthTransaction).toHaveBeenCalledWith(
        ownerId,
        transactionId,
        expectedOutcome,
        fixedNow
      );
      expect(repositories.finalizeOAuthConnection).not.toHaveBeenCalled();
    }
  );

  it("terminalizes a consumed callback before provider exchange when access becomes read-only", async () => {
    const repositories = fakeRepositories();
    const exchangeAuthorizationCode = vi.fn(async () => grant());
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 4),
      exchangeAuthorizationCode
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId,
        canWrite: false,
        state: new URL(started.authorizationUrl).searchParams.get("state")!,
        code: "authorization-code",
        error: null
      })
    ).resolves.toEqual({ kind: "error", accountId: null });

    expect(repositories.consumeOAuthTransaction).toHaveBeenCalledOnce();
    expect(repositories.completeOAuthTransaction).toHaveBeenCalledWith(
      ownerId,
      transactionId,
      "error",
      fixedNow
    );
    expect(exchangeAuthorizationCode).not.toHaveBeenCalled();
    expect(repositories.finalizeOAuthConnection).not.toHaveBeenCalled();
  });

  it("refuses authorization while read-only and keeps disconnect cleanup provider-independent", async () => {
    const repositories = fakeRepositories();
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      environment: environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 4)
    });
    await expect(
      service.beginAuthorization({ ownerId, sessionId, canWrite: false })
    ).rejects.toMatchObject({ code: "read_only" });

    await service.beginAuthorization({ ownerId, sessionId, canWrite: true });
    // A connection is created by the callback in production. The repository
    // fake deliberately still has none, proving a missing target is not
    // reported as successfully disconnected.
    await expect(service.disconnect(ownerId, connectionId)).rejects.toMatchObject({
      code: "not_found"
    });
  });

  it("uses content-free, deterministic digests for resource identity", () => {
    const digest = createHash("sha256")
      .update(
        JSON.stringify([
          "uredan-source-identity-v1",
          ownerId,
          "azure_devops",
          organizationId,
          "organization",
          organizationId
        ])
      )
      .digest("hex");
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(digest).not.toContain("Example org");
  });
});

describe("Azure DevOps scheduled work sync", () => {
  function workItemFixture(number: number) {
    return {
      identity: {
        provider: "azure_devops",
        providerInstanceId: organizationId,
        resourceType: "work_item",
        immutableResourceId: String(number)
      },
      itemKind: "work_item",
      sourceNumber: number,
      title: `Work item ${number}`,
      providerTypeLabel: "Task",
      providerState: { label: "Active", category: "in_progress" },
      lifecycleState: "open",
      relationship: "assigned",
      containers: [
        { kind: "organization", immutableId: organizationId, label: "Example org" },
        { kind: "project", immutableId: projectId, label: "Planner" }
      ],
      externalUrl: `https://dev.azure.com/example/Planner/_workitems/edit/${number}`,
      revision: "rev:2",
      projectionDigest: `sha256:${"c".repeat(64)}`,
      providerCreatedAt: null,
      providerUpdatedAt: "2026-08-29T10:00:00.000Z",
      providerClosedAt: null,
      lastConfirmedAt: fixedNow.toISOString(),
      stale: false,
      availableForCapture: true
    };
  }

  async function connectedService(
    options: { environment?: AzureDevOpsIntegrationEnvironment } = {}
  ) {
    const repositories = fakeRepositories();
    const provider = {
      ...readProvider(),
      listWorkItemTypes: vi.fn(() => readResult([{ name: "Task", referenceName: "Task" }])),
      listWorkItemStates: vi.fn(() =>
        readResult([{ name: "Active", category: "InProgress" as const }])
      ),
      queryActiveWorkItemIds: vi.fn(() => readResult([7])),
      readWorkItemsBatch: vi.fn(() => readResult([workItemFixture(7)])),
      listPullRequestsPage: vi.fn(() => readResult({ items: [], nextSkip: null, complete: true }))
    } as unknown as AzureDevOpsReadPortV1;
    const items = { replaceItems: vi.fn(async () => ({}) as never) };
    const work = {
      collectionConfirmations: vi.fn(async () => new Map<string, Date>()),
      recordSyncOutcome: vi.fn(async () => {}),
      syncState: vi.fn(async (): Promise<{ consecutiveFailures: number } | null> => null)
    };
    const service = createAzureDevOpsIntegrationService({
      ...repositories,
      items,
      work,
      random: () => 0.5,
      environment: options.environment ?? environment(),
      now: () => fixedNow,
      randomUuid: deterministicUuid(),
      randomBytes: (size) => Buffer.alloc(size, 9),
      exchangeAuthorizationCode: vi.fn(async () => grant()),
      createReadProvider: () => provider
    });
    const started = await service.beginAuthorization({ ownerId, sessionId, canWrite: true });
    await service.completeAuthorization({
      ownerId,
      sessionId,
      canWrite: true,
      state: new URL(started.authorizationUrl).searchParams.get("state")!,
      code: "authorization-code",
      error: null
    });
    const discovered = await repositories.resources.listResources(ownerId, connectionId);
    vi.mocked(repositories.resources.listResources).mockResolvedValue(
      discovered.map((resource) => ({ ...resource, selected: true }))
    );
    vi.mocked(provider.getProfile).mockClear();
    return { repositories, provider, items, work, service };
  }

  type ReplaceCall = [
    string,
    string,
    {
      itemKind: string;
      items: Array<{ identity: { sourceIdentityDigest: string }; providerUpdatedAt: Date | null }>;
    }
  ];

  it("replaces selected Boards and Repos scopes under exact fences and releases the lease", async () => {
    const { repositories, provider, items, work, service } = await connectedService();
    await expect(service.syncWork(ownerId, connectionId)).resolves.toEqual({
      accountId: connectionId,
      status: "confirmed",
      items: 1
    });
    expect(provider.getProfile).toHaveBeenCalledTimes(1);
    expect(items.replaceItems).toHaveBeenCalledTimes(2);
    const calls = items.replaceItems.mock.calls as unknown as ReplaceCall[];
    const boards = calls.find(([, , input]) => input.itemKind === "work_item")![2];
    expect(boards).toMatchObject({
      expectedProviderSubjectId: subjectId,
      expectedGrantRevision: 1,
      expectedScopeObservationVersions: { scope: 1, parent: 1, root: null },
      scope: {
        providerInstanceId: organizationId,
        resourceType: "project",
        immutableResourceId: projectId
      },
      confirmedAt: fixedNow
    });
    expect(boards.items[0]!.identity.sourceIdentityDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(boards.items[0]!.providerUpdatedAt).toEqual(new Date("2026-08-29T10:00:00.000Z"));
    const repos = calls.find(([, , input]) => input.itemKind === "pull_request")![2];
    expect(repos).toMatchObject({
      expectedScopeObservationVersions: { scope: 1, parent: 1, root: 1 },
      scope: { resourceType: "repository", immutableResourceId: repositoryId },
      items: []
    });
    expect(work.recordSyncOutcome).toHaveBeenCalledWith(ownerId, connectionId, {
      expectedGrantRevision: 1,
      outcome: "confirmed",
      statusReason: null,
      failedScopes: 0,
      consecutiveFailures: 0,
      nextSyncAt: fixedNow,
      attemptedAt: fixedNow
    });
    expect(repositories.connections.releaseConnectionDiscoveryClaim).toHaveBeenCalled();
    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      accounts: [{ health: "healthy", state: null }]
    });
  });

  it("honors the Repos kill switch without stopping Boards", async () => {
    const reposOff = environment();
    Object.assign(reposOff, { UREDAN_AZURE_DEVOPS_REPOS_ENABLED: "false" });
    const { provider, items, service } = await connectedService({ environment: reposOff });
    await expect(service.syncWork(ownerId, connectionId)).resolves.toMatchObject({
      status: "confirmed"
    });
    expect(items.replaceItems).toHaveBeenCalledTimes(1);
    expect(provider.listPullRequestsPage).not.toHaveBeenCalled();
  });

  it("keeps a permission-lost scope source-scoped and backs off without degrading Settings", async () => {
    const { provider, items, work, service } = await connectedService();
    vi.mocked(provider.listPullRequestsPage).mockRejectedValue(
      new AzureDevOpsReadProviderError("permission_required", "pull_requests_list")
    );
    await expect(service.syncWork(ownerId, connectionId)).resolves.toMatchObject({
      status: "partial",
      items: 1
    });
    expect(items.replaceItems).toHaveBeenCalledTimes(1);
    expect(work.recordSyncOutcome).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({
        outcome: "partial",
        statusReason: "permission_required",
        failedScopes: 1,
        consecutiveFailures: 1,
        nextSyncAt: new Date(fixedNow.getTime() + 5 * 60_000)
      })
    );
    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      accounts: [{ health: "healthy", state: null }]
    });
  });

  it("persists the provider retry deadline for every later request from the connection", async () => {
    const { repositories, provider, work, service } = await connectedService();
    const retryAt = new Date(fixedNow.getTime() + 2 * 60 * 60_000);
    vi.mocked(provider.queryActiveWorkItemIds).mockRejectedValue(
      new AzureDevOpsReadProviderError("rate_limited", "wiql_query", retryAt)
    );
    await expect(service.syncWork(ownerId, connectionId)).resolves.toMatchObject({
      status: "deferred",
      items: 0
    });
    expect(repositories.connections.completeConnectionDiscoveryClaim).toHaveBeenLastCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({ health: "healthy", state: null, retryNotBefore: retryAt })
    );
    expect(work.recordSyncOutcome).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({ outcome: "deferred", nextSyncAt: retryAt })
    );
    vi.mocked(provider.getProfile).mockClear();
    await expect(service.syncWork(ownerId, connectionId)).resolves.toMatchObject({
      status: "deferred"
    });
    expect(provider.getProfile).not.toHaveBeenCalled();
    await expect(service.refresh(ownerId, connectionId)).rejects.toMatchObject({
      code: "rate_limited"
    });
  });

  it("requires reconnection after token rejection or a different Azure profile", async () => {
    for (const fail of [
      (provider: AzureDevOpsReadPortV1) =>
        vi
          .mocked(provider.listWorkItemTypes)
          .mockRejectedValue(
            new AzureDevOpsReadProviderError("reconnect_required", "work_item_types_list")
          ),
      (provider: AzureDevOpsReadPortV1) =>
        vi
          .mocked(provider.getProfile)
          .mockReturnValue(
            readResult({ id: "99999999-9999-4999-8999-999999999990", displayName: "Other" })
          )
    ]) {
      const { provider, items, service } = await connectedService();
      fail(provider);
      await expect(service.syncWork(ownerId, connectionId)).resolves.toMatchObject({
        status: "failed"
      });
      expect(items.replaceItems).not.toHaveBeenCalled();
      await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
        accounts: [{ health: "reauthorization_required", state: "permission_required" }]
      });
    }
  });

  it("coalesces behind an active Settings refresh and skips owners outside the rollout", async () => {
    const { repositories, provider, service } = await connectedService();
    await repositories.connections.claimConnectionDiscovery(ownerId, connectionId, {
      expectedGrantRevision: 1,
      now: fixedNow
    });
    await expect(service.syncWork(ownerId, connectionId)).resolves.toMatchObject({
      status: "coalesced"
    });
    expect(provider.getProfile).not.toHaveBeenCalled();

    const outside = environment();
    Object.assign(outside, {
      UREDAN_AZURE_DEVOPS_ROLLOUT_OWNER_IDS: "99999999-9999-4999-8999-999999999990"
    });
    const excluded = await connectedService();
    const gated = createAzureDevOpsIntegrationService({
      ...excluded.repositories,
      items: excluded.items,
      work: excluded.work,
      environment: outside,
      now: () => fixedNow,
      createReadProvider: () => excluded.provider
    });
    await expect(gated.syncWork(ownerId, connectionId)).resolves.toMatchObject({
      status: "deferred"
    });
    expect(excluded.provider.getProfile).not.toHaveBeenCalled();
  });
});
