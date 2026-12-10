import {
  advancedTaskSystemRouteError,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/task-server";

type RouteContext = {
  params: Promise<{ seriesId: string }>;
};

export async function PATCH(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const body = await readAdvancedTaskJsonObject(request);
    const { seriesId: rawSeriesId } = await routeContext.params;
    const seriesId = parseAdvancedTaskRouteId(rawSeriesId);
    const result = await browser.application.applyRecurrenceV2(browser.principal, {
      ...body,
      seriesId
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
