import { z } from "zod";

import { assertSameOrigin, routeError } from "@/lib/http";
import { PlannerAuthenticationError } from "@/lib/planner-server";
import { validPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const requestSchema = z
  .object({
    scopeToken: z.string().regex(/^[a-f0-9]{64}$/)
  })
  .strict();

function noStore(response: Response): Response {
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function errorResponse(message: string, status: number): Response {
  return Response.json(
    { error: message },
    {
      status,
      headers: { "Cache-Control": "no-store" }
    }
  );
}

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    if (isMockAuthMode()) {
      return errorResponse("Mock planner sessions do not require activation.", 409);
    }
    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();
    const input = requestSchema.parse(await request.json());
    if (!validPlannerSyncScopeToken(session.user.id, session.session.id, input.scopeToken)) {
      return errorResponse("The planner session changed. Reload before continuing.", 409);
    }
    return Response.json(
      { ownerId: session.user.id },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    if (error instanceof SyntaxError) {
      return errorResponse("The request was not valid.", 400);
    }
    return noStore(routeError(error));
  }
}
