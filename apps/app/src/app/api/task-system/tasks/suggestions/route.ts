import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getReadableBrowserTaskApplication } from "@/lib/task-application-server";
import { taskSystemRouteError } from "@/lib/task-system-server";

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const browser = await getReadableBrowserTaskApplication(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.taskAiSuggestion,
      ownerId: browser.principal.ownerId
    });
    const result = await browser.application.suggest(browser.principal, await request.json());
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
