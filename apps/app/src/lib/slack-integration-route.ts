import { z } from "zod";

import { routeError } from "./http";
import { getReadablePlannerContext, PlannerAuthenticationError } from "./planner-server";
import { annotateRouteTelemetry, annotateRouteTelemetryOwner } from "./route-telemetry";
import { getApplicationUrl, getViewerSession } from "./runtime";
import {
  SlackIntegrationServiceError,
  type SlackAuthorizationOutcome
} from "./slack-integration-service";

export function noStoreSlackResponse(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response([204, 205, 304].includes(response.status) ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export async function slackSession(headers: Headers): Promise<{
  ownerId: string;
  sessionId: string;
  canWrite: boolean;
}> {
  const session = await getViewerSession(headers);
  if (!session) throw new PlannerAuthenticationError();
  annotateRouteTelemetryOwner(session.user.id);
  annotateRouteTelemetry({ provider: "slack" });
  const context = await getReadablePlannerContext(headers);
  return {
    ownerId: session.user.id,
    sessionId: session.session.id,
    canWrite: context.entitlement.canWrite
  };
}

const errorResponses: Record<SlackIntegrationServiceError["code"], [number, string]> = {
  conflict: [409, "The Slack integration changed. Reload and try again."],
  invalid_request: [400, "The request was not valid."],
  not_found: [404, "The Slack workspace was not found."],
  rate_limited: [429, "Too many Slack connection attempts. Try again later."],
  read_only: [403, "Slack changes are unavailable while the planner is read-only."],
  unavailable: [503, "Slack integration is temporarily unavailable."]
};

export function slackRouteError(error: unknown): Response {
  if (error instanceof SlackIntegrationServiceError) {
    const [status, message] = errorResponses[error.code];
    return noStoreSlackResponse(Response.json({ error: message }, { status }));
  }
  return noStoreSlackResponse(routeError(error, { logUnexpected: false }));
}

export function slackRedirect(location: string): Response {
  return noStoreSlackResponse(new Response(null, { status: 303, headers: { Location: location } }));
}

/** Returns to Settings with only a static outcome and an owned binding ID. */
export function slackOutcomeRedirect(outcome: SlackAuthorizationOutcome): Response {
  const url = new URL("/settings/integrations", getApplicationUrl());
  url.searchParams.set("slackOutcome", outcome.kind);
  if (outcome.bindingId && z.uuid().safeParse(outcome.bindingId).success) {
    url.searchParams.set("slackWorkspace", outcome.bindingId);
  }
  return slackRedirect(url.toString());
}
