import {
  advancedTaskSystemRouteError,
  getReadableAdvancedBrowserTaskApplication,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  try {
    const browser = await getReadableAdvancedBrowserTaskApplication(request.headers);
    const url = new URL(request.url);
    const result = await browser.application.getRecurrence(browser.principal, {
      seriesId: url.searchParams.get("seriesId") ?? undefined,
      taskId: url.searchParams.get("taskId") ?? undefined
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const result = await browser.application.createRecurrence(
      browser.principal,
      await readAdvancedTaskJsonObject(request)
    );
    return Response.json(result, { status: 201 });
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
