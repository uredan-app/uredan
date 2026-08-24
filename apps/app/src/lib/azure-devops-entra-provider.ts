import { createHash, timingSafeEqual } from "node:crypto";

import {
  azureDevOpsEntraConfiguredPermissions,
  azureDevOpsEntraResourceId
} from "@uredan/application";
import {
  createRemoteJWKSet,
  decodeJwt,
  jwtVerify,
  type JWTPayload,
  type JWTVerifyGetKey
} from "jose";
import { z } from "zod";

export const AZURE_DEVOPS_ENTRA_CALLBACK_PATH = "/api/integrations/azure-devops/callback" as const;
export const AZURE_DEVOPS_ENTRA_AUTHORITY = "https://login.microsoftonline.com/organizations";
export const AZURE_DEVOPS_ENTRA_RESOURCE_SCOPE = `${azureDevOpsEntraResourceId}/.default` as const;
export const AZURE_DEVOPS_ENTRA_AUTHORIZATION_SCOPES = [
  "openid",
  "profile",
  "offline_access",
  AZURE_DEVOPS_ENTRA_RESOURCE_SCOPE
] as const;

const AUTHORIZATION_ENDPOINT = `${AZURE_DEVOPS_ENTRA_AUTHORITY}/oauth2/v2.0/authorize`;
const TOKEN_ENDPOINT = `${AZURE_DEVOPS_ENTRA_AUTHORITY}/oauth2/v2.0/token`;
const MICROSOFT_ACCOUNT_TENANT_ID = "9188040d-6c67-4c5b-b112-36a304b66dad";
const REQUEST_TIMEOUT_MS = 10_000;
const RESPONSE_LIMIT_BYTES = 64 * 1_024;
const STANDARD_RESPONSE_SCOPES = new Set(["openid", "profile", "offline_access"]);
const AZURE_DEVOPS_SCOPE_PREFIXES = [
  `${azureDevOpsEntraResourceId}/`,
  "https://app.vssps.visualstudio.com/"
] as const;

const entraGuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  .transform((value) => value.toLowerCase());
const boundedOpaqueValueSchema = z
  .string()
  .min(1)
  .max(32_768)
  .refine((value) => value.trim() === value && !/\s/.test(value));
const tokenResponseSchema = z
  .object({
    access_token: boundedOpaqueValueSchema,
    expires_in: z.number().int().positive().max(86_400),
    id_token: boundedOpaqueValueSchema,
    refresh_token: boundedOpaqueValueSchema,
    scope: z.string().trim().min(1).max(4_096).optional(),
    token_type: z.literal("Bearer")
  })
  .passthrough();
const refreshResponseSchema = z
  .object({
    access_token: boundedOpaqueValueSchema,
    expires_in: z.number().int().positive().max(86_400),
    refresh_token: boundedOpaqueValueSchema.optional(),
    scope: z.string().trim().min(1).max(4_096).optional(),
    token_type: z.literal("Bearer")
  })
  .passthrough();
const tokenErrorSchema = z.object({ error: z.string().trim().min(1).max(100) }).passthrough();
const tokenFailureReasonSchema = z.enum([
  "access_denied",
  "consent_required",
  "interaction_required",
  "invalid_client",
  "invalid_grant",
  "invalid_request",
  "invalid_resource",
  "invalid_scope",
  "server_error",
  "temporarily_unavailable",
  "unauthorized_client",
  "unsupported_grant_type"
]);
const verifiedIdentitySchema = z
  .object({
    iss: z.string().url().max(512),
    nonce: z.string().min(1).max(512),
    oid: entraGuidSchema,
    sub: z.string().trim().min(1).max(255),
    tid: entraGuidSchema,
    ver: z.literal("2.0")
  })
  .passthrough();
const unverifiedTenantSchema = z
  .object({
    iss: z.string().url().max(512),
    tid: entraGuidSchema,
    ver: z.literal("2.0")
  })
  .passthrough();

export type AzureDevOpsEntraProviderErrorCode =
  | "invalid_configuration"
  | "invalid_grant"
  | "invalid_identity"
  | "provider_response"
  | "reconnect_required"
  | "unsupported_account";
export type AzureDevOpsEntraFailureReason =
  | z.infer<typeof tokenFailureReasonSchema>
  | "invalid_response"
  | "network_error"
  | "provider_unavailable"
  | "rate_limited"
  | "unknown_oauth_error";

export class AzureDevOpsEntraProviderError extends Error {
  constructor(
    readonly code: AzureDevOpsEntraProviderErrorCode,
    message: string,
    readonly failureReason?: AzureDevOpsEntraFailureReason,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = "AzureDevOpsEntraProviderError";
  }
}

export type AzureDevOpsEntraOAuthConfiguration = Readonly<{
  callbackUrl: string;
  clientId: string;
  clientSecret: string;
}>;

export type AzureDevOpsEntraAuthorizationIntent = "connect" | "repair_permissions";
export type AzureDevOpsEntraConfiguredPermission =
  (typeof azureDevOpsEntraConfiguredPermissions)[number];

export type AzureDevOpsEntraIdentity = Readonly<{
  issuer: string;
  tenantId: string;
  objectId: string;
  subject: string;
  displayName: string | null;
}>;

export type AzureDevOpsEntraTokenGrant = Readonly<{
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  grantedPermissions: readonly AzureDevOpsEntraConfiguredPermission[];
  identity: AzureDevOpsEntraIdentity;
}>;

type ProviderFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type TenantJwksResolver = (tenantId: string) => JWTVerifyGetKey;

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

function projectDisplayName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (!normalized) return null;
  return [...normalized].slice(0, 100).join("");
}

function parseConfiguration(
  config: AzureDevOpsEntraOAuthConfiguration
): AzureDevOpsEntraOAuthConfiguration {
  const clientId = entraGuidSchema.safeParse(config.clientId);
  if (!clientId.success) {
    throw new AzureDevOpsEntraProviderError(
      "invalid_configuration",
      "The Microsoft Entra client ID is invalid."
    );
  }
  if (
    config.clientSecret.length < 16 ||
    config.clientSecret.length > 512 ||
    config.clientSecret.trim() !== config.clientSecret ||
    /\s/.test(config.clientSecret)
  ) {
    throw new AzureDevOpsEntraProviderError(
      "invalid_configuration",
      "The Microsoft Entra client secret is invalid."
    );
  }
  let callbackUrl: URL;
  try {
    callbackUrl = new URL(config.callbackUrl);
  } catch {
    throw new AzureDevOpsEntraProviderError(
      "invalid_configuration",
      "The Microsoft Entra callback URL is invalid."
    );
  }
  const localHttp = callbackUrl.protocol === "http:" && callbackUrl.hostname === "localhost";
  if (
    (callbackUrl.protocol !== "https:" && !localHttp) ||
    callbackUrl.username ||
    callbackUrl.password ||
    callbackUrl.pathname !== AZURE_DEVOPS_ENTRA_CALLBACK_PATH ||
    callbackUrl.search ||
    callbackUrl.hash
  ) {
    throw new AzureDevOpsEntraProviderError(
      "invalid_configuration",
      "The Microsoft Entra callback URL is invalid."
    );
  }
  return {
    callbackUrl: callbackUrl.toString(),
    clientId: clientId.data,
    clientSecret: config.clientSecret
  };
}

function parseTransactionValue(value: string, name: string): string {
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(value)) {
    throw new AzureDevOpsEntraProviderError(
      "invalid_configuration",
      `The Microsoft Entra ${name} is invalid.`
    );
  }
  return value;
}

export function azureDevOpsEntraPkceChallenge(verifier: string): string {
  parseTransactionValue(verifier, "PKCE verifier");
  return createHash("sha256").update(verifier).digest("base64url");
}

export function buildAzureDevOpsEntraAuthorizationUrl(input: {
  config: AzureDevOpsEntraOAuthConfiguration;
  state: string;
  nonce: string;
  codeVerifier: string;
  intent?: AzureDevOpsEntraAuthorizationIntent;
}): URL {
  const config = parseConfiguration(input.config);
  const url = new URL(AUTHORIZATION_ENDPOINT);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.callbackUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("response_mode", "query");
  url.searchParams.set("scope", AZURE_DEVOPS_ENTRA_AUTHORIZATION_SCOPES.join(" "));
  url.searchParams.set("state", parseTransactionValue(input.state, "state"));
  url.searchParams.set("nonce", parseTransactionValue(input.nonce, "nonce"));
  url.searchParams.set("code_challenge", azureDevOpsEntraPkceChallenge(input.codeVerifier));
  url.searchParams.set("code_challenge_method", "S256");
  // A normal connection must let the owner choose an Entra account. If a
  // prior partial `.default` consent is detected at exchange time, the caller
  // starts a fresh transaction with `repair_permissions` so Entra shows the
  // complete configured permission bundle again.
  url.searchParams.set(
    "prompt",
    input.intent === "repair_permissions" ? "consent" : "select_account"
  );
  return url;
}

function failureReason(value: unknown): AzureDevOpsEntraFailureReason {
  const error = tokenErrorSchema.safeParse(value);
  if (!error.success) return "invalid_response";
  const reason = tokenFailureReasonSchema.safeParse(error.data.error);
  return reason.success ? reason.data : "unknown_oauth_error";
}

function normalizeAzureDevOpsPermission(scope: string): string | null {
  const normalized = scope.toLowerCase();
  if (STANDARD_RESPONSE_SCOPES.has(normalized)) return null;
  for (const prefix of AZURE_DEVOPS_SCOPE_PREFIXES) {
    if (normalized.startsWith(prefix.toLowerCase())) {
      return normalized.slice(prefix.length);
    }
  }
  return normalized;
}

function validateGrantedPermissions(
  scope: string | undefined,
  missingPermissionCode: "invalid_grant" | "reconnect_required"
): readonly AzureDevOpsEntraConfiguredPermission[] {
  if (!scope) {
    throw new AzureDevOpsEntraProviderError(
      missingPermissionCode,
      "Microsoft Entra did not confirm the required Azure DevOps permissions.",
      "consent_required"
    );
  }

  const granted = new Set<string>();
  for (const responseScope of scope.split(/\s+/)) {
    const permission = normalizeAzureDevOpsPermission(responseScope);
    if (permission) granted.add(permission);
  }
  const required = new Set<string>(azureDevOpsEntraConfiguredPermissions);
  const hasUnexpectedPermission = [...granted].some((permission) => !required.has(permission));
  if (hasUnexpectedPermission) {
    throw new AzureDevOpsEntraProviderError(
      "provider_response",
      "Microsoft Entra returned an unexpected Azure DevOps permission.",
      "invalid_scope"
    );
  }
  const hasEveryPermission = azureDevOpsEntraConfiguredPermissions.every((permission) =>
    granted.has(permission)
  );
  if (!hasEveryPermission || granted.size !== azureDevOpsEntraConfiguredPermissions.length) {
    throw new AzureDevOpsEntraProviderError(
      missingPermissionCode,
      "Microsoft Entra did not confirm the required Azure DevOps permissions.",
      "consent_required"
    );
  }
  return [...azureDevOpsEntraConfiguredPermissions];
}

function validatePreviouslyGrantedPermissions(
  permissions: readonly AzureDevOpsEntraConfiguredPermission[]
): readonly AzureDevOpsEntraConfiguredPermission[] {
  const normalized = new Set<string>(permissions);
  if (
    normalized.size !== azureDevOpsEntraConfiguredPermissions.length ||
    !azureDevOpsEntraConfiguredPermissions.every((permission) => normalized.has(permission))
  ) {
    throw new AzureDevOpsEntraProviderError(
      "reconnect_required",
      "Microsoft Entra authorization must be renewed.",
      "consent_required"
    );
  }
  return [...azureDevOpsEntraConfiguredPermissions];
}

async function boundedJson(response: Response): Promise<unknown> {
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > RESPONSE_LIMIT_BYTES) {
    await cancelResponseBody(response);
    throw new AzureDevOpsEntraProviderError(
      "provider_response",
      "Microsoft Entra returned an oversized response."
    );
  }
  if (!response.body) {
    throw new AzureDevOpsEntraProviderError(
      "provider_response",
      "Microsoft Entra returned an invalid response.",
      "invalid_response"
    );
  }
  const reader = response.body.getReader();
  try {
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > RESPONSE_LIMIT_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // The size violation remains authoritative.
        }
        throw new AzureDevOpsEntraProviderError(
          "provider_response",
          "Microsoft Entra returned an oversized response."
        );
      }
      chunks.push(result.value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch (error) {
    if (error instanceof AzureDevOpsEntraProviderError) throw error;
    throw new AzureDevOpsEntraProviderError(
      "provider_response",
      "Microsoft Entra returned an invalid response.",
      "invalid_response",
      { cause: error }
    );
  }
}

async function cancelResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // The status is already authoritative for the static transient failure.
  }
}

async function tokenRequest(input: {
  body: URLSearchParams;
  code: "invalid_grant" | "reconnect_required";
  fetch?: ProviderFetch;
}): Promise<unknown> {
  let response: Response;
  try {
    response = await (input.fetch ?? fetch)(TOKEN_ENDPOINT, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: input.body
    });
  } catch (error) {
    throw new AzureDevOpsEntraProviderError(
      "provider_response",
      "Microsoft Entra authorization is temporarily unavailable.",
      "network_error",
      { cause: error }
    );
  }
  if (response.status === 429) {
    await cancelResponseBody(response);
    throw new AzureDevOpsEntraProviderError(
      "provider_response",
      "Microsoft Entra authorization is temporarily unavailable.",
      "rate_limited"
    );
  }
  if (response.status >= 500) {
    await cancelResponseBody(response);
    throw new AzureDevOpsEntraProviderError(
      "provider_response",
      "Microsoft Entra authorization is temporarily unavailable.",
      "provider_unavailable"
    );
  }
  const value = await boundedJson(response);
  if (!response.ok) {
    const reason = failureReason(value);
    const transientReason =
      reason === "server_error" || reason === "temporarily_unavailable"
        ? "provider_unavailable"
        : null;
    const configurationFailure = new Set<AzureDevOpsEntraFailureReason>([
      "invalid_client",
      "invalid_request",
      "invalid_resource",
      "invalid_scope",
      "unauthorized_client",
      "unsupported_grant_type"
    ]).has(reason);
    if (transientReason || configurationFailure) {
      throw new AzureDevOpsEntraProviderError(
        "provider_response",
        transientReason
          ? "Microsoft Entra authorization is temporarily unavailable."
          : "Microsoft Entra rejected the configured authorization request.",
        transientReason ?? reason
      );
    }
    throw new AzureDevOpsEntraProviderError(
      input.code,
      input.code === "invalid_grant"
        ? "Microsoft Entra rejected the authorization code."
        : "Microsoft Entra authorization must be renewed.",
      reason
    );
  }
  return value;
}

function createTenantRemoteJwks(tenantId: string): JWTVerifyGetKey {
  return createRemoteJWKSet(
    new URL(`https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`)
  );
}

export function createAzureDevOpsEntraIdTokenVerifier(
  resolveTenantJwks: TenantJwksResolver = createTenantRemoteJwks
): (input: {
  idToken: string;
  clientId: string;
  nonce: string;
}) => Promise<AzureDevOpsEntraIdentity> {
  return async ({ idToken, clientId, nonce }) => {
    const parsedClientId = entraGuidSchema.safeParse(clientId);
    if (!parsedClientId.success) {
      throw new AzureDevOpsEntraProviderError(
        "invalid_configuration",
        "The Microsoft Entra client ID is invalid."
      );
    }
    const parsedNonce = parseTransactionValue(nonce, "nonce");
    let unverifiedTenant: z.infer<typeof unverifiedTenantSchema>;
    try {
      const parsed = unverifiedTenantSchema.safeParse(decodeJwt(idToken));
      if (!parsed.success) throw parsed.error;
      unverifiedTenant = parsed.data;
    } catch (error) {
      throw new AzureDevOpsEntraProviderError(
        "invalid_identity",
        "The Microsoft Entra identity could not be verified.",
        undefined,
        { cause: error }
      );
    }
    const expectedIssuer = `https://login.microsoftonline.com/${unverifiedTenant.tid}/v2.0`;
    if (!safeEqual(unverifiedTenant.iss, expectedIssuer)) {
      throw new AzureDevOpsEntraProviderError(
        "invalid_identity",
        "The Microsoft Entra identity could not be verified."
      );
    }
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(idToken, resolveTenantJwks(unverifiedTenant.tid), {
        algorithms: ["RS256"],
        audience: parsedClientId.data,
        issuer: expectedIssuer,
        requiredClaims: ["iss", "sub", "tid", "oid", "nonce", "iat", "exp"]
      }));
    } catch (error) {
      throw new AzureDevOpsEntraProviderError(
        "invalid_identity",
        "The Microsoft Entra identity could not be verified.",
        undefined,
        { cause: error }
      );
    }
    const identity = verifiedIdentitySchema.safeParse(payload);
    if (
      !identity.success ||
      !safeEqual(identity.data.nonce, parsedNonce) ||
      !safeEqual(identity.data.tid, unverifiedTenant.tid)
    ) {
      throw new AzureDevOpsEntraProviderError(
        "invalid_identity",
        "The Microsoft Entra identity could not be verified."
      );
    }
    if (!safeEqual(identity.data.iss, expectedIssuer)) {
      throw new AzureDevOpsEntraProviderError(
        "invalid_identity",
        "The Microsoft Entra identity could not be verified."
      );
    }
    if (identity.data.tid === MICROSOFT_ACCOUNT_TENANT_ID) {
      throw new AzureDevOpsEntraProviderError(
        "unsupported_account",
        "Azure DevOps currently requires a work or school account for this connection."
      );
    }
    return {
      issuer: expectedIssuer,
      tenantId: identity.data.tid,
      objectId: identity.data.oid,
      subject: identity.data.sub,
      displayName: projectDisplayName(payload.name)
    };
  };
}

export async function exchangeAzureDevOpsEntraAuthorizationCode(input: {
  config: AzureDevOpsEntraOAuthConfiguration;
  code: string;
  codeVerifier: string;
  nonce: string;
  now?: Date;
  fetch?: ProviderFetch;
  verifyIdToken?: ReturnType<typeof createAzureDevOpsEntraIdTokenVerifier>;
}): Promise<AzureDevOpsEntraTokenGrant> {
  const config = parseConfiguration(input.config);
  const code = boundedOpaqueValueSchema.safeParse(input.code);
  if (!code.success) {
    throw new AzureDevOpsEntraProviderError(
      "invalid_grant",
      "The Microsoft Entra authorization code is invalid."
    );
  }
  parseTransactionValue(input.codeVerifier, "PKCE verifier");
  parseTransactionValue(input.nonce, "nonce");
  const value = await tokenRequest({
    code: "invalid_grant",
    fetch: input.fetch,
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code: code.data,
      code_verifier: input.codeVerifier,
      grant_type: "authorization_code",
      redirect_uri: config.callbackUrl,
      scope: AZURE_DEVOPS_ENTRA_AUTHORIZATION_SCOPES.join(" ")
    })
  });
  const parsed = tokenResponseSchema.safeParse(value);
  if (!parsed.success) {
    throw new AzureDevOpsEntraProviderError(
      "provider_response",
      "Microsoft Entra returned an invalid authorization grant.",
      "invalid_response",
      { cause: parsed.error }
    );
  }
  const grantedPermissions = validateGrantedPermissions(parsed.data.scope, "invalid_grant");
  const verifyIdToken = input.verifyIdToken ?? createAzureDevOpsEntraIdTokenVerifier();
  const identity = await verifyIdToken({
    idToken: parsed.data.id_token,
    clientId: config.clientId,
    nonce: input.nonce
  });
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token,
    expiresAt: new Date((input.now ?? new Date()).getTime() + parsed.data.expires_in * 1_000),
    grantedPermissions,
    identity
  };
}

export async function refreshAzureDevOpsEntraAccessToken(input: {
  config: AzureDevOpsEntraOAuthConfiguration;
  refreshToken: string;
  confirmedPermissions: readonly AzureDevOpsEntraConfiguredPermission[];
  now?: Date;
  fetch?: ProviderFetch;
}): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  grantedPermissions: readonly AzureDevOpsEntraConfiguredPermission[];
}> {
  const config = parseConfiguration(input.config);
  const confirmedPermissions = validatePreviouslyGrantedPermissions(input.confirmedPermissions);
  const refreshToken = boundedOpaqueValueSchema.safeParse(input.refreshToken);
  if (!refreshToken.success) {
    throw new AzureDevOpsEntraProviderError(
      "reconnect_required",
      "Microsoft Entra authorization must be renewed."
    );
  }
  const value = await tokenRequest({
    code: "reconnect_required",
    fetch: input.fetch,
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: "refresh_token",
      refresh_token: refreshToken.data,
      scope: AZURE_DEVOPS_ENTRA_AUTHORIZATION_SCOPES.join(" ")
    })
  });
  const parsed = refreshResponseSchema.safeParse(value);
  if (!parsed.success) {
    throw new AzureDevOpsEntraProviderError(
      "provider_response",
      "Microsoft Entra returned an invalid refreshed grant.",
      "invalid_response",
      { cause: parsed.error }
    );
  }
  const grantedPermissions = parsed.data.scope
    ? validateGrantedPermissions(parsed.data.scope, "reconnect_required")
    : confirmedPermissions;
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token ?? refreshToken.data,
    expiresAt: new Date((input.now ?? new Date()).getTime() + parsed.data.expires_in * 1_000),
    grantedPermissions
  };
}
