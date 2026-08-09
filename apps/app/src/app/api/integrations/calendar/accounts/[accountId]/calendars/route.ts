import { z } from "zod";

import { assertSameOrigin } from "@/lib/http";
import { createCalendarIntegrationService } from "@/lib/calendar-integration-service";
import {
  calendarJsonBody,
  calendarRouteError,
  calendarWritableSession,
  noStoreCalendarResponse
} from "@/lib/calendar-integration-route";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

const selectionSchema = z
  .object({
    calendarId: z.string().regex(/^[a-f0-9]{64}$/),
    selected: z.boolean()
  })
  .strict();

type RouteContext = { params: Promise<{ accountId: string }> };

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await calendarWritableSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarMutation,
      ownerId: session.ownerId
    });
    const input = selectionSchema.parse(await calendarJsonBody(request));
    const result = await createCalendarIntegrationService().selectCalendar({
      ownerId: session.ownerId,
      connectionId: (await context.params).accountId,
      calendarId: input.calendarId,
      selected: input.selected,
      canWrite: session.canWrite
    });
    return noStoreCalendarResponse(Response.json(result));
  } catch (error) {
    return calendarRouteError(error);
  }
}
