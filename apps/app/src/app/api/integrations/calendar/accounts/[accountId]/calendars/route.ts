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

const calendarIdSchema = z.string().regex(/^[a-f0-9]{64}$/);
const mutationSchema = z.union([
  z.object({ calendarId: calendarIdSchema, selected: z.boolean() }).strict(),
  z
    .object({
      calendarId: calendarIdSchema,
      displayLabel: z.string().trim().min(1).max(500).nullable(),
      displayColor: z
        .string()
        .regex(/^#[0-9A-F]{6}$/)
        .nullable()
    })
    .strict()
]);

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
    const input = mutationSchema.parse(await calendarJsonBody(request));
    const connectionId = (await context.params).accountId;
    const service = createCalendarIntegrationService();
    const result =
      "selected" in input
        ? await service.selectCalendar({
            ownerId: session.ownerId,
            connectionId,
            calendarId: input.calendarId,
            selected: input.selected,
            canWrite: session.canWrite
          })
        : await service.updateCalendarPreferences({
            ownerId: session.ownerId,
            connectionId,
            calendarId: input.calendarId,
            displayLabel: input.displayLabel,
            displayColor: input.displayColor,
            canWrite: session.canWrite
          });
    return noStoreCalendarResponse(Response.json(result));
  } catch (error) {
    return calendarRouteError(error);
  }
}
