import { createGithubWorkSourceService } from "@/lib/github-work-source-service";
import {
  githubRouteError,
  githubSession,
  noStoreGithubResponse
} from "@/lib/github-integration-route";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

type RouteContext = { params: Promise<{ accountId: string }> };

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await githubSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarAuthorization,
      ownerId: session.ownerId
    });
    const result = await createGithubWorkSourceService().beginAuthorization({
      ...session,
      connectionId: (await context.params).accountId
    });
    return noStoreGithubResponse(
      new Response(null, {
        status: 303,
        headers: { Location: result.authorizationUrl, "Set-Cookie": result.setCookie }
      })
    );
  } catch (error) {
    return githubRouteError(error);
  }
}
