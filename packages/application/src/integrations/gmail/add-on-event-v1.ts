import { z } from "zod";

import {
  containsUnsafeGmailTextCodePointV1,
  gmailAddOnCaptureScopesV1,
  gmailConnectionBaseScopesV1,
  gmailProviderContractFailV1,
  type GmailProviderContractErrorCodeV1
} from "./contract-v1";

const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"] as const;
const MAXIMUM_ID_TOKEN_LIFETIME_SECONDS = 3_900;

const opaqueTokenSchema = z
  .string()
  .min(1)
  .max(8_192)
  .refine((value) => value.trim() === value)
  .refine((value) => !/\s/u.test(value))
  .refine((value) => !containsUnsafeGmailTextCodePointV1(value));
const providerIdSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[A-Za-z0-9_-]+$/);
const scopeSchema = z
  .string()
  .min(1)
  .max(160)
  .refine((value) => value.trim() === value);
const audienceSchema = z.union([
  z.string().min(1).max(2_048),
  z.array(z.string().min(1).max(2_048)).min(1).max(5)
]);
const baseClaimsSchema = z
  .object({
    aud: audienceSchema,
    exp: z.number().int().positive(),
    iat: z.number().int().nonnegative(),
    iss: z.enum(GOOGLE_ISSUERS),
    sub: z
      .string()
      .min(1)
      .max(255)
      .refine((value) => value.trim() === value)
  })
  .passthrough();
const systemClaimsSchema = baseClaimsSchema.extend({
  email: z.email().max(320),
  email_verified: z.literal(true)
});
const userClaimsSchema = baseClaimsSchema
  .extend({
    email: z.email().max(320).optional(),
    email_verified: z.boolean().optional()
  })
  .superRefine(({ email, email_verified: emailVerified }, context) => {
    if ((email === undefined) !== (emailVerified === undefined) || emailVerified === false) {
      context.addIssue({ code: "custom", message: "Presented email identity is not verified." });
    }
  });

const gmailAddOnEventSchemaV1 = z
  .object({
    commonEventObject: z
      .object({
        hostApp: z.literal("GMAIL"),
        platform: z.enum(["WEB", "IOS", "ANDROID"])
      })
      .strict(),
    authorizationEventObject: z
      .object({
        userOAuthToken: opaqueTokenSchema,
        systemIdToken: opaqueTokenSchema,
        userIdToken: opaqueTokenSchema,
        authorizedScopes: z.array(scopeSchema).min(1).max(50)
      })
      .strict(),
    gmail: z
      .object({
        messageId: providerIdSchema,
        threadId: providerIdSchema,
        accessToken: opaqueTokenSchema
      })
      .strict()
  })
  .strict();

const verificationConfigurationSchema = z
  .object({
    deploymentEndpoint: z
      .url()
      .max(2_048)
      .refine((value) => {
        const url = new URL(value);
        return (
          url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash
        );
      }),
    googleClientId: z
      .string()
      .min(8)
      .max(512)
      .refine((value) => value.trim() === value),
    serviceAccountEmail: z.email().max(320),
    expectedGoogleSubject: z
      .string()
      .min(1)
      .max(255)
      .refine((value) => value.trim() === value),
    now: z.date(),
    clockSkewSeconds: z.number().int().min(0).max(120).default(60)
  })
  .strict();

const httpRequestSchema = z
  .object({
    method: z.literal("POST"),
    requestUrl: z.url().max(2_048),
    contentType: z
      .string()
      .max(100)
      .regex(/^application\/json(?:\s*;\s*charset=utf-8)?$/iu)
  })
  .strict();

export type GmailAddOnTokenPurposeV1 = "system_request" | "system_event" | "user_identity";

/**
 * Injected cryptographic boundary. Implementations verify the token signature
 * and algorithm against Google's trusted keys, then return untrusted claims for
 * the exact audience, issuer, lifetime, service-account, and subject checks in
 * this module. They must not log the token or claims.
 */
export interface GmailAddOnTokenCryptoAuthorityV1 {
  verifyIdToken(
    input: Readonly<{
      purpose: GmailAddOnTokenPurposeV1;
      token: string;
    }>
  ): Promise<unknown>;
}

export type GmailAddOnEventVerificationConfigurationV1 = Readonly<
  z.input<typeof verificationConfigurationSchema>
>;

export type VerifiedGmailAddOnCurrentMessageEventV1 = Readonly<{
  account: Readonly<{
    issuer: "https://accounts.google.com";
    subject: string;
    email: string | null;
  }>;
  platform: "WEB" | "IOS" | "ANDROID";
  messageId: string;
  threadId: string;
  authorizedScopes: readonly (typeof gmailConnectionBaseScopesV1)[number][];
  temporaryUserOAuthToken: string;
  temporaryMessageAccessToken: string;
}>;

function fail(code: GmailProviderContractErrorCodeV1): never {
  return gmailProviderContractFailV1(code);
}

function bearerToken(authorizationHeader: string): string {
  if (!authorizationHeader.startsWith("Bearer ")) return fail("invalid_authorization");
  const token = authorizationHeader.slice("Bearer ".length);
  const parsed = opaqueTokenSchema.safeParse(token);
  if (!parsed.success || authorizationHeader !== `Bearer ${parsed.data}`) {
    return fail("invalid_authorization");
  }
  return parsed.data;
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

function parseClaims<T>(
  schema: z.ZodType<T>,
  value: unknown,
  code: GmailProviderContractErrorCodeV1
) {
  const result = schema.safeParse(value);
  if (!result.success) return fail(code);
  return result.data;
}

function canonicalIssuer(issuer: (typeof GOOGLE_ISSUERS)[number]) {
  return issuer === "accounts.google.com" ? "https://accounts.google.com" : issuer;
}

function exactScopeCheck(scopes: readonly string[]): void {
  if (new Set(scopes).size !== scopes.length) return fail("invalid_event");
  const granted = new Set(scopes);
  if (gmailAddOnCaptureScopesV1.some((scope) => !granted.has(scope))) return fail("missing_scope");
  if (scopes.some((scope) => !(gmailConnectionBaseScopesV1 as readonly string[]).includes(scope))) {
    return fail("unexpected_scope");
  }
}

function freezeVerifiedEvent(
  value: Omit<VerifiedGmailAddOnCurrentMessageEventV1, "authorizedScopes"> & {
    authorizedScopes: readonly (typeof gmailConnectionBaseScopesV1)[number][];
  }
): VerifiedGmailAddOnCurrentMessageEventV1 {
  Object.freeze(value.account);
  return Object.freeze(value);
}

/**
 * Verifies the exact Gmail current-message HTTP event accepted by ADR 0048.
 * The return value contains only the immutable account/message context and the
 * two temporary provider tokens needed during this invocation. It never accepts
 * an owner, connection, account label, source URL, or arbitrary card parameter.
 */
export async function verifyGmailAddOnCurrentMessageEventV1(
  input: Readonly<{
    method: string;
    requestUrl: string;
    contentType: string;
    authorizationHeader: string;
    event: unknown;
    configuration: GmailAddOnEventVerificationConfigurationV1;
    tokenAuthority: GmailAddOnTokenCryptoAuthorityV1;
  }>
): Promise<VerifiedGmailAddOnCurrentMessageEventV1> {
  const configuration = verificationConfigurationSchema.safeParse(input.configuration);
  if (!configuration.success) return fail("invalid_configuration");
  const request = httpRequestSchema.safeParse({
    method: input.method,
    requestUrl: input.requestUrl,
    contentType: input.contentType
  });
  if (!request.success || request.data.requestUrl !== configuration.data.deploymentEndpoint) {
    return fail("invalid_authorization");
  }
  const event = gmailAddOnEventSchemaV1.safeParse(input.event);
  if (!event.success) return fail("invalid_event");
  exactScopeCheck(event.data.authorizationEventObject.authorizedScopes);

  const requestSystemToken = bearerToken(input.authorizationHeader);
  const verificationResults = await Promise.allSettled([
    input.tokenAuthority.verifyIdToken({
      purpose: "system_request",
      token: requestSystemToken
    }),
    input.tokenAuthority.verifyIdToken({
      purpose: "system_event",
      token: event.data.authorizationEventObject.systemIdToken
    }),
    input.tokenAuthority.verifyIdToken({
      purpose: "user_identity",
      token: event.data.authorizationEventObject.userIdToken
    })
  ]);
  const [requestSystemResult, eventSystemResult, userResult] = verificationResults;
  if (
    !requestSystemResult ||
    !eventSystemResult ||
    requestSystemResult.status === "rejected" ||
    eventSystemResult.status === "rejected"
  ) {
    return fail("invalid_system_identity");
  }
  if (!userResult || userResult.status === "rejected") return fail("invalid_user_identity");

  const requestSystemClaims = parseClaims(
    systemClaimsSchema,
    requestSystemResult.value,
    "invalid_system_identity"
  );
  const eventSystemClaims = parseClaims(
    systemClaimsSchema,
    eventSystemResult.value,
    "invalid_system_identity"
  );
  const userClaims = parseClaims(userClaimsSchema, userResult.value, "invalid_user_identity");
  const nowSeconds = Math.floor(configuration.data.now.getTime() / 1_000);
  const { clockSkewSeconds } = configuration.data;
  const expectedServiceAccountEmail = configuration.data.serviceAccountEmail.toLowerCase();

  for (const systemClaims of [requestSystemClaims, eventSystemClaims]) {
    if (
      !exactAudience(systemClaims.aud, configuration.data.deploymentEndpoint) ||
      systemClaims.email.toLowerCase() !== expectedServiceAccountEmail ||
      !validLifetime(systemClaims, nowSeconds, clockSkewSeconds)
    ) {
      return fail("invalid_system_identity");
    }
  }
  if (
    canonicalIssuer(requestSystemClaims.iss) !== canonicalIssuer(eventSystemClaims.iss) ||
    requestSystemClaims.sub !== eventSystemClaims.sub ||
    requestSystemClaims.email.toLowerCase() !== eventSystemClaims.email.toLowerCase()
  ) {
    return fail("invalid_system_identity");
  }
  if (
    !exactAudience(userClaims.aud, configuration.data.googleClientId) ||
    !validLifetime(userClaims, nowSeconds, clockSkewSeconds)
  ) {
    return fail("invalid_user_identity");
  }
  if (userClaims.sub !== configuration.data.expectedGoogleSubject) {
    return fail("identity_mismatch");
  }

  return freezeVerifiedEvent({
    account: {
      issuer: canonicalIssuer(userClaims.iss),
      subject: userClaims.sub,
      email: userClaims.email ?? null
    },
    platform: event.data.commonEventObject.platform,
    messageId: event.data.gmail.messageId,
    threadId: event.data.gmail.threadId,
    authorizedScopes: Object.freeze(
      gmailConnectionBaseScopesV1.filter((scope) =>
        event.data.authorizationEventObject.authorizedScopes.includes(scope)
      )
    ),
    temporaryUserOAuthToken: event.data.authorizationEventObject.userOAuthToken,
    temporaryMessageAccessToken: event.data.gmail.accessToken
  });
}
