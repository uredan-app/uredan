import { createHash } from "node:crypto";

import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import { z } from "zod";

import {
  GOOGLE_CALENDAR_SCOPES,
  GoogleCalendarProviderError,
  type GoogleCalendarIdentity,
  type GoogleCalendarOAuthConfiguration,
  type GoogleCalendarTokenGrant,
  type ProviderFetch
} from "./contracts";
import {
  equalTokenValue,
  formBody,
  providerJson,
  providerRequest,
  providerResponseError
} from "./transport";

const GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOCATION_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const GOOGLE_JWKS_URL = new URL("https://www.googleapis.com/oauth2/v3/certs");
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"] as const;

const nonEmptyBoundedString = z.string().trim().min(1).max(4_096);
const googleTokenResponseSchema = z
  .object({
    access_token: nonEmptyBoundedString,
    expires_in: z.number().int().positive().max(86_400),
    id_token: nonEmptyBoundedString,
    refresh_token: nonEmptyBoundedString.optional(),
    scope: nonEmptyBoundedString,
    token_type: z.literal("Bearer")
  })
  .passthrough();
const googleRefreshResponseSchema = z
  .object({
    access_token: nonEmptyBoundedString,
    expires_in: z.number().int().positive().max(86_400),
    scope: nonEmptyBoundedString.optional(),
    token_type: z.literal("Bearer")
  })
  .passthrough();
const verifiedIdentitySchema = z
  .object({
    at_hash: z.string().trim().min(1).max(512).optional(),
    email: z.email().max(320),
    email_verified: z.literal(true),
    nonce: z.string().trim().min(1).max(512),
    sub: z.string().trim().min(1).max(255)
  })
  .passthrough();

function requiredScopeSet(value: string): ReadonlySet<string> {
  return new Set(
    value
      .split(/\s+/)
      .filter(Boolean)
      .map((scope) =>
        scope === "https://www.googleapis.com/auth/userinfo.email" ? "email" : scope
      )
  );
}

function assertRequiredScopes(value: string): readonly string[] {
  const granted = requiredScopeSet(value);
  const missing = GOOGLE_CALENDAR_SCOPES.filter((scope) => !granted.has(scope));
  const unexpected = [...granted].filter(
    (scope) => !(GOOGLE_CALENDAR_SCOPES as readonly string[]).includes(scope)
  );
  if (missing.length > 0 || unexpected.length > 0) {
    throw new GoogleCalendarProviderError(
      "missing_scope",
      "Google did not return the exact required read-only Calendar permissions."
    );
  }
  return [...GOOGLE_CALENDAR_SCOPES];
}

function accessTokenHash(accessToken: string): string {
  return createHash("sha256").update(accessToken).digest().subarray(0, 16).toString("base64url");
}

export function googleCalendarPkceChallenge(verifier: string): string {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) {
    throw new GoogleCalendarProviderError("invalid_configuration", "The PKCE verifier is invalid.");
  }
  return createHash("sha256").update(verifier).digest("base64url");
}

export function buildGoogleCalendarAuthorizationUrl(input: {
  config: GoogleCalendarOAuthConfiguration;
  state: string;
  nonce: string;
  codeChallenge: string;
  loginHint?: string | null;
}): URL {
  const url = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  url.searchParams.set("client_id", input.config.clientId);
  url.searchParams.set("redirect_uri", input.config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("scope", GOOGLE_CALENDAR_SCOPES.join(" "));
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "consent select_account");
  if (input.loginHint) url.searchParams.set("login_hint", input.loginHint);
  return url;
}

export function createGoogleCalendarIdTokenVerifier(
  jwks: JWTVerifyGetKey = createRemoteJWKSet(GOOGLE_JWKS_URL)
): (input: {
  idToken: string;
  accessToken: string;
  clientId: string;
  nonce: string;
}) => Promise<GoogleCalendarIdentity> {
  return async ({ idToken, accessToken, clientId, nonce }) => {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(idToken, jwks, {
        algorithms: ["RS256"],
        audience: clientId,
        issuer: [...GOOGLE_ISSUERS],
        requiredClaims: ["sub", "email", "email_verified", "nonce", "iat", "exp"]
      }));
    } catch (error) {
      throw new GoogleCalendarProviderError(
        "invalid_identity",
        "The Google account identity could not be verified.",
        { cause: error }
      );
    }
    const identity = verifiedIdentitySchema.safeParse(payload);
    if (!identity.success || !equalTokenValue(identity.data.nonce, nonce)) {
      throw new GoogleCalendarProviderError(
        "invalid_identity",
        "The Google account identity could not be verified."
      );
    }
    if (
      identity.data.at_hash &&
      !equalTokenValue(identity.data.at_hash, accessTokenHash(accessToken))
    ) {
      throw new GoogleCalendarProviderError(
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

export async function exchangeGoogleCalendarAuthorizationCode(input: {
  config: GoogleCalendarOAuthConfiguration;
  code: string;
  codeVerifier: string;
  nonce: string;
  now?: Date;
  requireRefreshToken?: boolean;
  fetch?: ProviderFetch;
  verifyIdToken?: ReturnType<typeof createGoogleCalendarIdTokenVerifier>;
}): Promise<GoogleCalendarTokenGrant> {
  const response = await providerRequest(input.fetch ?? fetch, GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: formBody({
      client_id: input.config.clientId,
      client_secret: input.config.clientSecret,
      code: input.code,
      code_verifier: input.codeVerifier,
      grant_type: "authorization_code",
      redirect_uri: input.config.redirectUri
    })
  });
  if (!response.ok) await providerResponseError(response, "Google Calendar authorization");
  const parsed = googleTokenResponseSchema.safeParse(await providerJson(response));
  if (!parsed.success) {
    throw new GoogleCalendarProviderError(
      "provider_response",
      "Google Calendar authorization returned an invalid response.",
      { cause: parsed.error }
    );
  }
  if (input.requireRefreshToken !== false && !parsed.data.refresh_token) {
    throw new GoogleCalendarProviderError(
      "invalid_grant",
      "Google did not provide offline Calendar access."
    );
  }
  const grantedScopes = assertRequiredScopes(parsed.data.scope);
  const verifyIdToken = input.verifyIdToken ?? createGoogleCalendarIdTokenVerifier();
  const identity = await verifyIdToken({
    accessToken: parsed.data.access_token,
    clientId: input.config.clientId,
    idToken: parsed.data.id_token,
    nonce: input.nonce
  });
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token ?? null,
    expiresAt: new Date((input.now ?? new Date()).getTime() + parsed.data.expires_in * 1_000),
    grantedScopes,
    identity
  };
}

export async function refreshGoogleCalendarAccessToken(input: {
  config: GoogleCalendarOAuthConfiguration;
  refreshToken: string;
  now?: Date;
  signal?: AbortSignal;
  fetch?: ProviderFetch;
}): Promise<{ accessToken: string; expiresAt: Date; grantedScopes: readonly string[] | null }> {
  const response = await providerRequest(input.fetch ?? fetch, GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: formBody({
      client_id: input.config.clientId,
      client_secret: input.config.clientSecret,
      grant_type: "refresh_token",
      refresh_token: input.refreshToken
    }),
    signal: input.signal
  });
  if (!response.ok) await providerResponseError(response, "Google Calendar token refresh");
  const parsed = googleRefreshResponseSchema.safeParse(await providerJson(response));
  if (!parsed.success) {
    throw new GoogleCalendarProviderError(
      "provider_response",
      "Google Calendar token refresh returned an invalid response.",
      { cause: parsed.error }
    );
  }
  return {
    accessToken: parsed.data.access_token,
    expiresAt: new Date((input.now ?? new Date()).getTime() + parsed.data.expires_in * 1_000),
    grantedScopes: parsed.data.scope ? assertRequiredScopes(parsed.data.scope) : null
  };
}

export async function revokeGoogleCalendarToken(input: {
  token: string;
  signal?: AbortSignal;
  fetch?: ProviderFetch;
}): Promise<"revoked" | "already_invalid" | "unconfirmed"> {
  try {
    const response = await providerRequest(input.fetch ?? fetch, GOOGLE_REVOCATION_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: formBody({ token: input.token }),
      signal: input.signal
    });
    if (response.ok) return "revoked";
    if (response.status === 400 || response.status === 401) return "already_invalid";
    return "unconfirmed";
  } catch {
    return "unconfirmed";
  }
}
