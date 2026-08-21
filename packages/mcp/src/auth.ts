import { createHmac } from "node:crypto";

import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { z } from "zod";

import type { EnabledMcpConfig, WorkosMcpConfig } from "./config";
import { uredanMcpScopes, uredanMcpStandardIdentityGrantScopes } from "./metadata";
import { McpProviderError, resolveStandaloneConnectAuthorization } from "./workos";

const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const providerIdSchema = z.string().trim().min(1).max(500);
const ownerClaimSchema = z.uuid();
const scopeSchema = z.enum(uredanMcpScopes);
const scopeClaimSchema = z.union([z.string(), z.array(z.string())]);
const workosIdentityScopeSchema = z.enum(["openid", "profile", "email", "offline_access"]);
const resolvedAuthorizationSchema = z.object({
  ownerId: ownerClaimSchema,
  scopes: z.array(z.string())
});
const verifiedWorkosTokenSchema = z
  .object({
    client_id: providerIdSchema,
    exp: z.number().int().positive(),
    sid: providerIdSchema,
    scope: scopeClaimSchema.optional(),
    scopes: scopeClaimSchema.optional(),
    sub: ownerClaimSchema
  })
  .passthrough();

export interface McpGrantAuthorization {
  readonly grantId: string;
  readonly revoked: boolean;
}

export interface McpGrantStore {
  authorize(input: {
    readonly clientId: string;
    readonly ownerId: string;
    readonly scopes: readonly string[];
    readonly sessionIdHash: string;
    readonly tokenSubjectHash: string;
  }): Promise<McpGrantAuthorization>;
}

export interface VerifiedMcpPrincipal {
  readonly authInfo: AuthInfo;
  readonly clientId: string;
  readonly grantId: string;
  readonly ownerId: string;
  readonly scopes: readonly z.output<typeof scopeSchema>[];
}

export interface WorkosTokenVerifierDependencies {
  readonly grantStore: McpGrantStore;
  readonly resolveAuthorization?: (input: {
    readonly clientId: string;
    readonly ownerId: string;
  }) => Promise<unknown>;
  readonly verifyJwt?: (token: string, config: WorkosMcpConfig) => Promise<JWTPayload>;
}

export const mcpAuthenticationFailureReasons = [
  "credential_invalid",
  "jwt_rejected",
  "scope_mismatch",
  "provider_authorization_failed",
  "provider_scope_missing",
  "owner_resolution_failed",
  "local_grant_failed",
  "local_grant_revoked",
  "internal"
] as const;

export type McpAuthenticationFailureReason = (typeof mcpAuthenticationFailureReasons)[number];

export class McpAuthenticationError extends Error {
  readonly providerOperation: string | null;
  readonly providerStatus: number | null;
  readonly reason: McpAuthenticationFailureReason;

  constructor(
    reason: McpAuthenticationFailureReason = "credential_invalid",
    details: {
      readonly providerOperation?: string | null;
      readonly providerStatus?: number | null;
    } = {}
  ) {
    super("Invalid bearer token.");
    this.name = "McpAuthenticationError";
    this.providerOperation = details.providerOperation ?? null;
    this.providerStatus = details.providerStatus ?? null;
    this.reason = reason;
  }
}

function authenticationFailure(
  reason: McpAuthenticationFailureReason,
  cause?: unknown
): McpAuthenticationError {
  return new McpAuthenticationError(
    reason,
    cause instanceof McpProviderError
      ? { providerOperation: cause.operation, providerStatus: cause.status }
      : undefined
  );
}

function opaqueDigest(value: string, secret: string, purpose: string): string {
  return createHmac("sha256", secret)
    .update("uredan-mcp-v1")
    .update("\0")
    .update(purpose)
    .update("\0")
    .update(value)
    .digest("hex");
}

function parseScopes(payload: object): readonly z.output<typeof scopeSchema>[] {
  const claims = payload as Record<string, unknown>;
  const claim = claims.scope ?? claims.scopes;
  const values =
    typeof claim === "string"
      ? claim.split(/\s+/).filter(Boolean)
      : Array.isArray(claim)
        ? claim
        : [];
  return [
    ...new Set(
      values.flatMap((scope) => {
        const parsed = scopeSchema.safeParse(scope);
        return parsed.success ? [parsed.data] : [];
      })
    )
  ];
}

function resolveProviderScopes(scopes: readonly string[]): readonly z.output<typeof scopeSchema>[] {
  const capabilityScopes = parseScopes({ scopes });
  if (capabilityScopes.length > 0) return capabilityScopes;

  const identityScopes = [...new Set(scopes)];
  const isStandardIdentityGrant =
    identityScopes.includes("openid") &&
    identityScopes.every((scope) => workosIdentityScopeSchema.safeParse(scope).success);
  return isStandardIdentityGrant ? uredanMcpStandardIdentityGrantScopes : [];
}

async function defaultVerifyJwt(token: string, config: WorkosMcpConfig): Promise<JWTPayload> {
  const jwks = createRemoteJWKSet(new URL(config.jwksUrl), {
    timeoutDuration: 5_000,
    cooldownDuration: 30_000
  });
  const result = await jwtVerify(token, jwks, {
    audience: config.resourceUrl,
    issuer: config.issuer,
    algorithms: ["RS256"]
  });
  return result.payload;
}

export async function verifyWorkosMcpToken(
  token: string,
  config: WorkosMcpConfig,
  dependencies: WorkosTokenVerifierDependencies
): Promise<VerifiedMcpPrincipal> {
  if (!token || token.length > 16_384 || /\s/.test(token)) {
    throw new McpAuthenticationError("credential_invalid");
  }

  try {
    let payload: z.output<typeof verifiedWorkosTokenSchema>;
    try {
      payload = verifiedWorkosTokenSchema.parse(
        await (dependencies.verifyJwt ?? defaultVerifyJwt)(token, config)
      );
      if (payload.exp <= Math.floor(Date.now() / 1000)) {
        throw new Error("Expired token.");
      }
    } catch (error) {
      throw authenticationFailure("jwt_rejected", error);
    }
    const jwtScopes = parseScopes(payload);

    let resolved: z.output<typeof resolvedAuthorizationSchema>;
    try {
      resolved = resolvedAuthorizationSchema.parse(
        await (
          dependencies.resolveAuthorization ??
          ((input) => resolveStandaloneConnectAuthorization(config, input))
        )({ ownerId: payload.sub, clientId: payload.client_id })
      );
    } catch (error) {
      throw authenticationFailure("provider_authorization_failed", error);
    }

    const providerScopes = resolveProviderScopes(resolved.scopes);
    if (providerScopes.length === 0) {
      throw new McpAuthenticationError("provider_scope_missing");
    }
    const scopes =
      jwtScopes.length === 0
        ? providerScopes
        : jwtScopes.filter((scope) => providerScopes.includes(scope));
    if (jwtScopes.length > 0 && scopes.length === 0) {
      throw new McpAuthenticationError("scope_mismatch");
    }

    const ownerClaim = payload["urn:uredan:owner_id"];
    const ownerId = resolved.ownerId;
    try {
      if (ownerClaim !== undefined && ownerClaimSchema.parse(ownerClaim) !== ownerId) {
        throw new Error("Owner claim mismatch.");
      }
    } catch (error) {
      throw authenticationFailure("owner_resolution_failed", error);
    }

    const tokenSubjectHash = digestSchema.parse(
      opaqueDigest(payload.sub, config.grantHashSecret, "subject")
    );
    const sessionIdHash = digestSchema.parse(
      opaqueDigest(payload.sid, config.grantHashSecret, "session")
    );
    let grant: McpGrantAuthorization;
    try {
      grant = await dependencies.grantStore.authorize({
        clientId: payload.client_id,
        ownerId,
        scopes,
        sessionIdHash,
        tokenSubjectHash
      });
    } catch (error) {
      throw authenticationFailure("local_grant_failed", error);
    }
    if (grant.revoked) throw new McpAuthenticationError("local_grant_revoked");

    const authInfo: AuthInfo = {
      token,
      clientId: payload.client_id,
      scopes: [...scopes],
      expiresAt: payload.exp,
      resource: new URL(config.resourceUrl),
      extra: {
        ownerId,
        grantId: grant.grantId,
        sessionIdHash
      }
    };
    return {
      authInfo,
      clientId: payload.client_id,
      grantId: grant.grantId,
      ownerId,
      scopes
    };
  } catch (error) {
    if (error instanceof McpAuthenticationError) throw error;
    throw authenticationFailure("internal", error);
  }
}

const mockPayloadSchema = z
  .object({
    clientId: providerIdSchema,
    exp: z.number().int().positive(),
    ownerId: ownerClaimSchema,
    scopes: z.array(scopeSchema).min(1),
    sessionId: providerIdSchema
  })
  .strict();

export function createMockMcpToken(
  config: EnabledMcpConfig,
  payload: z.input<typeof mockPayloadSchema>
): string {
  if (config.authMode !== "mock") throw new McpAuthenticationError();
  const encoded = Buffer.from(JSON.stringify(mockPayloadSchema.parse(payload))).toString(
    "base64url"
  );
  const signature = opaqueDigest(encoded, config.grantHashSecret, "mock-token");
  return `${encoded}.${signature}`;
}

export async function verifyMockMcpToken(
  token: string,
  config: EnabledMcpConfig,
  grantStore: McpGrantStore
): Promise<VerifiedMcpPrincipal> {
  if (config.authMode !== "mock") throw new McpAuthenticationError();
  try {
    const [encoded, signature, extra] = token.split(".");
    if (!encoded || !signature || extra) throw new McpAuthenticationError();
    const expected = opaqueDigest(encoded, config.grantHashSecret, "mock-token");
    if (signature !== expected) throw new McpAuthenticationError();
    const payload = mockPayloadSchema.parse(
      JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"))
    );
    if (payload.exp <= Math.floor(Date.now() / 1000)) throw new McpAuthenticationError();
    const sessionIdHash = opaqueDigest(payload.sessionId, config.grantHashSecret, "session");
    const tokenSubjectHash = opaqueDigest(payload.ownerId, config.grantHashSecret, "subject");
    const grant = await grantStore.authorize({
      clientId: payload.clientId,
      ownerId: payload.ownerId,
      scopes: payload.scopes,
      sessionIdHash,
      tokenSubjectHash
    });
    if (grant.revoked) throw new McpAuthenticationError();
    const authInfo: AuthInfo = {
      token,
      clientId: payload.clientId,
      scopes: payload.scopes,
      expiresAt: payload.exp,
      resource: new URL(config.resourceUrl),
      extra: {
        ownerId: payload.ownerId,
        grantId: grant.grantId,
        sessionIdHash
      }
    };
    return {
      authInfo,
      clientId: payload.clientId,
      grantId: grant.grantId,
      ownerId: payload.ownerId,
      scopes: payload.scopes
    };
  } catch (error) {
    if (error instanceof McpAuthenticationError) throw error;
    throw new McpAuthenticationError();
  }
}

export function mcpPrincipalFromAuthInfo(authInfo: AuthInfo): {
  ownerId: string;
  credentialId: string;
  scopes: readonly z.output<typeof scopeSchema>[];
} {
  const ownerId = ownerClaimSchema.parse(authInfo.extra?.ownerId);
  const grantId = providerIdSchema.parse(authInfo.extra?.grantId);
  const scopes = [
    ...new Set(
      authInfo.scopes.flatMap((scope) => {
        const parsed = scopeSchema.safeParse(scope);
        return parsed.success ? [parsed.data] : [];
      })
    )
  ];
  if (scopes.length === 0) throw new McpAuthenticationError();
  return {
    ownerId,
    credentialId: grantId,
    scopes
  };
}
