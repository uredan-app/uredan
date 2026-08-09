import { assertSameOrigin } from "@/lib/http";
import { createCalendarIntegrationService } from "@/lib/calendar-integration-service";
import {
  calendarAuthorizationForm,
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
      policy: rateLimitPolicies.calendarAuthorization,
      ownerId: session.ownerId
    });
    const form = await calendarAuthorizationForm(request);
    const authorizationUrl = await createCalendarIntegrationService().beginAuthorization({
      ownerId: session.ownerId,
      sessionId: session.sessionId,
      returnTo: form.returnTo,
      reconnectConnectionId: (await context.params).accountId,
      canWrite: session.canWrite
    });
    return noStoreCalendarResponse(
      new Response(null, {
        status: 303,
        headers: { Location: authorizationUrl.toString() }
      })
    );
  } catch (error) {
    return calendarRouteError(error);
  }
}
