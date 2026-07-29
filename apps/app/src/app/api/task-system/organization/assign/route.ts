import {
  canonicalOrganization,
  prepareBrowserTaskApplicationMutation
} from "@/lib/task-application-server";
import { assignOrganizationMutationSchema, taskSystemRouteError } from "@/lib/task-system-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function PUT(request: Request): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const input = assignOrganizationMutationSchema.parse(await request.json());
    const result = await browser.application.assignOrganization(browser.principal, {
      mutationId: input.mutationId,
      taskIds: input.taskIds,
      organization: canonicalOrganization(input.listId),
      expectedVersions: input.expectedVersions,
      expectedListVersion: input.expectedListVersion
    });
    return Response.json({ tasks: result.tasks.map(browser.serializeTask) });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
