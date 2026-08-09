import {
  advancedTaskSystemRouteError,
  getReadableAdvancedBrowserTaskApplication,
  parseAdvancedArchivedQuery,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

type RouteContext = {
  params: Promise<{ listId: string }>;
};

async function listIdFrom(routeContext: RouteContext): Promise<string> {
  const { listId } = await routeContext.params;
  return parseAdvancedTaskRouteId(listId);
}

export async function GET(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await getReadableAdvancedBrowserTaskApplication(request.headers);
    const url = new URL(request.url);
    const result = await browser.application.listListLabels(browser.principal, {
      listId: await listIdFrom(routeContext),
      archived: parseAdvancedArchivedQuery(url.searchParams.get("archived"))
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

export async function POST(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const result = await browser.application.applyListLabel(browser.principal, {
      listId: await listIdFrom(routeContext),
      ...(await readAdvancedTaskJsonObject(request))
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
