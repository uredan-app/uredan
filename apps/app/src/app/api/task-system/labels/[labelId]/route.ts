import {
  advancedTaskSystemRouteError,
  parseAdvancedTaskRouteId,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ labelId: string }>;
};

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const { labelId: rawLabelId } = await context.params;
    const labelId = parseAdvancedTaskRouteId(rawLabelId);
    const result = await browser.application.removeLabel(browser.principal, {
      ...(await readAdvancedTaskJsonObject(request)),
      labelId
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
