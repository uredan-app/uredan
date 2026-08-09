import { createCalendarIntegrationService } from "@/lib/calendar-integration-service";
import {
  calendarRouteError,
  calendarWritableSession,
  noStoreCalendarResponse
} from "@/lib/calendar-integration-route";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await calendarWritableSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarRead,
      ownerId: session.ownerId
    });
    const state = await createCalendarIntegrationService().accounts(
      session.ownerId,
      !session.canWrite
    );
    return noStoreCalendarResponse(Response.json(state));
  } catch (error) {
    return calendarRouteError(error);
  }
}
