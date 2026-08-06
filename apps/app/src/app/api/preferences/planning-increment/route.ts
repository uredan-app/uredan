import { updatePlanningIncrementInputSchema } from "@uredan/application";

import { getReadableBrowserTaskApplication } from "@/lib/task-application-server";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";
import { taskSystemRouteError } from "@/lib/task-system-server";

const defaults = { planningIncrementMinutes: 5 as const };

export async function GET(request: Request): Promise<Response> {
  try {
    if (isMockAuthMode()) return Response.json(defaults);
    const browser = await getReadableBrowserTaskApplication(request.headers);
    return Response.json(await browser.application.getPlanningIncrement(browser.principal, {}), {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const input = updatePlanningIncrementInputSchema.parse(await request.json());
    if (isMockAuthMode()) return Response.json(input);
    const session = await getViewerSession(request.headers);
    if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.accountPreferenceMutation,
      ownerId: session.user.id
    });
    const browser = await getReadableBrowserTaskApplication(request.headers);
    return Response.json(
      await browser.application.updatePlanningIncrement(browser.principal, input),
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
