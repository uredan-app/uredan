import { ApplicationError } from "@uredan/application";

import { routeError } from "./http";

export function noStoreWorkSourceResponse(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response([204, 205, 304].includes(response.status) ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export function workSourceRouteError(error: unknown): Response {
  if (!(error instanceof ApplicationError)) {
    return noStoreWorkSourceResponse(routeError(error, { logUnexpected: false }));
  }
  const status = {
    AUTHENTICATION_REQUIRED: 401,
    PERMISSION_DENIED: 403,
    READ_ONLY: 403,
    INVALID_INPUT: 400,
    NOT_FOUND: 404,
    CONFLICT: 409,
    RATE_LIMITED: 429,
    UNAVAILABLE: 503,
    INTERNAL: 500
  }[error.code];
  return noStoreWorkSourceResponse(
    Response.json(
      {
        error:
          error.code === "NOT_FOUND"
            ? "The GitHub work item was not found."
            : error.code === "CONFLICT"
              ? "The GitHub work item changed. Reload and try again."
              : error.code === "READ_ONLY" || error.code === "PERMISSION_DENIED"
                ? "This GitHub work item cannot be changed while the planner is read-only."
                : error.code === "UNAVAILABLE"
                  ? "GitHub work items are temporarily unavailable."
                  : error.code === "AUTHENTICATION_REQUIRED"
                    ? "Authentication is required."
                    : error.code === "INVALID_INPUT"
                      ? "The request was not valid."
                      : "Something went wrong. Please try again."
      },
      { status }
    )
  );
}
