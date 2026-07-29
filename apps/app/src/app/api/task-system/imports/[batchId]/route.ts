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
  params: Promise<{ batchId: string }>;
};

async function batchIdFrom(routeContext: RouteContext): Promise<string> {
  const { batchId } = await routeContext.params;
  return parseAdvancedTaskRouteId(batchId);
}

export async function GET(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await getReadableAdvancedBrowserTaskApplication(request.headers);
    const result = await browser.application.getImportStatus(browser.principal, {
      batchId: await batchIdFrom(routeContext)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

export async function DELETE(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const body = await readAdvancedTaskJsonObject(request);
    const result = await browser.application.cancelImport(browser.principal, {
      ...body,
      batchId: await batchIdFrom(routeContext)
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
