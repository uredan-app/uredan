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

async function handleDelete(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await azureDevOpsSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarMutation,
      ownerId: session.ownerId
    });
    const result = await createAzureDevOpsIntegrationService().disconnect(
      session.ownerId,
      (await context.params).accountId
    );
    return noStoreAzureDevOpsResponse(Response.json({ disconnected: true, ...result }));
  } catch (error) {
    return azureDevOpsRouteError(error);
  }
}

export const DELETE = withRouteTelemetry(
  { route: "/api/integrations/azure-devops/accounts/[accountId]", noStore: true },
  handleDelete
);
