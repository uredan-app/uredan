import { readPrivateTaskAttachment } from "@/lib/task-attachment-storage";
import { getReadableTaskSystemContext, taskSystemRouteError } from "@/lib/task-system-server";
import { z } from "zod";

type RouteContext = { params: Promise<{ attachmentId: string }> };

function contentDisposition(filename: string, download: boolean): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${download ? "attachment" : "inline"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export async function GET(request: Request, routeContext: RouteContext): Promise<Response> {
  try {
    const context = await getReadableTaskSystemContext(request.headers);
    const { attachmentId: rawAttachmentId } = await routeContext.params;
    const attachmentId = z.uuid().parse(rawAttachmentId);
    const attachment = await context.taskAttachmentRepository.get(context.ownerId, attachmentId);
    if (!attachment)
      return Response.json({ error: "The attachment was not found." }, { status: 404 });
    const blob = await readPrivateTaskAttachment(attachment.pathname);
    if (!blob) return Response.json({ error: "The attachment was not found." }, { status: 404 });
    const download =
      new URL(request.url).searchParams.get("download") === "1" ||
      !attachment.contentType.startsWith("image/");
    return new Response(blob.stream, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": attachment.contentType,
        "Content-Disposition": contentDisposition(attachment.filename, download),
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
