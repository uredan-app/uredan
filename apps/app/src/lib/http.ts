import { TaskConflictError, TaskNotFoundError } from "@uredan/db";

import { PlannerAuthenticationError, PlannerReadOnlyError } from "./planner-server";
import { RateLimitExceededError, RateLimitUnavailableError } from "./rate-limit";
import { telemetryDeployment, telemetryErrorCode } from "./telemetry";

export class UnsafeRequestError extends Error {
  constructor() {
    super("This request did not come from the Uredan app.");
    this.name = "UnsafeRequestError";
  }
}

export class BillingUnavailableError extends Error {
  constructor(message = "Billing is not available yet. Please try again later.") {
    super(message);
    this.name = "BillingUnavailableError";
  }
}

function firstForwardedValue(value: string | null): string | undefined {
  return value?.split(",")[0]?.trim() || undefined;
}

function requestOrigin(request: Request): string {
  const directOrigin = new URL(request.url).origin;
  if (process.env.VERCEL !== "1") return directOrigin;

  const forwardedHost = firstForwardedValue(request.headers.get("x-forwarded-host"));
  const forwardedProto = firstForwardedValue(request.headers.get("x-forwarded-proto"));
  if (!forwardedHost || (forwardedProto !== "http" && forwardedProto !== "https")) {
    return directOrigin;
  }

  try {
    return new URL(`${forwardedProto}://${forwardedHost}`).origin;
  } catch {
    return directOrigin;
  }
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  const expectedOrigin = requestOrigin(request);

  if (!origin || origin === "null") {
    throw new UnsafeRequestError();
  }

  try {
    if (new URL(origin).origin !== expectedOrigin) throw new UnsafeRequestError();
  } catch (error) {
    if (error instanceof UnsafeRequestError) throw error;
    throw new UnsafeRequestError();
  }
}

export function routeError(error: unknown, options: { logUnexpected?: boolean } = {}): Response {
  if (error instanceof PlannerAuthenticationError) {
    return Response.json({ error: error.message }, { status: 401 });
  }
  if (error instanceof PlannerReadOnlyError) {
    return Response.json({ error: error.message }, { status: 403 });
  }
  if (error instanceof UnsafeRequestError) {
    return Response.json({ error: error.message }, { status: 403 });
  }
  if (error instanceof BillingUnavailableError) {
    return Response.json({ error: error.message }, { status: 503 });
  }
  if (error instanceof TaskNotFoundError) {
    return Response.json({ error: "The task was not found." }, { status: 404 });
  }
  if (error instanceof TaskConflictError) {
    return Response.json({ error: error.message }, { status: 409 });
  }
  if (error instanceof RateLimitExceededError) {
    return Response.json(
      { error: error.message },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(error.retryAfterSeconds)
        }
      }
    );
  }
  if (error instanceof RateLimitUnavailableError) {
    return Response.json(
      { error: error.message },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" }
      }
    );
  }

  if (error instanceof Error && error.name === "ZodError") {
    return Response.json({ error: "The request was not valid." }, { status: 400 });
  }

  if (options.logUnexpected !== false) {
    // A route that has not adopted `withRouteTelemetry` still reports a
    // content-free failure with the same stable code an alert query uses.
    console.error("route_request_failed", {
      event: "route_request_failed",
      errorCode: telemetryErrorCode(error, 500),
      errorType: error instanceof Error ? error.name : "UnknownError",
      ...telemetryDeployment()
    });
  }
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}
