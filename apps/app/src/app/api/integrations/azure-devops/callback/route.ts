import {
  azureDevOpsOutcomeRedirect,
  azureDevOpsRouteError,
  azureDevOpsSession
} from "@/lib/azure-devops-integration-route";
import { createAzureDevOpsIntegrationService } from "@/lib/azure-devops-integration-service";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";

const acceptedQueryKeys = new Set([
  "code",
  "error",
  "error_description",
  "error_uri",
  "session_state",
  "state"
]);

function validCallbackQuery(search: URLSearchParams): boolean {
  if ([...search.keys()].some((key) => !acceptedQueryKeys.has(key))) return false;
  if (
    search.getAll("state").length !== 1 ||
    search.getAll("code").length > 1 ||
    search.getAll("error").length > 1 ||
    Boolean(search.get("code")) === Boolean(search.get("error"))
  ) {
    return false;
  }
  for (const key of acceptedQueryKeys) {
    if (search.getAll(key).length > 1) return false;
  }
  return [...search.values()].every((value) => value.length <= 4_096);
}

async function handleGet(request: Request): Promise<Response> {
  try {
    const session = await azureDevOpsSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarAuthorization,
      ownerId: session.ownerId
    });
    const search = new URL(request.url).searchParams;
    if (!validCallbackQuery(search)) {
      return azureDevOpsOutcomeRedirect({ kind: "error", accountId: null });
    }
    const state = search.get("state");
    if (!state) return azureDevOpsOutcomeRedirect({ kind: "error", accountId: null });
    return azureDevOpsOutcomeRedirect(
      await createAzureDevOpsIntegrationService().completeAuthorization({
        ownerId: session.ownerId,
        sessionId: session.sessionId,
        canWrite: session.canWrite,
        state,
        code: search.get("code"),
        error: search.get("error")
      })
    );
  } catch (error) {
    return azureDevOpsRouteError(error);
  }
}

export const GET = withRouteTelemetry(
  { route: "/api/integrations/azure-devops/callback", noStore: true },
  handleGet
);
