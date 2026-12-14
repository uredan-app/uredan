import { z } from "zod";

import { mutationBase } from "./mutation-base";
import { syncTaskSchema } from "./task";

/** Trash: moving a task to Trash, and restoring it. */

export const deleteMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("delete")
  })
  .strict();

/**
 * Restoring a task from Trash (ADR 0055, "Task restore"; Track B step B4). `baseRevision` is the
 * revision of the Trash change this device holds. The server restores its own trashed row at its
 * current version, read under the owner lock, so no client sends a version: an active task is a
 * no-op, and a task deleted forever is a `deleted` conflict.
 *
 * `task` is the task as this device last synced it in Trash, so the replica shows it restored
 * before the next pull, as `set-status` carries its definition. The server ignores it.
 */
export const restoreMutationSchema = z
  .object({
    ...mutationBase,
    kind: z.literal("restore"),
    task: syncTaskSchema
  })
  .strict()
  .refine(({ taskId, task }) => task.id === taskId, "The task must be the one restored.");

/** The Trash family, in registry order. */
export const trashMutationSchemas = [deleteMutationSchema] as const;

/**
 * The restore family (Track B step B4), registered after every earlier family so the registry's
 * kind, gate, and switch lists only grow at their ends.
 */
export const restoreMutationSchemas = [restoreMutationSchema] as const;
