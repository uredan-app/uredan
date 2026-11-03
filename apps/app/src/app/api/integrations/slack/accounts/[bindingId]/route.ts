import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";
import { noStoreSlackResponse, slackRouteError, slackSession } from "@/lib/slack-integration-route";
import { createSlackIntegrationService } from "@/lib/slack-integration-service";

type RouteContext = { params: Promise<{ bindingId: string }> };

async function handleDelete(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await slackSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.slackMutation,
      ownerId: session.ownerId
    });
    // Disconnect stays available while read-only so an owner can always
    // remove provider authority.
    const result = await createSlackIntegrationService().disconnect(
      session.ownerId,
      (await context.params).bindingId
    );
    return noStoreSlackResponse(Response.json({ disconnected: true, ...result }));
  } catch (error) {
    return slackRouteError(error);
  }
}

export const DELETE = withRouteTelemetry(
  { route: "/api/integrations/slack/accounts/[bindingId]", noStore: true },
  handleDelete
);
