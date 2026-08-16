import {
  advancedTaskSystemRouteError,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/task-server";

type RouteContext = {
  params: Promise<{ taskId: string }>;
};

export async function POST(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const body = await readAdvancedTaskJsonObject(request);
    const { taskId } = await routeContext.params;
    const result = await browser.application.promoteLegacyChecklistItems(browser.principal, {
      ...body,
      taskId: parseAdvancedTaskRouteId(taskId)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
