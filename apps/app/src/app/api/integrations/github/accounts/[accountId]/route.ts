import { createGithubWorkSourceService } from "@/lib/github-work-source-service";
import {
  githubRouteError,
  githubSession,
  noStoreGithubResponse
} from "@/lib/github-integration-route";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

type RouteContext = { params: Promise<{ accountId: string }> };

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await githubSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarMutation,
      ownerId: session.ownerId
    });
    const result = await createGithubWorkSourceService().disconnect(
      session.ownerId,
      (await context.params).accountId
    );
    return noStoreGithubResponse(Response.json({ disconnected: true, ...result }));
  } catch (error) {
    return githubRouteError(error);
  }
}
