import {
  getReadableBrowserTaskApplication,
  prepareBrowserTaskApplicationMutation,
  taskSystemRouteError
} from "@/lib/task-server";

function withContentUrl<T extends { id: string }>(attachment: T) {
  return {
    ...attachment,
    contentUrl: `/api/task-attachments/${encodeURIComponent(attachment.id)}/content`
  };
}

export async function GET(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const browser = await getReadableBrowserTaskApplication(request.headers);
    const result = await browser.application.listAttachments(browser.principal, {
      category: url.searchParams.get("category") ?? undefined,
      taskId: url.searchParams.get("taskId") ?? undefined,
      query: url.searchParams.get("query") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: url.searchParams.has("limit") ? Number(url.searchParams.get("limit")) : undefined
    });
    return Response.json({
      ...result,
      attachments: result.attachments.map(withContentUrl)
    });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const browser = await prepareBrowserTaskApplicationMutation(request);
    const result = await browser.application.addAttachmentV2(
      browser.principal,
      await request.json()
    );
    return Response.json(
      { attachment: withContentUrl(result.attachment), taskVersion: result.taskVersion },
      { status: 201 }
    );
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
