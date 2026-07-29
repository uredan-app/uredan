import {
  advancedTaskSystemRouteError,
  getReadableAdvancedBrowserTaskApplication,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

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
    const result = await browser.application.getReminder(browser.principal, {
      taskId: await taskIdFrom(routeContext)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

export async function PUT(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const body = await readAdvancedTaskJsonObject(request);
    const result = await browser.application.setReminder(browser.principal, {
      ...body,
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
    const { action, ...body } = await readAdvancedTaskJsonObject(request);
    const input = {
      ...body,
      taskId: await taskIdFrom(routeContext)
    };
    const result =
      action === "snooze"
        ? await browser.application.snoozeReminder(browser.principal, input)
        : action === "dismiss"
          ? await browser.application.dismissReminder(browser.principal, input)
          : null;
    if (!result) {
      return Response.json(
        { error: { code: "INVALID_INPUT", message: "The reminder action was not valid." } },
        { status: 400 }
      );
    }
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

export async function DELETE(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const body = await readAdvancedTaskJsonObject(request);
    const result = await browser.application.cancelReminder(browser.principal, {
      ...body,
      taskId: await taskIdFrom(routeContext)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
