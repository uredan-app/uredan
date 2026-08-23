// Compatibility facade: existing routes and Settings imports remain stable
// while orchestration concerns are composed from explicit injected modules.
export {
  beginCalendarConnectionsForAccountDeletion,
  clearCalendarConnectionsForAccountDeletion,
  createCalendarIntegrationService,
  getCalendarAccountsState,
  revokeCalendarConnectionsForAccountDeletion
} from "./calendar-integration-service/facade";
export {
  CalendarIntegrationServiceError,
  type CalendarAccountsState,
  type CalendarAuthorizationFailure,
  type CalendarIntegrationServiceOptions,
  type CalendarLifecycleRepository,
  type CalendarOAuthOutcome,
  type CalendarSettingsAccount,
  type CalendarSettingsCalendar,
  type CalendarWatchSetupFailure
} from "./calendar-integration-service/shared";
