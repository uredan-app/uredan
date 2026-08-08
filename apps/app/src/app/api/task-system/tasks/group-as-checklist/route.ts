import {
  advancedTaskSystemRouteError,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/advanced-task-system-server";

export async function POST(request: Request): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const result = await browser.application.groupTasksAsChecklist(
      browser.principal,
      await readAdvancedTaskJsonObject(request)
    );
    return Response.json(result, { status: 201 });
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
