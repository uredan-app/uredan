import { z } from "zod";

const booleanFlagSchema = z.enum(["true", "false"]).optional();
const authModeSchema = z.enum(["disabled", "mock", "workos"]);

export interface McpEnvironment {
  readonly NEXT_PUBLIC_APP_URL?: string;
  readonly NODE_ENV?: string;
  readonly UREDAN_MCP_AUTH_MODE?: string;
  readonly UREDAN_MCP_ENABLED?: string;
  readonly UREDAN_MCP_RESOURCE_URL?: string;
  readonly UREDAN_MCP_ROLLOUT_OWNER_IDS?: string;
  readonly UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS?: string;
  readonly RATE_LIMIT_SECRET?: string;
  readonly VERCEL_ENV?: string;
  readonly WORKOS_API_KEY?: string;
  readonly WORKOS_AUTHKIT_DOMAIN?: string;
}

interface McpConfigBase {
  readonly appOrigin: string;
  readonly enabled: boolean;
  readonly resourceUrl: string;
}

export interface DisabledMcpConfig extends McpConfigBase {
  readonly authMode: "disabled";
  readonly enabled: false;
}

export interface MockMcpConfig extends McpConfigBase {
  readonly authMode: "mock";
  readonly enabled: true;
  readonly grantHashSecret: string;
  readonly rolloutOwnerIds: readonly string[] | null;
}

export interface WorkosMcpConfig extends McpConfigBase {
  readonly apiKey: string;
  readonly authKitDomain: string;
  readonly authMode: "workos";
  readonly enabled: true;
  readonly grantHashSecret: string;
  readonly issuer: string;
  readonly jwksUrl: string;
  readonly rolloutOwnerIds: readonly string[] | null;
}

export type EnabledMcpConfig = MockMcpConfig | WorkosMcpConfig;
export type McpConfig = DisabledMcpConfig | EnabledMcpConfig;

function exactOrigin(value: string | undefined, name: string, fallback?: string): string {
  const candidate = value?.trim() || fallback;
  if (!candidate) throw new Error(`${name} is required.`);

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error(`${name} must be an absolute URL.`);
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error(`${name} must contain only an origin.`);
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error(`${name} must use HTTP or HTTPS.`);
  }
  return url.origin;
}

function resourceUrl(environment: McpEnvironment, appOrigin: string): string {
  const candidate =
    environment.UREDAN_MCP_RESOURCE_URL?.trim() || new URL("/mcp", appOrigin).toString();
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new Error("UREDAN_MCP_RESOURCE_URL must be an absolute URL.");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/mcp"
  ) {
    throw new Error("UREDAN_MCP_RESOURCE_URL must be the exact absolute /mcp URL.");
  }
  if (url.origin !== appOrigin) {
    throw new Error("UREDAN_MCP_RESOURCE_URL must use NEXT_PUBLIC_APP_URL origin.");
  }
  if (
    (environment.VERCEL_ENV || environment.NODE_ENV === "production") &&
    url.protocol !== "https:"
  ) {
    throw new Error("Deployed UREDAN_MCP_RESOURCE_URL must use HTTPS.");
  }
  return url.toString().replace(/\/$/, "");
}

function requiredSecret(value: string | undefined, name: string, minimum = 1): string {
  const secret = value?.trim();
  if (!secret || secret.length < minimum) {
    throw new Error(`${name} must contain at least ${minimum} characters.`);
  }
  return secret;
}

const rolloutOwnerIdSchema = z.uuid();

function parseRolloutOwnerIds(value: string | undefined, name: string): readonly string[] | null {
  const candidate = value?.trim();
  if (!candidate) return null;
  const ownerIds = candidate
    .split(",")
    .map((ownerId) => rolloutOwnerIdSchema.parse(ownerId.trim()));
  if (ownerIds.length > 25 || new Set(ownerIds).size !== ownerIds.length) {
    throw new Error(`${name} must contain at most 25 unique owner IDs.`);
  }
  return ownerIds;
}

function rolloutOwnerIds(
  environment: McpEnvironment,
  production: boolean
): readonly string[] | null {
  const mcpOwners = parseRolloutOwnerIds(
    environment.UREDAN_MCP_ROLLOUT_OWNER_IDS,
    "UREDAN_MCP_ROLLOUT_OWNER_IDS"
  );
  const googleOwners = parseRolloutOwnerIds(
    environment.UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS,
    "UREDAN_GOOGLE_CALENDAR_ROLLOUT_OWNER_IDS"
  );
  const owners =
    mcpOwners && googleOwners
      ? mcpOwners.filter((ownerId) => googleOwners.includes(ownerId))
      : (mcpOwners ?? googleOwners);
  if (production && (!owners || owners.length === 0)) {
    throw new Error("Production MCP requires an explicit protected owner rollout cohort.");
  }
  return owners;
}

export function isMcpOwnerInRollout(config: EnabledMcpConfig, ownerId: string): boolean {
  const parsedOwnerId = rolloutOwnerIdSchema.safeParse(ownerId);
  return (
    parsedOwnerId.success &&
    (config.rolloutOwnerIds === null || config.rolloutOwnerIds.includes(parsedOwnerId.data))
  );
}

export function resolveMcpConfig(
  environment: McpEnvironment = process.env,
  options: { readonly requireProductionRolloutCohort?: boolean } = {}
): McpConfig {
  const enabledFlag = booleanFlagSchema.parse(environment.UREDAN_MCP_ENABLED);
  const enabled = enabledFlag === "true";
  const appOrigin = exactOrigin(
    environment.NEXT_PUBLIC_APP_URL,
    "NEXT_PUBLIC_APP_URL",
    "http://localhost:3000"
  );
  const canonicalResourceUrl = resourceUrl(environment, appOrigin);

  if (!enabled) {
    return {
      appOrigin,
      authMode: "disabled",
      enabled: false,
      resourceUrl: canonicalResourceUrl
    };
  }

  const configuredMode = environment.UREDAN_MCP_AUTH_MODE;
  if (!configuredMode) {
    throw new Error("UREDAN_MCP_AUTH_MODE is required when MCP is enabled.");
  }
  const authMode = authModeSchema.parse(configuredMode);
  const deployed = Boolean(environment.VERCEL_ENV) || environment.NODE_ENV === "production";
  const production =
    environment.VERCEL_ENV === "production" || environment.NODE_ENV === "production";
  if (authMode === "disabled") {
    throw new Error("UREDAN_MCP_AUTH_MODE=disabled cannot enable MCP.");
  }
  if (production && authMode !== "workos") {
    throw new Error("Production MCP must use WorkOS authentication.");
  }
  if (authMode === "mock" && deployed) {
    throw new Error("Mock MCP authentication is not allowed in deployed environments.");
  }

  const grantHashSecret = requiredSecret(environment.RATE_LIMIT_SECRET, "RATE_LIMIT_SECRET", 32);
  const protectedOwnerIds = rolloutOwnerIds(
    environment,
    production && options.requireProductionRolloutCohort !== false
  );
  if (authMode === "mock") {
    return {
      appOrigin,
      authMode,
      enabled: true,
      grantHashSecret,
      rolloutOwnerIds: protectedOwnerIds,
      resourceUrl: canonicalResourceUrl
    };
  }

  const authKitDomain = exactOrigin(environment.WORKOS_AUTHKIT_DOMAIN, "WORKOS_AUTHKIT_DOMAIN");
  if (new URL(authKitDomain).protocol !== "https:") {
    throw new Error("WORKOS_AUTHKIT_DOMAIN must use HTTPS.");
  }

  return {
    apiKey: requiredSecret(environment.WORKOS_API_KEY, "WORKOS_API_KEY"),
    appOrigin,
    authKitDomain,
    authMode,
    enabled: true,
    grantHashSecret,
    issuer: authKitDomain,
    jwksUrl: new URL("/oauth2/jwks", authKitDomain).toString(),
    rolloutOwnerIds: protectedOwnerIds,
    resourceUrl: canonicalResourceUrl
  };
}
