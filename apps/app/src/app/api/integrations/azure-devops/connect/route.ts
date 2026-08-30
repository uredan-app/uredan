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

async function handlePost(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await azureDevOpsSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarAuthorization,
      ownerId: session.ownerId
    });
    const search = new URL(request.url).searchParams;
    if (
      [...search.keys()].some((key) => key !== "intent") ||
      search.getAll("intent").length > 1 ||
      (search.has("intent") && search.get("intent") !== "repair_permissions")
    ) {
      throw new AzureDevOpsIntegrationServiceError("invalid_request", "Invalid connect intent.");
    }
    const result = await createAzureDevOpsIntegrationService().beginAuthorization({
      ...session,
      forceConsent: search.get("intent") === "repair_permissions"
    });
    return noStoreAzureDevOpsResponse(
      new Response(null, { status: 303, headers: { Location: result.authorizationUrl } })
    );
  } catch (error) {
    return azureDevOpsRouteError(error);
  }
}

export const POST = withRouteTelemetry(
  { route: "/api/integrations/azure-devops/connect", noStore: true },
  handlePost
);
