import {
  dateOnlySchema,
  updateDailyPlanningInputSchema,
  updateDailyPlanningOutputSchema
} from "@uredan/application";

import {
  DAILY_PLANNING_MOCK_COOKIE_MAX_AGE,
  DAILY_PLANNING_MOCK_COOKIE_NAME,
  parseMockDailyPlanningSession,
  serializeMockDailyPlanningSession
} from "@/lib/daily-planning";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";
import {
  getReadableBrowserTaskApplication,
  prepareBrowserTaskApplicationMutation,
  taskSystemRouteError
} from "@/lib/task-server";

export async function GET(request: Request): Promise<Response> {
  try {
    if (isMockAuthMode()) {
      const localDate = dateOnlySchema.parse(
        new URL(request.url).searchParams.get("date") ?? "2026-07-27"
      );
      return Response.json({
        localDate,
        session: parseMockDailyPlanningSession(request.headers.get("cookie"), localDate)
      });
    }
    const browser = await getReadableBrowserTaskApplication(request.headers);
    return Response.json(await browser.application.getDailyPlanning(browser.principal, {}), {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const input = updateDailyPlanningInputSchema.parse(await request.json());
    const viewer = await getViewerSession(request.headers);
    if (!viewer) return Response.json({ error: "Sign in to continue." }, { status: 401 });

    if (isMockAuthMode()) {
      const localDate = dateOnlySchema.parse(
        new URL(request.url).searchParams.get("date") ?? "2026-07-27"
      );
      const current = parseMockDailyPlanningSession(request.headers.get("cookie"), localDate);
      if (
        (current?.completedAt && !input.completed) ||
        (!current?.completedAt &&
          input.expectedVersion !== undefined &&
          input.expectedVersion !== current?.version)
      ) {
        return Response.json(
          { error: "Daily planning changed elsewhere. Reload it before continuing." },
          { status: 409 }
        );
      }
      const session =
        current?.completedAt && input.completed
          ? current
          : current && input.expectedVersion === undefined
            ? current
            : {
                localDate,
                currentStep: input.currentStep,
                completedAt: input.completed ? new Date().toISOString() : null,
                version: current ? current.version + 1 : 1
              };
      const output = updateDailyPlanningOutputSchema.parse({ session });
      const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
      return Response.json(output, {
        headers: {
          "Cache-Control": "no-store",
          "Set-Cookie": `${DAILY_PLANNING_MOCK_COOKIE_NAME}=${serializeMockDailyPlanningSession(output.session)}; Path=/; Max-Age=${DAILY_PLANNING_MOCK_COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax${secure}`
        }
      });
    }

    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.accountPreferenceMutation,
      ownerId: viewer.user.id
    });
    const browser = await prepareBrowserTaskApplicationMutation(request);
    return Response.json(await browser.application.updateDailyPlanning(browser.principal, input), {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
