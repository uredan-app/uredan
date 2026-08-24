import { createHash } from "node:crypto";

import { z } from "zod";

export const integrationSourceIdentityDigestVersion = "uredan-source-identity-v1" as const;

function containsDisallowedCodeUnit(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const codeUnit = value.charCodeAt(index);
    if (codeUnit <= 0x1f || codeUnit === 0x7f) return true;
    if (codeUnit >= 0xd800 && codeUnit <= 0xdbff) {
      const nextCodeUnit = value.charCodeAt(index + 1);
      if (!(nextCodeUnit >= 0xdc00 && nextCodeUnit <= 0xdfff)) return true;
      index += 1;
      continue;
    }
    if (codeUnit >= 0xdc00 && codeUnit <= 0xdfff) return true;
  }
  return false;
}

export const integrationSourceExactIdentityValueSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => value.trim() === value)
  .refine((value) => !containsDisallowedCodeUnit(value));

export const integrationSourceIdentitySchema = z
  .object({
    provider: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
    providerInstanceId: integrationSourceExactIdentityValueSchema,
    resourceType: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
    immutableResourceId: integrationSourceExactIdentityValueSchema
  })
  .strict();

export type IntegrationSourceIdentity = Readonly<z.output<typeof integrationSourceIdentitySchema>>;

const postgresUuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());

const integrationSourceIdentityDigestInputSchema = z
  .object({
    ownerId: postgresUuidSchema,
    identity: integrationSourceIdentitySchema
  })
  .strict();

export type IntegrationSourceIdentityDigestInput = Readonly<
  z.input<typeof integrationSourceIdentityDigestInputSchema>
>;

export const integrationSourceIdentityDigestErrorCodes = ["invalid_input"] as const;

export type IntegrationSourceIdentityDigestErrorCode =
  (typeof integrationSourceIdentityDigestErrorCodes)[number];

export class IntegrationSourceIdentityDigestError extends Error {
  readonly code: IntegrationSourceIdentityDigestErrorCode;

  constructor(code: IntegrationSourceIdentityDigestErrorCode) {
    super("Integration source identity digest creation failed.");
    this.name = "IntegrationSourceIdentityDigestError";
    this.code = code;
  }
}

function parseDigestInput(
  input: IntegrationSourceIdentityDigestInput
): z.output<typeof integrationSourceIdentityDigestInputSchema> {
  const parsed = integrationSourceIdentityDigestInputSchema.safeParse(input);
  if (!parsed.success) throw new IntegrationSourceIdentityDigestError("invalid_input");
  return parsed.data;
}

export function serializeIntegrationSourceIdentityDigestV1(
  input: IntegrationSourceIdentityDigestInput
): string {
  const parsed = parseDigestInput(input);
  return JSON.stringify([
    integrationSourceIdentityDigestVersion,
    parsed.ownerId,
    parsed.identity.provider,
    parsed.identity.providerInstanceId,
    parsed.identity.resourceType,
    parsed.identity.immutableResourceId
  ]);
}

export function createIntegrationSourceIdentityDigestV1(
  input: IntegrationSourceIdentityDigestInput
): string {
  return createHash("sha256")
    .update(serializeIntegrationSourceIdentityDigestV1(input), "utf8")
    .digest("hex");
}

export function sameIntegrationSourceIdentity(
  left: IntegrationSourceIdentity,
  right: IntegrationSourceIdentity
): boolean {
  return (
    left.provider === right.provider &&
    left.providerInstanceId === right.providerInstanceId &&
    left.resourceType === right.resourceType &&
    left.immutableResourceId === right.immutableResourceId
  );
}
