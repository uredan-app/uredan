import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import {
  decideSlackUserBindingV1,
  evaluateSlackBotGrantV1,
  parseSlackOAuthCallbackV1,
  planSlackBindingDisconnectV1,
  projectSlackIdentityTokenResponseV1,
  projectSlackIdentityUserInfoV1,
  projectSlackInstallationAccessResponseV1,
  projectSlackLifecycleEventV1,
  SlackCredentialV1,
  slackCandidateInstallationKeysV1,
  type slackAuthorizationOutcomeKindsV1,
  slackCaptureOnlyCapabilitiesV1,
  slackInstallationIdentitySchemaV1,
  slackInstallationKeyV1,
  SlackProviderContractErrorV1,
  slackRemoteRevocationOutcomeV1,
  createSlackIdentityAuthorizationUrlV1,
  createSlackInstallAuthorizationUrlV1,
  verifySlackRequestV1,
  type SlackCapabilityIdV1,
  type SlackHealthV1,
  type SlackInstallationStateV1,
  type SlackUserBindingStateV1
} from "@uredan/application";
import {
  createSlackIntegrationRepository,
  SlackIntegrationRepositoryError,
  type SlackIdentityCandidates,
  type SlackInstallationRow,
  type SlackIntegrationRepository,
  type SlackSecretColumns,
  type SlackUserBindingRow
} from "@uredan/db";
import { z } from "zod";

import { annotateRouteTelemetry } from "./route-telemetry";
import {
  resolveSlackIntegrationConfig,
  resolveSlackIntegrationSecretsForCleanup,
  resolveSlackRolloutState,
  type SlackIntegrationConfig,
  type SlackIntegrationEnvironment,
  type SlackIntegrationSecrets
} from "./slack-integration-config";
import {
  createSlackProviderTransport,
  SlackProviderTransportError,
  type SlackProviderTransport
} from "./slack-provider";
import {
  decryptWorkSourceSecret,
  encryptWorkSourceSecret,
  type WorkSourceSecretKeyring
} from "./work-source-secret-envelope";

export type SlackLinkHealth = SlackHealthV1;

export type SlackWorkspaceBinding = Readonly<{
  id: string;
  workspaceLabel: string;
  organizationInstall: boolean;
  health: SlackLinkHealth;
  state: "permission_required" | "stale" | "disconnected" | null;
  statusReason: string | null;
  linkState: "linked" | "revoked";
  grantedCapabilities: readonly SlackCapabilityIdV1[];
  retainedUnusedScopes: readonly string[];
  lastSuccessfulAction: "linked" | "reconnected";
  lastSuccessfulActionAt: string;
}>;

export type SlackAccountsState = Readonly<{
  enabled: boolean;
  available: boolean;
  readOnly: boolean;
  workspaces: SlackWorkspaceBinding[];
}>;

export type SlackAuthorizationOutcome = Readonly<{
  kind: (typeof slackAuthorizationOutcomeKindsV1)[number];
  bindingId: string | null;
}>;

export class SlackIntegrationServiceError extends Error {
  constructor(
    readonly code:
      "conflict" | "invalid_request" | "not_found" | "rate_limited" | "read_only" | "unavailable",
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "SlackIntegrationServiceError";
  }
}

export type SlackProviderEventResult =
  Readonly<{ kind: "challenge"; challenge: string }> | Readonly<{ kind: "accepted" }>;

type Dependencies = Readonly<{
  environment?: SlackIntegrationEnvironment;
  repository?: SlackIntegrationRepository;
  transport?: SlackProviderTransport;
  now?: () => Date;
  randomBytes?: (size: number) => Buffer;
}>;

const healthRank: Record<SlackHealthV1, number> = {
  healthy: 0,
  degraded: 1,
  reauthorization_required: 2,
  revoked: 3
};

const installationSecretSchema = z
  .object({
    identity: z.object({
      appId: z.string(),
      enterpriseId: z.string().nullable(),
      teamId: z.string().nullable(),
      isEnterpriseInstall: z.boolean()
    }),
    botUserId: z.string().regex(/^[UW][A-Z0-9]{2,30}$/),
    accessToken: z.string().min(1).max(4_096),
    refreshToken: z.string().min(1).max(4_096).nullable()
  })
  .strict();
type InstallationSecret = z.output<typeof installationSecretSchema>;

const oauthPayloadSchema = z
  .object({
    nonce: z
      .string()
      .regex(/^[A-Za-z0-9_-]{43}$/)
      .nullable()
  })
  .strict();

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

/**
 * Keyed identity hashes, active key first, so a lookup survives key rotation
 * and no raw Slack or session identifier reaches the database.
 */
function identityCandidates(
  kind: "installation" | "slack_user" | "oauth_session",
  value: string,
  keyring: WorkSourceSecretKeyring
): SlackIdentityCandidates {
  const versions = [
    keyring.activeKeyVersion,
    ...[...keyring.keys.keys()]
      .filter((version) => version !== keyring.activeKeyVersion)
      .sort((left, right) => left.localeCompare(right))
  ];
  return versions.map((keyVersion) => ({
    hash: createHmac("sha256", keyring.keys.get(keyVersion)!)
      .update("uredan-slack-identity-v1")
      .update(`\0${kind}\0`)
      .update(value)
      .digest("hex"),
    keyVersion
  }));
}

function installationContext(installationHash: string) {
  return {
    ownerId: "slack-installation",
    connectionId: installationHash,
    purpose: "provider-token" as const
  };
}

function secretColumns(envelope: {
  ciphertext: string;
  nonce: string;
  authTag: string;
  keyVersion: string;
}): SlackSecretColumns {
  return {
    ciphertext: envelope.ciphertext,
    nonce: envelope.nonce,
    authTag: envelope.authTag,
    keyVersion: envelope.keyVersion
  };
}

function readInstallationSecret(
  row: SlackInstallationRow,
  keyring: WorkSourceSecretKeyring
): InstallationSecret | null {
  if (!row.secretCiphertext || !row.secretNonce || !row.secretAuthTag || !row.secretKeyVersion) {
    return null;
  }
  return installationSecretSchema.parse(
    JSON.parse(
      decryptWorkSourceSecret(
        {
          ciphertext: row.secretCiphertext,
          nonce: row.secretNonce,
          authTag: row.secretAuthTag,
          keyVersion: row.secretKeyVersion
        },
        installationContext(row.installationHash),
        keyring
      )
    )
  );
}

function installationState(
  row: SlackInstallationRow,
  secret: InstallationSecret
): SlackInstallationStateV1 {
  const identity = slackInstallationIdentitySchemaV1.parse(secret.identity);
  return {
    key: slackInstallationKeyV1(identity),
    identity,
    botUserId: secret.botUserId,
    grantedScopes: evaluateSlackBotGrantV1(row.grantedScopes, slackCaptureOnlyCapabilitiesV1)
      .grantedScopes,
    health: row.health
  };
}

function bindingState(
  row: SlackUserBindingRow,
  installationKey: string,
  slackUserId: string
): SlackUserBindingStateV1 {
  return {
    id: row.id,
    ownerId: row.ownerId,
    installationKey,
    slackUserId,
    health: row.health
  };
}

function reasonFor(error: unknown): string {
  if (error instanceof SlackProviderContractErrorV1) return error.code;
  if (error instanceof SlackProviderTransportError) return error.code;
  if (error instanceof SlackIntegrationRepositoryError) return error.code;
  if (error instanceof SlackIntegrationServiceError) return error.code;
  if (error instanceof z.ZodError) return "invalid_response";
  return "internal_error";
}

function recordFailure(phase: string, error: unknown): void {
  annotateRouteTelemetry({ provider: "slack", phase, reason: reasonFor(error) });
}

function outcomeForContractError(error: SlackProviderContractErrorV1): SlackAuthorizationOutcome {
  const kind =
    error.code === "wrong_workspace"
      ? "wrong_workspace"
      : error.code === "missing_scope" || error.code === "unexpected_scope"
        ? "permission_required"
        : "error";
  return { kind, bindingId: null };
}

export function createSlackIntegrationService(dependencies: Dependencies = {}) {
  const environment = dependencies.environment ?? process.env;
  const repository = dependencies.repository ?? createSlackIntegrationRepository();
  const now = dependencies.now ?? (() => new Date());
  const bytes = dependencies.randomBytes ?? randomBytes;

  function config(): SlackIntegrationConfig {
    try {
      return resolveSlackIntegrationConfig(environment);
    } catch (error) {
      recordFailure("configuration", error);
      throw new SlackIntegrationServiceError("unavailable", "Slack is unavailable.", {
        cause: error
      });
    }
  }

  function enabledProvider(ownerId: string) {
    const resolved = config();
    if (
      !resolved.provider ||
      !resolved.secrets ||
      !resolveSlackRolloutState(environment, ownerId).available
    ) {
      throw new SlackIntegrationServiceError("unavailable", "Slack is unavailable.");
    }
    return { provider: resolved.provider, secrets: resolved.secrets };
  }

  function transportFor(provider: NonNullable<SlackIntegrationConfig["provider"]>) {
    return (
      dependencies.transport ??
      createSlackProviderTransport({
        clientId: provider.clientId,
        clientSecret: provider.clientSecret,
        redirectUri: provider.callbackUrl
      })
    );
  }

  function projectBinding(
    binding: SlackUserBindingRow,
    installation: SlackInstallationRow
  ): SlackWorkspaceBinding {
    const grant = evaluateSlackBotGrantV1(
      installation.grantedScopes.length > 0 ? installation.grantedScopes : ["commands"],
      slackCaptureOnlyCapabilitiesV1
    );
    const health =
      healthRank[installation.health] >= healthRank[binding.health]
        ? installation.health
        : binding.health;
    return {
      id: binding.id,
      workspaceLabel: installation.workspaceLabel,
      organizationInstall: installation.isEnterpriseInstall,
      health,
      state:
        health === "revoked"
          ? "disconnected"
          : installation.state === "connecting"
            ? null
            : installation.state,
      statusReason: binding.statusReason ?? installation.statusReason,
      linkState: binding.revokedAt ? "revoked" : "linked",
      grantedCapabilities: installation.revokedAt ? [] : grant.availableCapabilities,
      retainedUnusedScopes: installation.revokedAt ? [] : grant.retainedUnusedScopes,
      lastSuccessfulAction: binding.lastAction,
      lastSuccessfulActionAt: binding.lastActionAt.toISOString()
    };
  }

  async function installationHashesForBinding(
    secrets: SlackIntegrationSecrets,
    installation: SlackInstallationRow,
    key: string
  ): Promise<boolean> {
    return identityCandidates("installation", key, secrets.identityKeys).some(({ hash }) =>
      safeEqual(hash, installation.installationHash)
    );
  }

  async function bindAuthorizedUser(input: {
    ownerId: string;
    secrets: SlackIntegrationSecrets;
    installation: SlackInstallationRow;
    state: SlackInstallationStateV1;
    slackUserId: string;
    identity: { userId: string; teamId: string; enterpriseId: string | null };
    expectedBinding: SlackUserBindingRow | null;
  }): Promise<SlackAuthorizationOutcome> {
    const userCandidates = identityCandidates(
      "slack_user",
      `${input.state.key}/user/${input.slackUserId}`,
      input.secrets.identityKeys
    );
    if (
      input.expectedBinding &&
      !userCandidates.some(({ hash }) => safeEqual(hash, input.expectedBinding!.slackUserHash))
    ) {
      return { kind: "wrong_account", bindingId: null };
    }
    const existingRow = await repository.findActiveBinding(input.installation.id, userCandidates);
    const decision = decideSlackUserBindingV1({
      ownerId: input.ownerId,
      identity: input.identity,
      installation: input.state,
      existingBinding: existingRow
        ? bindingState(existingRow, input.state.key, input.slackUserId)
        : null,
      expected: null
    });
    if (decision.kind === "not_installed") return { kind: "not_installed", bindingId: null };
    if (decision.kind === "bound_elsewhere") return { kind: "bound_elsewhere", bindingId: null };
    if (decision.kind === "already_bound") {
      await repository.touchBinding({
        ownerId: input.ownerId,
        bindingId: decision.bindingId,
        now: now()
      });
      return {
        kind: input.expectedBinding ? "connected" : "already_connected",
        bindingId: decision.bindingId
      };
    }
    // A new link after an uninstall replaces this owner's revoked binding for
    // the same Slack user instead of leaving a stale duplicate in Settings.
    const hashes = new Set(userCandidates.map(({ hash }) => hash));
    for (const { binding } of await repository.listOwnerBindings(input.ownerId)) {
      if (
        binding.revokedAt &&
        binding.installationId === input.installation.id &&
        hashes.has(binding.slackUserHash)
      ) {
        await repository.deleteOwnerBinding(input.ownerId, binding.id);
      }
    }
    const created = await repository.createBinding({
      ownerId: input.ownerId,
      installationId: input.installation.id,
      slackUser: userCandidates,
      now: now()
    });
    return { kind: "connected", bindingId: created.id };
  }

  async function completeInstall(input: {
    ownerId: string;
    secrets: SlackIntegrationSecrets;
    provider: NonNullable<SlackIntegrationConfig["provider"]>;
    code: string;
    expectedBinding: { binding: SlackUserBindingRow; installation: SlackInstallationRow } | null;
  }): Promise<SlackAuthorizationOutcome> {
    const timestamp = now();
    const body = await transportFor(input.provider).exchangeInstallCode(input.code);
    const grant = projectSlackInstallationAccessResponseV1(body, {
      appId: input.provider.appId,
      enabled: slackCaptureOnlyCapabilitiesV1,
      now: timestamp
    });
    if (
      input.expectedBinding &&
      !(await installationHashesForBinding(
        input.secrets,
        input.expectedBinding.installation,
        grant.key
      ))
    ) {
      return { kind: "wrong_workspace", bindingId: null };
    }
    const candidates = identityCandidates("installation", grant.key, input.secrets.identityKeys);
    const secret: InstallationSecret = {
      identity: grant.identity,
      botUserId: grant.botUserId,
      accessToken: grant.credential.accessToken.reveal(),
      refreshToken: grant.credential.refreshToken?.reveal() ?? null
    };
    const installation = await repository.upsertInstallation({
      candidates,
      isEnterpriseInstall: grant.identity.isEnterpriseInstall,
      workspaceLabel: grant.workspaceLabel,
      grantedScopes: grant.grant.grantedScopes,
      secret: secretColumns(
        encryptWorkSourceSecret(
          JSON.stringify(secret),
          installationContext(candidates[0]!.hash),
          input.secrets.credentialKeys
        )
      ),
      accessTokenExpiresAt: grant.credential.expiresAt,
      now: timestamp
    });
    const state: SlackInstallationStateV1 = {
      key: grant.key,
      identity: grant.identity,
      botUserId: grant.botUserId,
      grantedScopes: grant.grant.grantedScopes,
      health: "healthy"
    };
    return bindAuthorizedUser({
      ownerId: input.ownerId,
      secrets: input.secrets,
      installation,
      state,
      slackUserId: grant.authorizingUserId,
      identity: {
        userId: grant.authorizingUserId,
        teamId: grant.identity.teamId ?? "",
        enterpriseId: grant.identity.enterpriseId
      },
      expectedBinding: input.expectedBinding?.binding ?? null
    });
  }

  async function completeLink(input: {
    ownerId: string;
    secrets: SlackIntegrationSecrets;
    provider: NonNullable<SlackIntegrationConfig["provider"]>;
    code: string;
  }): Promise<SlackAuthorizationOutcome> {
    const transport = transportFor(input.provider);
    const token = projectSlackIdentityTokenResponseV1(
      await transport.exchangeIdentityCode(input.code)
    );
    let identity: ReturnType<typeof projectSlackIdentityUserInfoV1>;
    try {
      identity = projectSlackIdentityUserInfoV1(await transport.identityUserInfo(token));
    } finally {
      // The identity token is single-use; it is revoked and never stored.
      await transport.revoke(token).catch(() => undefined);
    }
    for (const key of slackCandidateInstallationKeysV1(input.provider.appId, identity)) {
      const installation = await repository.findInstallation(
        identityCandidates("installation", key, input.secrets.identityKeys)
      );
      if (!installation || installation.revokedAt) continue;
      const secret = readInstallationSecret(installation, input.secrets.credentialKeys);
      if (!secret) continue;
      return bindAuthorizedUser({
        ownerId: input.ownerId,
        secrets: input.secrets,
        installation,
        state: installationState(installation, secret),
        slackUserId: identity.userId,
        identity,
        expectedBinding: null
      });
    }
    return { kind: "not_installed", bindingId: null };
  }

  async function revokeRemotely(
    secrets: SlackIntegrationSecrets,
    provider: SlackIntegrationConfig["provider"],
    installation: SlackInstallationRow
  ): Promise<"revoked" | "unconfirmed"> {
    try {
      const secret = readInstallationSecret(installation, secrets.credentialKeys);
      if (!secret) return "revoked";
      if (!provider && !dependencies.transport) return "unconfirmed";
      const transport =
        dependencies.transport ??
        createSlackProviderTransport({
          clientId: provider!.clientId,
          clientSecret: provider!.clientSecret,
          redirectUri: provider!.callbackUrl
        });
      return slackRemoteRevocationOutcomeV1(
        await transport.revoke(new SlackCredentialV1(secret.accessToken))
      );
    } catch (error) {
      recordFailure("remote_revocation", error);
      return "unconfirmed";
    }
  }

  return {
    async accounts(ownerId: string, readOnly: boolean): Promise<SlackAccountsState> {
      const rollout = resolveSlackRolloutState(environment, ownerId);
      if (!rollout.enabled) {
        return { enabled: false, available: false, readOnly, workspaces: [] };
      }
      const rows = await repository.listOwnerBindings(z.uuid().parse(ownerId));
      return {
        enabled: true,
        available: rollout.available,
        readOnly,
        workspaces: rows.map(({ binding, installation }) => projectBinding(binding, installation))
      };
    },

    async beginAuthorization(input: {
      ownerId: string;
      sessionId: string;
      canWrite: boolean;
      intent: "install" | "link" | "reconnect";
      bindingId?: string;
    }): Promise<{ authorizationUrl: string }> {
      if (!input.canWrite) {
        throw new SlackIntegrationServiceError(
          "read_only",
          "Slack changes are unavailable while the planner is read-only."
        );
      }
      const { provider, secrets } = enabledProvider(input.ownerId);
      let expectedBindingId: string | null = null;
      if (input.intent === "reconnect") {
        const parsed = z.uuid().safeParse(input.bindingId);
        const owned = parsed.success
          ? await repository.findOwnerBinding(input.ownerId, parsed.data)
          : null;
        if (!owned) {
          throw new SlackIntegrationServiceError("not_found", "The Slack workspace was not found.");
        }
        expectedBindingId = owned.binding.id;
      }
      const state = bytes(32).toString("base64url");
      const nonce = input.intent === "link" ? bytes(32).toString("base64url") : null;
      const session = identityCandidates(
        "oauth_session",
        input.sessionId,
        secrets.identityKeys
      )[0]!;
      const stateHash = sha256(state);
      try {
        await repository.createOAuthTransaction({
          ownerId: input.ownerId,
          purpose: input.intent,
          stateHash,
          sessionIdHash: session.hash,
          sessionIdKeyVersion: session.keyVersion,
          expectedBindingId,
          payload: secretColumns(
            encryptWorkSourceSecret(
              JSON.stringify({ nonce }),
              { ownerId: input.ownerId, connectionId: stateHash, purpose: "oauth-transaction" },
              secrets.credentialKeys
            )
          ),
          now: now()
        });
      } catch (error) {
        recordFailure("authorization", error);
        throw new SlackIntegrationServiceError(
          error instanceof SlackIntegrationRepositoryError ? "rate_limited" : "unavailable",
          "Slack authorization could not start.",
          { cause: error }
        );
      }
      const authorizationUrl =
        input.intent === "link"
          ? createSlackIdentityAuthorizationUrlV1({
              clientId: provider.clientId,
              redirectUri: provider.callbackUrl,
              state,
              nonce: nonce!
            })
          : createSlackInstallAuthorizationUrlV1({
              clientId: provider.clientId,
              redirectUri: provider.callbackUrl,
              state,
              enabled: slackCaptureOnlyCapabilitiesV1
            });
      return { authorizationUrl };
    },

    async completeAuthorization(input: {
      ownerId: string;
      sessionId: string;
      state: string;
      code: string | null;
      error: string | null;
    }): Promise<SlackAuthorizationOutcome> {
      let callback: ReturnType<typeof parseSlackOAuthCallbackV1>;
      try {
        callback = parseSlackOAuthCallbackV1(input);
      } catch (error) {
        recordFailure("callback", error);
        return { kind: "error", bindingId: null };
      }
      const { provider, secrets } = enabledProvider(input.ownerId);
      const transaction = await repository.consumeOAuthTransaction({
        ownerId: input.ownerId,
        stateHash: sha256(callback.state),
        now: now()
      });
      if (!transaction) {
        annotateRouteTelemetry({ provider: "slack", phase: "callback", reason: "stale_state" });
        return { kind: "error", bindingId: null };
      }
      const sessionMatches = identityCandidates(
        "oauth_session",
        input.sessionId,
        secrets.identityKeys
      ).some(({ hash }) => safeEqual(hash, transaction.sessionIdHash));
      if (!sessionMatches) {
        annotateRouteTelemetry({
          provider: "slack",
          phase: "callback",
          reason: "session_mismatch"
        });
        return { kind: "error", bindingId: null };
      }
      oauthPayloadSchema.parse(
        JSON.parse(
          decryptWorkSourceSecret(
            {
              ciphertext: transaction.payloadCiphertext,
              nonce: transaction.payloadNonce,
              authTag: transaction.payloadAuthTag,
              keyVersion: transaction.payloadKeyVersion
            },
            {
              ownerId: input.ownerId,
              connectionId: transaction.stateHash,
              purpose: "oauth-transaction"
            },
            secrets.credentialKeys
          )
        )
      );
      if (callback.kind === "cancelled") return { kind: "cancelled", bindingId: null };
      if (callback.kind === "error") return { kind: "error", bindingId: null };
      try {
        if (transaction.purpose === "link") {
          return await completeLink({ ...input, secrets, provider, code: callback.code });
        }
        const expectedBinding = transaction.expectedBindingId
          ? await repository.findOwnerBinding(input.ownerId, transaction.expectedBindingId)
          : null;
        if (transaction.purpose === "reconnect" && !expectedBinding) {
          return { kind: "error", bindingId: null };
        }
        return await completeInstall({
          ownerId: input.ownerId,
          secrets,
          provider,
          code: callback.code,
          expectedBinding
        });
      } catch (error) {
        recordFailure("callback", error);
        if (error instanceof SlackProviderContractErrorV1) return outcomeForContractError(error);
        if (error instanceof SlackIntegrationRepositoryError && error.code === "conflict") {
          return { kind: "bound_elsewhere", bindingId: null };
        }
        return { kind: "error", bindingId: null };
      }
    },

    /**
     * Removes one owner's binding. The shared bot credential is purged and
     * remotely revoked only when no other Uredan owner depends on it.
     */
    async disconnect(
      ownerId: string,
      bindingId: string
    ): Promise<{ remoteRevocation: "revoked" | "unconfirmed" | "not_required" }> {
      const parsed = z.uuid().safeParse(bindingId);
      const owned = parsed.success ? await repository.findOwnerBinding(ownerId, parsed.data) : null;
      if (!owned) {
        throw new SlackIntegrationServiceError("not_found", "The Slack workspace was not found.");
      }
      const removed = await repository.deleteOwnerBinding(ownerId, owned.binding.id);
      if (!removed) return { remoteRevocation: "not_required" };
      const plan = planSlackBindingDisconnectV1({
        installationHealth: owned.installation.health,
        activeBindingCount: removed.remainingActiveBindings + 1
      });
      if (!plan.purgeInstallationCredential) return { remoteRevocation: "not_required" };
      const resolved = config();
      const secrets = resolved.secrets ?? resolveSlackIntegrationSecretsForCleanup(environment);
      const remoteRevocation =
        plan.remoteRevocation === "auth_revoke"
          ? await revokeRemotely(secrets, resolved.provider, owned.installation)
          : "revoked";
      await repository.revokeInstallation({
        installationId: removed.installationId,
        statusReason: "owner_disconnected",
        now: now()
      });
      annotateRouteTelemetry({ provider: "slack", phase: "disconnect", reason: remoteRevocation });
      return { remoteRevocation };
    },

    /**
     * Signed Events API delivery. Only installation lifecycle events change
     * state; every other event is acknowledged and discarded unread.
     */
    async handleProviderEvent(input: {
      rawBody: Uint8Array;
      headers: Headers;
    }): Promise<SlackProviderEventResult> {
      const resolved = config();
      if (!resolved.provider || !resolved.secrets) {
        throw new SlackIntegrationServiceError("unavailable", "Slack is unavailable.");
      }
      try {
        verifySlackRequestV1({
          rawBody: input.rawBody,
          headers: input.headers,
          signingSecrets: [resolved.provider.signingSecret],
          now: now()
        });
      } catch (error) {
        recordFailure("event_verification", error);
        throw new SlackIntegrationServiceError("invalid_request", "The request was not valid.", {
          cause: error
        });
      }
      let event: ReturnType<typeof projectSlackLifecycleEventV1>;
      try {
        event = projectSlackLifecycleEventV1(JSON.parse(new TextDecoder().decode(input.rawBody)), {
          appId: resolved.provider.appId
        });
      } catch (error) {
        recordFailure("event", error);
        throw new SlackIntegrationServiceError("invalid_request", "The request was not valid.", {
          cause: error
        });
      }
      if (event.kind === "url_verification") {
        return { kind: "challenge", challenge: event.challenge };
      }
      if (event.kind === "ignored") return { kind: "accepted" };
      const installation = await repository.findInstallation(
        identityCandidates("installation", event.installationKey, resolved.secrets.identityKeys)
      );
      if (!installation) return { kind: "accepted" };
      if (event.kind === "tokens_revoked") {
        const secret = readInstallationSecret(installation, resolved.secrets.credentialKeys);
        if (secret && !event.revokedBotUserIds.includes(secret.botUserId)) {
          return { kind: "accepted" };
        }
      }
      const result = await repository.revokeInstallation({
        installationId: installation.id,
        statusReason: event.kind,
        now: now()
      });
      annotateRouteTelemetry({
        provider: "slack",
        phase: "event",
        reason: event.kind,
        processed: result.revokedBindings
      });
      return { kind: "accepted" };
    },

    /**
     * Account deletion: removes every binding the owner holds and purges any
     * installation credential no other owner depends on.
     */
    async revokeForAccountDeletion(ownerId: string): Promise<void> {
      const rows = await repository.listOwnerBindings(ownerId);
      for (const { binding } of rows) {
        await this.disconnect(ownerId, binding.id);
      }
    }
  };
}

export type SlackIntegrationService = ReturnType<typeof createSlackIntegrationService>;

/**
 * Account deletion removes every Slack binding the owner holds and purges any
 * shared installation credential that no other owner depends on.
 */
export async function revokeSlackBindingsForAccountDeletion(ownerId: string): Promise<void> {
  try {
    await createSlackIntegrationService().revokeForAccountDeletion(ownerId);
  } catch (error) {
    recordFailure("account_deletion", error);
    throw error instanceof SlackIntegrationServiceError
      ? error
      : new SlackIntegrationServiceError("unavailable", "Slack data could not be removed.", {
          cause: error
        });
  }
}
