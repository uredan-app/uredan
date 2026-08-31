import { gmailRouteError, gmailSession, noStoreGmailResponse } from "@/lib/gmail-integration-route";
import { createGmailIntegrationService } from "@/lib/gmail-integration-service";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";

type RouteContext = { params: Promise<{ accountId: string }> };

async function handlePost(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await gmailSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.gmailAuthorization,
      ownerId: session.ownerId
    });
    const result = await createGmailIntegrationService().beginAuthorization({
      ...session,
      connectionId: (await context.params).accountId,
      enableDraft: true
    });
    return noStoreGmailResponse(
      new Response(null, { status: 303, headers: { Location: result.authorizationUrl } })
    );
  } catch (error) {
    return gmailRouteError(error);
  }
}

export const POST = withRouteTelemetry(
  {
    route: "/api/integrations/gmail/accounts/[accountId]/draft-permission",
    noStore: true
  },
  handlePost
);
