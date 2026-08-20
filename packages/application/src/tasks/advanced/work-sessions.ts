import { z } from "zod";

import { taskIdSchema, taskVersionSchema } from "../schemas";
import { advancedEntityIdSchema, entityVersionSchema, instantSchema } from "./shared";

export const taskWorkSessionProviderSchema = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .regex(/^[a-z][a-z0-9-]*$/);
export const taskWorkSessionClientNameSchema = z.string().trim().min(1).max(80);
export const taskWorkSessionRoleSchema = z.enum(["worker", "reviewer", "verifier"]);
export const taskWorkSessionStatusSchema = z.enum([
  "working",
  "waiting",
  "completed",
  "failed",
  "cancelled"
]);
export const taskWorkSessionReferenceIdSchema = z.string().trim().min(1).max(500);
export const taskWorkSessionReferenceUrlSchema = z
  .string()
  .trim()
  .max(2_048)
  .url()
  .superRefine((value, context) => {
    const url = new URL(value);
    if (!new Set(["https:", "codex:"]).has(url.protocol)) {
      context.addIssue({
        code: "custom",
        message: "Work-session links must use HTTPS or the Codex app scheme."
      });
    }
    if (url.username || url.password) {
      context.addIssue({
        code: "custom",
        message: "Work-session links cannot contain embedded credentials."
      });
    }
  });

export const taskWorkSessionSchema = z
  .object({
    id: advancedEntityIdSchema,
    taskId: taskIdSchema,
    provider: taskWorkSessionProviderSchema,
    clientName: taskWorkSessionClientNameSchema,
    role: taskWorkSessionRoleSchema,
    status: taskWorkSessionStatusSchema,
    referenceId: taskWorkSessionReferenceIdSchema.nullable(),
    referenceUrl: taskWorkSessionReferenceUrlSchema.nullable(),
    version: entityVersionSchema,
    startedAt: instantSchema,
    updatedAt: instantSchema,
    finishedAt: instantSchema.nullable()
  })
  .strict()
  .superRefine((session, context) => {
    const terminal = new Set(["completed", "failed", "cancelled"]).has(session.status);
    if (terminal !== (session.finishedAt !== null)) {
      context.addIssue({
        code: "custom",
        message: "Only terminal work sessions have a finish time.",
        path: ["finishedAt"]
      });
    }
  });

export const taskWorkSessionsSchema = z.array(taskWorkSessionSchema).max(100);

export const taskWorkSessionMutationOutputSchema = z
  .object({
    session: taskWorkSessionSchema,
    taskVersion: taskVersionSchema
  })
  .strict();

export type TaskWorkSession = z.output<typeof taskWorkSessionSchema>;
export type TaskWorkSessionMutationOutput = z.output<typeof taskWorkSessionMutationOutputSchema>;
