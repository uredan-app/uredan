import { backlogWeekStartSchema, dateOnlySchema, type TaskPlacement } from "@uredan/application";
import { z } from "zod";

import {
  applicationRouteError,
  applyBrowserExactReorder,
  getBrowserApplicationRuntime,
  legacyTasksForOwner
} from "@/lib/application-server";
import { assertSameOrigin, routeError } from "@/lib/http";
import { PlannerAuthenticationError } from "@/lib/planner-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const reorderListSchema = z
  .object({
    plannedDate: dateOnlySchema.nullable(),
    backlogWeekStart: backlogWeekStartSchema.nullable().optional().default(null),
    taskIds: z.array(z.uuid()).max(10_000)
  })
  .strict()
  .refine(({ plannedDate, backlogWeekStart }) => !(plannedDate && backlogWeekStart), {
    message: "A task cannot have both a planned day and a weekly backlog.",
    path: ["backlogWeekStart"]
  });

const reorderBrowserTasksSchema = z
  .object({
    lists: z.array(reorderListSchema).min(1).max(32)
  })
  .strict()
  .superRefine(({ lists }, context) => {
    const placements = new Set<string>();
    const taskIds = new Set<string>();
    for (const [listIndex, list] of lists.entries()) {
      const placement = `${list.plannedDate ?? ""}|${list.backlogWeekStart ?? ""}`;
      if (placements.has(placement)) {
        context.addIssue({
          code: "custom",
          message: "Each affected task list must appear exactly once.",
          path: ["lists", listIndex]
        });
      }
      placements.add(placement);

      for (const [taskIndex, taskId] of list.taskIds.entries()) {
        if (taskIds.has(taskId)) {
          context.addIssue({
            code: "custom",
            message: "Each task ID must appear exactly once.",
            path: ["lists", listIndex, "taskIds", taskIndex]
          });
        }
        taskIds.add(taskId);
      }
    }
  });

function taskPlacement(input: {
  plannedDate: string | null;
  backlogWeekStart: string | null;
}): TaskPlacement {
  if (input.plannedDate) return { kind: "date", plannedDate: input.plannedDate };
  if (input.backlogWeekStart) {
    return { kind: "backlog", backlogWeekStart: input.backlogWeekStart };
  }
  return { kind: "braindump" };
}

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
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.taskMutation,
      ownerId: session.user.id
    });

    const input = reorderBrowserTasksSchema.parse(await request.json());
    const lists = input.lists.map((list) => ({
      placement: taskPlacement(list),
      taskIds: list.taskIds
    }));
    const runtime = await getBrowserApplicationRuntime(request.headers);
    await applyBrowserExactReorder(runtime.application, runtime.principal, lists);

    const requestedOrder = input.lists.flatMap(({ taskIds }) => taskIds);
    const tasks = await legacyTasksForOwner(runtime, runtime.ownerId, requestedOrder);
    return Response.json({ tasks });
  } catch (error) {
    return applicationRouteError(error) ?? routeError(error);
  }
}
