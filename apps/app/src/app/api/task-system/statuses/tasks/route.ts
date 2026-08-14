import {
  advancedTaskSystemRouteError,
  getReadableAdvancedBrowserTaskApplication,
  readAdvancedTaskJsonObject
} from "@/lib/task-server";

export async function POST(request: Request): Promise<Response> {
  try {
    const browser = await getReadableAdvancedBrowserTaskApplication(request.headers);
    const result = await browser.application.getTaskStatusesV3(
      browser.principal,
      await readAdvancedTaskJsonObject(request)
    );
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
