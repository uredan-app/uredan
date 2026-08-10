import {
  advancedTaskSystemRouteError,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

export async function PUT(request: Request): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const result = await browser.application.reorderLabels(
      browser.principal,
      await readAdvancedTaskJsonObject(request)
    );
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
