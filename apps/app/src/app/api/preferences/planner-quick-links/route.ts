import {
  updatePlannerQuickLinksInputSchema,
  type PlannerQuickLinksPreference
} from "@uredan/application";

import { assertSameOrigin } from "@/lib/http";
import { PlannerAuthenticationError } from "@/lib/planner-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";
import { getReadableBrowserTaskApplication, taskSystemRouteError } from "@/lib/task-server";

const defaultPlannerQuickLinksPreference: PlannerQuickLinksPreference = {
  version: 1,
  items: [
    { id: "smart:all", dividerAbove: false, displayEmptyDays: true },
    { id: "smart:today", dividerAbove: false, displayEmptyDays: true },
    { id: "smart:important", dividerAbove: false, displayEmptyDays: true },
    { id: "source:braindump", dividerAbove: false, displayEmptyDays: true }
  ],
  visible: true
};

function invalidPlannerQuickLinksResponse(): Response {
  return Response.json(
    { error: "Choose valid, unique Planner quick links and options." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );
}

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();

    if (isMockAuthMode()) {
      return Response.json(
        { configured: false, preference: defaultPlannerQuickLinksPreference },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const browser = await getReadableBrowserTaskApplication(request.headers);
    const result = await browser.application.getPlannerQuickLinks(browser.principal, {});
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}

export async function PATCH(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();

    const body = await request.json().catch(() => undefined);
    const input = updatePlannerQuickLinksInputSchema.safeParse(body);
    if (!input.success) return invalidPlannerQuickLinksResponse();

    if (isMockAuthMode()) {
      return Response.json(
        { configured: true, preference: input.data.preference },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.accountPreferenceMutation,
      ownerId: session.user.id
    });
    const browser = await getReadableBrowserTaskApplication(request.headers);
    const result = await browser.application.updatePlannerQuickLinks(browser.principal, input.data);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
