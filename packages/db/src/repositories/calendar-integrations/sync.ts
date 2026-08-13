import type { CalendarIntegrationCoreRepository } from "./core";

export function calendarSyncRepository(core: CalendarIntegrationCoreRepository) {
  return {
    claimDueCalendars: core.claimDueCalendars,
    beginSyncCohort: core.beginSyncCohort,
    upsertObservationPage: core.upsertObservationPage,
    deleteObservationPage: core.deleteObservationPage,
    completeSyncCohort: core.completeSyncCohort,
    resetIncrementalSync: core.resetIncrementalSync,
    markCalendarDue: core.markCalendarDue,
    retryConnectionSync: core.retryConnectionSync,
    markCalendarSyncFailure: core.markCalendarSyncFailure
  };
}

export type CalendarSyncRepository = ReturnType<typeof calendarSyncRepository>;
