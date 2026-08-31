import { createHash, timingSafeEqual } from "node:crypto";

import { gmailConnectionBaseScopesV1, gmailDraftScopeV1 } from "@uredan/application";
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { z } from "zod";

import { boundedResponseJson } from "./bounded-response-body";

export const GMAIL_OAUTH_CALLBACK_PATH = "/api/integrations/gmail/callback" as const;
export const GMAIL_OAUTH_AUTHORIZATION_ENDPOINT =
  "https://accounts.google.com/o/oauth2/v2/auth" as const;
const GMAIL_OAUTH_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GMAIL_OAUTH_REVOCATION_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const GOOGLE_JWKS = new URL("https://www.googleapis.com/oauth2/v3/certs");
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"] as const;
const RESPONSE_LIMIT_BYTES = 64 * 1024;

export type GmailOAuthConfiguration = Readonly<{
  callbackUrl: string;
  clientId: string;
  clientSecret: string;
}>;

export type GmailOAuthIdentity = Readonly<{
  issuer: "https://accounts.google.com";
  subject: string;
  email: string;
}>;

export type GmailOAuthGrant = Readonly<{
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  grantedScopes: readonly string[];
  identity: GmailOAuthIdentity;
}>;

export type GmailOAuthProviderErrorCode =
  | "invalid_configuration"
  | "invalid_grant"
  | "invalid_identity"
  | "missing_scope"
  | "provider_response"
  | "rate_limited";

export class GmailOAuthProviderError extends Error {
  constructor(
    readonly code: GmailOAuthProviderErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "GmailOAuthProviderError";
  }
}

type ProviderFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const boundedTokenSchema = z
  .string()
  .min(1)
  .max(32_768)
  .refine((value) => value.trim() === value && !/\s/.test(value));
const tokenResponseSchema = z
  .object({
    access_token: boundedTokenSchema,
    expires_in: z.number().int().positive().max(86_400),
    id_token: boundedTokenSchema,
    refresh_token: boundedTokenSchema.optional(),
    scope: z.string().trim().min(1).max(4_096),
    token_type: z.literal("Bearer")
  })
  .passthrough();
const refreshResponseSchema = z
  .object({
    access_token: boundedTokenSchema,
    expires_in: z.number().int().positive().max(86_400),
    scope: z.string().trim().min(1).max(4_096).optional(),
    token_type: z.literal("Bearer")
  })
  .passthrough();
const verifiedIdentitySchema = z
  .object({
    at_hash: z.string().trim().min(1).max(512).optional(),
    email: z.email().max(320),
    email_verified: z.literal(true),
    nonce: z.string().min(1).max(512),
    sub: z.string().trim().min(1).max(255)
  })
  .passthrough();

function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function hasExactAudience(payload: JWTPayload, clientId: string): boolean {
  const audience = payload.aud;
  const exact =
    typeof audience === "string"
      ? audience === clientId
      : Array.isArray(audience) && audience.length === 1 && audience[0] === clientId;
  const authorizedParty = payload.azp;
  return exact && (authorizedParty === undefined || authorizedParty === clientId);
}

function expectedScopes(includeDraft: boolean): readonly string[] {
  return includeDraft
    ? [...gmailConnectionBaseScopesV1, gmailDraftScopeV1]
    : [...gmailConnectionBaseScopesV1];
}

function normalizedScope(scope: string): string {
  return scope === "email" ? "https://www.googleapis.com/auth/userinfo.email" : scope;
}

function assertExactScopes(value: string, includeDraft: boolean): readonly string[] {
  const expected = expectedScopes(includeDraft);
  const values = value.split(/\s+/).filter(Boolean).map(normalizedScope);
  const granted = new Set(values);
  if (
    granted.size !== values.length ||
    granted.size !== expected.length ||
    expected.some((scope) => !granted.has(scope))
  ) {
    throw new GmailOAuthProviderError(
      "missing_scope",
      includeDraft
        ? "Google did not return the exact Gmail connection and draft permissions."
        : "Google did not return the exact Gmail connection permissions."
    );
  }
  return expected;
}

function parseConfiguration(config: GmailOAuthConfiguration): GmailOAuthConfiguration {
  let callback: URL;
  try {
    callback = new URL(config.callbackUrl);
  } catch {
    throw new GmailOAuthProviderError("invalid_configuration", "The Gmail callback is invalid.");
  }
  const local = callback.protocol === "http:" && callback.hostname === "localhost";
  if (
    (callback.protocol !== "https:" && !local) ||
    callback.username ||
    callback.password ||
    callback.pathname !== GMAIL_OAUTH_CALLBACK_PATH ||
    callback.search ||
    callback.hash ||
    config.clientId.length < 20 ||
    config.clientId.length > 512 ||
    /\s/.test(config.clientId) ||
    config.clientSecret.length < 16 ||
    config.clientSecret.length > 512 ||
    /\s/.test(config.clientSecret)
  ) {
    throw new GmailOAuthProviderError(
      "invalid_configuration",
      "The Gmail OAuth configuration is invalid."
    );
  }
  return { ...config, callbackUrl: callback.toString() };
}

function transactionValue(value: string, label: string): string {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(value)) {
    throw new GmailOAuthProviderError("invalid_configuration", `The Gmail ${label} is invalid.`);
  }
  return value;
}

async function boundedJson(response: Response): Promise<unknown> {
  try {
    return await boundedResponseJson(response, RESPONSE_LIMIT_BYTES);
  } catch (error) {
    throw new GmailOAuthProviderError(
      "provider_response",
      "Google returned an invalid Gmail authorization response.",
      { cause: error }
    );
  }
}

async function request(
  fetchProvider: ProviderFetch,
  url: string,
  init: RequestInit
): Promise<Response> {
  try {
    return await fetchProvider(url, {
      ...init,
      // These requests carry an OAuth client secret, authorization code, or
      // provider token in the form body. Never allow a 307/308 response to
      // replay that body to a different origin.
      redirect: "error",
      signal: AbortSignal.timeout(10_000)
    });
  } catch (error) {
    throw new GmailOAuthProviderError(
      "provider_response",
      "Google Gmail authorization is temporarily unavailable.",
      { cause: error }
    );
  }
}

async function providerFailure(response: Response): Promise<never> {
  if (response.status === 429) {
    throw new GmailOAuthProviderError("rate_limited", "Google asked Uredan to retry later.");
  }
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    throw new GmailOAuthProviderError("invalid_grant", "Google rejected the Gmail grant.");
  }
  throw new GmailOAuthProviderError(
    "provider_response",
    "Google could not complete Gmail authorization."
  );
}

export function gmailPkceChallenge(verifier: string): string {
  transactionValue(verifier, "PKCE verifier");
  return createHash("sha256").update(verifier).digest("base64url");
}

export function buildGmailAuthorizationUrl(input: {
  config: GmailOAuthConfiguration;
  state: string;
  nonce: string;
  codeVerifier: string;
  includeDraft: boolean;
  loginHint?: string | null;
}): URL {
  const config = parseConfiguration(input.config);
  const url = new URL(GMAIL_OAUTH_AUTHORIZATION_ENDPOINT);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.callbackUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("scope", expectedScopes(input.includeDraft).join(" "));
  url.searchParams.set("state", transactionValue(input.state, "state"));
  url.searchParams.set("nonce", transactionValue(input.nonce, "nonce"));
  url.searchParams.set("code_challenge", gmailPkceChallenge(input.codeVerifier));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "consent select_account");
  if (input.loginHint)
    url.searchParams.set("login_hint", z.email().max(320).parse(input.loginHint));
  return url;
}

export function createGmailIdTokenVerifier(
  jwks: JWTVerifyGetKey = createRemoteJWKSet(GOOGLE_JWKS)
): (input: {
  idToken: string;
  accessToken: string;
  clientId: string;
  nonce: string;
}) => Promise<GmailOAuthIdentity> {
  return async (input) => {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(input.idToken, jwks, {
        algorithms: ["RS256"],
        audience: input.clientId,
        issuer: [...GOOGLE_ISSUERS],
        requiredClaims: ["sub", "email", "email_verified", "nonce", "iat", "exp"]
      }));
    } catch (error) {
      throw new GmailOAuthProviderError(
        "invalid_identity",
        "The Google account identity could not be verified.",
        { cause: error }
      );
    }
    const identity = verifiedIdentitySchema.safeParse(payload);
    const tokenHash = createHash("sha256")
      .update(input.accessToken)
      .digest()
      .subarray(0, 16)
      .toString("base64url");
    if (
      !identity.success ||
      !hasExactAudience(payload, input.clientId) ||
      !safeEqual(identity.data.nonce, input.nonce) ||
      (identity.data.at_hash && !safeEqual(identity.data.at_hash, tokenHash))
    ) {
      throw new GmailOAuthProviderError(
        "invalid_identity",
        "The Google account identity could not be verified."
      );
    }
    return {
      issuer: "https://accounts.google.com",
      subject: identity.data.sub,
      email: identity.data.email
    };
  };
}

export async function exchangeGmailAuthorizationCode(input: {
  config: GmailOAuthConfiguration;
  code: string;
  codeVerifier: string;
  nonce: string;
  includeDraft: boolean;
  requireRefreshToken?: boolean;
  now?: Date;
  fetch?: ProviderFetch;
  verifyIdToken?: ReturnType<typeof createGmailIdTokenVerifier>;
}): Promise<GmailOAuthGrant> {
  const config = parseConfiguration(input.config);
  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    code: boundedTokenSchema.parse(input.code),
    code_verifier: transactionValue(input.codeVerifier, "PKCE verifier"),
    grant_type: "authorization_code",
    redirect_uri: config.callbackUrl
  });
  const response = await request(input.fetch ?? fetch, GMAIL_OAUTH_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body
  });
  if (!response.ok) await providerFailure(response);
  const parsed = tokenResponseSchema.safeParse(await boundedJson(response));
  if (!parsed.success) {
    throw new GmailOAuthProviderError(
      "provider_response",
      "Google returned an invalid Gmail authorization response.",
      { cause: parsed.error }
    );
  }
  if (input.requireRefreshToken !== false && !parsed.data.refresh_token) {
    throw new GmailOAuthProviderError("invalid_grant", "Google did not provide offline access.");
  }
  const identity = await (input.verifyIdToken ?? createGmailIdTokenVerifier())({
    idToken: parsed.data.id_token,
    accessToken: parsed.data.access_token,
    clientId: config.clientId,
    nonce: input.nonce
  });
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token ?? null,
    expiresAt: new Date((input.now ?? new Date()).getTime() + parsed.data.expires_in * 1_000),
    grantedScopes: assertExactScopes(parsed.data.scope, input.includeDraft),
    identity
  };
}

export async function refreshGmailAccessToken(input: {
  config: GmailOAuthConfiguration;
  refreshToken: string;
  includeDraft: boolean;
  now?: Date;
  fetch?: ProviderFetch;
}): Promise<{ accessToken: string; expiresAt: Date; grantedScopes: readonly string[] | null }> {
  const config = parseConfiguration(input.config);
  const response = await request(input.fetch ?? fetch, GMAIL_OAUTH_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "refresh_token",
      refresh_token: boundedTokenSchema.parse(input.refreshToken)
    })
  });
  if (!response.ok) await providerFailure(response);
  const parsed = refreshResponseSchema.safeParse(await boundedJson(response));
  if (!parsed.success) {
    throw new GmailOAuthProviderError(
      "provider_response",
      "Google returned an invalid Gmail refresh response.",
      { cause: parsed.error }
    );
  }
  return {
    accessToken: parsed.data.access_token,
    expiresAt: new Date((input.now ?? new Date()).getTime() + parsed.data.expires_in * 1_000),
    grantedScopes: parsed.data.scope
      ? assertExactScopes(parsed.data.scope, input.includeDraft)
      : null
  };
}

export async function revokeGmailToken(input: {
  token: string;
  fetch?: ProviderFetch;
}): Promise<"revoked" | "unconfirmed"> {
  try {
    const response = await request(input.fetch ?? fetch, GMAIL_OAUTH_REVOCATION_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: boundedTokenSchema.parse(input.token) })
    });
    if (response.ok) return "revoked";
    return "unconfirmed";
  } catch {
    return "unconfirmed";
  }
}
