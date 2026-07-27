import { createTaskInputSchema, plannerRangeInputSchema } from "@nunc/db";

import { assertSameOrigin, routeError } from "@/lib/http";
import {
  getReadablePlannerContext,
  getWritablePlannerContext,
  PlannerAuthenticationError,
  serializeTask
} from "@/lib/planner-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  try {
    if (isMockAuthMode()) {
      return Response.json({ tasks: [], mode: "mock" });
    }

    const url = new URL(request.url);
    const range = plannerRangeInputSchema.parse({
      startDate: url.searchParams.get("startDate"),
      days: Number(url.searchParams.get("days") ?? 7)
    });
    const context = await getReadablePlannerContext(request.headers);
    const tasks = await context.taskRepository.getPlannerRange(context.session.user.id, range);
    return Response.json({ tasks: tasks.map(serializeTask) });
  } catch (error) {
    return routeError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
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
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.taskMutation,
      ownerId: session.user.id
    });
    const context = await getWritablePlannerContext(request.headers);
    const input = createTaskInputSchema.parse(await request.json());
    const task = await context.taskRepository.create(context.session.user.id, input);
    return Response.json({ task: serializeTask(task) }, { status: 201 });
  } catch (error) {
    return routeError(error);
  }
}
