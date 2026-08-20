import { z } from "zod";

import { routeError } from "./http";
import {
  GithubWorkSourceServiceError,
  type GithubAccountsState
} from "./github-work-source-service";
import { getReadablePlannerContext, PlannerAuthenticationError } from "./planner-server";
import { getApplicationUrl, getViewerSession } from "./runtime";

export function noStoreGithubResponse(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response([204, 205, 304].includes(response.status) ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export async function githubSession(headers: Headers): Promise<{
  ownerId: string;
  sessionId: string;
  canWrite: boolean;
}> {
  const session = await getViewerSession(headers);
  if (!session) throw new PlannerAuthenticationError();
  const context = await getReadablePlannerContext(headers);
  return {
    ownerId: session.user.id,
    sessionId: session.session.id,
    canWrite: context.entitlement.canWrite
  };
}

export function githubRouteError(error: unknown): Response {
  if (error instanceof GithubWorkSourceServiceError) {
    const status = {
      conflict: 409,
      invalid_request: 400,
      not_found: 404,
      read_only: 403,
      unavailable: 503
    }[error.code];
    return noStoreGithubResponse(
      Response.json(
        {
          error:
            error.code === "not_found"
              ? "The GitHub account was not found."
              : error.code === "read_only"
                ? "GitHub changes are unavailable while the planner is read-only."
                : error.code === "conflict"
                  ? "The GitHub integration changed. Reload and try again."
                  : error.code === "invalid_request"
                    ? "The request was not valid."
                    : "GitHub integration is temporarily unavailable."
        },
        { status }
      )
    );
  }
  return noStoreGithubResponse(routeError(error, { logUnexpected: false }));
}

export function githubOutcomeRedirect(
  outcome: { kind: "connected" | "cancelled" | "error"; accountId: string | null },
  setCookie: string
): Response {
  const url = new URL("/settings/integrations", getApplicationUrl());
  url.searchParams.set("githubOutcome", outcome.kind);
  if (outcome.accountId && z.uuid().safeParse(outcome.accountId).success) {
    url.searchParams.set("githubAccount", outcome.accountId);
  }
  return noStoreGithubResponse(
    new Response(null, {
      status: 303,
      headers: { Location: url.toString(), "Set-Cookie": setCookie }
    })
  );
}

export type { GithubAccountsState };
