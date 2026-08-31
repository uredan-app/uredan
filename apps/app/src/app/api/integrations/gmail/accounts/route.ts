import { gmailRouteError, gmailSession, noStoreGmailResponse } from "@/lib/gmail-integration-route";
import { createGmailIntegrationService } from "@/lib/gmail-integration-service";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";

async function handleGet(request: Request): Promise<Response> {
  try {
    const session = await gmailSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.gmailRead,
      ownerId: session.ownerId
    });
    return noStoreGmailResponse(
      Response.json(
        await createGmailIntegrationService().accounts(session.ownerId, !session.canWrite)
      )
    );
  } catch (error) {
    return gmailRouteError(error);
  }
}

export const GET = withRouteTelemetry(
  { route: "/api/integrations/gmail/accounts", noStore: true },
  handleGet
);
