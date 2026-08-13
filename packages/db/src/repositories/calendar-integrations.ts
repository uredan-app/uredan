import type { Database } from "../client";
import { getDb } from "../client";

import { calendarConnectionRepository } from "./calendar-integrations/connections";
import {
  createCalendarIntegrationCoreRepository,
  type CalendarStorageLimits
} from "./calendar-integrations/core";
import { calendarMaintenanceRepository } from "./calendar-integrations/maintenance";
import { calendarOAuthRepository } from "./calendar-integrations/oauth";
import { calendarProjectionRepository } from "./calendar-integrations/projections";
import { calendarSyncRepository } from "./calendar-integrations/sync";
import { calendarWatchRepository } from "./calendar-integrations/watches";

/**
 * Compatibility facade for the calendar integration repository.
 *
 * The implementation is exposed as bounded connection, OAuth, sync, watch,
 * maintenance, and projection repositories so each workflow has one home. The
 * aggregate remains stable for existing application adapters.
 */
export function createCalendarIntegrationRepository(
  database: Database = getDb(),
  options: { testStorageLimits?: Partial<CalendarStorageLimits> } = {}
) {
  const repositories = createCalendarIntegrationRepositories(database, options);
  return {
    ...repositories.connections,
    ...repositories.oauth,
    ...repositories.sync,
    ...repositories.watches,
    ...repositories.maintenance,
    ...repositories.projections
  };
}

export function createCalendarIntegrationRepositories(
  database: Database = getDb(),
  options: { testStorageLimits?: Partial<CalendarStorageLimits> } = {}
) {
  const core = createCalendarIntegrationCoreRepository(database, options);
  return {
    connections: calendarConnectionRepository(core),
    oauth: calendarOAuthRepository(core),
    sync: calendarSyncRepository(core),
    watches: calendarWatchRepository(core),
    maintenance: calendarMaintenanceRepository(core),
    projections: calendarProjectionRepository(core)
  };
}

export type CalendarIntegrationRepository = ReturnType<typeof createCalendarIntegrationRepository>;

export {
  CALENDAR_CONNECTION_LIMIT,
  CALENDAR_MAINTENANCE_BATCH_LIMIT,
  CALENDAR_MAINTENANCE_STALE_SOURCE_LIMIT,
  CALENDAR_MAINTENANCE_STALE_SOURCE_SCAN_LIMIT,
  CALENDAR_OWNER_DELETION_LEASE_MILLISECONDS,
  CALENDAR_OWNER_EVENT_LIMIT,
  CALENDAR_OWNER_OBSERVATION_LIMIT,
  CALENDAR_PROJECTION_ROW_LIMIT,
  CALENDAR_PROJECTION_UTF8_BYTE_LIMIT,
  CALENDAR_PROVIDER_SUBJECT_QUARANTINE_MILLISECONDS,
  CALENDAR_RETENTION_PURGE_HEADROOM_MILLISECONDS,
  CALENDAR_SELECTION_LIMIT,
  CALENDAR_SOURCE_EVENT_LIMIT,
  CALENDAR_SOURCE_OBSERVATION_LIMIT,
  EMPTY_CALENDAR_PROJECTION_EPOCH,
  CalendarConnectionLimitError,
  CalendarConnectionOwnershipConflictError,
  CalendarEventNotFoundError,
  CalendarIntegrationConflictError,
  CalendarProviderSubjectQuarantinedError,
  CalendarSelectionLimitError,
  CalendarStorageLimitError,
  calendarExternalIdHash,
  effectiveCalendarColor,
  type CalendarAccessInput,
  type CalendarAccessReplacement,
  type CalendarConnectionStatus,
  type CalendarEventCreateTaskResult,
  type CalendarEventPlannerVisibilityResult,
  type CalendarEventProjection,
  type CalendarEventProjectionList,
  type CalendarObservationInput,
  type CalendarObservationKey,
  type CalendarOperationalHealth,
  type CalendarOwnerDeletionClaim,
  type CalendarProviderIdentityHash,
  type CalendarSecretEnvelope,
  type CalendarStorageLimits,
  type CalendarSyncClaim,
  type CalendarWatchRenewalClaim,
  type CompleteCalendarOAuthTransactionInput,
  type ConfirmCalendarConnectionInput,
  type CreateCalendarOAuthTransactionInput,
  type SaveCalendarWatchChannelInput
} from "./calendar-integrations/core";
export type { CalendarConnectionRepository } from "./calendar-integrations/connections";
export type { CalendarMaintenanceRepository } from "./calendar-integrations/maintenance";
export type { CalendarOAuthRepository } from "./calendar-integrations/oauth";
export type { CalendarProjectionRepository } from "./calendar-integrations/projections";
export type { CalendarSyncRepository } from "./calendar-integrations/sync";
export type { CalendarWatchRepository } from "./calendar-integrations/watches";
