import {
  advancedTaskSystemRouteError,
  getReadableAdvancedBrowserTaskApplication,
  parseAdvancedArchivedQuery,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  try {
    const browser = await getReadableAdvancedBrowserTaskApplication(request.headers);
    const url = new URL(request.url);
    const result = await browser.application.listSavedViews(browser.principal, {
      archived: parseAdvancedArchivedQuery(url.searchParams.get("archived"))
    });
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const result = await browser.application.applySavedView(
      browser.principal,
      await readAdvancedTaskJsonObject(request)
    );
    return Response.json(result);
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
