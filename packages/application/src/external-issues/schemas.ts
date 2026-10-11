import { createHash } from "node:crypto";

import { z } from "zod";

import { linearSourceUrlSchema, linearUuidSchema } from "../integrations/linear/contract-v1";
import {
  issueReviewHandleV1Schema,
  issueReviewPrepareV1InputSchema
} from "../issue-reviews/schemas";

import { issueReviewPrepareV2InputSchema } from "../issue-reviews/schemas-v2";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z.number().int().min(1).max(2_147_483_647);
export const externalIssuePublishV1InputSchema = issueReviewPrepareV1InputSchema
  .extend({
    operationId: linearUuidSchema,
    reviewHandle: issueReviewHandleV1Schema,
    confirmation: z
      .object({
        reviewDigest: digest,
        contentDigest: digest,
        effect: z.literal("creates_visible_issue_may_notify")
      })
      .strict()
  })
  .strict();
export const externalIssuePublishV2InputSchema = issueReviewPrepareV2InputSchema
  .extend({
    operationId: linearUuidSchema,
    reviewHandle: issueReviewHandleV1Schema,
    confirmation: externalIssuePublishV1InputSchema.shape.confirmation
  })
  .strict();
export type ExternalIssuePublishV2Input = z.output<typeof externalIssuePublishV2InputSchema>;

export const externalIssueOperationV1InputSchema = z
  .object({
    provider: z.literal("linear"),
    taskId: linearUuidSchema,
    operationId: linearUuidSchema
  })
  .strict();
export const externalIssuePendingReadV1InputSchema = z
  .object({ provider: z.literal("linear"), taskId: linearUuidSchema })
  .strict();
export const externalIssueAcknowledgementV1Schema = z
  .object({
    issueId: linearUuidSchema,
    workspaceId: linearUuidSchema,
    teamId: linearUuidSchema,
    projectId: linearUuidSchema.nullable(),
    issueIdentifier: z
      .string()
      .max(100)
      .regex(/^[A-Za-z][A-Za-z0-9]*-[1-9][0-9]*$/),
    issueUrl: linearSourceUrlSchema
  })
  .strict()
  .refine((value) => {
    const path = new URL(value.issueUrl).pathname.split("/");
    return path[2] === "issue" && path[3] === value.issueIdentifier;
  });
export const externalIssueOperationV1OutputSchema = z
  .object({
    provider: z.literal("linear"),
    taskId: linearUuidSchema,
    operationId: linearUuidSchema,
    status: z.enum(["checking_creation", "link_pending", "linked", "not_created"]),
    issue: externalIssueAcknowledgementV1Schema.nullable(),
    linkedSourceId: linearUuidSchema.nullable(),
    recordedAt: z.iso.datetime({ offset: true })
  })
  .strict()
  .refine(
    (value) =>
      (value.issue !== null) === ["link_pending", "linked"].includes(value.status) &&
      (value.linkedSourceId !== null) === (value.status === "linked")
  );
export const externalIssuePendingReadV1OutputSchema = z
  .object({
    provider: z.literal("linear"),
    taskId: linearUuidSchema,
    operation: externalIssueOperationV1OutputSchema.nullable()
  })
  .strict()
  .refine((value) => !value.operation || value.operation.taskId === value.taskId);

/** Server-only content-free intent. Digests are bindings, never authority. */
export const externalIssueIntentV1Schema = z
  .object({
    operationId: linearUuidSchema,
    taskId: linearUuidSchema,
    taskVersion: z.number().int().min(0).max(2_147_483_647),
    connectionId: linearUuidSchema,
    providerSubjectId: linearUuidSchema,
    workspaceId: linearUuidSchema,
    viewerId: linearUuidSchema,
    workspaceUrlKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/),
    grantRevision: revision,
    scopeVersion: revision,
    teamId: linearUuidSchema,
    projectId: linearUuidSchema.nullable(),
    policyDigest: digest,
    catalogDigest: digest,
    reviewDigest: digest,
    contentDigest: digest,
    requestDigest: digest,
    conformanceDigest: digest,
    reviewExpiresAt: z.date(),
    recoveryIssueId: linearUuidSchema.nullable()
  })
  .strict();
/** Only the persistence port supplies this record; transports never receive it. */
export const externalIssueRecordV1Schema = externalIssueIntentV1Schema
  .extend({
    ownerId: linearUuidSchema,
    dispatchToken: linearUuidSchema,
    dispatchExpiresAt: z.date(),
    state: z.enum([
      "dispatching",
      "creation_uncertain",
      "provider_acknowledged",
      "linked",
      "not_created"
    ]),
    issueId: linearUuidSchema.nullable(),
    issueIdentifier: externalIssueAcknowledgementV1Schema.shape.issueIdentifier.nullable(),
    issueUrl: linearSourceUrlSchema.nullable(),
    linkedSourceId: linearUuidSchema.nullable(),
    updatedAt: z.date()
  })
  .strip();

export type ExternalIssuePublishV1Input = z.output<typeof externalIssuePublishV1InputSchema>;
export type ExternalIssueOperationV1Input = z.output<typeof externalIssueOperationV1InputSchema>;
export type ExternalIssueOperationV1Output = z.output<typeof externalIssueOperationV1OutputSchema>;
export type ExternalIssuePendingReadV1Input = z.output<
  typeof externalIssuePendingReadV1InputSchema
>;
export type ExternalIssuePendingReadV1Output = z.output<
  typeof externalIssuePendingReadV1OutputSchema
>;
export type ExternalIssueAcknowledgementV1 = z.output<typeof externalIssueAcknowledgementV1Schema>;
export type ExternalIssueIntentV1 = z.output<typeof externalIssueIntentV1Schema>;
export type ExternalIssueRecordV1 = z.output<typeof externalIssueRecordV1Schema>;
export function externalIssueRequestDigestV1(input: ExternalIssuePublishV1Input) {
  // An expired/replaced opaque handle cannot change the identity of an already
  // committed exact request. All editable fields and confirmed context remain bound.
  const { reviewHandle: _handle, ...intent } = input;
  return createHash("sha256")
    .update(JSON.stringify(["uredan-external-issue-request-v1", intent]))
    .digest("hex");
}
export function externalIssueRequestDigestV2(input: ExternalIssuePublishV2Input) {
  const { reviewHandle: _handle, ...intent } = externalIssuePublishV2InputSchema.parse(input);
  return createHash("sha256")
    .update(JSON.stringify(["uredan-external-issue-request-v2", intent]))
    .digest("hex");
}
export const externalIssueCapabilitySchemasById = {
  "external_issues.publish_v2": {
    input: externalIssuePublishV2InputSchema,
    output: externalIssueOperationV1OutputSchema
  },
  "external_issues.pending_read_v1": {
    input: externalIssuePendingReadV1InputSchema,
    output: externalIssuePendingReadV1OutputSchema
  },
  "external_issues.publish_v1": {
    input: externalIssuePublishV1InputSchema,
    output: externalIssueOperationV1OutputSchema
  },
  "external_issues.operation_read_v1": {
    input: externalIssueOperationV1InputSchema,
    output: externalIssueOperationV1OutputSchema
  },
  "external_issues.recover_v1": {
    input: externalIssueOperationV1InputSchema,
    output: externalIssueOperationV1OutputSchema
  }
} as const;
export type ExternalIssueCapabilityId = keyof typeof externalIssueCapabilitySchemasById;
