import { createHash, randomBytes, randomUUID } from "node:crypto";

import {
  linearAccountsOutputV1Schema,
  linearAuthorizationInputV1Schema,
  linearAuthorizationOutputV1Schema,
  linearAuthorizationOutcomeV1Schema,
  linearGrantedScopesSchema,
  linearReviewTtlMilliseconds
} from "@uredan/application";
import {
  createCalendarIntegrationRepository,
  createLinearAdministrationRepository,
  createLinearConnectionRepository,
  createLinearCredentialRepository,
  IntegrationConnectionError,
  type CalendarIntegrationRepository,
  type IntegrationConnectionProjection,
  type IntegrationConnectionRepository,
  type IntegrationOAuthTransaction,
  type LinearAdministrationRepository,
  type LinearCredentialRepository
} from "@uredan/db";
import { z } from "zod";

import {
  resolveLinearIntegrationConfig,
  resolveLinearIntegrationSecretsForCleanup,
  resolveLinearRolloutState,
  type LinearIntegrationConfig,
  type LinearIntegrationEnvironment,
  type LinearIntegrationSecrets
} from "./linear-integration-config";
import {
  buildLinearAuthorizationUrl,
  exchangeLinearAuthorizationCode,
  LinearOAuthProviderError,
  readLinearOAuthIdentity,
  refreshLinearAccessToken,
  revokeLinearToken
} from "./linear-oauth-provider";
import {
  decryptLinearSecret,
  encryptLinearSecret,
  linearIdentityHashCandidates
} from "./linear-secret-envelope";
import { annotateRouteTelemetry } from "./route-telemetry";

const opaque = z
  .string()
  .min(1)
  .max(4_096)
  .regex(/^[\x21-\x7e]+$/);
const identitySchema = z
  .object({
    viewerId: z.uuid(),
    viewerName: z.string().trim().min(1).max(220),
    workspaceId: z.uuid(),
    workspaceName: z.string().trim().min(1).max(220),
    workspaceUrlKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/)
  })
  .strict();
const storedGrantSchema = z
  .object({
    accessToken: opaque,
    refreshToken: opaque,
    expiresAt: z.iso.datetime({ offset: true }),
    grantedScopes: linearGrantedScopesSchema,
    identity: identitySchema
  })
  .strict();
const oauthPayloadSchema = z
  .object({
    connectionId: z.uuid(),
    includeCreate: z.boolean(),
    verifier: z.string().regex(/^[A-Za-z0-9_-]{64}$/)
  })
  .strict();
const outcomeSchema = z.enum([
  "connected",
  "already_connected",
  "cancelled",
  "wrong_account",
  "permission_required",
  "unsupported_account",
  "error"
]);
type StoredGrant = z.output<typeof storedGrantSchema>;
export type LinearAuthorizationOutcome = Readonly<{
  kind: z.infer<typeof outcomeSchema>;
  accountId: string | null;
}>;
export type LinearIntegrationServiceErrorCode =
  | "conflict"
  | "invalid_request"
  | "not_found"
  | "permission_required"
  | "rate_limited"
  | "read_only"
  | "unavailable";
export class LinearIntegrationServiceError extends Error {
  constructor(
    readonly code: LinearIntegrationServiceErrorCode,
    readonly retryAt: Date | null = null
  ) {
    super("Linear integration could not complete the operation.");
    this.name = "LinearIntegrationServiceError";
  }
}

type Dependencies = Readonly<{
  connections?: IntegrationConnectionRepository;
  administration?: LinearAdministrationRepository;
  credentials?: LinearCredentialRepository;
  ownerDeletionFence?: Pick<CalendarIntegrationRepository, "isCalendarOwnerDeletionInProgress">;
  environment?: LinearIntegrationEnvironment;
  now?: () => Date;
  randomBytes?: typeof randomBytes;
  randomUUID?: () => string;
  exchangeCode?: typeof exchangeLinearAuthorizationCode;
  readIdentity?: typeof readLinearOAuthIdentity;
  refreshAccessToken?: typeof refreshLinearAccessToken;
  revokeToken?: typeof revokeLinearToken;
  fetch?: typeof fetch;
}>;

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
function outcome(transaction: IntegrationOAuthTransaction): LinearAuthorizationOutcome {
  return linearAuthorizationOutcomeV1Schema.parse({
    kind: outcomeSchema.parse(transaction.outcome),
    accountId: transaction.resultingConnectionId
  });
}
function recordFailure(phase: string, error: unknown) {
  const reason =
    error instanceof LinearOAuthProviderError ||
    error instanceof LinearIntegrationServiceError ||
    error instanceof IntegrationConnectionError
      ? error.code
      : "unexpected";
  annotateRouteTelemetry({ provider: "linear", phase, reason });
}
function serviceError(error: unknown): LinearIntegrationServiceError {
  if (error instanceof LinearIntegrationServiceError) return error;
  if (error instanceof IntegrationConnectionError)
    return new LinearIntegrationServiceError("conflict");
  if (error instanceof LinearOAuthProviderError) {
    if (error.code === "rate_limited")
      return new LinearIntegrationServiceError("rate_limited", error.retryAt);
    if (["invalid_grant", "scope_mismatch"].includes(error.code))
      return new LinearIntegrationServiceError("permission_required");
  }
  return new LinearIntegrationServiceError("unavailable");
}

export function createLinearIntegrationService(dependencies: Dependencies = {}) {
  const environment = dependencies.environment ?? process.env;
  const now = dependencies.now ?? (() => new Date());
  const uuid = dependencies.randomUUID ?? randomUUID;
  const bytes = dependencies.randomBytes ?? randomBytes;
  const exchange = dependencies.exchangeCode ?? exchangeLinearAuthorizationCode;
  const readIdentity = dependencies.readIdentity ?? readLinearOAuthIdentity;
  const refresh = dependencies.refreshAccessToken ?? refreshLinearAccessToken;
  const revoke = dependencies.revokeToken ?? revokeLinearToken;
  let connectionRepository = dependencies.connections;
  let administrationRepository = dependencies.administration;
  let credentialRepository = dependencies.credentials;
  let deletionFence = dependencies.ownerDeletionFence;
  const connections = () => (connectionRepository ??= createLinearConnectionRepository());
  const administration = () =>
    (administrationRepository ??= createLinearAdministrationRepository());
  const credentials = () => (credentialRepository ??= createLinearCredentialRepository());

  function config(): LinearIntegrationConfig {
    try {
      return resolveLinearIntegrationConfig(environment);
    } catch {
      throw new LinearIntegrationServiceError("unavailable");
    }
  }
  async function assertOwnerActive(ownerId: string) {
    deletionFence ??= createCalendarIntegrationRepository();
    if (await deletionFence.isCalendarOwnerDeletionInProgress(ownerId, now()))
      throw new LinearIntegrationServiceError("conflict");
  }
  function decryptGrant(
    ownerId: string,
    connection: IntegrationConnectionProjection,
    secrets: LinearIntegrationSecrets
  ): StoredGrant {
    const stored = storedGrantSchema.parse(
      JSON.parse(
        decryptLinearSecret(
          {
            ciphertext: connection.secretCiphertext,
            nonce: connection.secretNonce,
            authTag: connection.secretAuthTag,
            keyVersion: connection.secretKeyVersion
          },
          { ownerId, connectionId: connection.id, purpose: "provider-token" },
          secrets.credentialKeys
        )
      )
    );
    const subjects = linearIdentityHashCandidates(
      "provider_subject",
      stored.identity.viewerId,
      secrets.identityKeys
    );
    const accounts = linearIdentityHashCandidates(
      "provider_account",
      stored.identity.viewerId,
      secrets.identityKeys
    );
    if (
      connection.provider !== "linear" ||
      connection.ownerId !== ownerId ||
      connection.providerInstance !== stored.identity.workspaceId ||
      !subjects.some(
        (item) =>
          item.hash === connection.providerSubjectHash &&
          item.keyVersion === connection.providerSubjectKeyVersion
      ) ||
      !accounts.some(
        (item) =>
          item.hash === connection.providerAccountHash &&
          item.keyVersion === connection.providerAccountKeyVersion
      ) ||
      stored.grantedScopes.join(" ") !==
        linearGrantedScopesSchema.parse(connection.grantedScopes).join(" ") ||
      new Date(stored.expiresAt).getTime() !== connection.accessTokenExpiresAt?.getTime()
    )
      throw new LinearIntegrationServiceError("conflict");
    return stored;
  }

  return {
    async beginAuthorization(input: {
      ownerId: string;
      sessionId: string;
      canWrite: boolean;
      connectionId?: string;
      enableCreate?: boolean;
    }): Promise<{ authorizationUrl: string }> {
      const ownerId = z.uuid().parse(input.ownerId);
      linearAuthorizationInputV1Schema.parse({
        connectionId: input.connectionId,
        enableCreate: input.enableCreate
      });
      if (!input.canWrite) throw new LinearIntegrationServiceError("read_only");
      const rollout = resolveLinearRolloutState(environment, ownerId);
      const resolved = config();
      if (!rollout.available || !resolved.oauth || !resolved.secrets)
        throw new LinearIntegrationServiceError("unavailable");
      await assertOwnerActive(ownerId);
      const existing = input.connectionId
        ? await connections().getConnection(ownerId, z.uuid().parse(input.connectionId))
        : null;
      if (input.connectionId && !existing) throw new LinearIntegrationServiceError("not_found");
      if (input.enableCreate && (!existing || !rollout.issueCreateAvailable))
        throw new LinearIntegrationServiceError("permission_required");
      // A disabled create gate permits explicit read-only reauthorization, but
      // cannot silently request the prior broader grant again.
      const includeCreate =
        Boolean(input.enableCreate) ||
        Boolean(rollout.issueCreateAvailable && existing?.grantedScopes.includes("issues:create"));
      const connectionId = existing?.id ?? z.uuid().parse(uuid());
      const transactionId = z.uuid().parse(uuid());
      const state = bytes(32).toString("base64url");
      const verifier = bytes(48).toString("base64url");
      const session = linearIdentityHashCandidates(
        "oauth_session",
        z.string().min(1).max(512).parse(input.sessionId),
        resolved.secrets.identityKeys
      )[0]!;
      const payload = encryptLinearSecret(
        JSON.stringify(oauthPayloadSchema.parse({ connectionId, includeCreate, verifier })),
        { ownerId, connectionId: transactionId, purpose: "oauth-transaction" },
        resolved.secrets.credentialKeys
      );
      await connections().createOAuthTransaction(ownerId, {
        id: transactionId,
        provider: "linear",
        stateHash: sha256(state),
        sessionIdHash: session.hash,
        sessionIdKeyVersion: session.keyVersion,
        mode: existing ? "reconnect" : "connect",
        authorizationIntent: existing ? "repair_permissions" : "connect",
        ...(existing ? { expectedConnectionId: existing.id } : {}),
        payload,
        expiresAt: new Date(now().getTime() + linearReviewTtlMilliseconds),
        now: now()
      });
      return linearAuthorizationOutputV1Schema.parse({
        authorizationUrl: buildLinearAuthorizationUrl({
          config: resolved.oauth,
          state,
          codeVerifier: verifier,
          includeCreate
        }).toString()
      });
    },

    async completeAuthorization(input: {
      ownerId: string;
      sessionId: string;
      canWrite: boolean;
      state: string;
      code: string | null;
      error: string | null;
    }): Promise<LinearAuthorizationOutcome> {
      const ownerId = z.uuid().parse(input.ownerId);
      const state = z
        .string()
        .regex(/^[A-Za-z0-9_-]{43}$/)
        .parse(input.state);
      const resolved = config();
      const rollout = resolveLinearRolloutState(environment, ownerId);
      if (!rollout.available || !resolved.oauth || !resolved.secrets)
        throw new LinearIntegrationServiceError("unavailable");
      await assertOwnerActive(ownerId);
      const lookup = {
        ownerId,
        stateHash: sha256(state),
        sessionIdCandidates: linearIdentityHashCandidates(
          "oauth_session",
          z.string().min(1).max(512).parse(input.sessionId),
          resolved.secrets.identityKeys
        )
      };
      const transaction = await connections().consumeOAuthTransaction({ ...lookup, now: now() });
      if (!transaction) {
        const completed = await connections().getOAuthTransactionResult(lookup);
        if (completed?.outcome && completed.expiresAt > now()) return outcome(completed);
        throw new LinearIntegrationServiceError("invalid_request");
      }
      if (input.error || !input.code || !input.canWrite)
        return outcome(
          await connections().completeOAuthTransaction(
            ownerId,
            transaction.id,
            input.error === "access_denied" ? "cancelled" : "error",
            now()
          )
        );
      try {
        const payload = oauthPayloadSchema.parse(
          JSON.parse(
            decryptLinearSecret(
              {
                ciphertext: transaction.payloadCiphertext,
                nonce: transaction.payloadNonce,
                authTag: transaction.payloadAuthTag,
                keyVersion: transaction.payloadKeyVersion
              },
              { ownerId, connectionId: transaction.id, purpose: "oauth-transaction" },
              resolved.secrets.credentialKeys
            )
          )
        );
        if (payload.includeCreate && !rollout.issueCreateAvailable)
          throw new LinearIntegrationServiceError("permission_required");
        const reconnect = transaction.expectedConnectionId
          ? await connections().getConnection(ownerId, transaction.expectedConnectionId)
          : null;
        if (
          transaction.expectedConnectionId &&
          (!reconnect || reconnect.grantRevision !== transaction.expectedGrantRevision)
        )
          throw new LinearIntegrationServiceError("conflict");
        const grant = await exchange({
          config: resolved.oauth,
          code: input.code,
          codeVerifier: payload.verifier,
          includeCreate: payload.includeCreate,
          now: now(),
          fetch: dependencies.fetch
        });
        if (
          linearGrantedScopesSchema.parse(grant.grantedScopes).includes("issues:create") !==
          payload.includeCreate
        ) {
          throw new LinearOAuthProviderError("scope_mismatch");
        }
        const identity = identitySchema.parse(
          await readIdentity({
            accessToken: grant.accessToken,
            now: now(),
            fetch: dependencies.fetch
          })
        );
        const stored = storedGrantSchema.parse({
          ...grant,
          expiresAt: grant.expiresAt.toISOString(),
          identity
        });
        const subjectCandidates = linearIdentityHashCandidates(
          "provider_subject",
          identity.viewerId,
          resolved.secrets.identityKeys
        );
        const accountCandidates = linearIdentityHashCandidates(
          "provider_account",
          identity.viewerId,
          resolved.secrets.identityKeys
        );
        const subject = subjectCandidates[0]!;
        const account = accountCandidates[0]!;
        const secret = encryptLinearSecret(
          JSON.stringify(stored),
          { ownerId, connectionId: payload.connectionId, purpose: "provider-token" },
          resolved.secrets.credentialKeys
        );
        const completed = await administration().finalizeOAuthConnection(
          ownerId,
          transaction.id,
          {
            id: payload.connectionId,
            provider: "linear",
            providerInstance: identity.workspaceId,
            providerSubjectHash: subject.hash,
            providerSubjectKeyVersion: subject.keyVersion,
            providerSubjectCandidates: subjectCandidates,
            providerAccountHash: account.hash,
            providerAccountKeyVersion: account.keyVersion,
            providerAccountCandidates: accountCandidates,
            accountLabel: `${identity.viewerName} · ${identity.workspaceName}`.slice(0, 100),
            grantedScopes: stored.grantedScopes,
            secret,
            accessTokenExpiresAt: grant.expiresAt,
            refreshTokenExpiresAt: null,
            initialStatus: {
              health: "degraded",
              state: "syncing",
              statusReason: "resource_selection_pending"
            },
            ...(reconnect
              ? {
                  reconnectConnectionId: reconnect.id,
                  expectedGrantRevision: reconnect.grantRevision
                }
              : {}),
            now: now()
          },
          {
            viewerId: identity.viewerId,
            workspaceId: identity.workspaceId,
            workspaceName: identity.workspaceName.slice(0, 100),
            workspaceUrlKey: identity.workspaceUrlKey
          }
        );
        if (completed.outcome === "wrong_account" || completed.outcome === "already_connected") {
          // Never revoke an unretained consent handoff until LIN-08 proves its
          // blast radius against other workspace/account grants. No token is retained.
          annotateRouteTelemetry({
            provider: "linear",
            phase: "oauth_cleanup",
            reason: "unpersisted_grant_not_retained"
          });
        }
        return outcome(completed);
      } catch (error) {
        recordFailure("oauth_completion", error);
        const persisted = await connections().getOAuthTransactionResult(lookup);
        if (persisted?.outcome) return outcome(persisted);
        const permission =
          (error instanceof LinearOAuthProviderError &&
            ["invalid_grant", "scope_mismatch"].includes(error.code)) ||
          (error instanceof LinearIntegrationServiceError && error.code === "permission_required");
        return outcome(
          await connections().completeOAuthTransaction(
            ownerId,
            transaction.id,
            permission ? "permission_required" : "error",
            now()
          )
        );
      }
    },

    async accounts(ownerIdValue: string, readOnly: boolean) {
      const ownerId = z.uuid().parse(ownerIdValue);
      const rollout = resolveLinearRolloutState(environment, ownerId);
      const rows = await administration().accountContexts(ownerId);
      return linearAccountsOutputV1Schema.parse({
        ...rollout,
        readOnly,
        accounts: rows.map(
          ({ integration_connections: connection, linear_connection_scopes: context }) => ({
            id: connection.id,
            provider: "linear" as const,
            label: connection.accountLabel,
            workspaceId: context.workspaceId,
            workspaceName: context.workspaceName,
            workspaceUrlKey: context.workspaceUrlKey,
            health: connection.health,
            state: context.paused ? "paused" : connection.state,
            statusReason: context.paused ? "owner_paused" : connection.statusReason,
            issueCreateGranted: connection.grantedScopes.includes("issues:create"),
            selectedTeamCount: context.selectedScope.teams.length,
            scopeVersion: context.version,
            lastConfirmedAt: connection.lastConfirmedAt?.toISOString() ?? null
          })
        )
      });
    },

    async access(
      ownerIdValue: string,
      connectionIdValue: string
    ): Promise<{
      accessToken: string;
      connectionId: string;
      grantRevision: number;
      identity: z.output<typeof identitySchema>;
    }> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const resolved = config();
      if (
        !resolveLinearRolloutState(environment, ownerId).available ||
        !resolved.oauth ||
        !resolved.secrets
      )
        throw new LinearIntegrationServiceError("unavailable");
      await assertOwnerActive(ownerId);
      const scope = await administration().getScope(ownerId, connectionId);
      if (!scope) throw new LinearIntegrationServiceError("not_found");
      if (scope.paused) throw new LinearIntegrationServiceError("conflict");
      const claim = await credentials().claimRefresh(ownerId, connectionId);
      if (claim.kind === "recovery_required")
        throw new LinearIntegrationServiceError("permission_required");
      if (claim.kind === "coalesced" || claim.kind === "deferred")
        throw new LinearIntegrationServiceError("rate_limited", claim.retryAt);
      const connection = claim.kind === "usable" ? claim.connection : claim.claim.connection;
      try {
        let stored = decryptGrant(ownerId, connection, resolved.secrets);
        if (
          scope.grantRevision !== connection.grantRevision ||
          scope.workspaceId !== stored.identity.workspaceId ||
          scope.viewerId !== stored.identity.viewerId
        )
          throw new LinearIntegrationServiceError("conflict");
        let current = connection;
        if (claim.kind === "claimed") {
          const refreshed = await refresh({
            config: resolved.oauth,
            refreshToken: stored.refreshToken,
            includeCreate: stored.grantedScopes.includes("issues:create"),
            now: now(),
            fetch: dependencies.fetch
          });
          if (
            linearGrantedScopesSchema.parse(refreshed.grantedScopes).join(" ") !==
            stored.grantedScopes.join(" ")
          ) {
            throw new LinearOAuthProviderError("scope_mismatch");
          }
          stored = storedGrantSchema.parse({
            ...stored,
            ...refreshed,
            expiresAt: refreshed.expiresAt.toISOString()
          });
          const secret = encryptLinearSecret(
            JSON.stringify(stored),
            { ownerId, connectionId, purpose: "provider-token" },
            resolved.secrets.credentialKeys
          );
          const updated = await credentials().completeRefresh(ownerId, connectionId, {
            claimToken: claim.claim.claimToken,
            credentialDigest: claim.claim.credentialDigest,
            expectedGrantRevision: connection.grantRevision,
            secret,
            accessTokenExpiresAt: refreshed.expiresAt
          });
          if (!updated) throw new LinearIntegrationServiceError("conflict");
          current = updated;
        }
        return {
          accessToken: stored.accessToken,
          connectionId: current.id,
          grantRevision: current.grantRevision,
          identity: stored.identity
        };
      } catch (error) {
        recordFailure("credential_refresh", error);
        if (claim.kind === "claimed") {
          try {
            if (error instanceof LinearOAuthProviderError)
              await credentials().failRefresh(ownerId, connectionId, {
                claimToken: claim.claim.claimToken,
                credentialDigest: claim.claim.credentialDigest,
                reason:
                  error.code === "invalid_grant" ||
                  error.code === "scope_mismatch" ||
                  error.code === "rate_limited"
                    ? error.code
                    : "transient",
                retryAt: error.retryAt
              });
            else await credentials().releaseRefresh(ownerId, connectionId, claim.claim.claimToken);
          } catch (failure) {
            recordFailure("credential_health_persistence", failure);
          }
        }
        throw serviceError(error);
      }
    },

    async disconnect(
      ownerIdValue: string,
      connectionIdValue: string
    ): Promise<{ remoteRevocation: "revoked" | "unconfirmed" }> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const connection = await connections().getConnection(ownerId, connectionId);
      if (!connection) return { remoteRevocation: "unconfirmed" };
      let token: string | null = null;
      try {
        token = decryptGrant(
          ownerId,
          connection,
          resolveLinearIntegrationSecretsForCleanup(environment)
        ).refreshToken;
      } catch (error) {
        recordFailure("disconnect_credential", error);
      }
      try {
        if (!(await connections().purgeConnection(ownerId, connectionId)))
          throw new LinearIntegrationServiceError("conflict");
      } catch (error) {
        throw serviceError(error);
      }
      // Local purge is authoritative even when remote revocation is unavailable.
      try {
        return {
          remoteRevocation: token
            ? await revoke({ token, fetch: dependencies.fetch })
            : "unconfirmed"
        };
      } catch {
        return { remoteRevocation: "unconfirmed" };
      }
    },

    async accountDeletion(ownerIdValue: string): Promise<{ remoteUnconfirmed: number }> {
      const ownerId = z.uuid().parse(ownerIdValue);
      let snapshot: IntegrationConnectionProjection[];
      try {
        snapshot = await connections().listConnections(ownerId);
      } catch {
        throw new LinearIntegrationServiceError("unavailable");
      }
      const tokens = new Set<string>();
      let remoteUnconfirmed = 0;
      for (const connection of snapshot) {
        try {
          tokens.add(
            decryptGrant(
              ownerId,
              connection,
              resolveLinearIntegrationSecretsForCleanup(environment)
            ).refreshToken
          );
        } catch (error) {
          remoteUnconfirmed++;
          recordFailure("account_deletion_credential", error);
        }
      }
      try {
        await administration().purgeOwnerData(ownerId);
      } catch {
        throw new LinearIntegrationServiceError("unavailable");
      }
      const results = await Promise.allSettled(
        [...tokens].map((token) => revoke({ token, fetch: dependencies.fetch }))
      );
      remoteUnconfirmed += results.filter(
        (result) => result.status === "rejected" || result.value !== "revoked"
      ).length;
      return { remoteUnconfirmed };
    }
  };
}

export type LinearIntegrationService = ReturnType<typeof createLinearIntegrationService>;
export async function revokeLinearConnectionsForAccountDeletion(ownerId: string) {
  return createLinearIntegrationService().accountDeletion(ownerId);
}
