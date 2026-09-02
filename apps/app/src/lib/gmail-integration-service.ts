import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

import { gmailConnectionBaseScopesV1, gmailDraftScopeV1 } from "@uredan/application";
import {
  createExternalDraftRepository,
  createCalendarIntegrationRepository,
  createGmailIntegrationConnectionRepository,
  GMAIL_PROVIDER,
  GMAIL_PROVIDER_INSTANCE,
  IntegrationConnectionError,
  type ExternalDraftRepository,
  type CalendarIntegrationRepository,
  type GmailIntegrationConnectionRepository,
  type IntegrationConnectionProjection,
  type IntegrationProviderIdentityHash
} from "@uredan/db";
import { z } from "zod";

import {
  resolveGmailIntegrationConfig,
  resolveGmailIntegrationSecretsForCleanup,
  resolveGmailRolloutState,
  type GmailIntegrationConfig,
  type GmailIntegrationEnvironment
} from "./gmail-integration-config";
import {
  buildGmailAuthorizationUrl,
  exchangeGmailAuthorizationCode,
  GmailOAuthProviderError,
  refreshGmailAccessToken,
  revokeGmailToken,
  type GmailOAuthGrant
} from "./gmail-oauth-provider";
import {
  decryptGmailSecret,
  encryptGmailSecret,
  gmailIdentityHashCandidates,
  type GmailIdentityHash,
  type GmailSecretEnvelope
} from "./gmail-secret-envelope";
import { annotateRouteTelemetry } from "./route-telemetry";

const OAUTH_TTL_MILLISECONDS = 15 * 60_000;
const ACCESS_TOKEN_REFRESH_WINDOW_MILLISECONDS = 60_000;
const gmailAccountLabelSchema = z.string().min(1).max(100);

const oauthPayloadSchema = z
  .object({
    connectionId: z.uuid(),
    includeDraft: z.boolean(),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
    verifier: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/)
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
    grantedScopes: z
      .array(z.string())
      .min(gmailConnectionBaseScopesV1.length)
      .max(gmailConnectionBaseScopesV1.length + 1),
    identity: z
      .object({
        issuer: z.literal("https://accounts.google.com"),
        subject: z.string().trim().min(1).max(255),
        email: z.email().max(320)
      })
      .strict()
  })
  .strict();

type StoredGrant = z.output<typeof storedGrantSchema>;

export type GmailAccountsState = Readonly<{
  enabled: boolean;
  available: boolean;
  readOnly: boolean;
  captureEnabled: boolean;
  draftRolloutEnabled: boolean;
  accounts: Array<{
    id: string;
    provider: "gmail";
    label: string;
    health: IntegrationConnectionProjection["health"];
    state: IntegrationConnectionProjection["state"];
    statusReason: string | null;
    captureGranted: boolean;
    draftGranted: boolean;
    lastSuccessfulProviderActionAt: string | null;
  }>;
}>;

export type GmailAuthorizationOutcome = Readonly<{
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

export class GmailIntegrationServiceError extends Error {
  constructor(
    readonly code:
      | "conflict"
      | "invalid_request"
      | "not_found"
      | "permission_required"
      | "rate_limited"
      | "read_only"
      | "unavailable",
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "GmailIntegrationServiceError";
  }
}

type Dependencies = Readonly<{
  connections?: GmailIntegrationConnectionRepository;
  draftCommands?: Pick<
    ExternalDraftRepository,
    "purgeConnectionWithCommands" | "purgeOwnerProviderData"
  >;
  environment?: GmailIntegrationEnvironment;
  exchangeAuthorizationCode?: typeof exchangeGmailAuthorizationCode;
  fetchProvider?: typeof fetch;
  now?: () => Date;
  randomBytes?: (size: number) => Buffer;
  randomUuid?: () => string;
  refreshAccessToken?: typeof refreshGmailAccessToken;
  revokeToken?: typeof revokeGmailToken;
  ownerDeletionFence?: Pick<CalendarIntegrationRepository, "isCalendarOwnerDeletionInProgress">;
}>;

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function firstIdentity(values: readonly GmailIdentityHash[]): GmailIdentityHash {
  const first = values[0];
  if (!first) throw new Error("The active Gmail identity key is unavailable.");
  return first;
}

function connectionEnvelope(connection: IntegrationConnectionProjection): GmailSecretEnvelope {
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
}): GmailSecretEnvelope {
  return {
    authTag: transaction.payloadAuthTag,
    ciphertext: transaction.payloadCiphertext,
    keyVersion: transaction.payloadKeyVersion,
    nonce: transaction.payloadNonce
  };
}

function exactStoredScopes(scopes: readonly string[]): readonly string[] {
  const includesDraft = scopes.includes(gmailDraftScopeV1);
  const expected = includesDraft
    ? [...gmailConnectionBaseScopesV1, gmailDraftScopeV1]
    : [...gmailConnectionBaseScopesV1];
  if (
    scopes.length !== expected.length ||
    new Set(scopes).size !== scopes.length ||
    expected.some((scope) => !scopes.includes(scope))
  ) {
    throw new GmailIntegrationServiceError(
      "conflict",
      "The stored Gmail permission grant is invalid."
    );
  }
  return expected;
}

function parseStoredGrant(value: string): StoredGrant {
  const parsed = storedGrantSchema.parse(JSON.parse(value));
  return { ...parsed, grantedScopes: [...exactStoredScopes(parsed.grantedScopes)] };
}

function serializeGrant(grant: StoredGrant): string {
  return JSON.stringify(storedGrantSchema.parse(grant));
}

function transactionOutcome(transaction: {
  outcome: string | null;
  resultingConnectionId: string | null;
}): GmailAuthorizationOutcome {
  const kind = z
    .enum([
      "connected",
      "already_connected",
      "cancelled",
      "wrong_account",
      "permission_required",
      "unsupported_account",
      "error"
    ])
    .parse(transaction.outcome);
  return { kind, accountId: transaction.resultingConnectionId };
}

function mapError(error: unknown): GmailIntegrationServiceError {
  if (error instanceof GmailIntegrationServiceError) return error;
  if (error instanceof IntegrationConnectionError) {
    return new GmailIntegrationServiceError(
      error.code === "oauth_transaction_limit" ? "unavailable" : "conflict",
      "The Gmail connection changed.",
      { cause: error }
    );
  }
  if (error instanceof GmailOAuthProviderError) {
    const code =
      error.code === "rate_limited"
        ? "rate_limited"
        : error.code === "missing_scope" || error.code === "invalid_grant"
          ? "permission_required"
          : "unavailable";
    return new GmailIntegrationServiceError(code, "Gmail authorization could not be completed.", {
      cause: error
    });
  }
  return new GmailIntegrationServiceError(
    "unavailable",
    "Gmail integration is temporarily unavailable.",
    { cause: error }
  );
}

function recordFailure(phase: string, error: unknown): void {
  const reason =
    error instanceof GmailOAuthProviderError || error instanceof IntegrationConnectionError
      ? error.code
      : error instanceof z.ZodError
        ? "invalid_response"
        : "internal_error";
  annotateRouteTelemetry({ provider: "gmail", phase, reason });
}

export function createGmailIntegrationService(dependencies: Dependencies = {}) {
  const connections = dependencies.connections ?? createGmailIntegrationConnectionRepository();
  const draftCommands = dependencies.draftCommands ?? createExternalDraftRepository();
  const ownerDeletionFence =
    dependencies.ownerDeletionFence ?? createCalendarIntegrationRepository();
  const environment = dependencies.environment ?? process.env;
  const exchangeCode = dependencies.exchangeAuthorizationCode ?? exchangeGmailAuthorizationCode;
  const refreshToken = dependencies.refreshAccessToken ?? refreshGmailAccessToken;
  const revokeToken = dependencies.revokeToken ?? revokeGmailToken;
  const fetchProvider = dependencies.fetchProvider ?? fetch;
  const now = dependencies.now ?? (() => new Date());
  const bytes = dependencies.randomBytes ?? randomBytes;
  const uuid = dependencies.randomUuid ?? randomUUID;

  function config(): GmailIntegrationConfig {
    try {
      return resolveGmailIntegrationConfig(environment);
    } catch (error) {
      recordFailure("configuration", error);
      throw new GmailIntegrationServiceError("unavailable", "Gmail is unavailable.", {
        cause: error
      });
    }
  }

  async function assertOwnerDeletionInactive(ownerIdValue: string): Promise<void> {
    const ownerId = z.uuid().parse(ownerIdValue);
    try {
      if (await ownerDeletionFence.isCalendarOwnerDeletionInProgress(ownerId, now())) {
        throw new GmailIntegrationServiceError(
          "conflict",
          "Account deletion is already in progress."
        );
      }
    } catch (error) {
      if (error instanceof GmailIntegrationServiceError) throw error;
      recordFailure("account_deletion_fence", error);
      throw new GmailIntegrationServiceError(
        "unavailable",
        "Gmail integration is temporarily unavailable.",
        { cause: error }
      );
    }
  }

  function identities(
    kind: "oauth_session" | "provider_account" | "provider_subject",
    value: string,
    resolved: Pick<GmailIntegrationConfig, "secrets">
  ): readonly GmailIdentityHash[] {
    if (!resolved.secrets) throw new Error("Gmail identity keys are unavailable.");
    return gmailIdentityHashCandidates(kind, value, resolved.secrets.identityKeys);
  }

  async function cleanupUnpersistedGrant(input: {
    ownerId: string;
    outcome: "unsupported_account" | "wrong_account";
    transactionMode: string;
    grant: GmailOAuthGrant;
    resolved: GmailIntegrationConfig;
  }): Promise<void> {
    let reason = "skipped_unproven";
    try {
      // An already-known immutable Google subject may share the provider grant
      // with a persisted connection. Revoking it would break the healthy
      // account, so cleanup is limited to a subject proven globally unbound.
      // Unsupported reconnects remain excluded because their terminal outcome
      // alone does not prove the returned grant is distinct from the retained
      // connection. A wrong-account outcome does prove it is distinct from the
      // expected reconnect target, but still requires the global lookup.
      if (input.transactionMode === "connect" || input.outcome === "wrong_account") {
        const providerSubjectCandidates = identities(
          "provider_subject",
          input.grant.identity.subject,
          input.resolved
        );
        const retained = await connections.findConnectionByProviderSubjectHashes({
          ownerId: input.ownerId,
          provider: GMAIL_PROVIDER,
          providerInstance: GMAIL_PROVIDER_INSTANCE,
          providerSubjectCandidates:
            providerSubjectCandidates as readonly IntegrationProviderIdentityHash[]
        });
        if (!retained) {
          reason = await revokeToken({
            token: input.grant.refreshToken ?? input.grant.accessToken,
            fetch: fetchProvider
          });
        } else {
          reason = "skipped_existing_connection";
        }
      }
    } catch {
      reason = "unconfirmed";
    }
    annotateRouteTelemetry({
      provider: "gmail",
      phase: `${input.outcome}_cleanup`,
      reason
    });
  }

  function decryptGrant(
    ownerId: string,
    connection: IntegrationConnectionProjection,
    resolved: Pick<GmailIntegrationConfig, "secrets">
  ): StoredGrant {
    if (!resolved.secrets) throw new Error("Gmail credential keys are unavailable.");
    const stored = parseStoredGrant(
      decryptGmailSecret(
        connectionEnvelope(connection),
        { ownerId, connectionId: connection.id, purpose: "provider-token" },
        resolved.secrets.credentialKeys
      )
    );
    const subjectHashes = identities("provider_subject", stored.identity.subject, resolved);
    const accountHashes = identities("provider_account", stored.identity.subject, resolved);
    if (
      !subjectHashes.some(
        ({ hash, keyVersion }) =>
          keyVersion === connection.providerSubjectKeyVersion &&
          safeEqual(hash, connection.providerSubjectHash)
      ) ||
      !accountHashes.some(
        ({ hash, keyVersion }) =>
          keyVersion === connection.providerAccountKeyVersion &&
          safeEqual(hash, connection.providerAccountHash)
      )
    ) {
      throw new GmailIntegrationServiceError(
        "conflict",
        "The Gmail account identity no longer matches this connection."
      );
    }
    return stored;
  }

  function confirmation(input: {
    ownerId: string;
    connectionId: string;
    stored: StoredGrant;
    resolved: GmailIntegrationConfig;
    reconnect?: IntegrationConnectionProjection;
  }) {
    if (!input.resolved.secrets) throw new Error("Gmail credential keys are unavailable.");
    const subjectCandidates = identities(
      "provider_subject",
      input.stored.identity.subject,
      input.resolved
    );
    const accountCandidates = identities(
      "provider_account",
      input.stored.identity.subject,
      input.resolved
    );
    const subject = firstIdentity(subjectCandidates);
    const account = firstIdentity(accountCandidates);
    const secret = encryptGmailSecret(
      serializeGrant(input.stored),
      { ownerId: input.ownerId, connectionId: input.connectionId, purpose: "provider-token" },
      input.resolved.secrets.credentialKeys
    );
    return {
      id: input.connectionId,
      provider: GMAIL_PROVIDER,
      providerInstance: GMAIL_PROVIDER_INSTANCE,
      providerSubjectHash: subject.hash,
      providerSubjectKeyVersion: subject.keyVersion,
      providerSubjectCandidates: subjectCandidates as readonly IntegrationProviderIdentityHash[],
      providerAccountHash: account.hash,
      providerAccountKeyVersion: account.keyVersion,
      providerAccountCandidates: accountCandidates as readonly IntegrationProviderIdentityHash[],
      accountLabel: input.stored.identity.email,
      grantedScopes: input.stored.grantedScopes,
      secret,
      accessTokenExpiresAt: new Date(input.stored.expiresAt),
      refreshTokenExpiresAt: null,
      initialStatus: {
        health: "healthy" as const,
        state: null,
        statusReason: null
      },
      ...(input.reconnect
        ? {
            reconnectConnectionId: input.reconnect.id,
            expectedGrantRevision: input.reconnect.grantRevision
          }
        : {}),
      now: now()
    };
  }

  async function usableDraftGrant(
    ownerId: string,
    connection: IntegrationConnectionProjection,
    resolved: GmailIntegrationConfig
  ): Promise<{ connection: IntegrationConnectionProjection; stored: StoredGrant }> {
    let stored = decryptGrant(ownerId, connection, resolved);
    if (!stored.grantedScopes.includes(gmailDraftScopeV1)) {
      throw new GmailIntegrationServiceError(
        "permission_required",
        "Gmail draft creation has not been enabled for this account."
      );
    }
    if (
      new Date(stored.expiresAt).getTime() >
      now().getTime() + ACCESS_TOKEN_REFRESH_WINDOW_MILLISECONDS
    ) {
      return { connection, stored };
    }
    if (!resolved.oauth)
      throw new GmailIntegrationServiceError("unavailable", "Gmail is unavailable.");
    const refreshed = await refreshToken({
      config: resolved.oauth,
      refreshToken: stored.refreshToken,
      includeDraft: true,
      now: now(),
      fetch: fetchProvider
    });
    stored = storedGrantSchema.parse({
      ...stored,
      accessToken: refreshed.accessToken,
      expiresAt: refreshed.expiresAt.toISOString(),
      grantedScopes: refreshed.grantedScopes ?? stored.grantedScopes
    });
    const refreshedGrant = confirmation({
      ownerId,
      connectionId: connection.id,
      stored,
      resolved,
      reconnect: connection
    });
    const updated = await connections.refreshConnectionCredentials(ownerId, connection.id, {
      expectedGrantRevision: connection.grantRevision,
      expectedGrantedScopes: refreshedGrant.grantedScopes,
      secret: refreshedGrant.secret,
      accessTokenExpiresAt: refreshedGrant.accessTokenExpiresAt,
      refreshTokenExpiresAt: refreshedGrant.refreshTokenExpiresAt,
      confirmedAt: refreshedGrant.now,
      now: refreshedGrant.now
    });
    if (!updated) throw new IntegrationConnectionError("conflict");
    return { connection: updated, stored };
  }

  return {
    assertOwnerDeletionInactive,

    async beginAuthorization(input: {
      ownerId: string;
      sessionId: string;
      canWrite: boolean;
      connectionId?: string;
      enableDraft?: boolean;
    }): Promise<{ authorizationUrl: string }> {
      if (!input.canWrite) {
        throw new GmailIntegrationServiceError("read_only", "The planner is read-only.");
      }
      await assertOwnerDeletionInactive(input.ownerId);
      const resolved = config();
      const rollout = resolveGmailRolloutState(environment, input.ownerId);
      if (!rollout.available || !resolved.oauth || !resolved.secrets) {
        throw new GmailIntegrationServiceError("unavailable", "Gmail is unavailable.");
      }
      if (input.enableDraft && !rollout.draftAvailable) {
        throw new GmailIntegrationServiceError("unavailable", "Gmail drafts are unavailable.");
      }
      const existing = input.connectionId
        ? await connections.getConnection(input.ownerId, z.uuid().parse(input.connectionId))
        : null;
      if (input.connectionId && !existing) {
        throw new GmailIntegrationServiceError("not_found", "Gmail account not found.");
      }
      if (input.enableDraft && !existing) {
        throw new GmailIntegrationServiceError(
          "invalid_request",
          "Draft permission must be enabled for an existing Gmail account."
        );
      }
      const includeDraft =
        Boolean(input.enableDraft) || Boolean(existing?.grantedScopes.includes(gmailDraftScopeV1));
      const connectionId = existing?.id ?? z.uuid().parse(uuid());
      const transactionId = z.uuid().parse(uuid());
      const state = bytes(32).toString("base64url");
      const nonce = bytes(32).toString("base64url");
      const verifier = bytes(48).toString("base64url");
      const sessionCandidates = identities("oauth_session", input.sessionId, resolved);
      const session = firstIdentity(sessionCandidates);
      const payload = encryptGmailSecret(
        JSON.stringify(oauthPayloadSchema.parse({ connectionId, includeDraft, nonce, verifier })),
        { ownerId: input.ownerId, connectionId: transactionId, purpose: "oauth-transaction" },
        resolved.secrets.credentialKeys
      );
      try {
        await connections.createOAuthTransaction(input.ownerId, {
          id: transactionId,
          provider: GMAIL_PROVIDER,
          stateHash: sha256(state),
          sessionIdHash: session.hash,
          sessionIdKeyVersion: session.keyVersion,
          mode: existing ? "reconnect" : "connect",
          authorizationIntent: existing ? "repair_permissions" : "connect",
          ...(existing ? { expectedConnectionId: existing.id } : {}),
          payload,
          expiresAt: new Date(now().getTime() + OAUTH_TTL_MILLISECONDS),
          now: now()
        });
      } catch (error) {
        throw mapError(error);
      }
      return {
        authorizationUrl: buildGmailAuthorizationUrl({
          config: resolved.oauth,
          state,
          nonce,
          codeVerifier: verifier,
          includeDraft,
          loginHint: existing?.accountLabel ?? null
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
    }): Promise<GmailAuthorizationOutcome> {
      await assertOwnerDeletionInactive(input.ownerId);
      const parsedState = z
        .string()
        .regex(/^[A-Za-z0-9_-]{43}$/)
        .parse(input.state);
      const rollout = resolveGmailRolloutState(environment, input.ownerId);
      if (!rollout.available) {
        throw new GmailIntegrationServiceError("unavailable", "Gmail is unavailable.");
      }
      const resolved = config();
      if (!resolved.oauth || !resolved.secrets) {
        throw new GmailIntegrationServiceError("unavailable", "Gmail is unavailable.");
      }
      const sessionCandidates = identities("oauth_session", input.sessionId, resolved);
      const lookup = {
        stateHash: sha256(parsedState),
        ownerId: input.ownerId,
        sessionIdCandidates: sessionCandidates as readonly IntegrationProviderIdentityHash[]
      };
      const transaction = await connections.consumeOAuthTransaction({ ...lookup, now: now() });
      if (!transaction) {
        const completed = await connections.getOAuthTransactionResult(lookup);
        if (completed?.outcome) return transactionOutcome(completed);
        throw new GmailIntegrationServiceError(
          "invalid_request",
          "The Gmail authorization transaction is invalid."
        );
      }
      if (input.error || !input.code || !input.canWrite) {
        const outcome = input.error === "access_denied" ? "cancelled" : "error";
        return transactionOutcome(
          await connections.completeOAuthTransaction(input.ownerId, transaction.id, outcome, now())
        );
      }
      let phase = "token_exchange";
      try {
        const payload = oauthPayloadSchema.parse(
          JSON.parse(
            decryptGmailSecret(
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
        if (payload.includeDraft && !rollout.draftAvailable) {
          throw new GmailIntegrationServiceError("unavailable", "Gmail drafts are unavailable.");
        }
        const reconnect = transaction.expectedConnectionId
          ? await connections.getConnection(input.ownerId, transaction.expectedConnectionId)
          : null;
        if (transaction.expectedConnectionId && !reconnect) {
          throw new GmailIntegrationServiceError("conflict", "The Gmail account changed.");
        }
        const grant: GmailOAuthGrant = await exchangeCode({
          config: resolved.oauth,
          code: input.code,
          codeVerifier: payload.verifier,
          nonce: payload.nonce,
          includeDraft: payload.includeDraft,
          requireRefreshToken: !reconnect,
          now: now(),
          fetch: fetchProvider
        });
        if (!gmailAccountLabelSchema.safeParse(grant.identity.email).success) {
          const completed = await connections.completeOAuthTransaction(
            input.ownerId,
            transaction.id,
            "unsupported_account",
            now()
          );
          await cleanupUnpersistedGrant({
            ownerId: input.ownerId,
            outcome: "unsupported_account",
            transactionMode: transaction.mode,
            grant,
            resolved
          });
          return transactionOutcome(completed);
        }
        phase = "persistence";
        const prior = reconnect ? decryptGrant(input.ownerId, reconnect, resolved) : null;
        const refreshTokenValue = grant.refreshToken ?? prior?.refreshToken;
        if (!refreshTokenValue) {
          throw new GmailOAuthProviderError(
            "invalid_grant",
            "Google did not provide offline Gmail access."
          );
        }
        const stored = storedGrantSchema.parse({
          accessToken: grant.accessToken,
          refreshToken: refreshTokenValue,
          expiresAt: grant.expiresAt.toISOString(),
          grantedScopes: [...grant.grantedScopes],
          identity: grant.identity
        });
        const completed = await connections.finalizeOAuthConnection(
          input.ownerId,
          transaction.id,
          confirmation({
            ownerId: input.ownerId,
            connectionId: payload.connectionId,
            stored,
            resolved,
            ...(reconnect ? { reconnect } : {})
          })
        );
        if (completed.outcome === "wrong_account") {
          await cleanupUnpersistedGrant({
            ownerId: input.ownerId,
            outcome: "wrong_account",
            transactionMode: transaction.mode,
            grant,
            resolved
          });
        }
        return transactionOutcome(completed);
      } catch (error) {
        recordFailure(phase, error);
        const outcome =
          error instanceof GmailOAuthProviderError &&
          ["invalid_grant", "missing_scope"].includes(error.code)
            ? "permission_required"
            : "error";
        const completed = await connections.completeOAuthTransaction(
          input.ownerId,
          transaction.id,
          outcome,
          now()
        );
        return transactionOutcome(completed);
      }
    },

    async accounts(ownerId: string, readOnly: boolean): Promise<GmailAccountsState> {
      const rollout = resolveGmailRolloutState(environment, ownerId);
      if (!rollout.enabled) {
        return {
          enabled: false,
          available: false,
          readOnly,
          captureEnabled: false,
          draftRolloutEnabled: false,
          accounts: []
        };
      }
      const rows = await connections.listConnections(ownerId);
      return {
        enabled: true,
        available: rollout.available,
        readOnly,
        captureEnabled: rollout.captureAvailable,
        draftRolloutEnabled: rollout.draftAvailable,
        accounts: rows.map((connection) => ({
          id: connection.id,
          provider: "gmail" as const,
          label: connection.accountLabel,
          health: connection.health,
          state: connection.state,
          statusReason: connection.statusReason,
          captureGranted: gmailConnectionBaseScopesV1.every((scope) =>
            connection.grantedScopes.includes(scope)
          ),
          draftGranted: connection.grantedScopes.includes(gmailDraftScopeV1),
          lastSuccessfulProviderActionAt: connection.lastConfirmedAt?.toISOString() ?? null
        }))
      };
    },

    async recordDraftProviderOutcome(
      ownerIdValue: string,
      input: {
        connectionId: string;
        connectionGrantRevision: number;
        outcome: "provider_acknowledged" | "permission_required";
        occurredAt: Date;
      }
    ): Promise<boolean> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(input.connectionId);
      const expectedGrantRevision = z
        .number()
        .int()
        .positive()
        .parse(input.connectionGrantRevision);
      const outcome = z.enum(["provider_acknowledged", "permission_required"]).parse(input.outcome);
      const occurredAt = z.date().parse(input.occurredAt);
      const acknowledged = outcome === "provider_acknowledged";
      try {
        await assertOwnerDeletionInactive(ownerId);
        return Boolean(
          await connections.updateConnectionHealth(ownerId, connectionId, {
            expectedGrantRevision,
            health: acknowledged ? "healthy" : "reauthorization_required",
            state: acknowledged ? null : "permission_required",
            statusReason: acknowledged ? null : "permission_required",
            consecutiveFailures: acknowledged ? 0 : 1,
            retryNotBefore: null,
            ...(acknowledged ? { confirmedAt: occurredAt } : {}),
            now: occurredAt
          })
        );
      } catch (error) {
        recordFailure("draft_health", error);
        throw mapError(error);
      }
    },

    async draftAccess(
      ownerId: string,
      connectionIdValue: string
    ): Promise<{ accessToken: string; connectionId: string; grantRevision: number }> {
      await assertOwnerDeletionInactive(ownerId);
      const rollout = resolveGmailRolloutState(environment, ownerId);
      const resolved = config();
      if (!rollout.draftAvailable || !resolved.oauth) {
        throw new GmailIntegrationServiceError("unavailable", "Gmail drafts are unavailable.");
      }
      const connectionId = z.uuid().parse(connectionIdValue);
      const connection = await connections.getConnection(ownerId, connectionId);
      if (!connection)
        throw new GmailIntegrationServiceError("not_found", "Gmail account not found.");
      try {
        const usable = await usableDraftGrant(ownerId, connection, resolved);
        return {
          accessToken: usable.stored.accessToken,
          connectionId: usable.connection.id,
          grantRevision: usable.connection.grantRevision
        };
      } catch (error) {
        recordFailure("draft_access", error);
        throw mapError(error);
      }
    },

    async accountDeletion(ownerIdValue: string): Promise<{ remoteUnconfirmed: number }> {
      const ownerId = z.uuid().parse(ownerIdValue);
      let connectionsAtStart: IntegrationConnectionProjection[] = [];
      let connectionSnapshotFailed = false;
      try {
        connectionsAtStart = await connections.listConnections(ownerId);
      } catch (error) {
        connectionSnapshotFailed = true;
        recordFailure("account_deletion_snapshot", error);
      }

      let remoteUnconfirmed = 0;
      const refreshTokens = new Set<string>();
      if (connectionsAtStart.length > 0) {
        try {
          const cleanupContext = {
            secrets: resolveGmailIntegrationSecretsForCleanup(environment)
          };
          for (const connection of connectionsAtStart) {
            try {
              refreshTokens.add(decryptGrant(ownerId, connection, cleanupContext).refreshToken);
            } catch (error) {
              remoteUnconfirmed += 1;
              recordFailure("account_deletion_credential", error);
            }
          }
        } catch (error) {
          remoteUnconfirmed += connectionsAtStart.length;
          recordFailure("account_deletion_configuration", error);
        }
      }

      let cleanup: Awaited<ReturnType<ExternalDraftRepository["purgeOwnerProviderData"]>>;
      try {
        cleanup = await draftCommands.purgeOwnerProviderData(ownerId, GMAIL_PROVIDER, now());
      } catch (error) {
        recordFailure("account_deletion_local_cleanup", error);
        throw new GmailIntegrationServiceError(
          "unavailable",
          "Gmail account cleanup is temporarily unavailable.",
          { cause: error }
        );
      }

      // A failed or stale snapshot must not turn an unsnapshotted remote grant
      // into a false confirmation. The local purge remains authoritative and
      // account deletion may proceed with an explicit unconfirmed count.
      remoteUnconfirmed += connectionSnapshotFailed
        ? cleanup.connectionsPurged
        : Math.max(0, cleanup.connectionsPurged - connectionsAtStart.length);

      const revocations = await Promise.all(
        [...refreshTokens].map(async (token) => {
          try {
            return await revokeToken({ token, fetch: fetchProvider });
          } catch (error) {
            recordFailure("account_deletion_revocation", error);
            return "unconfirmed" as const;
          }
        })
      );
      remoteUnconfirmed += revocations.filter((outcome) => outcome === "unconfirmed").length;
      return { remoteUnconfirmed };
    },

    async disconnect(
      ownerId: string,
      connectionIdValue: string
    ): Promise<{ remoteRevocation: "revoked" | "unconfirmed" }> {
      const connectionId = z.uuid().parse(connectionIdValue);
      const connection = await connections.getConnection(ownerId, connectionId);
      // Local absence is idempotent, but without a durable provider-revocation
      // receipt it cannot prove the Google grant was already invalidated. This
      // also covers a retry after a crash between local purge and remote revoke.
      if (!connection) return { remoteRevocation: "unconfirmed" };
      const resolved = config();
      let remoteRevocation: "revoked" | "unconfirmed" = "unconfirmed";
      let refreshTokenValue: string | null = null;
      try {
        const stored = decryptGrant(ownerId, connection, resolved);
        refreshTokenValue = stored.refreshToken;
      } catch (error) {
        recordFailure("revocation", error);
      }
      try {
        const cleanup = await draftCommands.purgeConnectionWithCommands(
          ownerId,
          connectionId,
          GMAIL_PROVIDER,
          now()
        );
        if (!cleanup.connectionDeleted) {
          return { remoteRevocation: "unconfirmed" };
        }
      } catch (error) {
        recordFailure("draft_command_cleanup", error);
        throw new GmailIntegrationServiceError(
          "unavailable",
          "Gmail disconnect cleanup is temporarily unavailable.",
          { cause: error }
        );
      }
      if (refreshTokenValue) {
        try {
          remoteRevocation = await revokeToken({ token: refreshTokenValue, fetch: fetchProvider });
        } catch (error) {
          recordFailure("revocation", error);
        }
      }
      return { remoteRevocation };
    }
  };
}

export type GmailIntegrationService = ReturnType<typeof createGmailIntegrationService>;

export async function revokeGmailConnectionsForAccountDeletion(
  ownerId: string
): ReturnType<GmailIntegrationService["accountDeletion"]> {
  return createGmailIntegrationService().accountDeletion(ownerId);
}
