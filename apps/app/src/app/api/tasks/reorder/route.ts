import { reorderTasksInputSchema, type ReorderTasksInput } from "@nunc/db";

import { assertSameOrigin, routeError } from "@/lib/http";
import {
  getWritablePlannerContext,
  PlannerAuthenticationError,
  serializeTask
} from "@/lib/planner-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PUT(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    if (isMockAuthMode()) {
      return Response.json(
        { error: "Mock planner changes are saved in this browser." },
        { status: 409 }
      );
    }

    const session = await getViewerSession(request.headers);
    if (!session) throw new PlannerAuthenticationError();
    const ownerId = session.user.id;
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.taskMutation,
      ownerId
    });
    const context = await getWritablePlannerContext(request.headers);
    const input: ReorderTasksInput = reorderTasksInputSchema.parse(await request.json());
    const tasks = await context.taskRepository.reorder(ownerId, input);

    return Response.json({ tasks: tasks.map(serializeTask) });
  } catch (error) {
    return routeError(error);
  }
}
