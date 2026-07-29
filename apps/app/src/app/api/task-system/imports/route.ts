import {
  advancedTaskSystemRouteError,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const result = await browser.application.previewImport(
      browser.principal,
      await readAdvancedTaskJsonObject(request)
    );
    return Response.json(result, { status: 201 });
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
