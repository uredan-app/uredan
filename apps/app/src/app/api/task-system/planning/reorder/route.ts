import {
  canonicalPlacement,
  prepareBrowserTaskApplicationMutation
} from "@/lib/task-application-server";
import { reorderPlanningMutationSchema, taskSystemRouteError } from "@/lib/task-system-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PUT(request: Request): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const input = reorderPlanningMutationSchema.parse(await request.json());
    const result = await browser.application.reorder(browser.principal, {
      mutationId: input.mutationId,
      lists: input.lists.map(({ plannedDate, backlogWeekStart, taskIds }) => ({
        placement: canonicalPlacement(plannedDate, backlogWeekStart),
        taskIds
      })),
      expectedVersions: input.expectedVersions
    });
    return Response.json({ tasks: result.tasks.map(browser.serializeTask) });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
