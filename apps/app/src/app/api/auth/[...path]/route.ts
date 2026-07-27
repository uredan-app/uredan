import { getNeonAuth } from "@nunc/auth/server";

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
        id: "nunc-local-user",
        email: "hello@nunc.local",
        name: "Nunc Explorer",
        image: null,
        emailVerified: true
      },
      session: { id: "nunc-local-session", expiresAt: null }
    });
  }

  return Response.json({ ok: true });
}

type RouteContext = {
  params: Promise<{ path: string[] }>;
};

function handle(
  method: keyof typeof liveHandlers,
  request: Request,
  context: RouteContext
): Promise<Response> {
  if (isMockAuthMode()) return mockHandler(request);
  return liveHandlers[method](request, context);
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
