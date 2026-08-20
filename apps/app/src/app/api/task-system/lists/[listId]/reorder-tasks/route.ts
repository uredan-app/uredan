import {
  advancedTaskSystemRouteError,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/task-server";

type RouteContext = {
  params: Promise<{ listId: string }>;
};

export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const result = await browser.application.reorderListTasks(browser.principal, {
      ...(await readAdvancedTaskJsonObject(request)),
      listId: parseAdvancedTaskRouteId((await context.params).listId)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
