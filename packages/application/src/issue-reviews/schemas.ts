import { createHash } from "node:crypto";

import { z } from "zod";

import { linearUuidSchema } from "../integrations/linear/contract-v1";
import { linearIssueDestinationContextV1Schema } from "../integrations/linear/issue-destination-v1";
import { TASK_NOTES_MAX_LENGTH, TASK_TITLE_MAX_LENGTH } from "../task-content-limits";
import { boundedWorkSourceDisplayText } from "../work-sources/provider-adapter";

const revision = z.number().int().min(1).max(2_147_483_647);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const instant = z.iso.datetime({ offset: true });
const description = z
  .string()
  .max(TASK_NOTES_MAX_LENGTH)
  .overwrite((value) => value.replace(/\r\n?/g, "\n"));
export const issueReviewFieldsV1Schema = z
  .object({
    title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH),
    description
  })
  .strict();
export const issueReviewPrepareV1InputSchema = z
  .object({
    provider: z.literal("linear"),
    taskId: linearUuidSchema,
    taskVersion: z.number().int().min(0).max(2_147_483_647),
    connectionId: linearUuidSchema,
    teamId: linearUuidSchema,
    projectId: linearUuidSchema.nullable(),
    fields: issueReviewFieldsV1Schema
  })
  .strict();
export const issueReviewHandleV1Schema = z.string().min(32).max(4_096);

/** Content-free binding. The encrypted handle is not publication authority. */
export const issueReviewBindingV1Schema = z
  .object({
    reviewVersion: z.literal(1),
    provider: z.literal("linear"),
    taskId: linearUuidSchema,
    taskVersion: z.number().int().min(0).max(2_147_483_647),
    connectionId: linearUuidSchema,
    providerSubjectId: linearUuidSchema,
    workspaceId: linearUuidSchema,
    viewerId: linearUuidSchema,
    grantRevision: revision,
    scopeVersion: revision,
    policyDigest: digest,
    teamId: linearUuidSchema,
    projectId: linearUuidSchema.nullable(),
    catalogDigest: digest,
    contentDigest: digest,
    reviewDigest: digest,
    issuedAt: instant,
    expiresAt: instant
  })
  .strict()
  .refine((value) => Date.parse(value.expiresAt) - Date.parse(value.issuedAt) === 600_000);

const backlink = z
  .url()
  .max(2_048)
  .refine((value) => {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "localhost")) &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.pathname === "/planner" &&
      [...url.searchParams.keys()].length === 1 &&
      z.uuid().safeParse(url.searchParams.get("task")).success
    );
  });
export const issueReviewPrepareV1OutputSchema = z
  .object({
    provider: z.literal("linear"),
    taskId: linearUuidSchema,
    taskVersion: z.number().int().min(0).max(2_147_483_647),
    connectionId: linearUuidSchema,
    accountLabel: boundedWorkSourceDisplayText(100),
    destination: linearIssueDestinationContextV1Schema,
    project: z
      .object({ id: linearUuidSchema, name: boundedWorkSourceDisplayText(220) })
      .strict()
      .nullable(),
    fields: issueReviewFieldsV1Schema,
    exportedDescription: z.string().max(TASK_NOTES_MAX_LENGTH + 2_100),
    taskBacklink: backlink,
    creationPermission: z.enum(["granted", "required"]),
    effect: z.literal("creates_visible_issue_may_notify"),
    publicationAuthorized: z.literal(false),
    contentDigest: digest,
    reviewDigest: digest,
    expiresAt: instant,
    reviewHandle: issueReviewHandleV1Schema
  })
  .strict()
  .refine(
    (value) =>
      new URL(value.taskBacklink).searchParams.get("task") === value.taskId &&
      value.exportedDescription ===
        `${value.fields.description}${value.fields.description ? "\n\n" : ""}[Open in Uredan](${value.taskBacklink})`
  );

export type IssueReviewPrepareV1Input = z.output<typeof issueReviewPrepareV1InputSchema>;
export type IssueReviewPrepareV1Output = z.output<typeof issueReviewPrepareV1OutputSchema>;
export type IssueReviewBindingV1 = z.output<typeof issueReviewBindingV1Schema>;
export function issueReviewDigestV1(
  purpose: "content" | "catalog" | "review" | "policy",
  value: unknown
) {
  return createHash("sha256")
    .update(JSON.stringify(["uredan-issue-review-v1", purpose, value]))
    .digest("hex");
}
export const issueReviewCapabilitySchemasById = {
  "external_issue_reviews.prepare_v1": {
    input: issueReviewPrepareV1InputSchema,
    output: issueReviewPrepareV1OutputSchema
  }
} as const;
export type IssueReviewCapabilityId = keyof typeof issueReviewCapabilitySchemasById;
