import {
  azureDevOpsRouteError,
  azureDevOpsSession,
  noStoreAzureDevOpsResponse
} from "@/lib/azure-devops-integration-route";
import { createAzureDevOpsIntegrationService } from "@/lib/azure-devops-integration-service";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";

type RouteContext = { params: Promise<{ accountId: string }> };

async function handlePost(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await azureDevOpsSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarAuthorization,
      ownerId: session.ownerId
    });
    const result = await createAzureDevOpsIntegrationService().beginAuthorization({
      ...session,
      connectionId: (await context.params).accountId
    });
    return noStoreAzureDevOpsResponse(
      new Response(null, { status: 303, headers: { Location: result.authorizationUrl } })
    );
  } catch (error) {
    return azureDevOpsRouteError(error);
  }
}

export const POST = withRouteTelemetry(
  {
    route: "/api/integrations/azure-devops/accounts/[accountId]/reconnect",
    noStore: true
  },
  handlePost
);
