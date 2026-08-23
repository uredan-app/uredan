import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

import { evaluateEntitlement } from "@uredan/billing";
import {
  CALENDAR_CONNECTION_LIMIT,
  CalendarConnectionLimitError,
  CalendarConnectionOwnershipConflictError,
  CalendarIntegrationConflictError,
  CalendarSelectionLimitError,
  calendarExternalIdHash,
  createCalendarIntegrationRepository,
  createCalendarKeyRotationRepository,
  createProfileRepository,
  createSubscriptionRepository,
  effectiveCalendarColor,
  type CalendarAccessInput,
  type CalendarConnection,
  type CalendarConnectionCalendar,
  type CalendarIntegrationRepository,
  type CalendarKeyRotationRepository,
  type CalendarOAuthTransaction,
  type CalendarObservationInput,
  type CalendarSecretEnvelope as StoredCalendarSecretEnvelope,
  type CalendarSyncClaim,
  type CalendarWatchChannel
} from "@uredan/db";
import { addDays, format, parseISO } from "date-fns";
import { z } from "zod";

import {
  calendarProviderSubjectHashCandidates,
  decryptCalendarSecret,
  encryptCalendarSecret,
  type CalendarIdentityHash,
  type CalendarSecretEnvelope,
  type CalendarSecretKeyring
} from "../calendar-secret-envelope";
import {
  resolveCalendarIntegrationConfig,
  resolveCalendarIntegrationRolloutState,
  type CalendarIntegrationConfig
} from "../calendar-integration-config";
import {
  evaluateCalendarKeyRetirement,
  rotateCalendarCredentialSecrets
} from "../calendar-key-rotation";
import { getBillingMode } from "../runtime";
import { dateInTimeZone } from "../zoned-date";
import type { ProviderOperations } from "./google-provider-adapter";
import type {
  CalendarProviderAdapter,
  CalendarProviderCalendar,
  CalendarProviderErrorCode,
  CalendarProviderEvent
} from "./provider-contracts";

export const OAUTH_TTL_MILLISECONDS = 10 * 60_000;
export const SYNC_INTERVAL_MILLISECONDS = 15 * 60_000;
export const DISCOVERY_INTERVAL_MILLISECONDS = 15 * 60_000;
export const WATCH_LIFETIME_MILLISECONDS = 6 * 24 * 60 * 60_000;
export const WATCH_RENEWAL_MILLISECONDS = 24 * 60 * 60_000;
export const CIRCUIT_RETRY_MILLISECONDS = 60 * 60_000;
export const TRANSIENT_FAILURE_LIMIT = 5;
export const ACCOUNT_DELETION_REMOTE_BUDGET_MILLISECONDS = 10_000;
export const ACCOUNT_DELETION_REMOTE_CONCURRENCY = 4;
export const TOMBSTONE_LIFETIME_MILLISECONDS = 7 * 24 * 60 * 60_000;
// With a four-second provider deadline, three event pages plus refresh,
// discovery, and watch setup keep one claim below the 60-second route budget.
export const MAX_SYNC_PAGES = 3;
export const MAX_SYNC_EVENTS = 7_500;

export const localIdSchema = z.string().uuid();
export const calendarHandleSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const calendarColorSchema = z.string().regex(/^#[0-9A-F]{6}$/);
export const calendarPreferenceLabelSchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine(
    (value) =>
      ![...value].some((character) => {
        const codePoint = character.codePointAt(0)!;
        return (
          codePoint <= 0x1f ||
          (codePoint >= 0x7f && codePoint <= 0x9f) ||
          codePoint === 0x200b ||
          codePoint === 0x200e ||
          codePoint === 0x200f ||
          (codePoint >= 0x202a && codePoint <= 0x202e) ||
          (codePoint >= 0x2060 && codePoint <= 0x206f)
        );
      }),
    "Unsafe display text"
  );
export const safeReturnToSchema = z.literal("/settings/integrations");
export class CalendarIntegrationServiceError extends Error {
  constructor(
    readonly code:
      | "conflict"
      | "invalid_request"
      | "not_found"
      | "nothing_to_retry"
      | "read_only"
      | "selection_limit"
      | "unavailable",
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "CalendarIntegrationServiceError";
  }
}

export type CalendarSettingsCalendar = {
  id: string;
  label: string;
  providerLabel: string;
  displayLabel: string | null;
  color: string;
  defaultColor: string;
  providerColor: string | null;
  displayColor: string | null;
  timeZone: string;
  primary: boolean;
  selected: boolean;
  selectable: boolean;
  unavailableReason: "busy_only" | null;
  status: CalendarSettingsAccount["status"];
  lastConfirmedAt: string | null;
  alsoEnabledByAccountLabels: string[];
};

export type CalendarSettingsAccount = {
  id: string;
  provider: "google_calendar";
  label: string;
  email: string;
  primaryCalendarLabel: string | null;
  enabledCalendarCount: number;
  status: "healthy" | "syncing" | "stale" | "reconnect_required" | "unavailable";
  lastConfirmedAt: string | null;
  calendars: CalendarSettingsCalendar[];
};

export type CalendarAccountsState = {
  enabled: boolean;
  available: boolean;
  readOnly: boolean;
  projectionEpoch: string;
  accounts: CalendarSettingsAccount[];
};

export type CalendarOAuthOutcome = {
  kind: "connected" | "already-connected" | "wrong-account" | "cancelled" | "error";
  accountId: string | null;
};

export interface CalendarLifecycleRepository {
  listConnections(ownerId: string): Promise<CalendarConnection[]>;
  getCalendarProjectionEpoch(ownerId: string): Promise<string>;
  beginCalendarOwnerDeletion(
    ownerId: string,
    input?: Parameters<CalendarIntegrationRepository["beginCalendarOwnerDeletion"]>[1]
  ): ReturnType<CalendarIntegrationRepository["beginCalendarOwnerDeletion"]>;
  clearCalendarOwnerDeletion(
    ownerId: string,
    claimToken: string
  ): ReturnType<CalendarIntegrationRepository["clearCalendarOwnerDeletion"]>;
  quarantineConnectionSubject(
    ownerId: string,
    connectionId: string,
    now?: Date
  ): ReturnType<CalendarIntegrationRepository["quarantineConnectionSubject"]>;
  quarantineOwnerConnectionSubjects(
    ownerId: string,
    deletionClaimToken: string,
    now?: Date
  ): ReturnType<CalendarIntegrationRepository["quarantineOwnerConnectionSubjects"]>;
  claimConnectionsForDiscovery(
    input: Parameters<CalendarIntegrationRepository["claimConnectionsForDiscovery"]>[0]
  ): ReturnType<CalendarIntegrationRepository["claimConnectionsForDiscovery"]>;
  getConnection(ownerId: string, connectionId: string): Promise<CalendarConnection | null>;
  findConnectionBySubjectHashes(
    subjectHashes: readonly CalendarIdentityHash[]
  ): Promise<CalendarConnection | null>;
  confirmConnection(
    ownerId: string,
    input: Parameters<CalendarIntegrationRepository["confirmConnection"]>[1]
  ): ReturnType<CalendarIntegrationRepository["confirmConnection"]>;
  markConnectionHealth(
    ownerId: string,
    connectionId: string,
    input: Parameters<CalendarIntegrationRepository["markConnectionHealth"]>[2]
  ): ReturnType<CalendarIntegrationRepository["markConnectionHealth"]>;
  listCalendars(ownerId: string, connectionId: string): Promise<CalendarConnectionCalendar[]>;
  replaceCalendars(
    ownerId: string,
    connectionId: string,
    entries: readonly CalendarAccessInput[],
    now?: Date
  ): ReturnType<CalendarIntegrationRepository["replaceCalendars"]>;
  setCalendarSelectedByHash(
    ownerId: string,
    connectionId: string,
    calendarHash: string,
    selected: boolean,
    now?: Date
  ): Promise<CalendarConnectionCalendar | null>;
  setCalendarPreferencesByHash(
    ownerId: string,
    connectionId: string,
    calendarHash: string,
    input: { displayLabel: string | null; displayColor: string | null; now?: Date }
  ): Promise<CalendarConnectionCalendar | null>;
  createOAuthTransaction(
    ownerId: string,
    input: Parameters<CalendarIntegrationRepository["createOAuthTransaction"]>[1]
  ): Promise<CalendarOAuthTransaction>;
  consumeOAuthTransaction(
    input: Parameters<CalendarIntegrationRepository["consumeOAuthTransaction"]>[0]
  ): Promise<CalendarOAuthTransaction | null>;
  completeOAuthTransaction(
    ownerId: string,
    transactionId: string,
    input: Parameters<CalendarIntegrationRepository["completeOAuthTransaction"]>[2]
  ): Promise<CalendarOAuthTransaction>;
  getOAuthTransactionResult(
    input: Parameters<CalendarIntegrationRepository["getOAuthTransactionResult"]>[0]
  ): Promise<CalendarOAuthTransaction | null>;
  claimDueCalendars(
    input?: Parameters<CalendarIntegrationRepository["claimDueCalendars"]>[0]
  ): Promise<CalendarSyncClaim[]>;
  beginSyncCohort(
    ownerId: string,
    connectionId: string,
    calendarExternalId: string,
    input: Parameters<CalendarIntegrationRepository["beginSyncCohort"]>[3]
  ): Promise<CalendarConnectionCalendar>;
  upsertObservationPage(
    ownerId: string,
    connectionId: string,
    calendarExternalId: string,
    cohortId: string,
    observations: readonly CalendarObservationInput[],
    claimToken: string,
    now?: Date
  ): Promise<number>;
  completeSyncCohort(
    ownerId: string,
    connectionId: string,
    calendarExternalId: string,
    input: Parameters<CalendarIntegrationRepository["completeSyncCohort"]>[3]
  ): Promise<CalendarConnectionCalendar>;
  resetIncrementalSync(
    ownerId: string,
    connectionId: string,
    calendarExternalId: string,
    input: Parameters<CalendarIntegrationRepository["resetIncrementalSync"]>[3]
  ): Promise<CalendarConnectionCalendar>;
  markCalendarDue(
    ownerId: string,
    connectionId: string,
    calendarHash: string,
    now?: Date
  ): Promise<boolean>;
  retryConnectionSync(ownerId: string, connectionId: string, now?: Date): Promise<number>;
  markCalendarSyncFailure(
    ownerId: string,
    connectionId: string,
    calendarHash: string,
    input: Parameters<CalendarIntegrationRepository["markCalendarSyncFailure"]>[3]
  ): ReturnType<CalendarIntegrationRepository["markCalendarSyncFailure"]>;
  saveWatchChannel(
    ownerId: string,
    connectionId: string,
    input: Parameters<CalendarIntegrationRepository["saveWatchChannel"]>[2]
  ): Promise<CalendarWatchChannel>;
  getWatchChannelByProviderId(channelId: string, now?: Date): Promise<CalendarWatchChannel | null>;
  listWatchChannelsForConnection(
    ownerId: string,
    connectionId: string
  ): Promise<CalendarWatchChannel[]>;
  claimWatchChannelsDueForRenewal(
    input: Parameters<CalendarIntegrationRepository["claimWatchChannelsDueForRenewal"]>[0]
  ): ReturnType<CalendarIntegrationRepository["claimWatchChannelsDueForRenewal"]>;
  releaseWatchChannelRenewal(
    ownerId: string,
    providerChannelId: string,
    claimToken: string,
    input: Parameters<CalendarIntegrationRepository["releaseWatchChannelRenewal"]>[3]
  ): ReturnType<CalendarIntegrationRepository["releaseWatchChannelRenewal"]>;
  removeClaimedWatchChannel(
    ownerId: string,
    providerChannelId: string,
    claimToken: string
  ): ReturnType<CalendarIntegrationRepository["removeClaimedWatchChannel"]>;
  removeWatchChannel(ownerId: string, providerChannelId: string): Promise<boolean>;
  prepareDisconnect(
    ownerId: string,
    connectionId: string
  ): Promise<{ connection: CalendarConnection; channels: CalendarWatchChannel[] } | null>;
  purgeConnection(ownerId: string, connectionId: string, now?: Date): Promise<boolean>;
  purgeOwner(
    ownerId: string,
    input: Parameters<CalendarIntegrationRepository["purgeOwner"]>[1]
  ): Promise<number>;
  getOperationalHealth(
    input?: Parameters<CalendarIntegrationRepository["getOperationalHealth"]>[0]
  ): ReturnType<CalendarIntegrationRepository["getOperationalHealth"]>;
  pruneRetainedData(
    input?: Parameters<CalendarIntegrationRepository["pruneRetainedData"]>[0]
  ): ReturnType<CalendarIntegrationRepository["pruneRetainedData"]>;
}

export type OwnerAccess = { canWrite: boolean; timeZone: string };

export type CalendarIntegrationServiceOptions = {
  repository?: CalendarLifecycleRepository;
  keyRotationRepository?: CalendarKeyRotationRepository;
  environment?: Parameters<typeof resolveCalendarIntegrationConfig>[0];
  now?: () => Date;
  provider?: ProviderOperations;
  providerAdapter?: CalendarProviderAdapter;
  ownerAccess?: (ownerId: string, now: Date) => Promise<OwnerAccess>;
  accountDeletionRemoteBudgetMs?: number;
  reportAuthorizationFailure?: (failure: CalendarAuthorizationFailure) => void;
  reportWatchSetupFailure?: (failure: CalendarWatchSetupFailure) => void;
};

export type CalendarAuthorizationFailure = {
  event: "calendar_authorization_failed";
  phase:
    | "token_exchange"
    | "identity_validation"
    | "calendar_discovery"
    | "connection_persistence"
    | "calendar_setup";
  reason: CalendarProviderErrorCode | "connection_limit" | "ownership_conflict" | "unexpected";
  connectionPersisted: boolean;
};

export type CalendarWatchSetupFailure = {
  event: "calendar_watch_setup_failed";
  stage: "lookup" | "provider_create" | "persist";
  reason: CalendarProviderErrorCode | "unexpected";
};

export type OAuthPayload = {
  v: 1;
  codeVerifier: string;
  nonce: string;
  proposedConnectionId: string;
};

export const oauthPayloadSchema = z
  .object({
    v: z.literal(1),
    codeVerifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
    proposedConnectionId: z.uuid()
  })
  .strict();

export function digest(label: string, value: string): string {
  return createHash("sha256")
    .update("uredan-calendar-lifecycle-v1")
    .update("\0")
    .update(label)
    .update("\0")
    .update(value)
    .digest("hex");
}

export function keyedDigest(label: string, value: string, key: Buffer): string {
  return createHmac("sha256", key)
    .update("uredan-calendar-lifecycle-v1")
    .update("\0")
    .update(label)
    .update("\0")
    .update(value)
    .digest("hex");
}

export function keyedDigestCandidates(
  label: string,
  value: string,
  keyring: CalendarSecretKeyring
): CalendarIdentityHash[] {
  const historicalVersions = [...keyring.keys.keys()]
    .filter((version) => version !== keyring.activeKeyVersion)
    .sort();
  return [keyring.activeKeyVersion, ...historicalVersions].map((keyVersion) => ({
    keyVersion,
    hash: keyedDigest(label, value, keyring.keys.get(keyVersion)!)
  }));
}

export function activeIdentityHash(
  candidates: readonly CalendarIdentityHash[]
): CalendarIdentityHash {
  const active = candidates[0];
  if (!active) throw new Error("The active calendar identity key is unavailable.");
  return active;
}

export function authorizationFailureReason(
  provider: CalendarProviderAdapter,
  error: unknown
): CalendarAuthorizationFailure["reason"] {
  const providerReason = provider.classifyError(error);
  if (providerReason) return providerReason;
  if (error instanceof CalendarConnectionOwnershipConflictError) return "ownership_conflict";
  if (error instanceof CalendarConnectionLimitError) return "connection_limit";
  return "unexpected";
}

export function watchSetupFailureReason(
  provider: CalendarProviderAdapter,
  error: unknown
): CalendarWatchSetupFailure["reason"] {
  return provider.classifyError(error) ?? "unexpected";
}

export function containsIdentityHash(
  candidates: readonly CalendarIdentityHash[],
  expected: { hash: string; keyVersion: string }
): boolean {
  return candidates.some(
    (candidate) =>
      candidate.keyVersion === expected.keyVersion && isExactDigest(candidate.hash, expected.hash)
  );
}

export function envelopeFromTransaction(
  transaction: CalendarOAuthTransaction
): CalendarSecretEnvelope {
  return {
    ciphertext: transaction.payloadCiphertext,
    nonce: transaction.payloadNonce,
    authTag: transaction.payloadAuthTag,
    keyVersion: transaction.payloadKeyVersion
  };
}

export function envelopeFromConnection(
  connection: CalendarConnection
): StoredCalendarSecretEnvelope {
  return {
    ciphertext: connection.secretCiphertext,
    nonce: connection.secretNonce,
    authTag: connection.secretAuthTag,
    keyVersion: connection.secretKeyVersion
  };
}

export function safeStatus(
  status: CalendarConnection["status"]
): CalendarSettingsAccount["status"] {
  return status === "needs_reconnect" ? "reconnect_required" : status;
}

export function calendarDisplayColor(calendar: CalendarConnectionCalendar): string {
  return effectiveCalendarColor(
    calendar.externalCalendarHash,
    calendar.displayColor,
    calendar.providerColor
  );
}

export function calendarAccessInput(
  calendar: CalendarProviderCalendar,
  fallbackTimeZone: string
): CalendarAccessInput {
  return {
    externalCalendarId: calendar.externalId,
    label: calendar.label,
    providerColor: calendar.providerColor,
    timezone: calendar.sourceTimezone ?? fallbackTimeZone,
    accessRole: calendar.accessLevel === "busy_only" ? "freeBusyReader" : calendar.accessLevel,
    primary: calendar.primary
  };
}

export function addDateDays(value: string, days: number): string {
  return format(addDays(parseISO(value), days), "yyyy-MM-dd");
}

export function startOfDateInTimeZone(date: string, timeZone: string): Date {
  const reference = Date.parse(`${date}T12:00:00.000Z`);
  let lower = reference - 48 * 60 * 60_000;
  let upper = reference + 48 * 60 * 60_000;
  while (lower < upper) {
    const midpoint = Math.floor((lower + upper) / 2);
    if (dateInTimeZone(new Date(midpoint), timeZone) < date) lower = midpoint + 1;
    else upper = midpoint;
  }
  if (dateInTimeZone(new Date(lower), timeZone) !== date) {
    throw new CalendarIntegrationServiceError(
      "unavailable",
      "Calendar time could not be resolved."
    );
  }
  return new Date(lower);
}

export function fullWindow(now: Date, timeZone: string) {
  const today = dateInTimeZone(now, timeZone);
  const startDate = addDateDays(today, -30);
  const endDateExclusive = addDateDays(today, 366);
  const timeMin = startOfDateInTimeZone(startDate, timeZone).toISOString();
  const timeMax = startOfDateInTimeZone(endDateExclusive, timeZone).toISOString();
  const queryFingerprint = digest(
    "event-query",
    JSON.stringify({ v: 1, singleEvents: true, showDeleted: true, timeMin, timeMax })
  );
  return { timeMin, timeMax, queryFingerprint };
}

export function observation(event: CalendarProviderEvent, now: Date): CalendarObservationInput {
  const interval =
    event.interval?.kind === "timed"
      ? {
          kind: "timed" as const,
          startsAt: new Date(event.interval.startsAt),
          endsAt: new Date(event.interval.endsAt),
          sourceTimezone: event.interval.sourceTimezone
        }
      : (event.interval ?? null);
  return {
    externalEventId: event.externalEventId,
    instanceKey: event.originalStart ?? "single",
    recurrenceSeriesId: event.recurringEventId,
    originalStart: event.originalStart,
    title: event.title,
    visibility: event.visibility,
    availability: event.availability,
    interval,
    externalUrl: event.externalUrl,
    status: event.status === "cancelled" ? "cancelled" : "confirmed",
    lastConfirmedAt: now,
    tombstoneExpiresAt:
      event.status === "cancelled"
        ? new Date(now.getTime() + TOMBSTONE_LIFETIME_MILLISECONDS)
        : null
  };
}

export async function defaultOwnerAccess(ownerId: string, now: Date): Promise<OwnerAccess> {
  const profile = await createProfileRepository().get(ownerId);
  if (!profile) return { canWrite: false, timeZone: "UTC" };
  const subscription = await createSubscriptionRepository().getForOwner(ownerId);
  const entitlement = evaluateEntitlement({
    trialEndsAt: profile.trialEndsAt,
    subscription,
    unlimitedAlphaAccess: getBillingMode() === "disabled",
    now
  });
  return { canWrite: entitlement.canWrite, timeZone: profile.timezone };
}

export function isExactDigest(left: string, right: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

export function retryAt(claim: CalendarSyncClaim, now: Date): Date {
  const base = Math.min(24 * 60 * 60_000, 5_000 * 2 ** Math.min(claim.retryCount, 14));
  const jitterSeed = Number.parseInt(digest("sync-jitter", claim.claimToken).slice(0, 8), 16);
  const jitter = 0.75 + (jitterSeed / 0xffffffff) * 0.5;
  return new Date(now.getTime() + Math.max(5_000, Math.round(base * jitter)));
}

export function transientFailureTransition(claim: CalendarSyncClaim, now: Date) {
  const circuitOpen = claim.retryCount + 1 >= TRANSIENT_FAILURE_LIMIT;
  return {
    status: circuitOpen ? ("unavailable" as const) : ("stale" as const),
    nextSyncAt: circuitOpen
      ? new Date(now.getTime() + CIRCUIT_RETRY_MILLISECONDS)
      : retryAt(claim, now)
  };
}

export function refreshToken(
  connection: CalendarConnection,
  config: CalendarIntegrationConfig
): string {
  if (!config.secrets) throw new Error("Calendar secrets unavailable.");
  return decryptCalendarSecret(
    envelopeFromConnection(connection),
    {
      ownerId: connection.ownerId,
      connectionId: connection.id,
      purpose: "provider-refresh-token"
    },
    config.secrets.credentialKeys
  );
}

export type CalendarIntegrationContext = {
  repository: CalendarLifecycleRepository;
  keyRotationRepository: () => CalendarKeyRotationRepository;
  provider: CalendarProviderAdapter;
  clock: () => Date;
  ownerAccess: (ownerId: string, now: Date) => Promise<OwnerAccess>;
  environment: Parameters<typeof resolveCalendarIntegrationConfig>[0];
  accountDeletionRemoteBudgetMs: number;
  reportAuthorizationFailure: (failure: CalendarAuthorizationFailure) => void;
  reportWatchSetupFailure: (failure: CalendarWatchSetupFailure) => void;
  configuration: () => CalendarIntegrationConfig;
};

export {
  CALENDAR_CONNECTION_LIMIT,
  CalendarConnectionLimitError,
  CalendarConnectionOwnershipConflictError,
  CalendarIntegrationConflictError,
  CalendarSelectionLimitError,
  calendarExternalIdHash,
  calendarProviderSubjectHashCandidates,
  createCalendarIntegrationRepository,
  createCalendarKeyRotationRepository,
  decryptCalendarSecret,
  effectiveCalendarColor,
  encryptCalendarSecret,
  evaluateCalendarKeyRetirement,
  randomBytes,
  randomUUID,
  resolveCalendarIntegrationConfig,
  resolveCalendarIntegrationRolloutState,
  rotateCalendarCredentialSecrets
};

export type {
  CalendarConnection,
  CalendarConnectionCalendar,
  CalendarIntegrationConfig,
  CalendarIntegrationRepository,
  CalendarKeyRotationRepository,
  CalendarOAuthTransaction,
  CalendarSyncClaim,
  CalendarWatchChannel
};

export type { ProviderOperations } from "./google-provider-adapter";
export type {
  CalendarProviderAdapter,
  CalendarProviderCalendar,
  CalendarProviderErrorCode,
  CalendarProviderEvent,
  CalendarProviderEventsPage,
  CalendarProviderIdentity,
  CalendarProviderNotification,
  CalendarProviderNotificationIdentity,
  CalendarProviderTokenGrant,
  CalendarProviderWatchChannel
} from "./provider-contracts";
