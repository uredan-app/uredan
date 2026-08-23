import { refreshToken, type CalendarConnection, type CalendarIntegrationContext } from "./shared";

export function createCalendarProviderAccess(context: CalendarIntegrationContext) {
  const { provider, configuration } = context;

  return async function accessTokenForConnection(
    connection: CalendarConnection,
    now: Date
  ): Promise<string> {
    const refreshed = await provider.refresh({
      refreshToken: refreshToken(connection, configuration()),
      now
    });
    return refreshed.accessToken;
  };
}
