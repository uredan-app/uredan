import { randomUUID } from "node:crypto";

import { z } from "zod";

import { getBrowserCalendarApplication } from "@/lib/calendar-application-server";
import { resolveCalendarIntegrationRolloutState } from "@/lib/calendar-integration-config";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

import { calendarRouteError, noStore } from "../../route";

type RouteContext = { params: Promise<{ eventId: string }> };

const bodySchema = z.object({ visible: z.boolean(), mutationId: z.uuid().optional() }).strict();

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const runtime = await getBrowserCalendarApplication(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarMutation,
      ownerId: runtime.ownerId
    });
    if (!resolveCalendarIntegrationRolloutState().enabled) {
      return noStore(Response.json({ error: "Not found." }, { status: 404 }));
    }
    const { visible, mutationId = randomUUID() } = bodySchema.parse(await request.json());
    const eventId = z.uuid().parse((await context.params).eventId);
    const output = await runtime.application.setPlannerVisibility(runtime.principal, {
      mutationId,
      eventId,
      visible
    });
    return noStore(Response.json(output));
  } catch (error) {
    return noStore(calendarRouteError(error));
  }
}
