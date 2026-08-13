import {
  advancedTaskSystemRouteError,
  getReadableAdvancedBrowserTaskApplication,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

type RouteContext = {
  params: Promise<{ taskId: string }>;
};

async function taskIdFrom(routeContext: RouteContext): Promise<string> {
  const { taskId } = await routeContext.params;
  return parseAdvancedTaskRouteId(taskId);
}

export async function GET(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await getReadableAdvancedBrowserTaskApplication(request.headers);
    const result = await browser.application.getChecklist(browser.principal, {
      taskId: await taskIdFrom(routeContext)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

export async function PATCH(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const body = await readAdvancedTaskJsonObject(request);
    const result = await browser.application.applyChecklist(browser.principal, {
      ...body,
      taskId: await taskIdFrom(routeContext)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

export async function POST(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const body = await readAdvancedTaskJsonObject(request);
    const result = await browser.application.convertChecklistItemToTask(browser.principal, {
      ...body,
      taskId: await taskIdFrom(routeContext)
    });
    return Response.json(result, { status: 201 });
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
