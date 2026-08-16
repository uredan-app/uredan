import {
  canonicalPlacement,
  getReadableBrowserTaskApplication,
  prepareBrowserTaskApplicationMutation,
  taskActionMutationSchema,
  taskSystemRouteError,
  taskVersionMutationSchema
} from "@/lib/task-server";
import { z } from "zod";

type RouteContext = {
  params: Promise<{ taskId: string }>;
};

export async function GET(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await getReadableBrowserTaskApplication(request.headers);
    const { taskId: rawTaskId } = await routeContext.params;
    const taskId = z.uuid().parse(rawTaskId);
    const result = await browser.application.get(browser.principal, { taskId });
    return Response.json({ task: browser.serializeTask(result.task) });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}

export async function PATCH(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const input = taskActionMutationSchema.parse(await request.json());
    const { taskId: rawTaskId } = await routeContext.params;
    const taskId = z.uuid().parse(rawTaskId);
    const result =
      input.action === "complete"
        ? await browser.application.setCompleted(browser.principal, {
            mutationId: input.mutationId,
            taskId,
            expectedVersion: input.expectedVersion,
            completed: input.completed
          })
        : input.action === "update"
          ? await browser.application.update(browser.principal, {
              mutationId: input.mutationId,
              taskId,
              expectedVersion: input.expectedVersion,
              changes: {
                ...(input.values.title === undefined ? {} : { title: input.values.title }),
                ...(input.values.notes === undefined ? {} : { notes: input.values.notes }),
                ...(input.values.plannedMinutes === undefined
                  ? {}
                  : { plannedMinutes: input.values.plannedMinutes }),
                ...(input.values.priority === undefined ? {} : { priority: input.values.priority })
              }
            })
          : input.action === "unlink_calendar_origin"
            ? await browser.application.unlinkCalendarOrigin(browser.principal, {
                mutationId: input.mutationId,
                taskId,
                expectedVersion: input.expectedVersion
              })
            : input.action === "move"
              ? await browser.application.move(browser.principal, {
                  mutationId: input.mutationId,
                  taskId,
                  expectedVersion: input.expectedVersion,
                  placement: canonicalPlacement(
                    input.values.plannedDate,
                    input.values.backlogWeekStart
                  )
                })
              : input.action === "set_due"
                ? await browser.application.setDue(browser.principal, {
                    mutationId: input.mutationId,
                    taskId,
                    expectedVersion: input.expectedVersion,
                    due: { date: input.dueDate, time: input.dueTime }
                  })
                : input.action === "clear_due"
                  ? await browser.application.clearDue(browser.principal, {
                      mutationId: input.mutationId,
                      taskId,
                      expectedVersion: input.expectedVersion
                    })
                  : input.action === "trash"
                    ? await browser.application.trash(browser.principal, {
                        mutationId: input.mutationId,
                        taskId,
                        expectedVersion: input.expectedVersion
                      })
                    : await browser.application.restore(browser.principal, {
                        mutationId: input.mutationId,
                        taskId,
                        expectedVersion: input.expectedVersion
                      });
    return Response.json({ task: browser.serializeTask(result.task) });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}

export async function DELETE(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const input = taskVersionMutationSchema.parse(await request.json());
    const { taskId: rawTaskId } = await routeContext.params;
    const taskId = z.uuid().parse(rawTaskId);
    const result = await browser.application.delete(browser.principal, {
      ...input,
      taskId
    });
    return Response.json(result);
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
