import {
  TASK_NOTES_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
  type ExternalIssueReviewValue
} from "@uredan/ui";
import { z } from "zod";

import { linearClientSelectedScopeSchema } from "./linear-integrations-client";
import { readTaskSystemJson } from "./task-system-request";

const uuid = z.uuid().transform((value) => value.toLowerCase());
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const instant = z.iso.datetime({ offset: true });
const label = (maximum: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maximum)
    .refine((value) =>
      [...value].every((character) => {
        const point = character.codePointAt(0)!;
        return (
          point > 31 &&
          (point < 127 || point > 159) &&
          (point < 8_234 || point > 8_238) &&
          (point < 8_294 || point > 8_297)
        );
      })
    );
const fields = z
  .object({
    title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH),
    description: z
      .string()
      .max(TASK_NOTES_MAX_LENGTH)
      .transform((value) => value.replace(/\r\n?/g, "\n"))
  })
  .strict();
export const linearIssueReviewInputClientSchema = z
  .object({
    provider: z.literal("linear"),
    taskId: uuid,
    taskVersion: z.number().int().min(0).max(2_147_483_647),
    connectionId: uuid,
    teamId: uuid,
    projectId: uuid.nullable(),
    fields
  })
  .strict();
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
// Presentation mirror of the versioned application output; no server-only imports.
export const linearIssueReviewOutputClientSchema = z
  .object({
    provider: z.literal("linear"),
    taskId: uuid,
    taskVersion: z.number().int().min(0).max(2_147_483_647),
    connectionId: uuid,
    accountLabel: label(100),
    destination: z
      .object({
        workspace: z.object({ id: uuid, name: label(100) }).strict(),
        viewerId: uuid,
        team: z.object({ id: uuid, key: label(32), name: label(220) }).strict(),
        teamUpdatedAt: instant,
        selectedTeam: linearClientSelectedScopeSchema.shape.teams.element,
        apiDefaultCandidate: z
          .object({
            id: uuid,
            name: label(128),
            type: z.enum(["backlog", "triage"]),
            basis: z.literal("documented_api_default")
          })
          .strict(),
        catalogDigest: digest,
        lastConfirmedAt: instant,
        liveVerified: z.literal(false),
        publicationAuthorized: z.literal(false)
      })
      .strict(),
    project: z
      .object({ id: uuid, name: label(220) })
      .strict()
      .nullable(),
    fields,
    exportedDescription: z.string().max(TASK_NOTES_MAX_LENGTH + 2_100),
    taskBacklink: backlink,
    creationPermission: z.enum(["granted", "required"]),
    effect: z.literal("creates_visible_issue_may_notify"),
    publicationAuthorized: z.literal(false),
    contentDigest: digest,
    reviewDigest: digest,
    expiresAt: instant,
    reviewHandle: z.string().min(32).max(4_096)
  })
  .strict()
  .refine(
    (value) =>
      new URL(value.taskBacklink).searchParams.get("task") === value.taskId &&
      value.exportedDescription ===
        `${value.fields.description}${value.fields.description ? "\n\n" : ""}[Open in Uredan](${value.taskBacklink})`
  );
export type LinearIssueReview = z.output<typeof linearIssueReviewOutputClientSchema>;

export function linearIssueReviewInput(
  taskId: string,
  taskVersion: number,
  value: ExternalIssueReviewValue
) {
  return linearIssueReviewInputClientSchema.parse({
    provider: "linear",
    taskId,
    taskVersion,
    connectionId: value.connectionId,
    teamId: value.teamId,
    projectId: value.projectId,
    fields: { title: value.title, description: value.description }
  });
}
export async function prepareLinearIssueReview(
  inputValue: z.input<typeof linearIssueReviewInputClientSchema>,
  signal?: AbortSignal
): Promise<LinearIssueReview> {
  const input = linearIssueReviewInputClientSchema.parse(inputValue);
  const response = await fetch(
    `/api/task-system/tasks/${encodeURIComponent(input.taskId)}/external-issue-review`,
    {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      signal,
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(input)
    }
  );
  const review = linearIssueReviewOutputClientSchema.parse(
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

/** The handoff submits only an exact account ID through its existing administration route. */
export function enableLinearIssuePermission(accountId: string) {
  const form = document.createElement("form");
  form.method = "POST";
  form.action = `/api/integrations/linear/accounts/${uuid.parse(accountId)}/issue-permission`;
  form.target = "_blank";
  form.rel = "noopener noreferrer";
  document.body.append(form);
  try {
    form.requestSubmit();
  } finally {
    form.remove();
  }
}
