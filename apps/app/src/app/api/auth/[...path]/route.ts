import { getNeonAuth } from "@uredan/auth/server";

import { routeError } from "@/lib/http";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { isMockAuthMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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

async function handle(
  method: keyof typeof liveHandlers,
  request: Request,
  context: RouteContext
): Promise<Response> {
  try {
    if (isMockAuthMode()) return mockHandler(request);

    const { path } = await context.params;
    if (isAuthMutation(method, path)) {
      await enforceRateLimit({
        request,
        policy: rateLimitPolicies.authMutation
      });
    }

    return liveHandlers[method](request, context);
  } catch (error) {
    return routeError(error);
  }
}

export function GET(request: Request, context: RouteContext) {
  return handle("GET", request, context);
}

export function POST(request: Request, context: RouteContext) {
  return handle("POST", request, context);
}

export function PUT(request: Request, context: RouteContext) {
  return handle("PUT", request, context);
}

export function PATCH(request: Request, context: RouteContext) {
  return handle("PATCH", request, context);
}

export function DELETE(request: Request, context: RouteContext) {
  return handle("DELETE", request, context);
}
