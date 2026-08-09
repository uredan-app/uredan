import { assertSameOrigin } from "@/lib/http";
import { createCalendarIntegrationService } from "@/lib/calendar-integration-service";
import {
  calendarRouteError,
  calendarSession,
  noStoreCalendarResponse
} from "@/lib/calendar-integration-route";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

type RouteContext = { params: Promise<{ accountId: string }> };

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await calendarSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarMutation,
      ownerId: session.ownerId
    });
    const result = await createCalendarIntegrationService().disconnect(
      session.ownerId,
      (await context.params).accountId
    );
    return noStoreCalendarResponse(Response.json(result));
  } catch (error) {
    return calendarRouteError(error);
  }
}
