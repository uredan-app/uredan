import {
  TASK_NOTES_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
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
import { loadActivePlannerRangePage, PlannerAuthenticationError } from "@/lib/planner-server";
import { enforceRateLimit, rateLimitPolicies } from "@/lib/rate-limit";
import { getViewerSession, isMockAuthMode } from "@/lib/runtime";
import {
  getReadableBrowserTaskApplication,
  taskSystemRouteError,
  type BrowserTaskPayload
} from "@/lib/task-server";

const createBrowserTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH),
    notes: z.string().max(TASK_NOTES_MAX_LENGTH).nullable().optional().default(null),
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

function plannerTask(task: BrowserTaskPayload) {
  return {
    id: task.id,
    title: task.title,
    notes: task.notes ?? undefined,
    plannedMinutes: task.plannedMinutes ?? undefined,
    plannedStartMinutes: task.plannedStartMinutes,
    priority: task.priority,
    plannedDate: task.plannedDate,
    backlogWeekStart: task.backlogWeekStart,
    completed: task.completedAt !== null,
    rolloverCount: task.rolloverCount,
    sortKey: task.sortKey,
    createdAt: task.createdAt,
    version: task.version,
    listId: task.listId,
    organizationSortKey: task.organizationSortKey,
    dueDate: task.dueDate,
    dueTime: task.dueTime,
    checklistProgress: task.checklistProgress ?? null,
    checklistPlannedMinutes: task.checklistPlannedMinutes ?? null,
    labels: task.labels?.map(({ name }) => name) ?? [],
    labelIds: task.labels?.map(({ id }) => id) ?? [],
    recurrenceStatus: task.recurrenceStatus ?? null,
    reminder: task.reminder ?? null,
    origin: task.origin ?? null
  };
}

export async function GET(request: Request): Promise<Response> {
  try {
    if (isMockAuthMode()) {
      return Response.json({ tasks: [], mode: "mock" });
    }

    const url = new URL(request.url);
    if (url.searchParams.get("activeBraindumpOnly") === "1") {
      return Response.json(
        await loadActivePlannerRangePage(request.headers, {
          startDate: dateOnlySchema.parse(url.searchParams.get("startDate")),
          days: z.coerce
            .number()
            .int()
            .min(1)
            .max(31)
            .parse(url.searchParams.get("days") ?? 7),
          limit: z.coerce
            .number()
            .int()
            .min(1)
            .max(100)
            .parse(url.searchParams.get("limit") ?? 100),
          ...(url.searchParams.get("cursor") ? { cursor: url.searchParams.get("cursor")! } : {})
        })
      );
    }
    const browser = await getReadableBrowserTaskApplication(request.headers);
    const result = await browser.application.list(browser.principal, {
      startDate: url.searchParams.get("startDate") ?? undefined,
      days: Number(url.searchParams.get("days") ?? 7),
      limit: Number(url.searchParams.get("limit") ?? 100),
      cursor: url.searchParams.get("cursor") ?? undefined
    });
    return Response.json({
      tasks: result.tasks.map((task) => plannerTask(browser.serializeTask(task))),
      nextCursor: result.nextCursor
    });
  } catch (error) {
    return taskSystemRouteError(error);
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
