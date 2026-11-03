import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";
import { slackOutcomeRedirect, slackRouteError, slackSession } from "@/lib/slack-integration-route";
import { createSlackIntegrationService } from "@/lib/slack-integration-service";

const acceptedKeys = new Set(["state", "code", "error"]);

function callbackQuery(request: Request) {
  const search = new URL(request.url).searchParams;
  if (
    [...search.keys()].some((key) => !acceptedKeys.has(key)) ||
    search.getAll("state").length !== 1 ||
    search.getAll("code").length > 1 ||
    search.getAll("error").length > 1 ||
    Boolean(search.get("code")) === Boolean(search.get("error")) ||
    [...search.values()].some((value) => value.length > 512)
  ) {
    return null;
  }
  const state = search.get("state");
  return state ? { state, code: search.get("code"), error: search.get("error") } : null;
}

async function handleGet(request: Request): Promise<Response> {
  try {
    const session = await slackSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.slackAuthorization,
      ownerId: session.ownerId
    });
    const query = callbackQuery(request);
    if (!query) return slackOutcomeRedirect({ kind: "error", bindingId: null });
    return slackOutcomeRedirect(
      await createSlackIntegrationService().completeAuthorization({ ...session, ...query })
    );
  } catch (error) {
    return slackRouteError(error);
  }
}

export const GET = withRouteTelemetry(
  { route: "/api/integrations/slack/callback", noStore: true },
  handleGet
);
