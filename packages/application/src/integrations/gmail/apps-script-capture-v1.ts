import { createHash } from "node:crypto";

import { z } from "zod";

import { TASK_TITLE_MAX_LENGTH } from "../../task-content-limits";
import { workItemTaskDestinationSchema } from "../../work-sources/schemas";
import { containsUnsafeGmailTextCodePointV1, gmailProviderContractFailV1 } from "./contract-v1";

const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"] as const;
const MAXIMUM_ID_TOKEN_LIFETIME_SECONDS = 3_900;
const MAXIMUM_SOURCE_URL_LENGTH = 2_048;
const MAXIMUM_REFERENCES = 50;
const ALLOWED_QUERY_KEYS = new Set(["view", "th", "search", "source", "tf"]);

const providerIdSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9_-]+$/);
const nullableRfcMessageIdSchema = z
  .string()
  .max(512)
  .regex(/^<[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+>$/)
  .nullable();
const referenceSchema = nullableRfcMessageIdSchema.unwrap();
const audienceSchema = z.union([
  z.string().min(1).max(2_048),
  z.array(z.string().min(1).max(2_048)).min(1).max(5)
]);
const identityClaimsSchema = z
  .object({
    aud: audienceSchema,
    azp: z.string().min(1).max(2_048).optional(),
    email: z.email().max(320).optional(),
    email_verified: z.boolean().optional(),
    exp: z.number().int().positive(),
    iat: z.number().int().nonnegative(),
    iss: z.enum(GOOGLE_ISSUERS),
    sub: z.string().trim().min(1).max(255)
  })
  .passthrough()
  .superRefine(({ email, email_verified: emailVerified }, context) => {
    if ((email === undefined) !== (emailVerified === undefined) || emailVerified === false) {
      context.addIssue({ code: "custom", message: "Presented email identity is not verified." });
    }
  });

export const gmailAppsScriptPlatformSchemaV1 = z.enum(["WEB", "IOS", "ANDROID"]);

export const gmailAppsScriptCaptureRequestSchemaV1 = z
  .object({
    version: z.literal(1),
    interactionId: z.uuid(),
    platform: gmailAppsScriptPlatformSchemaV1,
    message: z
      .object({
        messageId: providerIdSchema,
        threadId: providerIdSchema,
        subject: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH),
        title: z.string().trim().min(1).max(TASK_TITLE_MAX_LENGTH),
        replyTo: z.email().max(320).nullable(),
        rfcMessageId: nullableRfcMessageIdSchema,
        references: z.array(referenceSchema).max(MAXIMUM_REFERENCES),
        externalUrl: z.string().min(1).max(MAXIMUM_SOURCE_URL_LENGTH)
      })
      .strict()
      .superRefine(({ references }, context) => {
        if (new Set(references).size !== references.length) {
          context.addIssue({ code: "custom", message: "References must be unique." });
        }
      }),
    destination: workItemTaskDestinationSchema
  })
  .strict();

export const gmailAppsScriptCaptureResultSchemaV1 = z
  .object({
    taskId: z.uuid(),
    linkId: z.uuid(),
    result: z.enum(["created", "already_added"]),
    destination: workItemTaskDestinationSchema
  })
  .strict();

type ParsedGmailAppsScriptCaptureRequestV1 = z.output<typeof gmailAppsScriptCaptureRequestSchemaV1>;
export type GmailAppsScriptCaptureRequestV1 = Readonly<
  Omit<ParsedGmailAppsScriptCaptureRequestV1, "message" | "destination"> & {
    message: Readonly<
      Omit<ParsedGmailAppsScriptCaptureRequestV1["message"], "references"> & {
        references: readonly string[];
      }
    >;
    destination: Readonly<ParsedGmailAppsScriptCaptureRequestV1["destination"]>;
  }
>;
export type GmailAppsScriptCaptureResultV1 = z.output<typeof gmailAppsScriptCaptureResultSchemaV1>;

export interface GmailAppsScriptIdentityTokenCryptoAuthorityV1 {
  verifyIdentityToken(token: string): Promise<unknown>;
}

export type VerifiedGmailAppsScriptIdentityV1 = Readonly<{
  issuer: "https://accounts.google.com";
  subject: string;
  email: string | null;
}>;

function fail(code: "invalid_authorization" | "invalid_request" | "invalid_user_identity"): never {
  return gmailProviderContractFailV1(code);
}

function exactAudience(audience: string | readonly string[], expected: string): boolean {
  return typeof audience === "string"
    ? audience === expected
    : audience.length === 1 && audience[0] === expected;
}

function validLifetime(
  claims: Readonly<{ iat: number; exp: number }>,
  nowSeconds: number,
  clockSkewSeconds: number
): boolean {
  return (
    claims.exp > claims.iat &&
    claims.exp - claims.iat <= MAXIMUM_ID_TOKEN_LIFETIME_SECONDS &&
    claims.iat <= nowSeconds + clockSkewSeconds &&
    claims.exp > nowSeconds - clockSkewSeconds
  );
}

/**
 * Verifies the OIDC identity token issued to the effective Apps Script user.
 * Cryptography is injected; this boundary owns the exact issuer, audience,
 * authorized-party, lifetime, verified-email, and immutable-subject checks.
 */
export async function verifyGmailAppsScriptIdentityTokenV1(
  input: Readonly<{
    token: string;
    expectedAudience: string;
    now: Date;
    tokenAuthority: GmailAppsScriptIdentityTokenCryptoAuthorityV1;
    clockSkewSeconds?: number;
  }>
): Promise<VerifiedGmailAppsScriptIdentityV1> {
  if (
    !input.token ||
    input.token.length > 8_192 ||
    input.token.trim() !== input.token ||
    /\s/u.test(input.token) ||
    containsUnsafeGmailTextCodePointV1(input.token) ||
    input.expectedAudience.length < 8 ||
    input.expectedAudience.length > 512 ||
    input.expectedAudience.trim() !== input.expectedAudience ||
    /\s/u.test(input.expectedAudience) ||
    Number.isNaN(input.now.getTime())
  ) {
    return fail("invalid_authorization");
  }
  const clockSkewSeconds = input.clockSkewSeconds ?? 60;
  if (!Number.isInteger(clockSkewSeconds) || clockSkewSeconds < 0 || clockSkewSeconds > 120) {
    return fail("invalid_authorization");
  }

  let untrustedClaims: unknown;
  try {
    untrustedClaims = await input.tokenAuthority.verifyIdentityToken(input.token);
  } catch {
    return fail("invalid_user_identity");
  }
  const parsed = identityClaimsSchema.safeParse(untrustedClaims);
  if (!parsed.success) return fail("invalid_user_identity");
  const claims = parsed.data;
  const nowSeconds = Math.floor(input.now.getTime() / 1_000);
  if (
    !exactAudience(claims.aud, input.expectedAudience) ||
    (claims.azp !== undefined && claims.azp !== input.expectedAudience) ||
    !validLifetime(claims, nowSeconds, clockSkewSeconds)
  ) {
    return fail("invalid_user_identity");
  }
  return Object.freeze({
    issuer: "https://accounts.google.com" as const,
    subject: claims.sub,
    email: claims.email ?? null
  });
}

function containsMalformedPercentEncoding(value: string): boolean {
  return /%(?![0-9A-Fa-f]{2})/u.test(value);
}

function isUnsafeQueryValue(value: string): boolean {
  return (
    value.length < 1 ||
    value.length > 512 ||
    containsUnsafeGmailTextCodePointV1(value) ||
    /(?:[A-Za-z][A-Za-z0-9+.-]*:|\/\/)/u.test(value)
  );
}

/**
 * Accepts only the staged Gmail web permalink shape observed from
 * GmailThread.getPermalink(). The normalized result is safe to retain only for
 * the exact current thread supplied by the provider invocation.
 */
export function parseGmailStagedWebPermalinkV1(value: string, expectedThreadId: string): string {
  const threadId = providerIdSchema.safeParse(expectedThreadId);
  if (
    !threadId.success ||
    value.length < 1 ||
    value.length > MAXIMUM_SOURCE_URL_LENGTH ||
    containsUnsafeGmailTextCodePointV1(value) ||
    containsMalformedPercentEncoding(value) ||
    value.includes("%") ||
    !value.startsWith("https://mail.google.com/")
  ) {
    return fail("invalid_request");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fail("invalid_request");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "mail.google.com" ||
    url.host !== "mail.google.com" ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !/^\/mail\/u\/(?:0|[1-9]\d*)\/$/u.test(url.pathname)
  ) {
    return fail("invalid_request");
  }

  const seen = new Set<string>();
  for (const [key, queryValue] of url.searchParams) {
    if (!ALLOWED_QUERY_KEYS.has(key) || seen.has(key) || isUnsafeQueryValue(queryValue)) {
      return fail("invalid_request");
    }
    seen.add(key);
  }
  if (url.searchParams.get("view") !== "pt" || url.searchParams.get("th") !== threadId.data) {
    return fail("invalid_request");
  }
  return url.toString();
}

export function parseGmailAppsScriptCaptureRequestV1(
  value: unknown
): GmailAppsScriptCaptureRequestV1 {
  const parsed = gmailAppsScriptCaptureRequestSchemaV1.safeParse(value);
  if (!parsed.success) return fail("invalid_request");
  return Object.freeze({
    ...parsed.data,
    message: Object.freeze({
      ...parsed.data.message,
      references: Object.freeze([...parsed.data.message.references]),
      externalUrl: parseGmailStagedWebPermalinkV1(
        parsed.data.message.externalUrl,
        parsed.data.message.threadId
      )
    }),
    destination: Object.freeze({ ...parsed.data.destination })
  });
}

/**
 * Binds an interaction receipt to provider-controlled input and the resolved
 * account identity. Server time and derived local-day placement are excluded
 * so a transport retry remains exact across clock and timezone boundaries.
 */
export function createGmailAppsScriptCaptureRequestDigestV1(
  input: Readonly<{
    connectionId: string;
    providerSubjectId: string;
    request: GmailAppsScriptCaptureRequestV1;
  }>
): string {
  const request = parseGmailAppsScriptCaptureRequestV1(input.request);
  const connectionId = z.uuid().parse(input.connectionId);
  const providerSubjectId = z.uuid().parse(input.providerSubjectId);
  return createHash("sha256")
    .update(
      JSON.stringify([
        "uredan-gmail-apps-script-capture-v1",
        connectionId,
        providerSubjectId,
        request.version,
        request.interactionId,
        request.platform,
        request.message.messageId,
        request.message.threadId,
        request.message.subject,
        request.message.title,
        request.message.replyTo,
        request.message.rfcMessageId,
        request.message.references,
        request.message.externalUrl,
        request.destination
      ]),
      "utf8"
    )
    .digest("hex");
}
