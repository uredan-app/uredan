import { z } from "zod";

import { entityRecordKey } from "./gates";
import { mutationBase } from "./mutation-base";

/** ADR 0024's per-file bound, which `attachments.add` enforces too. */
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/**
 * Attachments (ADR 0056, "Upload queue"). Both kinds address the task, so they are ordered behind
 * its create and reviewed with it, and each also writes its `attachment` entity.
 *
 * `add-attachment` finalizes a file this device uploaded. It is queued when the file is saved on
 * the device, with `pathname` null, and held until the upload records the Blob storage path; the
 * replica never sends it before. The server refuses a null `pathname` as invalid, then calls
 * `attachments.add`, which checks the object at the owner and task path.
 */
export const attachmentAddMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("add-attachment"),
    attachmentId: z.uuid(),
    filename: z.string().min(1).max(240),
    contentType: z.string().min(1).max(200),
    sizeBytes: z.number().int().min(1).max(MAX_ATTACHMENT_BYTES),
    /** Lowercase hex SHA-256 of the bytes saved on the device. */
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    /** The Blob storage path the upload returned, or null while the file waits to upload. */
    pathname: z.string().min(1).max(1000).nullable()
  })
  .strict();

/**
 * `remove-attachment` removes an uploaded attachment through `attachments.remove`. Removing one
 * that is already gone applies as a no-op. A file that never uploaded is cancelled on the device
 * instead and never queues this.
 */
export const attachmentRemoveMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("remove-attachment"),
    attachmentId: z.uuid()
  })
  .strict();

/** The attachment family, in registry order. */
export const attachmentMutationSchemas = [
  attachmentAddMutationSchema,
  attachmentRemoveMutationSchema
] as const;

/**
 * The attachment each kind writes besides its task, read from the raw mutation as gates are. A
 * removal therefore waits behind a held add of the same attachment.
 */
export function attachmentRecordKeys(rawMutation: Readonly<Record<string, unknown>>): string[] {
  const { attachmentId } = rawMutation;
  return typeof attachmentId === "string" && attachmentId.length > 0
    ? [entityRecordKey("attachment", attachmentId)]
    : [];
}
