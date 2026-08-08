import { prepareBrowserTaskApplicationMutation } from "@/lib/task-application-server";
import { taskSystemRouteError } from "@/lib/task-system-server";
import { z } from "zod";

type RouteContext = { params: Promise<{ attachmentId: string }> };

export async function DELETE(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const { attachmentId: rawAttachmentId } = await routeContext.params;
    const attachmentId = z.uuid().parse(rawAttachmentId);
    const result = await browser.application.removeAttachment(browser.principal, { attachmentId });
    return Response.json(result);
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
