import {
  TASK_NOTES_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
  backlogWeekStartSchema,
  dateOnlySchema,
  taskPrioritySchema,
  type TaskAtomicUpdateInput,
  type TaskPlacement
} from "@uredan/application";
import { z } from "zod";

import {
  applicationRouteError,
  getBrowserApplicationRuntime,
  legacyTasksForOwner
} from "@/lib/application-server";
import { assertSameOrigin, routeError } from "@/lib/http";
import { PlannerAuthenticationError } from "@/lib/planner-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";

const updateBrowserTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH).optional(),
    notes: z.string().max(TASK_NOTES_MAX_LENGTH).nullable().optional(),
    plannedMinutes: z.number().int().min(1).max(1440).nullable().optional(),
    priority: taskPrioritySchema.optional(),
    plannedDate: dateOnlySchema.nullable().optional(),
    backlogWeekStart: backlogWeekStartSchema.nullable().optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: "At least one task field must be supplied."
  })
  .refine(({ plannedDate, backlogWeekStart }) => !(plannedDate && backlogWeekStart), {
    message: "A task cannot have both a planned day and a weekly backlog.",
    path: ["backlogWeekStart"]
  });

const moveBrowserTaskSchema = z
  .object({
    plannedDate: dateOnlySchema.nullable(),
    backlogWeekStart: backlogWeekStartSchema.nullable().optional().default(null)
  })
  .strict()
  .refine(({ plannedDate, backlogWeekStart }) => !(plannedDate && backlogWeekStart), {
    message: "A task cannot have both a planned day and a weekly backlog.",
    path: ["backlogWeekStart"]
  });

const taskMutationSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("update"),
      values: updateBrowserTaskSchema
    })
    .strict(),
  z
    .object({
      action: z.literal("move"),
      values: moveBrowserTaskSchema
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

function hasOwn(value: object, field: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, field);
}

function taskPlacement(input: {
  plannedDate?: string | null;
  backlogWeekStart?: string | null;
}): TaskPlacement {
  if (input.plannedDate) return { kind: "date", plannedDate: input.plannedDate };
  if (input.backlogWeekStart) {
    return { kind: "backlog", backlogWeekStart: input.backlogWeekStart };
  }
  return { kind: "braindump" };
}

function taskAtomicUpdate(
  taskId: string,
  input: z.output<typeof updateBrowserTaskSchema>
): TaskAtomicUpdateInput {
  return {
    taskId,
    ...(hasOwn(input, "title") ? { title: input.title } : {}),
    ...(hasOwn(input, "notes") ? { notes: input.notes } : {}),
    ...(hasOwn(input, "plannedMinutes") ? { plannedMinutes: input.plannedMinutes } : {}),
    ...(hasOwn(input, "priority") ? { priority: input.priority } : {}),
    ...(hasOwn(input, "plannedDate") || hasOwn(input, "backlogWeekStart")
      ? { placement: taskPlacement(input) }
      : {})
  };
}

export async function GET(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    if (isMockAuthMode()) {
      return Response.json({ error: "The task was not found." }, { status: 404 });
    }

    const { taskId } = await routeContext.params;
    const runtime = await getBrowserApplicationRuntime(request.headers);
    const result = await runtime.application.getTask(runtime.principal, { taskId });
    const [task] = await legacyTasksForOwner(runtime, runtime.ownerId, [result.task.id]);
    if (!task) throw new Error("The task was not readable after it was loaded.");
    return Response.json({ task });
  } catch (error) {
    return applicationRouteError(error) ?? routeError(error);
  }
}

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
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.taskMutation,
      ownerId: session.user.id
    });

    const mutation = taskMutationSchema.parse(await request.json());
    const { taskId } = await routeContext.params;
    const runtime = await getBrowserApplicationRuntime(request.headers);
    let authoritativeTaskId = taskId;

    if (mutation.action === "update") {
      const result = await runtime.application.updateTaskAtomically(
        runtime.principal,
        taskAtomicUpdate(taskId, mutation.values)
      );
      authoritativeTaskId = result.task.id;
    } else if (mutation.action === "move") {
      const result = await runtime.application.moveTask(runtime.principal, {
        taskId,
        placement: taskPlacement(mutation.values)
      });
      authoritativeTaskId = result.task.id;
    } else {
      const result = await runtime.application.setTaskCompleted(runtime.principal, {
        taskId,
        completed: mutation.completed
      });
      authoritativeTaskId = result.task.id;
    }

    const [task] = await legacyTasksForOwner(runtime, runtime.ownerId, [authoritativeTaskId]);
    if (!task) throw new Error("The task was not readable after it was saved.");
    return Response.json({ task });
  } catch (error) {
    return applicationRouteError(error) ?? routeError(error);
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
    await enforceRateLimit({
      request,
      policy: rateLimitPolicies.taskMutation,
      ownerId: session.user.id
    });
    const { taskId } = await routeContext.params;
    const runtime = await getBrowserApplicationRuntime(request.headers);
    await runtime.application.deleteTask(runtime.principal, { taskId });
    return new Response(null, { status: 204 });
  } catch (error) {
    return applicationRouteError(error) ?? routeError(error);
  }
}
