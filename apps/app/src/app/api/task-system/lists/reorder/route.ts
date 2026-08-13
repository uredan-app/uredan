import {
  prepareBrowserTaskApplicationMutation,
  reorderListsMutationSchema,
  taskSystemRouteError
} from "@/lib/task-server";

export async function PUT(request: Request): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const input = reorderListsMutationSchema.parse(await request.json());
    const result = await browser.application.reorderListsV3(browser.principal, input);
    return Response.json({ lists: result.lists.map(browser.serializeList) });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
