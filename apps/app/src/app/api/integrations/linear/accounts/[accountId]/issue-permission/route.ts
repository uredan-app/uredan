import { assertSameOrigin } from "@/lib/http";
import {
  linearRouteError,
  linearSession,
  noStoreLinearResponse
} from "@/lib/linear-integration-route";
import { createLinearIntegrationService } from "@/lib/linear-integration-service";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";

type RouteContext = { params: Promise<{ accountId: string }> };
async function handlePost(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await linearSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.linearAuthorization,
      ownerId: session.ownerId
    });
    const result = await createLinearIntegrationService().beginAuthorization({
      ...session,
      connectionId: (await context.params).accountId,
      enableCreate: true
    });
    return noStoreLinearResponse(
      new Response(null, { status: 303, headers: { Location: result.authorizationUrl } })
    );
  } catch (error) {
    return linearRouteError(error);
  }
}

export const POST = withRouteTelemetry(
  { route: "/api/integrations/linear/accounts/[accountId]/issue-permission", noStore: true },
  handlePost
);
