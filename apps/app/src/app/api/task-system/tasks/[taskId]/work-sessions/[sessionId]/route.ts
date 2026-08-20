import {
  advancedTaskSystemRouteError,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/task-server";

type RouteContext = { params: Promise<{ taskId: string; sessionId: string }> };

export async function PATCH(request: Request, context: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const { taskId, sessionId } = await context.params;
    const result = await browser.application.updateWorkSession(browser.principal, {
      ...(await readAdvancedTaskJsonObject(request)),
      taskId: parseAdvancedTaskRouteId(taskId),
      sessionId: parseAdvancedTaskRouteId(sessionId)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
