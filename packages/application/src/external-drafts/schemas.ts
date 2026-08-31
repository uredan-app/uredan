import { createHash } from "node:crypto";

import { z } from "zod";

export const EXTERNAL_DRAFT_BODY_MAX_LENGTH = 100_000;
export const EXTERNAL_DRAFT_RECIPIENT_LIMIT = 100;
export const EXTERNAL_DRAFT_PREVIEW_REVISION = 1 as const;
export const EXTERNAL_DRAFT_PAYLOAD_MAX_BYTES = 1_048_576;

const uuidSchema = z.uuid().transform((value) => value.toLowerCase());
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const instantSchema = z.iso.datetime({ offset: true });

function containsUnsafeHeaderCharacter(value: string): boolean {
  return /[\r\n\0]/.test(value);
}

function containsUnsafeDisplayCharacter(value: string): boolean {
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

function isBoundedExternalDraftPayload(value: unknown): boolean {
  return (
    new TextEncoder().encode(JSON.stringify(value)).byteLength <= EXTERNAL_DRAFT_PAYLOAD_MAX_BYTES
  );
}

const externalDraftAddressSchema = z.string().trim().pipe(z.email().max(320));
const externalDraftAddressListSchema = z
  .array(externalDraftAddressSchema)
  .max(EXTERNAL_DRAFT_RECIPIENT_LIMIT)
  .refine((values) => new Set(values).size === values.length, {
    message: "Draft recipients must be unique within each field."
  });

export const externalDraftAssociationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new_message") }).strict(),
  z.object({ kind: z.literal("retained_thread") }).strict()
]);

const externalDraftMessageReferenceSchema = z
  .string()
  .trim()
  .min(1)
  .max(998)
  .refine(
    (value) => !containsUnsafeHeaderCharacter(value) && !containsUnsafeDisplayCharacter(value)
  );

export const externalDraftProviderContextSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new_message") }).strict(),
  z
    .object({
      kind: z.literal("retained_thread"),
      threadId: z.string().regex(/^[A-Za-z0-9_-]{1,512}$/),
      inReplyTo: externalDraftMessageReferenceSchema,
      references: z
        .array(externalDraftMessageReferenceSchema)
        .max(100)
        .refine((values) => new Set(values).size === values.length)
    })
    .strict()
]);

export const externalDraftFieldsSchema = z
  .object({
    to: externalDraftAddressListSchema,
    cc: externalDraftAddressListSchema,
    bcc: externalDraftAddressListSchema,
    subject: z
      .string()
      .trim()
      .min(1)
      .max(998)
      .refine(
        (value) => !containsUnsafeHeaderCharacter(value) && !containsUnsafeDisplayCharacter(value)
      ),
    body: z
      .string()
      .max(EXTERNAL_DRAFT_BODY_MAX_LENGTH)
      .refine((value) => !value.includes("\0"))
  })
  .strict()
  .superRefine(({ to, cc, bcc }, context) => {
    if (to.length + cc.length + bcc.length === 0) {
      context.addIssue({
        code: "custom",
        message: "A draft requires at least one recipient.",
        path: ["to"]
      });
    }
    if (to.length + cc.length + bcc.length > EXTERNAL_DRAFT_RECIPIENT_LIMIT) {
      context.addIssue({
        code: "custom",
        message: `A draft may contain at most ${EXTERNAL_DRAFT_RECIPIENT_LIMIT} recipients.`,
        path: ["to"]
      });
    }
  });

export const externalDraftProviderSchema = z.enum(["gmail"]);

export const externalDraftPreviewInputSchema = z
  .object({
    taskId: uuidSchema,
    taskVersion: z.number().int().nonnegative(),
    connectionId: uuidSchema,
    association: externalDraftAssociationSchema,
    fields: externalDraftFieldsSchema
  })
  .strict()
  .refine(isBoundedExternalDraftPayload, "The external draft request is too large.");

const externalDraftPreviewBindingFields = {
  provider: externalDraftProviderSchema,
  taskId: uuidSchema,
  taskVersion: z.number().int().nonnegative(),
  connectionId: uuidSchema,
  connectionGrantRevision: z.number().int().positive(),
  association: externalDraftAssociationSchema,
  fields: externalDraftFieldsSchema,
  previewRevision: z.literal(EXTERNAL_DRAFT_PREVIEW_REVISION),
  previewDigest: digestSchema,
  contentDigest: digestSchema
} as const;

export const externalDraftPreviewOutputSchema = z
  .object({
    ...externalDraftPreviewBindingFields,
    accountLabel: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((value) => !containsUnsafeDisplayCharacter(value))
  })
  .strict();

export const externalDraftCreateInputSchema = z
  .object({
    taskId: uuidSchema,
    taskVersion: z.number().int().nonnegative(),
    connectionId: uuidSchema,
    connectionGrantRevision: z.number().int().positive(),
    association: externalDraftAssociationSchema,
    fields: externalDraftFieldsSchema,
    previewRevision: z.literal(EXTERNAL_DRAFT_PREVIEW_REVISION),
    previewDigest: digestSchema,
    confirmed: z.literal(true),
    idempotencyKey: uuidSchema
  })
  .strict()
  .refine(isBoundedExternalDraftPayload, "The external draft request is too large.");

function isSafeProviderDraftUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port
    );
  } catch {
    return false;
  }
}

export const externalDraftProviderUrlSchema = z
  .url()
  .max(2_048)
  .refine(isSafeProviderDraftUrl, "Expected a safe provider-owned draft URL.");

const externalDraftReceiptBindingFields = {
  provider: externalDraftProviderSchema,
  taskId: uuidSchema,
  taskVersion: z.number().int().nonnegative(),
  connectionId: uuidSchema,
  connectionGrantRevision: z.number().int().positive(),
  previewRevision: z.literal(EXTERNAL_DRAFT_PREVIEW_REVISION),
  previewDigest: digestSchema,
  contentDigest: digestSchema,
  idempotencyKey: uuidSchema,
  recordedAt: instantSchema
} as const;

export const externalDraftUncertainReceiptSchema = z
  .object({
    ...externalDraftReceiptBindingFields,
    status: z.literal("creation_uncertain"),
    providerDraftId: z.null(),
    externalUrl: z.null()
  })
  .strict();

export const externalDraftAcknowledgedReceiptSchema = z
  .object({
    ...externalDraftReceiptBindingFields,
    status: z.literal("provider_acknowledged"),
    providerDraftId: z.string().trim().min(1).max(512),
    externalUrl: externalDraftProviderUrlSchema.nullable()
  })
  .strict();

export const externalDraftReceiptSchema = z.discriminatedUnion("status", [
  externalDraftUncertainReceiptSchema,
  externalDraftAcknowledgedReceiptSchema
]);

const externalDraftNonTerminalOutputFields = {
  taskId: uuidSchema,
  idempotencyKey: uuidSchema
} as const;

export const externalDraftCreateOutputSchema = z.discriminatedUnion("status", [
  z
    .object({
      ...externalDraftNonTerminalOutputFields,
      status: z.literal("retryable_before_dispatch"),
      receipt: z.null()
    })
    .strict(),
  z
    .object({
      ...externalDraftNonTerminalOutputFields,
      status: z.literal("dispatching"),
      receipt: z.null()
    })
    .strict(),
  z
    .object({
      ...externalDraftNonTerminalOutputFields,
      status: z.literal("creation_uncertain"),
      receipt: externalDraftUncertainReceiptSchema
    })
    .strict(),
  z
    .object({
      ...externalDraftNonTerminalOutputFields,
      status: z.literal("provider_acknowledged"),
      receipt: externalDraftAcknowledgedReceiptSchema
    })
    .strict()
]);

export type ExternalDraftFields = z.output<typeof externalDraftFieldsSchema>;
export type ExternalDraftAssociation = z.output<typeof externalDraftAssociationSchema>;
export type ExternalDraftProviderContext = z.output<typeof externalDraftProviderContextSchema>;
export type ExternalDraftProvider = z.output<typeof externalDraftProviderSchema>;
export type ExternalDraftPreviewInput = z.output<typeof externalDraftPreviewInputSchema>;
export type ExternalDraftPreviewOutput = z.output<typeof externalDraftPreviewOutputSchema>;
export type ExternalDraftCreateInput = z.output<typeof externalDraftCreateInputSchema>;
export type ExternalDraftCreateOutput = z.output<typeof externalDraftCreateOutputSchema>;
export type ExternalDraftReceipt = z.output<typeof externalDraftReceiptSchema>;

export const externalDraftContentDigestVersion = "uredan-external-draft-content-v1" as const;
export const externalDraftPreviewDigestVersion = "uredan-external-draft-preview-v1" as const;
export const externalDraftCreateRequestDigestVersion =
  "uredan-external-draft-create-request-v1" as const;

export function serializeExternalDraftContentV1(inputValue: {
  fields: ExternalDraftFields;
  providerContext: ExternalDraftProviderContext;
}): string {
  const input = z
    .object({
      fields: externalDraftFieldsSchema,
      providerContext: externalDraftProviderContextSchema
    })
    .strict()
    .parse(inputValue);
  const { fields, providerContext } = input;
  return JSON.stringify([
    externalDraftContentDigestVersion,
    fields.to,
    fields.cc,
    fields.bcc,
    fields.subject,
    fields.body,
    providerContext.kind,
    providerContext.kind === "retained_thread" ? providerContext.threadId : null,
    providerContext.kind === "retained_thread" ? providerContext.inReplyTo : null,
    providerContext.kind === "retained_thread" ? providerContext.references : []
  ]);
}

export function createExternalDraftContentDigestV1(input: {
  fields: ExternalDraftFields;
  providerContext: ExternalDraftProviderContext;
}): string {
  return createHash("sha256").update(serializeExternalDraftContentV1(input), "utf8").digest("hex");
}

type ExternalDraftPreviewDigestInput = Readonly<{
  ownerId: string;
  provider: ExternalDraftProvider;
  taskId: string;
  taskVersion: number;
  connectionId: string;
  connectionGrantRevision: number;
  fields: ExternalDraftFields;
  providerContext: ExternalDraftProviderContext;
}>;

const externalDraftPreviewDigestInputSchema = z
  .object({
    ownerId: uuidSchema,
    provider: externalDraftProviderSchema,
    taskId: uuidSchema,
    taskVersion: z.number().int().nonnegative(),
    connectionId: uuidSchema,
    connectionGrantRevision: z.number().int().positive(),
    fields: externalDraftFieldsSchema,
    providerContext: externalDraftProviderContextSchema
  })
  .strict();

export function serializeExternalDraftPreviewV1(
  inputValue: ExternalDraftPreviewDigestInput
): string {
  const input = externalDraftPreviewDigestInputSchema.parse(inputValue);
  return JSON.stringify([
    externalDraftPreviewDigestVersion,
    EXTERNAL_DRAFT_PREVIEW_REVISION,
    input.ownerId,
    input.provider,
    input.taskId,
    input.taskVersion,
    input.connectionId,
    input.connectionGrantRevision,
    createExternalDraftContentDigestV1({
      fields: input.fields,
      providerContext: input.providerContext
    })
  ]);
}

export function createExternalDraftPreviewDigestV1(input: ExternalDraftPreviewDigestInput): string {
  return createHash("sha256").update(serializeExternalDraftPreviewV1(input), "utf8").digest("hex");
}

type ExternalDraftCreateRequestDigestInput = Readonly<{
  ownerId: string;
  taskId: string;
  taskVersion: number;
  connectionId: string;
  connectionGrantRevision: number;
  association: ExternalDraftAssociation;
  fields: ExternalDraftFields;
  previewRevision: number;
  previewDigest: string;
}>;

const externalDraftCreateRequestDigestInputSchema = z
  .object({
    ownerId: uuidSchema,
    taskId: uuidSchema,
    taskVersion: z.number().int().nonnegative(),
    connectionId: uuidSchema,
    connectionGrantRevision: z.number().int().positive(),
    association: externalDraftAssociationSchema,
    fields: externalDraftFieldsSchema,
    previewRevision: z.literal(EXTERNAL_DRAFT_PREVIEW_REVISION),
    previewDigest: digestSchema
  })
  .strict();

export function serializeExternalDraftCreateRequestV1(
  inputValue: ExternalDraftCreateRequestDigestInput
): string {
  const input = externalDraftCreateRequestDigestInputSchema.parse(inputValue);
  return JSON.stringify([
    externalDraftCreateRequestDigestVersion,
    input.ownerId,
    input.taskId,
    input.taskVersion,
    input.connectionId,
    input.connectionGrantRevision,
    input.association.kind,
    input.fields.to,
    input.fields.cc,
    input.fields.bcc,
    input.fields.subject,
    input.fields.body,
    input.previewRevision,
    input.previewDigest
  ]);
}

export function createExternalDraftCreateRequestDigestV1(
  input: ExternalDraftCreateRequestDigestInput
): string {
  return createHash("sha256")
    .update(serializeExternalDraftCreateRequestV1(input), "utf8")
    .digest("hex");
}

/**
 * Versioned provider-neutral capability contracts shared by browser and MCP
 * adapters. Current-message capture is intentionally absent: only the
 * validated provider transport receives Gmail's temporary message authority.
 */
export const externalDraftCapabilitySchemasById = {
  "external_drafts.preview_v1": {
    input: externalDraftPreviewInputSchema,
    output: externalDraftPreviewOutputSchema
  },
  "external_drafts.create_v1": {
    input: externalDraftCreateInputSchema,
    output: externalDraftCreateOutputSchema
  }
} as const;

export type ExternalDraftCapabilityId = keyof typeof externalDraftCapabilitySchemasById;
