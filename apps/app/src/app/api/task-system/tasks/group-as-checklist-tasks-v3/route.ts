import {
  advancedTaskSystemRouteError,
  prepareAdvancedBrowserTaskApplicationMutation,
  readAdvancedTaskJsonObject
} from "@/lib/task-server";

export async function POST(request: Request): Promise<Response> {
  try {
    const browser = await prepareAdvancedBrowserTaskApplicationMutation(request);
    const result = await browser.application.groupTasksAsChecklistTasksV3(
      browser.principal,
      await readAdvancedTaskJsonObject(request)
    );
    return Response.json(result, { status: 201 });
  } catch (error) {
    return advancedTaskSystemRouteError(error);
  }
}
