import { gmailRouteError, gmailSession, noStoreGmailResponse } from "@/lib/gmail-integration-route";
import { createGmailIntegrationService } from "@/lib/gmail-integration-service";
import { assertSameOrigin } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";

type RouteContext = { params: Promise<{ accountId: string }> };

async function handleDelete(request: Request, context: RouteContext): Promise<Response> {
  try {
    assertSameOrigin(request);
    const session = await gmailSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.gmailMutation,
      ownerId: session.ownerId
    });
    const result = await createGmailIntegrationService().disconnect(
      session.ownerId,
      (await context.params).accountId
    );
    return noStoreGmailResponse(Response.json({ disconnected: true, ...result }));
  } catch (error) {
    return gmailRouteError(error);
  }
}

export const DELETE = withRouteTelemetry(
  { route: "/api/integrations/gmail/accounts/[accountId]", noStore: true },
  handleDelete
);
