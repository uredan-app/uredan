import { correctCompletedTimelineInputSchema } from "@uredan/application";

import { prepareBrowserTaskApplicationMutation, taskSystemRouteError } from "@/lib/task-server";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

export async function PATCH(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    if (isMockAuthMode()) {
      return Response.json(
        { error: "Mock planner changes are saved in this browser." },
        { status: 409 }
      );
    }
    const session = await getViewerSession(request.headers);
    if (!session) return Response.json({ error: "Sign in to continue." }, { status: 401 });
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.taskMutation,
      ownerId: session.user.id
    });
    const input = correctCompletedTimelineInputSchema.parse(await request.json());
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const result = await browser.application.correctCompletedTimeline(browser.principal, input);
    return Response.json(
      { task: browser.serializeTask(result.task) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
