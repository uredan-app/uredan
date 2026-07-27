import { PlannerAuthenticationError, PlannerReadOnlyError } from "./planner-server";
import { getApplicationUrl } from "./runtime";

export class UnsafeRequestError extends Error {
  constructor() {
    super("This request did not come from the Nunc app.");
    this.name = "UnsafeRequestError";
  }
}

export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  const expectedOrigin = new URL(getApplicationUrl()).origin;

  if (!origin || origin !== expectedOrigin) {
    throw new UnsafeRequestError();
  }
}

export function routeError(error: unknown): Response {
  if (error instanceof PlannerAuthenticationError) {
    return Response.json({ error: error.message }, { status: 401 });
  }
  if (error instanceof PlannerReadOnlyError) {
    return Response.json({ error: error.message }, { status: 403 });
  }
  if (error instanceof UnsafeRequestError) {
    return Response.json({ error: error.message }, { status: 403 });
  }

  if (error instanceof Error && error.name === "ZodError") {
    return Response.json({ error: "The request was not valid." }, { status: 400 });
  }

  console.error("Nunc request failed", {
    error: error instanceof Error ? error.message : "Unknown error"
  });
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}
