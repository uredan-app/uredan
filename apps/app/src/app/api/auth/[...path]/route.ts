import { getNeonAuth } from "@uredan/auth/server";

import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { withRouteTelemetry } from "@/lib/route-telemetry";
import { isMockAuthMode } from "@/lib/runtime";

const liveHandlers = getNeonAuth().handler();

async function mockHandler(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;

  if (path.endsWith("/sign-in/social")) {
    const body = (await request.json()) as { callbackURL?: string };
    return Response.json({ url: body.callbackURL ?? "/planner" });
  }

  if (path.endsWith("/get-session")) {
    return Response.json({
      user: {
        id: "uredan-local-user",
        email: "hello@uredan.local",
        name: "Uredan Explorer",
        image: null,
        emailVerified: true
      },
      session: { id: "uredan-local-session", expiresAt: null }
    });
  }

  return Response.json({ ok: true });
}

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

function isAuthMutation(method: keyof typeof liveHandlers, path: string[]): boolean {
  return method !== "GET" || path.some((segment) => segment === "callback");
}

const handle = withRouteTelemetry(
  { route: "/api/auth/[...path]" },
  async (
    request: Request,
    context: RouteContext,
    method: keyof typeof liveHandlers
  ): Promise<Response> => {
    if (isMockAuthMode()) return mockHandler(request);

    const { path } = await context.params;
    if (isAuthMutation(method, path)) {
      await enforceRateLimit({
        request,
        policy: rateLimitPolicies.authMutation
      });
    }

    return liveHandlers[method](request, context);
  }
);

export function GET(request: Request, context: RouteContext) {
  return handle(request, context, "GET");
}

export function POST(request: Request, context: RouteContext) {
  return handle(request, context, "POST");
}

export function PUT(request: Request, context: RouteContext) {
  return handle(request, context, "PUT");
}

export function PATCH(request: Request, context: RouteContext) {
  return handle(request, context, "PATCH");
}

export function DELETE(request: Request, context: RouteContext) {
  return handle(request, context, "DELETE");
}
