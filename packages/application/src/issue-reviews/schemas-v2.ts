import { createHash } from "node:crypto";

import { z } from "zod";

import { linearIssueDestinationContextV2Schema } from "../integrations/linear/issue-destination-v2";
import {
  issueReviewBindingV1Schema,
  issueReviewPrepareV1InputSchema,
  issueReviewPrepareV1OutputSchema
} from "./schemas";

// The editable minimal fields are unchanged. The route/tool, destination,
// digest namespace and encrypted handle binding distinguish this version.
export const issueReviewPrepareV2InputSchema = issueReviewPrepareV1InputSchema;
export const issueReviewBindingV2Schema = z
  .object({ ...issueReviewBindingV1Schema.shape, reviewVersion: z.literal(2) })
  .strict()
  .refine((value) => Date.parse(value.expiresAt) - Date.parse(value.issuedAt) === 600_000);
export const issueReviewPrepareV2OutputSchema = z
  .object({
    ...issueReviewPrepareV1OutputSchema.shape,
    destination: linearIssueDestinationContextV2Schema
  })
  .strict()
  .refine(
    (value) =>
      new URL(value.taskBacklink).searchParams.get("task") === value.taskId &&
      value.exportedDescription ===
        `${value.fields.description}${value.fields.description ? "\n\n" : ""}[Open in Uredan](${value.taskBacklink})`
  );
export type IssueReviewPrepareV2Input = z.output<typeof issueReviewPrepareV2InputSchema>;
export type IssueReviewPrepareV2Output = z.output<typeof issueReviewPrepareV2OutputSchema>;
export type IssueReviewBindingV2 = z.output<typeof issueReviewBindingV2Schema>;
export function issueReviewDigestV2(
  purpose: "content" | "catalog" | "review" | "policy",
  value: unknown
) {
  return createHash("sha256")
    .update(JSON.stringify(["uredan-issue-review-v2", purpose, value]))
    .digest("hex");
}
export const issueReviewV2CapabilitySchemasById = {
  "external_issue_reviews.prepare_v2": {
    input: issueReviewPrepareV2InputSchema,
    output: issueReviewPrepareV2OutputSchema
  }
} as const;
