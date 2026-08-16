import { createHmac } from "node:crypto";

import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { z } from "zod";

import type { EnabledMcpConfig, WorkosMcpConfig } from "./config";
import { uredanMcpScopes } from "./metadata";
import {
  McpProviderError,
  resolveStandaloneConnectAuthorization,
  resolveStandaloneConnectOwnerId
} from "./workos";

const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const providerIdSchema = z.string().trim().min(1).max(500);
const ownerClaimSchema = z.uuid();
const scopeSchema = z.enum(uredanMcpScopes);
const scopeClaimSchema = z.union([z.string(), z.array(z.string())]);
const resolvedAuthorizationSchema = z.object({
  ownerId: ownerClaimSchema,
  scopes: z.array(z.string())
});
const introspectionSchema = z.discriminatedUnion("active", [
  z.object({ active: z.literal(false) }).passthrough(),
  z
    .object({
      active: z.literal(true),
      aud: z.union([z.string(), z.array(z.string())]),
      client_id: providerIdSchema,
      exp: z.number().int().positive(),
      iss: z.url(),
      sid: providerIdSchema,
      scope: scopeClaimSchema.optional(),
      scopes: scopeClaimSchema.optional(),
      sub: providerIdSchema,
      token_type: z.literal("access_token")
    })
    .passthrough()
]);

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
  readonly introspect?: (token: string) => Promise<unknown>;
  readonly resolveAuthorization?: (input: {
    readonly clientId: string;
    readonly providerUserId: string;
  }) => Promise<unknown>;
  readonly resolveOwnerId?: (providerUserId: string) => Promise<unknown>;
  readonly verifyJwt?: (token: string, config: WorkosMcpConfig) => Promise<JWTPayload>;
}

export const mcpAuthenticationFailureReasons = [
  "credential_invalid",
  "jwt_rejected",
  "introspection_failed",
  "token_inactive",
  "token_binding_invalid",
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

function audienceContains(audience: string | readonly string[], expected: string): boolean {
  return typeof audience === "string"
    ? audience === expected
    : audience.some((candidate) => candidate === expected);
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

async function defaultIntrospect(token: string, config: WorkosMcpConfig): Promise<unknown> {
  const body = new URLSearchParams({
    client_id: config.introspectionClientId,
    client_secret: config.introspectionClientSecret,
    token,
    token_type_hint: "access_token"
  });
  const response = await fetch(new URL("/oauth2/introspection", config.authKitDomain), {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body,
    redirect: "error",
    signal: AbortSignal.timeout(5_000)
  });
  if (!response.ok) throw new McpProviderError("introspect", response.status);
  try {
    return await response.json();
  } catch {
    throw new McpProviderError("introspect-response", response.status);
  }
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
    let payload: JWTPayload;
    let sub: string;
    let sid: string;
    try {
      payload = await (dependencies.verifyJwt ?? defaultVerifyJwt)(token, config);
      sub = providerIdSchema.parse(payload.sub);
      sid = providerIdSchema.parse(payload.sid);
    } catch (error) {
      throw authenticationFailure("jwt_rejected", error);
    }
    const jwtScopes = parseScopes(payload);

    let introspection: z.output<typeof introspectionSchema>;
    try {
      const rawIntrospection = await (
        dependencies.introspect ?? ((value) => defaultIntrospect(value, config))
      )(token);
      introspection = introspectionSchema.parse(rawIntrospection);
    } catch (error) {
      throw authenticationFailure("introspection_failed", error);
    }
    if (!introspection.active) {
      throw new McpAuthenticationError("token_inactive");
    }
    if (
      introspection.iss !== config.issuer ||
      !audienceContains(introspection.aud, config.resourceUrl) ||
      introspection.sub !== sub ||
      introspection.sid !== sid ||
      introspection.exp <= Math.floor(Date.now() / 1000)
    ) {
      throw new McpAuthenticationError("token_binding_invalid");
    }

    const introspectionScopes = parseScopes(introspection);
    let scopes =
      jwtScopes.length > 0 && introspectionScopes.length > 0
        ? jwtScopes.filter((scope) => introspectionScopes.includes(scope))
        : jwtScopes.length > 0
          ? jwtScopes
          : introspectionScopes;
    if (jwtScopes.length > 0 && introspectionScopes.length > 0 && scopes.length === 0) {
      throw new McpAuthenticationError("scope_mismatch");
    }

    const ownerClaim = payload["urn:uredan:owner_id"];
    let ownerId: string;
    if (scopes.length === 0) {
      let resolved: z.output<typeof resolvedAuthorizationSchema>;
      try {
        resolved = resolvedAuthorizationSchema.parse(
          await (
            dependencies.resolveAuthorization ??
            ((input) => resolveStandaloneConnectAuthorization(config, input))
          )({ providerUserId: sub, clientId: introspection.client_id })
        );
      } catch (error) {
        throw authenticationFailure("provider_authorization_failed", error);
      }
      scopes = parseScopes({ scopes: resolved.scopes });
      if (scopes.length === 0) throw new McpAuthenticationError("provider_scope_missing");
      ownerId = resolved.ownerId;
      try {
        if (ownerClaim !== undefined && ownerClaimSchema.parse(ownerClaim) !== ownerId) {
          throw new Error("Owner claim mismatch.");
        }
      } catch (error) {
        throw authenticationFailure("owner_resolution_failed", error);
      }
    } else {
      try {
        ownerId = ownerClaimSchema.parse(
          ownerClaim === undefined
            ? await (
                dependencies.resolveOwnerId ??
                ((providerUserId) => resolveStandaloneConnectOwnerId(config, providerUserId))
              )(sub)
            : ownerClaim
        );
      } catch (error) {
        throw authenticationFailure("owner_resolution_failed", error);
      }
    }

    const tokenSubjectHash = digestSchema.parse(
      opaqueDigest(sub, config.grantHashSecret, "subject")
    );
    const sessionIdHash = digestSchema.parse(opaqueDigest(sid, config.grantHashSecret, "session"));
    let grant: McpGrantAuthorization;
    try {
      grant = await dependencies.grantStore.authorize({
        clientId: introspection.client_id,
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
      clientId: introspection.client_id,
      scopes: [...scopes],
      expiresAt: introspection.exp,
      resource: new URL(config.resourceUrl),
      extra: {
        ownerId,
        grantId: grant.grantId,
        sessionIdHash
      }
    };
    return {
      authInfo,
      clientId: introspection.client_id,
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
