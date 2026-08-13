import { createHash, randomUUID } from "node:crypto";

import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql,
  type SQLWrapper
} from "drizzle-orm";
import { z } from "zod";

import type { Database } from "../client";
import { getDb } from "../client";
import { addCalendarDays } from "../date";
import {
  calendarAccountDeletionFences,
  calendarConnectionCalendars,
  calendarConnections,
  calendarEventObservations,
  calendarEventPlannerStates,
  calendarEvents,
  calendarOAuthTransactions,
  calendarProviderSubjectQuarantines,
  calendarProjectionStates,
  calendarWatchChannels,
  profiles,
  taskTrash,
  tasks,
  type CalendarConnection,
  type CalendarConnectionCalendar,
  type CalendarOAuthTransaction,
  type CalendarProviderSubjectQuarantine,
  type CalendarWatchChannel
} from "../schema";
import { lockTaskSyncOwner } from "../task-sync";
import { ianaTimezoneSchema } from "../timezone";
import { createTaskRepository } from "./tasks";

const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const reasonSchema = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/);
const keyVersionSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/);
const base64UrlSchema = z.string().regex(/^[A-Za-z0-9_-]+$/);
const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const CALENDAR_PROJECTION_ROW_LIMIT = 5_000;
export const CALENDAR_PROJECTION_UTF8_BYTE_LIMIT = 2 * 1_024 * 1_024;
export const CALENDAR_OWNER_EVENT_LIMIT = 100_000;
export const CALENDAR_OWNER_OBSERVATION_LIMIT = 500_000;
export const CALENDAR_SOURCE_EVENT_LIMIT = 15_000;
export const CALENDAR_SOURCE_OBSERVATION_LIMIT = 30_000;
export const CALENDAR_MAINTENANCE_BATCH_LIMIT = 1_000;
export const CALENDAR_MAINTENANCE_STALE_SOURCE_LIMIT = 3;
export const CALENDAR_MAINTENANCE_STALE_SOURCE_SCAN_LIMIT = 1_000;
export const CALENDAR_RETENTION_PURGE_HEADROOM_MILLISECONDS = 0;
const CALENDAR_CONTENT_RETENTION_MILLISECONDS = 30 * 86_400_000;
const MAX_IANA_OFFSET_GUARD_MILLISECONDS = 24 * 60 * 60_000;
export const CALENDAR_SELECTION_LIMIT = 100;
export const CALENDAR_CONNECTION_LIMIT = 25;
export const CALENDAR_OWNER_DELETION_LEASE_MILLISECONDS = 5 * 60_000;
export const CALENDAR_PROVIDER_SUBJECT_QUARANTINE_MILLISECONDS = 10 * 60_000;
export const EMPTY_CALENDAR_PROJECTION_EPOCH = "0:00000000-0000-4000-8000-000000000000";
const CALENDAR_FALLBACK_COLORS = [
  "#3B82F6",
  "#8B5CF6",
  "#14B8A6",
  "#22C55E",
  "#F59E0B",
  "#F97316",
  "#F43F5E",
  "#78716C"
] as const;

export function effectiveCalendarColor(
  calendarHash: string,
  displayColor: string | null,
  providerColor: string | null
): string {
  const explicit = displayColor ?? providerColor;
  if (explicit) return explicit;
  const index = Number.parseInt(calendarHash.slice(0, 8), 16) % CALENDAR_FALLBACK_COLORS.length;
  return CALENDAR_FALLBACK_COLORS[index]!;
}

export type CalendarOwnerDeletionClaim = {
  claimToken: string;
  claimExpiresAt: Date;
  startedAt: Date;
};

export type CalendarSecretEnvelope = {
  ciphertext: string;
  nonce: string;
  authTag: string;
  keyVersion: string;
};

export type CalendarProviderIdentityHash = {
  hash: string;
  keyVersion: string;
};

const secretEnvelopeSchema = z
  .object({
    ciphertext: base64UrlSchema.min(16).max(32_768),
    nonce: base64UrlSchema.min(16).max(128),
    authTag: base64UrlSchema.min(16).max(128),
    keyVersion: keyVersionSchema
  })
  .strict();

const providerIdentityHashSchema = z
  .object({ hash: digestSchema, keyVersion: keyVersionSchema })
  .strict();

function normalizeProviderIdentityHashes(
  values: readonly CalendarProviderIdentityHash[]
): CalendarProviderIdentityHash[] {
  const parsed = z.array(providerIdentityHashSchema).min(1).max(8).parse(values);
  if (
    new Set(parsed.map(({ hash }) => hash)).size !== parsed.length ||
    new Set(parsed.map(({ keyVersion }) => keyVersion)).size !== parsed.length
  ) {
    throw new RangeError("Calendar provider identity candidates must be unique.");
  }
  return parsed;
}

export type CalendarConnectionStatus = CalendarConnection["status"];

export type ConfirmCalendarConnectionInput = {
  id: string;
  provider: "google";
  providerSubjectHash: string;
  providerSubjectKeyVersion: string;
  providerSubjectCandidates: readonly CalendarProviderIdentityHash[];
  accountLabel: string;
  grantedScopes: readonly string[];
  secret: CalendarSecretEnvelope;
  reconnectConnectionId?: string;
  now?: Date;
};

export type CalendarAccessInput = {
  externalCalendarId: string;
  label: string;
  providerColor?: string | null;
  timezone: string;
  accessRole: "freeBusyReader" | "reader" | "writer" | "owner";
  primary: boolean;
};

export type CreateCalendarOAuthTransactionInput = {
  id: string;
  provider: "google";
  stateHash: string;
  sessionIdHash: string;
  sessionIdKeyVersion: string;
  mode: "connect" | "reconnect";
  expectedConnectionId?: string;
  expectedSubjectHash?: string;
  expectedSubjectKeyVersion?: string;
  payload: CalendarSecretEnvelope;
  expiresAt: Date;
  now?: Date;
};

export type CompleteCalendarOAuthTransactionInput = {
  outcome: "connected" | "already_connected" | "wrong_account" | "cancelled" | "error";
  resultingConnectionId?: string;
  now?: Date;
};

export type CalendarSyncClaim = CalendarConnectionCalendar & { claimToken: string };

export type SaveCalendarWatchChannelInput = {
  id?: string;
  externalCalendarId: string;
  providerChannelId: string;
  providerResourceId: string;
  providerResourceUri: string;
  channelTokenHash: string;
  state?: "active" | "stopping";
  expiresAt: Date;
  now?: Date;
};

export type CalendarWatchRenewalClaim = CalendarWatchChannel & {
  renewalClaimToken: string;
  renewalClaimExpiresAt: Date;
};

export type CalendarAccessReplacement = {
  calendars: CalendarConnectionCalendar[];
  removed: Array<{
    calendar: CalendarConnectionCalendar;
    channels: CalendarWatchChannel[];
  }>;
};

export type CalendarEventProjection = {
  id: string;
  provider: "google";
  title: string;
  visibility: "details" | "busy";
  availability: "busy" | "free";
  plannerDisposition: "visible" | "dismissed" | "task_created";
  interval:
    | { kind: "timed"; startsAt: string; endsAt: string; sourceTimezone: string | null }
    | { kind: "all_day"; startDate: string; endDateExclusive: string };
  source: {
    calendarLabel: string;
    calendarColor: string;
    accountLabel: string | null;
    availableViaAccounts: number;
    externalUrl: string | null;
  };
  stale: boolean;
  lastConfirmedAt: string;
};

export type CalendarEventProjectionList = {
  projectionEpoch: string;
  events: CalendarEventProjection[];
};

export type CalendarEventPlannerVisibilityResult = {
  eventId: string;
  plannerDisposition: "visible" | "dismissed";
};

export type CalendarEventCreateTaskResult = {
  eventId: string;
  plannerDisposition: "task_created";
  taskId: string;
};

export type CalendarOperationalHealth = {
  selectedSources: number;
  dueSources: number;
  oldestDueAgeSeconds: number | null;
  unconfirmedSources: number;
  oldestUnconfirmedAgeSeconds: number | null;
  p50FreshnessAgeSeconds: number | null;
  p95FreshnessAgeSeconds: number | null;
  openCircuits: number;
  staleSources: number;
  reconnectRequiredSources: number;
  unavailableSources: number;
  storageLimitedSources: number;
};

export type CalendarObservationInput = {
  externalEventId: string;
  instanceKey: string;
  recurrenceSeriesId?: string | null;
  originalStart?: string | null;
  title: string;
  visibility: "details" | "busy";
  availability?: "busy" | "free";
  interval:
    | { kind: "timed"; startsAt: Date; endsAt: Date; sourceTimezone?: string | null }
    | { kind: "all_day"; startDate: string; endDateExclusive: string }
    | null;
  externalUrl?: string | null;
  status: "confirmed" | "cancelled";
  stale?: boolean;
  providerEtag?: string | null;
  providerUpdatedAt?: Date | null;
  lastConfirmedAt: Date;
  tombstoneExpiresAt?: Date | null;
};

export type CalendarObservationKey = {
  externalEventId: string;
  instanceKey: string;
};

export class CalendarIntegrationConflictError extends Error {
  constructor(message = "The calendar integration changed while the request was applied.") {
    super(message);
    this.name = "CalendarIntegrationConflictError";
  }
}

export class CalendarEventNotFoundError extends Error {
  constructor() {
    super("The calendar event was not found.");
    this.name = "CalendarEventNotFoundError";
  }
}

export class CalendarStorageLimitError extends CalendarIntegrationConflictError {
  constructor() {
    super("This calendar contains more events than Uredan can safely store.");
    this.name = "CalendarStorageLimitError";
  }
}

export class CalendarConnectionOwnershipConflictError extends Error {
  constructor() {
    super("This calendar account could not be connected.");
    this.name = "CalendarConnectionOwnershipConflictError";
  }
}

export class CalendarSelectionLimitError extends Error {
  readonly limit = CALENDAR_SELECTION_LIMIT;

  constructor() {
    super(`You can enable up to ${CALENDAR_SELECTION_LIMIT} calendars.`);
    this.name = "CalendarSelectionLimitError";
  }
}

export class CalendarConnectionLimitError extends Error {
  readonly limit = CALENDAR_CONNECTION_LIMIT;

  constructor() {
    super(`You can connect up to ${CALENDAR_CONNECTION_LIMIT} calendar accounts.`);
    this.name = "CalendarConnectionLimitError";
  }
}

export class CalendarProviderSubjectQuarantinedError extends Error {
  constructor() {
    super("This calendar account is temporarily unavailable. Try again shortly.");
    this.name = "CalendarProviderSubjectQuarantinedError";
  }
}

function bumpCalendarProjectionEpochStatement(ownerId: string, now: Date) {
  const projectionEpoch = randomUUID();
  return sql`
    insert into ${calendarProjectionStates} (
      owner_id,
      projection_generation,
      projection_epoch,
      updated_at
    )
    values (${ownerId}, 1, ${projectionEpoch}, ${now})
    on conflict (owner_id) do update
      set projection_generation = calendar_projection_states.projection_generation + 1,
          projection_epoch = excluded.projection_epoch,
          updated_at = excluded.updated_at
  `;
}

function initializeCalendarProjectionEpochStatement(ownerId: string, now: Date) {
  return sql`
    insert into ${calendarProjectionStates} (
      owner_id,
      projection_generation,
      projection_epoch,
      updated_at
    )
    values (${ownerId}, 1, ${randomUUID()}, ${now})
    on conflict (owner_id) do nothing
  `;
}

function deleteOrphanCalendarEventsStatement(ownerId: string) {
  return sql`
    delete from ${calendarEvents} event
     where event.owner_id = ${ownerId}
       and not exists (
         select 1 from ${calendarEventObservations} observation
          where observation.owner_id = event.owner_id
            and observation.event_id = event.id
       )
  `;
}

type CalendarRepositoryTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function calendarStorageCounts(
  transaction: CalendarRepositoryTransaction,
  ownerId: string,
  connectionId: string,
  externalCalendarHash: string
): Promise<{
  ownerEvents: number;
  ownerObservations: number;
  sourceEvents: number;
  sourceObservations: number;
}> {
  const [[ownerEvents], [ownerObservations], [sourceEvents], [sourceObservations]] =
    await Promise.all([
      transaction
        .select({ value: count() })
        .from(calendarEvents)
        .where(eq(calendarEvents.ownerId, ownerId)),
      transaction
        .select({ value: count() })
        .from(calendarEventObservations)
        .where(eq(calendarEventObservations.ownerId, ownerId)),
      transaction
        .select({ value: count() })
        .from(calendarEvents)
        .where(
          and(
            eq(calendarEvents.ownerId, ownerId),
            eq(calendarEvents.externalCalendarHash, externalCalendarHash)
          )
        ),
      transaction
        .select({ value: count() })
        .from(calendarEventObservations)
        .where(
          and(
            eq(calendarEventObservations.ownerId, ownerId),
            eq(calendarEventObservations.connectionId, connectionId),
            eq(calendarEventObservations.externalCalendarHash, externalCalendarHash)
          )
        )
    ]);
  return {
    ownerEvents: ownerEvents?.value ?? 0,
    ownerObservations: ownerObservations?.value ?? 0,
    sourceEvents: sourceEvents?.value ?? 0,
    sourceObservations: sourceObservations?.value ?? 0
  };
}

function exceedsCalendarStorageLimit(
  counts: Awaited<ReturnType<typeof calendarStorageCounts>>,
  delta: { events: number; observations: number },
  limits: CalendarStorageLimits
): boolean {
  return (
    counts.ownerEvents + delta.events > limits.ownerEvents ||
    counts.ownerObservations + delta.observations > limits.ownerObservations ||
    counts.sourceEvents + delta.events > limits.sourceEvents ||
    counts.sourceObservations + delta.observations > limits.sourceObservations
  );
}

async function deleteOrphanCalendarEventIds(
  transaction: CalendarRepositoryTransaction,
  ownerId: string,
  eventIds: readonly string[]
): Promise<number> {
  return deleteOrphanCalendarEventKeys(
    transaction,
    eventIds.map((eventId) => ({ ownerId, eventId }))
  );
}

async function deleteOrphanCalendarEventKeys(
  transaction: CalendarRepositoryTransaction,
  keys: ReadonlyArray<{ ownerId: string; eventId: string }>
): Promise<number> {
  const unique = new Map(keys.map((key) => [`${key.ownerId}\0${key.eventId}`, key]));
  const candidates = [...unique.values()];
  if (candidates.length === 0) return 0;
  const removed = await transaction
    .delete(calendarEvents)
    .where(
      and(
        sql`(${calendarEvents.ownerId}, ${calendarEvents.id}) in (${sql.join(
          candidates.map((candidate) => sql`(${candidate.ownerId}, ${candidate.eventId})`),
          sql`, `
        )})`,
        sql`not exists (
          select 1 from ${calendarEventObservations} observation
           where observation.owner_id = ${calendarEvents.ownerId}
             and observation.event_id = ${calendarEvents.id}
        )`
      )
    )
    .returning({ id: calendarEvents.id });
  return removed.length;
}

type CalendarPendingCohortKey = {
  ownerId: string;
  connectionId: string;
  externalCalendarHash: string;
  cohortId: string;
};

async function deleteOrphanCalendarEventSources(
  transaction: CalendarRepositoryTransaction,
  keys: ReadonlyArray<{ ownerId: string; externalCalendarHash: string }>
): Promise<number> {
  const sources = [
    ...new Map(keys.map((key) => [`${key.ownerId}\0${key.externalCalendarHash}`, key])).values()
  ];
  if (sources.length === 0) return 0;
  const removed = await transaction.execute(sql`
    with deleted as (
      delete from ${calendarEvents}
       where (${calendarEvents.ownerId}, ${calendarEvents.externalCalendarHash}) in (${sql.join(
         sources.map((source) => sql`(${source.ownerId}, ${source.externalCalendarHash})`),
         sql`, `
       )})
         and not exists (
           select 1 from ${calendarEventObservations} observation
            where observation.owner_id = ${calendarEvents.ownerId}
              and observation.event_id = ${calendarEvents.id}
         )
      returning 1
    )
    select count(*)::integer as count from deleted
  `);
  return Number(queryResultRows<{ count: number }>(removed)[0]?.count) || 0;
}

async function deleteCalendarPendingCohorts(
  transaction: CalendarRepositoryTransaction,
  keys: readonly CalendarPendingCohortKey[]
): Promise<number> {
  const unique = new Map(
    keys.map((key) => [
      `${key.ownerId}\0${key.connectionId}\0${key.externalCalendarHash}\0${key.cohortId}`,
      key
    ])
  );
  const cohorts = [...unique.values()];
  if (cohorts.length === 0) return 0;
  const deletedObservations = await transaction.execute(sql`
    with deleted as (
      delete from ${calendarEventObservations}
       where ${calendarCohortKeysCondition(cohorts)}
      returning 1
    )
    select count(*)::integer as count from deleted
  `);
  await deleteOrphanCalendarEventSources(transaction, cohorts);
  return Number(queryResultRows<{ count: number }>(deletedObservations)[0]?.count) || 0;
}

async function bumpCalendarProjectionEpochs(
  transaction: CalendarRepositoryTransaction,
  ownerIds: readonly string[],
  now: Date
): Promise<void> {
  const owners = [...new Set(ownerIds)];
  if (owners.length === 0) return;
  await transaction
    .insert(calendarProjectionStates)
    .values(
      owners.map((ownerId) => ({
        ownerId,
        projectionGeneration: 1n,
        projectionEpoch: randomUUID(),
        updatedAt: now
      }))
    )
    .onConflictDoUpdate({
      target: calendarProjectionStates.ownerId,
      set: {
        projectionGeneration: sql`${calendarProjectionStates.projectionGeneration} + 1`,
        projectionEpoch: sql`excluded.projection_epoch`,
        updatedAt: now
      }
    });
}

function calendarObservationKeysCondition(
  rows: ReadonlyArray<{
    ownerId: string;
    eventId: string;
    connectionId: string;
    cohortId: string;
  }>
) {
  return sql`(
    ${calendarEventObservations.ownerId},
    ${calendarEventObservations.eventId},
    ${calendarEventObservations.connectionId},
    ${calendarEventObservations.cohortId}
  ) in (${sql.join(
    rows.map((row) => sql`(${row.ownerId}, ${row.eventId}, ${row.connectionId}, ${row.cohortId})`),
    sql`, `
  )})`;
}

function calendarQuarantineKeysCondition(
  rows: ReadonlyArray<{ provider: "google"; providerSubjectHash: string }>
) {
  return sql`(
    ${calendarProviderSubjectQuarantines.provider},
    ${calendarProviderSubjectQuarantines.providerSubjectHash}
  ) in (${sql.join(
    rows.map((row) => sql`(${row.provider}, ${row.providerSubjectHash})`),
    sql`, `
  )})`;
}

function calendarSourceKeysCondition(
  columns: {
    ownerId: SQLWrapper;
    connectionId: SQLWrapper;
    externalCalendarHash: SQLWrapper;
  },
  rows: ReadonlyArray<{
    ownerId: string;
    connectionId: string;
    externalCalendarHash: string;
  }>
) {
  return sql`(${columns.ownerId}, ${columns.connectionId}, ${columns.externalCalendarHash}) in (${sql.join(
    rows.map((row) => sql`(${row.ownerId}, ${row.connectionId}, ${row.externalCalendarHash})`),
    sql`, `
  )})`;
}

function calendarCohortKeysCondition(rows: readonly CalendarPendingCohortKey[]) {
  return sql`(
    ${calendarEventObservations.ownerId},
    ${calendarEventObservations.connectionId},
    ${calendarEventObservations.externalCalendarHash},
    ${calendarEventObservations.cohortId}
  ) in (${sql.join(
    rows.map(
      (row) =>
        sql`(${row.ownerId}, ${row.connectionId}, ${row.externalCalendarHash}, ${row.cohortId})`
    ),
    sql`, `
  )})`;
}

function queryResultRows<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (
    typeof result === "object" &&
    result !== null &&
    "rows" in result &&
    Array.isArray((result as { rows: unknown }).rows)
  ) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

async function parkCalendarAtStorageLimit(
  transaction: CalendarRepositoryTransaction,
  input: {
    ownerId: string;
    connectionId: string;
    externalCalendarHash: string;
    pendingCohortId: string | null;
    now: Date;
  }
): Promise<void> {
  if (input.pendingCohortId) {
    await deleteCalendarPendingCohorts(transaction, [
      {
        ownerId: input.ownerId,
        connectionId: input.connectionId,
        externalCalendarHash: input.externalCalendarHash,
        cohortId: input.pendingCohortId
      }
    ]);
  }
  await transaction
    .update(calendarConnectionCalendars)
    .set({
      pendingCohortId: null,
      syncClaimToken: null,
      syncClaimExpiresAt: null,
      retryCount: 0,
      nextSyncAt: null,
      status: "unavailable",
      statusReason: "storage_limit",
      updatedAt: input.now
    })
    .where(
      and(
        eq(calendarConnectionCalendars.ownerId, input.ownerId),
        eq(calendarConnectionCalendars.connectionId, input.connectionId),
        eq(calendarConnectionCalendars.externalCalendarHash, input.externalCalendarHash)
      )
    );
  const selectedCalendars = await transaction
    .select({
      externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
      status: calendarConnectionCalendars.status,
      statusReason: calendarConnectionCalendars.statusReason,
      lastConfirmedAt: calendarConnectionCalendars.lastConfirmedAt
    })
    .from(calendarConnectionCalendars)
    .where(
      and(
        eq(calendarConnectionCalendars.ownerId, input.ownerId),
        eq(calendarConnectionCalendars.connectionId, input.connectionId),
        eq(calendarConnectionCalendars.selected, true)
      )
    );
  await transaction
    .update(calendarConnections)
    .set({ ...aggregateSelectedCalendarHealth(selectedCalendars), updatedAt: input.now })
    .where(
      and(
        eq(calendarConnections.ownerId, input.ownerId),
        eq(calendarConnections.id, input.connectionId)
      )
    );
}

function formatCalendarProjectionEpoch(generation: bigint, epoch: string): string {
  if (generation < 0n || generation > 9_223_372_036_854_775_807n) {
    throw new CalendarIntegrationConflictError();
  }
  return `${generation.toString()}:${z.uuid().parse(epoch)}`;
}

export function calendarExternalIdHash(kind: "calendar" | "event" | "instance", value: string) {
  if (value.length < 1 || value.length > 2_048) {
    throw new RangeError(`Calendar ${kind} identity is not valid.`);
  }
  return createHash("sha256")
    .update("uredan-calendar-external-identity-v1")
    .update("\0")
    .update(kind)
    .update("\0")
    .update(value)
    .digest("hex");
}

export type CalendarStorageLimits = {
  ownerEvents: number;
  ownerObservations: number;
  sourceEvents: number;
  sourceObservations: number;
};

const productionCalendarStorageLimits: CalendarStorageLimits = {
  ownerEvents: CALENDAR_OWNER_EVENT_LIMIT,
  ownerObservations: CALENDAR_OWNER_OBSERVATION_LIMIT,
  sourceEvents: CALENDAR_SOURCE_EVENT_LIMIT,
  sourceObservations: CALENDAR_SOURCE_OBSERVATION_LIMIT
};

export function createCalendarIntegrationRepository(
  database: Database = getDb(),
  options: { testStorageLimits?: Partial<CalendarStorageLimits> } = {}
) {
  if (options.testStorageLimits && (process.env.NODE_ENV !== "test" || process.env.VERCEL_ENV)) {
    throw new Error("Calendar storage-limit overrides are restricted to local tests.");
  }
  const storageLimits = {
    ...productionCalendarStorageLimits,
    ...options.testStorageLimits
  };
  for (const [name, value] of Object.entries(storageLimits)) {
    if (
      !Number.isInteger(value) ||
      value < 1 ||
      value > productionCalendarStorageLimits[name as keyof CalendarStorageLimits]
    ) {
      throw new RangeError("Calendar storage-limit overrides must be positive and fail closed.");
    }
  }
  async function ownedConnection(ownerId: string, connectionId: string) {
    const [connection] = await database
      .select()
      .from(calendarConnections)
      .where(
        and(
          eq(calendarConnections.ownerId, z.uuid().parse(ownerId)),
          eq(calendarConnections.id, z.uuid().parse(connectionId))
        )
      )
      .limit(1);
    return connection ?? null;
  }

  return {
    async listConnections(ownerId: string): Promise<CalendarConnection[]> {
      return database
        .select()
        .from(calendarConnections)
        .where(eq(calendarConnections.ownerId, z.uuid().parse(ownerId)))
        .orderBy(asc(calendarConnections.connectedAt), asc(calendarConnections.id));
    },

    async getCalendarProjectionEpoch(ownerIdValue: string): Promise<string> {
      return readCalendarProjectionEpoch(database, ownerIdValue);
    },

    async beginCalendarOwnerDeletion(
      ownerIdValue: string,
      input: { now?: Date; leaseMilliseconds?: number } = {}
    ): Promise<CalendarOwnerDeletionClaim | null> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const now = z.date().parse(input.now ?? new Date());
      const leaseMilliseconds = z
        .number()
        .int()
        .min(30_000)
        .max(15 * 60_000)
        .parse(input.leaseMilliseconds ?? CALENDAR_OWNER_DELETION_LEASE_MILLISECONDS);
      const claimToken = randomUUID();
      const claimExpiresAt = new Date(now.getTime() + leaseMilliseconds);
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [current] = await transaction
          .select()
          .from(calendarAccountDeletionFences)
          .where(eq(calendarAccountDeletionFences.ownerId, ownerId))
          .for("update")
          .limit(1);
        if (current && current.claimExpiresAt > now) return null;

        const [claimed] = current
          ? await transaction
              .update(calendarAccountDeletionFences)
              .set({ claimToken, claimExpiresAt, updatedAt: now })
              .where(
                and(
                  eq(calendarAccountDeletionFences.ownerId, ownerId),
                  eq(calendarAccountDeletionFences.claimToken, current.claimToken),
                  lte(calendarAccountDeletionFences.claimExpiresAt, now)
                )
              )
              .returning()
          : await transaction
              .insert(calendarAccountDeletionFences)
              .values({
                ownerId,
                claimToken,
                claimExpiresAt,
                startedAt: now,
                updatedAt: now
              })
              .returning();
        return claimed
          ? {
              claimToken: claimed.claimToken,
              claimExpiresAt: claimed.claimExpiresAt,
              startedAt: claimed.startedAt
            }
          : null;
      });
    },

    async clearCalendarOwnerDeletion(
      ownerIdValue: string,
      claimTokenValue: string
    ): Promise<boolean> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const claimToken = z.uuid().parse(claimTokenValue);
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const removed = await transaction
          .delete(calendarAccountDeletionFences)
          .where(
            and(
              eq(calendarAccountDeletionFences.ownerId, ownerId),
              eq(calendarAccountDeletionFences.claimToken, claimToken)
            )
          )
          .returning({ ownerId: calendarAccountDeletionFences.ownerId });
        return removed.length > 0;
      });
    },

    async isCalendarOwnerDeletionInProgress(
      ownerIdValue: string,
      nowValue = new Date()
    ): Promise<boolean> {
      const now = z.date().parse(nowValue);
      const [fence] = await database
        .select({ ownerId: calendarAccountDeletionFences.ownerId })
        .from(calendarAccountDeletionFences)
        .where(
          and(
            eq(calendarAccountDeletionFences.ownerId, z.uuid().parse(ownerIdValue)),
            gt(calendarAccountDeletionFences.claimExpiresAt, now)
          )
        )
        .limit(1);
      return Boolean(fence);
    },

    async quarantineConnectionSubject(
      ownerIdValue: string,
      connectionIdValue: string,
      nowValue = new Date()
    ): Promise<CalendarProviderSubjectQuarantine | null> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const now = z.date().parse(nowValue);
      const expiresAt = new Date(now.getTime() + CALENDAR_PROVIDER_SUBJECT_QUARANTINE_MILLISECONDS);
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [connection] = await transaction
          .select({
            provider: calendarConnections.provider,
            providerSubjectHash: calendarConnections.providerSubjectHash,
            providerSubjectKeyVersion: calendarConnections.providerSubjectKeyVersion
          })
          .from(calendarConnections)
          .where(
            and(eq(calendarConnections.ownerId, ownerId), eq(calendarConnections.id, connectionId))
          )
          .for("update")
          .limit(1);
        if (!connection) return null;
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${connection.providerSubjectHash}::text, 17))`
        );
        const [quarantine] = await transaction
          .insert(calendarProviderSubjectQuarantines)
          .values({
            provider: connection.provider,
            providerSubjectHash: connection.providerSubjectHash,
            providerSubjectKeyVersion: connection.providerSubjectKeyVersion,
            expiresAt,
            createdAt: now,
            updatedAt: now
          })
          .onConflictDoUpdate({
            target: [
              calendarProviderSubjectQuarantines.provider,
              calendarProviderSubjectQuarantines.providerSubjectHash
            ],
            set: {
              expiresAt: sql`greatest(${calendarProviderSubjectQuarantines.expiresAt}, ${expiresAt})`,
              updatedAt: now
            }
          })
          .returning();
        if (!quarantine) throw new CalendarIntegrationConflictError();
        const pendingCalendars = await transaction
          .select({
            ownerId: calendarConnectionCalendars.ownerId,
            connectionId: calendarConnectionCalendars.connectionId,
            externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
            cohortId: calendarConnectionCalendars.pendingCohortId
          })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              isNotNull(calendarConnectionCalendars.pendingCohortId)
            )
          );
        await deleteCalendarPendingCohorts(
          transaction,
          pendingCalendars.map((calendar) => ({ ...calendar, cohortId: calendar.cohortId! }))
        );
        await transaction
          .update(calendarConnectionCalendars)
          .set({
            pendingCohortId: null,
            syncClaimToken: null,
            syncClaimExpiresAt: null,
            updatedAt: now
          })
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId)
            )
          );
        await transaction
          .update(calendarWatchChannels)
          .set({
            state: "stopping",
            renewalClaimToken: null,
            renewalClaimExpiresAt: null,
            renewalRetryAt: null,
            updatedAt: now
          })
          .where(
            and(
              eq(calendarWatchChannels.ownerId, ownerId),
              eq(calendarWatchChannels.connectionId, connectionId)
            )
          );
        return quarantine;
      });
    },

    async quarantineOwnerConnectionSubjects(
      ownerIdValue: string,
      deletionClaimTokenValue: string,
      nowValue = new Date()
    ): Promise<CalendarProviderSubjectQuarantine[]> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const deletionClaimToken = z.uuid().parse(deletionClaimTokenValue);
      const now = z.date().parse(nowValue);
      const expiresAt = new Date(now.getTime() + CALENDAR_PROVIDER_SUBJECT_QUARANTINE_MILLISECONDS);
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [deletionFence] = await transaction
          .select({ claimToken: calendarAccountDeletionFences.claimToken })
          .from(calendarAccountDeletionFences)
          .where(
            and(
              eq(calendarAccountDeletionFences.ownerId, ownerId),
              eq(calendarAccountDeletionFences.claimToken, deletionClaimToken),
              gt(calendarAccountDeletionFences.claimExpiresAt, now)
            )
          )
          .for("update")
          .limit(1);
        if (!deletionFence) throw new CalendarIntegrationConflictError();

        const connections = await transaction
          .select({
            provider: calendarConnections.provider,
            providerSubjectHash: calendarConnections.providerSubjectHash,
            providerSubjectKeyVersion: calendarConnections.providerSubjectKeyVersion
          })
          .from(calendarConnections)
          .where(eq(calendarConnections.ownerId, ownerId))
          .orderBy(asc(calendarConnections.providerSubjectHash))
          .for("update");
        if (connections.length === 0) return [];
        for (const connection of connections) {
          await transaction.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${connection.providerSubjectHash}::text, 17))`
          );
        }
        const quarantines = await transaction
          .insert(calendarProviderSubjectQuarantines)
          .values(
            connections.map((connection) => ({
              provider: connection.provider,
              providerSubjectHash: connection.providerSubjectHash,
              providerSubjectKeyVersion: connection.providerSubjectKeyVersion,
              expiresAt,
              createdAt: now,
              updatedAt: now
            }))
          )
          .onConflictDoUpdate({
            target: [
              calendarProviderSubjectQuarantines.provider,
              calendarProviderSubjectQuarantines.providerSubjectHash
            ],
            set: {
              expiresAt: sql`greatest(${calendarProviderSubjectQuarantines.expiresAt}, ${expiresAt})`,
              updatedAt: now
            }
          })
          .returning();
        const pendingCalendars = await transaction
          .select({
            ownerId: calendarConnectionCalendars.ownerId,
            connectionId: calendarConnectionCalendars.connectionId,
            externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
            cohortId: calendarConnectionCalendars.pendingCohortId
          })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              isNotNull(calendarConnectionCalendars.pendingCohortId)
            )
          );
        await deleteCalendarPendingCohorts(
          transaction,
          pendingCalendars.map((calendar) => ({ ...calendar, cohortId: calendar.cohortId! }))
        );
        await transaction
          .update(calendarConnectionCalendars)
          .set({
            pendingCohortId: null,
            syncClaimToken: null,
            syncClaimExpiresAt: null,
            updatedAt: now
          })
          .where(eq(calendarConnectionCalendars.ownerId, ownerId));
        await transaction
          .update(calendarWatchChannels)
          .set({
            state: "stopping",
            renewalClaimToken: null,
            renewalClaimExpiresAt: null,
            renewalRetryAt: null,
            updatedAt: now
          })
          .where(eq(calendarWatchChannels.ownerId, ownerId));
        return quarantines;
      });
    },

    async listConnectionsForDiscovery(limitValue = 500): Promise<CalendarConnection[]> {
      const limit = z.number().int().min(1).max(500).parse(limitValue);
      return database
        .select()
        .from(calendarConnections)
        .orderBy(
          sql`${calendarConnections.lastDiscoveredAt} asc nulls first`,
          asc(calendarConnections.connectedAt),
          asc(calendarConnections.id)
        )
        .limit(limit);
    },

    async claimConnectionsForDiscovery(input: {
      dueBefore: Date;
      limit?: number;
      now?: Date;
    }): Promise<CalendarConnection[]> {
      const dueBefore = z.date().parse(input.dueBefore);
      const now = z.date().parse(input.now ?? new Date());
      if (dueBefore > now) {
        throw new RangeError("The calendar discovery boundary cannot be in the future.");
      }
      const limit = z
        .number()
        .int()
        .min(1)
        .max(25)
        .parse(input.limit ?? 4);
      return database.transaction(async (transaction) => {
        const due = await transaction
          .select()
          .from(calendarConnections)
          .where(
            and(
              ne(calendarConnections.status, "needs_reconnect"),
              sql`not exists (
                select 1 from ${calendarAccountDeletionFences} deletion_fence
                 where deletion_fence.owner_id = ${calendarConnections.ownerId}
                   and deletion_fence.claim_expires_at > ${now}
              )`,
              sql`not exists (
                select 1 from ${calendarProviderSubjectQuarantines} quarantine
                 where quarantine.provider = ${calendarConnections.provider}
                   and quarantine.provider_subject_hash = ${calendarConnections.providerSubjectHash}
                   and quarantine.provider_subject_key_version = ${calendarConnections.providerSubjectKeyVersion}
                   and quarantine.expires_at > ${now}
              )`,
              or(
                isNull(calendarConnections.lastDiscoveredAt),
                lte(calendarConnections.lastDiscoveredAt, dueBefore)
              )
            )
          )
          .orderBy(
            sql`${calendarConnections.lastDiscoveredAt} asc nulls first`,
            asc(calendarConnections.connectedAt),
            asc(calendarConnections.id)
          )
          .limit(limit)
          .for("update", { skipLocked: true });
        const claimed: CalendarConnection[] = [];
        for (const connection of due) {
          const [updated] = await transaction
            .update(calendarConnections)
            .set({ lastDiscoveredAt: now, updatedAt: now })
            .where(
              and(
                eq(calendarConnections.ownerId, connection.ownerId),
                eq(calendarConnections.id, connection.id),
                ne(calendarConnections.status, "needs_reconnect"),
                sql`not exists (
                  select 1 from ${calendarAccountDeletionFences} deletion_fence
                   where deletion_fence.owner_id = ${calendarConnections.ownerId}
                     and deletion_fence.claim_expires_at > ${now}
                )`,
                sql`not exists (
                  select 1 from ${calendarProviderSubjectQuarantines} quarantine
                   where quarantine.provider = ${calendarConnections.provider}
                     and quarantine.provider_subject_hash = ${calendarConnections.providerSubjectHash}
                     and quarantine.provider_subject_key_version = ${calendarConnections.providerSubjectKeyVersion}
                     and quarantine.expires_at > ${now}
                )`
              )
            )
            .returning();
          if (updated) claimed.push(updated);
        }
        return claimed;
      });
    },

    async touchConnectionDiscovery(
      ownerIdValue: string,
      connectionIdValue: string,
      nowValue = new Date()
    ): Promise<boolean> {
      const now = z.date().parse(nowValue);
      const touched = await database
        .update(calendarConnections)
        .set({ lastDiscoveredAt: now, updatedAt: now })
        .where(
          and(
            eq(calendarConnections.ownerId, z.uuid().parse(ownerIdValue)),
            eq(calendarConnections.id, z.uuid().parse(connectionIdValue))
          )
        )
        .returning({ id: calendarConnections.id });
      return touched.length > 0;
    },

    async getConnection(ownerId: string, connectionId: string): Promise<CalendarConnection | null> {
      return ownedConnection(ownerId, connectionId);
    },

    async findConnectionBySubjectHashes(
      providerSubjectHashes: readonly CalendarProviderIdentityHash[]
    ): Promise<CalendarConnection | null> {
      const candidates = normalizeProviderIdentityHashes(providerSubjectHashes);
      const connections = await database
        .select()
        .from(calendarConnections)
        .where(
          and(
            eq(calendarConnections.provider, "google"),
            or(
              ...candidates.map((candidate) =>
                and(
                  eq(calendarConnections.providerSubjectHash, candidate.hash),
                  eq(calendarConnections.providerSubjectKeyVersion, candidate.keyVersion)
                )
              )
            )
          )
        )
        .limit(2);
      if (connections.length > 1) {
        throw new CalendarIntegrationConflictError("Duplicate provider identities require repair.");
      }
      return connections[0] ?? null;
    },

    async confirmConnection(
      ownerIdValue: string,
      input: ConfirmCalendarConnectionInput
    ): Promise<{ connection: CalendarConnection; replayed: boolean }> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const id = z.uuid().parse(input.id);
      const subjectHash = digestSchema.parse(input.providerSubjectHash);
      const subjectKeyVersion = keyVersionSchema.parse(input.providerSubjectKeyVersion);
      const subjectCandidates = normalizeProviderIdentityHashes(input.providerSubjectCandidates);
      if (
        !subjectCandidates.some(
          (candidate) =>
            candidate.hash === subjectHash && candidate.keyVersion === subjectKeyVersion
        )
      ) {
        throw new RangeError("The active provider identity must be included in its candidates.");
      }
      const accountLabel = z.string().trim().min(1).max(320).parse(input.accountLabel);
      const grantedScopes = normalizeScopes(input.grantedScopes);
      const secret = secretEnvelopeSchema.parse(input.secret);
      const now = z.date().parse(input.now ?? new Date());
      const reconnectConnectionId = input.reconnectConnectionId
        ? z.uuid().parse(input.reconnectConnectionId)
        : null;

      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [deletionFence] = await transaction
          .select({ ownerId: calendarAccountDeletionFences.ownerId })
          .from(calendarAccountDeletionFences)
          .where(
            and(
              eq(calendarAccountDeletionFences.ownerId, ownerId),
              gt(calendarAccountDeletionFences.claimExpiresAt, now)
            )
          )
          .limit(1);
        if (deletionFence) throw new CalendarIntegrationConflictError();
        for (const candidateHash of subjectCandidates.map(({ hash }) => hash).sort()) {
          await transaction.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${candidateHash}::text, 17))`
          );
        }
        const [activeQuarantine] = await transaction
          .select({ expiresAt: calendarProviderSubjectQuarantines.expiresAt })
          .from(calendarProviderSubjectQuarantines)
          .where(
            and(
              eq(calendarProviderSubjectQuarantines.provider, input.provider),
              or(
                ...subjectCandidates.map((candidate) =>
                  and(
                    eq(calendarProviderSubjectQuarantines.providerSubjectHash, candidate.hash),
                    eq(
                      calendarProviderSubjectQuarantines.providerSubjectKeyVersion,
                      candidate.keyVersion
                    )
                  )
                )
              ),
              gt(calendarProviderSubjectQuarantines.expiresAt, now)
            )
          )
          .limit(1);
        if (activeQuarantine) throw new CalendarProviderSubjectQuarantinedError();
        await transaction.execute(initializeCalendarProjectionEpochStatement(ownerId, now));
        const matchingSubjects = await transaction
          .select()
          .from(calendarConnections)
          .where(
            and(
              eq(calendarConnections.provider, input.provider),
              or(
                ...subjectCandidates.map((candidate) =>
                  and(
                    eq(calendarConnections.providerSubjectHash, candidate.hash),
                    eq(calendarConnections.providerSubjectKeyVersion, candidate.keyVersion)
                  )
                )
              )
            )
          )
          .for("update")
          .limit(2);
        if (matchingSubjects.length > 1) {
          throw new CalendarIntegrationConflictError(
            "Duplicate provider identities require repair."
          );
        }
        const bySubject = matchingSubjects[0];

        const resetSelectedCalendarsAfterGrant = async (connectionId: string) => {
          const pendingCalendars = await transaction
            .select({
              ownerId: calendarConnectionCalendars.ownerId,
              connectionId: calendarConnectionCalendars.connectionId,
              externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
              cohortId: calendarConnectionCalendars.pendingCohortId
            })
            .from(calendarConnectionCalendars)
            .where(
              and(
                eq(calendarConnectionCalendars.ownerId, ownerId),
                eq(calendarConnectionCalendars.connectionId, connectionId),
                eq(calendarConnectionCalendars.selected, true),
                isNotNull(calendarConnectionCalendars.pendingCohortId)
              )
            );
          await deleteCalendarPendingCohorts(
            transaction,
            pendingCalendars.map((calendar) => ({ ...calendar, cohortId: calendar.cohortId! }))
          );
          const selectedCalendars = await transaction
            .update(calendarConnectionCalendars)
            .set({
              syncToken: null,
              queryFingerprint: null,
              pendingCohortId: null,
              syncClaimToken: null,
              syncClaimExpiresAt: null,
              retryCount: 0,
              nextSyncAt: now,
              status: "syncing",
              statusReason: "reconnected",
              updatedAt: now
            })
            .where(
              and(
                eq(calendarConnectionCalendars.ownerId, ownerId),
                eq(calendarConnectionCalendars.connectionId, connectionId),
                eq(calendarConnectionCalendars.selected, true)
              )
            )
            .returning({
              externalCalendarHash: calendarConnectionCalendars.externalCalendarHash
            });
          if (selectedCalendars.length > 0) {
            await transaction
              .update(calendarEventObservations)
              .set({ stale: true, updatedAt: now })
              .where(
                and(
                  eq(calendarEventObservations.ownerId, ownerId),
                  eq(calendarEventObservations.connectionId, connectionId)
                )
              );
          }
          return selectedCalendars.length;
        };

        if (reconnectConnectionId) {
          if (
            !bySubject ||
            bySubject.ownerId !== ownerId ||
            bySubject.id !== reconnectConnectionId
          ) {
            throw new CalendarIntegrationConflictError(
              "The provider account did not match the connection being reconnected."
            );
          }
          const selectedCalendarCount =
            await resetSelectedCalendarsAfterGrant(reconnectConnectionId);
          const [connection] = await transaction
            .update(calendarConnections)
            .set({
              providerSubjectHash: subjectHash,
              providerSubjectKeyVersion: subjectKeyVersion,
              accountLabel,
              grantedScopes,
              secretCiphertext: secret.ciphertext,
              secretNonce: secret.nonce,
              secretAuthTag: secret.authTag,
              secretKeyVersion: secret.keyVersion,
              status: selectedCalendarCount > 0 ? "syncing" : "healthy",
              statusReason: selectedCalendarCount > 0 ? "reconnected" : null,
              lastDiscoveredAt: null,
              lastConfirmedAt: now,
              updatedAt: now
            })
            .where(
              and(
                eq(calendarConnections.ownerId, ownerId),
                eq(calendarConnections.id, reconnectConnectionId),
                eq(calendarConnections.providerSubjectHash, bySubject.providerSubjectHash),
                eq(
                  calendarConnections.providerSubjectKeyVersion,
                  bySubject.providerSubjectKeyVersion
                )
              )
            )
            .returning();
          if (!connection) throw new CalendarIntegrationConflictError();
          return { connection, replayed: false };
        }

        if (bySubject) {
          if (bySubject.ownerId !== ownerId) {
            throw new CalendarConnectionOwnershipConflictError();
          }
          const selectedCalendarCount = await resetSelectedCalendarsAfterGrant(bySubject.id);
          const [connection] = await transaction
            .update(calendarConnections)
            .set({
              providerSubjectHash: subjectHash,
              providerSubjectKeyVersion: subjectKeyVersion,
              accountLabel,
              grantedScopes,
              secretCiphertext: secret.ciphertext,
              secretNonce: secret.nonce,
              secretAuthTag: secret.authTag,
              secretKeyVersion: secret.keyVersion,
              status: selectedCalendarCount > 0 ? "syncing" : "healthy",
              statusReason: selectedCalendarCount > 0 ? "reconnected" : null,
              lastDiscoveredAt: null,
              lastConfirmedAt: now,
              updatedAt: now
            })
            .where(
              and(
                eq(calendarConnections.ownerId, ownerId),
                eq(calendarConnections.id, bySubject.id),
                eq(calendarConnections.providerSubjectHash, bySubject.providerSubjectHash),
                eq(
                  calendarConnections.providerSubjectKeyVersion,
                  bySubject.providerSubjectKeyVersion
                )
              )
            )
            .returning();
          if (!connection) throw new CalendarIntegrationConflictError();
          return { connection, replayed: true };
        }

        const [ownerConnectionCount] = await transaction
          .select({ count: sql<number>`count(*)::integer` })
          .from(calendarConnections)
          .where(eq(calendarConnections.ownerId, ownerId));
        if ((ownerConnectionCount?.count ?? 0) >= CALENDAR_CONNECTION_LIMIT) {
          throw new CalendarConnectionLimitError();
        }

        const [connection] = await transaction
          .insert(calendarConnections)
          .values({
            id,
            ownerId,
            provider: input.provider,
            providerSubjectHash: subjectHash,
            providerSubjectKeyVersion: subjectKeyVersion,
            accountLabel,
            grantedScopes,
            secretCiphertext: secret.ciphertext,
            secretNonce: secret.nonce,
            secretAuthTag: secret.authTag,
            secretKeyVersion: secret.keyVersion,
            status: "healthy",
            connectedAt: now,
            lastConfirmedAt: now,
            createdAt: now,
            updatedAt: now
          })
          .returning();
        if (!connection) throw new CalendarIntegrationConflictError();
        return { connection, replayed: false };
      });
    },

    async markConnectionHealth(
      ownerId: string,
      connectionId: string,
      input: {
        status: CalendarConnectionStatus;
        reason?: string | null;
        lastConfirmedAt?: Date | null;
        now?: Date;
      }
    ): Promise<CalendarConnection | null> {
      const [connection] = await database
        .update(calendarConnections)
        .set({
          status: input.status,
          statusReason: input.reason ? reasonSchema.parse(input.reason) : null,
          ...(input.lastConfirmedAt === undefined
            ? {}
            : { lastConfirmedAt: input.lastConfirmedAt }),
          updatedAt: input.now ?? new Date()
        })
        .where(
          and(
            eq(calendarConnections.ownerId, z.uuid().parse(ownerId)),
            eq(calendarConnections.id, z.uuid().parse(connectionId))
          )
        )
        .returning();
      return connection ?? null;
    },

    async listCalendars(
      ownerId: string,
      connectionId: string
    ): Promise<CalendarConnectionCalendar[]> {
      return database
        .select()
        .from(calendarConnectionCalendars)
        .where(
          and(
            eq(calendarConnectionCalendars.ownerId, z.uuid().parse(ownerId)),
            eq(calendarConnectionCalendars.connectionId, z.uuid().parse(connectionId))
          )
        )
        .orderBy(
          desc(calendarConnectionCalendars.primary),
          asc(calendarConnectionCalendars.label),
          asc(calendarConnectionCalendars.externalCalendarHash)
        );
    },

    async replaceCalendars(
      ownerIdValue: string,
      connectionIdValue: string,
      entries: readonly CalendarAccessInput[],
      nowValue = new Date()
    ): Promise<CalendarAccessReplacement> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const now = z.date().parse(nowValue);
      if (entries.length > 1_000) throw new RangeError("Too many calendars were returned.");
      const normalized = entries.map(normalizeCalendarAccess);
      const hashes = normalized.map(({ externalCalendarHash }) => externalCalendarHash);
      if (new Set(hashes).size !== hashes.length) {
        throw new CalendarIntegrationConflictError("The provider returned duplicate calendars.");
      }

      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${connectionId}::text, 18))`
        );
        const [connection] = await transaction
          .select({ id: calendarConnections.id })
          .from(calendarConnections)
          .where(
            and(eq(calendarConnections.ownerId, ownerId), eq(calendarConnections.id, connectionId))
          )
          .for("update")
          .limit(1);
        if (!connection) throw new CalendarIntegrationConflictError();

        const existing = await transaction
          .select()
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId)
            )
          );
        const existingByHash = new Map(existing.map((row) => [row.externalCalendarHash, row]));
        const incomingByHash = new Map(
          normalized.map((entry) => [entry.externalCalendarHash, entry])
        );
        const accessLostCalendars = existing.filter((calendar) => {
          const incoming = incomingByHash.get(calendar.externalCalendarHash);
          return calendar.selected && incoming?.accessRole === "freeBusyReader";
        });
        const accessLostHashes = new Set(
          accessLostCalendars.map(({ externalCalendarHash }) => externalCalendarHash)
        );
        const recoveredAccessHashes = new Set(
          normalized
            .filter((entry) => {
              const previous = existingByHash.get(entry.externalCalendarHash);
              return (
                previous?.statusReason === "access_lost" &&
                previous.accessRole === "freeBusyReader" &&
                entry.accessRole !== "freeBusyReader"
              );
            })
            .map(({ externalCalendarHash }) => externalCalendarHash)
        );
        const initialDiscovery = existing.length === 0;
        const [ownerSelection] = await transaction
          .select({ count: sql<number>`count(*)::integer` })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.selected, true)
            )
          );
        let plannedSelectedCount =
          (ownerSelection?.count ?? 0) - existing.filter(({ selected }) => selected).length;

        const replacementRows: (typeof calendarConnectionCalendars.$inferInsert)[] = [];
        for (const entry of normalized) {
          const previous = existingByHash.get(entry.externalCalendarHash);
          let selected = previous
            ? previous.selected && entry.accessRole !== "freeBusyReader"
            : false;
          if (
            !selected &&
            recoveredAccessHashes.has(entry.externalCalendarHash) &&
            plannedSelectedCount < CALENDAR_SELECTION_LIMIT
          ) {
            selected = true;
          }
          if (selected) {
            plannedSelectedCount += 1;
          } else if (
            !previous &&
            initialDiscovery &&
            entry.primary &&
            entry.accessRole !== "freeBusyReader" &&
            plannedSelectedCount < CALENDAR_SELECTION_LIMIT
          ) {
            selected = true;
            plannedSelectedCount += 1;
          }
          replacementRows.push({
            ownerId,
            connectionId,
            ...entry,
            selected,
            status: selected ? "syncing" : "healthy",
            statusReason: selected ? "initial_sync" : null,
            nextSyncAt: selected ? now : null,
            createdAt: previous?.createdAt ?? now,
            updatedAt: now
          });
        }
        if (replacementRows.length > 0) {
          const accessLost = sql`${calendarConnectionCalendars.selected} and excluded.access_role = 'freeBusyReader'`;
          const accessRestored = sql`
            ${calendarConnectionCalendars.statusReason} = 'access_lost'
            and ${calendarConnectionCalendars.accessRole} = 'freeBusyReader'
            and excluded.access_role <> 'freeBusyReader'
            and excluded.selected
          `;
          await transaction
            .insert(calendarConnectionCalendars)
            .values(replacementRows)
            .onConflictDoUpdate({
              target: [
                calendarConnectionCalendars.ownerId,
                calendarConnectionCalendars.connectionId,
                calendarConnectionCalendars.externalCalendarHash
              ],
              set: {
                externalCalendarId: sql`excluded.external_calendar_id`,
                label: sql`excluded.label`,
                providerColor: sql`excluded.provider_color`,
                timezone: sql`excluded.timezone`,
                accessRole: sql`excluded.access_role`,
                primary: sql`excluded.primary`,
                selected: sql`excluded.selected`,
                status: sql`case
                  when ${accessLost} then 'unavailable'
                  when ${accessRestored} then 'syncing'
                  else ${calendarConnectionCalendars.status}
                end`,
                statusReason: sql`case
                  when ${accessLost} then 'access_lost'
                  when ${accessRestored} then 'access_restored'
                  else ${calendarConnectionCalendars.statusReason}
                end`,
                syncToken: sql`case when ${accessLost} or ${accessRestored} then null else ${calendarConnectionCalendars.syncToken} end`,
                queryFingerprint: sql`case when ${accessLost} or ${accessRestored} then null else ${calendarConnectionCalendars.queryFingerprint} end`,
                activeCohortId: sql`case when ${accessLost} or ${accessRestored} then null else ${calendarConnectionCalendars.activeCohortId} end`,
                pendingCohortId: sql`case when ${accessLost} or ${accessRestored} then null else ${calendarConnectionCalendars.pendingCohortId} end`,
                syncClaimToken: sql`case when ${accessLost} or ${accessRestored} then null else ${calendarConnectionCalendars.syncClaimToken} end`,
                syncClaimExpiresAt: sql`case when ${accessLost} or ${accessRestored} then null else ${calendarConnectionCalendars.syncClaimExpiresAt} end`,
                retryCount: sql`case when ${accessLost} or ${accessRestored} then 0 else ${calendarConnectionCalendars.retryCount} end`,
                nextSyncAt: sql`case
                  when ${accessLost} then null
                  when ${accessRestored} then ${now}
                  else ${calendarConnectionCalendars.nextSyncAt}
                end`,
                updatedAt: now
              }
            });
        }

        const removalWhere = and(
          eq(calendarConnectionCalendars.ownerId, ownerId),
          eq(calendarConnectionCalendars.connectionId, connectionId),
          hashes.length === 0
            ? undefined
            : notInArray(calendarConnectionCalendars.externalCalendarHash, hashes)
        );
        const removedCalendars = await transaction
          .select()
          .from(calendarConnectionCalendars)
          .where(removalWhere)
          .orderBy(asc(calendarConnectionCalendars.externalCalendarHash));
        const cleanupCalendars = [...removedCalendars, ...accessLostCalendars].sort((left, right) =>
          left.externalCalendarHash.localeCompare(right.externalCalendarHash)
        );
        const cleanupHashes = cleanupCalendars.map(
          ({ externalCalendarHash }) => externalCalendarHash
        );
        const removedChannels =
          cleanupHashes.length === 0
            ? []
            : await transaction
                .select()
                .from(calendarWatchChannels)
                .where(
                  and(
                    eq(calendarWatchChannels.ownerId, ownerId),
                    eq(calendarWatchChannels.connectionId, connectionId),
                    inArray(calendarWatchChannels.externalCalendarHash, cleanupHashes)
                  )
                )
                .orderBy(
                  asc(calendarWatchChannels.externalCalendarHash),
                  asc(calendarWatchChannels.id)
                );
        if (accessLostHashes.size > 0) {
          const hashesWithLostAccess = [...accessLostHashes];
          await transaction
            .delete(calendarWatchChannels)
            .where(
              and(
                eq(calendarWatchChannels.ownerId, ownerId),
                eq(calendarWatchChannels.connectionId, connectionId),
                inArray(calendarWatchChannels.externalCalendarHash, hashesWithLostAccess)
              )
            );
          await transaction
            .delete(calendarEventObservations)
            .where(
              and(
                eq(calendarEventObservations.ownerId, ownerId),
                eq(calendarEventObservations.connectionId, connectionId),
                inArray(calendarEventObservations.externalCalendarHash, hashesWithLostAccess)
              )
            );
        }
        await transaction.delete(calendarConnectionCalendars).where(removalWhere);
        const removed = cleanupCalendars.map((calendar) => ({
          calendar,
          channels: removedChannels.filter(
            ({ externalCalendarHash }) => externalCalendarHash === calendar.externalCalendarHash
          )
        }));
        if (cleanupCalendars.some(({ selected }) => selected)) {
          await transaction.execute(deleteOrphanCalendarEventsStatement(ownerId));
          await transaction.execute(bumpCalendarProjectionEpochStatement(ownerId, now));
        }
        const calendars = await transaction
          .select()
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId)
            )
          )
          .orderBy(
            desc(calendarConnectionCalendars.primary),
            asc(calendarConnectionCalendars.label),
            asc(calendarConnectionCalendars.externalCalendarHash)
          );
        const aggregate = aggregateSelectedCalendarHealth(
          calendars.filter(({ selected }) => selected)
        );
        await transaction
          .update(calendarConnections)
          .set({ ...aggregate, updatedAt: now })
          .where(
            and(eq(calendarConnections.ownerId, ownerId), eq(calendarConnections.id, connectionId))
          );
        return { calendars, removed };
      });
    },

    async setCalendarSelected(
      ownerIdValue: string,
      connectionIdValue: string,
      externalCalendarId: string,
      selected: boolean,
      nowValue = new Date()
    ): Promise<CalendarConnectionCalendar | null> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const externalCalendarHash = calendarExternalIdHash("calendar", externalCalendarId);
      const now = z.date().parse(nowValue);
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [current] = await transaction
          .select()
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash)
            )
          )
          .for("update")
          .limit(1);
        if (!current || (selected && current.accessRole === "freeBusyReader")) return null;
        if (current.selected === selected) return current;
        if (selected) {
          const [selection] = await transaction
            .select({ count: sql<number>`count(*)::integer` })
            .from(calendarConnectionCalendars)
            .where(
              and(
                eq(calendarConnectionCalendars.ownerId, ownerId),
                eq(calendarConnectionCalendars.selected, true)
              )
            );
          if ((selection?.count ?? 0) >= CALENDAR_SELECTION_LIMIT) {
            throw new CalendarSelectionLimitError();
          }
        }
        const [calendar] = await transaction
          .update(calendarConnectionCalendars)
          .set({
            selected,
            status: selected ? "syncing" : "healthy",
            statusReason: null,
            syncToken: selected ? undefined : null,
            queryFingerprint: selected ? undefined : null,
            activeCohortId: selected ? undefined : null,
            pendingCohortId: selected ? undefined : null,
            syncClaimToken: null,
            syncClaimExpiresAt: null,
            retryCount: 0,
            nextSyncAt: selected ? now : null,
            updatedAt: now
          })
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash),
              selected ? ne(calendarConnectionCalendars.accessRole, "freeBusyReader") : undefined
            )
          )
          .returning();
        if (!calendar) return null;
        if (!selected) {
          await transaction
            .delete(calendarWatchChannels)
            .where(
              and(
                eq(calendarWatchChannels.ownerId, ownerId),
                eq(calendarWatchChannels.connectionId, connectionId),
                eq(calendarWatchChannels.externalCalendarHash, externalCalendarHash)
              )
            );
          await transaction
            .delete(calendarEventObservations)
            .where(
              and(
                eq(calendarEventObservations.ownerId, ownerId),
                eq(calendarEventObservations.connectionId, connectionId),
                eq(calendarEventObservations.externalCalendarHash, externalCalendarHash)
              )
            );
          await transaction.execute(bumpCalendarProjectionEpochStatement(ownerId, now));
          await transaction.execute(deleteOrphanCalendarEventsStatement(ownerId));
        }
        const selectedCalendars = await transaction
          .select({
            externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
            status: calendarConnectionCalendars.status,
            statusReason: calendarConnectionCalendars.statusReason,
            lastConfirmedAt: calendarConnectionCalendars.lastConfirmedAt
          })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.selected, true)
            )
          );
        const aggregate = aggregateSelectedCalendarHealth(selectedCalendars);
        await transaction
          .update(calendarConnections)
          .set({ ...aggregate, updatedAt: now })
          .where(
            and(eq(calendarConnections.ownerId, ownerId), eq(calendarConnections.id, connectionId))
          );
        return calendar;
      });
    },

    async setCalendarSelectedByHash(
      ownerIdValue: string,
      connectionIdValue: string,
      externalCalendarHashValue: string,
      selected: boolean,
      nowValue = new Date()
    ): Promise<CalendarConnectionCalendar | null> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const externalCalendarHash = digestSchema.parse(externalCalendarHashValue);
      const now = z.date().parse(nowValue);
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [current] = await transaction
          .select()
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash)
            )
          )
          .for("update")
          .limit(1);
        if (!current || (selected && current.accessRole === "freeBusyReader")) return null;
        if (current.selected === selected) return current;
        if (selected) {
          const [selection] = await transaction
            .select({ count: sql<number>`count(*)::integer` })
            .from(calendarConnectionCalendars)
            .where(
              and(
                eq(calendarConnectionCalendars.ownerId, ownerId),
                eq(calendarConnectionCalendars.selected, true)
              )
            );
          if ((selection?.count ?? 0) >= CALENDAR_SELECTION_LIMIT) {
            throw new CalendarSelectionLimitError();
          }
        }
        const [calendar] = await transaction
          .update(calendarConnectionCalendars)
          .set({
            selected,
            status: selected ? "syncing" : "healthy",
            statusReason: null,
            syncToken: selected ? undefined : null,
            queryFingerprint: selected ? undefined : null,
            activeCohortId: selected ? undefined : null,
            pendingCohortId: selected ? undefined : null,
            syncClaimToken: null,
            syncClaimExpiresAt: null,
            retryCount: 0,
            nextSyncAt: selected ? now : null,
            updatedAt: now
          })
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash),
              selected ? ne(calendarConnectionCalendars.accessRole, "freeBusyReader") : undefined
            )
          )
          .returning();
        if (!calendar) return null;
        if (!selected) {
          await transaction
            .delete(calendarWatchChannels)
            .where(
              and(
                eq(calendarWatchChannels.ownerId, ownerId),
                eq(calendarWatchChannels.connectionId, connectionId),
                eq(calendarWatchChannels.externalCalendarHash, externalCalendarHash)
              )
            );
          await transaction
            .delete(calendarEventObservations)
            .where(
              and(
                eq(calendarEventObservations.ownerId, ownerId),
                eq(calendarEventObservations.connectionId, connectionId),
                eq(calendarEventObservations.externalCalendarHash, externalCalendarHash)
              )
            );
          await transaction.execute(bumpCalendarProjectionEpochStatement(ownerId, now));
          await transaction.execute(deleteOrphanCalendarEventsStatement(ownerId));
        }
        const selectedCalendars = await transaction
          .select({
            externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
            status: calendarConnectionCalendars.status,
            statusReason: calendarConnectionCalendars.statusReason,
            lastConfirmedAt: calendarConnectionCalendars.lastConfirmedAt
          })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.selected, true)
            )
          );
        const aggregate = aggregateSelectedCalendarHealth(selectedCalendars);
        await transaction
          .update(calendarConnections)
          .set({ ...aggregate, updatedAt: now })
          .where(
            and(eq(calendarConnections.ownerId, ownerId), eq(calendarConnections.id, connectionId))
          );
        return calendar;
      });
    },

    async setCalendarPreferencesByHash(
      ownerIdValue: string,
      connectionIdValue: string,
      externalCalendarHashValue: string,
      input: { displayLabel: string | null; displayColor: string | null; now?: Date }
    ): Promise<CalendarConnectionCalendar | null> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const externalCalendarHash = digestSchema.parse(externalCalendarHashValue);
      const displayLabel = input.displayLabel
        ? z.string().trim().min(1).max(500).parse(input.displayLabel)
        : null;
      const displayColor = input.displayColor
        ? z
            .string()
            .regex(/^#[0-9A-F]{6}$/)
            .parse(input.displayColor)
        : null;
      const now = z.date().parse(input.now ?? new Date());
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [current] = await transaction
          .select()
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash)
            )
          )
          .for("update")
          .limit(1);
        if (!current) return null;
        if (current.displayLabel === displayLabel && current.displayColor === displayColor) {
          return current;
        }
        const [calendar] = await transaction
          .update(calendarConnectionCalendars)
          .set({ displayLabel, displayColor, updatedAt: now })
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash)
            )
          )
          .returning();
        if (!calendar) return null;
        await transaction.execute(bumpCalendarProjectionEpochStatement(ownerId, now));
        return calendar;
      });
    },

    async createOAuthTransaction(
      ownerIdValue: string,
      input: CreateCalendarOAuthTransactionInput
    ): Promise<CalendarOAuthTransaction> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const now = z.date().parse(input.now ?? new Date());
      const expiresAt = z.date().parse(input.expiresAt);
      if (expiresAt <= now || expiresAt.getTime() - now.getTime() > 15 * 60_000) {
        throw new RangeError("A calendar OAuth transaction must expire within 15 minutes.");
      }
      const payload = secretEnvelopeSchema.parse(input.payload);
      const sessionIdKeyVersion = keyVersionSchema.parse(input.sessionIdKeyVersion);
      const expectedConnectionId = input.expectedConnectionId
        ? z.uuid().parse(input.expectedConnectionId)
        : null;
      const expectedSubjectHash = input.expectedSubjectHash
        ? digestSchema.parse(input.expectedSubjectHash)
        : null;
      const expectedSubjectKeyVersion = input.expectedSubjectKeyVersion
        ? keyVersionSchema.parse(input.expectedSubjectKeyVersion)
        : null;
      if (
        (input.mode === "connect" &&
          (expectedConnectionId || expectedSubjectHash || expectedSubjectKeyVersion)) ||
        (input.mode === "reconnect" &&
          (!expectedConnectionId || !expectedSubjectHash || !expectedSubjectKeyVersion))
      ) {
        throw new RangeError("The calendar OAuth transaction mode is inconsistent.");
      }
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [deletionFence] = await transaction
          .select({ ownerId: calendarAccountDeletionFences.ownerId })
          .from(calendarAccountDeletionFences)
          .where(
            and(
              eq(calendarAccountDeletionFences.ownerId, ownerId),
              gt(calendarAccountDeletionFences.claimExpiresAt, now)
            )
          )
          .limit(1);
        if (deletionFence) throw new CalendarIntegrationConflictError();
        if (expectedConnectionId) {
          const [connection] = await transaction
            .select({
              id: calendarConnections.id,
              providerSubjectHash: calendarConnections.providerSubjectHash,
              providerSubjectKeyVersion: calendarConnections.providerSubjectKeyVersion
            })
            .from(calendarConnections)
            .where(
              and(
                eq(calendarConnections.ownerId, ownerId),
                eq(calendarConnections.id, expectedConnectionId)
              )
            )
            .limit(1);
          if (
            !connection ||
            connection.providerSubjectHash !== expectedSubjectHash ||
            connection.providerSubjectKeyVersion !== expectedSubjectKeyVersion
          ) {
            throw new CalendarIntegrationConflictError();
          }
        }
        const [created] = await transaction
          .insert(calendarOAuthTransactions)
          .values({
            id: z.uuid().parse(input.id),
            ownerId,
            provider: input.provider,
            stateHash: digestSchema.parse(input.stateHash),
            sessionIdHash: digestSchema.parse(input.sessionIdHash),
            sessionIdKeyVersion,
            mode: input.mode,
            expectedConnectionId,
            expectedSubjectHash,
            expectedSubjectKeyVersion,
            payloadCiphertext: payload.ciphertext,
            payloadNonce: payload.nonce,
            payloadAuthTag: payload.authTag,
            payloadKeyVersion: payload.keyVersion,
            expiresAt,
            createdAt: now,
            updatedAt: now
          })
          .returning();
        if (!created) throw new CalendarIntegrationConflictError();
        return created;
      });
    },

    async consumeOAuthTransaction(input: {
      stateHash: string;
      ownerId: string;
      sessionIdentities: readonly CalendarProviderIdentityHash[];
      now?: Date;
    }): Promise<CalendarOAuthTransaction | null> {
      const now = z.date().parse(input.now ?? new Date());
      const sessionIdentities = normalizeProviderIdentityHashes(input.sessionIdentities);
      const [transaction] = await database
        .update(calendarOAuthTransactions)
        .set({ consumedAt: now, updatedAt: now })
        .where(
          and(
            eq(calendarOAuthTransactions.stateHash, digestSchema.parse(input.stateHash)),
            eq(calendarOAuthTransactions.ownerId, z.uuid().parse(input.ownerId)),
            or(
              ...sessionIdentities.map((identity) =>
                and(
                  eq(calendarOAuthTransactions.sessionIdHash, identity.hash),
                  eq(calendarOAuthTransactions.sessionIdKeyVersion, identity.keyVersion)
                )
              )
            ),
            isNull(calendarOAuthTransactions.consumedAt),
            gt(calendarOAuthTransactions.expiresAt, now)
          )
        )
        .returning();
      return transaction ?? null;
    },

    async completeOAuthTransaction(
      ownerIdValue: string,
      transactionIdValue: string,
      input: CompleteCalendarOAuthTransactionInput
    ): Promise<CalendarOAuthTransaction> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const transactionId = z.uuid().parse(transactionIdValue);
      const resultingConnectionId = input.resultingConnectionId
        ? z.uuid().parse(input.resultingConnectionId)
        : null;
      const successful = input.outcome === "connected" || input.outcome === "already_connected";
      if (successful !== (resultingConnectionId !== null)) {
        throw new RangeError("The calendar OAuth result is inconsistent.");
      }
      if (resultingConnectionId && !(await ownedConnection(ownerId, resultingConnectionId))) {
        throw new CalendarIntegrationConflictError();
      }
      const now = z.date().parse(input.now ?? new Date());
      return database.transaction(async (transaction) => {
        const [existing] = await transaction
          .select()
          .from(calendarOAuthTransactions)
          .where(
            and(
              eq(calendarOAuthTransactions.ownerId, ownerId),
              eq(calendarOAuthTransactions.id, transactionId)
            )
          )
          .for("update")
          .limit(1);
        if (!existing?.consumedAt) throw new CalendarIntegrationConflictError();
        if (existing.outcome) {
          if (
            existing.outcome !== input.outcome ||
            existing.resultingConnectionId !== resultingConnectionId
          ) {
            throw new CalendarIntegrationConflictError();
          }
          return existing;
        }
        const [completed] = await transaction
          .update(calendarOAuthTransactions)
          .set({ outcome: input.outcome, resultingConnectionId, updatedAt: now })
          .where(
            and(
              eq(calendarOAuthTransactions.ownerId, ownerId),
              eq(calendarOAuthTransactions.id, transactionId),
              isNull(calendarOAuthTransactions.outcome)
            )
          )
          .returning();
        if (!completed) throw new CalendarIntegrationConflictError();
        return completed;
      });
    },

    async getOAuthTransactionResult(input: {
      stateHash: string;
      ownerId: string;
      sessionIdentities: readonly CalendarProviderIdentityHash[];
    }): Promise<CalendarOAuthTransaction | null> {
      const sessionIdentities = normalizeProviderIdentityHashes(input.sessionIdentities);
      const [transaction] = await database
        .select()
        .from(calendarOAuthTransactions)
        .where(
          and(
            eq(calendarOAuthTransactions.stateHash, digestSchema.parse(input.stateHash)),
            eq(calendarOAuthTransactions.ownerId, z.uuid().parse(input.ownerId)),
            or(
              ...sessionIdentities.map((identity) =>
                and(
                  eq(calendarOAuthTransactions.sessionIdHash, identity.hash),
                  eq(calendarOAuthTransactions.sessionIdKeyVersion, identity.keyVersion)
                )
              )
            ),
            or(
              eq(calendarOAuthTransactions.outcome, "connected"),
              eq(calendarOAuthTransactions.outcome, "already_connected"),
              eq(calendarOAuthTransactions.outcome, "wrong_account"),
              eq(calendarOAuthTransactions.outcome, "cancelled"),
              eq(calendarOAuthTransactions.outcome, "error")
            )
          )
        )
        .limit(1);
      return transaction ?? null;
    },

    async claimDueCalendars(
      input: {
        now?: Date;
        limit?: number;
        leaseMilliseconds?: number;
      } = {}
    ): Promise<CalendarSyncClaim[]> {
      const now = z.date().parse(input.now ?? new Date());
      const limit = z
        .number()
        .int()
        .min(1)
        .max(100)
        .parse(input.limit ?? 20);
      const leaseMilliseconds = z
        .number()
        .int()
        .min(10_000)
        .max(10 * 60_000)
        .parse(input.leaseMilliseconds ?? 60_000);
      return database.transaction(async (transaction) => {
        const rankedDueCalendars = transaction
          .select({
            ownerId: calendarConnectionCalendars.ownerId,
            connectionId: calendarConnectionCalendars.connectionId,
            externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
            nextSyncAt: calendarConnectionCalendars.nextSyncAt,
            ownerRank: sql<number>`row_number() over (
              partition by ${calendarConnectionCalendars.ownerId}
              order by ${calendarConnectionCalendars.nextSyncAt} asc nulls first,
                       ${calendarConnectionCalendars.connectionId},
                       ${calendarConnectionCalendars.externalCalendarHash}
            )`.as("owner_rank")
          })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.selected, true),
              ne(calendarConnectionCalendars.status, "needs_reconnect"),
              sql`not exists (
                select 1 from ${calendarAccountDeletionFences} deletion_fence
                 where deletion_fence.owner_id = ${calendarConnectionCalendars.ownerId}
                   and deletion_fence.claim_expires_at > ${now}
              )`,
              sql`exists (
                select 1 from ${calendarConnections} connection
                 where connection.owner_id = ${calendarConnectionCalendars.ownerId}
                   and connection.id = ${calendarConnectionCalendars.connectionId}
                   and connection.status <> 'needs_reconnect'
                   and not exists (
                     select 1 from ${calendarProviderSubjectQuarantines} quarantine
                      where quarantine.provider = connection.provider
                        and quarantine.provider_subject_hash = connection.provider_subject_hash
                        and quarantine.provider_subject_key_version = connection.provider_subject_key_version
                        and quarantine.expires_at > ${now}
                   )
              )`,
              isNotNull(calendarConnectionCalendars.nextSyncAt),
              lte(calendarConnectionCalendars.nextSyncAt, now),
              or(
                isNull(calendarConnectionCalendars.syncClaimExpiresAt),
                lte(calendarConnectionCalendars.syncClaimExpiresAt, now)
              )
            )
          )
          .as("ranked_due_calendars");
        const candidates = await transaction
          .select()
          .from(rankedDueCalendars)
          .orderBy(
            asc(rankedDueCalendars.ownerRank),
            sql`${rankedDueCalendars.nextSyncAt} asc nulls first`,
            asc(rankedDueCalendars.ownerId),
            asc(rankedDueCalendars.connectionId),
            asc(rankedDueCalendars.externalCalendarHash)
          )
          .limit(Math.min(limit * 4, 400));

        const claimed: CalendarSyncClaim[] = [];
        for (const candidate of candidates) {
          if (claimed.length >= limit) break;
          const [current] = await transaction
            .select()
            .from(calendarConnectionCalendars)
            .where(
              and(
                eq(calendarConnectionCalendars.ownerId, candidate.ownerId),
                eq(calendarConnectionCalendars.connectionId, candidate.connectionId),
                eq(
                  calendarConnectionCalendars.externalCalendarHash,
                  candidate.externalCalendarHash
                ),
                eq(calendarConnectionCalendars.selected, true),
                ne(calendarConnectionCalendars.status, "needs_reconnect"),
                sql`not exists (
                  select 1 from ${calendarAccountDeletionFences} deletion_fence
                   where deletion_fence.owner_id = ${calendarConnectionCalendars.ownerId}
                     and deletion_fence.claim_expires_at > ${now}
                )`,
                sql`exists (
                  select 1 from ${calendarConnections} connection
                   where connection.owner_id = ${calendarConnectionCalendars.ownerId}
                     and connection.id = ${calendarConnectionCalendars.connectionId}
                     and connection.status <> 'needs_reconnect'
                     and not exists (
                       select 1 from ${calendarProviderSubjectQuarantines} quarantine
                        where quarantine.provider = connection.provider
                          and quarantine.provider_subject_hash = connection.provider_subject_hash
                          and quarantine.provider_subject_key_version = connection.provider_subject_key_version
                          and quarantine.expires_at > ${now}
                     )
                )`,
                isNotNull(calendarConnectionCalendars.nextSyncAt),
                lte(calendarConnectionCalendars.nextSyncAt, now),
                or(
                  isNull(calendarConnectionCalendars.syncClaimExpiresAt),
                  lte(calendarConnectionCalendars.syncClaimExpiresAt, now)
                )
              )
            )
            .for("update", { skipLocked: true })
            .limit(1);
          if (!current) continue;
          const claimToken = randomUUID();
          if (current.pendingCohortId) {
            await deleteCalendarPendingCohorts(transaction, [
              {
                ownerId: current.ownerId,
                connectionId: current.connectionId,
                externalCalendarHash: current.externalCalendarHash,
                cohortId: current.pendingCohortId
              }
            ]);
          }
          const [row] = await transaction
            .update(calendarConnectionCalendars)
            .set({
              pendingCohortId: null,
              syncClaimToken: claimToken,
              syncClaimExpiresAt: new Date(now.getTime() + leaseMilliseconds),
              status: "syncing",
              updatedAt: now
            })
            .where(
              and(
                eq(calendarConnectionCalendars.ownerId, current.ownerId),
                eq(calendarConnectionCalendars.connectionId, current.connectionId),
                eq(calendarConnectionCalendars.externalCalendarHash, current.externalCalendarHash)
              )
            )
            .returning();
          if (row) claimed.push({ ...row, claimToken });
        }
        return claimed;
      });
    },

    async beginSyncCohort(
      ownerIdValue: string,
      connectionIdValue: string,
      externalCalendarId: string,
      input: {
        cohortId: string;
        queryFingerprint: string;
        claimToken: string;
        full: boolean;
        now?: Date;
      }
    ): Promise<CalendarConnectionCalendar> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const externalCalendarHash = calendarExternalIdHash("calendar", externalCalendarId);
      const cohortId = z.uuid().parse(input.cohortId);
      const claimToken = z.uuid().parse(input.claimToken);
      const now = z.date().parse(input.now ?? new Date());
      const result = await database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [current] = await transaction
          .select()
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash),
              eq(calendarConnectionCalendars.selected, true),
              eq(calendarConnectionCalendars.syncClaimToken, claimToken),
              gt(calendarConnectionCalendars.syncClaimExpiresAt, now),
              or(
                isNull(calendarConnectionCalendars.pendingCohortId),
                eq(calendarConnectionCalendars.pendingCohortId, cohortId)
              )
            )
          )
          .for("update")
          .limit(1);
        if (!current) throw new CalendarIntegrationConflictError();
        const counts = await calendarStorageCounts(
          transaction,
          ownerId,
          connectionId,
          externalCalendarHash
        );
        let clonedObservations = 0;
        if (!input.full && current.activeCohortId && current.activeCohortId !== cohortId) {
          const [[active], [pending]] = await Promise.all([
            transaction
              .select({ value: count() })
              .from(calendarEventObservations)
              .where(
                and(
                  eq(calendarEventObservations.ownerId, ownerId),
                  eq(calendarEventObservations.connectionId, connectionId),
                  eq(calendarEventObservations.externalCalendarHash, externalCalendarHash),
                  eq(calendarEventObservations.cohortId, current.activeCohortId)
                )
              ),
            transaction
              .select({ value: count() })
              .from(calendarEventObservations)
              .where(
                and(
                  eq(calendarEventObservations.ownerId, ownerId),
                  eq(calendarEventObservations.connectionId, connectionId),
                  eq(calendarEventObservations.externalCalendarHash, externalCalendarHash),
                  eq(calendarEventObservations.cohortId, cohortId)
                )
              )
          ]);
          clonedObservations = Math.max(0, (active?.value ?? 0) - (pending?.value ?? 0));
        }
        if (
          exceedsCalendarStorageLimit(
            counts,
            { events: 0, observations: clonedObservations },
            storageLimits
          )
        ) {
          await parkCalendarAtStorageLimit(transaction, {
            ownerId,
            connectionId,
            externalCalendarHash,
            pendingCohortId: current.pendingCohortId,
            now
          });
          return null;
        }
        const [calendar] = await transaction
          .update(calendarConnectionCalendars)
          .set({
            pendingCohortId: cohortId,
            queryFingerprint: digestSchema.parse(input.queryFingerprint),
            ...(input.full ? { syncToken: null } : {}),
            status: "syncing",
            statusReason: null,
            updatedAt: now
          })
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash)
            )
          )
          .returning();
        if (!calendar) throw new CalendarIntegrationConflictError();

        if (input.full && current.activeCohortId) {
          await transaction
            .update(calendarEventObservations)
            .set({ stale: true, updatedAt: now })
            .where(
              and(
                eq(calendarEventObservations.ownerId, ownerId),
                eq(calendarEventObservations.connectionId, connectionId),
                eq(calendarEventObservations.externalCalendarHash, externalCalendarHash),
                eq(calendarEventObservations.cohortId, current.activeCohortId)
              )
            );
        }
        if (!input.full && current.activeCohortId && current.activeCohortId !== cohortId) {
          await transaction.execute(sql`
            insert into calendar_event_observations (
              owner_id, event_id, connection_id, external_calendar_hash, cohort_id,
              title, visibility, availability, interval_kind, starts_at, ends_at, start_date,
              end_date_exclusive, source_timezone, external_url, status, stale,
              provider_etag, provider_updated_at, last_confirmed_at,
              tombstone_expires_at, created_at, updated_at
            )
            select
              owner_id, event_id, connection_id, external_calendar_hash, ${cohortId},
              title, visibility, availability, interval_kind, starts_at, ends_at, start_date,
              end_date_exclusive, source_timezone, external_url, status, false,
              provider_etag, provider_updated_at, ${now},
              tombstone_expires_at, ${now}, ${now}
              from calendar_event_observations
             where owner_id = ${ownerId}
               and connection_id = ${connectionId}
               and external_calendar_hash = ${externalCalendarHash}
               and cohort_id = ${current.activeCohortId}
            on conflict (owner_id, event_id, connection_id, cohort_id) do nothing
          `);
        }
        return calendar;
      });
      if (!result) throw new CalendarStorageLimitError();
      return result;
    },

    async upsertObservationPage(
      ownerIdValue: string,
      connectionIdValue: string,
      externalCalendarId: string,
      cohortIdValue: string,
      observations: readonly CalendarObservationInput[],
      claimTokenValue: string,
      nowValue = new Date()
    ): Promise<number> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const cohortId = z.uuid().parse(cohortIdValue);
      const claimToken = z.uuid().parse(claimTokenValue);
      const externalCalendarHash = calendarExternalIdHash("calendar", externalCalendarId);
      const now = z.date().parse(nowValue);
      if (observations.length > 2_500) throw new RangeError("A calendar page is too large.");
      const page = observations.map((rawObservation) => {
        const observation = normalizeObservation(rawObservation);
        const externalEventHash = calendarExternalIdHash("event", observation.externalEventId);
        const instanceHash = calendarExternalIdHash("instance", observation.instanceKey);
        return { observation, externalEventHash, instanceHash };
      });
      const pageIdentities = page.map(
        ({ externalEventHash, instanceHash }) => `${externalEventHash}\0${instanceHash}`
      );
      if (new Set(pageIdentities).size !== pageIdentities.length) {
        throw new CalendarIntegrationConflictError(
          "A calendar page contained duplicate event identities."
        );
      }

      const result = await database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [calendar] = await transaction
          .select({ pendingCohortId: calendarConnectionCalendars.pendingCohortId })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash),
              eq(calendarConnectionCalendars.selected, true),
              eq(calendarConnectionCalendars.pendingCohortId, cohortId),
              eq(calendarConnectionCalendars.syncClaimToken, claimToken),
              gt(calendarConnectionCalendars.syncClaimExpiresAt, now)
            )
          )
          .for("update")
          .limit(1);
        if (!calendar) {
          throw new CalendarIntegrationConflictError();
        }
        if (page.length === 0) return 0;

        const requestedByHash = new Map(
          page.map((item) => [`${item.externalEventHash}\0${item.instanceHash}`, item])
        );
        const possibleEvents = await transaction
          .select()
          .from(calendarEvents)
          .where(
            and(
              eq(calendarEvents.ownerId, ownerId),
              eq(calendarEvents.provider, "google"),
              eq(calendarEvents.externalCalendarHash, externalCalendarHash),
              inArray(calendarEvents.externalEventHash, [
                ...new Set(page.map(({ externalEventHash }) => externalEventHash))
              ]),
              inArray(calendarEvents.instanceHash, [
                ...new Set(page.map(({ instanceHash }) => instanceHash))
              ])
            )
          );
        const existingEvents = possibleEvents.filter((event) =>
          requestedByHash.has(`${event.externalEventHash}\0${event.instanceHash}`)
        );
        for (const event of existingEvents) {
          const item = requestedByHash.get(`${event.externalEventHash}\0${event.instanceHash}`)!;
          if (
            event.externalCalendarId !== externalCalendarId ||
            event.externalEventId !== item.observation.externalEventId ||
            event.instanceKey !== item.observation.instanceKey
          ) {
            throw new CalendarIntegrationConflictError("A calendar identity collision occurred.");
          }
        }
        const existingObservations =
          existingEvents.length === 0
            ? []
            : await transaction
                .select({ eventId: calendarEventObservations.eventId })
                .from(calendarEventObservations)
                .where(
                  and(
                    eq(calendarEventObservations.ownerId, ownerId),
                    eq(calendarEventObservations.connectionId, connectionId),
                    eq(calendarEventObservations.cohortId, cohortId),
                    inArray(
                      calendarEventObservations.eventId,
                      existingEvents.map(({ id }) => id)
                    )
                  )
                );
        const counts = await calendarStorageCounts(
          transaction,
          ownerId,
          connectionId,
          externalCalendarHash
        );
        if (
          exceedsCalendarStorageLimit(
            counts,
            {
              events: page.length - existingEvents.length,
              observations: page.length - existingObservations.length
            },
            storageLimits
          )
        ) {
          await parkCalendarAtStorageLimit(transaction, {
            ownerId,
            connectionId,
            externalCalendarHash,
            pendingCohortId: cohortId,
            now
          });
          return null;
        }

        const events = await transaction
          .insert(calendarEvents)
          .values(
            page.map(({ observation, externalEventHash, instanceHash }) => ({
              ownerId,
              provider: "google" as const,
              externalCalendarId,
              externalCalendarHash,
              externalEventId: observation.externalEventId,
              externalEventHash,
              instanceKey: observation.instanceKey,
              instanceHash,
              recurrenceSeriesId: observation.recurrenceSeriesId,
              originalStart: observation.originalStart,
              createdAt: now,
              updatedAt: now
            }))
          )
          .onConflictDoUpdate({
            target: [
              calendarEvents.ownerId,
              calendarEvents.provider,
              calendarEvents.externalCalendarHash,
              calendarEvents.externalEventHash,
              calendarEvents.instanceHash
            ],
            set: {
              recurrenceSeriesId: sql`excluded.recurrence_series_id`,
              originalStart: sql`excluded.original_start`,
              updatedAt: now
            }
          })
          .returning();
        const eventsByIdentity = new Map(
          events.map((event) => [`${event.externalEventHash}\0${event.instanceHash}`, event])
        );
        const observationRows = page.map(({ observation, externalEventHash, instanceHash }) => {
          const event = eventsByIdentity.get(`${externalEventHash}\0${instanceHash}`);
          if (
            !event ||
            event.externalCalendarId !== externalCalendarId ||
            event.externalEventId !== observation.externalEventId ||
            event.instanceKey !== observation.instanceKey
          ) {
            throw new CalendarIntegrationConflictError("A calendar identity collision occurred.");
          }
          return {
            ownerId,
            eventId: event.id,
            connectionId,
            externalCalendarHash,
            cohortId,
            title: observation.title,
            visibility: observation.visibility,
            availability: observation.availability ?? "busy",
            intervalKind: observation.interval?.kind ?? null,
            startsAt: observation.interval?.kind === "timed" ? observation.interval.startsAt : null,
            endsAt: observation.interval?.kind === "timed" ? observation.interval.endsAt : null,
            startDate:
              observation.interval?.kind === "all_day" ? observation.interval.startDate : null,
            endDateExclusive:
              observation.interval?.kind === "all_day"
                ? observation.interval.endDateExclusive
                : null,
            sourceTimezone:
              observation.interval?.kind === "timed"
                ? (observation.interval.sourceTimezone ?? null)
                : null,
            externalUrl: observation.externalUrl,
            status: observation.status,
            stale: observation.stale,
            providerEtag: observation.providerEtag,
            providerUpdatedAt: observation.providerUpdatedAt,
            lastConfirmedAt: observation.lastConfirmedAt,
            tombstoneExpiresAt: observation.tombstoneExpiresAt,
            createdAt: now,
            updatedAt: now
          };
        });
        await transaction
          .insert(calendarEventObservations)
          .values(observationRows)
          .onConflictDoUpdate({
            target: [
              calendarEventObservations.ownerId,
              calendarEventObservations.eventId,
              calendarEventObservations.connectionId,
              calendarEventObservations.cohortId
            ],
            set: {
              title: sql`excluded.title`,
              visibility: sql`excluded.visibility`,
              availability: sql`excluded.availability`,
              intervalKind: sql`excluded.interval_kind`,
              startsAt: sql`excluded.starts_at`,
              endsAt: sql`excluded.ends_at`,
              startDate: sql`excluded.start_date`,
              endDateExclusive: sql`excluded.end_date_exclusive`,
              sourceTimezone: sql`excluded.source_timezone`,
              externalUrl: sql`excluded.external_url`,
              status: sql`excluded.status`,
              stale: sql`excluded.stale`,
              providerEtag: sql`excluded.provider_etag`,
              providerUpdatedAt: sql`excluded.provider_updated_at`,
              lastConfirmedAt: sql`excluded.last_confirmed_at`,
              tombstoneExpiresAt: sql`excluded.tombstone_expires_at`,
              updatedAt: now
            }
          });
        return observationRows.length;
      });
      if (result === null) throw new CalendarStorageLimitError();
      return result;
    },

    async deleteObservationPage(
      ownerIdValue: string,
      connectionIdValue: string,
      externalCalendarIdValue: string,
      cohortIdValue: string,
      keys: readonly CalendarObservationKey[],
      claimTokenValue: string,
      nowValue = new Date()
    ): Promise<number> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const externalCalendarId = z.string().min(1).max(2_048).parse(externalCalendarIdValue);
      const externalCalendarHash = calendarExternalIdHash("calendar", externalCalendarId);
      const cohortId = z.uuid().parse(cohortIdValue);
      const claimToken = z.uuid().parse(claimTokenValue);
      const now = z.date().parse(nowValue);
      if (keys.length > 2_500) throw new RangeError("A calendar deletion page is too large.");
      const normalized = keys.map((key) => {
        const externalEventId = z.string().min(1).max(2_048).parse(key.externalEventId);
        const instanceKey = z.string().min(1).max(1_024).parse(key.instanceKey);
        return {
          externalEventId,
          instanceKey,
          externalEventHash: calendarExternalIdHash("event", externalEventId),
          instanceHash: calendarExternalIdHash("instance", instanceKey)
        };
      });
      const identities = normalized.map(
        ({ externalEventId, instanceKey }) => `${externalEventId}\0${instanceKey}`
      );
      if (new Set(identities).size !== identities.length) {
        throw new CalendarIntegrationConflictError(
          "A calendar deletion page contained duplicate identities."
        );
      }

      return database.transaction(async (transaction) => {
        const [calendar] = await transaction
          .select({ pendingCohortId: calendarConnectionCalendars.pendingCohortId })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash),
              eq(calendarConnectionCalendars.selected, true),
              eq(calendarConnectionCalendars.pendingCohortId, cohortId),
              eq(calendarConnectionCalendars.syncClaimToken, claimToken),
              gt(calendarConnectionCalendars.syncClaimExpiresAt, now)
            )
          )
          .for("update")
          .limit(1);
        if (!calendar) {
          throw new CalendarIntegrationConflictError();
        }

        if (normalized.length === 0) return 0;
        const requestedByHash = new Map(
          normalized.map((key) => [`${key.externalEventHash}\0${key.instanceHash}`, key])
        );
        const possibleEvents = await transaction
          .select()
          .from(calendarEvents)
          .where(
            and(
              eq(calendarEvents.ownerId, ownerId),
              eq(calendarEvents.provider, "google"),
              eq(calendarEvents.externalCalendarHash, externalCalendarHash),
              inArray(calendarEvents.externalEventHash, [
                ...new Set(normalized.map(({ externalEventHash }) => externalEventHash))
              ]),
              inArray(calendarEvents.instanceHash, [
                ...new Set(normalized.map(({ instanceHash }) => instanceHash))
              ])
            )
          );
        const events = possibleEvents.filter((event) =>
          requestedByHash.has(`${event.externalEventHash}\0${event.instanceHash}`)
        );
        for (const event of events) {
          const key = requestedByHash.get(`${event.externalEventHash}\0${event.instanceHash}`)!;
          if (
            event.externalCalendarId !== externalCalendarId ||
            event.externalEventId !== key.externalEventId ||
            event.instanceKey !== key.instanceKey
          ) {
            throw new CalendarIntegrationConflictError("A calendar identity collision occurred.");
          }
        }
        if (events.length === 0) return 0;
        const removed = await transaction
          .delete(calendarEventObservations)
          .where(
            and(
              eq(calendarEventObservations.ownerId, ownerId),
              eq(calendarEventObservations.connectionId, connectionId),
              eq(calendarEventObservations.cohortId, cohortId),
              inArray(
                calendarEventObservations.eventId,
                events.map(({ id }) => id)
              )
            )
          )
          .returning({ eventId: calendarEventObservations.eventId });
        await deleteOrphanCalendarEventIds(
          transaction,
          ownerId,
          removed.map(({ eventId }) => eventId)
        );
        return removed.length;
      });
    },

    async completeSyncCohort(
      ownerIdValue: string,
      connectionIdValue: string,
      externalCalendarId: string,
      input: {
        cohortId: string;
        syncToken: string;
        claimToken: string;
        lastConfirmedAt?: Date;
        nextSyncAt?: Date;
        now?: Date;
      }
    ): Promise<CalendarConnectionCalendar> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const externalCalendarHash = calendarExternalIdHash("calendar", externalCalendarId);
      const cohortId = z.uuid().parse(input.cohortId);
      const claimToken = z.uuid().parse(input.claimToken);
      const operationAt = z.date().parse(input.now ?? new Date());
      const confirmedAt = z.date().parse(input.lastConfirmedAt ?? operationAt);
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [calendar] = await transaction
          .update(calendarConnectionCalendars)
          .set({
            activeCohortId: cohortId,
            pendingCohortId: null,
            syncToken: z.string().min(1).max(16_384).parse(input.syncToken),
            syncClaimToken: null,
            syncClaimExpiresAt: null,
            retryCount: 0,
            nextSyncAt: input.nextSyncAt ?? new Date(confirmedAt.getTime() + 15 * 60_000),
            lastConfirmedAt: confirmedAt,
            status: "healthy",
            statusReason: null,
            updatedAt: confirmedAt
          })
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash),
              eq(calendarConnectionCalendars.pendingCohortId, cohortId),
              eq(calendarConnectionCalendars.syncClaimToken, claimToken),
              gt(calendarConnectionCalendars.syncClaimExpiresAt, operationAt)
            )
          )
          .returning();
        if (!calendar) throw new CalendarIntegrationConflictError();
        await transaction
          .delete(calendarEventObservations)
          .where(
            and(
              eq(calendarEventObservations.ownerId, ownerId),
              eq(calendarEventObservations.connectionId, connectionId),
              eq(calendarEventObservations.externalCalendarHash, externalCalendarHash),
              ne(calendarEventObservations.cohortId, cohortId)
            )
          );
        await deleteOrphanCalendarEventSources(transaction, [{ ownerId, externalCalendarHash }]);
        const selectedCalendars = await transaction
          .select({
            externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
            status: calendarConnectionCalendars.status,
            statusReason: calendarConnectionCalendars.statusReason,
            lastConfirmedAt: calendarConnectionCalendars.lastConfirmedAt
          })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.selected, true)
            )
          );
        const aggregate = aggregateSelectedCalendarHealth(selectedCalendars);
        await transaction
          .update(calendarConnections)
          .set({
            ...aggregate,
            lastConfirmedAt: confirmedAt,
            updatedAt: confirmedAt
          })
          .where(
            and(eq(calendarConnections.ownerId, ownerId), eq(calendarConnections.id, connectionId))
          );
        return calendar;
      });
    },

    async resetIncrementalSync(
      ownerIdValue: string,
      connectionIdValue: string,
      externalCalendarId: string,
      input: {
        cohortId: string;
        queryFingerprint: string;
        claimToken: string;
        reason: string;
        now?: Date;
      }
    ): Promise<CalendarConnectionCalendar> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const externalCalendarHash = calendarExternalIdHash("calendar", externalCalendarId);
      const now = z.date().parse(input.now ?? new Date());
      const reason = reasonSchema.parse(input.reason);
      const nextCohortId = z.uuid().parse(input.cohortId);
      const claimToken = z.uuid().parse(input.claimToken);
      const queryFingerprint = digestSchema.parse(input.queryFingerprint);
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [current] = await transaction
          .select({ pendingCohortId: calendarConnectionCalendars.pendingCohortId })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash),
              eq(calendarConnectionCalendars.selected, true),
              eq(calendarConnectionCalendars.syncClaimToken, claimToken),
              gt(calendarConnectionCalendars.syncClaimExpiresAt, now)
            )
          )
          .for("update")
          .limit(1);
        if (!current) throw new CalendarIntegrationConflictError();
        if (current.pendingCohortId && current.pendingCohortId !== nextCohortId) {
          await deleteCalendarPendingCohorts(transaction, [
            {
              ownerId,
              connectionId,
              externalCalendarHash,
              cohortId: current.pendingCohortId
            }
          ]);
        }
        const [calendar] = await transaction
          .update(calendarConnectionCalendars)
          .set({
            syncToken: null,
            pendingCohortId: nextCohortId,
            queryFingerprint,
            status: "stale",
            statusReason: reason,
            nextSyncAt: now,
            updatedAt: now
          })
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash),
              eq(calendarConnectionCalendars.selected, true),
              eq(calendarConnectionCalendars.syncClaimToken, claimToken),
              gt(calendarConnectionCalendars.syncClaimExpiresAt, now)
            )
          )
          .returning();
        if (!calendar) throw new CalendarIntegrationConflictError();
        await transaction
          .update(calendarEventObservations)
          .set({ stale: true, updatedAt: now })
          .where(
            and(
              eq(calendarEventObservations.ownerId, ownerId),
              eq(calendarEventObservations.connectionId, connectionId),
              eq(calendarEventObservations.externalCalendarHash, externalCalendarHash)
            )
          );
        const selectedCalendars = await transaction
          .select({
            externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
            status: calendarConnectionCalendars.status,
            statusReason: calendarConnectionCalendars.statusReason,
            lastConfirmedAt: calendarConnectionCalendars.lastConfirmedAt
          })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.selected, true)
            )
          );
        const aggregate = aggregateSelectedCalendarHealth(selectedCalendars);
        await transaction
          .update(calendarConnections)
          .set({ ...aggregate, updatedAt: now })
          .where(
            and(eq(calendarConnections.ownerId, ownerId), eq(calendarConnections.id, connectionId))
          );
        return calendar;
      });
    },

    async markCalendarDue(
      ownerId: string,
      connectionId: string,
      externalCalendarHash: string,
      nowValue = new Date()
    ): Promise<boolean> {
      const now = z.date().parse(nowValue);
      const updated = await database
        .update(calendarConnectionCalendars)
        .set({ nextSyncAt: now, updatedAt: now })
        .where(
          and(
            eq(calendarConnectionCalendars.ownerId, z.uuid().parse(ownerId)),
            eq(calendarConnectionCalendars.connectionId, z.uuid().parse(connectionId)),
            eq(
              calendarConnectionCalendars.externalCalendarHash,
              digestSchema.parse(externalCalendarHash)
            ),
            eq(calendarConnectionCalendars.selected, true),
            or(
              isNull(calendarConnectionCalendars.syncClaimExpiresAt),
              lte(calendarConnectionCalendars.syncClaimExpiresAt, now)
            ),
            or(
              eq(calendarConnectionCalendars.status, "healthy"),
              and(
                eq(calendarConnectionCalendars.status, "syncing"),
                eq(calendarConnectionCalendars.statusReason, "initial_sync"),
                isNull(calendarConnectionCalendars.syncToken),
                isNull(calendarConnectionCalendars.queryFingerprint),
                isNull(calendarConnectionCalendars.activeCohortId),
                isNull(calendarConnectionCalendars.pendingCohortId),
                isNull(calendarConnectionCalendars.syncClaimToken),
                isNull(calendarConnectionCalendars.syncClaimExpiresAt),
                eq(calendarConnectionCalendars.retryCount, 0),
                isNotNull(calendarConnectionCalendars.nextSyncAt),
                isNull(calendarConnectionCalendars.lastConfirmedAt)
              )
            )
          )
        )
        .returning({ connectionId: calendarConnectionCalendars.connectionId });
      return updated.length > 0;
    },

    async retryConnectionSync(
      ownerIdValue: string,
      connectionIdValue: string,
      nowValue = new Date()
    ): Promise<number> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const now = z.date().parse(nowValue);
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const retryableCalendars = await transaction
          .select({
            ownerId: calendarConnectionCalendars.ownerId,
            connectionId: calendarConnectionCalendars.connectionId,
            externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
            cohortId: calendarConnectionCalendars.pendingCohortId
          })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.selected, true),
              or(
                isNull(calendarConnectionCalendars.syncClaimExpiresAt),
                lte(calendarConnectionCalendars.syncClaimExpiresAt, now)
              )
            )
          )
          .for("update");
        await deleteCalendarPendingCohorts(
          transaction,
          retryableCalendars
            .filter(
              (calendar): calendar is typeof calendar & { cohortId: string } =>
                calendar.cohortId !== null
            )
            .map((calendar) => ({ ...calendar, cohortId: calendar.cohortId }))
        );
        const calendars = await transaction
          .update(calendarConnectionCalendars)
          .set({
            status: "syncing",
            statusReason: "manual_retry",
            pendingCohortId: null,
            syncClaimToken: null,
            syncClaimExpiresAt: null,
            retryCount: 0,
            nextSyncAt: now,
            updatedAt: now
          })
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.selected, true),
              or(
                isNull(calendarConnectionCalendars.syncClaimExpiresAt),
                lte(calendarConnectionCalendars.syncClaimExpiresAt, now)
              )
            )
          )
          .returning({ externalCalendarHash: calendarConnectionCalendars.externalCalendarHash });
        if (calendars.length === 0) return 0;
        const selectedCalendars = await transaction
          .select({
            externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
            status: calendarConnectionCalendars.status,
            statusReason: calendarConnectionCalendars.statusReason,
            lastConfirmedAt: calendarConnectionCalendars.lastConfirmedAt
          })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.selected, true)
            )
          );
        const aggregate = aggregateSelectedCalendarHealth(selectedCalendars);
        await transaction
          .update(calendarConnections)
          .set({ ...aggregate, updatedAt: now })
          .where(
            and(eq(calendarConnections.ownerId, ownerId), eq(calendarConnections.id, connectionId))
          );
        return calendars.length;
      });
    },

    async markCalendarSyncFailure(
      ownerIdValue: string,
      connectionIdValue: string,
      externalCalendarHashValue: string,
      input: {
        claimToken: string;
        status: "stale" | "needs_reconnect" | "unavailable";
        reason: string;
        nextSyncAt?: Date;
        now?: Date;
      }
    ): Promise<CalendarConnectionCalendar> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const externalCalendarHash = digestSchema.parse(externalCalendarHashValue);
      const claimToken = z.uuid().parse(input.claimToken);
      const status = z.enum(["stale", "needs_reconnect", "unavailable"]).parse(input.status);
      const reason = reasonSchema.parse(input.reason);
      const now = z.date().parse(input.now ?? new Date());
      const requestedNextSyncAt = input.nextSyncAt ? z.date().parse(input.nextSyncAt) : null;
      if (status === "stale" && !requestedNextSyncAt) {
        throw new RangeError("A retryable calendar failure requires a next sync time.");
      }
      const nextSyncAt = requestedNextSyncAt
        ? new Date(
            Math.min(
              Math.max(requestedNextSyncAt.getTime(), now.getTime() + 5_000),
              now.getTime() + 24 * 60 * 60_000
            )
          )
        : null;

      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [current] = await transaction
          .select()
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash),
              eq(calendarConnectionCalendars.selected, true),
              eq(calendarConnectionCalendars.syncClaimToken, claimToken),
              gt(calendarConnectionCalendars.syncClaimExpiresAt, now)
            )
          )
          .for("update")
          .limit(1);
        if (!current) throw new CalendarIntegrationConflictError();
        if (current.pendingCohortId) {
          await deleteCalendarPendingCohorts(transaction, [
            {
              ownerId,
              connectionId,
              externalCalendarHash,
              cohortId: current.pendingCohortId
            }
          ]);
        }
        const [calendar] = await transaction
          .update(calendarConnectionCalendars)
          .set({
            pendingCohortId: null,
            ...(reason === "read_only" ? { syncToken: null, queryFingerprint: null } : {}),
            syncClaimToken: null,
            syncClaimExpiresAt: null,
            retryCount:
              reason === "read_only" ? 0 : sql`${calendarConnectionCalendars.retryCount} + 1`,
            nextSyncAt: status === "needs_reconnect" ? null : nextSyncAt,
            status,
            statusReason: reason,
            updatedAt: now
          })
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.externalCalendarHash, externalCalendarHash),
              eq(calendarConnectionCalendars.selected, true),
              eq(calendarConnectionCalendars.syncClaimToken, claimToken),
              gt(calendarConnectionCalendars.syncClaimExpiresAt, now)
            )
          )
          .returning();
        if (!calendar) throw new CalendarIntegrationConflictError();

        if (calendar.activeCohortId) {
          await transaction
            .update(calendarEventObservations)
            .set({ stale: true, updatedAt: now })
            .where(
              and(
                eq(calendarEventObservations.ownerId, ownerId),
                eq(calendarEventObservations.connectionId, connectionId),
                eq(calendarEventObservations.externalCalendarHash, externalCalendarHash),
                eq(calendarEventObservations.cohortId, calendar.activeCohortId)
              )
            );
        }
        const selectedCalendars = await transaction
          .select({
            externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
            status: calendarConnectionCalendars.status,
            statusReason: calendarConnectionCalendars.statusReason,
            lastConfirmedAt: calendarConnectionCalendars.lastConfirmedAt
          })
          .from(calendarConnectionCalendars)
          .where(
            and(
              eq(calendarConnectionCalendars.ownerId, ownerId),
              eq(calendarConnectionCalendars.connectionId, connectionId),
              eq(calendarConnectionCalendars.selected, true)
            )
          );
        const aggregate = aggregateSelectedCalendarHealth(selectedCalendars);
        await transaction
          .update(calendarConnections)
          .set({ ...aggregate, updatedAt: now })
          .where(
            and(eq(calendarConnections.ownerId, ownerId), eq(calendarConnections.id, connectionId))
          );
        return calendar;
      });
    },

    async saveWatchChannel(
      ownerIdValue: string,
      connectionIdValue: string,
      input: SaveCalendarWatchChannelInput
    ): Promise<CalendarWatchChannel> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const now = z.date().parse(input.now ?? new Date());
      const values = {
        id: z.uuid().parse(input.id ?? randomUUID()),
        ownerId,
        connectionId,
        externalCalendarHash: calendarExternalIdHash("calendar", input.externalCalendarId),
        providerChannelId: z.string().min(16).max(256).parse(input.providerChannelId),
        providerResourceId: z.string().min(1).max(1_024).parse(input.providerResourceId),
        providerResourceUri: z.string().min(1).max(4_096).parse(input.providerResourceUri),
        channelTokenHash: digestSchema.parse(input.channelTokenHash),
        state: input.state ?? ("active" as const),
        renewalClaimToken: null,
        renewalClaimExpiresAt: null,
        renewalRetryAt: null,
        expiresAt: z.date().parse(input.expiresAt),
        createdAt: now,
        updatedAt: now
      };
      if (values.expiresAt <= now) throw new RangeError("The watch channel is already expired.");
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [connection] = await transaction
          .select({ id: calendarConnections.id })
          .from(calendarConnections)
          .where(
            and(
              eq(calendarConnections.ownerId, ownerId),
              eq(calendarConnections.id, connectionId),
              sql`not exists (
                select 1 from ${calendarAccountDeletionFences} deletion_fence
                 where deletion_fence.owner_id = ${calendarConnections.ownerId}
                   and deletion_fence.claim_expires_at > ${now}
              )`,
              sql`not exists (
                select 1 from ${calendarProviderSubjectQuarantines} quarantine
                 where quarantine.provider = ${calendarConnections.provider}
                   and quarantine.provider_subject_hash = ${calendarConnections.providerSubjectHash}
                   and quarantine.provider_subject_key_version = ${calendarConnections.providerSubjectKeyVersion}
                   and quarantine.expires_at > ${now}
              )`
            )
          )
          .limit(1);
        if (!connection) throw new CalendarIntegrationConflictError();
        const [channel] = await transaction
          .insert(calendarWatchChannels)
          .values(values)
          .onConflictDoUpdate({
            target: calendarWatchChannels.providerChannelId,
            set: {
              providerResourceId: values.providerResourceId,
              providerResourceUri: values.providerResourceUri,
              channelTokenHash: values.channelTokenHash,
              state: values.state,
              renewalClaimToken: null,
              renewalClaimExpiresAt: null,
              renewalRetryAt: null,
              expiresAt: values.expiresAt,
              updatedAt: now
            },
            setWhere: and(
              eq(calendarWatchChannels.ownerId, ownerId),
              eq(calendarWatchChannels.connectionId, connectionId),
              eq(calendarWatchChannels.externalCalendarHash, values.externalCalendarHash)
            )
          })
          .returning();
        if (!channel) throw new CalendarIntegrationConflictError();
        return channel;
      });
    },

    async getWatchChannelByProviderId(
      providerChannelId: string,
      nowValue = new Date()
    ): Promise<CalendarWatchChannel | null> {
      const now = z.date().parse(nowValue);
      const [channel] = await database
        .select()
        .from(calendarWatchChannels)
        .where(
          and(
            eq(
              calendarWatchChannels.providerChannelId,
              z.string().min(16).max(256).parse(providerChannelId)
            ),
            eq(calendarWatchChannels.state, "active"),
            gt(calendarWatchChannels.expiresAt, now)
          )
        )
        .limit(1);
      return channel ?? null;
    },

    async listWatchChannelsForConnection(
      ownerId: string,
      connectionId: string
    ): Promise<CalendarWatchChannel[]> {
      return database
        .select()
        .from(calendarWatchChannels)
        .where(
          and(
            eq(calendarWatchChannels.ownerId, z.uuid().parse(ownerId)),
            eq(calendarWatchChannels.connectionId, z.uuid().parse(connectionId))
          )
        )
        .orderBy(asc(calendarWatchChannels.expiresAt), asc(calendarWatchChannels.id));
    },

    async claimWatchChannelsDueForRenewal(input: {
      before: Date;
      limit?: number;
      now?: Date;
      leaseUntil: Date;
    }): Promise<CalendarWatchRenewalClaim[]> {
      const before = z.date().parse(input.before);
      const limit = z
        .number()
        .int()
        .min(1)
        .max(500)
        .parse(input.limit ?? 100);
      const now = z.date().parse(input.now ?? new Date());
      const leaseUntil = z.date().parse(input.leaseUntil);
      if (leaseUntil < new Date(now.getTime() + 10_000)) {
        throw new RangeError("A watch-renewal lease must last at least ten seconds.");
      }
      if (leaseUntil > new Date(now.getTime() + 10 * 60_000)) {
        throw new RangeError("A watch-renewal lease cannot exceed ten minutes.");
      }

      return database.transaction(async (transaction) => {
        const candidates = await transaction
          .select()
          .from(calendarWatchChannels)
          .where(
            and(
              lte(calendarWatchChannels.expiresAt, before),
              sql`not exists (
                select 1 from ${calendarAccountDeletionFences} deletion_fence
                 where deletion_fence.owner_id = ${calendarWatchChannels.ownerId}
                   and deletion_fence.claim_expires_at > ${now}
              )`,
              sql`exists (
                select 1 from ${calendarConnections} connection
                 where connection.owner_id = ${calendarWatchChannels.ownerId}
                   and connection.id = ${calendarWatchChannels.connectionId}
                   and connection.status <> 'needs_reconnect'
                   and not exists (
                     select 1 from ${calendarProviderSubjectQuarantines} quarantine
                      where quarantine.provider = connection.provider
                        and quarantine.provider_subject_hash = connection.provider_subject_hash
                        and quarantine.provider_subject_key_version = connection.provider_subject_key_version
                        and quarantine.expires_at > ${now}
                   )
              )`,
              or(
                and(
                  eq(calendarWatchChannels.state, "active"),
                  or(
                    isNull(calendarWatchChannels.renewalRetryAt),
                    lte(calendarWatchChannels.renewalRetryAt, now)
                  )
                ),
                and(
                  eq(calendarWatchChannels.state, "renewing"),
                  lte(calendarWatchChannels.renewalClaimExpiresAt, now)
                )
              )
            )
          )
          .orderBy(asc(calendarWatchChannels.expiresAt), asc(calendarWatchChannels.id))
          .limit(limit)
          .for("update", { skipLocked: true });

        const claims: CalendarWatchRenewalClaim[] = [];
        for (const candidate of candidates) {
          const claimToken = randomUUID();
          const [claimed] = await transaction
            .update(calendarWatchChannels)
            .set({
              state: "renewing",
              renewalClaimToken: claimToken,
              renewalClaimExpiresAt: leaseUntil,
              renewalRetryAt: null,
              updatedAt: now
            })
            .where(
              and(
                eq(calendarWatchChannels.ownerId, candidate.ownerId),
                eq(calendarWatchChannels.id, candidate.id),
                sql`not exists (
                  select 1 from ${calendarAccountDeletionFences} deletion_fence
                   where deletion_fence.owner_id = ${calendarWatchChannels.ownerId}
                     and deletion_fence.claim_expires_at > ${now}
                )`,
                sql`exists (
                  select 1 from ${calendarConnections} connection
                   where connection.owner_id = ${calendarWatchChannels.ownerId}
                     and connection.id = ${calendarWatchChannels.connectionId}
                     and connection.status <> 'needs_reconnect'
                     and not exists (
                       select 1 from ${calendarProviderSubjectQuarantines} quarantine
                        where quarantine.provider = connection.provider
                          and quarantine.provider_subject_hash = connection.provider_subject_hash
                          and quarantine.provider_subject_key_version = connection.provider_subject_key_version
                          and quarantine.expires_at > ${now}
                     )
                )`,
                or(
                  eq(calendarWatchChannels.state, "active"),
                  and(
                    eq(calendarWatchChannels.state, "renewing"),
                    lte(calendarWatchChannels.renewalClaimExpiresAt, now)
                  )
                )
              )
            )
            .returning();
          if (claimed?.renewalClaimToken && claimed.renewalClaimExpiresAt) {
            claims.push(claimed as CalendarWatchRenewalClaim);
          }
        }
        return claims;
      });
    },

    async releaseWatchChannelRenewal(
      ownerIdValue: string,
      providerChannelId: string,
      claimTokenValue: string,
      input: { retryAt: Date; now?: Date }
    ): Promise<boolean> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const claimToken = z.uuid().parse(claimTokenValue);
      const now = z.date().parse(input.now ?? new Date());
      const requestedRetryAt = z.date().parse(input.retryAt);
      const retryAt = new Date(
        Math.min(
          Math.max(requestedRetryAt.getTime(), now.getTime() + 5_000),
          now.getTime() + 24 * 60 * 60_000
        )
      );
      const released = await database
        .update(calendarWatchChannels)
        .set({
          state: "active",
          renewalClaimToken: null,
          renewalClaimExpiresAt: null,
          renewalRetryAt: retryAt,
          updatedAt: now
        })
        .where(
          and(
            eq(calendarWatchChannels.ownerId, ownerId),
            eq(
              calendarWatchChannels.providerChannelId,
              z.string().min(16).max(256).parse(providerChannelId)
            ),
            eq(calendarWatchChannels.state, "renewing"),
            eq(calendarWatchChannels.renewalClaimToken, claimToken)
          )
        )
        .returning({ id: calendarWatchChannels.id });
      return released.length > 0;
    },

    async removeClaimedWatchChannel(
      ownerIdValue: string,
      providerChannelId: string,
      claimTokenValue: string
    ): Promise<boolean> {
      const removed = await database
        .delete(calendarWatchChannels)
        .where(
          and(
            eq(calendarWatchChannels.ownerId, z.uuid().parse(ownerIdValue)),
            eq(
              calendarWatchChannels.providerChannelId,
              z.string().min(16).max(256).parse(providerChannelId)
            ),
            eq(calendarWatchChannels.state, "renewing"),
            eq(calendarWatchChannels.renewalClaimToken, z.uuid().parse(claimTokenValue))
          )
        )
        .returning({ id: calendarWatchChannels.id });
      return removed.length > 0;
    },

    async removeWatchChannel(ownerId: string, providerChannelId: string): Promise<boolean> {
      const removed = await database
        .delete(calendarWatchChannels)
        .where(
          and(
            eq(calendarWatchChannels.ownerId, z.uuid().parse(ownerId)),
            eq(
              calendarWatchChannels.providerChannelId,
              z.string().min(16).max(256).parse(providerChannelId)
            )
          )
        )
        .returning({ id: calendarWatchChannels.id });
      return removed.length > 0;
    },

    async prepareDisconnect(
      ownerId: string,
      connectionId: string
    ): Promise<{
      connection: CalendarConnection;
      channels: CalendarWatchChannel[];
    } | null> {
      const connection = await ownedConnection(ownerId, connectionId);
      if (!connection) return null;
      const channels = await database
        .select()
        .from(calendarWatchChannels)
        .where(
          and(
            eq(calendarWatchChannels.ownerId, connection.ownerId),
            eq(calendarWatchChannels.connectionId, connection.id)
          )
        );
      return { connection, channels };
    },

    async purgeConnection(
      ownerIdValue: string,
      connectionIdValue: string,
      nowValue = new Date()
    ): Promise<boolean> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const connectionId = z.uuid().parse(connectionIdValue);
      const now = z.date().parse(nowValue);
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [deletionFence] = await transaction
          .select({ ownerId: calendarAccountDeletionFences.ownerId })
          .from(calendarAccountDeletionFences)
          .where(
            and(
              eq(calendarAccountDeletionFences.ownerId, ownerId),
              gt(calendarAccountDeletionFences.claimExpiresAt, now)
            )
          )
          .limit(1);
        if (deletionFence) throw new CalendarIntegrationConflictError();
        const [connection] = await transaction
          .select({
            provider: calendarConnections.provider,
            providerSubjectHash: calendarConnections.providerSubjectHash,
            providerSubjectKeyVersion: calendarConnections.providerSubjectKeyVersion
          })
          .from(calendarConnections)
          .where(
            and(eq(calendarConnections.ownerId, ownerId), eq(calendarConnections.id, connectionId))
          )
          .for("update")
          .limit(1);
        if (!connection) return false;
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${connection.providerSubjectHash}::text, 17))`
        );
        const [activeQuarantine] = await transaction
          .select({ expiresAt: calendarProviderSubjectQuarantines.expiresAt })
          .from(calendarProviderSubjectQuarantines)
          .where(
            and(
              eq(calendarProviderSubjectQuarantines.provider, connection.provider),
              eq(
                calendarProviderSubjectQuarantines.providerSubjectHash,
                connection.providerSubjectHash
              ),
              eq(
                calendarProviderSubjectQuarantines.providerSubjectKeyVersion,
                connection.providerSubjectKeyVersion
              ),
              gt(calendarProviderSubjectQuarantines.expiresAt, now)
            )
          )
          .limit(1);
        if (!activeQuarantine) throw new CalendarIntegrationConflictError();
        const removed = await transaction
          .delete(calendarConnections)
          .where(
            and(
              eq(calendarConnections.ownerId, ownerId),
              eq(calendarConnections.id, connectionId),
              eq(calendarConnections.providerSubjectHash, connection.providerSubjectHash),
              eq(
                calendarConnections.providerSubjectKeyVersion,
                connection.providerSubjectKeyVersion
              )
            )
          )
          .returning({ id: calendarConnections.id });
        if (removed.length > 0) {
          await transaction.execute(bumpCalendarProjectionEpochStatement(ownerId, now));
        }
        await transaction.execute(deleteOrphanCalendarEventsStatement(ownerId));
        return removed.length > 0;
      });
    },

    async purgeOwner(
      ownerIdValue: string,
      input: { deletionClaimToken: string; now?: Date }
    ): Promise<number> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const deletionClaimToken = z.uuid().parse(input.deletionClaimToken);
      const now = z.date().parse(input.now ?? new Date());
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        const [deletionFence] = await transaction
          .select({ claimToken: calendarAccountDeletionFences.claimToken })
          .from(calendarAccountDeletionFences)
          .where(
            and(
              eq(calendarAccountDeletionFences.ownerId, ownerId),
              eq(calendarAccountDeletionFences.claimToken, deletionClaimToken),
              gt(calendarAccountDeletionFences.claimExpiresAt, now)
            )
          )
          .for("update")
          .limit(1);
        if (!deletionFence) throw new CalendarIntegrationConflictError();
        const connections = await transaction
          .select({
            provider: calendarConnections.provider,
            providerSubjectHash: calendarConnections.providerSubjectHash,
            providerSubjectKeyVersion: calendarConnections.providerSubjectKeyVersion
          })
          .from(calendarConnections)
          .where(eq(calendarConnections.ownerId, ownerId))
          .orderBy(asc(calendarConnections.providerSubjectHash))
          .for("update");
        for (const connection of connections) {
          await transaction.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${connection.providerSubjectHash}::text, 17))`
          );
        }
        if (connections.length > 0) {
          const activeQuarantines = await transaction
            .select({
              providerSubjectHash: calendarProviderSubjectQuarantines.providerSubjectHash,
              providerSubjectKeyVersion:
                calendarProviderSubjectQuarantines.providerSubjectKeyVersion
            })
            .from(calendarProviderSubjectQuarantines)
            .where(
              and(
                eq(calendarProviderSubjectQuarantines.provider, "google"),
                inArray(
                  calendarProviderSubjectQuarantines.providerSubjectHash,
                  connections.map(({ providerSubjectHash }) => providerSubjectHash)
                ),
                gt(calendarProviderSubjectQuarantines.expiresAt, now)
              )
            );
          const activeSubjectHashes = new Set(
            activeQuarantines.map(
              ({ providerSubjectHash, providerSubjectKeyVersion }) =>
                `${providerSubjectKeyVersion}:${providerSubjectHash}`
            )
          );
          if (
            connections.some(
              ({ providerSubjectHash, providerSubjectKeyVersion }) =>
                !activeSubjectHashes.has(`${providerSubjectKeyVersion}:${providerSubjectHash}`)
            )
          ) {
            throw new CalendarIntegrationConflictError();
          }
        }
        await transaction
          .delete(calendarOAuthTransactions)
          .where(eq(calendarOAuthTransactions.ownerId, ownerId));
        const removed = await transaction
          .delete(calendarConnections)
          .where(eq(calendarConnections.ownerId, ownerId))
          .returning({ id: calendarConnections.id });
        const removedEvents = await transaction
          .delete(calendarEvents)
          .where(eq(calendarEvents.ownerId, ownerId))
          .returning({ id: calendarEvents.id });
        if (removed.length > 0 || removedEvents.length > 0) {
          await transaction.execute(bumpCalendarProjectionEpochStatement(ownerId, now));
        }
        return removed.length;
      });
    },

    async getOperationalHealth(input: { now?: Date } = {}): Promise<CalendarOperationalHealth> {
      const now = z.date().parse(input.now ?? new Date());
      const [health] = await database
        .select({
          selectedSources: sql<number>`count(*)::integer`,
          dueSources: sql<number>`count(*) filter (
            where ${calendarConnectionCalendars.nextSyncAt} is not null
              and ${calendarConnectionCalendars.nextSyncAt} <= ${now}
              and (
                ${calendarConnectionCalendars.syncClaimExpiresAt} is null
                or ${calendarConnectionCalendars.syncClaimExpiresAt} <= ${now}
              )
              and ${calendarConnectionCalendars.status} <> 'needs_reconnect'
          )::integer`,
          oldestDueAgeSeconds: sql<number | null>`round(max(greatest(
            0,
            extract(epoch from (${now} - ${calendarConnectionCalendars.nextSyncAt}))
          )) filter (
            where ${calendarConnectionCalendars.nextSyncAt} is not null
              and ${calendarConnectionCalendars.nextSyncAt} <= ${now}
              and (
                ${calendarConnectionCalendars.syncClaimExpiresAt} is null
                or ${calendarConnectionCalendars.syncClaimExpiresAt} <= ${now}
              )
              and ${calendarConnectionCalendars.status} <> 'needs_reconnect'
          ))::integer`,
          unconfirmedSources: sql<number>`count(*) filter (
            where ${calendarConnectionCalendars.lastConfirmedAt} is null
          )::integer`,
          oldestUnconfirmedAgeSeconds: sql<number | null>`round(max(greatest(
            0,
            extract(epoch from (${now} - ${calendarConnectionCalendars.createdAt}))
          )) filter (
            where ${calendarConnectionCalendars.lastConfirmedAt} is null
          ))::integer`,
          p50FreshnessAgeSeconds: sql<number | null>`round(percentile_cont(0.50) within group (
            order by greatest(
              0,
              extract(epoch from (${now} - ${calendarConnectionCalendars.lastConfirmedAt}))
            )
          ) filter (
            where ${calendarConnectionCalendars.lastConfirmedAt} is not null
          ))::integer`,
          p95FreshnessAgeSeconds: sql<number | null>`round(percentile_cont(0.95) within group (
            order by greatest(
              0,
              extract(epoch from (${now} - ${calendarConnectionCalendars.lastConfirmedAt}))
            )
          ) filter (
            where ${calendarConnectionCalendars.lastConfirmedAt} is not null
          ))::integer`,
          openCircuits: sql<number>`count(*) filter (
            where ${calendarConnectionCalendars.status} = 'unavailable'
              and ${calendarConnectionCalendars.statusReason} = 'sync_failed'
              and ${calendarConnectionCalendars.retryCount} >= 5
          )::integer`,
          staleSources: sql<number>`count(*) filter (
            where ${calendarConnectionCalendars.status} = 'stale'
          )::integer`,
          reconnectRequiredSources: sql<number>`count(*) filter (
            where ${calendarConnectionCalendars.status} = 'needs_reconnect'
          )::integer`,
          unavailableSources: sql<number>`count(*) filter (
            where ${calendarConnectionCalendars.status} = 'unavailable'
          )::integer`,
          storageLimitedSources: sql<number>`count(*) filter (
            where ${calendarConnectionCalendars.status} = 'unavailable'
              and ${calendarConnectionCalendars.statusReason} = 'storage_limit'
          )::integer`
        })
        .from(calendarConnectionCalendars)
        .where(eq(calendarConnectionCalendars.selected, true));
      return {
        selectedSources: health?.selectedSources ?? 0,
        dueSources: health?.dueSources ?? 0,
        oldestDueAgeSeconds: health?.oldestDueAgeSeconds ?? null,
        unconfirmedSources: health?.unconfirmedSources ?? 0,
        oldestUnconfirmedAgeSeconds: health?.oldestUnconfirmedAgeSeconds ?? null,
        p50FreshnessAgeSeconds: health?.p50FreshnessAgeSeconds ?? null,
        p95FreshnessAgeSeconds: health?.p95FreshnessAgeSeconds ?? null,
        openCircuits: health?.openCircuits ?? 0,
        staleSources: health?.staleSources ?? 0,
        reconnectRequiredSources: health?.reconnectRequiredSources ?? 0,
        unavailableSources: health?.unavailableSources ?? 0,
        storageLimitedSources: health?.storageLimitedSources ?? 0
      };
    },

    async pruneRetainedData(
      input: {
        now?: Date;
        replacedCohortBefore?: Date;
        batchLimit?: number;
      } = {}
    ): Promise<{
      observations: number;
      watchChannels: number;
      oauthTransactions: number;
      providerSubjectQuarantines: number;
      orphanEvents: number;
      staleSources: number;
      oldestStaleSourceAgeSeconds: number | null;
      hasMore: boolean;
      backlog: {
        staleSources: boolean;
        observations: boolean;
        watchChannels: boolean;
        oauthTransactions: boolean;
        providerSubjectQuarantines: boolean;
        orphanEvents: boolean;
      };
    }> {
      const now = z.date().parse(input.now ?? new Date());
      const batchLimit = z
        .number()
        .int()
        .min(1)
        .max(CALENDAR_MAINTENANCE_BATCH_LIMIT)
        .parse(input.batchLimit ?? CALENDAR_MAINTENANCE_BATCH_LIMIT);
      const replacedCohortBefore = z
        .date()
        .parse(input.replacedCohortBefore ?? new Date(now.getTime() - 24 * 60 * 60_000));
      if (replacedCohortBefore > now) {
        throw new RangeError("The calendar retention boundary cannot be in the future.");
      }
      return database.transaction(async (transaction) => {
        await transaction.execute(sql`set local statement_timeout = '35s'`);
        // Eligibility starts at the same 30-day boundary enforced by reads.
        // One set-based pass drains three sources/minute (4,320/day), with at
        // most 30,000 observations/source (90,000 total), a 35-second atomic
        // timeout, and an explicit rollout backlog.
        const contentRetentionCutoff = new Date(
          now.getTime() - CALENDAR_CONTENT_RETENTION_MILLISECONDS
        );
        const ownersWithDeletedContent = new Set<string>();
        const oldestStaleSources = transaction
          .select({
            ownerId: calendarConnectionCalendars.ownerId,
            connectionId: calendarConnectionCalendars.connectionId,
            externalCalendarHash: calendarConnectionCalendars.externalCalendarHash,
            lastConfirmedAt: calendarConnectionCalendars.lastConfirmedAt
          })
          .from(calendarConnectionCalendars)
          .where(
            and(
              isNotNull(calendarConnectionCalendars.activeCohortId),
              lte(calendarConnectionCalendars.lastConfirmedAt, contentRetentionCutoff)
            )
          )
          .orderBy(
            asc(calendarConnectionCalendars.lastConfirmedAt),
            asc(calendarConnectionCalendars.ownerId),
            asc(calendarConnectionCalendars.connectionId),
            asc(calendarConnectionCalendars.externalCalendarHash)
          )
          .limit(CALENDAR_MAINTENANCE_STALE_SOURCE_SCAN_LIMIT)
          .as("oldest_stale_calendar_sources");
        const rankedStaleSources = transaction
          .select({
            ownerId: oldestStaleSources.ownerId,
            connectionId: oldestStaleSources.connectionId,
            externalCalendarHash: oldestStaleSources.externalCalendarHash,
            lastConfirmedAt: oldestStaleSources.lastConfirmedAt,
            ownerRank: sql<number>`row_number() over (
              partition by ${oldestStaleSources.ownerId}
              order by ${oldestStaleSources.lastConfirmedAt},
                       ${oldestStaleSources.connectionId},
                       ${oldestStaleSources.externalCalendarHash}
            )`.as("owner_rank")
          })
          .from(oldestStaleSources)
          .as("ranked_stale_calendar_sources");
        const staleActiveSources = await transaction
          .select({
            ownerId: rankedStaleSources.ownerId,
            connectionId: rankedStaleSources.connectionId,
            externalCalendarHash: rankedStaleSources.externalCalendarHash,
            lastConfirmedAt: rankedStaleSources.lastConfirmedAt
          })
          .from(rankedStaleSources)
          .orderBy(
            asc(rankedStaleSources.ownerRank),
            asc(rankedStaleSources.lastConfirmedAt),
            asc(rankedStaleSources.ownerId),
            asc(rankedStaleSources.connectionId),
            asc(rankedStaleSources.externalCalendarHash)
          )
          .limit(CALENDAR_MAINTENANCE_STALE_SOURCE_LIMIT + 1);

        let removedObservationCount = 0;
        let removedOrphanEventCount = 0;
        const staleSourceBatch = staleActiveSources.slice(
          0,
          CALENDAR_MAINTENANCE_STALE_SOURCE_LIMIT
        );
        const resetSources =
          staleSourceBatch.length === 0
            ? []
            : await transaction
                .update(calendarConnectionCalendars)
                .set({
                  syncToken: null,
                  queryFingerprint: null,
                  activeCohortId: null,
                  pendingCohortId: null,
                  syncClaimToken: null,
                  syncClaimExpiresAt: null,
                  retryCount: 0,
                  nextSyncAt: now,
                  status: "stale",
                  statusReason: "content_retention_expired",
                  updatedAt: now
                })
                .where(
                  and(
                    calendarSourceKeysCondition(
                      {
                        ownerId: calendarConnectionCalendars.ownerId,
                        connectionId: calendarConnectionCalendars.connectionId,
                        externalCalendarHash: calendarConnectionCalendars.externalCalendarHash
                      },
                      staleSourceBatch
                    ),
                    isNotNull(calendarConnectionCalendars.activeCohortId),
                    lte(calendarConnectionCalendars.lastConfirmedAt, contentRetentionCutoff)
                  )
                )
                .returning({
                  ownerId: calendarConnectionCalendars.ownerId,
                  connectionId: calendarConnectionCalendars.connectionId,
                  externalCalendarHash: calendarConnectionCalendars.externalCalendarHash
                });
        if (resetSources.length > 0) {
          const deletedObservations = await transaction.execute(sql`
            with deleted as (
              delete from ${calendarEventObservations}
               where ${calendarSourceKeysCondition(
                 {
                   ownerId: calendarEventObservations.ownerId,
                   connectionId: calendarEventObservations.connectionId,
                   externalCalendarHash: calendarEventObservations.externalCalendarHash
                 },
                 resetSources
               )}
              returning 1
            )
            select count(*)::integer as count from deleted
          `);
          removedObservationCount +=
            Number(queryResultRows<{ count: number }>(deletedObservations)[0]?.count) || 0;
          const removedSourceOrphans = await transaction.execute(sql`
            with deleted as (
              delete from ${calendarEvents}
               where (${calendarEvents.ownerId}, ${calendarEvents.externalCalendarHash}) in (${sql.join(
                 [
                   ...new Map(
                     resetSources.map((source) => [
                       `${source.ownerId}\0${source.externalCalendarHash}`,
                       source
                     ])
                   ).values()
                 ].map((source) => sql`(${source.ownerId}, ${source.externalCalendarHash})`),
                 sql`, `
               )})
                 and not exists (
                   select 1 from ${calendarEventObservations} observation
                    where observation.owner_id = ${calendarEvents.ownerId}
                      and observation.event_id = ${calendarEvents.id}
                 )
              returning 1
            )
            select count(*)::integer as count from deleted
          `);
          removedOrphanEventCount +=
            Number(queryResultRows<{ count: number }>(removedSourceOrphans)[0]?.count) || 0;
          for (const source of resetSources) ownersWithDeletedContent.add(source.ownerId);
        }
        const observationCandidates = await transaction
          .select({
            ownerId: calendarEventObservations.ownerId,
            eventId: calendarEventObservations.eventId,
            connectionId: calendarEventObservations.connectionId,
            cohortId: calendarEventObservations.cohortId,
            lastConfirmedAt: calendarEventObservations.lastConfirmedAt
          })
          .from(calendarEventObservations)
          .where(
            or(
              and(
                lte(calendarEventObservations.lastConfirmedAt, contentRetentionCutoff),
                sql`not exists (
                  select 1
                    from ${calendarConnectionCalendars} calendar
                   where calendar.owner_id = ${calendarEventObservations.ownerId}
                     and calendar.connection_id = ${calendarEventObservations.connectionId}
                     and calendar.external_calendar_hash = ${calendarEventObservations.externalCalendarHash}
                     and calendar.active_cohort_id = ${calendarEventObservations.cohortId}
                )`
              ),
              and(
                eq(calendarEventObservations.status, "cancelled"),
                lte(calendarEventObservations.tombstoneExpiresAt, now)
              ),
              and(
                lte(calendarEventObservations.updatedAt, replacedCohortBefore),
                sql`not exists (
                  select 1
                    from ${calendarConnectionCalendars} calendar
                   where calendar.owner_id = ${calendarEventObservations.ownerId}
                     and calendar.connection_id = ${calendarEventObservations.connectionId}
                     and calendar.external_calendar_hash = ${calendarEventObservations.externalCalendarHash}
                     and (
                       calendar.active_cohort_id = ${calendarEventObservations.cohortId}
                       or calendar.pending_cohort_id = ${calendarEventObservations.cohortId}
                     )
                )`
              )
            )
          )
          .orderBy(
            asc(calendarEventObservations.lastConfirmedAt),
            asc(calendarEventObservations.ownerId),
            asc(calendarEventObservations.eventId),
            asc(calendarEventObservations.connectionId),
            asc(calendarEventObservations.cohortId)
          )
          .limit(batchLimit + 1);
        const observationBatch = observationCandidates.slice(0, batchLimit);
        const observations =
          observationBatch.length === 0
            ? []
            : await transaction
                .delete(calendarEventObservations)
                .where(calendarObservationKeysCondition(observationBatch))
                .returning({
                  eventId: calendarEventObservations.eventId,
                  ownerId: calendarEventObservations.ownerId,
                  lastConfirmedAt: calendarEventObservations.lastConfirmedAt
                });
        removedObservationCount += observations.length;
        for (const observation of observations) {
          if (observation.lastConfirmedAt <= contentRetentionCutoff) {
            ownersWithDeletedContent.add(observation.ownerId);
          }
        }
        removedOrphanEventCount += await deleteOrphanCalendarEventKeys(
          transaction,
          observations.map(({ ownerId: observationOwnerId, eventId }) => ({
            ownerId: observationOwnerId,
            eventId
          }))
        );
        const watchChannelCandidates = await transaction
          .select({ id: calendarWatchChannels.id })
          .from(calendarWatchChannels)
          .where(
            and(
              lte(calendarWatchChannels.expiresAt, now),
              or(
                ne(calendarWatchChannels.state, "renewing"),
                lte(calendarWatchChannels.renewalClaimExpiresAt, now)
              )
            )
          )
          .orderBy(asc(calendarWatchChannels.expiresAt), asc(calendarWatchChannels.id))
          .limit(batchLimit + 1);
        const watchChannelIds = watchChannelCandidates.slice(0, batchLimit).map(({ id }) => id);
        const watchChannels =
          watchChannelIds.length === 0
            ? []
            : await transaction
                .delete(calendarWatchChannels)
                .where(inArray(calendarWatchChannels.id, watchChannelIds))
                .returning({ id: calendarWatchChannels.id });
        const oauthTransactionCandidates = await transaction
          .select({ id: calendarOAuthTransactions.id })
          .from(calendarOAuthTransactions)
          .where(lte(calendarOAuthTransactions.expiresAt, now))
          .orderBy(asc(calendarOAuthTransactions.expiresAt), asc(calendarOAuthTransactions.id))
          .limit(batchLimit + 1);
        const oauthTransactionIds = oauthTransactionCandidates
          .slice(0, batchLimit)
          .map(({ id }) => id);
        const oauthTransactions =
          oauthTransactionIds.length === 0
            ? []
            : await transaction
                .delete(calendarOAuthTransactions)
                .where(inArray(calendarOAuthTransactions.id, oauthTransactionIds))
                .returning({ id: calendarOAuthTransactions.id });
        const quarantineCandidates = await transaction
          .select({
            provider: calendarProviderSubjectQuarantines.provider,
            providerSubjectHash: calendarProviderSubjectQuarantines.providerSubjectHash
          })
          .from(calendarProviderSubjectQuarantines)
          .where(lte(calendarProviderSubjectQuarantines.expiresAt, now))
          .orderBy(
            asc(calendarProviderSubjectQuarantines.expiresAt),
            asc(calendarProviderSubjectQuarantines.provider),
            asc(calendarProviderSubjectQuarantines.providerSubjectHash)
          )
          .limit(batchLimit + 1);
        const quarantineBatch = quarantineCandidates.slice(0, batchLimit);
        const providerSubjectQuarantines =
          quarantineBatch.length === 0
            ? []
            : await transaction
                .delete(calendarProviderSubjectQuarantines)
                .where(calendarQuarantineKeysCondition(quarantineBatch))
                .returning({
                  providerSubjectHash: calendarProviderSubjectQuarantines.providerSubjectHash
                });
        await bumpCalendarProjectionEpochs(transaction, [...ownersWithDeletedContent], now);
        const backlog = {
          staleSources: staleActiveSources.length > CALENDAR_MAINTENANCE_STALE_SOURCE_LIMIT,
          observations: observationCandidates.length > batchLimit,
          watchChannels: watchChannelCandidates.length > batchLimit,
          oauthTransactions: oauthTransactionCandidates.length > batchLimit,
          providerSubjectQuarantines: quarantineCandidates.length > batchLimit,
          // Every observation-deletion path removes only its now-orphaned
          // canonical IDs immediately; there is no unbounded global sweep.
          orphanEvents: false
        };
        return {
          observations: removedObservationCount,
          watchChannels: watchChannels.length,
          oauthTransactions: oauthTransactions.length,
          providerSubjectQuarantines: providerSubjectQuarantines.length,
          orphanEvents: removedOrphanEventCount,
          staleSources: resetSources.length,
          oldestStaleSourceAgeSeconds:
            staleActiveSources.length === 0
              ? null
              : Math.max(
                  0,
                  Math.floor(
                    (now.getTime() -
                      Math.min(
                        ...staleActiveSources.map(({ lastConfirmedAt }) =>
                          lastConfirmedAt!.getTime()
                        )
                      ) -
                      CALENDAR_CONTENT_RETENTION_MILLISECONDS) /
                      1_000
                  )
                ),
          hasMore: Object.values(backlog).some(Boolean),
          backlog
        };
      });
    },

    async setEventPlannerVisibility(
      ownerIdValue: string,
      eventIdValue: string,
      visibleValue: boolean,
      nowValue = new Date()
    ): Promise<CalendarEventPlannerVisibilityResult> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const eventId = z.uuid().parse(eventIdValue);
      const visible = z.boolean().parse(visibleValue);
      const now = z.date().parse(nowValue);
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        await lockTaskSyncOwner(transaction as never, ownerId);
        const [event] = await transaction
          .select({ id: calendarEvents.id })
          .from(calendarEvents)
          .where(and(eq(calendarEvents.ownerId, ownerId), eq(calendarEvents.id, eventId)))
          .limit(1);
        if (!event) throw new CalendarEventNotFoundError();

        const [current] = await transaction
          .select()
          .from(calendarEventPlannerStates)
          .where(
            and(
              eq(calendarEventPlannerStates.ownerId, ownerId),
              eq(calendarEventPlannerStates.eventId, eventId)
            )
          )
          .for("update")
          .limit(1);
        const activeLinkedTaskId = await findActiveLinkedCalendarTaskId(
          transaction as unknown as Database,
          ownerId,
          eventId,
          current?.taskId
        );
        if (activeLinkedTaskId) {
          throw new CalendarIntegrationConflictError(
            "An event with a created task cannot be restored to the Planner."
          );
        }

        if (visible) {
          await transaction
            .delete(calendarEventPlannerStates)
            .where(
              and(
                eq(calendarEventPlannerStates.ownerId, ownerId),
                eq(calendarEventPlannerStates.eventId, eventId)
              )
            );
        } else {
          await transaction
            .insert(calendarEventPlannerStates)
            .values({ ownerId, eventId, disposition: "dismissed", taskId: null, updatedAt: now })
            .onConflictDoUpdate({
              target: [calendarEventPlannerStates.ownerId, calendarEventPlannerStates.eventId],
              set: { disposition: "dismissed", taskId: null, updatedAt: now }
            });
        }
        await transaction.execute(bumpCalendarProjectionEpochStatement(ownerId, now));
        return {
          eventId,
          plannerDisposition: visible ? "visible" : "dismissed"
        };
      });
    },

    async createTaskFromEvent(
      ownerIdValue: string,
      eventIdValue: string,
      plannedDateValue: string,
      nowValue = new Date()
    ): Promise<CalendarEventCreateTaskResult> {
      const ownerId = z.uuid().parse(ownerIdValue);
      const eventId = z.uuid().parse(eventIdValue);
      const plannedDate = dateOnlySchema.parse(plannedDateValue);
      const now = z.date().parse(nowValue);
      return database.transaction(async (transaction) => {
        await transaction.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}::text, 19))`
        );
        await lockTaskSyncOwner(transaction as never, ownerId);
        const [current] = await transaction
          .select()
          .from(calendarEventPlannerStates)
          .where(
            and(
              eq(calendarEventPlannerStates.ownerId, ownerId),
              eq(calendarEventPlannerStates.eventId, eventId)
            )
          )
          .for("update")
          .limit(1);
        if (current?.taskId) {
          await transaction
            .update(tasks)
            .set({ originEventId: eventId })
            .where(
              and(
                eq(tasks.ownerId, ownerId),
                eq(tasks.id, current.taskId),
                isNull(tasks.originEventId)
              )
            );
        }
        const activeLinkedTaskId = await findActiveLinkedCalendarTaskId(
          transaction as unknown as Database,
          ownerId,
          eventId,
          current?.taskId
        );
        if (activeLinkedTaskId) {
          return { eventId, plannerDisposition: "task_created", taskId: activeLinkedTaskId };
        }

        const projection = await listCalendarEventProjections(
          transaction as unknown as Database,
          ownerId,
          { startDate: plannedDate, endDate: plannedDate, now }
        );
        const event = projection.find((candidate) => candidate.id === eventId);
        if (!event) throw new CalendarEventNotFoundError();
        const [profile] = await transaction
          .select({ timezone: profiles.timezone })
          .from(profiles)
          .where(eq(profiles.userId, ownerId))
          .limit(1);
        if (!profile) throw new CalendarEventNotFoundError();
        const fields = eventTaskFields(
          event,
          plannedDate,
          ianaTimezoneSchema.parse(profile.timezone)
        );
        const task = await createTaskRepository(transaction as never).createFromCalendarEvent(
          ownerId,
          {
            title: event.title,
            notes: null,
            originEventId: eventId,
            originUrl: event.source.externalUrl,
            plannedMinutes: fields.plannedMinutes,
            plannedStartMinutes: fields.plannedStartMinutes,
            priority: "none",
            plannedDate,
            backlogWeekStart: null
          }
        );
        await transaction
          .insert(calendarEventPlannerStates)
          .values({
            ownerId,
            eventId,
            disposition: "task_created",
            taskId: task.id,
            updatedAt: now
          })
          .onConflictDoUpdate({
            target: [calendarEventPlannerStates.ownerId, calendarEventPlannerStates.eventId],
            set: { disposition: "task_created", taskId: task.id, updatedAt: now }
          });
        await transaction.execute(bumpCalendarProjectionEpochStatement(ownerId, now));
        return { eventId, plannerDisposition: "task_created", taskId: task.id };
      });
    },

    async listEvents(
      ownerId: string,
      input: { startDate: string; endDate: string; now?: Date }
    ): Promise<CalendarEventProjectionList> {
      const projectionEpoch = await readCalendarProjectionEpoch(database, ownerId);
      const events = await listCalendarEventProjections(database, ownerId, input);
      const projection = { projectionEpoch, events };
      if (
        new TextEncoder().encode(JSON.stringify(projection)).byteLength >
        CALENDAR_PROJECTION_UTF8_BYTE_LIMIT
      ) {
        throw new CalendarIntegrationConflictError("The calendar event window is too large.");
      }
      return projection;
    }
  };
}

export type CalendarIntegrationRepository = ReturnType<typeof createCalendarIntegrationRepository>;

function dateInTimeZone(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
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
    throw new CalendarIntegrationConflictError("The event date could not be resolved.");
  }
  return new Date(lower);
}

function wallClockMinutes(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(instant);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return Number(values.hour) * 60 + Number(values.minute);
}

function eventTaskFields(
  event: CalendarEventProjection,
  plannedDate: string,
  timeZone: string
): { plannedMinutes: number | null; plannedStartMinutes: number | null } {
  if (event.interval.kind === "all_day") {
    if (plannedDate < event.interval.startDate || plannedDate >= event.interval.endDateExclusive) {
      throw new CalendarEventNotFoundError();
    }
    return { plannedMinutes: null, plannedStartMinutes: null };
  }

  const dayStart = startOfDateInTimeZone(plannedDate, timeZone);
  const dayEnd = startOfDateInTimeZone(addCalendarDays(plannedDate, 1), timeZone);
  const eventStart = new Date(event.interval.startsAt);
  const eventEnd = new Date(event.interval.endsAt);
  if (eventEnd <= dayStart || eventStart >= dayEnd) throw new CalendarEventNotFoundError();
  const clippedStart = new Date(Math.max(dayStart.getTime(), eventStart.getTime()));
  const clippedEnd = new Date(Math.min(dayEnd.getTime(), eventEnd.getTime()));
  const exactStartMinutes = eventStart <= dayStart ? 0 : wallClockMinutes(clippedStart, timeZone);
  const plannedStartMinutes = Math.min(1_435, Math.round(exactStartMinutes / 5) * 5);
  const plannedMinutes = Math.max(
    1,
    Math.min(1_440, Math.round((clippedEnd.getTime() - clippedStart.getTime()) / 60_000))
  );
  return { plannedMinutes, plannedStartMinutes };
}

async function readCalendarProjectionEpoch(
  database: Database,
  ownerIdValue: string
): Promise<string> {
  const ownerId = z.uuid().parse(ownerIdValue);
  const [state] = await database
    .select({
      projectionEpoch: calendarProjectionStates.projectionEpoch,
      projectionGeneration: calendarProjectionStates.projectionGeneration
    })
    .from(calendarProjectionStates)
    .where(eq(calendarProjectionStates.ownerId, ownerId))
    .limit(1);
  return state
    ? formatCalendarProjectionEpoch(state.projectionGeneration, state.projectionEpoch)
    : EMPTY_CALENDAR_PROJECTION_EPOCH;
}

async function findActiveLinkedCalendarTaskId(
  database: Database,
  ownerId: string,
  eventId: string,
  legacyTaskId: string | null | undefined
): Promise<string | null> {
  const linkCondition = legacyTaskId
    ? or(eq(tasks.originEventId, eventId), eq(tasks.id, legacyTaskId))
    : eq(tasks.originEventId, eventId);
  const [linkedTask] = await database
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.ownerId, ownerId),
        linkCondition,
        sql`not exists (
          select 1
          from ${taskTrash}
          where ${taskTrash.ownerId} = ${ownerId}
            and ${taskTrash.taskId} = ${tasks.id}
        )`
      )
    )
    .orderBy(asc(tasks.createdAt), asc(tasks.id))
    .limit(1);
  return linkedTask?.id ?? null;
}

async function listCalendarEventProjections(
  database: Database,
  ownerIdValue: string,
  input: { startDate: string; endDate: string; now?: Date }
): Promise<CalendarEventProjection[]> {
  const ownerId = z.uuid().parse(ownerIdValue);
  const startDate = dateOnlySchema.parse(input.startDate);
  const endDate = dateOnlySchema.parse(input.endDate);
  const inclusiveDays =
    (Date.parse(`${endDate}T00:00:00.000Z`) - Date.parse(`${startDate}T00:00:00.000Z`)) /
      86_400_000 +
    1;
  if (inclusiveDays < 1 || inclusiveDays > 28) {
    throw new RangeError("A calendar projection query must contain between 1 and 28 days.");
  }
  const now = z.date().parse(input.now ?? new Date());
  const retentionCutoff = new Date(now.getTime() - 30 * 86_400_000);
  const queryStartUtc = new Date(`${startDate}T00:00:00.000Z`);
  const queryEndExclusiveUtc = new Date(Date.parse(`${endDate}T00:00:00.000Z`) + 86_400_000);
  const queryEndDateExclusive = queryEndExclusiveUtc.toISOString().slice(0, 10);
  const timedBroadStart = new Date(queryStartUtc.getTime() - MAX_IANA_OFFSET_GUARD_MILLISECONDS);
  const timedBroadEndExclusive = new Date(
    queryEndExclusiveUtc.getTime() + MAX_IANA_OFFSET_GUARD_MILLISECONDS
  );
  const [profile] = await database
    .select({ timezone: profiles.timezone })
    .from(profiles)
    .where(eq(profiles.userId, ownerId))
    .limit(1);
  if (!profile) return [];
  const timezone = ianaTimezoneSchema.parse(profile.timezone);

  const projectionStaleSql = sql<boolean>`(
    ${calendarEventObservations.stale}
    or ${calendarConnectionCalendars.status} not in ('healthy', 'syncing')
    or ${calendarConnections.status} not in ('healthy', 'syncing')
  )`;
  const plannerDispositionSql = sql<"visible" | "dismissed" | "task_created">`
    case
      when exists (
        select 1
        from ${tasks}
        where ${tasks.ownerId} = ${calendarEventObservations.ownerId}
          and (
            ${tasks.originEventId} = ${calendarEvents.id}
            or ${tasks.id} = ${calendarEventPlannerStates.taskId}
          )
          and not exists (
            select 1
            from ${taskTrash}
            where ${taskTrash.ownerId} = ${tasks.ownerId}
              and ${taskTrash.taskId} = ${tasks.id}
          )
      ) then 'task_created'
      when ${calendarEventPlannerStates.disposition} = 'dismissed' then 'dismissed'
      else 'visible'
    end
  `;
  const eligibleRows = database.$with("eligible_calendar_projection_rows").as(
    database
      .select({
        eventId: sql<string>`${calendarEvents.id}`.as("event_id"),
        provider: calendarEvents.provider,
        connectionId: sql<string>`${calendarConnections.id}`.as("connection_id"),
        accountLabel: calendarConnections.accountLabel,
        calendarLabel:
          sql<string>`coalesce(${calendarConnectionCalendars.displayLabel}, ${calendarConnectionCalendars.label})`.as(
            "calendar_label"
          ),
        calendarHash: calendarConnectionCalendars.externalCalendarHash,
        providerColor: calendarConnectionCalendars.providerColor,
        displayColor: calendarConnectionCalendars.displayColor,
        title: calendarEventObservations.title,
        visibility: calendarEventObservations.visibility,
        availability: calendarEventObservations.availability,
        intervalKind: calendarEventObservations.intervalKind,
        startsAt: calendarEventObservations.startsAt,
        endsAt: calendarEventObservations.endsAt,
        startDate: calendarEventObservations.startDate,
        endDateExclusive: calendarEventObservations.endDateExclusive,
        sourceTimezone: calendarEventObservations.sourceTimezone,
        externalUrl: calendarEventObservations.externalUrl,
        projectionStale: projectionStaleSql.as("projection_stale"),
        lastConfirmedAt: calendarEventObservations.lastConfirmedAt,
        plannerDisposition: plannerDispositionSql.as("planner_disposition")
      })
      .from(calendarEventObservations)
      .innerJoin(
        calendarEvents,
        and(
          eq(calendarEvents.ownerId, calendarEventObservations.ownerId),
          eq(calendarEvents.id, calendarEventObservations.eventId)
        )
      )
      .innerJoin(
        calendarConnectionCalendars,
        and(
          eq(calendarConnectionCalendars.ownerId, calendarEventObservations.ownerId),
          eq(calendarConnectionCalendars.connectionId, calendarEventObservations.connectionId),
          eq(
            calendarConnectionCalendars.externalCalendarHash,
            calendarEventObservations.externalCalendarHash
          ),
          eq(calendarConnectionCalendars.activeCohortId, calendarEventObservations.cohortId)
        )
      )
      .innerJoin(
        calendarConnections,
        and(
          eq(calendarConnections.ownerId, calendarEventObservations.ownerId),
          eq(calendarConnections.id, calendarEventObservations.connectionId)
        )
      )
      .leftJoin(
        calendarEventPlannerStates,
        and(
          eq(calendarEventPlannerStates.ownerId, calendarEventObservations.ownerId),
          eq(calendarEventPlannerStates.eventId, calendarEvents.id)
        )
      )
      .where(
        and(
          eq(calendarEventObservations.ownerId, ownerId),
          eq(calendarEventObservations.status, "confirmed"),
          eq(calendarConnectionCalendars.selected, true),
          gt(calendarEventObservations.lastConfirmedAt, retentionCutoff),
          or(
            and(
              eq(calendarEventObservations.intervalKind, "all_day"),
              lt(calendarEventObservations.startDate, queryEndDateExclusive),
              gt(calendarEventObservations.endDateExclusive, startDate)
            ),
            and(
              eq(calendarEventObservations.intervalKind, "timed"),
              lt(calendarEventObservations.startsAt, timedBroadEndExclusive),
              gt(calendarEventObservations.endsAt, timedBroadStart),
              sql`(${calendarEventObservations.startsAt} at time zone ${timezone})::date <= ${endDate}::date`,
              sql`((${calendarEventObservations.endsAt} - interval '1 millisecond') at time zone ${timezone})::date >= ${startDate}::date`
            )
          )
        )
      )
  );
  const rankedRows = database.$with("ranked_calendar_projection_rows").as(
    database
      .select({
        eventId: eligibleRows.eventId,
        provider: eligibleRows.provider,
        connectionId: eligibleRows.connectionId,
        accountLabel: eligibleRows.accountLabel,
        calendarLabel: eligibleRows.calendarLabel,
        calendarHash: eligibleRows.calendarHash,
        providerColor: eligibleRows.providerColor,
        displayColor: eligibleRows.displayColor,
        title: eligibleRows.title,
        visibility: eligibleRows.visibility,
        availability: eligibleRows.availability,
        intervalKind: eligibleRows.intervalKind,
        startsAt: eligibleRows.startsAt,
        endsAt: eligibleRows.endsAt,
        startDate: eligibleRows.startDate,
        endDateExclusive: eligibleRows.endDateExclusive,
        sourceTimezone: eligibleRows.sourceTimezone,
        externalUrl: eligibleRows.externalUrl,
        projectionStale: eligibleRows.projectionStale,
        lastConfirmedAt: eligibleRows.lastConfirmedAt,
        plannerDisposition: eligibleRows.plannerDisposition,
        candidateRank: sql<number>`row_number() over (
          partition by ${eligibleRows.eventId}
          order by ${eligibleRows.projectionStale},
                   ${eligibleRows.lastConfirmedAt} desc,
                   case when ${eligibleRows.visibility} = 'details' then 0 else 1 end,
                   ${eligibleRows.connectionId}
        )`.as("candidate_rank")
      })
      .from(eligibleRows)
  );
  const eventAvailability = database.$with("calendar_event_availability").as(
    database
      .select({
        eventId: sql<string>`${eligibleRows.eventId}`.as("availability_event_id"),
        accountCount: countDistinct(eligibleRows.connectionId).as("account_count")
      })
      .from(eligibleRows)
      .groupBy(eligibleRows.eventId)
  );
  const labelAvailability = database.$with("calendar_label_availability").as(
    database
      .select({
        calendarLabel: sql<string>`${eligibleRows.calendarLabel}`.as("availability_calendar_label"),
        connectionCount: countDistinct(eligibleRows.connectionId).as("connection_count")
      })
      .from(eligibleRows)
      .groupBy(eligibleRows.calendarLabel)
  );
  const rows = await database
    .with(eligibleRows, rankedRows, eventAvailability, labelAvailability)
    .select({
      eventId: rankedRows.eventId,
      provider: rankedRows.provider,
      accountLabel: rankedRows.accountLabel,
      calendarLabel: rankedRows.calendarLabel,
      calendarHash: rankedRows.calendarHash,
      providerColor: rankedRows.providerColor,
      displayColor: rankedRows.displayColor,
      title: rankedRows.title,
      visibility: rankedRows.visibility,
      availability: rankedRows.availability,
      intervalKind: rankedRows.intervalKind,
      startsAt: rankedRows.startsAt,
      endsAt: rankedRows.endsAt,
      startDate: rankedRows.startDate,
      endDateExclusive: rankedRows.endDateExclusive,
      sourceTimezone: rankedRows.sourceTimezone,
      externalUrl: rankedRows.externalUrl,
      projectionStale: rankedRows.projectionStale,
      lastConfirmedAt: rankedRows.lastConfirmedAt,
      availableViaAccounts: eventAvailability.accountCount,
      labelConnectionCount: labelAvailability.connectionCount,
      plannerDisposition: rankedRows.plannerDisposition
    })
    .from(rankedRows)
    .innerJoin(eventAvailability, eq(eventAvailability.eventId, rankedRows.eventId))
    .innerJoin(labelAvailability, eq(labelAvailability.calendarLabel, rankedRows.calendarLabel))
    .where(eq(rankedRows.candidateRank, 1))
    .orderBy(asc(rankedRows.eventId))
    .limit(CALENDAR_PROJECTION_ROW_LIMIT + 1);

  if (rows.length > CALENDAR_PROJECTION_ROW_LIMIT) {
    throw new CalendarIntegrationConflictError("The calendar event window is too large.");
  }

  const projections: CalendarEventProjection[] = [];
  for (const chosen of rows) {
    const interval = projectionInterval(chosen);
    if (!interval) continue;
    projections.push({
      id: chosen.eventId,
      provider: chosen.provider,
      title: chosen.visibility === "busy" ? "Busy" : chosen.title,
      visibility: chosen.visibility,
      availability: chosen.availability ?? "busy",
      plannerDisposition: chosen.plannerDisposition ?? "visible",
      interval,
      source: {
        calendarLabel: chosen.calendarLabel,
        calendarColor: effectiveCalendarColor(
          chosen.calendarHash,
          chosen.displayColor,
          chosen.providerColor
        ),
        accountLabel: chosen.labelConnectionCount > 1 ? chosen.accountLabel : null,
        availableViaAccounts: chosen.availableViaAccounts,
        externalUrl: safeGoogleCalendarEventUrl(chosen.externalUrl)
      },
      stale: chosen.projectionStale,
      lastConfirmedAt: chosen.lastConfirmedAt.toISOString()
    });
  }

  return projections.sort((left, right) => {
    const leftStart =
      left.interval.kind === "timed" ? left.interval.startsAt : left.interval.startDate;
    const rightStart =
      right.interval.kind === "timed" ? right.interval.startsAt : right.interval.startDate;
    return leftStart.localeCompare(rightStart) || left.id.localeCompare(right.id);
  });
}

function aggregateSelectedCalendarHealth(
  calendars: ReadonlyArray<{
    externalCalendarHash: string;
    status: CalendarConnectionCalendar["status"];
    statusReason: string | null;
    lastConfirmedAt: Date | null;
  }>
): { status: CalendarConnectionStatus; statusReason: string | null } {
  const severity: Record<CalendarConnectionStatus, number> = {
    healthy: 0,
    syncing: 1,
    stale: 2,
    unavailable: 3,
    needs_reconnect: 4
  };
  const effective = calendars.map((calendar) => ({
    ...calendar,
    effectiveStatus:
      calendar.status === "healthy" && calendar.lastConfirmedAt === null
        ? ("syncing" as const)
        : calendar.status
  }));
  effective.sort(
    (left, right) =>
      severity[right.effectiveStatus] - severity[left.effectiveStatus] ||
      left.externalCalendarHash.localeCompare(right.externalCalendarHash)
  );
  const worst = effective[0];
  if (!worst) return { status: "healthy", statusReason: null };
  return {
    status: worst.effectiveStatus,
    statusReason:
      worst.effectiveStatus === "syncing" && worst.lastConfirmedAt === null
        ? "initial_sync"
        : worst.statusReason
  };
}

function normalizeScopes(scopes: readonly string[]): string[] {
  const normalized = [...new Set(scopes.map((scope) => scope.trim()))].sort();
  if (
    normalized.length < 1 ||
    normalized.length > 16 ||
    normalized.some((scope) => scope.length < 1 || scope.length > 256)
  ) {
    throw new RangeError("Calendar scopes are not valid.");
  }
  return normalized;
}

function normalizeCalendarAccess(input: CalendarAccessInput) {
  const externalCalendarId = z.string().min(1).max(2_048).parse(input.externalCalendarId);
  return {
    externalCalendarId,
    externalCalendarHash: calendarExternalIdHash("calendar", externalCalendarId),
    label: z.string().trim().min(1).max(500).parse(input.label),
    providerColor: input.providerColor
      ? z
          .string()
          .regex(/^#[0-9A-F]{6}$/)
          .parse(input.providerColor)
      : null,
    timezone: ianaTimezoneSchema.parse(input.timezone),
    accessRole: z.enum(["freeBusyReader", "reader", "writer", "owner"]).parse(input.accessRole),
    primary: z.boolean().parse(input.primary)
  };
}

function normalizeObservation(input: CalendarObservationInput): Required<
  Omit<CalendarObservationInput, "interval">
> & {
  interval: CalendarObservationInput["interval"];
} {
  const status = z.enum(["confirmed", "cancelled"]).parse(input.status);
  if ((status === "confirmed") !== (input.interval !== null)) {
    throw new RangeError("A confirmed event requires an interval; an unknown tombstone does not.");
  }
  let interval = input.interval;
  if (interval?.kind === "timed") {
    const startsAt = z.date().parse(interval.startsAt);
    const endsAt = z.date().parse(interval.endsAt);
    if (endsAt <= startsAt) throw new RangeError("A timed event must end after it starts.");
    interval = {
      kind: "timed",
      startsAt,
      endsAt,
      sourceTimezone: interval.sourceTimezone
        ? ianaTimezoneSchema.parse(interval.sourceTimezone)
        : null
    };
  } else if (interval?.kind === "all_day") {
    const startDate = dateOnlySchema.parse(interval.startDate);
    const endDateExclusive = dateOnlySchema.parse(interval.endDateExclusive);
    if (endDateExclusive <= startDate) {
      throw new RangeError("An all-day event must have a later exclusive end.");
    }
    interval = { kind: "all_day", startDate, endDateExclusive };
  }
  const visibility = z.enum(["details", "busy"]).parse(input.visibility);
  const availability = z.enum(["busy", "free"]).parse(input.availability ?? "busy");
  return {
    externalEventId: z.string().min(1).max(2_048).parse(input.externalEventId),
    instanceKey: z.string().min(1).max(1_024).parse(input.instanceKey),
    recurrenceSeriesId: input.recurrenceSeriesId
      ? z.string().max(2_048).parse(input.recurrenceSeriesId)
      : null,
    originalStart: input.originalStart ? z.string().max(1_024).parse(input.originalStart) : null,
    title: visibility === "busy" ? "Busy" : z.string().trim().min(1).max(500).parse(input.title),
    visibility,
    availability,
    interval,
    externalUrl: input.externalUrl ? safeGoogleCalendarEventUrl(input.externalUrl) : null,
    status,
    stale: input.stale ?? false,
    providerEtag: input.providerEtag ? z.string().max(1_024).parse(input.providerEtag) : null,
    providerUpdatedAt: input.providerUpdatedAt ? z.date().parse(input.providerUpdatedAt) : null,
    lastConfirmedAt: z.date().parse(input.lastConfirmedAt),
    tombstoneExpiresAt:
      status === "cancelled"
        ? z
            .date()
            .parse(
              input.tombstoneExpiresAt ?? new Date(input.lastConfirmedAt.getTime() + 7 * 86_400_000)
            )
        : null
  };
}

function projectionInterval(row: {
  intervalKind: "timed" | "all_day" | null;
  startsAt: Date | null;
  endsAt: Date | null;
  startDate: string | null;
  endDateExclusive: string | null;
  sourceTimezone: string | null;
}): CalendarEventProjection["interval"] | null {
  if (row.intervalKind === "timed" && row.startsAt && row.endsAt) {
    return {
      kind: "timed",
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt.toISOString(),
      sourceTimezone: row.sourceTimezone
    };
  }
  if (row.intervalKind === "all_day" && row.startDate && row.endDateExclusive) {
    return { kind: "all_day", startDate: row.startDate, endDateExclusive: row.endDateExclusive };
  }
  return null;
}

function safeGoogleCalendarEventUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      ["calendar.google.com", "www.google.com"].includes(url.hostname.toLowerCase()) &&
      url.pathname === "/calendar/event"
      ? url.href
      : null;
  } catch {
    return null;
  }
}
