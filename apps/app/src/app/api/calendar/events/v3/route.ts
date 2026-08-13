import { getBrowserCalendarApplication } from "@/lib/calendar-application-server";
import { resolveCalendarIntegrationRolloutState } from "@/lib/calendar-integration-config";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

import { calendarRouteError, noStore, parseQuery } from "../route";

export async function GET(request: Request): Promise<Response> {
  try {
    const runtime = await getBrowserCalendarApplication(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarRead,
      ownerId: runtime.ownerId
    });
    if (!resolveCalendarIntegrationRolloutState().enabled) {
      return noStore(Response.json({ error: "Not found." }, { status: 404 }));
    }
    const output = await runtime.application.listEventsV3(runtime.principal, parseQuery(request));
    return noStore(Response.json(output));
  } catch (error) {
    return noStore(calendarRouteError(error));
  }
}
