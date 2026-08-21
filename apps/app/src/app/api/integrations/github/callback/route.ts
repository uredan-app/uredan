import {
  clearGithubOauthCookie,
  createGithubWorkSourceService,
  githubOauthCookie
} from "@/lib/github-work-source-service";
import {
  githubOutcomeRedirect,
  githubRouteError,
  githubSession
} from "@/lib/github-integration-route";
import { resolveWorkSourceConfig } from "@/lib/work-source-config";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

const githubOauthIssuer = "https://github.com/login/oauth";
const accepted = new Set(["iss", "state", "code", "error", "error_description"]);

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await githubSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarAuthorization,
      ownerId: session.ownerId
    });
    const search = new URL(request.url).searchParams;
    if (
      [...search.keys()].some((key) => !accepted.has(key)) ||
      search.getAll("iss").length !== 1 ||
      search.get("iss") !== githubOauthIssuer ||
      search.getAll("state").length !== 1 ||
      search.getAll("code").length > 1 ||
      search.getAll("error").length > 1 ||
      Boolean(search.get("code")) === Boolean(search.get("error")) ||
      [...search.values()].some((value) => value.length > 4_096)
    ) {
      return githubOutcomeRedirect(
        { kind: "error", accountId: null },
        clearGithubOauthCookie(new URL(request.url).protocol === "https:")
      );
    }
    const state = search.get("state");
    const outcome = state
      ? await createGithubWorkSourceService().completeAuthorization({
          ownerId: session.ownerId,
          sessionId: session.sessionId,
          state,
          code: search.get("code"),
          error: search.get("error"),
          oauthCookie: githubOauthCookie(request)
        })
      : { kind: "error" as const, accountId: null };
    return githubOutcomeRedirect(
      outcome,
      clearGithubOauthCookie(resolveWorkSourceConfig().appOrigin.startsWith("https://"))
    );
  } catch (error) {
    return githubRouteError(error);
  }
}
