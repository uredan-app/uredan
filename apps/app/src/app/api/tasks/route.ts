import {
  backlogWeekStartSchema,
  dateOnlySchema,
  taskPrioritySchema,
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

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const plannerRangeSchema = z
  .object({
    startDate: dateOnlySchema,
    days: z.number().int().min(1).max(31).default(7)
  })
  .strict();

const createBrowserTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(240),
    notes: z.string().max(2000).nullable().optional().default(null),
    plannedMinutes: z.number().int().min(1).max(1440).nullable().optional().default(null),
    priority: taskPrioritySchema.optional().default("none"),
    plannedDate: dateOnlySchema.nullable().optional().default(null),
    backlogWeekStart: backlogWeekStartSchema.nullable().optional().default(null)
  })
  .strict()
  .refine(({ plannedDate, backlogWeekStart }) => !(plannedDate && backlogWeekStart), {
    message: "A task cannot have both a planned day and a weekly backlog.",
    path: ["backlogWeekStart"]
  });

function addCalendarDays(value: string, days: number): string {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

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

export async function GET(request: Request): Promise<Response> {
  try {
    if (isMockAuthMode()) {
      return Response.json({ tasks: [], mode: "mock" });
    }

    const url = new URL(request.url);
    const range = plannerRangeSchema.parse({
      startDate: url.searchParams.get("startDate"),
      days: Number(url.searchParams.get("days") ?? 7)
    });
    const runtime = await getBrowserApplicationRuntime(request.headers);
    const taskIds: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await runtime.application.listTasks(runtime.principal, {
        filter: {
          kind: "range",
          startDate: range.startDate,
          endDate: addCalendarDays(range.startDate, range.days - 1),
          includeBraindump: true
        },
        limit: 100,
        cursor
      });
      taskIds.push(...page.tasks.map(({ id }) => id));
      cursor = page.nextCursor;
    } while (cursor);

    const tasks = await legacyTasksForOwner(runtime, runtime.ownerId, taskIds);
    return Response.json({ tasks });
  } catch (error) {
    return applicationRouteError(error) ?? routeError(error);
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

    const input = createBrowserTaskSchema.parse(await request.json());
    const runtime = await getBrowserApplicationRuntime(request.headers);
    const result = await runtime.application.createTask(runtime.principal, {
      title: input.title,
      notes: input.notes,
      plannedMinutes: input.plannedMinutes,
      priority: input.priority,
      placement: taskPlacement(input)
    });
    const [task] = await legacyTasksForOwner(runtime, runtime.ownerId, [result.task.id]);
    if (!task) throw new Error("The created task was not readable after it was saved.");
    return Response.json({ task }, { status: 201 });
  } catch (error) {
    return applicationRouteError(error) ?? routeError(error);
  }
}
