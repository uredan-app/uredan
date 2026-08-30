import {
  azureDevOpsRouteError,
  azureDevOpsSession,
  noStoreAzureDevOpsResponse
} from "@/lib/azure-devops-integration-route";
import { createAzureDevOpsIntegrationService } from "@/lib/azure-devops-integration-service";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";

async function handleGet(request: Request): Promise<Response> {
  try {
    const session = await azureDevOpsSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarRead,
      ownerId: session.ownerId
    });
    return noStoreAzureDevOpsResponse(
      Response.json(
        await createAzureDevOpsIntegrationService().accounts(session.ownerId, !session.canWrite)
      )
    );
  } catch (error) {
    return azureDevOpsRouteError(error);
  }
}

export const GET = withRouteTelemetry(
  { route: "/api/integrations/azure-devops/accounts", noStore: true },
  handleGet
);
