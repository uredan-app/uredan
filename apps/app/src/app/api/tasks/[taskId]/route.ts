import { moveTaskInputSchema, updateTaskInputSchema } from "@nunc/db";
import { z } from "zod";

import { assertSameOrigin, routeError } from "@/lib/http";
import { getWritablePlannerContext, serializeTask } from "@/lib/planner-server";
import { isMockAuthMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const taskMutationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("update"),
    values: updateTaskInputSchema
  }),
  z.object({
    action: z.literal("move"),
    values: moveTaskInputSchema
  }),
  z.object({
    action: z.literal("complete"),
    completed: z.boolean()
  })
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

    const mutation = taskMutationSchema.parse(await request.json());
    const { taskId } = await routeContext.params;
    const context = await getWritablePlannerContext(request.headers);
    const ownerId = context.session.user.id;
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
    if (isMockAuthMode()) return new Response(null, { status: 204 });

    const { taskId } = await routeContext.params;
    const context = await getWritablePlannerContext(request.headers);
    await context.taskRepository.delete(context.session.user.id, taskId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return routeError(error);
  }
}
