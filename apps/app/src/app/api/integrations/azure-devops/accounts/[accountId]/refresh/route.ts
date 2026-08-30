import {
  azureDevOpsRouteError,
  azureDevOpsSession,
  noStoreAzureDevOpsResponse
} from "@/lib/azure-devops-integration-route";
import {
  AzureDevOpsIntegrationServiceError,
  createAzureDevOpsIntegrationService
} from "@/lib/azure-devops-integration-service";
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
      policy: rateLimitPolicies.calendarMutation,
      ownerId: session.ownerId
    });
    if (!session.canWrite) {
      throw new AzureDevOpsIntegrationServiceError("read_only", "The planner is read-only.");
    }
    const result = await createAzureDevOpsIntegrationService().refresh(
      session.ownerId,
      (await context.params).accountId
    );
    return noStoreAzureDevOpsResponse(
      Response.json(result, { status: result.coalesced ? 202 : 200 })
    );
  } catch (error) {
    return azureDevOpsRouteError(error);
  }
}

export const POST = withRouteTelemetry(
  {
    route: "/api/integrations/azure-devops/accounts/[accountId]/refresh",
    noStore: true
  },
  handlePost
);
