import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

import { createIntegrationSourceIdentityDigestV1 } from "@uredan/application";
import {
  createWorkSourceRepository,
  WorkSourceConflictError,
  type WorkSourceConnection,
  type WorkSourceRepository
} from "@uredan/db";
import { z } from "zod";

import {
  buildGithubAuthorizationUrl,
  createGithubInstallationToken,
  exchangeGithubCode,
  getGithubRepositoryWorkItem,
  getGithubIdentity,
  GithubProviderError,
  listGithubInstallations,
  listGithubRepositories,
  listGithubRepositoryWork,
  mapWithConcurrency,
  refreshGithubGrant,
  revokeGithubGrant,
  type GithubIdentity,
  type GithubUserGrant,
  type GithubWorkItem
} from "./github-work-source-provider";
import {
  resolveWorkSourceConfig,
  resolveWorkSourceRolloutState,
  type GithubLiveConfig,
  type WorkSourceConfig
} from "./work-source-config";
import {
  decryptWorkSourceSecret,
  encryptWorkSourceSecret,
  workSourceIdentityHashes,
  type WorkSourceProviderIdentityHash,
  type WorkSourceSecretEnvelope,
  type WorkSourceSecretKeyring
} from "./work-source-secret-envelope";

const OAUTH_COOKIE = "uredan_github_oauth";
const OAUTH_TTL_MS = 10 * 60_000;
const TRANSIENT_RETRY_BASE_MS = 30_000;
const TRANSIENT_RETRY_MAX_MS = 15 * 60_000;
const CIRCUIT_FAILURE_THRESHOLD = 3;
const LINK_REPAIR_CANDIDATE_LIMIT = 100;
type GithubOauthCompletionStage = "token_exchange" | "identity" | "persistence" | "discovery";
type GithubRefreshStage =
  | "grant"
  | "identity"
  | "installation_discovery"
  | "installation_token"
  | "repository_discovery"
  | "installation_persistence"
  | "work_discovery"
  | "work_repair_discovery"
  | "work_repair_fetch"
  | "work_persistence"
  | "connection_persistence";
const tokenGrantSchema = z
  .object({
    accessToken: z.string().min(1).max(4_096),
    refreshToken: z.string().min(1).max(4_096),
    accessTokenExpiresAt: z.iso.datetime({ offset: true }),
    refreshTokenExpiresAt: z.iso.datetime({ offset: true })
  })
  .strict();
const oauthPayloadSchema = z
  .object({
    connectionId: z.uuid(),
    state: z.string().regex(/^(?:[A-Za-z0-9_-]{43,128}|r\.[A-Za-z0-9_-]{43})$/),
    verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
    sessionHash: z.string().regex(/^[a-f0-9]{64}$/),
    expiresAt: z.iso.datetime({ offset: true })
  })
  .strict();
const oauthCookieSchema = z
  .object({
    connectionId: z.uuid(),
    envelope: z
      .object({
        authTag: z.string(),
        ciphertext: z.string(),
        keyVersion: z.string(),
        nonce: z.string()
      })
      .strict()
  })
  .strict();

export class GithubWorkSourceServiceError extends Error {
  constructor(
    readonly code: "conflict" | "invalid_request" | "not_found" | "read_only" | "unavailable",
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "GithubWorkSourceServiceError";
  }
}

export type GithubAccountsState = Readonly<{
  enabled: boolean;
  available: boolean;
  readOnly: boolean;
  installationUrl: string | null;
  accounts: Array<{
    id: string;
    provider: "github";
    label: string;
    status: WorkSourceConnection["status"];
    statusReason: string | null;
    lastConfirmedAt: string | null;
    installations: Array<{
      accountLabel: string;
      repositorySelection: "all" | "selected";
      repositoryCount: number;
      status: "healthy" | "pending_approval" | "stale" | "unavailable";
      lastConfirmedAt: string | null;
    }>;
  }>;
}>;

function keyDigests(
  label: string,
  value: string,
  keyring: WorkSourceSecretKeyring
): readonly WorkSourceProviderIdentityHash[] {
  const versions = [
    keyring.activeKeyVersion,
    ...[...keyring.keys.keys()]
      .filter((version) => version !== keyring.activeKeyVersion)
      .sort((left, right) => left.localeCompare(right))
  ];
  return versions.map((keyVersion) => {
    const key = keyring.keys.get(keyVersion);
    if (!key) throw new Error("The work-source identity key is unavailable.");
    return {
      keyVersion,
      hash: createHmac("sha256", key)
        .update("uredan-work-source-digest-v1")
        .update(`\0${label}\0`)
        .update(value)
        .digest("hex")
    };
  });
}

function keyDigest(label: string, value: string, keyring: WorkSourceSecretKeyring): string {
  const digest = keyDigests(label, value, keyring)[0];
  if (!digest) throw new Error("The work-source identity key is unavailable.");
  return digest.hash;
}

export function githubInstallationIdentityHashes(
  installationId: string,
  config: WorkSourceConfig
): readonly WorkSourceProviderIdentityHash[] {
  if (!/^[1-9]\d{0,19}$/.test(installationId) || !config.secrets) {
    throw new GithubWorkSourceServiceError("invalid_request", "Invalid GitHub installation.");
  }
  return keyDigests("github-installation", installationId, config.secrets.identityKeys);
}

export function githubInstallationIdentityHash(
  installationId: string,
  config: WorkSourceConfig
): string {
  const identity = githubInstallationIdentityHashes(installationId, config)[0];
  if (!identity) throw new Error("The work-source identity key is unavailable.");
  return identity.hash;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function oauthStateIntent(state: string): "add" | "reconnect" | "legacy" {
  if (state.length === 45 && state.startsWith("a_")) return "add";
  if (state.length === 45 && state.startsWith("r.")) return "reconnect";
  return "legacy";
}

function serializeGrant(grant: GithubUserGrant): string {
  return JSON.stringify({
    accessToken: grant.accessToken,
    refreshToken: grant.refreshToken,
    accessTokenExpiresAt: grant.accessTokenExpiresAt.toISOString(),
    refreshTokenExpiresAt: grant.refreshTokenExpiresAt.toISOString()
  });
}

function parseGrant(value: string): GithubUserGrant {
  const parsed = tokenGrantSchema.parse(JSON.parse(value));
  return {
    accessToken: parsed.accessToken,
    refreshToken: parsed.refreshToken,
    accessTokenExpiresAt: new Date(parsed.accessTokenExpiresAt),
    refreshTokenExpiresAt: new Date(parsed.refreshTokenExpiresAt)
  };
}

function connectionEnvelope(connection: WorkSourceConnection): WorkSourceSecretEnvelope {
  return {
    authTag: connection.secretAuthTag,
    ciphertext: connection.secretCiphertext,
    keyVersion: connection.secretKeyVersion,
    nonce: connection.secretNonce
  };
}

function transientRetry(
  connection: WorkSourceConnection,
  error: unknown,
  now = new Date()
): { consecutiveFailures: number; notBefore: Date; reason: string } {
  const consecutiveFailures = Math.min(connection.consecutiveFailures + 1, 1_000);
  if (error instanceof GithubProviderError && error.code === "rate_limited") {
    return {
      consecutiveFailures,
      notBefore: error.retryAt ?? new Date(now.getTime() + 60_000),
      reason: "rate_limited"
    };
  }
  const exponent = Math.min(consecutiveFailures - 1, 8);
  const backoff = Math.min(TRANSIENT_RETRY_BASE_MS * 2 ** exponent, TRANSIENT_RETRY_MAX_MS);
  const jitter = (randomBytes(2).readUInt16BE(0) / 65_535) * backoff * 0.25;
  return {
    consecutiveFailures,
    notBefore: new Date(now.getTime() + backoff + jitter),
    reason: consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD ? "circuit_open" : "sync_failed"
  };
}

function oauthCompletionFailureReason(error: unknown): string {
  if (error instanceof GithubProviderError) return error.failureReason ?? error.code;
  if (error instanceof WorkSourceConflictError) {
    return error.reason === "conflict" ? "conflict" : "source_identity_conflict";
  }
  if (error instanceof GithubWorkSourceServiceError) return error.code;
  if (error instanceof z.ZodError) return "invalid_response";
  return "internal_error";
}

function logGithubOauthCompletion(
  outcome: "cancelled" | "connected" | "error",
  stage: GithubOauthCompletionStage,
  error?: unknown
): void {
  const event = {
    event: "github_oauth_completion",
    outcome,
    stage,
    ...(error ? { reason: oauthCompletionFailureReason(error) } : {})
  };
  if (outcome === "error") console.error("github_oauth_completion", event);
  else console.info("github_oauth_completion", event);
}

function logGithubRefreshFailure(stage: GithubRefreshStage, error: unknown): void {
  console.error("github_work_source_refresh_failed", {
    event: "github_work_source_refresh_failed",
    stage,
    reason: oauthCompletionFailureReason(error)
  });
}

function withGithubSourceIdentityDigest(
  ownerId: string,
  item: GithubWorkItem
): GithubWorkItem & { sourceIdentityDigest: string } {
  try {
    return {
      ...item,
      sourceIdentityDigest: createIntegrationSourceIdentityDigestV1({
        ownerId,
        identity: {
          provider: "github",
          providerInstanceId: "github.com",
          resourceType: item.itemKind,
          immutableResourceId: item.itemNodeId
        }
      })
    };
  } catch (error) {
    throw new GithubProviderError(
      "provider_response",
      "GitHub returned an invalid work item identity.",
      { cause: error, failureReason: "invalid_response" }
    );
  }
}

function githubWorkItemIdentityKey(item: Pick<GithubWorkItem, "itemKind" | "itemNodeId">): string {
  return `${item.itemKind}\0${item.itemNodeId}`;
}

function mergeGithubWorkItems(
  discoveredItems: readonly GithubWorkItem[],
  repairItems: readonly GithubWorkItem[]
): GithubWorkItem[] {
  const itemsByIdentity = new Map<string, GithubWorkItem>();
  for (const item of [...discoveredItems, ...repairItems]) {
    const key = githubWorkItemIdentityKey(item);
    const retained = itemsByIdentity.get(key);
    if (!retained || item.providerUpdatedAt >= retained.providerUpdatedAt) {
      itemsByIdentity.set(key, item);
    }
  }
  return [...itemsByIdentity.values()];
}

function cookieValue(
  ownerId: string,
  connectionId: string,
  payload: z.output<typeof oauthPayloadSchema>,
  config: WorkSourceConfig
): string {
  const envelope = encryptWorkSourceSecret(
    JSON.stringify(payload),
    { ownerId, connectionId, purpose: "oauth-transaction" },
    config.secrets!.credentialKeys
  );
  return Buffer.from(JSON.stringify({ connectionId, envelope }), "utf8").toString("base64url");
}

function parseCookie(
  ownerId: string,
  raw: string,
  config: WorkSourceConfig
): z.output<typeof oauthPayloadSchema> {
  const cookie = oauthCookieSchema.parse(
    JSON.parse(Buffer.from(raw, "base64url").toString("utf8"))
  );
  return oauthPayloadSchema.parse(
    JSON.parse(
      decryptWorkSourceSecret(
        cookie.envelope,
        { ownerId, connectionId: cookie.connectionId, purpose: "oauth-transaction" },
        config.secrets!.credentialKeys
      )
    )
  );
}

function cookieHeader(value: string, secure: boolean): string {
  return `${OAUTH_COOKIE}=${value}; Path=/api/integrations/github/callback; HttpOnly; SameSite=Lax; Max-Age=600${secure ? "; Secure" : ""}`;
}

export function clearGithubOauthCookie(secure: boolean): string {
  return `${OAUTH_COOKIE}=; Path=/api/integrations/github/callback; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
}

export function githubOauthCookie(request: Request): string | null {
  const cookies = request.headers.get("cookie") ?? "";
  for (const entry of cookies.split(";")) {
    const [name, ...parts] = entry.trim().split("=");
    if (name === OAUTH_COOKIE) return parts.join("=") || null;
  }
  return null;
}

export function createGithubWorkSourceService(
  repository: WorkSourceRepository = createWorkSourceRepository(),
  fetchProvider: typeof fetch = fetch
) {
  async function persistGrant(
    ownerId: string,
    connectionId: string,
    reconnectConnectionId: string | null,
    identity: GithubIdentity,
    grant: GithubUserGrant,
    config: WorkSourceConfig,
    options: { preserveRefreshState?: boolean } = {}
  ): Promise<string> {
    const providerIdentities = workSourceIdentityHashes(identity.id, config.secrets!.identityKeys);
    const providerIdentity = providerIdentities[0];
    if (!providerIdentity) throw new Error("The active work-source identity key is unavailable.");
    const claimed = await repository.getConnectionByProviderSubjectHashes(providerIdentities);
    if (claimed && claimed.ownerId !== ownerId) {
      throw new WorkSourceConflictError(
        "This GitHub identity is already connected to another Uredan account."
      );
    }
    let effectiveConnectionId: string;
    if (reconnectConnectionId) {
      const intended = await repository.getConnection(ownerId, reconnectConnectionId);
      if (!intended) {
        throw new WorkSourceConflictError("The GitHub connection changed. Refresh and try again.");
      }
      if (!claimed || claimed.id !== intended.id) {
        throw new WorkSourceConflictError(
          "The authorized GitHub identity does not match the account being reconnected."
        );
      }
      effectiveConnectionId = intended.id;
    } else {
      effectiveConnectionId = claimed?.id ?? connectionId;
    }
    const secret = encryptWorkSourceSecret(
      serializeGrant(grant),
      { ownerId, connectionId: effectiveConnectionId, purpose: "provider-token" },
      config.secrets!.credentialKeys
    );
    await repository.confirmConnection(ownerId, {
      connectionId: effectiveConnectionId,
      providerSubjectHash: providerIdentity.hash,
      providerSubjectKeyVersion: providerIdentity.keyVersion,
      providerSubjectCandidates: providerIdentities,
      requireExisting: reconnectConnectionId !== null,
      ...options,
      displayLogin: identity.login,
      secret,
      accessTokenExpiresAt: grant.accessTokenExpiresAt,
      refreshTokenExpiresAt: grant.refreshTokenExpiresAt
    });
    return effectiveConnectionId;
  }

  async function usableGrant(
    ownerId: string,
    connection: WorkSourceConnection,
    config: WorkSourceConfig
  ): Promise<GithubUserGrant> {
    let grant = parseGrant(
      decryptWorkSourceSecret(
        connectionEnvelope(connection),
        { ownerId, connectionId: connection.id, purpose: "provider-token" },
        config.secrets!.credentialKeys
      )
    );
    if (grant.refreshTokenExpiresAt <= new Date()) {
      await repository.markConnectionStatus(
        ownerId,
        connection.id,
        "needs_reconnect",
        "token_expired"
      );
      throw new GithubWorkSourceServiceError(
        "unavailable",
        "GitHub authorization must be renewed."
      );
    }
    if (grant.accessTokenExpiresAt.getTime() <= Date.now() + 60_000) {
      if (config.github?.mode !== "live") return grant;
      grant = await refreshGithubGrant(fetchProvider, config.github, grant.refreshToken);
      const secret = encryptWorkSourceSecret(
        serializeGrant(grant),
        { ownerId, connectionId: connection.id, purpose: "provider-token" },
        config.secrets!.credentialKeys
      );
      const updated = await repository.updateConnectionGrant(ownerId, connection.id, {
        secret,
        accessTokenExpiresAt: grant.accessTokenExpiresAt,
        refreshTokenExpiresAt: grant.refreshTokenExpiresAt
      });
      if (!updated) {
        throw new GithubWorkSourceServiceError("not_found", "GitHub account not found.");
      }
    }
    return grant;
  }

  return {
    async beginAuthorization(input: {
      ownerId: string;
      sessionId: string;
      canWrite: boolean;
      connectionId?: string;
    }): Promise<{ authorizationUrl: string; setCookie: string }> {
      if (!input.canWrite)
        throw new GithubWorkSourceServiceError("read_only", "Read-only planner.");
      const config = resolveWorkSourceConfig();
      if (!resolveWorkSourceRolloutState(process.env, input.ownerId).available || !config.github) {
        throw new GithubWorkSourceServiceError("unavailable", "GitHub integration is unavailable.");
      }
      const connectionId = z.uuid().parse(input.connectionId ?? randomUUID());
      if (input.connectionId && !(await repository.getConnection(input.ownerId, connectionId))) {
        throw new GithubWorkSourceServiceError("not_found", "GitHub account not found.");
      }
      const state = `${input.connectionId ? "r." : "a_"}${randomBytes(32).toString("base64url")}`;
      const verifier = randomBytes(48).toString("base64url");
      const payload = oauthPayloadSchema.parse({
        connectionId,
        state,
        verifier,
        sessionHash: keyDigest("oauth-session", input.sessionId, config.secrets!.identityKeys),
        expiresAt: new Date(Date.now() + OAUTH_TTL_MS).toISOString()
      });
      const secure = config.appOrigin.startsWith("https://");
      const authorizationUrl =
        config.github.mode === "mock"
          ? `${config.github.callbackUrl}?state=${encodeURIComponent(state)}&code=mock`
          : buildGithubAuthorizationUrl(config.github, state, verifier);
      return {
        authorizationUrl,
        setCookie: cookieHeader(cookieValue(input.ownerId, connectionId, payload, config), secure)
      };
    },

    async completeAuthorization(input: {
      ownerId: string;
      sessionId: string;
      state: string;
      code: string | null;
      error: string | null;
      oauthCookie: string | null;
    }): Promise<{ kind: "connected" | "cancelled" | "error"; accountId: string | null }> {
      let stage: GithubOauthCompletionStage = "token_exchange";
      try {
        const config = resolveWorkSourceConfig();
        if (!config.github || !input.oauthCookie) {
          throw new GithubWorkSourceServiceError("invalid_request", "Missing OAuth transaction.");
        }
        const payload = parseCookie(input.ownerId, input.oauthCookie, config);
        if (
          payload.expiresAt <= new Date().toISOString() ||
          !safeEqual(payload.state, input.state) ||
          !keyDigests("oauth-session", input.sessionId, config.secrets!.identityKeys).some(
            ({ hash }) => safeEqual(payload.sessionHash, hash)
          )
        ) {
          throw new GithubWorkSourceServiceError("invalid_request", "Invalid OAuth transaction.");
        }
        if (input.error || !input.code) {
          logGithubOauthCompletion("cancelled", stage);
          return { kind: "cancelled", accountId: null };
        }
        const intent = oauthStateIntent(payload.state);
        let reconnectConnectionId = intent === "reconnect" ? payload.connectionId : null;
        if (intent === "legacy") {
          const legacyTarget = await repository.getConnection(input.ownerId, payload.connectionId);
          if (!legacyTarget) {
            throw new GithubWorkSourceServiceError(
              "invalid_request",
              "The OAuth transaction must be restarted after the integration update."
            );
          }
          reconnectConnectionId = legacyTarget.id;
        }
        const grant: GithubUserGrant =
          config.github.mode === "mock"
            ? {
                accessToken: "mock-access-token",
                refreshToken: "mock-refresh-token",
                accessTokenExpiresAt: new Date(Date.now() + 8 * 60 * 60_000),
                refreshTokenExpiresAt: new Date(Date.now() + 180 * 24 * 60 * 60_000)
              }
            : await exchangeGithubCode(fetchProvider, config.github, input.code, payload.verifier);
        stage = "identity";
        const identity =
          config.github.mode === "mock"
            ? { id: `local-${input.ownerId}`, login: "uredan-local" }
            : await getGithubIdentity(fetchProvider, grant.accessToken);
        stage = "persistence";
        const connectionId = await persistGrant(
          input.ownerId,
          payload.connectionId,
          reconnectConnectionId,
          identity,
          grant,
          config
        );
        stage = "discovery";
        await this.refresh(input.ownerId, connectionId);
        logGithubOauthCompletion("connected", stage);
        return { kind: "connected", accountId: connectionId };
      } catch (error) {
        logGithubOauthCompletion("error", stage, error);
        if (error instanceof WorkSourceConflictError) {
          throw new GithubWorkSourceServiceError("conflict", error.message);
        }
        if (error instanceof GithubWorkSourceServiceError) throw error;
        return { kind: "error", accountId: null };
      }
    },

    async accounts(ownerId: string, readOnly: boolean): Promise<GithubAccountsState> {
      const rollout = resolveWorkSourceRolloutState(process.env, ownerId);
      if (!rollout.enabled) {
        return { enabled: false, available: false, readOnly, installationUrl: null, accounts: [] };
      }
      let installationUrl: string | null = null;
      try {
        const config = resolveWorkSourceConfig();
        installationUrl = config.github
          ? `https://github.com/apps/${config.github.appSlug}/installations/new`
          : null;
      } catch {
        installationUrl = null;
      }
      const [connections, installations] = await Promise.all([
        repository.listConnections(ownerId),
        repository.listInstallations(ownerId)
      ]);
      return {
        enabled: true,
        available: rollout.available,
        readOnly,
        installationUrl,
        accounts: connections.map((connection) => ({
          id: connection.id,
          provider: "github" as const,
          label: connection.displayLogin,
          status: connection.status,
          statusReason: connection.statusReason,
          lastConfirmedAt: connection.lastConfirmedAt?.toISOString() ?? null,
          installations: installations
            .filter((installation) => installation.connectionId === connection.id)
            .map((installation) => ({
              accountLabel: installation.accountLabel,
              repositorySelection: installation.repositorySelection,
              repositoryCount: installation.repositoryCount,
              status: installation.status,
              lastConfirmedAt: installation.lastConfirmedAt?.toISOString() ?? null
            }))
        }))
      };
    },

    async refresh(
      ownerId: string,
      connectionId: string,
      options: { background?: boolean; claimed?: boolean } = {}
    ): Promise<void> {
      const config = resolveWorkSourceConfig();
      if (
        !config.github ||
        (!options.background && !resolveWorkSourceRolloutState(process.env, ownerId).available)
      ) {
        throw new GithubWorkSourceServiceError("unavailable", "GitHub integration is unavailable.");
      }
      const connection = await repository.getConnection(ownerId, connectionId);
      if (!connection)
        throw new GithubWorkSourceServiceError("not_found", "GitHub account not found.");
      if (!options.claimed) {
        await repository.markConnectionStatus(ownerId, connectionId, "syncing", null);
      }
      let stage: GithubRefreshStage = "grant";
      try {
        if (config.github.mode === "mock") {
          stage = "installation_persistence";
          const installationHash =
            (await repository.getInstallationHash(ownerId, connectionId, "1")) ??
            keyDigest("github-installation", "local-installation", config.secrets!.identityKeys);
          await repository.replaceInstallations(ownerId, connectionId, [
            {
              installationId: "1",
              installationHash,
              accountLabel: "uredan-local",
              repositorySelection: "selected",
              repositoryCount: 1
            }
          ]);
          stage = "work_persistence";
          const items: GithubWorkItem[] = [
            {
              repositoryNodeId: "R_local",
              itemNodeId: "I_local_1",
              repositoryOwner: "uredan-local",
              repositoryName: "tasks",
              itemNumber: 1,
              itemKind: "issue",
              title: "Review the GitHub work-source integration",
              lifecycleState: "open",
              externalUrl: "https://github.com/uredan-local/tasks/issues/1",
              providerUpdatedAt: new Date(),
              relationship: "assigned"
            },
            {
              repositoryNodeId: "R_local",
              itemNodeId: "D_local_1",
              repositoryOwner: "uredan-local",
              repositoryName: "tasks",
              itemNumber: 2,
              itemKind: "discussion" as const,
              title: "Decide the GitHub Discussions capture path",
              lifecycleState: "open" as const,
              externalUrl: "https://github.com/uredan-local/tasks/discussions/2",
              providerUpdatedAt: new Date(),
              relationship: "author" as const
            }
          ];
          await repository.replaceInstallationItems(
            ownerId,
            connectionId,
            installationHash,
            items.map((item) => withGithubSourceIdentityDigest(ownerId, item))
          );
        } else {
          const grant = await usableGrant(ownerId, connection, config);
          if (
            connection.providerSubjectKeyVersion !== config.secrets!.identityKeys.activeKeyVersion
          ) {
            stage = "identity";
            const identity = await getGithubIdentity(fetchProvider, grant.accessToken);
            await persistGrant(ownerId, connectionId, connectionId, identity, grant, config, {
              preserveRefreshState: true
            });
          }
          stage = "installation_discovery";
          const installations = await listGithubInstallations(fetchProvider, grant.accessToken);
          const installationRows = [];
          const cohorts: Array<{
            installationHash: string;
            token: string;
            repositories: Awaited<ReturnType<typeof listGithubRepositories>>;
          }> = [];
          for (const installation of installations) {
            const installationHash =
              (await repository.getInstallationHash(ownerId, connectionId, installation.id)) ??
              githubInstallationIdentityHash(installation.id, config);
            if (installation.suspended) {
              installationRows.push({
                installationId: installation.id,
                installationHash,
                accountLabel: installation.accountLabel,
                repositorySelection: installation.repositorySelection,
                repositoryCount: 0,
                status: "unavailable" as const
              });
              continue;
            }
            stage = "installation_token";
            const token = await createGithubInstallationToken(
              fetchProvider,
              config.github as GithubLiveConfig,
              installation.id
            );
            stage = "repository_discovery";
            const repositories = await listGithubRepositories(fetchProvider, token.token);
            installationRows.push({
              installationId: installation.id,
              installationHash,
              accountLabel: installation.accountLabel,
              repositorySelection: installation.repositorySelection,
              repositoryCount: repositories.length,
              status: "healthy" as const
            });
            cohorts.push({ installationHash, token: token.token, repositories });
          }
          stage = "installation_persistence";
          await repository.replaceInstallations(ownerId, connectionId, installationRows);
          for (const cohort of cohorts) {
            stage = "work_discovery";
            const discoveredItems = (
              await mapWithConcurrency(cohort.repositories, 4, (repository) =>
                listGithubRepositoryWork(
                  fetchProvider,
                  cohort.token,
                  repository,
                  connection.displayLogin,
                  { includeDiscussions: true }
                )
              )
            ).flat();
            stage = "work_repair_discovery";
            const repairCandidates = await repository.listInstallationLinkRepairCandidates(
              ownerId,
              connectionId,
              cohort.installationHash,
              {
                limit: LINK_REPAIR_CANDIDATE_LIMIT,
                repositoryNodeIds: cohort.repositories.map(({ nodeId }) => nodeId)
              }
            );
            const discoveredIdentities = new Set(
              discoveredItems.map((item) => githubWorkItemIdentityKey(item))
            );
            const repositoriesByNodeId = new Map(
              cohort.repositories.map((repository) => [repository.nodeId, repository] as const)
            );
            const repairTargets = repairCandidates.flatMap((candidate) => {
              if (discoveredIdentities.has(githubWorkItemIdentityKey(candidate))) return [];
              const repository = repositoriesByNodeId.get(candidate.repositoryNodeId);
              return repository ? [{ candidate, repository }] : [];
            });
            stage = "work_repair_fetch";
            const repairResults = await mapWithConcurrency(repairTargets, 4, async (target) => {
              try {
                return await getGithubRepositoryWorkItem(
                  fetchProvider,
                  cohort.token,
                  target.repository,
                  connection.displayLogin,
                  {
                    itemNodeId: target.candidate.itemNodeId,
                    itemNumber: target.candidate.itemNumber,
                    itemKind: target.candidate.itemKind
                  }
                );
              } catch (error) {
                if (error instanceof GithubProviderError && error.code === "resource_unavailable") {
                  return null;
                }
                throw error;
              }
            });
            const repairItems = repairResults.filter(
              (item): item is GithubWorkItem => item !== null
            );
            const skippedRepairItemIds = repairResults.flatMap((item, index) =>
              item === null ? [repairTargets[index]!.candidate.itemId] : []
            );
            const skippedRepairItems = repairResults.length - repairItems.length;
            if (skippedRepairItems > 0) {
              console.info("github_work_source_link_repair_skipped", {
                event: "github_work_source_link_repair_skipped",
                reason: "resource_unavailable",
                count: skippedRepairItems
              });
            }
            const items = mergeGithubWorkItems(discoveredItems, repairItems);
            stage = "work_persistence";
            const observations = items.map((item) => withGithubSourceIdentityDigest(ownerId, item));
            if (skippedRepairItemIds.length > 0) {
              await repository.replaceInstallationItems(
                ownerId,
                connectionId,
                cohort.installationHash,
                observations,
                undefined,
                skippedRepairItemIds
              );
            } else {
              await repository.replaceInstallationItems(
                ownerId,
                connectionId,
                cohort.installationHash,
                observations
              );
            }
          }
        }
        stage = "connection_persistence";
        await repository.markConnectionStatus(ownerId, connectionId, "healthy", null);
      } catch (error) {
        logGithubRefreshFailure(stage, error);
        const reconnect =
          error instanceof GithubProviderError && error.code === "reconnect_required";
        const identityConflict =
          error instanceof WorkSourceConflictError && error.reason !== "conflict";
        const retry = reconnect || identityConflict ? null : transientRetry(connection, error);
        await repository.markConnectionStatus(
          ownerId,
          connectionId,
          reconnect ? "needs_reconnect" : identityConflict ? "unavailable" : "stale",
          reconnect
            ? "token_expired"
            : identityConflict
              ? "source_identity_conflict"
              : retry!.reason,
          new Date(),
          retry
        );
        throw new GithubWorkSourceServiceError("unavailable", "GitHub refresh failed.", {
          cause: error
        });
      }
    },

    async reconcileDue(limit = 8): Promise<{ claimed: number; synced: number; failed: number }> {
      const targets = await repository.claimScheduledRefreshTargets({ limit });
      const outcomes = await Promise.allSettled(
        targets.map((target) =>
          this.refresh(target.ownerId, target.connectionId, { background: true, claimed: true })
        )
      );
      const synced = outcomes.filter(({ status }) => status === "fulfilled").length;
      return { claimed: targets.length, synced, failed: outcomes.length - synced };
    },

    async maintenance(): Promise<Awaited<ReturnType<WorkSourceRepository["maintenance"]>>> {
      return repository.maintenance();
    },

    hasScheduledRefreshDueBy(deadline: Date): Promise<boolean> {
      return repository.hasScheduledRefreshDueBy(deadline);
    },

    async accountDeletion(ownerId: string): Promise<{ remoteUnconfirmed: number }> {
      const connections = await repository.listConnections(ownerId);
      let remoteUnconfirmed = 0;
      // Owner projection updates intentionally serialize. Disconnect accounts
      // in order so account deletion cannot race its own cleanup transactions.
      for (const connection of connections) {
        const outcome = await this.disconnect(ownerId, connection.id);
        if (outcome.remoteRevocation === "unconfirmed") remoteUnconfirmed += 1;
      }
      return { remoteUnconfirmed };
    },

    async disconnect(
      ownerId: string,
      connectionId: string
    ): Promise<{ remoteRevocation: "confirmed" | "unconfirmed" }> {
      const connection = await repository.getConnection(ownerId, connectionId);
      if (!connection) {
        throw new GithubWorkSourceServiceError("not_found", "GitHub account not found.");
      }
      // Local cleanup is authoritative and may fail fast behind the owner
      // projection gate. Never revoke the provider grant unless that cleanup
      // committed, otherwise a retry would retain an unusable connection.
      if (!(await repository.disconnect(ownerId, connectionId))) {
        throw new GithubWorkSourceServiceError("not_found", "GitHub account not found.");
      }
      let remoteRevocation: "confirmed" | "unconfirmed" = "unconfirmed";
      try {
        const config = resolveWorkSourceConfig();
        if (config.github?.mode === "mock") {
          remoteRevocation = "confirmed";
        } else if (config.github?.mode === "live" && config.secrets) {
          const grant = parseGrant(
            decryptWorkSourceSecret(
              connectionEnvelope(connection),
              { ownerId, connectionId, purpose: "provider-token" },
              config.secrets.credentialKeys
            )
          );
          if (await revokeGithubGrant(fetchProvider, config.github, grant.accessToken)) {
            remoteRevocation = "confirmed";
          }
        }
      } catch {
        remoteRevocation = "unconfirmed";
      }
      return { remoteRevocation };
    }
  };
}

export async function revokeGithubConnectionsForAccountDeletion(
  ownerId: string
): Promise<{ remoteUnconfirmed: number }> {
  return createGithubWorkSourceService().accountDeletion(ownerId);
}
