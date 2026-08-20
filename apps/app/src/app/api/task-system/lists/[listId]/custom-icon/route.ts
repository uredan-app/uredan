import {
  advancedTaskSystemRouteError,
  getReadableAdvancedBrowserTaskApplication,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/task-server";

type RouteContext = {
  params: Promise<{ listId: string }>;
};

async function listId(context: RouteContext): Promise<string> {
  return parseAdvancedTaskRouteId((await context.params).listId);
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const browser = await getReadableAdvancedBrowserTaskApplication(request.headers);
    const result = await browser.application.getCustomListIcon(browser.principal, {
      listId: await listId(context)
    });
    if (!result.icon) {
      return Response.json({ error: "Custom icon not found." }, { status: 404 });
    }
    return new Response(Buffer.from(result.icon.contentBase64, "base64"), {
      headers: {
        "Cache-Control": "private, max-age=300, must-revalidate",
        "Content-Length": String(result.icon.byteSize),
        "Content-Type": result.icon.contentType,
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const result = await browser.application.setCustomListIcon(browser.principal, {
      ...(await readAdvancedTaskJsonObject(request)),
      listId: await listId(context)
    });
    return Response.json({
      listId: result.listId,
      listVersion: result.listVersion,
      hasCustomIcon: result.icon !== null
    });
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const body = await readAdvancedTaskJsonObject(request);
    const result = await browser.application.setCustomListIcon(browser.principal, {
      ...body,
      listId: await listId(context),
      icon: null
    });
    return Response.json({
      listId: result.listId,
      listVersion: result.listVersion,
      hasCustomIcon: false
    });
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
