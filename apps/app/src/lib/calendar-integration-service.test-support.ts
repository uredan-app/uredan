import { createHash, randomUUID } from "node:crypto";

import type {
  CalendarConnection,
  CalendarConnectionCalendar,
  CalendarOAuthTransaction,
  CalendarWatchChannel
} from "@uredan/db";
import { vi } from "vitest";

import { encryptCalendarSecret } from "./calendar-secret-envelope";
import { resolveCalendarIntegrationConfig } from "./calendar-integration-config";
import type { CalendarLifecycleRepository } from "./calendar-integration-service";
import type { GoogleCalendarTokenGrant } from "./google-calendar-provider";

export const ownerId = "674025ac-5930-46d2-98e1-4fb9f6b61c8d";
export const otherOwnerId = "f19967c1-7fcb-49d0-a0f9-e5ad3b3cc55e";
export const connectionId = "5a3990c9-0dd2-4522-9c0f-38f97a7b4f16";
export const otherConnectionId = "c9b292a7-4bbf-4aa5-9527-9513922265be";
export const deletionClaimToken = "11111111-1111-4111-8111-111111111111";
export const calendarHash = "b".repeat(64);
export const projectionEpoch = "0:00000000-0000-4000-8000-000000000000";
export const now = new Date("2026-03-29T12:00:00.000Z");

export const environment = {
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

export const config = resolveCalendarIntegrationConfig(environment);
if (!config.secrets) throw new Error("Calendar test secrets were not resolved.");

export function connection(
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

export function calendar(
  overrides: Partial<CalendarConnectionCalendar> = {}
): CalendarConnectionCalendar {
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

export function watch(overrides: Partial<CalendarWatchChannel> = {}): CalendarWatchChannel {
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

export function watchTokenHash(value: string): string {
  return createHash("sha256")
    .update("uredan-calendar-lifecycle-v1")
    .update("\0")
    .update("watch-token")
    .update("\0")
    .update(value)
    .digest("hex");
}

export function repository(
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

export function provider(overrides: Record<string, unknown> = {}) {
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

export function oauthRepository(input: {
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

export const grant: GoogleCalendarTokenGrant = {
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
