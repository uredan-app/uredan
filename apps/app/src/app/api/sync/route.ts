import { assertSameOrigin, routeError } from "@/lib/http";
import {
  getReadablePlannerContext,
  PlannerAuthenticationError,
  serializeSyncEntitlement
} from "@/lib/planner-server";
import { PlannerSyncCursorError, syncPlanner } from "@/lib/planner-sync-server";
import {
  PLANNER_SYNC_MAX_REQUEST_BYTES,
  plannerSyncRequestSchema
} from "@/lib/planner-sync-protocol";
import { validPlannerSyncScopeToken } from "@/lib/planner-sync-scope";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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
      return errorResponse("Mock planner changes are saved in this browser.", 409);
    }

    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();

    const contentLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(contentLength) && contentLength > PLANNER_SYNC_MAX_REQUEST_BYTES) {
      return errorResponse("The synchronization request was too large.", 413);
    }
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > PLANNER_SYNC_MAX_REQUEST_BYTES) {
      return errorResponse("The synchronization request was too large.", 413);
    }
    const input = plannerSyncRequestSchema.parse(JSON.parse(rawBody));
    if (!validPlannerSyncScopeToken(session.user.id, session.session.id, input.scopeToken)) {
      return errorResponse("The planner account changed. Reload before synchronizing.", 409);
    }
    if (input.mutations.length > 0) {
      await enforceRateLimit({
        request,
        policy: rateLimitPolicies.taskMutation,
        ownerId: session.user.id
      });
    }

    const context = await getReadablePlannerContext(request.headers);
    const response = await syncPlanner(
      {
        ownerId: context.session.user.id,
        entitlement: serializeSyncEntitlement(context.entitlement),
        now: context.now
      },
      input
    );

    return Response.json(response, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return errorResponse("The request was not valid.", 400);
    }
    if (error instanceof PlannerSyncCursorError) {
      return errorResponse(error.message, 409);
    }
    return noStore(routeError(error));
  }
}
