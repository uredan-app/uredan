import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";
import { slackRedirect, slackRouteError, slackSession } from "@/lib/slack-integration-route";
import { createSlackIntegrationService } from "@/lib/slack-integration-service";

type RouteContext = { params: Promise<{ bindingId: string }> };

async function handlePost(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await slackSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.slackAuthorization,
      ownerId: session.ownerId
    });
    const result = await createSlackIntegrationService().beginAuthorization({
      ...session,
      intent: "reconnect",
      bindingId: (await context.params).bindingId
    });
    return slackRedirect(result.authorizationUrl);
  } catch (error) {
    return slackRouteError(error);
  }
}

export const POST = withRouteTelemetry(
  { route: "/api/integrations/slack/accounts/[bindingId]/reconnect", noStore: true },
  handlePost
);
