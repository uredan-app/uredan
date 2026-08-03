import {
  weeklyReviewCompleteInputSchema,
  weeklyReviewCompleteOutputSchema
} from "@uredan/application";

import { applicationRouteError, getBrowserApplicationRuntime } from "@/lib/application-server";
import { assertSameOrigin, routeError } from "@/lib/http";
import { PlannerAuthenticationError } from "@/lib/planner-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";
import {
  WEEKLY_REVIEW_MOCK_COOKIE_MAX_AGE,
  WEEKLY_REVIEW_MOCK_COOKIE_NAME
} from "@/lib/weekly-review";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function invalidReviewResponse(): Response {
  return Response.json(
    { error: "Reload Planner to continue the current weekly review." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();

    const body = await request.json().catch(() => undefined);
    const input = weeklyReviewCompleteInputSchema.safeParse(body);
    if (!input.success) return invalidReviewResponse();

    if (isMockAuthMode()) {
      const output = weeklyReviewCompleteOutputSchema.parse({
        completedWeekStart: input.data.reviewWeekStart
      });
      const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
      return Response.json(output, {
        headers: {
          "Cache-Control": "no-store",
          "Set-Cookie": `${WEEKLY_REVIEW_MOCK_COOKIE_NAME}=${encodeURIComponent(output.completedWeekStart)}; Path=/; Max-Age=${WEEKLY_REVIEW_MOCK_COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax${secure}`
        }
      });
    }

    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.accountPreferenceMutation,
      ownerId: session.user.id
    });
    const runtime = await getBrowserApplicationRuntime(request.headers);
    const output = await runtime.application.completeWeeklyReview(runtime.principal, input.data);
    return Response.json(output, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    return applicationRouteError(error) ?? routeError(error);
  }
}
