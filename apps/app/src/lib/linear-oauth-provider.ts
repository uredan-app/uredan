import { createHash } from "node:crypto";

import {
  linearCreateScopes,
  linearGrantedScopesSchema,
  linearReadScopes
} from "@uredan/application";
import { z } from "zod";

import { boundedResponseJson } from "./bounded-response-body";

export const LINEAR_OAUTH_CALLBACK_PATH = "/api/integrations/linear/callback" as const;
const AUTHORIZATION_ENDPOINT = "https://linear.app/oauth/authorize";
const TOKEN_ENDPOINT = "https://api.linear.app/oauth/token";
const REVOCATION_ENDPOINT = "https://api.linear.app/oauth/revoke";
const GRAPHQL_ENDPOINT = "https://api.linear.app/graphql";
export const LINEAR_REFRESH_REPLAY_MILLISECONDS = 30 * 60_000;
export const LINEAR_IDENTITY_QUERY =
  "query UredanLinearIdentity { viewer { id name organization { id name urlKey } } }";

export type LinearOAuthConfiguration = Readonly<{
  callbackUrl: string;
  clientId: string;
  clientSecret: string;
}>;
export type LinearOAuthIdentity = Readonly<{
  viewerId: string;
  viewerName: string;
  workspaceId: string;
  workspaceName: string;
  workspaceUrlKey: string;
}>;
export type LinearOAuthGrant = Readonly<{
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  grantedScopes: readonly string[];
}>;
export type LinearOAuthProviderErrorCode =
  | "invalid_configuration"
  | "invalid_grant"
  | "invalid_identity"
  | "scope_mismatch"
  | "provider_response"
  | "rate_limited";

export class LinearOAuthProviderError extends Error {
  constructor(
    readonly code: LinearOAuthProviderErrorCode,
    readonly retryAt: Date | null = null
  ) {
    super("Linear authorization could not be completed.");
    this.name = "LinearOAuthProviderError";
  }
}

type ProviderFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
// Two tokens and identity fit the encrypted connection envelope's 16 KiB budget.
const tokenSchema = z
  .string()
  .min(1)
  .max(4_096)
  .regex(/^[\x21-\x7e]+$/);
const scopeResponseSchema = z.union([
  z
    .string()
    .min(1)
    .max(512)
    .transform((value) => value.split(/\s+/)),
  z.array(z.string().min(1).max(64)).min(1).max(8)
]);
const tokenResponseSchema = z.object({
  access_token: tokenSchema,
  refresh_token: tokenSchema,
  expires_in: z.number().int().positive().max(86_400),
  token_type: z.literal("Bearer"),
  scope: scopeResponseSchema
});
const identityResponseSchema = z.object({
  data: z.object({
    viewer: z.object({
      id: z.uuid().transform((value) => value.toLowerCase()),
      name: z.string().trim().min(1).max(220),
      organization: z.object({
        id: z.uuid().transform((value) => value.toLowerCase()),
        name: z.string().trim().min(1).max(220),
        urlKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/)
      })
    })
  })
});

function parseConfiguration(config: LinearOAuthConfiguration): LinearOAuthConfiguration {
  try {
    const callback = new URL(config.callbackUrl);
    const local = callback.protocol === "http:" && callback.hostname === "localhost";
    if (
      (callback.protocol !== "https:" && !local) ||
      callback.username ||
      callback.password ||
      callback.pathname !== LINEAR_OAUTH_CALLBACK_PATH ||
      callback.search ||
      callback.hash ||
      callback.toString() !== config.callbackUrl ||
      !tokenSchema.safeParse(config.clientId).success ||
      !tokenSchema.safeParse(config.clientSecret).success
    ) {
      throw new Error("invalid");
    }
    return config;
  } catch {
    throw new LinearOAuthProviderError("invalid_configuration");
  }
}

function transactionValue(value: string): string {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(value)) {
    throw new LinearOAuthProviderError("invalid_configuration");
  }
  return value;
}

function exactScopes(values: readonly string[], includeCreate: boolean): readonly string[] {
  const scopes = linearGrantedScopesSchema.safeParse(values);
  const expected = includeCreate ? linearCreateScopes : linearReadScopes;
  if (!scopes.success || scopes.data.join(" ") !== expected.join(" ")) {
    throw new LinearOAuthProviderError("scope_mismatch");
  }
  return expected;
}

async function request(
  providerFetch: ProviderFetch,
  endpoint: string,
  init: RequestInit
): Promise<Response> {
  try {
    return await providerFetch(endpoint, {
      ...init,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000)
    });
  } catch {
    // Do not retain fetch exceptions: they can carry provider bodies or credentials.
    throw new LinearOAuthProviderError("provider_response");
  }
}

async function json(response: Response): Promise<unknown> {
  try {
    return await boundedResponseJson(response, 32 * 1024);
  } catch {
    throw new LinearOAuthProviderError("provider_response");
  }
}

async function assertSuccess(response: Response, now: Date): Promise<void> {
  if (response.ok) return;
  if (response.status === 429) {
    const hint = response.headers.get("retry-after");
    const seconds = hint && /^\d{1,6}$/.test(hint) ? Number(hint) : 60;
    throw new LinearOAuthProviderError(
      "rate_limited",
      new Date(now.getTime() + Math.max(1, Math.min(seconds, 900)) * 1_000)
    );
  }
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    // invalid_client/configuration failures must not revoke a healthy local account.
    const value = await json(response);
    if (
      typeof value === "object" &&
      value !== null &&
      "error" in value &&
      value.error === "invalid_grant"
    ) {
      throw new LinearOAuthProviderError("invalid_grant");
    }
  }
  throw new LinearOAuthProviderError("provider_response");
}

export function linearPkceChallenge(verifier: string): string {
  return createHash("sha256").update(transactionValue(verifier)).digest("base64url");
}

export function buildLinearAuthorizationUrl(input: {
  config: LinearOAuthConfiguration;
  state: string;
  codeVerifier: string;
  includeCreate: boolean;
}): URL {
  const config = parseConfiguration(input.config);
  const url = new URL(AUTHORIZATION_ENDPOINT);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.callbackUrl,
    response_type: "code",
    scope: (input.includeCreate ? linearCreateScopes : linearReadScopes).join(","),
    actor: "user",
    prompt: "consent",
    state: transactionValue(input.state),
    code_challenge: linearPkceChallenge(input.codeVerifier),
    code_challenge_method: "S256"
  }).toString();
  return url;
}

async function tokenRequest(input: {
  config: LinearOAuthConfiguration;
  body: URLSearchParams;
  includeCreate: boolean;
  now: Date;
  fetch: ProviderFetch;
}): Promise<LinearOAuthGrant> {
  const config = parseConfiguration(input.config);
  input.body.set("client_id", config.clientId);
  input.body.set("client_secret", config.clientSecret);
  const response = await request(input.fetch, TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: input.body
  });
  await assertSuccess(response, input.now);
  const parsed = tokenResponseSchema.safeParse(await json(response));
  if (!parsed.success) throw new LinearOAuthProviderError("provider_response");
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token,
    expiresAt: new Date(input.now.getTime() + parsed.data.expires_in * 1_000),
    grantedScopes: exactScopes(parsed.data.scope, input.includeCreate)
  };
}

export async function exchangeLinearAuthorizationCode(input: {
  config: LinearOAuthConfiguration;
  code: string;
  codeVerifier: string;
  includeCreate: boolean;
  now?: Date;
  fetch?: ProviderFetch;
}): Promise<LinearOAuthGrant> {
  return tokenRequest({
    ...input,
    now: z.date().parse(input.now ?? new Date()),
    fetch: input.fetch ?? fetch,
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: tokenSchema.parse(input.code),
      code_verifier: transactionValue(input.codeVerifier),
      redirect_uri: parseConfiguration(input.config).callbackUrl
    })
  });
}

export async function refreshLinearAccessToken(input: {
  config: LinearOAuthConfiguration;
  refreshToken: string;
  includeCreate: boolean;
  now?: Date;
  fetch?: ProviderFetch;
}): Promise<LinearOAuthGrant> {
  return tokenRequest({
    ...input,
    now: z.date().parse(input.now ?? new Date()),
    fetch: input.fetch ?? fetch,
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokenSchema.parse(input.refreshToken)
    })
  });
}

export async function readLinearOAuthIdentity(input: {
  accessToken: string;
  now?: Date;
  fetch?: ProviderFetch;
}): Promise<LinearOAuthIdentity> {
  const response = await request(input.fetch ?? fetch, GRAPHQL_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${tokenSchema.parse(input.accessToken)}`
    },
    body: JSON.stringify({ query: LINEAR_IDENTITY_QUERY })
  });
  if (response.status === 401 || response.status === 403) {
    throw new LinearOAuthProviderError("invalid_identity");
  }
  await assertSuccess(response, input.now ?? new Date());
  const value = await json(response);
  // GraphQL can return data and errors together in HTTP 200. Partial identity
  // never confirms a connection, even if all projected fields appear present.
  if (typeof value === "object" && value !== null && "errors" in value) {
    throw new LinearOAuthProviderError("invalid_identity");
  }
  const parsed = identityResponseSchema.safeParse(value);
  if (!parsed.success) throw new LinearOAuthProviderError("invalid_identity");
  const { viewer } = parsed.data.data;
  return {
    viewerId: viewer.id,
    viewerName: viewer.name,
    workspaceId: viewer.organization.id,
    workspaceName: viewer.organization.name,
    workspaceUrlKey: viewer.organization.urlKey
  };
}

export async function revokeLinearToken(input: {
  token: string;
  fetch?: ProviderFetch;
}): Promise<"revoked" | "unconfirmed"> {
  try {
    const response = await request(input.fetch ?? fetch, REVOCATION_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: tokenSchema.parse(input.token),
        token_type_hint: "refresh_token"
      })
    });
    return response.status === 200 ? "revoked" : "unconfirmed";
  } catch {
    return "unconfirmed";
  }
}
