import { updateWorkingHoursInputSchema } from "@uredan/application";

import { getReadableBrowserTaskApplication } from "@/lib/task-application-server";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";
import { taskSystemRouteError } from "@/lib/task-system-server";

const defaults = { workingHours: { startMinutes: 540, endMinutes: 1020 } };

export async function GET(request: Request): Promise<Response> {
  try {
    if (isMockAuthMode()) return Response.json(defaults);
    const browser = await getReadableBrowserTaskApplication(request.headers);
    return Response.json(await browser.application.getWorkingHours(browser.principal, {}), {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const input = updateWorkingHoursInputSchema.parse(await request.json());
    if (isMockAuthMode()) return Response.json({ workingHours: input });
    const session = await getViewerSession(request.headers);
    if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.accountPreferenceMutation,
      ownerId: session.user.id
    });
    const browser = await getReadableBrowserTaskApplication(request.headers);
    return Response.json(await browser.application.updateWorkingHours(browser.principal, input), {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
