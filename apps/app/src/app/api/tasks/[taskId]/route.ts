import { moveTaskInputSchema, updateTaskInputSchema } from "@nunc/db";
import { z } from "zod";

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

const taskMutationSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("update"),
      values: updateTaskInputSchema
    })
    .strict(),
  z
    .object({
      action: z.literal("move"),
      values: moveTaskInputSchema
    })
    .strict(),
  z
    .object({
      action: z.literal("complete"),
      completed: z.boolean()
    })
    .strict()
]);

type RouteContext = {
  params: Promise<{ taskId: string }>;
};

export async function PATCH(request: Request, routeContext: RouteContext): Promise<Response> {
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
    const mutation = taskMutationSchema.parse(await request.json());
    const { taskId } = await routeContext.params;
    const task =
      mutation.action === "update"
        ? await context.taskRepository.update(ownerId, taskId, mutation.values)
        : mutation.action === "move"
          ? await context.taskRepository.move(ownerId, taskId, mutation.values)
          : await context.taskRepository.setCompletion(ownerId, taskId, mutation.completed);

    return Response.json({ task: serializeTask(task) });
  } catch (error) {
    return routeError(error);
  }
}

export async function DELETE(request: Request, routeContext: RouteContext): Promise<Response> {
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
    const { taskId } = await routeContext.params;
    await context.taskRepository.delete(ownerId, taskId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return routeError(error);
  }
}
