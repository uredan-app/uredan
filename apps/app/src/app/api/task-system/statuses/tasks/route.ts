import {
  advancedTaskSystemRouteError,
  getReadableAdvancedBrowserTaskApplication,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

export async function POST(request: Request): Promise<Response> {
  try {
    const browser = await getReadableAdvancedBrowserTaskApplication(request.headers);
    const result = await browser.application.getTaskStatusesV2(
      browser.principal,
      await readAdvancedTaskJsonObject(request)
    );
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
