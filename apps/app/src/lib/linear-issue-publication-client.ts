import { z } from "zod";
import { readTaskSystemJson, TaskSystemRequestError } from "./task-system-request";
import { linearIssueReviewInputClientSchema } from "./linear-issue-review-client";
import {
  linearIssueReviewOutputV2ClientSchema,
  type LinearIssueReviewV2
} from "./linear-issue-review-v2-client";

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
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const linearIssuePublishV2ClientSchema = linearIssueReviewInputClientSchema
  .extend({
    operationId: uuid,
    reviewHandle: z.string().min(32).max(4096),
    confirmation: z
      .object({
        reviewDigest: digest,
        contentDigest: digest,
        effect: z.literal("creates_visible_issue_may_notify")
      })
      .strict()
  })
  .strict();
const noSend = z
  .object({
    error: z.string().min(1).max(1000),
    code: z.enum([
      "invalid_request",
      "authentication_required",
      "read_only",
      "unsafe_request",
      "not_found",
      "task_conflict",
      "insufficient_scope",
      "rate_limited"
    ]),
    publicationRequest: z
      .object({
        version: z.literal(2),
        taskId: uuid,
        operationId: uuid,
        disposition: z.literal("not_dispatched")
      })
      .strict()
  })
  .strict();
const noSendStatuses: Record<z.output<typeof noSend>["code"], number> = {
  invalid_request: 400,
  authentication_required: 401,
  read_only: 403,
  unsafe_request: 403,
  not_found: 404,
  task_conflict: 409,
  insufficient_scope: 403,
  rate_limited: 429
};
export class LinearIssueRequestNotSentError extends TaskSystemRequestError {}

/** Build and validate the frozen review before reserving a UUID or sending. */
export function linearIssuePublishInput(reviewValue: LinearIssueReviewV2, operationId: string) {
  const review = linearIssueReviewOutputV2ClientSchema.parse(reviewValue);
  return linearIssuePublishV2ClientSchema.parse({
    provider: "linear",
    taskId: review.taskId,
    taskVersion: review.taskVersion,
    connectionId: review.connectionId,
    teamId: review.destination.team.id,
    projectId: review.project?.id ?? null,
    fields: review.fields,
    operationId,
    reviewHandle: review.reviewHandle,
    confirmation: {
      reviewDigest: review.reviewDigest,
      contentDigest: review.contentDigest,
      effect: review.effect
    }
  });
}

/** Minimal browser-only recovery identity. It contains no reviewed content. */
export function linearIssueReservationKey(ownerId: string, taskId: string) {
  return `uredan:linear-issue:v2:${uuid.parse(ownerId)}:${uuid.parse(taskId)}`;
}
export const linearIssueReservation = {
  read(ownerId: string, taskId: string) {
    const value = sessionStorage.getItem(linearIssueReservationKey(ownerId, taskId));
    return value === null ? null : uuid.parse(value);
  },
  retain(ownerId: string, taskId: string, operationId: string) {
    sessionStorage.setItem(linearIssueReservationKey(ownerId, taskId), uuid.parse(operationId));
  },
  clear(ownerId: string, taskId: string, operationId: string) {
    const key = linearIssueReservationKey(ownerId, taskId);
    if (sessionStorage.getItem(key) === uuid.parse(operationId)) sessionStorage.removeItem(key);
  }
};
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
  /** One call per fresh reservation; callers must never resubmit an unknown UUID. */
  async publish(inputValue: z.input<typeof linearIssuePublishV2ClientSchema>) {
    const input = linearIssuePublishV2ClientSchema.parse(inputValue);
    const response = await fetch(`/api/task-system/tasks/${input.taskId}/external-issues-v2`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(180_000),
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(input)
    });
    if (!response.ok) {
      const payload: unknown = await response.json().catch(() => null);
      const verdict = noSend.safeParse(payload);
      if (
        verdict.success &&
        response.status === noSendStatuses[verdict.data.code] &&
        verdict.data.publicationRequest.taskId === input.taskId &&
        verdict.data.publicationRequest.operationId === input.operationId
      )
        throw new LinearIssueRequestNotSentError(
          response,
          verdict.data,
          "The issue request was not sent."
        );
      throw new Error("The issue result needs an exact status check.");
    }
    const result = linearIssueOperationClientSchema.parse(await readTaskSystemJson(response));
    if (result.taskId !== input.taskId || result.operationId !== input.operationId)
      throw new Error("Issue result changed.");
    return result;
  },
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
