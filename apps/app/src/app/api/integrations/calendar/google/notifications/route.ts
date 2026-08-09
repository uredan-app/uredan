import { resolveCalendarIntegrationConfig } from "@/lib/calendar-integration-config";
import { createCalendarIntegrationService } from "@/lib/calendar-integration-service";
import {
  assertBodylessCalendarNotification,
  calendarRouteError,
  noStoreCalendarResponse
} from "@/lib/calendar-integration-route";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

export async function POST(request: Request): Promise<Response> {
  try {
    const config = resolveCalendarIntegrationConfig();
    if (!config.googleEnabled || config.google.mode !== "live") {
      return noStoreCalendarResponse(Response.json({ error: "Not found." }, { status: 404 }));
    }
    assertBodylessCalendarNotification(request);
    await enforceRateLimit({ request, policy: rateLimitPolicies.calendarNotification });
    await createCalendarIntegrationService().notification(request.headers);
    return noStoreCalendarResponse(new Response(null, { status: 204 }));
  } catch (error) {
    return calendarRouteError(error);
  }
}
