import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { gmailRouteError, gmailSession, noStoreGmailResponse } from "@/lib/gmail-integration-route";
import { createGmailIntegrationService } from "@/lib/gmail-integration-service";
import { withRouteTelemetry } from "@/lib/route-telemetry";

async function handlePost(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await gmailSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.gmailAuthorization,
      ownerId: session.ownerId
    });
    const result = await createGmailIntegrationService().beginAuthorization(session);
    return noStoreGmailResponse(
      new Response(null, { status: 303, headers: { Location: result.authorizationUrl } })
    );
  } catch (error) {
    return gmailRouteError(error);
  }
}

export const POST = withRouteTelemetry(
  { route: "/api/integrations/gmail/connect", noStore: true },
  handlePost
);
