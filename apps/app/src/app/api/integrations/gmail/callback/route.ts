import { gmailOutcomeRedirect, gmailRouteError, gmailSession } from "@/lib/gmail-integration-route";
import { createGmailIntegrationService } from "@/lib/gmail-integration-service";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";

const acceptedKeys = new Set([
  "iss",
  "state",
  "code",
  "error",
  "error_description",
  "error_uri",
  "scope",
  "authuser",
  "prompt",
  "hd"
]);

function callbackQuery(request: Request) {
  const search = new URL(request.url).searchParams;
  if (
    [...search.keys()].some((key) => !acceptedKeys.has(key)) ||
    search.getAll("iss").length !== 1 ||
    search.get("iss") !== "https://accounts.google.com" ||
    search.getAll("state").length !== 1 ||
    search.getAll("code").length > 1 ||
    search.getAll("error").length > 1 ||
    Boolean(search.get("code")) === Boolean(search.get("error")) ||
    [...search.values()].some((value) => value.length > 4_096)
  ) {
    return null;
  }
  const state = search.get("state");
  return state ? { state, code: search.get("code"), error: search.get("error") } : null;
}

async function handleGet(request: Request): Promise<Response> {
  try {
    const session = await gmailSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.gmailAuthorization,
      ownerId: session.ownerId
    });
    const query = callbackQuery(request);
    if (!query) return gmailOutcomeRedirect({ kind: "error", accountId: null });
    return gmailOutcomeRedirect(
      await createGmailIntegrationService().completeAuthorization({ ...session, ...query })
    );
  } catch (error) {
    return gmailRouteError(error);
  }
}

export const GET = withRouteTelemetry(
  { route: "/api/integrations/gmail/callback", noStore: true },
  handleGet
);
