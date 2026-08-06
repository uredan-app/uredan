import { getTimelineInputSchema, setTaskTimelineInputSchema } from "@uredan/application";

import {
  getReadableBrowserTaskApplication,
  prepareBrowserTaskApplicationMutation
} from "@/lib/task-application-server";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";
import { taskSystemRouteError } from "@/lib/task-system-server";

export async function GET(request: Request): Promise<Response> {
  try {
    const input = getTimelineInputSchema.parse({
      date: new URL(request.url).searchParams.get("date")
    });
    if (isMockAuthMode()) return Response.json({ date: input.date, entries: [] });
    const browser = await getReadableBrowserTaskApplication(request.headers);
    return Response.json(await browser.application.getTimeline(browser.principal, input), {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}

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
    const input = setTaskTimelineInputSchema.parse(await request.json());
    const browser = await prepareBrowserTaskApplicationMutation(request);
    return Response.json(await browser.application.setTimeline(browser.principal, input), {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
