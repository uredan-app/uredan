import { z } from "zod";
import { readTaskSystemJson } from "./task-system-request";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const issue = z
  .object({
    issueId: uuid,
    workspaceId: uuid,
    teamId: uuid,
    projectId: uuid.nullable(),
    issueIdentifier: z
      .string()
      .max(100)
      .regex(/^[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*$/),
    issueUrl: z
      .url()
      .max(2048)
      .refine((value) => {
        const url = new URL(value);
        return (
          url.protocol === "https:" &&
          url.hostname === "linear.app" &&
          !url.port &&
          !url.username &&
          !url.password &&
          !url.search &&
          !url.hash &&
          value === url.toString() &&
          /^\/[A-Za-z0-9][A-Za-z0-9-]{0,99}\/issue\/[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*(?:\/[A-Za-z0-9][A-Za-z0-9-]{0,249})?$/.test(
            url.pathname
          )
        );
      })
  })
  .strict()
  .refine((value) => new URL(value.issueUrl).pathname.split("/")[3] === value.issueIdentifier);
export const linearIssueOperationClientSchema = z
  .object({
    provider: z.literal("linear"),
    taskId: uuid,
    operationId: uuid,
    status: z.enum(["checking_creation", "link_pending", "linked", "not_created"]),
    issue: issue.nullable(),
    linkedSourceId: uuid.nullable(),
    recordedAt: z.iso.datetime({ offset: true })
  })
  .strict()
  .refine(
    (value) =>
      (value.issue !== null) === ["link_pending", "linked"].includes(value.status) &&
      (value.linkedSourceId !== null) === (value.status === "linked")
  );
export const linearIssuePendingClientSchema = z
  .object({
    provider: z.literal("linear"),
    taskId: uuid,
    operation: linearIssueOperationClientSchema.nullable()
  })
  .strict()
  .refine((value) => !value.operation || value.operation.taskId === value.taskId);
export type LinearIssueOperation = z.output<typeof linearIssueOperationClientSchema>;
const path = (taskId: string) => `/api/task-system/tasks/${uuid.parse(taskId)}/external-issues`;
async function operationRequest(
  taskId: string,
  operationId: string,
  recover: boolean,
  signal: AbortSignal
) {
  const expectedTask = uuid.parse(taskId),
    expectedOperation = uuid.parse(operationId);
  const response = await fetch(
    `${path(taskId)}/operations/${expectedOperation}${recover ? "/recover" : ""}`,
    {
      method: recover ? "POST" : "GET",
      cache: "no-store",
      signal,
      ...(recover ? { headers: { "content-type": "application/json" }, body: "{}" } : {})
    }
  );
  const result = linearIssueOperationClientSchema.parse(await readTaskSystemJson(response));
  if (result.taskId !== expectedTask || result.operationId !== expectedOperation)
    throw new Error("Issue result changed.");
  return result;
}
export const linearIssuePublicationClient = {
  async pending(taskId: string, signal: AbortSignal) {
    const expectedTask = uuid.parse(taskId);
    const result = linearIssuePendingClientSchema.parse(
      await readTaskSystemJson(
        await fetch(`${path(taskId)}/pending`, { cache: "no-store", signal })
      )
    );
    if (result.taskId !== expectedTask) throw new Error("Issue result changed.");
    return result.operation;
  },
  read: (taskId: string, operationId: string, signal: AbortSignal) =>
    operationRequest(taskId, operationId, false, signal),
  recover: (taskId: string, operationId: string, signal: AbortSignal) =>
    operationRequest(taskId, operationId, true, signal)
};
