import { assertSameOrigin } from "@/lib/http";
import { createCalendarIntegrationService } from "@/lib/calendar-integration-service";
import {
  assertBodylessCalendarAction,
  calendarRouteError,
  calendarWritableSession,
  noStoreCalendarResponse
} from "@/lib/calendar-integration-route";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

type RouteContext = { params: Promise<{ accountId: string }> };

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await calendarWritableSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarMutation,
      ownerId: session.ownerId
    });
    assertBodylessCalendarAction(request);
    const account = await createCalendarIntegrationService().retryConnection({
      ownerId: session.ownerId,
      connectionId: (await context.params).accountId,
      canWrite: session.canWrite
    });
    return noStoreCalendarResponse(Response.json({ account }));
  } catch (error) {
    return calendarRouteError(error);
  }
}
