import {
  advancedTaskSystemRouteError,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

type RouteContext = {
  params: Promise<{ seriesId: string }>;
};

export async function PATCH(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const body = await readAdvancedTaskJsonObject(request);
    const { seriesId: rawSeriesId } = await routeContext.params;
    const seriesId = parseAdvancedTaskRouteId(rawSeriesId);
    const result = await browser.application.applyRecurrence(browser.principal, {
      ...body,
      seriesId
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
