import {
  advancedTaskSystemRouteError,
  getReadableAdvancedBrowserTaskApplication,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";
import { z } from "zod";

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
    const listId = z.uuid().parse(new URL(request.url).searchParams.get("listId"));
    const result = await browser.application.getTaskListLabels(browser.principal, {
      taskId: await taskIdFrom(routeContext),
      listId
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

export async function PUT(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const result = await browser.application.assignListLabels(browser.principal, {
      ...(await readAdvancedTaskJsonObject(request)),
      taskId: await taskIdFrom(routeContext)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
