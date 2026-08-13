import type { CalendarIntegrationCoreRepository } from "./core";

export function calendarConnectionRepository(core: CalendarIntegrationCoreRepository) {
  return {
    listConnections: core.listConnections,
    beginCalendarOwnerDeletion: core.beginCalendarOwnerDeletion,
    clearCalendarOwnerDeletion: core.clearCalendarOwnerDeletion,
    isCalendarOwnerDeletionInProgress: core.isCalendarOwnerDeletionInProgress,
    quarantineConnectionSubject: core.quarantineConnectionSubject,
    quarantineOwnerConnectionSubjects: core.quarantineOwnerConnectionSubjects,
    listConnectionsForDiscovery: core.listConnectionsForDiscovery,
    claimConnectionsForDiscovery: core.claimConnectionsForDiscovery,
    touchConnectionDiscovery: core.touchConnectionDiscovery,
    getConnection: core.getConnection,
    findConnectionBySubjectHashes: core.findConnectionBySubjectHashes,
    confirmConnection: core.confirmConnection,
    markConnectionHealth: core.markConnectionHealth,
    listCalendars: core.listCalendars,
    replaceCalendars: core.replaceCalendars,
    setCalendarSelected: core.setCalendarSelected,
    setCalendarSelectedByHash: core.setCalendarSelectedByHash,
    setCalendarPreferencesByHash: core.setCalendarPreferencesByHash,
    prepareDisconnect: core.prepareDisconnect,
    purgeConnection: core.purgeConnection
  };
}

export type CalendarConnectionRepository = ReturnType<typeof calendarConnectionRepository>;
