import { prepareBrowserTaskApplicationMutation } from "@/lib/task-application-server";
import { reorderListsMutationSchema, taskSystemRouteError } from "@/lib/task-system-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PUT(request: Request): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const input = reorderListsMutationSchema.parse(await request.json());
    const result = await browser.application.reorderLists(browser.principal, input);
    return Response.json({ lists: result.lists.map(browser.serializeList) });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
