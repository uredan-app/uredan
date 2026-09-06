import { z } from "zod";

import {
  integrationSourceExactIdentityValueSchema,
  integrationSourceIdentitySchema
} from "../integrations/source-identity";
import { TASK_TITLE_MAX_LENGTH } from "../task-content-limits";

export const workSourceAdapterErrorCodes = [
  "invalid_context",
  "invalid_response",
  "identity_mismatch",
  "unsupported_state",
  "unsafe_url",
  "limit_exceeded"
] as const;

export type WorkSourceAdapterErrorCode = (typeof workSourceAdapterErrorCodes)[number];

export class WorkSourceAdapterError extends Error {
  readonly code: WorkSourceAdapterErrorCode;

  constructor(code: WorkSourceAdapterErrorCode) {
    super("Work-source provider projection failed.");
    this.name = "WorkSourceAdapterError";
    this.code = code;
  }
}

function containsUnsafeDisplayCodePoint(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0)!;
    if (
      codePoint <= 0x1f ||
      codePoint === 0x7f ||
      (codePoint >= 0x202a && codePoint <= 0x202e) ||
      (codePoint >= 0x2066 && codePoint <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

export function boundedWorkSourceDisplayText(maximumLength: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(maximumLength)
    .refine((value) => !containsUnsafeDisplayCodePoint(value))
    .refine((value) => !/[<>]/.test(value));
}

const validatedProviderUrlSchema = z
  .url()
  .max(2_048)
  .refine((value) => {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash
    );
  });

export const normalizedWorkSourceContainerSchema = z
  .object({
    kind: z.enum(["organization", "project", "repository"]),
    immutableId: integrationSourceExactIdentityValueSchema,
    label: boundedWorkSourceDisplayText(220)
  })
  .strict();

export const normalizedWorkSourceProviderStateCategorySchema = z.enum([
  "proposed",
  "in_progress",
  "resolved",
  "active",
  "completed",
  "removed",
  "abandoned"
]);

export const normalizedWorkSourceProviderStateSchema = z
  .object({
    label: boundedWorkSourceDisplayText(128),
    category: normalizedWorkSourceProviderStateCategorySchema
  })
  .strict();

export const normalizedWorkSourceItemSchema = z
  .object({
    identity: integrationSourceIdentitySchema,
    itemKind: z.enum(["issue", "pull_request", "work_item", "discussion"]),
    sourceNumber: z.number().int().positive(),
    title: boundedWorkSourceDisplayText(TASK_TITLE_MAX_LENGTH),
    providerTypeLabel: boundedWorkSourceDisplayText(128),
    providerState: normalizedWorkSourceProviderStateSchema,
    lifecycleState: z.enum(["open", "draft", "closed", "merged"]),
    relationship: z.enum(["none", "assigned", "review_requested", "author"]),
    containers: z.array(normalizedWorkSourceContainerSchema).min(1).max(3),
    externalUrl: validatedProviderUrlSchema,
    revision: integrationSourceExactIdentityValueSchema,
    projectionDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    providerCreatedAt: z.iso.datetime({ offset: true }).nullable(),
    providerUpdatedAt: z.iso.datetime({ offset: true }).nullable(),
    providerClosedAt: z.iso.datetime({ offset: true }).nullable(),
    lastConfirmedAt: z.iso.datetime({ offset: true }),
    stale: z.boolean(),
    availableForCapture: z.boolean()
  })
  .strict()
  .superRefine(({ containers, identity, itemKind }, context) => {
    if (new Set(containers.map(({ kind }) => kind)).size !== containers.length) {
      context.addIssue({ code: "custom", message: "Container kinds must be unique." });
    }
    if (identity.resourceType !== itemKind) {
      context.addIssue({
        code: "custom",
        message: "The source identity and normalized item kind must match.",
        path: ["itemKind"]
      });
    }
  });

export type NormalizedWorkSourceContainer = Readonly<
  z.output<typeof normalizedWorkSourceContainerSchema>
>;
export type NormalizedWorkSourceProviderState = Readonly<
  z.output<typeof normalizedWorkSourceProviderStateSchema>
>;
export type NormalizedWorkSourceProviderStateCategory = z.output<
  typeof normalizedWorkSourceProviderStateCategorySchema
>;
export type NormalizedWorkSourceItem = Readonly<z.output<typeof normalizedWorkSourceItemSchema>>;

/**
 * Pure provider projection boundary. Implementations receive trusted,
 * server-constructed context and an untrusted provider response. They return
 * only the provider-neutral retained projection above.
 */
export interface WorkSourceProviderProjectionAdapter<TrustedContext> {
  readonly provider: string;
  project(response: unknown, context: TrustedContext): NormalizedWorkSourceItem;
}
