// Compatibility facade: existing routes and tests keep this import path while
// provider concerns live in independently injectable modules below.
export {
  GOOGLE_CALENDAR_SCOPES,
  GoogleCalendarProviderError,
  type GoogleCalendarIdentity,
  type GoogleCalendarListItem,
  type GoogleCalendarOAuthConfiguration,
  type GoogleCalendarTokenGrant,
  type GoogleCalendarWatchChannel,
  type GoogleEventsPage,
  type NormalizedGoogleCalendarEvent
} from "./google-calendar-provider/contracts";
export {
  listGoogleCalendarEventsPage,
  listGoogleCalendars
} from "./google-calendar-provider/calendar-transport";
export { normalizeGoogleCalendarEvent } from "./google-calendar-provider/event-normalization";
export {
  buildGoogleCalendarAuthorizationUrl,
  createGoogleCalendarIdTokenVerifier,
  exchangeGoogleCalendarAuthorizationCode,
  googleCalendarPkceChallenge,
  refreshGoogleCalendarAccessToken,
  revokeGoogleCalendarToken
} from "./google-calendar-provider/oauth-client";
export {
  createGoogleCalendarWatch,
  stopGoogleCalendarWatch,
  validateGoogleCalendarNotification
} from "./google-calendar-provider/watch-transport";
