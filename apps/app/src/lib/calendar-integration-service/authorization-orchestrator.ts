import { randomBytes, randomUUID } from "node:crypto";

import {
  CALENDAR_CONNECTION_LIMIT,
  CalendarConnectionLimitError,
  CalendarConnectionOwnershipConflictError,
  CalendarIntegrationServiceError,
  OAUTH_TTL_MILLISECONDS,
  activeIdentityHash,
  authorizationFailureReason,
  calendarAccessInput,
  calendarProviderSubjectHashCandidates,
  containsIdentityHash,
  digest,
  decryptCalendarSecret,
  encryptCalendarSecret,
  envelopeFromTransaction,
  keyedDigestCandidates,
  localIdSchema,
  oauthPayloadSchema,
  safeReturnToSchema,
  type CalendarAuthorizationFailure,
  type CalendarIntegrationConfig,
  type CalendarIntegrationContext,
  type CalendarLifecycleRepository,
  type CalendarOAuthOutcome,
  type CalendarOAuthTransaction,
  type CalendarProviderTokenGrant,
  type OAuthPayload
} from "./shared";
import { signalDueWork } from "../due-work-wakeup";

export function createCalendarAuthorizationOrchestrator(context: CalendarIntegrationContext) {
  const { repository, provider, clock, ownerAccess, reportAuthorizationFailure, configuration } =
    context;

  async function beginAuthorization(input: {
    ownerId: string;
    sessionId: string;
    returnTo: string;
    reconnectConnectionId?: string;
    canWrite: boolean;
  }): Promise<URL> {
    if (!input.canWrite) throw new CalendarIntegrationServiceError("read_only", "Read only.");
    safeReturnToSchema.parse(input.returnTo);
    if (!provider.available(input.ownerId)) {
      throw new CalendarIntegrationServiceError(
        "unavailable",
        `${provider.displayName} authorization is temporarily unavailable.`
      );
    }
    const config = configuration();
    const transactionId = randomUUID();
    const proposedConnectionId = randomUUID();
    const state = randomBytes(32).toString("base64url");
    const nonce = randomBytes(32).toString("base64url");
    const codeVerifier = randomBytes(48).toString("base64url");
    const reconnect = input.reconnectConnectionId
      ? await repository.getConnection(
          input.ownerId,
          localIdSchema.parse(input.reconnectConnectionId)
        )
      : null;
    if (input.reconnectConnectionId && !reconnect) {
      throw new CalendarIntegrationServiceError("not_found", "Calendar account not found.");
    }
    if (
      !reconnect &&
      (await repository.listConnections(input.ownerId)).length >= CALENDAR_CONNECTION_LIMIT
    ) {
      throw new CalendarIntegrationServiceError(
        "conflict",
        "No more calendar accounts can be connected."
      );
    }
    const payload: OAuthPayload = { v: 1, codeVerifier, nonce, proposedConnectionId };
    const encrypted = encryptCalendarSecret(
      JSON.stringify(payload),
      { ownerId: input.ownerId, connectionId: transactionId, purpose: "oauth-pkce" },
      config.secrets!.credentialKeys
    );
    const sessionIdentity = activeIdentityHash(
      keyedDigestCandidates("oauth-session", input.sessionId, config.secrets!.identityKeys)
    );
    await repository.createOAuthTransaction(input.ownerId, {
      id: transactionId,
      provider: provider.provider,
      stateHash: digest("oauth-state", state),
      sessionIdHash: sessionIdentity.hash,
      sessionIdKeyVersion: sessionIdentity.keyVersion,
      mode: reconnect ? "reconnect" : "connect",
      ...(reconnect
        ? {
            expectedConnectionId: reconnect.id,
            expectedSubjectHash: reconnect.providerSubjectHash,
            expectedSubjectKeyVersion: reconnect.providerSubjectKeyVersion
          }
        : {}),
      payload: encrypted,
      expiresAt: new Date(clock().getTime() + OAUTH_TTL_MILLISECONDS),
      now: clock()
    });
    return provider.authorizationUrl({
      state,
      nonce,
      codeVerifier,
      loginHint: reconnect?.accountLabel ?? null
    });
  }

  function transactionPayload(
    transaction: CalendarOAuthTransaction,
    config: CalendarIntegrationConfig
  ): OAuthPayload {
    if (!config.secrets) {
      throw new CalendarIntegrationServiceError("unavailable", "Calendar secrets unavailable.");
    }
    const value = decryptCalendarSecret(
      envelopeFromTransaction(transaction),
      { ownerId: transaction.ownerId, connectionId: transaction.id, purpose: "oauth-pkce" },
      config.secrets.credentialKeys
    );
    return oauthPayloadSchema.parse(JSON.parse(value) as unknown);
  }

  function recordedOutcome(transaction: CalendarOAuthTransaction): CalendarOAuthOutcome {
    const kind =
      transaction.outcome === "already_connected"
        ? "already-connected"
        : transaction.outcome === "wrong_account"
          ? "wrong-account"
          : (transaction.outcome ?? "error");
    return {
      kind: kind as CalendarOAuthOutcome["kind"],
      accountId:
        transaction.resultingConnectionId ??
        (kind === "wrong-account" ? transaction.expectedConnectionId : null)
    };
  }

  async function completeAuthorization(input: {
    ownerId: string;
    sessionId: string;
    state: string;
    code?: string | null;
    error?: string | null;
  }): Promise<CalendarOAuthOutcome> {
    if (!provider.available(input.ownerId)) {
      return { kind: "error", accountId: null };
    }
    const config = configuration();
    if (!/^[A-Za-z0-9_-]{32,256}$/.test(input.state)) {
      return { kind: "error", accountId: null };
    }
    const lookup = {
      stateHash: digest("oauth-state", input.state),
      ownerId: input.ownerId,
      sessionIdentities: keyedDigestCandidates(
        "oauth-session",
        input.sessionId,
        config.secrets!.identityKeys
      )
    };
    const transaction = await repository.consumeOAuthTransaction({ ...lookup, now: clock() });
    if (!transaction) {
      const result = await repository.getOAuthTransactionResult(lookup);
      return result ? recordedOutcome(result) : { kind: "error", accountId: null };
    }
    const finish = async (
      outcome: Parameters<CalendarLifecycleRepository["completeOAuthTransaction"]>[2]["outcome"],
      resultingConnectionId?: string
    ) =>
      repository.completeOAuthTransaction(input.ownerId, transaction.id, {
        outcome,
        ...(resultingConnectionId ? { resultingConnectionId } : {}),
        now: clock()
      });
    if (input.error) {
      const outcome = input.error === "access_denied" ? "cancelled" : "error";
      await finish(outcome);
      return { kind: outcome, accountId: null };
    }
    if (!input.code || input.code.length > 4_096) {
      await finish("error");
      return { kind: "error", accountId: null };
    }

    const callbackAccess = await ownerAccess(input.ownerId, clock());
    if (!callbackAccess.canWrite) {
      await finish("error");
      return { kind: "error", accountId: transaction.expectedConnectionId };
    }

    let grant: CalendarProviderTokenGrant | null = null;
    let persistedConnectionId: string | null = null;
    let authorizationPhase: CalendarAuthorizationFailure["phase"] = "token_exchange";
    try {
      const payload = transactionPayload(transaction, config);
      grant = await provider.exchange({
        ownerId: input.ownerId,
        code: input.code,
        codeVerifier: payload.codeVerifier,
        nonce: payload.nonce,
        now: clock()
      });
      authorizationPhase = "identity_validation";
      const providerRefreshToken = provider.requireRefreshToken(grant);
      const subjectIdentities = calendarProviderSubjectHashCandidates(
        grant.identity.issuer,
        grant.identity.subject,
        config.secrets!.identityKeys
      );
      const activeSubjectIdentity = activeIdentityHash(subjectIdentities);
      const existing = await repository.findConnectionBySubjectHashes(subjectIdentities);
      if (
        transaction.mode === "reconnect" &&
        (!transaction.expectedSubjectHash ||
          !transaction.expectedSubjectKeyVersion ||
          !containsIdentityHash(subjectIdentities, {
            hash: transaction.expectedSubjectHash,
            keyVersion: transaction.expectedSubjectKeyVersion
          }))
      ) {
        await finish("wrong_account");
        return { kind: "wrong-account", accountId: transaction.expectedConnectionId };
      }
      if (existing && existing.ownerId !== input.ownerId) {
        await finish("error");
        return { kind: "error", accountId: null };
      }
      if (!existing && !transaction.expectedConnectionId) {
        const connections = await repository.listConnections(input.ownerId);
        if (connections.length >= CALENDAR_CONNECTION_LIMIT) {
          await finish("error");
          return { kind: "error", accountId: null };
        }
      }
      authorizationPhase = "calendar_discovery";
      const calendars =
        (await provider.calendars({
          accessToken: grant.accessToken,
          fallbackTimeZone: callbackAccess.timeZone,
          purpose: "authorization"
        })) ?? [];
      authorizationPhase = "connection_persistence";
      const connectionId =
        transaction.expectedConnectionId ?? existing?.id ?? payload.proposedConnectionId;
      const secret = encryptCalendarSecret(
        providerRefreshToken,
        { ownerId: input.ownerId, connectionId, purpose: "provider-refresh-token" },
        config.secrets!.credentialKeys
      );
      const confirmed = await repository.confirmConnection(input.ownerId, {
        id: connectionId,
        provider: provider.provider,
        providerSubjectHash: activeSubjectIdentity.hash,
        providerSubjectKeyVersion: activeSubjectIdentity.keyVersion,
        providerSubjectCandidates: subjectIdentities,
        accountLabel: grant.identity.email,
        grantedScopes: grant.grantedScopes,
        secret,
        ...(transaction.expectedConnectionId || existing
          ? { reconnectConnectionId: transaction.expectedConnectionId ?? existing!.id }
          : {}),
        now: clock()
      });
      persistedConnectionId = confirmed.connection.id;
      authorizationPhase = "calendar_setup";
      const previousCalendars = await repository.listCalendars(
        input.ownerId,
        confirmed.connection.id
      );
      const discoveredIds = new Set(calendars.map((calendar) => calendar.externalId));
      const removedHashes = new Set(
        previousCalendars
          .filter((calendar) => !discoveredIds.has(calendar.externalCalendarId))
          .map((calendar) => calendar.externalCalendarHash)
      );
      const attemptedRemovedChannels = new Set<string>();
      if (removedHashes.size > 0) {
        const removedChannels = (
          await repository.listWatchChannelsForConnection(input.ownerId, confirmed.connection.id)
        ).filter((channel) => removedHashes.has(channel.externalCalendarHash));
        await Promise.allSettled(
          removedChannels.map((channel) => {
            attemptedRemovedChannels.add(channel.providerChannelId);
            return provider.stopWatch({
              accessToken: grant!.accessToken,
              channelId: channel.providerChannelId,
              resourceId: channel.providerResourceId
            });
          })
        );
      }
      const replacement = await repository.replaceCalendars(
        input.ownerId,
        confirmed.connection.id,
        calendars.map((calendar) => calendarAccessInput(calendar, callbackAccess.timeZone)),
        clock()
      );
      await signalDueWork("sync-calendar-integrations", clock());
      const racedRemovedChannels = replacement.removed
        .flatMap(({ channels }) => channels)
        .filter((channel) => !attemptedRemovedChannels.has(channel.providerChannelId));
      await Promise.allSettled(
        racedRemovedChannels.map((channel) =>
          provider.stopWatch({
            accessToken: grant!.accessToken,
            channelId: channel.providerChannelId,
            resourceId: channel.providerResourceId
          })
        )
      );
      const discovered = replacement.calendars;
      await Promise.all(
        discovered
          .filter((calendar) => calendar.selected)
          .map((calendar) =>
            repository.markCalendarDue(
              input.ownerId,
              confirmed.connection.id,
              calendar.externalCalendarHash,
              clock()
            )
          )
      );
      if (discovered.some((calendar) => calendar.selected)) {
        await repository.markConnectionHealth(input.ownerId, confirmed.connection.id, {
          status: "syncing",
          reason: "initial_sync",
          now: clock()
        });
      }
      const alreadyConnected =
        transaction.mode === "connect" && Boolean(existing ?? confirmed.replayed);
      await finish(alreadyConnected ? "already_connected" : "connected", confirmed.connection.id);
      return {
        kind: alreadyConnected ? "already-connected" : "connected",
        accountId: confirmed.connection.id
      };
    } catch (error) {
      reportAuthorizationFailure({
        event: "calendar_authorization_failed",
        phase: authorizationPhase,
        reason: authorizationFailureReason(provider, error),
        connectionPersisted: persistedConnectionId !== null
      });
      if (persistedConnectionId) {
        try {
          await repository.markConnectionHealth(input.ownerId, persistedConnectionId, {
            status: "needs_reconnect",
            reason: "setup_incomplete",
            now: clock()
          });
          await finish("error", persistedConnectionId);
          return { kind: "error", accountId: persistedConnectionId };
        } catch {
          // The confirmed identity remains locally recoverable through Reconnect.
        }
      }
      try {
        await finish("error");
      } catch {
        // The consumed transaction still prevents callback replay.
      }
      if (error instanceof CalendarConnectionOwnershipConflictError) {
        return { kind: "error", accountId: null };
      }
      if (error instanceof CalendarConnectionLimitError) {
        return { kind: "error", accountId: null };
      }
      return { kind: "error", accountId: transaction.expectedConnectionId };
    }
  }

  return { beginAuthorization, completeAuthorization };
}
