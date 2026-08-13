import { createHash, randomUUID } from "node:crypto";

import {
  CalendarConnectionOwnershipConflictError,
  CalendarIntegrationConflictError,
  CalendarProviderSubjectQuarantinedError,
  calendarExternalIdHash,
  CalendarSelectionLimitError,
  type CalendarConnection,
  type CalendarConnectionCalendar,
  type CalendarOAuthTransaction,
  type CalendarKeyRotationRepository,
  type CalendarSyncClaim,
  type CalendarWatchChannel
} from "@uredan/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  calendarProviderSubjectHashCandidates,
  encryptCalendarSecret
} from "./calendar-secret-envelope";
import { resolveCalendarIntegrationConfig } from "./calendar-integration-config";
import {
  CalendarIntegrationServiceError,
  createCalendarIntegrationService,
  type CalendarLifecycleRepository
} from "./calendar-integration-service";
import {
  GoogleCalendarProviderError,
  type GoogleCalendarTokenGrant,
  type GoogleEventsPage
} from "./google-calendar-provider";

const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
const otherOwnerId = "f19967c1-7fcb-49d0-a0f9-e5ad3b3cc55e";
const connectionId = "5a3990c9-0dd2-4522-9c0f-38f97a7b4f16";
const otherConnectionId = "c9b292a7-4bbf-4aa5-9527-9513922265be";
const deletionClaimToken = "11111111-1111-4111-8111-111111111111";
const calendarHash = "b".repeat(64);
const projectionEpoch = "0:00000000-0000-4000-8000-000000000000";
const now = new Date("2026-03-29T12:00:00.000Z");

const environment = {
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  UREDAN_CALENDAR_PLATFORM_ENABLED: "true",
  UREDAN_GOOGLE_CALENDAR_ENABLED: "true",
  UREDAN_GOOGLE_CALENDAR_MODE: "live",
  GOOGLE_CALENDAR_OAUTH_CLIENT_ID: "calendar-client.apps.googleusercontent.com",
  GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET: "calendar-client-secret",
  UREDAN_CALENDAR_CREDENTIAL_ACTIVE_KEY: "sha256-n0-2jz4drIIgL5ql",
  UREDAN_CALENDAR_CREDENTIAL_KEYS: JSON.stringify({
    "sha256-n0-2jz4drIIgL5ql": Buffer.alloc(32, 4).toString("base64url")
  }),
  UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY: "sha256-S7Bvjk46dxXSAdVz",
  UREDAN_CALENDAR_IDENTITY_KEYS: JSON.stringify({
    "sha256-S7Bvjk46dxXSAdVz": Buffer.alloc(32, 7).toString("base64url")
  })
} as const;

const config = resolveCalendarIntegrationConfig(environment);
if (!config.secrets) throw new Error("Calendar test secrets were not resolved.");

function connection(
  id = connectionId,
  owner = ownerId,
  subjectHash = "a".repeat(64),
  subjectKeyVersion = config.secrets!.identityKeys.activeKeyVersion
): CalendarConnection {
  const secret = encryptCalendarSecret(
    "refresh-token",
    { ownerId: owner, connectionId: id, purpose: "provider-refresh-token" },
    config.secrets!.credentialKeys
  );
  return {
    id,
    ownerId: owner,
    provider: "google",
    providerSubjectHash: subjectHash,
    providerSubjectKeyVersion: subjectKeyVersion,
    accountLabel: `${id.slice(0, 4)}@example.test`,
    grantedScopes: ["openid", "email"],
    secretCiphertext: secret.ciphertext,
    secretNonce: secret.nonce,
    secretAuthTag: secret.authTag,
    secretKeyVersion: secret.keyVersion,
    status: "healthy",
    statusReason: null,
    connectedAt: now,
    lastConfirmedAt: now,
    lastDiscoveredAt: null,
    createdAt: now,
    updatedAt: now
  };
}

function calendar(overrides: Partial<CalendarConnectionCalendar> = {}): CalendarConnectionCalendar {
  return {
    ownerId,
    connectionId,
    externalCalendarId: "primary@example.test",
    externalCalendarHash: calendarHash,
    label: "Personal",
    providerColor: null,
    displayLabel: null,
    displayColor: null,
    timezone: "Europe/Zagreb",
    accessRole: "owner",
    primary: true,
    selected: true,
    status: "healthy",
    statusReason: null,
    syncToken: null,
    queryFingerprint: null,
    activeCohortId: null,
    pendingCohortId: null,
    syncClaimToken: null,
    syncClaimExpiresAt: null,
    retryCount: 0,
    nextSyncAt: now,
    lastConfirmedAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

function watch(overrides: Partial<CalendarWatchChannel> = {}): CalendarWatchChannel {
  return {
    id: randomUUID(),
    ownerId,
    connectionId,
    externalCalendarHash: calendarHash,
    providerChannelId: `channel-${randomUUID()}`,
    providerResourceId: "resource",
    providerResourceUri: "https://www.googleapis.com/calendar/v3/calendars/id/events",
    channelTokenHash: "c".repeat(64),
    state: "active",
    renewalClaimToken: null,
    renewalClaimExpiresAt: null,
    renewalRetryAt: null,
    expiresAt: new Date(now.getTime() + 60_000),
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

function watchTokenHash(value: string): string {
  return createHash("sha256")
    .update("uredan-calendar-lifecycle-v1")
    .update("\0")
    .update("watch-token")
    .update("\0")
    .update(value)
    .digest("hex");
}

function repository(
  overrides: Partial<CalendarLifecycleRepository> = {}
): CalendarLifecycleRepository {
  return {
    listConnections: vi.fn(async () => []),
    getCalendarProjectionEpoch: vi.fn(async () => projectionEpoch),
    beginCalendarOwnerDeletion: vi.fn(async () => ({
      claimToken: deletionClaimToken,
      claimExpiresAt: new Date(now.getTime() + 5 * 60_000),
      startedAt: now
    })),
    clearCalendarOwnerDeletion: vi.fn(async () => true),
    quarantineConnectionSubject: vi.fn(async () => ({
      provider: "google" as const,
      providerSubjectHash: "a".repeat(64),
      providerSubjectKeyVersion: config.secrets!.identityKeys.activeKeyVersion,
      expiresAt: new Date(now.getTime() + 10 * 60_000),
      createdAt: now,
      updatedAt: now
    })),
    quarantineOwnerConnectionSubjects: vi.fn(async () => []),
    claimConnectionsForDiscovery: vi.fn(async () => []),
    getConnection: vi.fn(async () => null),
    findConnectionBySubjectHashes: vi.fn(async () => null),
    listCalendars: vi.fn(async () => []),
    listWatchChannelsForConnection: vi.fn(async () => []),
    createOAuthTransaction: vi.fn(),
    consumeOAuthTransaction: vi.fn(async () => null),
    completeOAuthTransaction: vi.fn(),
    getOAuthTransactionResult: vi.fn(async () => null),
    confirmConnection: vi.fn(),
    markConnectionHealth: vi.fn(),
    replaceCalendars: vi.fn(),
    setCalendarSelectedByHash: vi.fn(),
    setCalendarPreferencesByHash: vi.fn(),
    claimDueCalendars: vi.fn(async () => []),
    beginSyncCohort: vi.fn(),
    upsertObservationPage: vi.fn(async () => 0),
    completeSyncCohort: vi.fn(),
    resetIncrementalSync: vi.fn(),
    markCalendarDue: vi.fn(async () => true),
    retryConnectionSync: vi.fn(async () => 1),
    markCalendarSyncFailure: vi.fn(),
    saveWatchChannel: vi.fn(),
    getWatchChannelByProviderId: vi.fn(async () => null),
    claimWatchChannelsDueForRenewal: vi.fn(async () => []),
    releaseWatchChannelRenewal: vi.fn(async () => true),
    removeClaimedWatchChannel: vi.fn(async () => true),
    removeWatchChannel: vi.fn(async () => true),
    prepareDisconnect: vi.fn(async () => null),
    purgeConnection: vi.fn(async () => false),
    purgeOwner: vi.fn(async () => 0),
    getOperationalHealth: vi.fn(async () => ({
      selectedSources: 0,
      dueSources: 0,
      oldestDueAgeSeconds: null,
      unconfirmedSources: 0,
      oldestUnconfirmedAgeSeconds: null,
      p50FreshnessAgeSeconds: null,
      p95FreshnessAgeSeconds: null,
      openCircuits: 0,
      staleSources: 0,
      reconnectRequiredSources: 0,
      unavailableSources: 0,
      storageLimitedSources: 0
    })),
    pruneRetainedData: vi.fn(),
    ...overrides
  } as CalendarLifecycleRepository;
}

function provider(overrides: Record<string, unknown> = {}) {
  return {
    exchange: vi.fn(),
    refresh: vi.fn(async () => ({
      accessToken: "access-token",
      expiresAt: new Date(now.getTime() + 60_000),
      grantedScopes: null
    })),
    calendars: vi.fn(async () => []),
    events: vi.fn(),
    watch: vi.fn(),
    stopWatch: vi.fn(async () => "stopped" as const),
    revoke: vi.fn(async () => "revoked" as const),
    ...overrides
  };
}

function oauthRepository(input: {
  reconnect?: CalendarConnection;
  existing?: CalendarConnection | null;
  lookupError?: Error;
  confirmError?: Error;
}) {
  let transaction: CalendarOAuthTransaction | null = null;
  let completed: CalendarOAuthTransaction | null = null;
  let consumed = false;
  const repo = repository({
    listConnections: vi.fn(async () => []),
    getConnection: vi.fn(async () => input.reconnect ?? null),
    createOAuthTransaction: vi.fn(async (owner, value) => {
      transaction = {
        id: value.id,
        ownerId: owner,
        provider: value.provider,
        stateHash: value.stateHash,
        sessionIdHash: value.sessionIdHash,
        sessionIdKeyVersion: value.sessionIdKeyVersion,
        mode: value.mode,
        expectedConnectionId: value.expectedConnectionId ?? null,
        expectedSubjectHash: value.expectedSubjectHash ?? null,
        expectedSubjectKeyVersion: value.expectedSubjectKeyVersion ?? null,
        payloadCiphertext: value.payload.ciphertext,
        payloadNonce: value.payload.nonce,
        payloadAuthTag: value.payload.authTag,
        payloadKeyVersion: value.payload.keyVersion,
        expiresAt: value.expiresAt,
        consumedAt: null,
        outcome: null,
        resultingConnectionId: null,
        createdAt: value.now ?? now,
        updatedAt: value.now ?? now
      };
      return transaction;
    }),
    consumeOAuthTransaction: vi.fn(async () => {
      if (consumed) return null;
      consumed = true;
      return transaction;
    }),
    getOAuthTransactionResult: vi.fn(async () => completed),
    completeOAuthTransaction: vi.fn(async (_owner, _id, value) => {
      completed = {
        ...transaction!,
        consumedAt: now,
        outcome: value.outcome,
        resultingConnectionId: value.resultingConnectionId ?? null,
        updatedAt: value.now ?? now
      };
      return completed;
    }),
    findConnectionBySubjectHashes: input.lookupError
      ? vi.fn(async () => {
          throw input.lookupError;
        })
      : vi.fn(async () => input.existing ?? null),
    confirmConnection: input.confirmError
      ? vi.fn(async () => {
          throw input.confirmError;
        })
      : vi.fn()
  });
  return repo;
}

const grant: GoogleCalendarTokenGrant = {
  accessToken: "new-access-token",
  refreshToken: "new-refresh-token",
  expiresAt: new Date(now.getTime() + 60_000),
  grantedScopes: [
    "openid",
    "email",
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    "https://www.googleapis.com/auth/calendar.events.readonly"
  ],
  identity: {
    issuer: "accounts.google.com",
    subject: "selected-subject",
    email: "selected@example.test"
  }
};

describe("calendar integration lifecycle service", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns only aggregate operational health from the lifecycle repository", async () => {
    const getOperationalHealth = vi.fn(async () => ({
      selectedSources: 4,
      dueSources: 2,
      oldestDueAgeSeconds: 901,
      unconfirmedSources: 1,
      oldestUnconfirmedAgeSeconds: 1_801,
      p50FreshnessAgeSeconds: 300,
      p95FreshnessAgeSeconds: 1_900,
      openCircuits: 1,
      staleSources: 1,
      reconnectRequiredSources: 0,
      unavailableSources: 1,
      storageLimitedSources: 0
    }));
    const service = createCalendarIntegrationService({
      repository: repository({ getOperationalHealth }),
      now: () => now
    });

    await expect(service.operationalHealth()).resolves.toMatchObject({
      selectedSources: 4,
      p95FreshnessAgeSeconds: 1_900,
      openCircuits: 1
    });
    expect(getOperationalHealth).toHaveBeenCalledWith({ now });
  });

  it("keeps full key inventory off minute maintenance and reserves it for the deployment gate", async () => {
    const repo = repository({
      pruneRetainedData: vi.fn(async () => ({
        observations: 0,
        watchChannels: 0,
        oauthTransactions: 0,
        providerSubjectQuarantines: 0,
        orphanEvents: 0,
        staleSources: 0,
        oldestStaleSourceAgeSeconds: null,
        hasMore: false,
        backlog: {
          staleSources: false,
          observations: false,
          watchChannels: false,
          oauthTransactions: false,
          providerSubjectQuarantines: false,
          orphanEvents: false
        }
      }))
    });
    const keyRotationInventory = vi.fn(async () => ({
      credentialConnections: [],
      credentialOAuthTransactions: [],
      identityConnections: [],
      identityOAuthExpectedSubjects: [],
      identityOAuthSessions: [],
      identityQuarantines: []
    }));
    const keyRotationRepository = {
      listCredentialRotationCandidates: vi.fn(async () => []),
      replaceCredentialRotationCandidate: vi.fn(async () => true),
      keyRotationInventory
    } as CalendarKeyRotationRepository;
    const service = createCalendarIntegrationService({
      repository: repo,
      keyRotationRepository,
      environment,
      now: () => now
    });

    await expect(service.maintenance()).resolves.toMatchObject({
      keyRotation: { configured: true, rotation: { attempted: 0 } }
    });
    expect(keyRotationInventory).not.toHaveBeenCalled();
    await expect(service.keyRetirement()).resolves.toMatchObject({
      keyRotation: { configured: true, credential: { ready: true }, identity: { ready: true } }
    });
    expect(keyRotationInventory).toHaveBeenCalledOnce();
  });

  it("keeps retained accounts visible but unavailable behind the provider kill switch", async () => {
    const account = connection();
    const repo = repository({
      listConnections: vi.fn(async () => [account]),
      listCalendars: vi.fn(async () => [calendar()])
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment: { ...environment, UREDAN_GOOGLE_CALENDAR_ENABLED: "false" }
    });

    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      enabled: true,
      available: false,
      accounts: [
        {
          id: connectionId,
          status: "unavailable",
          calendars: [
            { id: calendarHash, status: "unavailable", lastConfirmedAt: now.toISOString() }
          ]
        }
      ]
    });
  });

  it("keeps non-cohort accounts visible while blocking verification-cohort mutations", async () => {
    const stored = connection();
    const repo = repository({
      getConnection: vi.fn(async () => stored),
      listConnections: vi.fn(async () => [stored]),
      listCalendars: vi.fn(async () => [calendar()])
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment: {
        ...environment,
        UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS: otherOwnerId
      }
    });

    await expect(service.accounts(ownerId, false)).resolves.toMatchObject({
      enabled: true,
      available: false,
      accounts: [{ id: connectionId, status: "unavailable" }]
    });
    await expect(
      service.beginAuthorization({
        ownerId,
        sessionId: "session",
        returnTo: "/settings/integrations",
        canWrite: true
      })
    ).rejects.toMatchObject({ code: "unavailable" });
    await expect(
      service.selectCalendar({
        ownerId,
        connectionId,
        calendarId: calendarHash,
        selected: false,
        canWrite: true
      })
    ).rejects.toMatchObject({ code: "unavailable" });
    await expect(
      service.retryConnection({ ownerId, connectionId, canWrite: true })
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(repo.createOAuthTransaction).not.toHaveBeenCalled();
    expect(repo.setCalendarSelectedByHash).not.toHaveBeenCalled();
    expect(repo.retryConnectionSync).not.toHaveBeenCalled();
  });

  it("presents selected account and calendar data stale while planner access is read-only", async () => {
    const account = connection();
    const repo = repository({
      listConnections: vi.fn(async () => [account]),
      listCalendars: vi.fn(async () => [calendar()])
    });
    const service = createCalendarIntegrationService({ repository: repo, environment });

    await expect(service.accounts(ownerId, true)).resolves.toMatchObject({
      readOnly: true,
      accounts: [{ status: "stale", calendars: [{ status: "stale" }] }]
    });
  });

  it("rejects a 26th new account while leaving reconnect available", async () => {
    const accounts = Array.from({ length: 25 }, (_, index) =>
      connection(
        `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000`,
        ownerId,
        index.toString(16).padStart(64, "0")
      )
    );
    const repo = repository({ listConnections: vi.fn(async () => accounts) });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });

    await expect(
      service.beginAuthorization({
        ownerId,
        sessionId: "session",
        returnTo: "/settings/integrations",
        canWrite: true
      })
    ).rejects.toBeInstanceOf(CalendarIntegrationServiceError);
    expect(repo.createOAuthTransaction).not.toHaveBeenCalled();
  });

  it("replays a wrong-account outcome without revoking another stored account grant", async () => {
    const reconnect = connection(connectionId, ownerId, "d".repeat(64));
    const selected = connection(otherConnectionId, ownerId, "e".repeat(64));
    const repo = oauthRepository({ reconnect, existing: selected });
    const google = provider({ exchange: vi.fn(async () => grant) });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      reconnectConnectionId: connectionId,
      canWrite: true
    });
    const state = authorization.searchParams.get("state")!;

    await expect(
      service.completeAuthorization({ ownerId, sessionId: "session", state, code: "code" })
    ).resolves.toEqual({ kind: "wrong-account", accountId: connectionId });
    await expect(
      service.completeAuthorization({ ownerId, sessionId: "session", state, code: "code" })
    ).resolves.toEqual({ kind: "wrong-account", accountId: connectionId });
    expect(google.exchange).toHaveBeenCalledOnce();
    expect(google.revoke).not.toHaveBeenCalled();
  });

  it("rechecks planner entitlement on the OAuth callback before token exchange", async () => {
    const repo = oauthRepository({ existing: null });
    const google = provider({ exchange: vi.fn(async () => grant) });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: false, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toEqual({ kind: "error", accountId: null });
    expect(google.exchange).not.toHaveBeenCalled();
  });

  it("reports only a bounded authorization phase and failure class", async () => {
    const repo = oauthRepository({ existing: null });
    const rawProviderMessage = "secret token response details";
    const google = provider({
      exchange: vi.fn(async () => {
        throw new GoogleCalendarProviderError("invalid_grant", rawProviderMessage);
      })
    });
    const reportAuthorizationFailure = vi.fn();
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      reportAuthorizationFailure,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toEqual({ kind: "error", accountId: null });

    expect(reportAuthorizationFailure).toHaveBeenCalledWith({
      event: "calendar_authorization_failed",
      phase: "token_exchange",
      reason: "invalid_grant",
      connectionPersisted: false
    });
    expect(JSON.stringify(reportAuthorizationFailure.mock.calls)).not.toContain(rawProviderMessage);
  });

  it.each<[string, Error]>([
    ["subject lookup outage", new Error("lookup unavailable")],
    ["concurrent ownership winner", new CalendarConnectionOwnershipConflictError()],
    ["active subject quarantine", new CalendarProviderSubjectQuarantinedError()]
  ])("does not revoke a possibly stored grant after %s", async (_label, failure) => {
    const failsDuringConfirmation =
      failure instanceof CalendarConnectionOwnershipConflictError ||
      failure instanceof CalendarProviderSubjectQuarantinedError;
    const repo = oauthRepository({
      ...(failsDuringConfirmation
        ? { existing: null, confirmError: failure }
        : { lookupError: failure })
    });
    const google = provider({
      exchange: vi.fn(async () => grant),
      calendars: vi.fn(async () => [
        {
          externalId: "primary@example.test",
          label: "Personal",
          accessRole: "owner" as const,
          selectable: true,
          primary: true,
          providerSelected: true,
          sourceTimezone: "Europe/Zagreb"
        }
      ])
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toMatchObject({ kind: "error" });
    expect(google.revoke).not.toHaveBeenCalled();
  });

  it("never revokes a discarded callback token after a successful empty lookup", async () => {
    const repo = oauthRepository({ existing: null });
    const google = provider({
      exchange: vi.fn(async () => grant),
      calendars: vi.fn(async () => {
        throw new Error("CalendarList unavailable after a concurrent winner");
      })
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toMatchObject({ kind: "error" });
    expect(repo.findConnectionBySubjectHashes).toHaveBeenCalledOnce();
    expect(google.revoke).not.toHaveBeenCalled();
  });

  it("attempts every watch stop and grant revocation before mandatory local purge", async () => {
    const stored = connection();
    const channels = [watch(), watch()];
    const repo = repository({
      prepareDisconnect: vi.fn(async () => ({ connection: stored, channels })),
      purgeConnection: vi.fn(async () => true)
    });
    const stopWatch = vi
      .fn()
      .mockResolvedValueOnce("unconfirmed")
      .mockRejectedValueOnce(new Error("provider unavailable"));
    const google = provider({ stopWatch });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google
    });

    await expect(service.disconnect(ownerId, connectionId)).resolves.toEqual({
      projectionEpoch,
      remoteRevocation: "unconfirmed"
    });
    expect(stopWatch).toHaveBeenCalledTimes(2);
    expect(google.revoke).toHaveBeenCalledWith({ token: "refresh-token" });
    expect(repo.quarantineConnectionSubject).toHaveBeenCalledWith(ownerId, connectionId, now);
    expect(repo.purgeConnection).toHaveBeenCalledWith(ownerId, connectionId, now);
  });

  it("does not start remote or local disconnect cleanup without a subject quarantine", async () => {
    const stored = connection();
    const repo = repository({
      prepareDisconnect: vi.fn(async () => ({ connection: stored, channels: [] })),
      quarantineConnectionSubject: vi.fn(async () => null)
    });
    const google = provider();
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google
    });

    await expect(service.disconnect(ownerId, connectionId)).rejects.toMatchObject({
      code: "conflict",
      message: "Disconnect failed."
    });
    expect(google.refresh).not.toHaveBeenCalled();
    expect(google.revoke).not.toHaveBeenCalled();
    expect(repo.purgeConnection).not.toHaveBeenCalled();
  });

  it("stops only the deselected calendar watches, then purges it locally", async () => {
    const stored = connection();
    const target = calendar();
    const other = calendar({
      externalCalendarId: "other@example.test",
      externalCalendarHash: "f".repeat(64),
      label: "Other"
    });
    const targetWatch = watch();
    const otherWatch = watch({ externalCalendarHash: other.externalCalendarHash });
    const listCalendars = vi.fn().mockResolvedValueOnce([target, other]).mockResolvedValue([other]);
    const repo = repository({
      getConnection: vi.fn(async () => stored),
      listConnections: vi.fn(async () => [stored]),
      listCalendars,
      listWatchChannelsForConnection: vi.fn(async () => [targetWatch, otherWatch]),
      setCalendarSelectedByHash: vi.fn(async () => ({ ...target, selected: false }))
    });
    const google = provider({ stopWatch: vi.fn(async () => "unconfirmed" as const) });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google
    });

    await service.selectCalendar({
      ownerId,
      connectionId,
      calendarId: calendarHash,
      selected: false,
      canWrite: true
    });
    expect(google.stopWatch).toHaveBeenCalledOnce();
    expect(google.stopWatch).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: targetWatch.providerChannelId })
    );
    expect(repo.setCalendarSelectedByHash).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      calendarHash,
      false,
      now
    );
  });

  it("maps the atomic owner-wide selection cap to a safe conflict", async () => {
    const stored = connection();
    const target = calendar({ selected: false });
    const repo = repository({
      getConnection: vi.fn(async () => stored),
      listCalendars: vi.fn(async () => [target]),
      setCalendarSelectedByHash: vi.fn(async () => {
        throw new CalendarSelectionLimitError();
      })
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });

    await expect(
      service.selectCalendar({
        ownerId,
        connectionId,
        calendarId: calendarHash,
        selected: true,
        canWrite: true
      })
    ).rejects.toMatchObject({
      code: "selection_limit",
      message: "You can enable up to 100 calendars."
    });
    expect(repo.markCalendarDue).not.toHaveBeenCalled();
  });

  it("saves owner-scoped calendar presentation preferences and returns the effective values", async () => {
    const stored = connection();
    const customized = calendar({
      providerColor: "#0B8043",
      displayLabel: "Focus time",
      displayColor: "#7C3AED"
    });
    const repo = repository({
      getConnection: vi.fn(async () => stored),
      listConnections: vi.fn(async () => [stored]),
      listCalendars: vi.fn(async () => [customized]),
      setCalendarPreferencesByHash: vi.fn(async () => customized),
      getCalendarProjectionEpoch: vi.fn(async () => "2:00000000-0000-4000-8000-000000000001")
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });

    await expect(
      service.updateCalendarPreferences({
        ownerId,
        connectionId,
        calendarId: calendarHash,
        displayLabel: "Focus time",
        displayColor: "#7C3AED",
        canWrite: true
      })
    ).resolves.toMatchObject({
      projectionEpoch: "2:00000000-0000-4000-8000-000000000001",
      account: {
        primaryCalendarLabel: "Focus time",
        calendars: [
          {
            id: calendarHash,
            label: "Focus time",
            providerLabel: "Personal",
            displayLabel: "Focus time",
            color: "#7C3AED",
            defaultColor: "#0B8043",
            providerColor: "#0B8043",
            displayColor: "#7C3AED"
          }
        ]
      }
    });
    expect(repo.setCalendarPreferencesByHash).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      calendarHash,
      { displayLabel: "Focus time", displayColor: "#7C3AED", now }
    );
  });

  it("does not write calendar preferences for read-only owners", async () => {
    const repo = repository();
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });

    await expect(
      service.updateCalendarPreferences({
        ownerId,
        connectionId,
        calendarId: calendarHash,
        displayLabel: "Focus time",
        displayColor: "#7C3AED",
        canWrite: false
      })
    ).rejects.toMatchObject({ code: "read_only" });
    expect(repo.setCalendarPreferencesByHash).not.toHaveBeenCalled();
  });

  it("queues an owner-scoped account retry without another provider round trip", async () => {
    const stored = connection();
    const selected = calendar({ status: "unavailable", retryCount: 5 });
    const repo = repository({
      getConnection: vi.fn(async () => stored),
      listConnections: vi.fn(async () => [stored]),
      listCalendars: vi.fn(async () => [selected])
    });
    const google = provider();
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google
    });

    await expect(
      service.retryConnection({ ownerId, connectionId, canWrite: true })
    ).resolves.toMatchObject({ id: connectionId, status: "healthy" });
    expect(repo.retryConnectionSync).toHaveBeenCalledWith(ownerId, connectionId, now);
    expect(google.refresh).not.toHaveBeenCalled();
    expect(google.events).not.toHaveBeenCalled();
  });

  it("returns a safe conflict when an account has no enabled calendar to retry", async () => {
    const stored = connection();
    const repo = repository({
      getConnection: vi.fn(async () => stored),
      listCalendars: vi.fn(async () => [calendar({ selected: false })])
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });

    await expect(
      service.retryConnection({ ownerId, connectionId, canWrite: true })
    ).rejects.toMatchObject({
      code: "nothing_to_retry",
      message: "This account has no enabled calendars to sync."
    });
    expect(repo.retryConnectionSync).not.toHaveBeenCalled();
  });

  it("does not launch account cleanup without the single-winner deletion fence", async () => {
    const repo = repository({
      quarantineOwnerConnectionSubjects: vi.fn(async () => {
        throw new CalendarIntegrationConflictError();
      })
    });
    const service = createCalendarIntegrationService({ repository: repo, environment });

    await expect(service.accountDeletion(ownerId, deletionClaimToken)).rejects.toBeInstanceOf(
      CalendarIntegrationConflictError
    );
    expect(repo.prepareDisconnect).not.toHaveBeenCalled();
    expect(repo.purgeOwner).not.toHaveBeenCalled();
  });

  it("exposes explicit acquisition and recovery of the owner deletion fence", async () => {
    const repo = repository();
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });

    await expect(service.beginAccountDeletion(ownerId)).resolves.toMatchObject({
      claimToken: deletionClaimToken
    });
    await expect(service.clearAccountDeletion(ownerId, deletionClaimToken)).resolves.toBe(true);
    expect(repo.beginCalendarOwnerDeletion).toHaveBeenCalledWith(ownerId, { now });
    expect(repo.clearCalendarOwnerDeletion).toHaveBeenCalledWith(ownerId, deletionClaimToken);
  });

  it("settles aborted remote cleanup before purge so a later owner cannot receive a late revoke", async () => {
    vi.useFakeTimers();
    try {
      const connections = Array.from({ length: 25 }, (_, index) =>
        connection(
          `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000`,
          ownerId,
          index.toString(16).padStart(64, "0")
        )
      );
      const order: string[] = [];
      const repo = repository({
        listConnections: vi.fn(async () => connections),
        prepareDisconnect: vi.fn(async (_owner, id) => ({
          connection: connections.find((candidate) => candidate.id === id)!,
          channels: []
        })),
        purgeOwner: vi.fn(async () => {
          order.push("local-purge");
          return connections.length;
        })
      });
      const refresh = vi.fn(
        async (input: { signal?: AbortSignal }) =>
          new Promise<never>((_resolve, reject) => {
            const aborted = () => {
              order.push("remote-settled");
              reject(input.signal?.reason ?? new DOMException("Aborted", "AbortError"));
            };
            if (input.signal?.aborted) aborted();
            else input.signal?.addEventListener("abort", aborted, { once: true });
          })
      );
      const google = provider({ refresh });
      const service = createCalendarIntegrationService({
        repository: repo,
        environment,
        provider: google,
        accountDeletionRemoteBudgetMs: 5
      });

      const deletion = service.accountDeletion(ownerId, deletionClaimToken);
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(4));
      await vi.advanceTimersByTimeAsync(5);
      await expect(deletion).resolves.toEqual({ remoteUnconfirmed: 25 });
      expect(repo.prepareDisconnect).toHaveBeenCalledTimes(25);
      expect(repo.quarantineOwnerConnectionSubjects).toHaveBeenCalledWith(
        ownerId,
        deletionClaimToken,
        expect.any(Date)
      );
      expect(repo.purgeOwner).toHaveBeenCalledWith(ownerId, {
        deletionClaimToken,
        now: expect.any(Date)
      });
      expect(order).toEqual([
        "remote-settled",
        "remote-settled",
        "remote-settled",
        "remote-settled",
        "local-purge"
      ]);

      order.push("other-owner-connected");
      await vi.advanceTimersByTimeAsync(30_000);
      expect(google.revoke).not.toHaveBeenCalled();
      expect(order.at(-1)).toBe("other-owner-connected");
    } finally {
      vi.useRealTimers();
    }
  });

  it("propagates mandatory local account-deletion purge failure", async () => {
    const repo = repository({
      purgeOwner: vi.fn(async () => {
        throw new Error("local purge unavailable");
      })
    });
    const service = createCalendarIntegrationService({ repository: repo, environment });

    await expect(service.accountDeletion(ownerId, deletionClaimToken)).rejects.toThrow(
      "local purge unavailable"
    );
  });

  it.each([
    ["lookup", "unexpected"],
    ["provider_create", "provider_response"],
    ["persist", "unexpected"]
  ] as const)(
    "keeps authoritative sync successful and reports a bounded %s watch failure",
    async (stage, reason) => {
      const rawFailure = `private ${stage} response with access-token and calendar identity`;
      const pending = calendar({
        syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
      }) as CalendarSyncClaim;
      const claim = { ...pending, claimToken: pending.syncClaimToken! };
      const repo = repository({
        claimDueCalendars: vi.fn(async () => [claim]),
        getConnection: vi.fn(async () => connection()),
        beginSyncCohort: vi.fn(async () => pending),
        completeSyncCohort: vi.fn(async () => pending),
        listWatchChannelsForConnection:
          stage === "lookup"
            ? vi.fn(async () => {
                throw new Error(rawFailure);
              })
            : vi.fn(async () => []),
        saveWatchChannel:
          stage === "persist"
            ? vi.fn(async () => {
                throw new Error(rawFailure);
              })
            : vi.fn(async () => watch())
      });
      const google = provider({
        events: vi.fn(async () => ({
          events: [],
          nextPageToken: null,
          nextSyncToken: "sync-token"
        })),
        watch:
          stage === "provider_create"
            ? vi.fn(async () => {
                throw new GoogleCalendarProviderError("provider_response", rawFailure);
              })
            : vi.fn(async () => ({
                channelId: randomUUID(),
                resourceId: "opaque-resource",
                resourceUri:
                  "https://www.googleapis.com/calendar/v3/calendars/calendar%40example.test/events?alt=json",
                expiresAt: new Date(now.getTime() + 60_000)
              }))
      });
      const reportWatchSetupFailure = vi.fn();
      const service = createCalendarIntegrationService({
        repository: repo,
        environment,
        now: () => now,
        provider: google,
        reportWatchSetupFailure,
        ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
      });

      await expect(service.syncDue()).resolves.toMatchObject({
        claimed: 1,
        synced: 1,
        failed: 0,
        watchSetup: {
          attempted: 1,
          created: 0,
          failed: 1
        }
      });
      expect(reportWatchSetupFailure).toHaveBeenCalledWith({
        event: "calendar_watch_setup_failed",
        stage,
        reason
      });
      const diagnostic = JSON.stringify(reportWatchSetupFailure.mock.calls);
      expect(diagnostic).not.toContain(rawFailure);
      expect(diagnostic).not.toContain(ownerId);
      expect(diagnostic).not.toContain(claim.externalCalendarId);
    }
  );

  it("persists a compatible Google watch after successful authoritative sync", async () => {
    const pending = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const claim = { ...pending, claimToken: pending.syncClaimToken! };
    const saveWatchChannel = vi.fn(async () => watch());
    const repo = repository({
      claimDueCalendars: vi.fn(async () => [claim]),
      getConnection: vi.fn(async () => connection()),
      beginSyncCohort: vi.fn(async () => pending),
      completeSyncCohort: vi.fn(async () => pending),
      listWatchChannelsForConnection: vi.fn(async () => []),
      saveWatchChannel
    });
    const google = provider({
      events: vi.fn(async () => ({
        events: [],
        nextPageToken: null,
        nextSyncToken: "sync-token"
      })),
      watch: vi.fn(async () => ({
        channelId: "c1470dd0-eed2-4bfb-a1d4-64a7d5e39c58",
        resourceId: "opaque-resource",
        resourceUri:
          "https://www.googleapis.com/calendar/v3/calendars/calendar%40example.test/events?alt=json",
        expiresAt: new Date(now.getTime() + 60_000)
      }))
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.syncDue()).resolves.toMatchObject({
      synced: 1,
      failed: 0,
      watchSetup: { attempted: 1, created: 1, failed: 0 }
    });
    expect(saveWatchChannel).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({
        providerChannelId: "c1470dd0-eed2-4bfb-a1d4-64a7d5e39c58",
        providerResourceId: "opaque-resource",
        providerResourceUri:
          "https://www.googleapis.com/calendar/v3/calendars/calendar%40example.test/events?alt=json"
      })
    );
  });

  it("restarts 410 recovery as a fresh Zagreb-local bounded cohort", async () => {
    const stored = connection();
    let claim = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    claim = { ...claim, claimToken: claim.syncClaimToken! };
    const beginSyncCohort = vi.fn(
      async (..._args: Parameters<CalendarLifecycleRepository["beginSyncCohort"]>) => claim
    );
    const upsertObservationPage = vi.fn(
      async (...args: Parameters<CalendarLifecycleRepository["upsertObservationPage"]>) =>
        args[4].length
    );
    const repo = repository({
      claimDueCalendars: vi.fn(async () => [claim]),
      getConnection: vi.fn(async () => stored),
      beginSyncCohort,
      upsertObservationPage,
      completeSyncCohort: vi.fn(async () => claim),
      resetIncrementalSync: vi.fn(async () => claim),
      replaceCalendars: vi.fn(async () => ({ calendars: [claim], removed: [] })),
      listWatchChannelsForConnection: vi.fn(async () => [])
    });
    const events = vi.fn<(_input: unknown) => Promise<GoogleEventsPage>>(async () => ({
      events: [],
      nextPageToken: null,
      nextSyncToken: "first"
    }));
    const google = provider({
      calendars: vi.fn(async () => [
        {
          externalId: claim.externalCalendarId,
          label: claim.label,
          accessRole: claim.accessRole,
          selectable: true,
          primary: true,
          providerSelected: true,
          sourceTimezone: claim.timezone
        }
      ]),
      events,
      watch: vi.fn(async () => {
        throw new Error("no watch");
      })
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await service.syncDue();
    const fingerprint = beginSyncCohort.mock.calls[0]![3].queryFingerprint;
    claim = { ...claim, syncToken: "incremental", queryFingerprint: fingerprint };
    events
      .mockResolvedValueOnce({
        events: [
          {
            externalEventId: "old-change",
            recurringEventId: null,
            originalStart: null,
            status: "cancelled",
            visibility: "busy",
            availability: "busy",
            title: "Busy",
            interval: null,
            externalUrl: null
          }
        ],
        nextPageToken: "incremental-page-2",
        nextSyncToken: null
      })
      .mockRejectedValueOnce(new GoogleCalendarProviderError("sync_token_gone", "expired"))
      .mockResolvedValueOnce({
        events: [
          {
            externalEventId: "replacement",
            recurringEventId: null,
            originalStart: null,
            status: "cancelled",
            visibility: "busy",
            availability: "busy",
            title: "Busy",
            interval: null,
            externalUrl: null
          }
        ],
        nextPageToken: null,
        nextSyncToken: "replacement-token"
      });

    await expect(service.syncDue()).resolves.toMatchObject({ observations: 1, synced: 1 });
    expect(repo.resetIncrementalSync).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      "primary@example.test",
      expect.objectContaining({ claimToken: claim.claimToken, reason: "sync_token_gone" })
    );
    const replacementCall = events.mock.calls.at(-1)![0];
    expect(replacementCall).not.toHaveProperty("syncToken");
    expect(replacementCall).toMatchObject({
      timeMin: "2026-02-26T23:00:00.000Z",
      timeMax: "2027-03-29T22:00:00.000Z"
    });
  });

  it("canonicalizes Google issuer aliases before lifecycle subject lookup", async () => {
    const expected = calendarProviderSubjectHashCandidates(
      "https://accounts.google.com",
      grant.identity.subject,
      config.secrets!.identityKeys
    )[0]!;
    const repo = oauthRepository({
      existing: connection(otherConnectionId, otherOwnerId, expected.hash)
    });
    const google = provider({ exchange: vi.fn(async () => grant) });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });
    await service.completeAuthorization({
      ownerId,
      sessionId: "session",
      state: authorization.searchParams.get("state")!,
      code: "code"
    });

    expect(repo.findConnectionBySubjectHashes).toHaveBeenCalledWith(
      expect.arrayContaining([expected])
    );
    expect(google.revoke).not.toHaveBeenCalled();
  });

  it("binds reconnect to a historical identity and asks persistence to migrate it to active", async () => {
    const activeIdentityVersion = "sha256-JXjM-GRbLR3BDEZe";
    const historicalIdentityVersion = config.secrets!.identityKeys.activeKeyVersion;
    const rotationEnvironment = {
      ...environment,
      UREDAN_CALENDAR_IDENTITY_ACTIVE_KEY: activeIdentityVersion,
      UREDAN_CALENDAR_IDENTITY_KEYS: JSON.stringify({
        [activeIdentityVersion]: Buffer.alloc(32, 8).toString("base64url"),
        [historicalIdentityVersion]: Buffer.alloc(32, 7).toString("base64url")
      })
    };
    const rotationConfig = resolveCalendarIntegrationConfig(rotationEnvironment);
    if (!rotationConfig.secrets) throw new Error("Expected rotation secrets.");
    const candidates = calendarProviderSubjectHashCandidates(
      grant.identity.issuer,
      grant.identity.subject,
      rotationConfig.secrets.identityKeys
    );
    const activeIdentity = candidates.find(
      ({ keyVersion }) => keyVersion === activeIdentityVersion
    )!;
    const historicalIdentity = candidates.find(
      ({ keyVersion }) => keyVersion === historicalIdentityVersion
    )!;
    const reconnect = connection(
      connectionId,
      ownerId,
      historicalIdentity.hash,
      historicalIdentity.keyVersion
    );
    const repo = oauthRepository({ reconnect, existing: reconnect });
    repo.confirmConnection = vi.fn(async (owner, value) => ({
      connection: connection(
        value.id,
        owner,
        value.providerSubjectHash,
        value.providerSubjectKeyVersion
      ),
      replayed: false
    }));
    repo.replaceCalendars = vi.fn(async () => ({ calendars: [], removed: [] }));
    const service = createCalendarIntegrationService({
      repository: repo,
      environment: rotationEnvironment,
      now: () => now,
      provider: provider({ exchange: vi.fn(async () => grant) }),
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      reconnectConnectionId: connectionId,
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toEqual({ kind: "connected", accountId: connectionId });
    expect(repo.createOAuthTransaction).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        expectedSubjectHash: historicalIdentity.hash,
        expectedSubjectKeyVersion: historicalIdentity.keyVersion
      })
    );
    expect(repo.confirmConnection).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        providerSubjectHash: activeIdentity.hash,
        providerSubjectKeyVersion: activeIdentity.keyVersion,
        providerSubjectCandidates: expect.arrayContaining([activeIdentity, historicalIdentity])
      })
    );
  });

  it("returns a connected account as syncing until its scheduled initial cohort completes", async () => {
    const repo = oauthRepository({ existing: null });
    repo.confirmConnection = vi.fn(async (owner, value) => ({
      connection: connection(value.id, owner, value.providerSubjectHash),
      replayed: false
    }));
    repo.replaceCalendars = vi.fn(async (_owner, id) => ({
      calendars: [calendar({ connectionId: id, status: "syncing" })],
      removed: []
    }));
    repo.markConnectionHealth = vi.fn(async (_owner, id) => connection(id));
    const google = provider({
      exchange: vi.fn(async () => grant),
      calendars: vi.fn(async () => [
        {
          externalId: "primary@example.test",
          label: "Personal",
          accessRole: "owner" as const,
          selectable: true,
          primary: true,
          providerSelected: true,
          sourceTimezone: "Europe/Zagreb"
        }
      ])
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toMatchObject({ kind: "connected" });
    expect(repo.markConnectionHealth).toHaveBeenCalledWith(
      ownerId,
      expect.any(String),
      expect.objectContaining({ status: "syncing", reason: "initial_sync" })
    );
    expect(repo.markCalendarDue).toHaveBeenCalledOnce();
  });

  it("keeps a persisted grant and returns reconnect recovery when calendar setup fails", async () => {
    const repo = oauthRepository({ existing: null });
    repo.confirmConnection = vi.fn(async (owner, value) => ({
      connection: connection(value.id, owner, value.providerSubjectHash),
      replayed: false
    }));
    repo.replaceCalendars = vi.fn(async () => {
      throw new Error("calendar persistence unavailable");
    });
    repo.markConnectionHealth = vi.fn(async (_owner, id) =>
      connection(id, ownerId, "a".repeat(64))
    );
    const google = provider({
      exchange: vi.fn(async () => grant),
      calendars: vi.fn(async () => [])
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });
    const authorization = await service.beginAuthorization({
      ownerId,
      sessionId: "session",
      returnTo: "/settings/integrations",
      canWrite: true
    });

    await expect(
      service.completeAuthorization({
        ownerId,
        sessionId: "session",
        state: authorization.searchParams.get("state")!,
        code: "code"
      })
    ).resolves.toMatchObject({ kind: "error", accountId: expect.any(String) });
    expect(repo.markConnectionHealth).toHaveBeenCalledWith(
      ownerId,
      expect.any(String),
      expect.objectContaining({ status: "needs_reconnect", reason: "setup_incomplete" })
    );
    expect(google.revoke).not.toHaveBeenCalled();
  });

  it("rediscovers new calendars and removes a missing source without waiting for event sync", async () => {
    const stored = connection();
    const removed = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const newExternalId = "new-primary@example.test";
    const newHash = calendarExternalIdHash("calendar", newExternalId);
    const added = calendar({
      externalCalendarId: newExternalId,
      externalCalendarHash: newHash,
      label: "New primary"
    });
    const removedWatch = watch();
    const replaceCalendars = vi.fn(async () => ({
      calendars: [added],
      removed: [{ calendar: removed, channels: [removedWatch] }]
    }));
    const repo = repository({
      claimConnectionsForDiscovery: vi.fn(async () => [stored]),
      listCalendars: vi.fn(async () => [removed]),
      listWatchChannelsForConnection: vi.fn(async () => [removedWatch]),
      replaceCalendars
    });
    const google = provider({
      calendars: vi.fn(async () => [
        {
          externalId: newExternalId,
          label: "New primary",
          accessRole: "owner" as const,
          selectable: true,
          primary: true,
          providerSelected: true,
          sourceTimezone: "Europe/Zagreb"
        }
      ]),
      events: vi.fn()
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.rediscoverConnections(1)).resolves.toMatchObject({
      claimed: 1,
      discovered: 1,
      failed: 0
    });
    expect(replaceCalendars).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      [expect.objectContaining({ externalCalendarId: newExternalId, primary: true })],
      now
    );
    expect(google.stopWatch).toHaveBeenCalledOnce();
    expect(google.events).not.toHaveBeenCalled();
    expect(repo.markCalendarDue).toHaveBeenCalledWith(ownerId, connectionId, newHash, now);
  });

  it("stops and removes a selected source that loses event-read access", async () => {
    const stored = connection();
    const selected = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const inaccessible = calendar({
      accessRole: "freeBusyReader",
      selected: false,
      syncToken: null,
      activeCohortId: null,
      lastConfirmedAt: null
    });
    const cleanupWatch = watch();
    const repo = repository({
      claimConnectionsForDiscovery: vi.fn(async () => [stored]),
      listCalendars: vi.fn(async () => [selected]),
      listWatchChannelsForConnection: vi.fn(async () => [cleanupWatch]),
      replaceCalendars: vi.fn(async () => ({
        calendars: [inaccessible],
        removed: [{ calendar: selected, channels: [cleanupWatch] }]
      }))
    });
    const google = provider({
      calendars: vi.fn(async () => [
        {
          externalId: selected.externalCalendarId,
          label: selected.label,
          accessRole: "freeBusyReader" as const,
          selectable: false,
          primary: true,
          providerSelected: true,
          sourceTimezone: selected.timezone
        }
      ]),
      events: vi.fn()
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.rediscoverConnections(1)).resolves.toMatchObject({
      claimed: 1,
      discovered: 1,
      failed: 0,
      skipped: 0
    });
    expect(google.stopWatch).toHaveBeenCalledOnce();
    expect(google.events).not.toHaveBeenCalled();
    expect(repo.markCalendarSyncFailure).not.toHaveBeenCalled();
  });

  it("maps a provider timeout to stale backoff and releases the sync lease", async () => {
    const stored = connection();
    const pending = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const claim = { ...pending, claimToken: pending.syncClaimToken! };
    const repo = repository({
      claimDueCalendars: vi.fn(async () => [claim]),
      getConnection: vi.fn(async () => stored),
      listCalendars: vi.fn(async () => [claim]),
      replaceCalendars: vi.fn(async () => ({ calendars: [claim], removed: [] })),
      beginSyncCohort: vi.fn(async () => claim),
      markCalendarSyncFailure: vi.fn(async () => claim)
    });
    const google = provider({
      calendars: vi.fn(async () => [
        {
          externalId: claim.externalCalendarId,
          label: claim.label,
          accessRole: claim.accessRole,
          selectable: true,
          primary: true,
          providerSelected: true,
          sourceTimezone: claim.timezone
        }
      ]),
      events: vi.fn(async () => {
        throw new DOMException("request timed out", "AbortError");
      })
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.syncDue()).resolves.toMatchObject({ failed: 1, synced: 0 });
    expect(repo.markCalendarSyncFailure).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      calendarHash,
      expect.objectContaining({
        claimToken: claim.claimToken,
        status: "stale",
        reason: "sync_failed",
        nextSyncAt: expect.any(Date)
      })
    );
  });

  it("parks revoked permission for reconnect without an automatic due time", async () => {
    const stored = connection();
    const pending = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const claim = { ...pending, claimToken: pending.syncClaimToken! };
    const repo = repository({
      claimDueCalendars: vi.fn(async () => [claim]),
      getConnection: vi.fn(async () => stored),
      markCalendarSyncFailure: vi.fn(async () => pending)
    });
    const google = provider({
      refresh: vi.fn(async () => {
        throw new GoogleCalendarProviderError("invalid_grant", "Permission revoked.");
      })
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.syncDue()).resolves.toMatchObject({ failed: 1, synced: 0 });
    expect(repo.markCalendarSyncFailure).toHaveBeenCalledWith(ownerId, connectionId, calendarHash, {
      claimToken: claim.claimToken,
      status: "needs_reconnect",
      reason: "invalid_grant",
      now
    });
  });

  it("does not carry transient retry exhaustion across a read-only pause", async () => {
    const stored = connection();
    const paused = calendar({
      retryCount: 4,
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const restored = calendar({
      retryCount: 0,
      syncClaimToken: "d088bba7-2518-471a-936a-da1dc3e81456"
    }) as CalendarSyncClaim;
    const pausedClaim = { ...paused, claimToken: paused.syncClaimToken! };
    const restoredClaim = { ...restored, claimToken: restored.syncClaimToken! };
    const claimDueCalendars = vi
      .fn()
      .mockResolvedValueOnce([pausedClaim])
      .mockResolvedValueOnce([restoredClaim]);
    const repo = repository({
      claimDueCalendars,
      getConnection: vi.fn(async () => stored),
      markCalendarSyncFailure: vi.fn(async (_ownerId, _connectionId, _calendarHash, input) =>
        calendar({
          retryCount: input.reason === "read_only" ? 0 : 1,
          status: input.status,
          statusReason: input.reason,
          nextSyncAt: input.nextSyncAt
        })
      )
    });
    const google = provider({
      events: vi.fn(async () => {
        throw new Error("provider unavailable");
      })
    });
    const ownerAccess = vi
      .fn()
      .mockResolvedValueOnce({ canWrite: false, timeZone: "Europe/Zagreb" })
      .mockResolvedValueOnce({ canWrite: true, timeZone: "Europe/Zagreb" });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess
    });

    await expect(service.syncDue()).resolves.toMatchObject({ failed: 1, synced: 0 });
    expect(repo.markCalendarSyncFailure).toHaveBeenNthCalledWith(
      1,
      ownerId,
      connectionId,
      calendarHash,
      expect.objectContaining({
        claimToken: pausedClaim.claimToken,
        status: "stale",
        reason: "read_only"
      })
    );

    await expect(service.syncDue()).resolves.toMatchObject({ failed: 1, synced: 0 });
    expect(repo.markCalendarSyncFailure).toHaveBeenNthCalledWith(
      2,
      ownerId,
      connectionId,
      calendarHash,
      expect.objectContaining({
        claimToken: restoredClaim.claimToken,
        status: "stale",
        reason: "sync_failed"
      })
    );
  });

  it("opens a transient circuit after five failures and automatically half-opens when due", async () => {
    const stored = connection();
    const pending = calendar({
      retryCount: 4,
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const firstClaim = { ...pending, claimToken: pending.syncClaimToken! };
    const halfOpenClaim = { ...firstClaim, retryCount: 5 };
    const claimDueCalendars = vi
      .fn()
      .mockResolvedValueOnce([firstClaim])
      .mockResolvedValueOnce([halfOpenClaim]);
    const repo = repository({
      claimDueCalendars,
      getConnection: vi.fn(async () => stored),
      listCalendars: vi.fn(async () => [pending]),
      replaceCalendars: vi.fn(async () => ({ calendars: [pending], removed: [] })),
      beginSyncCohort: vi.fn(async () => pending),
      completeSyncCohort: vi.fn(async () => pending),
      markCalendarSyncFailure: vi.fn(async () => pending)
    });
    const events = vi
      .fn()
      .mockRejectedValueOnce(new Error("provider unavailable"))
      .mockResolvedValueOnce({
        events: [],
        nextPageToken: null,
        nextSyncToken: "recovered-sync-token"
      });
    const google = provider({
      calendars: vi.fn(async () => [
        {
          externalId: pending.externalCalendarId,
          label: pending.label,
          accessRole: pending.accessRole,
          selectable: true,
          primary: true,
          providerSelected: true,
          sourceTimezone: pending.timezone
        }
      ]),
      events
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.syncDue()).resolves.toMatchObject({ failed: 1, synced: 0 });
    expect(repo.markCalendarSyncFailure).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      calendarHash,
      expect.objectContaining({
        status: "unavailable",
        nextSyncAt: new Date(now.getTime() + 60 * 60_000)
      })
    );

    await expect(service.syncDue()).resolves.toMatchObject({ failed: 0, synced: 1 });
    expect(repo.completeSyncCohort).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      pending.externalCalendarId,
      expect.objectContaining({ syncToken: "recovered-sync-token" })
    );
  });

  it("claims the second sync wave only after the first four workers release their leases", async () => {
    const claims = Array.from({ length: 8 }, (_, index) => {
      const externalCalendarId = `calendar-${index}@example.test`;
      const row = calendar({
        externalCalendarId,
        externalCalendarHash: calendarExternalIdHash("calendar", externalCalendarId),
        syncClaimToken: `${String(index + 1).padStart(8, "0")}-0000-4000-8000-000000000000`
      }) as CalendarSyncClaim;
      return { ...row, claimToken: row.syncClaimToken! };
    });
    let releaseFirstWave!: () => void;
    const firstWave = new Promise<void>((resolve) => {
      releaseFirstWave = resolve;
    });
    const claimDueCalendars = vi
      .fn()
      .mockResolvedValueOnce(claims.slice(0, 4))
      .mockResolvedValueOnce(claims.slice(4));
    const markCalendarSyncFailure = vi.fn(async () => {
      if (markCalendarSyncFailure.mock.calls.length <= 4) await firstWave;
      return calendar();
    });
    const repo = repository({ claimDueCalendars, markCalendarSyncFailure });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      ownerAccess: async () => ({ canWrite: false, timeZone: "Europe/Zagreb" })
    });

    const synchronization = service.syncDue(8);
    await vi.waitFor(() => expect(markCalendarSyncFailure).toHaveBeenCalledTimes(4));
    expect(claimDueCalendars).toHaveBeenCalledTimes(1);
    releaseFirstWave();
    await expect(synchronization).resolves.toMatchObject({ claimed: 8, failed: 8 });
    expect(claimDueCalendars).toHaveBeenNthCalledWith(1, {
      now,
      limit: 4,
      leaseMilliseconds: 120_000
    });
    expect(claimDueCalendars).toHaveBeenNthCalledWith(2, {
      now,
      limit: 4,
      leaseMilliseconds: 120_000
    });
  });

  it("continues sibling claims when an access downgrade invalidates a claimed source", async () => {
    const stored = connection();
    const first = calendar({
      syncClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e"
    }) as CalendarSyncClaim;
    const second = calendar({
      externalCalendarId: "second@example.test",
      externalCalendarHash: calendarExternalIdHash("calendar", "second@example.test"),
      label: "Second",
      syncClaimToken: "d088bba7-2518-471a-936a-da1dc3e81456"
    }) as CalendarSyncClaim;
    const firstClaim = { ...first, claimToken: first.syncClaimToken! };
    const secondClaim = { ...second, claimToken: second.syncClaimToken! };
    const repo = repository({
      claimDueCalendars: vi.fn(async () => [firstClaim, secondClaim]),
      getConnection: vi.fn(async () => stored),
      listCalendars: vi.fn(async () => [first, second]),
      replaceCalendars: vi.fn(async () => ({ calendars: [first, second], removed: [] })),
      beginSyncCohort: vi.fn(async (_owner, _connection, externalId) => {
        if (externalId === first.externalCalendarId) throw new CalendarIntegrationConflictError();
        return second;
      }),
      completeSyncCohort: vi.fn(async () => second)
    });
    const google = provider({
      calendars: vi.fn(async () =>
        [first, second].map((item) => ({
          externalId: item.externalCalendarId,
          label: item.label,
          accessRole: item.accessRole,
          selectable: true,
          primary: item.primary,
          providerSelected: true,
          sourceTimezone: item.timezone
        }))
      ),
      events: vi.fn(async () => ({
        events: [],
        nextPageToken: null,
        nextSyncToken: "sync-token"
      }))
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.syncDue()).resolves.toMatchObject({
      claimed: 2,
      skipped: 1,
      synced: 1,
      failed: 0
    });
    expect(repo.markCalendarSyncFailure).not.toHaveBeenCalled();
  });

  it("releases paused watch-renewal claims so a writable sibling is not starved", async () => {
    const paused = watch({
      state: "renewing",
      renewalClaimToken: "8cd8807c-253d-4f44-8e3b-c179d45b5e2e",
      renewalClaimExpiresAt: new Date(now.getTime() + 60_000)
    });
    const writableConnection = connection(otherConnectionId, otherOwnerId, "e".repeat(64));
    const writableCalendar = calendar({
      ownerId: otherOwnerId,
      connectionId: otherConnectionId,
      externalCalendarId: "work@example.test",
      externalCalendarHash: "e".repeat(64)
    });
    const writable = watch({
      ownerId: otherOwnerId,
      connectionId: otherConnectionId,
      externalCalendarHash: writableCalendar.externalCalendarHash,
      state: "renewing",
      renewalClaimToken: "d088bba7-2518-471a-936a-da1dc3e81456",
      renewalClaimExpiresAt: new Date(now.getTime() + 60_000)
    });
    const repo = repository({
      claimWatchChannelsDueForRenewal: vi.fn(async () => [paused, writable] as never),
      getConnection: vi.fn(async (owner) =>
        owner === otherOwnerId ? writableConnection : connection()
      ),
      listCalendars: vi.fn(async (owner) =>
        owner === otherOwnerId ? [writableCalendar] : [calendar()]
      ),
      saveWatchChannel: vi.fn(async () => writable)
    });
    const google = provider({
      watch: vi.fn(async () => ({
        channelId: randomUUID(),
        resourceId: "new-resource",
        resourceUri: "https://www.googleapis.com/calendar/v3/calendars/work/events",
        expiresAt: new Date(now.getTime() + 60_000)
      }))
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async (owner) => ({
        canWrite: owner === otherOwnerId,
        timeZone: "Europe/Zagreb"
      })
    });

    await expect(service.renewWatches(2)).resolves.toEqual({
      due: 2,
      renewed: 1,
      failed: 1
    });
    expect(repo.releaseWatchChannelRenewal).toHaveBeenCalledWith(
      ownerId,
      paused.providerChannelId,
      paused.renewalClaimToken,
      { retryAt: new Date(now.getTime() + 60 * 60_000), now }
    );
    expect(repo.removeClaimedWatchChannel).toHaveBeenCalledWith(
      otherOwnerId,
      writable.providerChannelId,
      writable.renewalClaimToken
    );
  });

  it("does not reschedule existing selected siblings during global discovery", async () => {
    const stored = connection();
    const first = calendar();
    const second = calendar({
      externalCalendarId: "second@example.test",
      externalCalendarHash: calendarExternalIdHash("calendar", "second@example.test"),
      label: "Second"
    });
    const repo = repository({
      claimConnectionsForDiscovery: vi.fn(async () => [stored]),
      listCalendars: vi.fn(async () => [first, second]),
      replaceCalendars: vi.fn(async () => ({ calendars: [first, second], removed: [] }))
    });
    const google = provider({
      calendars: vi.fn(async () =>
        [first, second].map((item) => ({
          externalId: item.externalCalendarId,
          label: item.label,
          accessRole: item.accessRole,
          selectable: true,
          primary: item.primary,
          providerSelected: true,
          sourceTimezone: item.timezone
        }))
      )
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.rediscoverConnections(1)).resolves.toEqual({
      claimed: 1,
      discovered: 1,
      skipped: 0,
      failed: 0
    });
    expect(repo.markCalendarDue).not.toHaveBeenCalled();
    expect(repo.claimConnectionsForDiscovery).toHaveBeenCalledWith({
      dueBefore: new Date(now.getTime() - 15 * 60_000),
      limit: 1,
      now
    });
  });

  it("advances discovery fairness after a provider failure", async () => {
    const stored = connection();
    const repo = repository({
      claimConnectionsForDiscovery: vi.fn(async () => [stored]),
      markConnectionHealth: vi.fn(async () => stored)
    });
    const google = provider({
      calendars: vi.fn(async () => {
        throw new Error("provider unavailable");
      })
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now,
      provider: google,
      ownerAccess: async () => ({ canWrite: true, timeZone: "Europe/Zagreb" })
    });

    await expect(service.rediscoverConnections(1)).resolves.toMatchObject({ failed: 1 });
    expect(repo.markConnectionHealth).toHaveBeenCalledWith(
      ownerId,
      connectionId,
      expect.objectContaining({ status: "stale", reason: "discovery_failed" })
    );
    expect(repo.claimConnectionsForDiscovery).toHaveBeenCalledWith({
      dueBefore: new Date(now.getTime() - 15 * 60_000),
      limit: 1,
      now
    });
  });

  it("acknowledges a verified push when protected persisted state declines rescheduling", async () => {
    const channelToken = "notification-token";
    const row = watch({ channelTokenHash: watchTokenHash(channelToken) });
    const repo = repository({
      getWatchChannelByProviderId: vi.fn(async () => row),
      markCalendarDue: vi.fn(async () => false)
    });
    const service = createCalendarIntegrationService({
      repository: repo,
      environment,
      now: () => now
    });
    const headers = new Headers({
      "x-goog-channel-id": row.providerChannelId,
      "x-goog-channel-token": channelToken,
      "x-goog-message-number": "1",
      "x-goog-resource-id": row.providerResourceId,
      "x-goog-resource-state": "exists",
      "x-goog-resource-uri": row.providerResourceUri
    });

    await expect(service.notification(headers)).resolves.toBe("accepted");
    expect(repo.markCalendarDue).toHaveBeenCalledOnce();
    expect(repo.markCalendarDue).toHaveBeenCalledWith(
      row.ownerId,
      row.connectionId,
      row.externalCalendarHash,
      now
    );
  });

  it.each([
    ["expired", watch({ expiresAt: new Date(now.getTime() - 1) })],
    ["renewing", watch({ state: "renewing" })]
  ])(
    "ignores %s push channels before validating provider-controlled headers",
    async (_label, row) => {
      const repo = repository({ getWatchChannelByProviderId: vi.fn(async () => row) });
      const service = createCalendarIntegrationService({
        repository: repo,
        environment,
        now: () => now
      });

      await expect(
        service.notification(new Headers({ "x-goog-channel-id": row.providerChannelId }))
      ).resolves.toBe("ignored");
      expect(repo.getWatchChannelByProviderId).toHaveBeenCalledWith(row.providerChannelId, now);
      expect(repo.markCalendarDue).not.toHaveBeenCalled();
    }
  );
});
