export const googleCalendarTestConfig = {
  clientId: "google-client.apps.googleusercontent.com",
  clientSecret: "google-client-secret",
  redirectUri: "https://app.uredan.test/api/integrations/google-calendar/callback"
};

export function googleCalendarJsonResponse(value: unknown, status = 200): Response {
  return Response.json(value, { status });
}
