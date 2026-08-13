import {
  advancedTaskSystemRouteError,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

type RouteContext = { params: Promise<{ taskId: string }> };

export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const { taskId } = await context.params;
    const result = await browser.application.assignTaskStatusV2(browser.principal, {
      ...(await readAdvancedTaskJsonObject(request)),
      taskId: parseAdvancedTaskRouteId(taskId)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
