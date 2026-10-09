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
async function handleDelete(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await linearSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.linearMutation,
      ownerId: session.ownerId
    });
    const result = await createLinearIntegrationService().disconnect(
      session.ownerId,
      (await context.params).accountId
    );
    return noStoreLinearResponse(Response.json({ disconnected: true, ...result }));
  } catch (error) {
    return linearRouteError(error);
  }
}

export const DELETE = withRouteTelemetry(
  { route: "/api/integrations/linear/accounts/[accountId]", noStore: true },
  handleDelete
);
