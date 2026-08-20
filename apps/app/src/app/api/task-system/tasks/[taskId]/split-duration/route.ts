import {
  advancedTaskSystemRouteError,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/task-server";

type RouteContext = {
  params: Promise<{ taskId: string }>;
};

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const { taskId } = await context.params;
    const result = await browser.application.splitTaskDuration(browser.principal, {
      ...(await readAdvancedTaskJsonObject(request)),
      sourceTaskId: parseAdvancedTaskRouteId(taskId)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
