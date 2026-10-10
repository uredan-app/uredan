import { z } from "zod";

import {
  linearIssueReviewInputClientSchema,
  linearIssueReviewOutputClientSchema
} from "./linear-issue-review-client";
import { readTaskSystemJson } from "./task-system-request";

export { enableLinearIssuePermission, linearIssueReviewInput } from "./linear-issue-review-client";
const uuid = z.uuid().transform((value) => value.toLowerCase());
const instant = z.iso.datetime({ offset: true });
const v1Destination = linearIssueReviewOutputClientSchema.shape.destination;
// Presentation-only mirror; the frozen v1 parser remains unchanged.
export const linearIssueReviewOutputV2ClientSchema = z
  .object({
    ...linearIssueReviewOutputClientSchema.shape,
    destination: z
      .object({
        version: z.literal(2),
        workspace: v1Destination.shape.workspace,
        viewerId: uuid,
        team: v1Destination.shape.team,
        teamUpdatedAt: instant,
        selectedTeam: v1Destination.shape.selectedTeam,
        triageEnabled: z.boolean(),
        effectiveDefaultCandidate: z
          .object({
            id: uuid,
            name: v1Destination.shape.apiDefaultCandidate.shape.name,
            type: z.enum(["triage", "backlog", "unstarted", "started", "completed", "canceled"]),
            basis: z.enum(["triage_configuration", "configured_team_default"])
          })
          .strict(),
        catalogDigest: v1Destination.shape.catalogDigest,
        lastConfirmedAt: instant,
        liveVerified: z.literal(false),
        publicationAuthorized: z.literal(false)
      })
      .strict()
  })
  .strict()
  .refine(
    (value) =>
      new URL(value.taskBacklink).searchParams.get("task") === value.taskId &&
      value.exportedDescription ===
        `${value.fields.description}${value.fields.description ? "\n\n" : ""}[Open in Uredan](${value.taskBacklink})`
  );
export type LinearIssueReviewV2 = z.output<typeof linearIssueReviewOutputV2ClientSchema>;

export async function prepareLinearIssueReviewV2(
  inputValue: z.input<typeof linearIssueReviewInputClientSchema>,
  signal?: AbortSignal
): Promise<LinearIssueReviewV2> {
  const input = linearIssueReviewInputClientSchema.parse(inputValue);
  const response = await fetch(
    `/api/task-system/tasks/${encodeURIComponent(input.taskId)}/external-issue-review-v2`,
    {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      signal,
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(input)
    }
  );
  const review = linearIssueReviewOutputV2ClientSchema.parse(
    await readTaskSystemJson(
      response,
      "The issue review could not be prepared. Your edited fields are preserved."
    )
  );
  if (
    review.taskId !== input.taskId ||
    review.taskVersion !== input.taskVersion ||
    review.connectionId !== input.connectionId ||
    review.destination.team.id !== input.teamId ||
    review.destination.selectedTeam.teamId !== input.teamId ||
    (review.project?.id ?? null) !== input.projectId ||
    review.fields.title !== input.fields.title ||
    review.fields.description !== input.fields.description
  )
    throw new Error("The issue review changed. Review it again.");
  return review;
}
