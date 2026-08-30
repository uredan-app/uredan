import {
  azureDevOpsRouteError,
  azureDevOpsSession,
  azureDevOpsJsonBody,
  noStoreAzureDevOpsResponse
} from "@/lib/azure-devops-integration-route";
import {
  AzureDevOpsIntegrationServiceError,
  createAzureDevOpsIntegrationService
} from "@/lib/azure-devops-integration-service";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";

type RouteContext = { params: Promise<{ accountId: string; resourceId: string }> };

async function handlePatch(request: Request, context: RouteContext): Promise<Response> {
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
    const params = await context.params;
    const result = await createAzureDevOpsIntegrationService().setResourceSelection(
      session.ownerId,
      params.accountId,
      params.resourceId,
      await azureDevOpsJsonBody(request)
    );
    return noStoreAzureDevOpsResponse(Response.json(result));
  } catch (error) {
    return azureDevOpsRouteError(error);
  }
}

export const PATCH = withRouteTelemetry(
  {
    route: "/api/integrations/azure-devops/accounts/[accountId]/resources/[resourceId]",
    noStore: true
  },
  handlePatch
);
