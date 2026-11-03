import { slackAuthorizationInputV1Schema } from "@uredan/application";

import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";
import { slackRedirect, slackRouteError, slackSession } from "@/lib/slack-integration-route";
import {
  createSlackIntegrationService,
  SlackIntegrationServiceError
} from "@/lib/slack-integration-service";

async function handlePost(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await slackSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.slackAuthorization,
      ownerId: session.ownerId
    });
    // Settings submits a native form; only the intent is accepted.
    const form = await request.formData().catch(() => null);
    const input = slackAuthorizationInputV1Schema.safeParse({
      intent: form?.get("intent") ?? "install"
    });
    if (!input.success) {
      throw new SlackIntegrationServiceError("invalid_request", "The request was not valid.");
    }
    const result = await createSlackIntegrationService().beginAuthorization({
      ...session,
      intent: input.data.intent
    });
    return slackRedirect(result.authorizationUrl);
  } catch (error) {
    return slackRouteError(error);
  }
}

export const POST = withRouteTelemetry(
  { route: "/api/integrations/slack/connect", noStore: true },
  handlePost
);
