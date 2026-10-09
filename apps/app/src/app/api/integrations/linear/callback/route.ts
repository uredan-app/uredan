import {
  linearCallbackQuery,
  linearOutcomeRedirect,
  linearRouteError,
  linearSession
} from "@/lib/linear-integration-route";
import { createLinearIntegrationService } from "@/lib/linear-integration-service";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";

async function handleGet(request: Request): Promise<Response> {
  try {
    const session = await linearSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.linearAuthorization,
      ownerId: session.ownerId
    });
    const query = linearCallbackQuery(request);
    if (!query) return linearOutcomeRedirect({ kind: "error", accountId: null });
    return linearOutcomeRedirect(
      await createLinearIntegrationService().completeAuthorization({ ...session, ...query })
    );
  } catch (error) {
    return linearRouteError(error);
  }
}

export const GET = withRouteTelemetry(
  { route: "/api/integrations/linear/callback", noStore: true },
  handleGet
);
