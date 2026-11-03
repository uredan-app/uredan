import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";
import { noStoreSlackResponse, slackRouteError, slackSession } from "@/lib/slack-integration-route";
import { createSlackIntegrationService } from "@/lib/slack-integration-service";

async function handleGet(request: Request): Promise<Response> {
  try {
    const session = await slackSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.slackRead,
      ownerId: session.ownerId
    });
    return noStoreSlackResponse(
      Response.json(
        await createSlackIntegrationService().accounts(session.ownerId, !session.canWrite)
      )
    );
  } catch (error) {
    return slackRouteError(error);
  }
}

export const GET = withRouteTelemetry(
  { route: "/api/integrations/slack/accounts", noStore: true },
  handleGet
);
