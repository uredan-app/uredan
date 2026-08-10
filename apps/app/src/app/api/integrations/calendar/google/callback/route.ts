import { createCalendarIntegrationService } from "@/lib/calendar-integration-service";
import {
  calendarOutcomeRedirect,
  calendarRouteError,
  calendarSession
} from "@/lib/calendar-integration-route";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";

const acceptedCallbackKeys = new Set([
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
  const issuers = search.getAll("iss");
  if (
    [...search.keys()].some((key) => !acceptedCallbackKeys.has(key)) ||
    issuers.length !== 1 ||
    issuers[0] !== "https://accounts.google.com" ||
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

export async function GET(request: Request): Promise<Response> {
  try {
    const session = await calendarSession(request.headers);
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.calendarAuthorization,
      ownerId: session.ownerId
    });
    const query = callbackQuery(request);
    if (!query) return calendarOutcomeRedirect({ kind: "error", accountId: null });
    return calendarOutcomeRedirect(
      await createCalendarIntegrationService().completeAuthorization({
        ownerId: session.ownerId,
        sessionId: session.sessionId,
        ...query
      })
    );
  } catch (error) {
    return calendarRouteError(error);
  }
}
