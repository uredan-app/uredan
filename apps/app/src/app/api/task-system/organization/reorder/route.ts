import {
  canonicalOrganization,
  prepareBrowserTaskApplicationMutation
} from "@/lib/task-application-server";
import { reorderOrganizationMutationSchema, taskSystemRouteError } from "@/lib/task-system-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PUT(request: Request): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const input = reorderOrganizationMutationSchema.parse(await request.json());
    const result = await browser.application.reorderOrganization(browser.principal, {
      mutationId: input.mutationId,
      organization: canonicalOrganization(input.listId),
      taskIds: input.taskIds,
      expectedVersions: input.expectedVersions
    });
    return Response.json({ tasks: result.tasks.map(browser.serializeTask) });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
