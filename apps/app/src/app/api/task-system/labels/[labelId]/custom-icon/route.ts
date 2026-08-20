import {
  advancedTaskSystemRouteError,
  getReadableAdvancedBrowserTaskApplication,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/task-server";

type RouteContext = {
  params: Promise<{ labelId: string }>;
};

async function labelId(context: RouteContext): Promise<string> {
  return parseAdvancedTaskRouteId((await context.params).labelId);
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const browser = await getReadableAdvancedBrowserTaskApplication(request.headers);
    const result = await browser.application.getCustomLabelIcon(browser.principal, {
      labelId: await labelId(context)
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
    const result = await browser.application.setCustomLabelIcon(browser.principal, {
      ...(await readAdvancedTaskJsonObject(request)),
      labelId: await labelId(context)
    });
    return Response.json({
      labelId: result.labelId,
      labelVersion: result.labelVersion,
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
    const result = await browser.application.setCustomLabelIcon(browser.principal, {
      ...body,
      labelId: await labelId(context),
      icon: null
    });
    return Response.json({
      labelId: result.labelId,
      labelVersion: result.labelVersion,
      hasCustomIcon: false
    });
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
