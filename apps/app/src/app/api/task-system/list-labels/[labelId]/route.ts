import {
  advancedTaskSystemRouteError,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

type RouteContext = {
  params: Promise<{ labelId: string }>;
};

export async function DELETE(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const { labelId } = await routeContext.params;
    const result = await browser.application.removeListLabel(browser.principal, {
      ...(await readAdvancedTaskJsonObject(request)),
      labelId: parseAdvancedTaskRouteId(labelId)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
