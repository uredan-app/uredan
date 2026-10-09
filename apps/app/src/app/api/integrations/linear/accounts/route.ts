import {
  linearRouteError,
  linearSession,
  noStoreLinearResponse
} from "@/lib/linear-integration-route";
import { createLinearIntegrationService } from "@/lib/linear-integration-service";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";

async function handleGet(request: Request): Promise<Response> {
  try {
    const session = await linearSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.linearRead,
      ownerId: session.ownerId
    });
    return noStoreLinearResponse(
      Response.json(
        await createLinearIntegrationService().accounts(session.ownerId, !session.canWrite)
      )
    );
  } catch (error) {
    return linearRouteError(error);
  }
}

export const GET = withRouteTelemetry(
  { route: "/api/integrations/linear/accounts", noStore: true },
  handleGet
);
