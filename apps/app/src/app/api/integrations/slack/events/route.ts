import { BoundedRequestBodyError, boundedRequestText } from "@/lib/bounded-request-body";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { annotateRouteTelemetry, withRouteTelemetry } from "@/lib/route-telemetry";
import { noStoreSlackResponse, slackRouteError } from "@/lib/slack-integration-route";
import {
  createSlackIntegrationService,
  SlackIntegrationServiceError
} from "@/lib/slack-integration-service";

const MAX_EVENT_BYTES = 64 * 1024;

/**
 * Signed Slack Events API delivery. The raw body is verified before parsing,
 * and only installation lifecycle events change local state.
 */
async function handlePost(request: Request): Promise<Response> {
  try {
    annotateRouteTelemetry({ provider: "slack" });
    await enforceRateLimit({ request, policy: rateLimitPolicies.slackProviderIngress });
    let rawBody: Uint8Array;
    try {
      rawBody = new TextEncoder().encode(await boundedRequestText(request, MAX_EVENT_BYTES));
    } catch (error) {
      if (error instanceof BoundedRequestBodyError) {
        throw new SlackIntegrationServiceError("invalid_request", "The request was not valid.");
      }
      throw error;
    }
    const result = await createSlackIntegrationService().handleProviderEvent({
      rawBody,
      headers: request.headers
    });
    return noStoreSlackResponse(
      result.kind === "challenge"
        ? Response.json({ challenge: result.challenge })
        : new Response(null, { status: 204 })
    );
  } catch (error) {
    return slackRouteError(error);
  }
}

export const POST = withRouteTelemetry(
  { route: "/api/integrations/slack/events", noStore: true },
  handlePost
);
