import { createTaskAttachmentUploadRepository, TaskNotFoundError } from "@uredan/db";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { z } from "zod";

import {
  MAX_TASK_ATTACHMENT_BYTES,
  taskAttachmentContentTypeAllowed,
  taskAttachmentUploadPath
} from "@/lib/task-attachment-storage";
import { prepareTaskSystemMutation, taskSystemRouteError } from "@/lib/task-server";

const uploadPayloadSchema = z
  .object({
    taskId: z.uuid(),
    attachmentId: z.uuid(),
    filename: z.string().trim().min(1).max(240),
    contentType: z.string().trim().min(1).max(200),
    sizeBytes: z.number().int().min(1).max(MAX_TASK_ATTACHMENT_BYTES)
  })
  .strict();

/**
 * An upload this route will never accept as sent: an unsupported type or a path that does not
 * match the payload. It is a 400, so the offline transfer (ADR 0056, "Retry") stops retrying.
 */
class UploadRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadRefusedError";
  }
}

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
          throw new UploadRefusedError("The selected file type is not supported.");
        }
        // A task in Trash can take attachments (ADR 0056, "Task in Trash").
        const task = await context.taskRepository.getByIdIncludingTrash(
          context.ownerId,
          input.taskId
        );
        if (!task) throw new TaskNotFoundError(input.taskId);
        const expectedPathname = taskAttachmentUploadPath({
          ownerId: context.ownerId,
          taskId: input.taskId,
          attachmentId: input.attachmentId,
          filename: input.filename
        });
        if (pathname !== expectedPathname) {
          throw new UploadRefusedError("The upload path was invalid.");
        }
        // ADR 0056, "Retry": counted before the token exists, so the retried-upload sweep finds
        // every object a token can store under this attachment's prefix.
        await createTaskAttachmentUploadRepository().recordIssued({
          ownerId: context.ownerId,
          taskId: input.taskId,
          attachmentId: input.attachmentId
        });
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
    if (error instanceof UploadRefusedError) {
      return Response.json(
        { error: error.message, code: "upload_refused" },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    return taskSystemRouteError(error);
  }
}
