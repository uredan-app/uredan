import { createGithubWorkSourceService } from "@/lib/github-work-source-service";
import {
  githubRouteError,
  githubSession,
  noStoreGithubResponse
} from "@/lib/github-integration-route";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await githubSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarRead,
      ownerId: session.ownerId
    });
    return noStoreGithubResponse(
      Response.json(
        await createGithubWorkSourceService().accounts(session.ownerId, !session.canWrite)
      )
    );
  } catch (error) {
    return githubRouteError(error);
  }
}
