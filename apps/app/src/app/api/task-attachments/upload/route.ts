import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { z } from "zod";

import {
  MAX_TASK_ATTACHMENT_BYTES,
  taskAttachmentContentTypeAllowed,
  taskAttachmentUploadPath
} from "@/lib/task-attachment-storage";
import { prepareTaskSystemMutation, taskSystemRouteError } from "@/lib/task-system-server";

const uploadPayloadSchema = z
  .object({
    taskId: z.uuid(),
    attachmentId: z.uuid(),
    filename: z.string().trim().min(1).max(240),
    contentType: z.string().trim().min(1).max(200),
    sizeBytes: z.number().int().min(1).max(MAX_TASK_ATTACHMENT_BYTES)
  })
  .strict();

export async function POST(request: Request): Promise<Response> {
  try {
    const context = await prepareTaskSystemMutation(request);
    const body = (await request.json()) as HandleUploadBody;
    const result = await handleUpload({
      request,
      body,
      async onBeforeGenerateToken(pathname, clientPayload) {
        const input = uploadPayloadSchema.parse(JSON.parse(clientPayload ?? "null"));
        if (!taskAttachmentContentTypeAllowed(input.contentType)) {
          throw new Error("The selected file type is not supported.");
        }
        const task = await context.taskRepository.getById(context.ownerId, input.taskId);
        if (!task) throw new Error("The task was not found.");
        const expectedPathname = taskAttachmentUploadPath({
          ownerId: context.ownerId,
          taskId: input.taskId,
          attachmentId: input.attachmentId,
          filename: input.filename
        });
        if (pathname !== expectedPathname) throw new Error("The upload path was invalid.");
        return {
          allowedContentTypes: [input.contentType],
          maximumSizeInBytes: MAX_TASK_ATTACHMENT_BYTES,
          addRandomSuffix: true,
          allowOverwrite: false,
          validUntil: Date.now() + 10 * 60 * 1_000,
          tokenPayload: null
        };
      }
    });
    return Response.json(result);
  } catch (error) {
    return taskSystemRouteError(error);
  }
}
