import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

import {
  azureDevOpsResourceAreaIds,
  createIntegrationSourceIdentityDigestV1,
  type AzureDevOpsReadOperationId,
  type AzureDevOpsReadPortV1
} from "@uredan/application";
import {
  createAzureDevOpsWorkRepository,
  createIntegrationConnectionRepository,
  createIntegrationItemRepository,
  createIntegrationResourceRepository,
  IntegrationConnectionError,
  IntegrationResourceError,
  type IntegrationConnectionProjection,
  type IntegrationConnectionDiscoveryClaim,
  type AzureDevOpsWorkRepository,
  type IntegrationConnectionRepository,
  type IntegrationItemRepository,
  type IntegrationResourceRepository,
  type IntegrationResourceDiscoveryOmissionProjection,
  type IntegrationResourceObservationProjection,
  type IntegrationSecretEnvelope,
  type AzureDevOpsResourceOmissionScope
} from "@uredan/db";
import { z } from "zod";

import {
  buildAzureDevOpsEntraAuthorizationUrl,
  exchangeAzureDevOpsEntraAuthorizationCode,
  refreshAzureDevOpsEntraAccessToken,
  AzureDevOpsEntraProviderError,
  type AzureDevOpsEntraTokenGrant
} from "./azure-devops-entra-provider";
import {
  resolveAzureDevOpsIntegrationConfig,
  resolveAzureDevOpsRolloutState,
  type AzureDevOpsIntegrationConfig,
  type AzureDevOpsIntegrationEnvironment
} from "./azure-devops-integration-config";
import {
  createAzureDevOpsReadProvider,
  AzureDevOpsReadProviderError
} from "./azure-devops-read-provider";
import {
  synchronizeAzureDevOpsScopes,
  type AzureDevOpsSyncReadPort,
  type AzureDevOpsSyncScope
} from "./azure-devops-work-sync";
import { annotateRouteTelemetry } from "./route-telemetry";
import {
  decryptWorkSourceSecret,
  encryptWorkSourceSecret,
  workSourceScopedIdentityHashes,
  type WorkSourceProviderIdentityHash,
  type WorkSourceSecretEnvelope
} from "./work-source-secret-envelope";

const OAUTH_TTL_MILLISECONDS = 15 * 60_000;
const ACCESS_TOKEN_REFRESH_WINDOW_MILLISECONDS = 60_000;
const MAXIMUM_RESOURCES_PER_CONNECTION = 500;
const MAXIMUM_PROJECT_PAGES_PER_ORGANIZATION = 10;
const WORK_SYNC_LEASE_MILLISECONDS = 5 * 60_000;
const WORK_SYNC_BASE_BACKOFF_MILLISECONDS = 5 * 60_000;
const WORK_SYNC_MAXIMUM_BACKOFF_MILLISECONDS = 60 * 60_000;

const oauthPayloadSchema = z
  .object({
    connectionId: z.uuid(),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
    verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/)
  })
  .strict();
const storedIdentitySchema = z
  .object({
    issuer: z.string().url().max(512),
    objectId: z.uuid()
  })
  .strict();
const storedGrantSchema = z
  .object({
    accessToken: z
      .string()
      .min(1)
      .max(32_768)
      .refine((value) => !/\s/.test(value)),
    refreshToken: z
      .string()
      .min(1)
      .max(32_768)
      .refine((value) => !/\s/.test(value)),
    expiresAt: z.iso.datetime({ offset: true }),
    grantedPermissions: z.array(z.enum(["vso.profile", "vso.work", "vso.code"])).length(3),
    identity: storedIdentitySchema,
    profileId: z.uuid(),
    accountLabel: z.string().trim().min(1).max(100)
  })
  .strict();
const resourceSelectionSchema = z
  .object({ expectedVersion: z.number().int().min(1), selected: z.boolean() })
  .strict();

type AzureDevOpsSettingsReadPort = Pick<
  AzureDevOpsReadPortV1,
  "getProfile" | "listAccounts" | "resolveResourceArea" | "listProjectsPage" | "listRepositories"
> &
  Partial<AzureDevOpsSyncReadPort>;

type StoredGrant = z.output<typeof storedGrantSchema>;

export type AzureDevOpsAccountsState = Readonly<{
  enabled: boolean;
  available: boolean;
  readOnly: boolean;
  boardsEnabled: boolean;
  reposEnabled: boolean;
  accounts: Array<{
    id: string;
    provider: "azure_devops";
    label: string;
    health: IntegrationConnectionProjection["health"];
    state: IntegrationConnectionProjection["state"];
    statusReason: string | null;
    lastConfirmedAt: string | null;
    omissions: Array<{
      parentId: string;
      type: "repository";
      statusReason: "permission_required" | "provider_unavailable";
      lastConfirmedAt: string;
    }>;
    resources: Array<{
      id: string;
      parentId: string | null;
      type: "organization" | "project" | "repository";
      label: string;
      selected: boolean;
      available: boolean;
      boardsAvailable: boolean;
      reposAvailable: boolean;
      health: "healthy" | "degraded" | "reauthorization_required" | "revoked";
      state:
        | "connecting"
        | "syncing"
        | "stale"
        | "paused"
        | "needs_attention"
        | "permission_required"
        | "disconnected"
        | null;
      statusReason: string | null;
      version: number;
    }>;
  }>;
}>;

export type AzureDevOpsAuthorizationOutcome = Readonly<{
  kind:
    | "connected"
    | "already_connected"
    | "cancelled"
    | "wrong_account"
    | "permission_required"
    | "unsupported_account"
    | "error";
  accountId: string | null;
}>;

export class AzureDevOpsIntegrationServiceError extends Error {
  constructor(
    readonly code:
      "conflict" | "invalid_request" | "not_found" | "rate_limited" | "read_only" | "unavailable",
    message: string,
    options?: ErrorOptions & { retryAt?: Date | null }
  ) {
    super(message, options);
    this.name = "AzureDevOpsIntegrationServiceError";
    this.retryAt = options?.retryAt ?? null;
  }

  readonly retryAt: Date | null;
}

class AzureDevOpsSemanticIdentityError extends Error {
  constructor(readonly reason: "identity_mismatch") {
    super("The Azure DevOps identity no longer matches this connection.");
    this.name = "AzureDevOpsSemanticIdentityError";
  }
}

type Dependencies = Readonly<{
  connections?: IntegrationConnectionRepository;
  resources?: IntegrationResourceRepository;
  items?: Pick<IntegrationItemRepository, "replaceItems">;
  work?: Pick<
    AzureDevOpsWorkRepository,
    "collectionConfirmations" | "recordSyncOutcome" | "syncState"
  >;
  random?: () => number;
  environment?: AzureDevOpsIntegrationEnvironment;
  fetchProvider?: typeof fetch;
  now?: () => Date;
  randomBytes?: (size: number) => Buffer;
  randomUuid?: () => string;
  exchangeAuthorizationCode?: typeof exchangeAzureDevOpsEntraAuthorizationCode;
  refreshAccessToken?: typeof refreshAzureDevOpsEntraAccessToken;
  createReadProvider?: (configuration: {
    accessToken: string;
    fetch?: typeof fetch;
  }) => AzureDevOpsSettingsReadPort;
}>;

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function identityHashes(
  kind: "oauth_session" | "provider_account" | "provider_subject",
  value: string,
  config: AzureDevOpsIntegrationConfig
): readonly WorkSourceProviderIdentityHash[] {
  if (!config.secrets) throw new Error("Azure DevOps identity keys are unavailable.");
  return workSourceScopedIdentityHashes(
    { provider: "azure_devops", kind, value },
    config.secrets.identityKeys
  );
}

function firstIdentity(
  identities: readonly WorkSourceProviderIdentityHash[]
): WorkSourceProviderIdentityHash {
  const first = identities[0];
  if (!first) throw new Error("The active Azure DevOps identity key is unavailable.");
  return first;
}

function connectionEnvelope(connection: IntegrationConnectionProjection): WorkSourceSecretEnvelope {
  return {
    authTag: connection.secretAuthTag,
    ciphertext: connection.secretCiphertext,
    keyVersion: connection.secretKeyVersion,
    nonce: connection.secretNonce
  };
}

function oauthEnvelope(transaction: {
  payloadAuthTag: string;
  payloadCiphertext: string;
  payloadKeyVersion: string;
  payloadNonce: string;
}): WorkSourceSecretEnvelope {
  return {
    authTag: transaction.payloadAuthTag,
    ciphertext: transaction.payloadCiphertext,
    keyVersion: transaction.payloadKeyVersion,
    nonce: transaction.payloadNonce
  };
}

function serializeGrant(input: {
  grant: AzureDevOpsEntraTokenGrant;
  profileId: string;
  accountLabel: string;
}): string {
  return JSON.stringify({
    accessToken: input.grant.accessToken,
    refreshToken: input.grant.refreshToken,
    expiresAt: input.grant.expiresAt.toISOString(),
    grantedPermissions: [...input.grant.grantedPermissions],
    identity: {
      issuer: input.grant.identity.issuer,
      objectId: input.grant.identity.objectId
    },
    profileId: input.profileId,
    accountLabel: input.accountLabel
  });
}

function parseStoredGrant(value: string): StoredGrant {
  return storedGrantSchema.parse(JSON.parse(value));
}

function serializeStoredGrant(grant: StoredGrant): string {
  return JSON.stringify(grant);
}

function outcomeFromTransaction(transaction: {
  outcome: string | null;
  resultingConnectionId: string | null;
}): AzureDevOpsAuthorizationOutcome {
  const kind = z
    .enum([
      "connected",
      "already_connected",
      "wrong_account",
      "cancelled",
      "permission_required",
      "unsupported_account",
      "error"
    ])
    .parse(transaction.outcome);
  return { kind, accountId: transaction.resultingConnectionId };
}

function serviceError(error: unknown): AzureDevOpsIntegrationServiceError {
  if (error instanceof AzureDevOpsIntegrationServiceError) return error;
  if (error instanceof AzureDevOpsSemanticIdentityError) {
    return new AzureDevOpsIntegrationServiceError(
      "unavailable",
      "The Azure DevOps account must be reconnected.",
      { cause: error }
    );
  }
  if (error instanceof IntegrationConnectionError || error instanceof IntegrationResourceError) {
    const code = error.code.includes("not_found")
      ? "not_found"
      : error instanceof IntegrationConnectionError && error.code === "oauth_transaction_limit"
        ? "unavailable"
        : error instanceof IntegrationResourceError &&
            ["connection_unavailable", "resource_tombstoned", "resource_unavailable"].includes(
              error.code
            )
          ? "unavailable"
          : "conflict";
    return new AzureDevOpsIntegrationServiceError(code, "The Azure DevOps connection changed.", {
      cause: error
    });
  }
  if (error instanceof AzureDevOpsEntraProviderError) {
    return new AzureDevOpsIntegrationServiceError(
      error.code === "invalid_configuration" ? "unavailable" : "conflict",
      "Azure DevOps authorization could not be completed.",
      { cause: error }
    );
  }
  if (error instanceof AzureDevOpsReadProviderError) {
    const code =
      error.code === "resource_unavailable"
        ? "not_found"
        : error.code === "rate_limited"
          ? "rate_limited"
          : "unavailable";
    return new AzureDevOpsIntegrationServiceError(
      code,
      "Azure DevOps resources could not be confirmed.",
      { cause: error, retryAt: error.retryAt }
    );
  }
  return new AzureDevOpsIntegrationServiceError(
    "unavailable",
    "Azure DevOps integration is temporarily unavailable.",
    { cause: error }
  );
}

function recordIntegrationFailure(stage: string, reason: string): void {
  annotateRouteTelemetry({
    phase: stage,
    provider: "azure_devops",
    reason
  });
}

function providerFailureReason(error: unknown): string {
  if (error instanceof AzureDevOpsSemanticIdentityError) return error.reason;
  if (error instanceof AzureDevOpsEntraProviderError) return error.failureReason ?? error.code;
  if (error instanceof AzureDevOpsReadProviderError) return error.code;
  if (error instanceof IntegrationConnectionError || error instanceof IntegrationResourceError) {
    return error.code;
  }
  if (error instanceof z.ZodError) return "invalid_response";
  return "internal_error";
}

function discoveryClaimActive(connection: IntegrationConnectionProjection, at: Date): boolean {
  return Boolean(
    connection.discoveryClaimToken &&
    connection.discoveryClaimExpiresAt &&
    connection.discoveryClaimExpiresAt > at
  );
}

function connectionUsable(connection: IntegrationConnectionProjection, at: Date): boolean {
  return (
    connection.health === "healthy" &&
    connection.state === null &&
    !discoveryClaimActive(connection, at)
  );
}

function resourceDirectionAvailability(input: {
  at: Date;
  connection: IntegrationConnectionProjection;
  resource: IntegrationResourceObservationProjection;
  resources: readonly IntegrationResourceObservationProjection[];
  omissions: readonly IntegrationResourceDiscoveryOmissionProjection[];
}): { boardsAvailable: boolean; reposAvailable: boolean } {
  const baseAvailable =
    connectionUsable(input.connection, input.at) &&
    input.resource.providerAvailable &&
    input.resource.lifecycleState === "available" &&
    input.resource.confirmedGrantRevision === input.connection.grantRevision &&
    input.resource.health === "healthy" &&
    input.resource.state === null;
  const resourcesById = new Map(input.resources.map((resource) => [resource.resourceId, resource]));
  const omittedParentIds = new Set(
    input.omissions
      .filter((omission) => omission.confirmedGrantRevision === input.connection.grantRevision)
      .map((omission) => omission.parentResourceId)
  );
  let current: IntegrationResourceObservationProjection | undefined = input.resource;
  let reposOmitted = false;
  while (current) {
    if (omittedParentIds.has(current.resourceId)) {
      reposOmitted = true;
      break;
    }
    current = current.parentResourceId ? resourcesById.get(current.parentResourceId) : undefined;
  }
  return {
    boardsAvailable: baseAvailable && input.resource.resourceType !== "repository",
    reposAvailable: baseAvailable && !reposOmitted
  };
}

function isSyncReadPort(
  port: AzureDevOpsSettingsReadPort
): port is AzureDevOpsSettingsReadPort & AzureDevOpsSyncReadPort {
  return (
    typeof port.listWorkItemTypes === "function" &&
    typeof port.listWorkItemStates === "function" &&
    typeof port.queryActiveWorkItemIds === "function" &&
    typeof port.readWorkItemsBatch === "function" &&
    typeof port.listPullRequestsPage === "function"
  );
}

function localPersistenceConflict(error: unknown): boolean {
  return (
    error instanceof IntegrationConnectionError ||
    error instanceof IntegrationResourceError ||
    (error instanceof AzureDevOpsIntegrationServiceError && error.code === "conflict")
  );
}

export function createAzureDevOpsIntegrationService(dependencies: Dependencies = {}) {
  const connections = dependencies.connections ?? createIntegrationConnectionRepository();
  const resources = dependencies.resources ?? createIntegrationResourceRepository();
  let items = dependencies.items;
  let work = dependencies.work;
  const random = dependencies.random ?? Math.random;
  const environment = dependencies.environment ?? process.env;
  const fetchProvider = dependencies.fetchProvider ?? fetch;
  const now = dependencies.now ?? (() => new Date());
  const bytes = dependencies.randomBytes ?? randomBytes;
  const uuid = dependencies.randomUuid ?? randomUUID;
  const exchangeCode =
    dependencies.exchangeAuthorizationCode ?? exchangeAzureDevOpsEntraAuthorizationCode;
  const refreshToken = dependencies.refreshAccessToken ?? refreshAzureDevOpsEntraAccessToken;
  const readProviderFactory =
    dependencies.createReadProvider ??
    ((configuration: { accessToken: string; fetch?: typeof fetch }) =>
      createAzureDevOpsReadProvider(configuration));

  function config(): AzureDevOpsIntegrationConfig {
    try {
      return resolveAzureDevOpsIntegrationConfig(environment);
    } catch (error) {
      recordIntegrationFailure("configuration", "invalid_configuration");
      throw new AzureDevOpsIntegrationServiceError("unavailable", "Azure DevOps is unavailable.", {
        cause: error
      });
    }
  }

  function honorRetryHint<T extends { nextRequestNotBefore: Date | null }>(
    result: T,
    operation: AzureDevOpsReadOperationId
  ): T {
    if (result.nextRequestNotBefore && result.nextRequestNotBefore > now()) {
      throw new AzureDevOpsReadProviderError(
        "rate_limited",
        operation,
        result.nextRequestNotBefore
      );
    }
    return result;
  }

  function isResourceScopedDiscoveryFailure(error: unknown): boolean {
    return (
      error instanceof AzureDevOpsReadProviderError &&
      ["permission_required", "resource_unavailable"].includes(error.code)
    );
  }

  function recordResourceDiscoveryFailure(stage: string, error: unknown): void {
    annotateRouteTelemetry({
      phase: stage,
      provider: "azure_devops",
      reason: providerFailureReason(error)
    });
  }

  function encryptedGrant(
    ownerId: string,
    connectionId: string,
    value: string,
    resolved: AzureDevOpsIntegrationConfig
  ): IntegrationSecretEnvelope {
    if (!resolved.secrets) throw new Error("Azure DevOps credential keys are unavailable.");
    return encryptWorkSourceSecret(
      value,
      { ownerId, connectionId, purpose: "provider-token" },
      resolved.secrets.credentialKeys
    );
  }

  function confirmation(input: {
    ownerId: string;
    connectionId: string;
    stored: StoredGrant;
    secret: IntegrationSecretEnvelope;
    resolved: AzureDevOpsIntegrationConfig;
    reconnect?: IntegrationConnectionProjection;
    discoveryClaimToken?: string;
  }) {
    const subjectCandidates = identityHashes(
      "provider_subject",
      input.stored.identity.objectId,
      input.resolved
    );
    const accountCandidates = identityHashes(
      "provider_account",
      input.stored.profileId,
      input.resolved
    );
    const subject = firstIdentity(subjectCandidates);
    const account = firstIdentity(accountCandidates);
    return {
      id: input.connectionId,
      provider: "azure_devops" as const,
      providerInstance: input.stored.identity.issuer,
      providerSubjectHash: subject.hash,
      providerSubjectKeyVersion: subject.keyVersion,
      providerSubjectCandidates: subjectCandidates,
      providerAccountHash: account.hash,
      providerAccountKeyVersion: account.keyVersion,
      providerAccountCandidates: accountCandidates,
      accountLabel: input.stored.accountLabel,
      grantedScopes: input.stored.grantedPermissions,
      secret: input.secret,
      accessTokenExpiresAt: new Date(input.stored.expiresAt),
      refreshTokenExpiresAt: null,
      initialStatus: {
        health: "degraded" as const,
        state: "syncing" as const,
        statusReason: "resource_discovery_pending"
      },
      ...(input.reconnect
        ? {
            reconnectConnectionId: input.reconnect.id,
            expectedGrantRevision: input.reconnect.grantRevision,
            ...(input.discoveryClaimToken ? { discoveryClaimToken: input.discoveryClaimToken } : {})
          }
        : {}),
      now: now()
    };
  }

  async function usableGrant(
    ownerId: string,
    connection: IntegrationConnectionProjection,
    resolved: AzureDevOpsIntegrationConfig,
    discoveryClaimToken: string
  ): Promise<{ connection: IntegrationConnectionProjection; stored: StoredGrant }> {
    if (!resolved.secrets || !resolved.oauth) {
      throw new AzureDevOpsIntegrationServiceError("unavailable", "Azure DevOps is unavailable.");
    }
    let stored = parseStoredGrant(
      decryptWorkSourceSecret(
        connectionEnvelope(connection),
        { ownerId, connectionId: connection.id, purpose: "provider-token" },
        resolved.secrets.credentialKeys
      )
    );
    if (stored.identity.issuer !== connection.providerInstance) {
      throw new AzureDevOpsSemanticIdentityError("identity_mismatch");
    }
    if (
      new Date(stored.expiresAt).getTime() >
      now().getTime() + ACCESS_TOKEN_REFRESH_WINDOW_MILLISECONDS
    ) {
      return { connection, stored };
    }
    const refreshed = await refreshToken({
      config: resolved.oauth,
      refreshToken: stored.refreshToken,
      confirmedPermissions: stored.grantedPermissions,
      now: now(),
      fetch: fetchProvider
    });
    stored = storedGrantSchema.parse({
      ...stored,
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      expiresAt: refreshed.expiresAt.toISOString(),
      grantedPermissions: [...refreshed.grantedPermissions]
    });
    const secret = encryptedGrant(ownerId, connection.id, serializeStoredGrant(stored), resolved);
    const updated = await connections.confirmConnection(
      ownerId,
      confirmation({
        ownerId,
        connectionId: connection.id,
        stored,
        secret,
        resolved,
        reconnect: connection,
        discoveryClaimToken
      })
    );
    return { connection: updated.connection, stored };
  }

  async function renewDiscoveryClaim(
    ownerId: string,
    connection: IntegrationConnectionProjection,
    claimToken: string
  ): Promise<void> {
    const renewed = await connections.renewConnectionDiscoveryClaim(ownerId, connection.id, {
      claimToken,
      expectedGrantRevision: connection.grantRevision,
      now: now()
    });
    if (!renewed) {
      throw new AzureDevOpsIntegrationServiceError(
        "conflict",
        "The Azure DevOps discovery claim changed."
      );
    }
  }

  async function discoverResources(
    ownerId: string,
    connection: IntegrationConnectionProjection,
    stored: StoredGrant,
    resolved: AzureDevOpsIntegrationConfig,
    claimToken: string
  ): Promise<void> {
    await renewDiscoveryClaim(ownerId, connection, claimToken);
    const provider = readProviderFactory({ accessToken: stored.accessToken, fetch: fetchProvider });
    const profile = honorRetryHint(await provider.getProfile(), "profile_get");
    if (profile.value.id !== stored.profileId) {
      throw new AzureDevOpsSemanticIdentityError("identity_mismatch");
    }
    const accountCandidates = identityHashes("provider_account", profile.value.id, resolved);
    if (
      !accountCandidates.some(
        (candidate) =>
          candidate.keyVersion === connection.providerAccountKeyVersion &&
          safeEqual(candidate.hash, connection.providerAccountHash)
      )
    ) {
      throw new AzureDevOpsSemanticIdentityError("identity_mismatch");
    }
    await renewDiscoveryClaim(ownerId, connection, claimToken);
    const accounts = honorRetryHint(
      await provider.listAccounts({ memberId: profile.value.id }),
      "accounts_list"
    );
    const observations: Parameters<
      IntegrationResourceRepository["confirmResources"]
    >[2]["resources"] extends infer T
      ? T extends readonly unknown[]
        ? Array<T[number]>
        : never
      : never = [];
    const omissionScopes: AzureDevOpsResourceOmissionScope[] = [];

    function addObservation(
      identity: {
        provider: "azure_devops";
        providerInstanceId: string;
        resourceType: "organization" | "project" | "repository";
        immutableResourceId: string;
        sourceIdentityDigest: string;
      },
      parentIdentity: typeof identity | null,
      label: string,
      providerAvailable: boolean,
      statusReason: "permission_required" | "provider_unavailable" | null = providerAvailable
        ? null
        : "provider_unavailable"
    ) {
      if (observations.length >= MAXIMUM_RESOURCES_PER_CONNECTION) {
        throw new AzureDevOpsIntegrationServiceError(
          "unavailable",
          "This Azure DevOps account has more resources than Uredan can safely configure."
        );
      }
      observations.push({ identity, parentIdentity, label, providerAvailable, statusReason });
    }

    function resourceStatusReason(error: unknown): "permission_required" | "provider_unavailable" {
      return error instanceof AzureDevOpsReadProviderError &&
        ["permission_required", "reconnect_required"].includes(error.code)
        ? "permission_required"
        : "provider_unavailable";
    }

    function resourceIdentity(
      organizationId: string,
      resourceType: "organization" | "project" | "repository",
      immutableResourceId: string
    ) {
      const identity = {
        provider: "azure_devops" as const,
        providerInstanceId: organizationId,
        resourceType,
        immutableResourceId
      };
      return {
        ...identity,
        sourceIdentityDigest: createIntegrationSourceIdentityDigestV1({ ownerId, identity })
      };
    }

    for (const account of [...accounts.value].sort((left, right) =>
      left.id.localeCompare(right.id)
    )) {
      await renewDiscoveryClaim(ownerId, connection, claimToken);
      const organizationIdentity = resourceIdentity(account.id, "organization", account.id);
      if (!account.selectable || (!resolved.boardsEnabled && !resolved.reposEnabled)) {
        addObservation(organizationIdentity, null, account.label, account.selectable);
        continue;
      }

      const projects: Array<{
        id: string;
        label: string;
        state: string;
        selectable: boolean;
      }> = [];
      try {
        const core = honorRetryHint(
          await provider.resolveResourceArea({
            organizationId: account.id,
            resourceAreaId: azureDevOpsResourceAreaIds.core
          }),
          "resource_area_get"
        );
        let continuationToken: number | undefined;
        let projectPageCount = 0;
        do {
          projectPageCount += 1;
          if (projectPageCount > MAXIMUM_PROJECT_PAGES_PER_ORGANIZATION) {
            throw new AzureDevOpsIntegrationServiceError(
              "unavailable",
              "This Azure DevOps organization returned too many project pages."
            );
          }
          await renewDiscoveryClaim(ownerId, connection, claimToken);
          const page = honorRetryHint(
            await provider.listProjectsPage({
              resolvedService: core.value,
              continuationToken,
              top: 100
            }),
            "projects_list"
          );
          if (
            observations.length + 1 + projects.length + page.value.projects.length >
            MAXIMUM_RESOURCES_PER_CONNECTION
          ) {
            throw new AzureDevOpsIntegrationServiceError(
              "unavailable",
              "This Azure DevOps account has more resources than Uredan can safely configure."
            );
          }
          projects.push(...page.value.projects);
          continuationToken = page.value.continuationToken ?? undefined;
          if (page.value.complete) break;
        } while (continuationToken !== undefined);
      } catch (error) {
        if (!isResourceScopedDiscoveryFailure(error)) throw error;
        recordResourceDiscoveryFailure("organization_discovery", error);
        addObservation(
          organizationIdentity,
          null,
          account.label,
          false,
          resourceStatusReason(error)
        );
        continue;
      }
      addObservation(organizationIdentity, null, account.label, true);

      let git: Awaited<ReturnType<AzureDevOpsSettingsReadPort["resolveResourceArea"]>> | null =
        null;
      let repositoryOmissionReason: "permission_required" | "provider_unavailable" | null = null;
      if (resolved.reposEnabled) {
        try {
          await renewDiscoveryClaim(ownerId, connection, claimToken);
          git = honorRetryHint(
            await provider.resolveResourceArea({
              organizationId: account.id,
              resourceAreaId: azureDevOpsResourceAreaIds.git
            }),
            "resource_area_get"
          );
        } catch (error) {
          if (!isResourceScopedDiscoveryFailure(error)) throw error;
          recordResourceDiscoveryFailure("repository_area_discovery", error);
          repositoryOmissionReason = resourceStatusReason(error);
          omissionScopes.push({
            parentIdentity: organizationIdentity,
            omittedResourceType: "repository",
            statusReason: repositoryOmissionReason
          });
        }
      }
      for (const project of projects.sort((left, right) => left.id.localeCompare(right.id))) {
        const projectIdentity = resourceIdentity(account.id, "project", project.id);
        addObservation(projectIdentity, organizationIdentity, project.label, project.selectable);
        if (!git || !project.selectable) {
          if (repositoryOmissionReason && project.selectable) {
            omissionScopes.push({
              parentIdentity: projectIdentity,
              omittedResourceType: "repository",
              statusReason: repositoryOmissionReason
            });
          }
          continue;
        }
        let repositories: Awaited<ReturnType<AzureDevOpsSettingsReadPort["listRepositories"]>>;
        try {
          await renewDiscoveryClaim(ownerId, connection, claimToken);
          repositories = honorRetryHint(
            await provider.listRepositories({
              resolvedService: git.value,
              projectId: project.id
            }),
            "repositories_list"
          );
        } catch (error) {
          if (!isResourceScopedDiscoveryFailure(error)) throw error;
          recordResourceDiscoveryFailure("repository_discovery", error);
          omissionScopes.push({
            parentIdentity: projectIdentity,
            omittedResourceType: "repository",
            statusReason: resourceStatusReason(error)
          });
          continue;
        }
        for (const repository of [...repositories.value].sort((left, right) =>
          left.id.localeCompare(right.id)
        )) {
          addObservation(
            resourceIdentity(account.id, "repository", repository.id),
            projectIdentity,
            repository.label,
            repository.selectable
          );
        }
      }
    }

    await renewDiscoveryClaim(ownerId, connection, claimToken);
    await resources.confirmResources(ownerId, connection.id, {
      expectedProviderSubjectId: connection.providerSubjectId,
      expectedGrantRevision: connection.grantRevision,
      expectedDiscoveryClaimToken: claimToken,
      resources: observations,
      omissionScopes,
      confirmedAt: now()
    });
  }

  async function recordDiscoveryFailure(
    ownerId: string,
    connection: IntegrationConnectionProjection,
    claimToken: string,
    error: unknown
  ): Promise<void> {
    const permissionFailure =
      error instanceof AzureDevOpsSemanticIdentityError ||
      (error instanceof AzureDevOpsEntraProviderError &&
        ["invalid_grant", "reconnect_required"].includes(error.code)) ||
      (error instanceof AzureDevOpsReadProviderError &&
        ["permission_required", "reconnect_required"].includes(error.code));
    const rateLimited =
      error instanceof AzureDevOpsReadProviderError && error.code === "rate_limited";
    const recordedAt = now();
    const retryNotBefore =
      error instanceof AzureDevOpsReadProviderError && error.retryAt && error.retryAt > recordedAt
        ? error.retryAt
        : null;
    const updated = await connections.completeConnectionDiscoveryClaim(ownerId, connection.id, {
      claimToken,
      expectedGrantRevision: connection.grantRevision,
      health: permissionFailure ? "reauthorization_required" : "degraded",
      state: permissionFailure
        ? "permission_required"
        : retryNotBefore
          ? "stale"
          : "needs_attention",
      statusReason: permissionFailure
        ? error instanceof AzureDevOpsSemanticIdentityError
          ? error.reason
          : "permission_required"
        : rateLimited
          ? "rate_limited"
          : error instanceof AzureDevOpsReadProviderError
            ? error.code
            : "resource_discovery_failed",
      consecutiveFailures: Math.min(connection.consecutiveFailures + 1, 1_000),
      retryNotBefore,
      now: recordedAt
    });
    if (!updated) {
      throw new AzureDevOpsIntegrationServiceError(
        "conflict",
        "The Azure DevOps connection changed while recording discovery health."
      );
    }
  }

  return {
    async beginAuthorization(input: {
      ownerId: string;
      sessionId: string;
      canWrite: boolean;
      connectionId?: string;
      forceConsent?: boolean;
    }): Promise<{ authorizationUrl: string }> {
      if (!input.canWrite) {
        throw new AzureDevOpsIntegrationServiceError("read_only", "The planner is read-only.");
      }
      const resolved = config();
      if (
        !resolveAzureDevOpsRolloutState(environment, input.ownerId).available ||
        !resolved.oauth
      ) {
        throw new AzureDevOpsIntegrationServiceError("unavailable", "Azure DevOps is unavailable.");
      }
      const connectionId = z.uuid().parse(input.connectionId ?? uuid());
      if (input.connectionId && !(await connections.getConnection(input.ownerId, connectionId))) {
        throw new AzureDevOpsIntegrationServiceError(
          "not_found",
          "Azure DevOps account not found."
        );
      }
      const transactionId = z.uuid().parse(uuid());
      const state = bytes(32).toString("base64url");
      const nonce = bytes(32).toString("base64url");
      const verifier = bytes(48).toString("base64url");
      const sessions = identityHashes("oauth_session", input.sessionId, resolved);
      const session = firstIdentity(sessions);
      if (!resolved.secrets) throw new Error("Azure DevOps credential keys are unavailable.");
      const payload = encryptWorkSourceSecret(
        JSON.stringify(oauthPayloadSchema.parse({ connectionId, nonce, verifier })),
        { ownerId: input.ownerId, connectionId: transactionId, purpose: "oauth-transaction" },
        resolved.secrets.credentialKeys
      );
      try {
        await connections.createOAuthTransaction(input.ownerId, {
          id: transactionId,
          provider: "azure_devops",
          stateHash: sha256(state),
          sessionIdHash: session.hash,
          sessionIdKeyVersion: session.keyVersion,
          mode: input.connectionId ? "reconnect" : "connect",
          authorizationIntent:
            input.connectionId || input.forceConsent ? "repair_permissions" : "connect",
          ...(input.connectionId ? { expectedConnectionId: connectionId } : {}),
          payload,
          expiresAt: new Date(now().getTime() + OAUTH_TTL_MILLISECONDS),
          now: now()
        });
      } catch (error) {
        throw serviceError(error);
      }
      return {
        authorizationUrl: buildAzureDevOpsEntraAuthorizationUrl({
          config: resolved.oauth,
          state,
          nonce,
          codeVerifier: verifier,
          intent: input.connectionId || input.forceConsent ? "repair_permissions" : "connect"
        }).toString()
      };
    },

    async completeAuthorization(input: {
      ownerId: string;
      sessionId: string;
      canWrite: boolean;
      state: string;
      code: string | null;
      error: string | null;
    }): Promise<AzureDevOpsAuthorizationOutcome> {
      const parsedState = z
        .string()
        .regex(/^[A-Za-z0-9_-]{43}$/)
        .parse(input.state);
      if (!resolveAzureDevOpsRolloutState(environment, input.ownerId).available) {
        throw new AzureDevOpsIntegrationServiceError("unavailable", "Azure DevOps is unavailable.");
      }
      const resolved = config();
      if (!resolved.oauth || !resolved.secrets) {
        throw new AzureDevOpsIntegrationServiceError("unavailable", "Azure DevOps is unavailable.");
      }
      const sessionCandidates = identityHashes("oauth_session", input.sessionId, resolved);
      const transaction = await connections.consumeOAuthTransaction({
        stateHash: sha256(parsedState),
        ownerId: input.ownerId,
        sessionIdCandidates: sessionCandidates,
        now: now()
      });
      if (!transaction) {
        const completed = await connections.getOAuthTransactionResult({
          stateHash: sha256(parsedState),
          ownerId: input.ownerId,
          sessionIdCandidates: sessionCandidates
        });
        if (completed?.outcome) return outcomeFromTransaction(completed);
        throw new AzureDevOpsIntegrationServiceError(
          "invalid_request",
          "The Azure DevOps authorization transaction is invalid."
        );
      }

      if (input.error || !input.code) {
        const cancelled = input.error === "access_denied";
        const completed = await connections.completeOAuthTransaction(
          input.ownerId,
          transaction.id,
          cancelled ? "cancelled" : "error",
          now()
        );
        return outcomeFromTransaction(completed);
      }

      if (!input.canWrite) {
        await connections.completeOAuthTransaction(input.ownerId, transaction.id, "error", now());
        return { kind: "error", accountId: transaction.expectedConnectionId };
      }

      let stage = "token_exchange";
      try {
        const payload = oauthPayloadSchema.parse(
          JSON.parse(
            decryptWorkSourceSecret(
              oauthEnvelope(transaction),
              {
                ownerId: input.ownerId,
                connectionId: transaction.id,
                purpose: "oauth-transaction"
              },
              resolved.secrets.credentialKeys
            )
          )
        );
        const grant = await exchangeCode({
          config: resolved.oauth,
          code: input.code,
          codeVerifier: payload.verifier,
          nonce: payload.nonce,
          now: now(),
          fetch: fetchProvider
        });
        stage = "profile";
        const provider = readProviderFactory({
          accessToken: grant.accessToken,
          fetch: fetchProvider
        });
        const profile = honorRetryHint(await provider.getProfile(), "profile_get");
        const accountLabel = profile.value.displayName;
        const stored = storedGrantSchema.parse({
          accessToken: grant.accessToken,
          refreshToken: grant.refreshToken,
          expiresAt: grant.expiresAt.toISOString(),
          grantedPermissions: [...grant.grantedPermissions],
          identity: {
            issuer: grant.identity.issuer,
            objectId: grant.identity.objectId
          },
          profileId: profile.value.id,
          accountLabel
        });
        const secret = encryptedGrant(
          input.ownerId,
          payload.connectionId,
          serializeGrant({ grant, profileId: profile.value.id, accountLabel }),
          resolved
        );
        stage = "persistence";
        const reconnect = transaction.expectedConnectionId
          ? await connections.getConnection(input.ownerId, transaction.expectedConnectionId)
          : null;
        if (transaction.expectedConnectionId && !reconnect) {
          throw new AzureDevOpsIntegrationServiceError(
            "conflict",
            "The Azure DevOps connection changed."
          );
        }
        const completed = await connections.finalizeOAuthConnection(
          input.ownerId,
          transaction.id,
          confirmation({
            ownerId: input.ownerId,
            connectionId: payload.connectionId,
            stored,
            secret,
            resolved,
            ...(reconnect ? { reconnect } : {})
          })
        );
        if (completed.outcome !== "connected") return outcomeFromTransaction(completed);
        const accountId = completed.resultingConnectionId;
        if (accountId) {
          const connection = await connections.getConnection(input.ownerId, accountId);
          if (connection) {
            stage = "resource_discovery";
            let activeClaim: IntegrationConnectionDiscoveryClaim | null = null;
            try {
              const claimResult = await connections.claimConnectionDiscovery(
                input.ownerId,
                connection.id,
                { expectedGrantRevision: connection.grantRevision, now: now() }
              );
              if (claimResult.kind === "claimed") {
                activeClaim = claimResult.claim;
                await discoverResources(
                  input.ownerId,
                  activeClaim.connection,
                  stored,
                  resolved,
                  activeClaim.claimToken
                );
              }
            } catch (error) {
              recordIntegrationFailure(stage, providerFailureReason(error));
              if (activeClaim && !localPersistenceConflict(error)) {
                try {
                  await recordDiscoveryFailure(
                    input.ownerId,
                    activeClaim.connection,
                    activeClaim.claimToken,
                    error
                  );
                } catch (healthError) {
                  recordIntegrationFailure(
                    "health_persistence",
                    providerFailureReason(healthError)
                  );
                }
              }
            } finally {
              if (activeClaim) {
                try {
                  await connections.releaseConnectionDiscoveryClaim(
                    input.ownerId,
                    activeClaim.connection.id,
                    { claimToken: activeClaim.claimToken, now: now() }
                  );
                } catch (releaseError) {
                  recordIntegrationFailure("claim_release", providerFailureReason(releaseError));
                }
              }
            }
          }
        }
        return outcomeFromTransaction(completed);
      } catch (error) {
        const failure =
          error instanceof AzureDevOpsEntraProviderError && error.code === "unsupported_account"
            ? "unsupported_account"
            : error instanceof AzureDevOpsEntraProviderError &&
                error.failureReason === "consent_required"
              ? "permission_required"
              : "error";
        recordIntegrationFailure(stage, providerFailureReason(error));
        const completed = await connections.completeOAuthTransaction(
          input.ownerId,
          transaction.id,
          failure,
          now()
        );
        return outcomeFromTransaction(completed);
      }
    },

    async accounts(ownerId: string, readOnly: boolean): Promise<AzureDevOpsAccountsState> {
      const rollout = resolveAzureDevOpsRolloutState(environment, ownerId);
      if (!rollout.enabled) {
        return {
          enabled: false,
          available: false,
          readOnly,
          boardsEnabled: false,
          reposEnabled: false,
          accounts: []
        };
      }
      let resolved: AzureDevOpsIntegrationConfig | null = null;
      try {
        resolved = config();
      } catch {
        recordIntegrationFailure("configuration", "invalid_configuration");
        resolved = null;
      }
      const connectionRows = await connections.listConnections(ownerId);
      const resourcesByConnection = await Promise.all(
        connectionRows.map(async (connection) => ({
          resources: await resources.listResources(ownerId, connection.id),
          omissions: await resources.listResourceOmissions(ownerId, connection.id)
        }))
      );
      const projectedAt = now();
      return {
        enabled: true,
        available: rollout.available,
        readOnly,
        boardsEnabled: resolved?.boardsEnabled ?? false,
        reposEnabled: resolved?.reposEnabled ?? false,
        accounts: connectionRows.map((connection, index) => {
          const resourceState = resourcesByConnection[index] ?? { resources: [], omissions: [] };
          const activeDiscovery = discoveryClaimActive(connection, projectedAt);
          return {
            id: connection.id,
            provider: "azure_devops" as const,
            label: connection.accountLabel,
            health: connection.health,
            state: activeDiscovery ? ("syncing" as const) : connection.state,
            statusReason: activeDiscovery
              ? "resource_discovery_in_progress"
              : connection.statusReason,
            lastConfirmedAt: connection.lastConfirmedAt?.toISOString() ?? null,
            omissions: resourceState.omissions
              .filter((omission) => omission.confirmedGrantRevision === connection.grantRevision)
              .map((omission) => ({
                parentId: omission.parentResourceId,
                type: omission.omittedResourceType,
                statusReason: omission.statusReason,
                lastConfirmedAt: omission.lastConfirmedAt.toISOString()
              })),
            resources: resourceState.resources.map((resource) => {
              const direction = resourceDirectionAvailability({
                at: projectedAt,
                connection,
                resource,
                resources: resourceState.resources,
                omissions: resourceState.omissions
              });
              return {
                id: resource.resourceId,
                parentId: resource.parentResourceId,
                type: z
                  .enum(["organization", "project", "repository"])
                  .parse(resource.resourceType),
                label: resource.label,
                selected: resource.selected,
                available:
                  ((resolved?.boardsEnabled ?? false) && direction.boardsAvailable) ||
                  ((resolved?.reposEnabled ?? false) && direction.reposAvailable),
                boardsAvailable: direction.boardsAvailable,
                reposAvailable: direction.reposAvailable,
                health: resource.health,
                state: resource.state,
                statusReason: resource.statusReason,
                version: resource.version
              };
            })
          };
        })
      };
    },

    async refresh(
      ownerId: string,
      connectionIdValue: string
    ): Promise<{ refreshed: boolean; coalesced: boolean }> {
      const connectionId = z.uuid().parse(connectionIdValue);
      const resolved = config();
      if (!resolveAzureDevOpsRolloutState(environment, ownerId).available || !resolved.oauth) {
        throw new AzureDevOpsIntegrationServiceError("unavailable", "Azure DevOps is unavailable.");
      }
      const connection = await connections.getConnection(ownerId, connectionId);
      if (!connection) {
        throw new AzureDevOpsIntegrationServiceError(
          "not_found",
          "Azure DevOps account not found."
        );
      }
      if (connection.retryNotBefore && connection.retryNotBefore > now()) {
        throw new AzureDevOpsIntegrationServiceError(
          "rate_limited",
          "Azure DevOps asked Uredan to wait before retrying.",
          { retryAt: connection.retryNotBefore }
        );
      }
      let activeClaim: IntegrationConnectionDiscoveryClaim | null = null;
      try {
        const claimResult = await connections.claimConnectionDiscovery(ownerId, connection.id, {
          expectedGrantRevision: connection.grantRevision,
          now: now()
        });
        if (claimResult.kind === "coalesced") {
          return { refreshed: false, coalesced: true };
        }
        if (claimResult.kind === "deferred") {
          throw new AzureDevOpsIntegrationServiceError(
            "rate_limited",
            "Azure DevOps asked Uredan to wait before retrying.",
            { retryAt: claimResult.retryAt }
          );
        }
        activeClaim = claimResult.claim;
        const usable = await usableGrant(
          ownerId,
          activeClaim.connection,
          resolved,
          activeClaim.claimToken
        );
        activeClaim = { ...activeClaim, connection: usable.connection };
        await discoverResources(
          ownerId,
          usable.connection,
          usable.stored,
          resolved,
          activeClaim.claimToken
        );
        return { refreshed: true, coalesced: false };
      } catch (error) {
        recordIntegrationFailure("resource_refresh", providerFailureReason(error));
        if (activeClaim && !localPersistenceConflict(error)) {
          try {
            await recordDiscoveryFailure(
              ownerId,
              activeClaim.connection,
              activeClaim.claimToken,
              error
            );
          } catch (healthError) {
            recordIntegrationFailure("health_persistence", providerFailureReason(healthError));
          }
        }
        throw serviceError(error);
      } finally {
        if (activeClaim) {
          try {
            await connections.releaseConnectionDiscoveryClaim(ownerId, activeClaim.connection.id, {
              claimToken: activeClaim.claimToken,
              now: now()
            });
          } catch (releaseError) {
            recordIntegrationFailure("claim_release", providerFailureReason(releaseError));
          }
        }
      }
    },

    async setResourceSelection(
      ownerId: string,
      connectionIdValue: string,
      resourceIdValue: string,
      inputValue: unknown
    ): Promise<{ selected: boolean; version: number }> {
      const resolved = config();
      if (!resolveAzureDevOpsRolloutState(environment, ownerId).available || !resolved.oauth) {
        throw new AzureDevOpsIntegrationServiceError("unavailable", "Azure DevOps is unavailable.");
      }
      const connectionId = z.uuid().parse(connectionIdValue);
      const resourceId = z.uuid().parse(resourceIdValue);
      const input = resourceSelectionSchema.parse(inputValue);
      try {
        const connection = await connections.getConnection(ownerId, connectionId);
        if (!connection) {
          throw new AzureDevOpsIntegrationServiceError(
            "not_found",
            "Azure DevOps account not found."
          );
        }
        const resourceRows = await resources.listResources(ownerId, connectionId);
        const resource = resourceRows.find((candidate) => candidate.resourceId === resourceId);
        if (!resource) {
          throw new AzureDevOpsIntegrationServiceError(
            "not_found",
            "Azure DevOps resource not found."
          );
        }
        const omissionRows = await resources.listResourceOmissions(ownerId, connectionId);
        const direction = resourceDirectionAvailability({
          at: now(),
          connection,
          resource,
          resources: resourceRows,
          omissions: omissionRows
        });
        const selectionAvailable =
          resource.resourceType === "repository"
            ? resolved.reposEnabled && direction.reposAvailable
            : (resolved.boardsEnabled && direction.boardsAvailable) ||
              (resolved.reposEnabled && direction.reposAvailable);
        if (input.selected && !selectionAvailable) {
          throw new AzureDevOpsIntegrationServiceError(
            "unavailable",
            "This Azure DevOps resource direction is unavailable."
          );
        }
        const selectedResource = await resources.setResourceSelected(ownerId, connectionId, {
          resourceId,
          expectedVersion: input.expectedVersion,
          selected: input.selected,
          enabledDirections: [
            ...(resolved.boardsEnabled ? (["boards"] as const) : []),
            ...(resolved.reposEnabled ? (["repos"] as const) : [])
          ],
          now: now()
        });
        return { selected: selectedResource.selected, version: selectedResource.version };
      } catch (error) {
        throw serviceError(error);
      }
    },

    /**
     * Scheduled Boards/Repos observation refresh for one connection. It holds
     * the connection's discovery lease, so it never overlaps a Settings refresh,
     * and only replaces bounded item projections; tasks and links are untouched.
     */
    async syncWork(
      ownerId: string,
      connectionIdValue: string
    ): Promise<{
      accountId: string;
      status: "confirmed" | "partial" | "coalesced" | "deferred" | "failed";
      items: number;
    }> {
      const connectionId = z.uuid().parse(connectionIdValue);
      const resolved = config();
      if (
        !resolveAzureDevOpsRolloutState(environment, ownerId).available ||
        !resolved.oauth ||
        (!resolved.boardsEnabled && !resolved.reposEnabled)
      ) {
        return { accountId: connectionId, status: "deferred", items: 0 };
      }
      items ??= createIntegrationItemRepository();
      work ??= createAzureDevOpsWorkRepository();
      const itemRepository = items;
      const workRepository = work;
      const connection = await connections.getConnection(ownerId, connectionId);
      if (!connection) {
        throw new AzureDevOpsIntegrationServiceError(
          "not_found",
          "Azure DevOps account not found."
        );
      }
      const attemptedAt = now();
      const previousFailures = (await workRepository.syncState(ownerId, connectionId))
        ?.consecutiveFailures;

      function backoff(failures: number, floor: Date | null): Date {
        const exponent = Math.min(Math.max(failures - 1, 0), 10);
        const base = Math.min(
          WORK_SYNC_MAXIMUM_BACKOFF_MILLISECONDS,
          WORK_SYNC_BASE_BACKOFF_MILLISECONDS * 2 ** exponent
        );
        const next = new Date(attemptedAt.getTime() + Math.round(base * (0.8 + random() * 0.4)));
        const ceiling = new Date(attemptedAt.getTime() + 86_400_000);
        const deferred = floor && floor > next ? floor : next;
        return deferred > ceiling ? ceiling : deferred;
      }

      async function recordOutcome(input: {
        outcome: "confirmed" | "partial" | "deferred" | "failed";
        statusReason: string | null;
        failedScopes: number;
        retryAt?: Date | null;
      }) {
        const failed = input.outcome !== "confirmed";
        const consecutiveFailures = failed ? Math.min((previousFailures ?? 0) + 1, 1_000) : 0;
        await workRepository.recordSyncOutcome(ownerId, connectionId, {
          expectedGrantRevision: connection!.grantRevision,
          outcome: input.outcome,
          statusReason: input.statusReason,
          failedScopes: Math.min(input.failedScopes, 1_000),
          consecutiveFailures,
          nextSyncAt: failed ? backoff(consecutiveFailures, input.retryAt ?? null) : attemptedAt,
          attemptedAt
        });
      }

      let activeClaim: IntegrationConnectionDiscoveryClaim | null = null;
      let claimSettled = false;
      try {
        const claimResult = await connections.claimConnectionDiscovery(ownerId, connection.id, {
          expectedGrantRevision: connection.grantRevision,
          now: attemptedAt,
          leaseMilliseconds: WORK_SYNC_LEASE_MILLISECONDS
        });
        if (claimResult.kind === "coalesced") {
          return { accountId: connectionId, status: "coalesced", items: 0 };
        }
        if (claimResult.kind === "deferred") {
          await recordOutcome({
            outcome: "deferred",
            statusReason: "rate_limited",
            failedScopes: 0,
            retryAt: claimResult.retryAt
          });
          return { accountId: connectionId, status: "deferred", items: 0 };
        }
        activeClaim = claimResult.claim;
        const claimToken = activeClaim.claimToken;
        const usable = await usableGrant(ownerId, activeClaim.connection, resolved, claimToken);
        activeClaim = { ...activeClaim, connection: usable.connection };
        const current = usable.connection;
        const provider = readProviderFactory({
          accessToken: usable.stored.accessToken,
          fetch: fetchProvider
        });
        if (!isSyncReadPort(provider)) {
          throw new AzureDevOpsIntegrationServiceError(
            "unavailable",
            "Azure DevOps work discovery is unavailable."
          );
        }
        await renewDiscoveryClaim(ownerId, current, claimToken);
        const profile = honorRetryHint(await provider.getProfile(), "profile_get");
        if (profile.value.id !== usable.stored.profileId) {
          throw new AzureDevOpsSemanticIdentityError("identity_mismatch");
        }

        const resourceRows = await resources.listResources(ownerId, current.id);
        const omissionRows = await resources.listResourceOmissions(ownerId, current.id);
        const confirmations = await workRepository.collectionConfirmations(ownerId, current.id);
        const byId = new Map(resourceRows.map((resource) => [resource.resourceId, resource]));
        const omitted = new Set(
          omissionRows
            .filter((omission) => omission.confirmedGrantRevision === current.grantRevision)
            .map((omission) => omission.parentResourceId)
        );
        const usableResource = (
          resource: IntegrationResourceObservationProjection | undefined,
          type: "organization" | "project" | "repository"
        ): resource is IntegrationResourceObservationProjection =>
          Boolean(
            resource &&
            resource.resourceType === type &&
            resource.selected &&
            resource.providerAvailable &&
            resource.lifecycleState === "available" &&
            resource.confirmedGrantRevision === current.grantRevision
          );
        const planned: Array<{
          resourceId: string;
          scope: AzureDevOpsSyncScope;
          versions: { scope: number; parent: number; root: number | null };
        }> = [];
        for (const resource of resourceRows) {
          if (resource.resourceType === "project" && resolved.boardsEnabled) {
            const organization = byId.get(resource.parentResourceId ?? "");
            if (
              !usableResource(resource, "project") ||
              !usableResource(organization, "organization")
            )
              continue;
            planned.push({
              resourceId: resource.resourceId,
              versions: { scope: resource.version, parent: organization.version, root: null },
              scope: {
                kind: "project",
                organization: {
                  azureId: organization.immutableResourceId,
                  label: organization.label
                },
                project: { azureId: resource.immutableResourceId, label: resource.label },
                repository: null
              }
            });
          }
          if (resource.resourceType === "repository" && resolved.reposEnabled) {
            const project = byId.get(resource.parentResourceId ?? "");
            const organization = project ? byId.get(project.parentResourceId ?? "") : undefined;
            if (
              !usableResource(resource, "repository") ||
              !usableResource(project, "project") ||
              !usableResource(organization, "organization") ||
              omitted.has(project.resourceId) ||
              omitted.has(organization.resourceId)
            )
              continue;
            planned.push({
              resourceId: resource.resourceId,
              versions: {
                scope: resource.version,
                parent: project.version,
                root: organization.version
              },
              scope: {
                kind: "repository",
                organization: {
                  azureId: organization.immutableResourceId,
                  label: organization.label
                },
                project: { azureId: project.immutableResourceId, label: project.label },
                repository: { azureId: resource.immutableResourceId, label: resource.label }
              }
            });
          }
        }
        planned.sort(
          (left, right) =>
            (confirmations.get(left.resourceId)?.getTime() ?? Number.NEGATIVE_INFINITY) -
              (confirmations.get(right.resourceId)?.getTime() ?? Number.NEGATIVE_INFINITY) ||
            left.resourceId.localeCompare(right.resourceId)
        );
        const plannedByScope = new Map(planned.map((entry) => [entry.scope, entry]));

        const result = await synchronizeAzureDevOpsScopes({
          port: provider,
          scopes: planned.map(({ scope }) => scope),
          verifiedProfileId: profile.value.id,
          now,
          renew: () => renewDiscoveryClaim(ownerId, current, claimToken),
          async persist(scope, observed, confirmedAt) {
            const entry = plannedByScope.get(scope)!;
            await itemRepository.replaceItems(ownerId, current.id, {
              expectedProviderSubjectId: current.providerSubjectId,
              expectedGrantRevision: current.grantRevision,
              expectedScopeObservationVersions: entry.versions,
              scope: {
                providerInstanceId: scope.organization.azureId,
                resourceType: scope.kind,
                immutableResourceId: (scope.repository ?? scope.project).azureId
              },
              itemKind: scope.kind === "project" ? "work_item" : "pull_request",
              items: observed.map((item) => ({
                identity: {
                  provider: "azure_devops" as const,
                  providerInstanceId: item.identity.providerInstanceId,
                  resourceType: item.itemKind === "pull_request" ? "pull_request" : "work_item",
                  immutableResourceId: item.identity.immutableResourceId,
                  sourceIdentityDigest: createIntegrationSourceIdentityDigestV1({
                    ownerId,
                    identity: item.identity
                  })
                },
                itemKind: item.itemKind === "pull_request" ? "pull_request" : "work_item",
                sourceNumber: item.sourceNumber,
                title: item.title,
                providerTypeLabel: item.providerTypeLabel,
                providerState: item.providerState,
                lifecycleState: item.lifecycleState,
                relationship: item.relationship,
                containers: item.containers,
                externalUrl: item.externalUrl,
                revision: item.revision,
                projectionDigest: item.projectionDigest,
                providerCreatedAt: item.providerCreatedAt ? new Date(item.providerCreatedAt) : null,
                providerUpdatedAt: item.providerUpdatedAt ? new Date(item.providerUpdatedAt) : null,
                providerClosedAt: item.providerClosedAt ? new Date(item.providerClosedAt) : null,
                availableForCapture: item.availableForCapture
              })),
              confirmedAt
            });
          }
        });

        if (result.stop?.reason === "reconnect_required") {
          throw new AzureDevOpsReadProviderError("reconnect_required", "profile_get");
        }
        if (
          result.stop?.reason === "rate_limited" ||
          result.stop?.reason === "provider_unavailable"
        ) {
          throw new AzureDevOpsReadProviderError(
            result.stop.reason,
            "profile_get",
            result.stop.retryAt
          );
        }
        const outcome = result.failures.length > 0 ? "partial" : ("confirmed" as const);
        await recordOutcome({
          outcome,
          statusReason:
            result.failures[0]?.reason ??
            (result.stop?.reason === "item_quota" ? "item_quota" : null),
          failedScopes: result.failures.length
        });
        return { accountId: connectionId, status: outcome, items: result.items };
      } catch (error) {
        recordIntegrationFailure("work_sync", providerFailureReason(error));
        const permissionFailure =
          error instanceof AzureDevOpsSemanticIdentityError ||
          (error instanceof AzureDevOpsEntraProviderError &&
            ["invalid_grant", "reconnect_required"].includes(error.code)) ||
          (error instanceof AzureDevOpsReadProviderError &&
            ["permission_required", "reconnect_required"].includes(error.code));
        const retryAt =
          error instanceof AzureDevOpsReadProviderError &&
          error.code === "rate_limited" &&
          error.retryAt &&
          error.retryAt > now()
            ? error.retryAt
            : null;
        if (activeClaim && !localPersistenceConflict(error)) {
          try {
            if (permissionFailure) {
              await recordDiscoveryFailure(
                ownerId,
                activeClaim.connection,
                activeClaim.claimToken,
                error
              );
              claimSettled = true;
            } else if (retryAt) {
              // Provider throttling applies to every request from this
              // connection, including a later Settings refresh.
              const settled = await connections.completeConnectionDiscoveryClaim(
                ownerId,
                activeClaim.connection.id,
                {
                  claimToken: activeClaim.claimToken,
                  expectedGrantRevision: activeClaim.connection.grantRevision,
                  health: activeClaim.connection.health,
                  state: activeClaim.connection.state,
                  statusReason: activeClaim.connection.statusReason,
                  consecutiveFailures: activeClaim.connection.consecutiveFailures,
                  retryNotBefore: retryAt,
                  now: now()
                }
              );
              claimSettled = Boolean(settled);
            }
          } catch (healthError) {
            recordIntegrationFailure("health_persistence", providerFailureReason(healthError));
          }
        }
        try {
          await recordOutcome({
            outcome: retryAt ? "deferred" : "failed",
            statusReason: retryAt
              ? "rate_limited"
              : permissionFailure
                ? "permission_required"
                : localPersistenceConflict(error)
                  ? "conflict"
                  : "provider_unavailable",
            failedScopes: 0,
            retryAt
          });
        } catch (stateError) {
          recordIntegrationFailure("sync_state_persistence", providerFailureReason(stateError));
        }
        return {
          accountId: connectionId,
          status: retryAt ? "deferred" : "failed",
          items: 0
        };
      } finally {
        if (activeClaim && !claimSettled) {
          try {
            await connections.releaseConnectionDiscoveryClaim(ownerId, activeClaim.connection.id, {
              claimToken: activeClaim.claimToken,
              now: now()
            });
          } catch (releaseError) {
            recordIntegrationFailure("claim_release", providerFailureReason(releaseError));
          }
        }
      }
    },

    async disconnect(
      ownerId: string,
      connectionIdValue: string
    ): Promise<{ remoteRevocation: "unconfirmed" }> {
      const connectionId = z.uuid().parse(connectionIdValue);
      if (!(await connections.getConnection(ownerId, connectionId))) {
        throw new AzureDevOpsIntegrationServiceError(
          "not_found",
          "Azure DevOps account not found."
        );
      }
      if (!(await connections.purgeConnection(ownerId, connectionId))) {
        throw new AzureDevOpsIntegrationServiceError(
          "conflict",
          "The Azure DevOps connection changed."
        );
      }
      // Microsoft Entra exposes no token-specific OAuth revocation endpoint.
      // Local encrypted-secret cleanup is authoritative; remote consent may
      // still require the owner's Microsoft account or tenant administrator.
      return { remoteRevocation: "unconfirmed" };
    }
  };
}

export type AzureDevOpsIntegrationService = ReturnType<typeof createAzureDevOpsIntegrationService>;
