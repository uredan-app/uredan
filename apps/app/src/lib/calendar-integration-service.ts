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
} from "./calendar-secret-envelope";
import {
  resolveCalendarIntegrationConfig,
  resolveCalendarIntegrationRolloutState,
  type CalendarIntegrationConfig,
  type GoogleCalendarProviderConfig
} from "./calendar-integration-config";
import {
  evaluateCalendarKeyRetirement,
  rotateCalendarCredentialSecrets
} from "./calendar-key-rotation";
import {
  GoogleCalendarProviderError,
  buildGoogleCalendarAuthorizationUrl,
  createGoogleCalendarWatch,
  exchangeGoogleCalendarAuthorizationCode,
  googleCalendarPkceChallenge,
  listGoogleCalendarEventsPage,
  listGoogleCalendars,
  refreshGoogleCalendarAccessToken,
  revokeGoogleCalendarToken,
  stopGoogleCalendarWatch,
  validateGoogleCalendarNotification,
  type GoogleCalendarListItem,
  type GoogleCalendarTokenGrant,
  type GoogleCalendarWatchChannel,
  type GoogleEventsPage,
  type NormalizedGoogleCalendarEvent
} from "./google-calendar-provider";
import { getBillingMode } from "./runtime";
import { dateInTimeZone } from "./zoned-date";

const OAUTH_TTL_MILLISECONDS = 10 * 60_000;
const SYNC_INTERVAL_MILLISECONDS = 15 * 60_000;
const DISCOVERY_INTERVAL_MILLISECONDS = 15 * 60_000;
const WATCH_LIFETIME_MILLISECONDS = 6 * 24 * 60 * 60_000;
const WATCH_RENEWAL_MILLISECONDS = 24 * 60 * 60_000;
const CIRCUIT_RETRY_MILLISECONDS = 60 * 60_000;
const TRANSIENT_FAILURE_LIMIT = 5;
const ACCOUNT_DELETION_REMOTE_BUDGET_MILLISECONDS = 10_000;
const ACCOUNT_DELETION_REMOTE_CONCURRENCY = 4;
const TOMBSTONE_LIFETIME_MILLISECONDS = 7 * 24 * 60 * 60_000;
// With a four-second provider deadline, three event pages plus refresh,
// discovery, and watch setup keep one claim below the 60-second route budget.
const MAX_SYNC_PAGES = 3;
const MAX_SYNC_EVENTS = 7_500;

const localIdSchema = z.string().uuid();
const calendarHandleSchema = z.string().regex(/^[a-f0-9]{64}$/);
const calendarColorSchema = z.string().regex(/^#[0-9A-F]{6}$/);
const calendarPreferenceLabelSchema = z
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
const safeReturnToSchema = z.literal("/settings/integrations");
const calendarFallbackColors = [
  "#3B82F6",
  "#8B5CF6",
  "#14B8A6",
  "#22C55E",
  "#F59E0B",
  "#F97316",
  "#F43F5E",
  "#78716C"
] as const;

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

type ProviderOperations = {
  exchange(input: {
    config: GoogleCalendarProviderConfig;
    code: string;
    codeVerifier: string;
    nonce: string;
    now: Date;
  }): Promise<GoogleCalendarTokenGrant>;
  refresh(input: {
    config: GoogleCalendarProviderConfig;
    refreshToken: string;
    now: Date;
    signal?: AbortSignal;
  }): Promise<{ accessToken: string; expiresAt: Date; grantedScopes: readonly string[] | null }>;
  calendars(input: { accessToken: string }): Promise<readonly GoogleCalendarListItem[]>;
  events(input: Parameters<typeof listGoogleCalendarEventsPage>[0]): Promise<GoogleEventsPage>;
  watch(
    input: Parameters<typeof createGoogleCalendarWatch>[0]
  ): Promise<GoogleCalendarWatchChannel>;
  stopWatch(
    input: Parameters<typeof stopGoogleCalendarWatch>[0]
  ): ReturnType<typeof stopGoogleCalendarWatch>;
  revoke(
    input: Parameters<typeof revokeGoogleCalendarToken>[0]
  ): ReturnType<typeof revokeGoogleCalendarToken>;
};

type OwnerAccess = { canWrite: boolean; timeZone: string };

export type CalendarIntegrationServiceOptions = {
  repository?: CalendarLifecycleRepository;
  keyRotationRepository?: CalendarKeyRotationRepository;
  environment?: Parameters<typeof resolveCalendarIntegrationConfig>[0];
  now?: () => Date;
  provider?: ProviderOperations;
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
  reason:
    GoogleCalendarProviderError["code"] | "connection_limit" | "ownership_conflict" | "unexpected";
  connectionPersisted: boolean;
};

export type CalendarWatchSetupFailure = {
  event: "calendar_watch_setup_failed";
  stage: "lookup" | "provider_create" | "persist";
  reason: GoogleCalendarProviderError["code"] | "unexpected";
};

type OAuthPayload = {
  v: 1;
  codeVerifier: string;
  nonce: string;
  proposedConnectionId: string;
};

const oauthPayloadSchema = z
  .object({
    v: z.literal(1),
    codeVerifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
    nonce: z.string().regex(/^[A-Za-z0-9_-]{32,128}$/),
    proposedConnectionId: z.uuid()
  })
  .strict();

const defaultProvider: ProviderOperations = {
  exchange: (input) =>
    exchangeGoogleCalendarAuthorizationCode({
      ...input,
      config: {
        clientId: input.config.clientId,
        clientSecret: input.config.clientSecret,
        redirectUri: input.config.callbackUrl
      }
    }),
  refresh: (input) =>
    refreshGoogleCalendarAccessToken({
      ...input,
      config: {
        clientId: input.config.clientId,
        clientSecret: input.config.clientSecret,
        redirectUri: input.config.callbackUrl
      }
    }),
  calendars: listGoogleCalendars,
  events: listGoogleCalendarEventsPage,
  watch: createGoogleCalendarWatch,
  stopWatch: stopGoogleCalendarWatch,
  revoke: revokeGoogleCalendarToken
};

function digest(label: string, value: string): string {
  return createHash("sha256")
    .update("uredan-calendar-lifecycle-v1")
    .update("\0")
    .update(label)
    .update("\0")
    .update(value)
    .digest("hex");
}

function keyedDigest(label: string, value: string, key: Buffer): string {
  return createHmac("sha256", key)
    .update("uredan-calendar-lifecycle-v1")
    .update("\0")
    .update(label)
    .update("\0")
    .update(value)
    .digest("hex");
}

function keyedDigestCandidates(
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

function activeIdentityHash(candidates: readonly CalendarIdentityHash[]): CalendarIdentityHash {
  const active = candidates[0];
  if (!active) throw new Error("The active calendar identity key is unavailable.");
  return active;
}

function authorizationFailureReason(error: unknown): CalendarAuthorizationFailure["reason"] {
  if (error instanceof GoogleCalendarProviderError) return error.code;
  if (error instanceof CalendarConnectionOwnershipConflictError) return "ownership_conflict";
  if (error instanceof CalendarConnectionLimitError) return "connection_limit";
  return "unexpected";
}

function watchSetupFailureReason(error: unknown): CalendarWatchSetupFailure["reason"] {
  return error instanceof GoogleCalendarProviderError ? error.code : "unexpected";
}

function containsIdentityHash(
  candidates: readonly CalendarIdentityHash[],
  expected: { hash: string; keyVersion: string }
): boolean {
  return candidates.some(
    (candidate) =>
      candidate.keyVersion === expected.keyVersion && isExactDigest(candidate.hash, expected.hash)
  );
}

function envelopeFromTransaction(transaction: CalendarOAuthTransaction): CalendarSecretEnvelope {
  return {
    ciphertext: transaction.payloadCiphertext,
    nonce: transaction.payloadNonce,
    authTag: transaction.payloadAuthTag,
    keyVersion: transaction.payloadKeyVersion
  };
}

function envelopeFromConnection(connection: CalendarConnection): StoredCalendarSecretEnvelope {
  return {
    ciphertext: connection.secretCiphertext,
    nonce: connection.secretNonce,
    authTag: connection.secretAuthTag,
    keyVersion: connection.secretKeyVersion
  };
}

function exactGoogleConfig(config: CalendarIntegrationConfig): GoogleCalendarProviderConfig {
  if (!config.googleEnabled || config.google.mode !== "live") {
    throw new CalendarIntegrationServiceError(
      "unavailable",
      "Google Calendar authorization is temporarily unavailable."
    );
  }
  return config.google;
}

function safeStatus(status: CalendarConnection["status"]): CalendarSettingsAccount["status"] {
  return status === "needs_reconnect" ? "reconnect_required" : status;
}

function calendarFallbackColor(calendarHash: string): string {
  const index = Number.parseInt(calendarHash.slice(0, 8), 16) % calendarFallbackColors.length;
  return calendarFallbackColors[index]!;
}

function calendarDisplayColor(calendar: CalendarConnectionCalendar): string {
  return (
    calendar.displayColor ??
    calendar.providerColor ??
    calendarFallbackColor(calendar.externalCalendarHash)
  );
}

function calendarAccessInput(
  calendar: GoogleCalendarListItem,
  fallbackTimeZone: string
): CalendarAccessInput {
  return {
    externalCalendarId: calendar.externalId,
    label: calendar.label,
    providerColor: calendar.providerColor,
    timezone: calendar.sourceTimezone ?? fallbackTimeZone,
    accessRole: calendar.accessRole,
    primary: calendar.primary
  };
}

function addDateDays(value: string, days: number): string {
  return format(addDays(parseISO(value), days), "yyyy-MM-dd");
}

function startOfDateInTimeZone(date: string, timeZone: string): Date {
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

function fullWindow(now: Date, timeZone: string) {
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

function observation(event: NormalizedGoogleCalendarEvent, now: Date): CalendarObservationInput {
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

async function defaultOwnerAccess(ownerId: string, now: Date): Promise<OwnerAccess> {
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

function isExactDigest(left: string, right: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

function retryAt(claim: CalendarSyncClaim, now: Date): Date {
  const base = Math.min(24 * 60 * 60_000, 5_000 * 2 ** Math.min(claim.retryCount, 14));
  const jitterSeed = Number.parseInt(digest("sync-jitter", claim.claimToken).slice(0, 8), 16);
  const jitter = 0.75 + (jitterSeed / 0xffffffff) * 0.5;
  return new Date(now.getTime() + Math.max(5_000, Math.round(base * jitter)));
}

function transientFailureTransition(claim: CalendarSyncClaim, now: Date) {
  const circuitOpen = claim.retryCount + 1 >= TRANSIENT_FAILURE_LIMIT;
  return {
    status: circuitOpen ? ("unavailable" as const) : ("stale" as const),
    nextSyncAt: circuitOpen
      ? new Date(now.getTime() + CIRCUIT_RETRY_MILLISECONDS)
      : retryAt(claim, now)
  };
}

export function createCalendarIntegrationService(options: CalendarIntegrationServiceOptions = {}) {
  const repository = options.repository ?? createCalendarIntegrationRepository();
  let defaultKeyRotationRepository: CalendarKeyRotationRepository | undefined;
  const keyRotationRepository = () =>
    options.keyRotationRepository ??
    (defaultKeyRotationRepository ??= createCalendarKeyRotationRepository());
  const provider = options.provider ?? defaultProvider;
  const clock = options.now ?? (() => new Date());
  const ownerAccess = options.ownerAccess ?? defaultOwnerAccess;
  const environment = options.environment ?? process.env;
  const reportAuthorizationFailure =
    options.reportAuthorizationFailure ??
    ((failure: CalendarAuthorizationFailure) => {
      if (process.env.NODE_ENV !== "test") console.warn(failure.event, failure);
    });
  const reportWatchSetupFailure =
    options.reportWatchSetupFailure ??
    ((failure: CalendarWatchSetupFailure) => {
      if (process.env.NODE_ENV !== "test") console.error(failure.event, failure);
    });

  function configuration() {
    return resolveCalendarIntegrationConfig(environment);
  }

  async function accounts(ownerId: string, readOnly: boolean): Promise<CalendarAccountsState> {
    const [connections, projectionEpoch] = await Promise.all([
      repository.listConnections(ownerId),
      repository.getCalendarProjectionEpoch(ownerId)
    ]);
    const calendarsByConnection = new Map<string, CalendarConnectionCalendar[]>();
    await Promise.all(
      connections.map(async (connection) => {
        calendarsByConnection.set(
          connection.id,
          await repository.listCalendars(ownerId, connection.id)
        );
      })
    );
    const selectedLabelsByCalendar = new Map<string, string[]>();
    for (const connection of connections) {
      for (const calendar of calendarsByConnection.get(connection.id) ?? []) {
        if (!calendar.selected) continue;
        const labels = selectedLabelsByCalendar.get(calendar.externalCalendarHash) ?? [];
        labels.push(connection.accountLabel);
        selectedLabelsByCalendar.set(calendar.externalCalendarHash, labels);
      }
    }
    const rollout = resolveCalendarIntegrationRolloutState(environment, ownerId);
    return {
      enabled: rollout.enabled || connections.length > 0,
      available: rollout.available,
      readOnly,
      projectionEpoch,
      accounts: connections.map((connection) => {
        const calendars = calendarsByConnection.get(connection.id) ?? [];
        return {
          id: connection.id,
          provider: "google_calendar" as const,
          label: connection.accountLabel,
          email: connection.accountLabel,
          primaryCalendarLabel:
            calendars.find((calendar) => calendar.primary)?.displayLabel ??
            calendars.find((calendar) => calendar.primary)?.label ??
            null,
          enabledCalendarCount: calendars.filter((calendar) => calendar.selected).length,
          status: rollout.available
            ? readOnly && calendars.some((calendar) => calendar.selected)
              ? "stale"
              : safeStatus(connection.status)
            : "unavailable",
          lastConfirmedAt: connection.lastConfirmedAt?.toISOString() ?? null,
          calendars: calendars.map((calendar) => ({
            id: calendar.externalCalendarHash,
            label: calendar.displayLabel ?? calendar.label,
            providerLabel: calendar.label,
            displayLabel: calendar.displayLabel,
            color: calendarDisplayColor(calendar),
            defaultColor:
              calendar.providerColor ?? calendarFallbackColor(calendar.externalCalendarHash),
            providerColor: calendar.providerColor,
            displayColor: calendar.displayColor,
            timeZone: calendar.timezone,
            primary: calendar.primary,
            selected: calendar.selected,
            selectable: calendar.accessRole !== "freeBusyReader",
            unavailableReason: calendar.accessRole === "freeBusyReader" ? "busy_only" : null,
            status: rollout.available
              ? readOnly && calendar.selected
                ? "stale"
                : safeStatus(calendar.status)
              : "unavailable",
            lastConfirmedAt: calendar.lastConfirmedAt?.toISOString() ?? null,
            alsoEnabledByAccountLabels: (
              selectedLabelsByCalendar.get(calendar.externalCalendarHash) ?? []
            ).filter((label) => label !== connection.accountLabel)
          }))
        };
      })
    };
  }

  async function beginAuthorization(input: {
    ownerId: string;
    sessionId: string;
    returnTo: string;
    reconnectConnectionId?: string;
    canWrite: boolean;
  }): Promise<URL> {
    if (!input.canWrite) throw new CalendarIntegrationServiceError("read_only", "Read only.");
    safeReturnToSchema.parse(input.returnTo);
    if (!resolveCalendarIntegrationRolloutState(environment, input.ownerId).available) {
      throw new CalendarIntegrationServiceError(
        "unavailable",
        "Google Calendar authorization is temporarily unavailable."
      );
    }
    const config = configuration();
    const google = config.googleEnabled ? config.google : null;
    if (!google) {
      throw new CalendarIntegrationServiceError(
        "unavailable",
        "Google Calendar authorization is temporarily unavailable."
      );
    }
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
      provider: "google",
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
    if (google.mode === "mock") {
      const callback = new URL(google.callbackUrl);
      callback.searchParams.set("state", state);
      callback.searchParams.set("code", "mock-calendar-code");
      return callback;
    }
    return buildGoogleCalendarAuthorizationUrl({
      config: {
        clientId: google.clientId,
        clientSecret: google.clientSecret,
        redirectUri: google.callbackUrl
      },
      state,
      nonce,
      codeChallenge: googleCalendarPkceChallenge(codeVerifier),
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
    if (!resolveCalendarIntegrationRolloutState(environment, input.ownerId).available) {
      return { kind: "error", accountId: null };
    }
    const config = configuration();
    if (!config.googleEnabled) return { kind: "error", accountId: null };
    const google = config.google;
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

    let grant: GoogleCalendarTokenGrant | null = null;
    let persistedConnectionId: string | null = null;
    let authorizationPhase: CalendarAuthorizationFailure["phase"] = "token_exchange";
    try {
      const payload = transactionPayload(transaction, config);
      grant =
        google.mode === "mock" && !options.provider
          ? {
              accessToken: "mock-calendar-access-token",
              refreshToken: "mock-calendar-refresh-token",
              expiresAt: new Date(clock().getTime() + 60 * 60_000),
              grantedScopes: [
                "openid",
                "email",
                "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
                "https://www.googleapis.com/auth/calendar.events.readonly"
              ],
              identity: {
                issuer: "https://accounts.google.com",
                subject: `mock-${input.ownerId}`,
                email: "calendar-mock@example.test"
              }
            }
          : await provider.exchange({
              config: exactGoogleConfig(config),
              code: input.code,
              codeVerifier: payload.codeVerifier,
              nonce: payload.nonce,
              now: clock()
            });
      authorizationPhase = "identity_validation";
      if (!grant.refreshToken)
        throw new GoogleCalendarProviderError("invalid_grant", "Offline access missing.");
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
        google.mode === "mock" && !options.provider
          ? [
              {
                externalId: "mock-primary-calendar",
                label: "Personal",
                accessRole: "owner" as const,
                selectable: true,
                primary: true,
                providerSelected: true,
                sourceTimezone: callbackAccess.timeZone
              }
            ]
          : await provider.calendars({ accessToken: grant.accessToken });
      authorizationPhase = "connection_persistence";
      const connectionId =
        transaction.expectedConnectionId ?? existing?.id ?? payload.proposedConnectionId;
      const secret = encryptCalendarSecret(
        grant.refreshToken,
        { ownerId: input.ownerId, connectionId, purpose: "provider-refresh-token" },
        config.secrets!.credentialKeys
      );
      const confirmed = await repository.confirmConnection(input.ownerId, {
        id: connectionId,
        provider: "google",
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
        reason: authorizationFailureReason(error),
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

  async function selectCalendar(input: {
    ownerId: string;
    connectionId: string;
    calendarId: string;
    selected: boolean;
    canWrite: boolean;
  }): Promise<{ projectionEpoch: string; account: CalendarSettingsAccount }> {
    if (!input.canWrite) throw new CalendarIntegrationServiceError("read_only", "Read only.");
    if (!resolveCalendarIntegrationRolloutState(environment, input.ownerId).available) {
      throw new CalendarIntegrationServiceError("unavailable", "Calendar selection unavailable.");
    }
    const connectionId = localIdSchema.parse(input.connectionId);
    const calendarId = calendarHandleSchema.parse(input.calendarId);
    const connection = await repository.getConnection(input.ownerId, connectionId);
    if (!connection) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    const target = (await repository.listCalendars(input.ownerId, connectionId)).find(
      (calendar) => calendar.externalCalendarHash === calendarId
    );
    if (!target) throw new CalendarIntegrationServiceError("not_found", "Calendar not found.");
    if (!input.selected && target.selected) {
      const channels = (
        await repository.listWatchChannelsForConnection(input.ownerId, connectionId)
      ).filter((channel) => channel.externalCalendarHash === calendarId);
      if (channels.length > 0) {
        try {
          const config = configuration();
          if (!(config.googleEnabled && config.google.mode === "mock" && !options.provider)) {
            const accessToken = await accessTokenForConnection(connection, clock(), config);
            await Promise.allSettled(
              channels.map((channel) =>
                provider.stopWatch({
                  accessToken,
                  channelId: channel.providerChannelId,
                  resourceId: channel.providerResourceId
                })
              )
            );
          }
        } catch {
          // Local deselection remains authoritative when remote watch cleanup is unavailable.
        }
      }
    }
    let updated: CalendarConnectionCalendar | null;
    try {
      updated = await repository.setCalendarSelectedByHash(
        input.ownerId,
        connectionId,
        calendarId,
        input.selected,
        clock()
      );
    } catch (error) {
      if (error instanceof CalendarSelectionLimitError) {
        throw new CalendarIntegrationServiceError("selection_limit", error.message);
      }
      throw error;
    }
    if (!updated) throw new CalendarIntegrationServiceError("not_found", "Calendar not found.");
    if (input.selected) {
      await repository.markCalendarDue(input.ownerId, connectionId, calendarId, clock());
    }
    const state = await accounts(input.ownerId, false);
    const account = state.accounts.find(({ id }) => id === connectionId);
    if (!account) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    return { projectionEpoch: state.projectionEpoch, account };
  }

  async function retryConnection(input: {
    ownerId: string;
    connectionId: string;
    canWrite: boolean;
  }): Promise<CalendarSettingsAccount> {
    if (!input.canWrite) throw new CalendarIntegrationServiceError("read_only", "Read only.");
    if (!resolveCalendarIntegrationRolloutState(environment, input.ownerId).available) {
      throw new CalendarIntegrationServiceError("unavailable", "Calendar retry unavailable.");
    }
    const connectionId = localIdSchema.parse(input.connectionId);
    const connection = await repository.getConnection(input.ownerId, connectionId);
    if (!connection) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    const selected = (await repository.listCalendars(input.ownerId, connectionId)).filter(
      (calendar) => calendar.selected && calendar.accessRole !== "freeBusyReader"
    );
    if (selected.length === 0) {
      throw new CalendarIntegrationServiceError(
        "nothing_to_retry",
        "This account has no enabled calendars to sync."
      );
    }
    if ((await repository.retryConnectionSync(input.ownerId, connectionId, clock())) === 0) {
      throw new CalendarIntegrationServiceError(
        "conflict",
        "Calendar synchronization is already in progress."
      );
    }
    const state = await accounts(input.ownerId, false);
    const account = state.accounts.find(({ id }) => id === connectionId);
    if (!account) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    return account;
  }

  async function updateCalendarPreferences(input: {
    ownerId: string;
    connectionId: string;
    calendarId: string;
    displayLabel: string | null;
    displayColor: string | null;
    canWrite: boolean;
  }): Promise<{ projectionEpoch: string; account: CalendarSettingsAccount }> {
    if (!input.canWrite) throw new CalendarIntegrationServiceError("read_only", "Read only.");
    if (!resolveCalendarIntegrationRolloutState(environment, input.ownerId).available) {
      throw new CalendarIntegrationServiceError("unavailable", "Calendar preferences unavailable.");
    }
    const connectionId = localIdSchema.parse(input.connectionId);
    const calendarId = calendarHandleSchema.parse(input.calendarId);
    const displayLabel = input.displayLabel
      ? calendarPreferenceLabelSchema.parse(input.displayLabel)
      : null;
    const displayColor = input.displayColor ? calendarColorSchema.parse(input.displayColor) : null;
    const connection = await repository.getConnection(input.ownerId, connectionId);
    if (!connection) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    const updated = await repository.setCalendarPreferencesByHash(
      input.ownerId,
      connectionId,
      calendarId,
      { displayLabel, displayColor, now: clock() }
    );
    if (!updated) throw new CalendarIntegrationServiceError("not_found", "Calendar not found.");
    const state = await accounts(input.ownerId, false);
    const account = state.accounts.find(({ id }) => id === connectionId);
    if (!account) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    return { projectionEpoch: state.projectionEpoch, account };
  }

  function refreshToken(connection: CalendarConnection, config: CalendarIntegrationConfig): string {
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

  async function disconnectRemotely(
    prepared: NonNullable<Awaited<ReturnType<CalendarLifecycleRepository["prepareDisconnect"]>>>,
    signal?: AbortSignal
  ): Promise<"confirmed" | "unconfirmed"> {
    if (signal?.aborted) return "unconfirmed";
    let confirmed = true;
    let token: string;
    let config: CalendarIntegrationConfig;
    try {
      config = configuration();
      token = refreshToken(prepared.connection, config);
    } catch {
      return "unconfirmed";
    }

    if (config.googleEnabled && config.google.mode === "mock" && !options.provider) {
      return "confirmed";
    }

    if (config.googleEnabled) {
      try {
        signal?.throwIfAborted();
        const accessToken = (
          await provider.refresh({
            config: exactGoogleConfig(config),
            refreshToken: token,
            now: clock(),
            signal
          })
        ).accessToken;
        signal?.throwIfAborted();
        const stopped = await Promise.allSettled(
          prepared.channels.map((channel) =>
            provider.stopWatch({
              accessToken,
              channelId: channel.providerChannelId,
              resourceId: channel.providerResourceId,
              signal
            })
          )
        );
        if (
          stopped.some((result) => result.status === "rejected" || result.value === "unconfirmed")
        ) {
          confirmed = false;
        }
      } catch {
        // Revoking the refresh token is still required when watch cleanup cannot be confirmed.
        confirmed = false;
      }
    } else if (prepared.channels.length > 0) {
      confirmed = false;
    }

    if (signal?.aborted) return "unconfirmed";
    try {
      if ((await provider.revoke({ token, signal })) === "unconfirmed") confirmed = false;
    } catch {
      confirmed = false;
    }
    return confirmed ? "confirmed" : "unconfirmed";
  }

  async function disconnect(ownerId: string, connectionIdValue: string) {
    const connectionId = localIdSchema.parse(connectionIdValue);
    const prepared = await repository.prepareDisconnect(ownerId, connectionId);
    if (!prepared) throw new CalendarIntegrationServiceError("not_found", "Account not found.");
    if (!(await repository.quarantineConnectionSubject(ownerId, connectionId, clock()))) {
      throw new CalendarIntegrationServiceError("conflict", "Disconnect failed.");
    }
    const remoteRevocation = await disconnectRemotely(prepared);
    const purged = await repository.purgeConnection(ownerId, connectionId, clock());
    if (!purged) throw new CalendarIntegrationServiceError("conflict", "Disconnect failed.");
    const projectionEpoch = await repository.getCalendarProjectionEpoch(ownerId);
    return { projectionEpoch, remoteRevocation } as const;
  }

  async function accountDeletion(
    ownerId: string,
    deletionClaimToken: string
  ): Promise<{ remoteUnconfirmed: number }> {
    const claimToken = localIdSchema.parse(deletionClaimToken);
    const connections = await repository.listConnections(ownerId);
    await repository.quarantineOwnerConnectionSubjects(ownerId, claimToken, clock());
    const preparation = await Promise.allSettled(
      connections.map((connection) => repository.prepareDisconnect(ownerId, connection.id))
    );
    const preparedConnections = preparation.flatMap((result) =>
      result.status === "fulfilled" && result.value ? [result.value] : []
    );
    const remoteBudget = z
      .number()
      .int()
      .min(1)
      .max(30_000)
      .parse(options.accountDeletionRemoteBudgetMs ?? ACCOUNT_DELETION_REMOTE_BUDGET_MILLISECONDS);
    let nextConnection = 0;
    let remotelyConfirmed = 0;
    const remoteController = new AbortController();
    async function worker(): Promise<void> {
      while (!remoteController.signal.aborted) {
        const prepared = preparedConnections[nextConnection++];
        if (!prepared) return;
        try {
          if (
            !remoteController.signal.aborted &&
            (await disconnectRemotely(prepared, remoteController.signal)) === "confirmed"
          ) {
            remotelyConfirmed += 1;
          }
        } catch {
          // Remote uncertainty cannot retain local credentials during account deletion.
        }
      }
    }
    const timeout = setTimeout(
      () =>
        remoteController.abort(
          new DOMException("Remote cleanup deadline reached.", "TimeoutError")
        ),
      remoteBudget
    );
    const remoteWork = Promise.allSettled(
      Array.from(
        { length: Math.min(ACCOUNT_DELETION_REMOTE_CONCURRENCY, preparedConnections.length) },
        () => worker()
      )
    );
    await remoteWork;
    clearTimeout(timeout);
    await repository.purgeOwner(ownerId, { deletionClaimToken: claimToken, now: clock() });
    return { remoteUnconfirmed: connections.length - remotelyConfirmed };
  }

  async function accessTokenForConnection(
    connection: CalendarConnection,
    now: Date,
    config: CalendarIntegrationConfig
  ): Promise<string> {
    if (config.googleEnabled && config.google.mode === "mock" && !options.provider) {
      return "mock-calendar-access-token";
    }
    const google = exactGoogleConfig(config);
    const refreshed = await provider.refresh({
      config: google,
      refreshToken: refreshToken(connection, config),
      now
    });
    return refreshed.accessToken;
  }

  async function rediscoverConnectionCalendars(input: {
    connection: CalendarConnection;
    accessToken: string;
    fallbackTimeZone: string;
    config: CalendarIntegrationConfig;
  }): Promise<Set<string>> {
    if (input.config.googleEnabled && input.config.google.mode === "mock" && !options.provider) {
      return new Set(
        (await repository.listCalendars(input.connection.ownerId, input.connection.id)).map(
          (calendar) => calendar.externalCalendarHash
        )
      );
    }
    const discovered = await provider.calendars({ accessToken: input.accessToken });
    const previous = await repository.listCalendars(input.connection.ownerId, input.connection.id);
    const discoveredIds = new Set(discovered.map((calendar) => calendar.externalId));
    const previouslySelected = new Set(
      previous
        .filter((calendar) => calendar.selected)
        .map((calendar) => calendar.externalCalendarHash)
    );
    const removedHashes = new Set(
      previous
        .filter((calendar) => !discoveredIds.has(calendar.externalCalendarId))
        .map((calendar) => calendar.externalCalendarHash)
    );
    const attempted = new Set<string>();
    if (removedHashes.size > 0) {
      const channels = (
        await repository.listWatchChannelsForConnection(
          input.connection.ownerId,
          input.connection.id
        )
      ).filter((channel) => removedHashes.has(channel.externalCalendarHash));
      await Promise.allSettled(
        channels.map((channel) => {
          attempted.add(channel.providerChannelId);
          return provider.stopWatch({
            accessToken: input.accessToken,
            channelId: channel.providerChannelId,
            resourceId: channel.providerResourceId
          });
        })
      );
    }
    const replacement = await repository.replaceCalendars(
      input.connection.ownerId,
      input.connection.id,
      discovered.map((calendar) => calendarAccessInput(calendar, input.fallbackTimeZone)),
      clock()
    );
    await Promise.allSettled(
      replacement.removed
        .flatMap(({ channels }) => channels)
        .filter((channel) => !attempted.has(channel.providerChannelId))
        .map((channel) =>
          provider.stopWatch({
            accessToken: input.accessToken,
            channelId: channel.providerChannelId,
            resourceId: channel.providerResourceId
          })
        )
    );
    await Promise.all(
      replacement.calendars
        .filter(
          (calendar) => calendar.selected && !previouslySelected.has(calendar.externalCalendarHash)
        )
        .map((calendar) =>
          repository.markCalendarDue(
            input.connection.ownerId,
            input.connection.id,
            calendar.externalCalendarHash,
            clock()
          )
        )
    );
    return new Set(
      replacement.calendars
        .filter((calendar) => calendar.selected && calendar.accessRole !== "freeBusyReader")
        .map((calendar) => calendar.externalCalendarHash)
    );
  }

  async function rediscoverConnections(limit = 4) {
    const config = configuration();
    if (!config.googleEnabled) {
      throw new CalendarIntegrationServiceError("unavailable", "Calendar discovery unavailable.");
    }
    const current = clock();
    const connections = await repository.claimConnectionsForDiscovery({
      dueBefore: new Date(current.getTime() - DISCOVERY_INTERVAL_MILLISECONDS),
      limit,
      now: current
    });
    let discovered = 0;
    let skipped = 0;
    let failed = 0;
    await Promise.all(
      connections.map(async (connection) => {
        try {
          const access = await ownerAccess(connection.ownerId, current);
          if (!access.canWrite) {
            skipped += 1;
            return;
          }
          const accessToken = await accessTokenForConnection(connection, current, config);
          await rediscoverConnectionCalendars({
            connection,
            accessToken,
            fallbackTimeZone: access.timeZone,
            config
          });
          discovered += 1;
        } catch (error) {
          failed += 1;
          const reconnect =
            error instanceof GoogleCalendarProviderError && error.code === "invalid_grant";
          await repository.markConnectionHealth(connection.ownerId, connection.id, {
            status: reconnect ? "needs_reconnect" : "stale",
            reason: reconnect ? "invalid_grant" : "discovery_failed",
            now: current
          });
        }
      })
    );
    return { claimed: connections.length, discovered, skipped, failed };
  }

  async function syncClaim(
    claim: CalendarSyncClaim,
    accessToken: string,
    timeZone: string,
    now: Date,
    mock: boolean
  ): Promise<number> {
    const window = fullWindow(now, timeZone);
    const full = !claim.syncToken || claim.queryFingerprint !== window.queryFingerprint;
    let cohortId = randomUUID();
    await repository.beginSyncCohort(claim.ownerId, claim.connectionId, claim.externalCalendarId, {
      cohortId,
      queryFingerprint: window.queryFingerprint,
      claimToken: claim.claimToken,
      full,
      now: clock()
    });
    let syncToken = full ? null : claim.syncToken;
    let pageToken: string | null = null;
    let providerRequests = 0;
    let persisted = 0;
    let providerItems = 0;
    let recovered = false;
    const seenPageTokens = new Set<string>();
    while (true) {
      if (providerRequests >= MAX_SYNC_PAGES) {
        throw new Error("Calendar synchronization exceeded its page limit.");
      }
      providerRequests += 1;
      let page: GoogleEventsPage;
      try {
        page = mock
          ? { events: [], nextPageToken: null, nextSyncToken: "mock-sync-token" }
          : await provider.events({
              accessToken,
              calendarExternalId: claim.externalCalendarId,
              sourceCalendarTimezone: claim.timezone,
              pageToken,
              ...(syncToken ? { syncToken } : { timeMin: window.timeMin, timeMax: window.timeMax })
            });
      } catch (error) {
        if (
          !recovered &&
          syncToken &&
          error instanceof GoogleCalendarProviderError &&
          error.code === "sync_token_gone"
        ) {
          recovered = true;
          cohortId = randomUUID();
          syncToken = null;
          pageToken = null;
          persisted = 0;
          seenPageTokens.clear();
          await repository.resetIncrementalSync(
            claim.ownerId,
            claim.connectionId,
            claim.externalCalendarId,
            {
              cohortId,
              queryFingerprint: window.queryFingerprint,
              claimToken: claim.claimToken,
              reason: "sync_token_gone",
              now: clock()
            }
          );
          await repository.beginSyncCohort(
            claim.ownerId,
            claim.connectionId,
            claim.externalCalendarId,
            {
              cohortId,
              queryFingerprint: window.queryFingerprint,
              claimToken: claim.claimToken,
              full: true,
              now: clock()
            }
          );
          continue;
        }
        throw error;
      }
      if (providerItems + page.events.length > MAX_SYNC_EVENTS) {
        throw new Error("Calendar synchronization exceeded its event limit.");
      }
      providerItems += page.events.length;
      const pageNow = clock();
      persisted += await repository.upsertObservationPage(
        claim.ownerId,
        claim.connectionId,
        claim.externalCalendarId,
        cohortId,
        page.events.map((event) => observation(event, pageNow)),
        claim.claimToken,
        pageNow
      );
      if (page.nextPageToken) {
        if (seenPageTokens.has(page.nextPageToken)) {
          throw new Error("Calendar synchronization repeated a page token.");
        }
        seenPageTokens.add(page.nextPageToken);
        pageToken = page.nextPageToken;
        continue;
      }
      if (!page.nextSyncToken) throw new Error("Google Calendar omitted the final sync token.");
      const confirmedAt = clock();
      await repository.completeSyncCohort(
        claim.ownerId,
        claim.connectionId,
        claim.externalCalendarId,
        {
          cohortId,
          syncToken: page.nextSyncToken,
          claimToken: claim.claimToken,
          lastConfirmedAt: confirmedAt,
          nextSyncAt: new Date(confirmedAt.getTime() + SYNC_INTERVAL_MILLISECONDS),
          now: confirmedAt
        }
      );
      return persisted;
    }
  }

  async function ensureWatch(
    claim: CalendarSyncClaim,
    accessToken: string,
    config: CalendarIntegrationConfig,
    now: Date
  ): Promise<void> {
    if (!config.googleEnabled || config.google.mode !== "live") return;
    const channelId = randomUUID();
    const channelToken = randomBytes(32).toString("base64url");
    let watch: GoogleCalendarWatchChannel;
    try {
      watch = await provider.watch({
        accessToken,
        calendarExternalId: claim.externalCalendarId,
        channelId,
        channelToken,
        webhookUrl: config.google.webhookUrl,
        ttlSeconds: WATCH_LIFETIME_MILLISECONDS / 1_000
      });
    } catch (error) {
      reportWatchSetupFailure({
        event: "calendar_watch_setup_failed",
        stage: "provider_create",
        reason: watchSetupFailureReason(error)
      });
      throw error;
    }
    try {
      await repository.saveWatchChannel(claim.ownerId, claim.connectionId, {
        externalCalendarId: claim.externalCalendarId,
        providerChannelId: watch.channelId,
        providerResourceId: watch.resourceId,
        providerResourceUri: watch.resourceUri,
        channelTokenHash: digest("watch-token", channelToken),
        expiresAt: watch.expiresAt ?? new Date(now.getTime() + WATCH_LIFETIME_MILLISECONDS),
        now
      });
    } catch (error) {
      reportWatchSetupFailure({
        event: "calendar_watch_setup_failed",
        stage: "persist",
        reason: watchSetupFailureReason(error)
      });
      throw error;
    }
  }

  async function syncDue(limit = 8) {
    const config = configuration();
    if (!config.googleEnabled) {
      throw new CalendarIntegrationServiceError("unavailable", "Calendar sync unavailable.");
    }
    const mockProvider = config.google.mode === "mock" && !options.provider;
    const maximumClaims = z.number().int().min(1).max(100).parse(limit);
    const connectionCache = new Map<string, Promise<CalendarConnection | null>>();
    const accessCache = new Map<string, Promise<string>>();
    let claimed = 0;
    let synced = 0;
    let failed = 0;
    let skipped = 0;
    let observations = 0;
    const watchSetup = { attempted: 0, created: 0, failed: 0 };
    async function recordFailure(
      claim: CalendarSyncClaim,
      input: Parameters<CalendarLifecycleRepository["markCalendarSyncFailure"]>[3]
    ): Promise<boolean> {
      try {
        await repository.markCalendarSyncFailure(
          claim.ownerId,
          claim.connectionId,
          claim.externalCalendarHash,
          input
        );
        return true;
      } catch (error) {
        if (error instanceof CalendarIntegrationConflictError) return false;
        throw error;
      }
    }
    async function processClaim(claim: CalendarSyncClaim, now: Date): Promise<void> {
      const access = await ownerAccess(claim.ownerId, now);
      if (!access.canWrite) {
        if (
          await recordFailure(claim, {
            claimToken: claim.claimToken,
            status: "stale",
            reason: "read_only",
            nextSyncAt: new Date(now.getTime() + 60 * 60_000),
            now
          })
        ) {
          failed += 1;
        } else {
          skipped += 1;
        }
        return;
      }
      const key = `${claim.ownerId}:${claim.connectionId}`;
      const connectionPromise =
        connectionCache.get(key) ?? repository.getConnection(claim.ownerId, claim.connectionId);
      connectionCache.set(key, connectionPromise);
      const connection = await connectionPromise;
      if (!connection) {
        if (
          await recordFailure(claim, {
            claimToken: claim.claimToken,
            status: "unavailable",
            reason: "connection_missing",
            nextSyncAt: retryAt(claim, now),
            now
          })
        ) {
          failed += 1;
        } else {
          skipped += 1;
        }
        return;
      }
      const accessTokenPromise =
        accessCache.get(key) ?? accessTokenForConnection(connection, now, config);
      accessCache.set(key, accessTokenPromise);
      try {
        const accessToken = await accessTokenPromise;
        observations += await syncClaim(claim, accessToken, access.timeZone, now, mockProvider);
        synced += 1;
        let watchChannels: CalendarWatchChannel[];
        try {
          watchChannels = await repository.listWatchChannelsForConnection(
            claim.ownerId,
            claim.connectionId
          );
        } catch (error) {
          watchSetup.attempted += 1;
          watchSetup.failed += 1;
          reportWatchSetupFailure({
            event: "calendar_watch_setup_failed",
            stage: "lookup",
            reason: watchSetupFailureReason(error)
          });
          // Periodic synchronization remains authoritative when watch setup fails.
          return;
        }
        if (
          watchChannels.every(
            (channel) => channel.externalCalendarHash !== claim.externalCalendarHash
          )
        ) {
          watchSetup.attempted += 1;
          try {
            await ensureWatch(claim, accessToken, config, now);
            watchSetup.created += 1;
          } catch {
            watchSetup.failed += 1;
            // Periodic synchronization remains authoritative when watch setup fails.
          }
        }
      } catch (error) {
        if (error instanceof CalendarIntegrationConflictError) {
          skipped += 1;
          return;
        }
        const reconnect =
          error instanceof GoogleCalendarProviderError && error.code === "invalid_grant";
        const transient = transientFailureTransition(claim, now);
        if (
          await recordFailure(claim, {
            claimToken: claim.claimToken,
            status: reconnect ? "needs_reconnect" : transient.status,
            reason: reconnect ? "invalid_grant" : "sync_failed",
            ...(!reconnect ? { nextSyncAt: transient.nextSyncAt } : {}),
            now
          })
        ) {
          failed += 1;
        } else {
          skipped += 1;
        }
      }
    }
    while (claimed < maximumClaims) {
      const waveLimit = Math.min(4, maximumClaims - claimed);
      const waveNow = clock();
      const wave = await repository.claimDueCalendars({
        now: waveNow,
        limit: waveLimit,
        leaseMilliseconds: 120_000
      });
      if (wave.length === 0) break;
      claimed += wave.length;
      await Promise.all(wave.map((claim) => processClaim(claim, waveNow)));
      if (wave.length < waveLimit) break;
    }
    return { claimed, synced, failed, skipped, observations, watchSetup };
  }

  async function renewWatches(limit = 20) {
    const config = configuration();
    if (!config.googleEnabled || config.google.mode === "mock") {
      return { due: 0, renewed: 0, failed: 0 };
    }
    const now = clock();
    const due = await repository.claimWatchChannelsDueForRenewal({
      before: new Date(now.getTime() + WATCH_RENEWAL_MILLISECONDS),
      limit,
      now,
      leaseUntil: new Date(now.getTime() + 5 * 60_000)
    });
    let renewed = 0;
    let failed = 0;
    for (const channel of due) {
      try {
        const access = await ownerAccess(channel.ownerId, now);
        if (!access.canWrite) {
          await repository.releaseWatchChannelRenewal(
            channel.ownerId,
            channel.providerChannelId,
            channel.renewalClaimToken,
            { retryAt: new Date(now.getTime() + 60 * 60_000), now }
          );
          failed += 1;
          continue;
        }
        const connection = await repository.getConnection(channel.ownerId, channel.connectionId);
        const calendars = connection
          ? await repository.listCalendars(channel.ownerId, channel.connectionId)
          : [];
        const calendar = calendars.find(
          (candidate) => candidate.externalCalendarHash === channel.externalCalendarHash
        );
        if (!connection || !calendar?.selected) {
          await repository.removeClaimedWatchChannel(
            channel.ownerId,
            channel.providerChannelId,
            channel.renewalClaimToken
          );
          continue;
        }
        const accessToken = await accessTokenForConnection(connection, now, config);
        await ensureWatch({ ...calendar, claimToken: randomUUID() }, accessToken, config, now);
        try {
          await provider.stopWatch({
            accessToken,
            channelId: channel.providerChannelId,
            resourceId: channel.providerResourceId
          });
        } catch {
          // The replacement is already active; the old provider channel expires remotely.
        }
        await repository.removeClaimedWatchChannel(
          channel.ownerId,
          channel.providerChannelId,
          channel.renewalClaimToken
        );
        renewed += 1;
      } catch {
        try {
          await repository.releaseWatchChannelRenewal(
            channel.ownerId,
            channel.providerChannelId,
            channel.renewalClaimToken,
            { retryAt: new Date(now.getTime() + 15 * 60_000), now }
          );
        } catch {
          // The persisted lease expires, allowing a later worker to reclaim it safely.
        }
        failed += 1;
      }
    }
    return { due: due.length, renewed, failed };
  }

  async function notification(headers: Headers): Promise<"accepted" | "ignored"> {
    const channelId = headers.get("x-goog-channel-id");
    if (!channelId || channelId.length > 256) return "ignored";
    const channel = await repository.getWatchChannelByProviderId(channelId, clock());
    if (!channel) return "ignored";
    if (channel.state !== "active" || channel.expiresAt <= clock()) return "ignored";
    const suppliedToken = headers.get("x-goog-channel-token") ?? "";
    if (!isExactDigest(digest("watch-token", suppliedToken), channel.channelTokenHash)) {
      throw new CalendarIntegrationServiceError("invalid_request", "Invalid notification.");
    }
    validateGoogleCalendarNotification(headers, {
      channelId: channel.providerChannelId,
      channelToken: suppliedToken,
      resourceId: channel.providerResourceId,
      resourceUri: channel.providerResourceUri
    });
    await repository.markCalendarDue(
      channel.ownerId,
      channel.connectionId,
      channel.externalCalendarHash,
      clock()
    );
    return "accepted";
  }

  async function maintenance() {
    const now = clock();
    const retention = await repository.pruneRetainedData({ now });
    const config = configuration();
    if (!config.secrets) {
      return { retention, keyRotation: { configured: false as const } };
    }
    const rotation = await rotateCalendarCredentialSecrets(
      keyRotationRepository(),
      config.secrets.credentialKeys,
      now
    );
    return {
      retention,
      keyRotation: {
        configured: true as const,
        rotation
      }
    };
  }

  async function operationalHealth() {
    return repository.getOperationalHealth({ now: clock() });
  }

  async function keyRetirement() {
    const maintenanceResult = await maintenance();
    if (!maintenanceResult.keyRotation.configured) return maintenanceResult;
    const config = configuration();
    if (!config.secrets)
      throw new Error("Calendar key rotation configuration changed mid-request.");
    const inventory = await keyRotationRepository().keyRotationInventory(clock());
    return {
      ...maintenanceResult,
      keyRotation: {
        ...maintenanceResult.keyRotation,
        ...evaluateCalendarKeyRetirement(inventory, config.secrets)
      }
    };
  }

  return {
    accounts,
    accountDeletion,
    beginAccountDeletion: (ownerId: string) =>
      repository.beginCalendarOwnerDeletion(ownerId, { now: clock() }),
    clearAccountDeletion: (ownerId: string, claimToken: string) =>
      repository.clearCalendarOwnerDeletion(ownerId, localIdSchema.parse(claimToken)),
    beginAuthorization,
    completeAuthorization,
    disconnect,
    keyRetirement,
    maintenance,
    notification,
    operationalHealth,
    rediscoverConnections,
    renewWatches,
    retryConnection,
    selectCalendar,
    updateCalendarPreferences,
    syncDue
  };
}

export async function getCalendarAccountsState(
  ownerId: string,
  readOnly: boolean
): Promise<CalendarAccountsState> {
  return createCalendarIntegrationService().accounts(ownerId, readOnly);
}

export async function revokeCalendarConnectionsForAccountDeletion(
  ownerId: string,
  deletionClaimToken: string
): Promise<{ remoteUnconfirmed: number }> {
  return createCalendarIntegrationService().accountDeletion(ownerId, deletionClaimToken);
}

export async function beginCalendarConnectionsForAccountDeletion(
  ownerId: string
): ReturnType<ReturnType<typeof createCalendarIntegrationService>["beginAccountDeletion"]> {
  return createCalendarIntegrationService().beginAccountDeletion(ownerId);
}

export async function clearCalendarConnectionsForAccountDeletion(
  ownerId: string,
  deletionClaimToken: string
): Promise<boolean> {
  return createCalendarIntegrationService().clearAccountDeletion(ownerId, deletionClaimToken);
}
