import { createHmac } from "node:crypto";

import {
  createMcpOAuthGrantRepository,
  type McpOAuthGrant,
  type McpOAuthGrantRepository
} from "@uredan/db";
import {
  deleteStandaloneConnectUser,
  isMcpOwnerInRollout,
  listAuthorizedMcpApplications,
  uredanMcpScopes,
  resolveMcpConfig,
  revokeAuthorizedMcpApplication,
  type EnabledMcpConfig,
  type McpEnvironment
} from "@uredan/mcp";

const unavailableEndpoint = "https://unavailable.invalid/mcp";
const knownScopes = new Set<string>(uredanMcpScopes);

function hasUnsafeDisplayText(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0)!;
    return (
      codePoint <= 0x1f ||
      (codePoint >= 0x7f && codePoint <= 0x9f) ||
      (codePoint >= 0x200b && codePoint <= 0x200f) ||
      (codePoint >= 0x202a && codePoint <= 0x202e) ||
      (codePoint >= 0x2060 && codePoint <= 0x206f)
    );
  });
}

export type SettingsMcpConnection = {
  id: string;
  name: string;
  scopes: string[];
  connectedAt: string | null;
  lastUsedAt: string | null;
};

export type SettingsMcpRevocationTarget = {
  applicationId: string | null;
  clientId: string;
};

export const settingsMcpConnectionIdPattern = /^mcp_[A-Za-z0-9_-]{43}$/;

export type SettingsMcpConfiguration =
  | {
      enabled: false;
      available: false;
      endpoint: typeof unavailableEndpoint;
      config: null;
    }
  | {
      enabled: true;
      available: false;
      endpoint: typeof unavailableEndpoint;
      config: null;
    }
  | {
      enabled: true;
      available: true;
      endpoint: string;
      config: EnabledMcpConfig;
    };

export class McpSettingsUnavailableError extends Error {
  constructor() {
    super("AI access is temporarily unavailable. Please try again later.");
    this.name = "McpSettingsUnavailableError";
  }
}

export function resolveSettingsMcpConfiguration(
  environment: McpEnvironment = process.env
): SettingsMcpConfiguration {
  if (environment.UREDAN_MCP_ENABLED !== "true") {
    return {
      enabled: false,
      available: false,
      endpoint: unavailableEndpoint,
      config: null
    };
  }

  try {
    const config = resolveMcpConfig(environment);
    if (!config.enabled) throw new McpSettingsUnavailableError();
    return {
      enabled: true,
      available: true,
      endpoint: config.resourceUrl,
      config
    };
  } catch {
    return {
      enabled: true,
      available: false,
      endpoint: unavailableEndpoint,
      config: null
    };
  }
}

function canonicalScopes(scopes: readonly string[]): string[] {
  return [...new Set(scopes.filter((scope) => knownScopes.has(scope)))];
}

export function providerSafeClientName(name: string): string {
  const candidate = name.trim();
  return candidate.length >= 1 && candidate.length <= 160 && !hasUnsafeDisplayText(candidate)
    ? candidate
    : "AI client";
}

export function settingsMcpConnectionId(ownerId: string, clientId: string, secret: string): string {
  const digest = createHmac("sha256", secret)
    .update("uredan-mcp-settings-connection-v1")
    .update("\0owner\0")
    .update(ownerId)
    .update("\0client\0")
    .update(clientId)
    .digest("base64url");
  return `mcp_${digest}`;
}

function settingsConnection(input: {
  clientId: string;
  grant: McpOAuthGrant | null;
  name: string;
  ownerId: string;
  scopes: readonly string[];
  secret: string;
}): SettingsMcpConnection | null {
  const scopes = canonicalScopes(input.scopes);
  if (scopes.length === 0) return null;
  return {
    id: settingsMcpConnectionId(input.ownerId, input.clientId, input.secret),
    name: providerSafeClientName(input.name),
    scopes,
    connectedAt: input.grant?.connectedAt.toISOString() ?? null,
    lastUsedAt: input.grant?.lastUsedAt?.toISOString() ?? null
  };
}

type GrantRepository = Pick<McpOAuthGrantRepository, "list" | "revokeByClient" | "revokeAll">;

export interface McpSettingsServerDependencies {
  repository?: GrantRepository;
  listAuthorized?: typeof listAuthorizedMcpApplications;
  revokeAuthorized?: typeof revokeAuthorizedMcpApplication;
  deleteStandaloneUser?: typeof deleteStandaloneConnectUser;
}

function grantRepository(dependencies: McpSettingsServerDependencies): GrantRepository {
  return dependencies.repository ?? createMcpOAuthGrantRepository();
}

export async function listSettingsMcpConnections(
  ownerId: string,
  config: EnabledMcpConfig,
  dependencies: McpSettingsServerDependencies = {}
): Promise<SettingsMcpConnection[]> {
  const grants = await grantRepository(dependencies).list(ownerId);
  const grantsByClient = new Map<string, McpOAuthGrant>();
  for (const grant of grants) {
    if (!grantsByClient.has(grant.clientId)) grantsByClient.set(grant.clientId, grant);
  }

  if (config.authMode === "mock") {
    return [...grantsByClient.values()].flatMap((grant) => {
      const connection = settingsConnection({
        clientId: grant.clientId,
        grant,
        name: "Local test client",
        ownerId,
        scopes: grant.scopes,
        secret: config.grantHashSecret
      });
      return connection ? [connection] : [];
    });
  }

  const authorized = await (dependencies.listAuthorized ?? listAuthorizedMcpApplications)(
    config,
    ownerId
  );
  const applications = new Map<
    string,
    { applicationId: string; name: string; scopes: readonly string[] }
  >();
  for (const application of authorized) {
    if (applications.has(application.clientId)) {
      throw new McpSettingsUnavailableError();
    }
    applications.set(application.clientId, {
      applicationId: application.applicationId,
      name: application.name,
      scopes: application.scopes
    });
  }

  return [...applications.entries()].flatMap(([clientId, application]) => {
    const grant = grantsByClient.get(clientId) ?? null;
    const connection = settingsConnection({
      clientId,
      grant,
      name: application.name,
      ownerId,
      scopes: grant?.scopes ?? application.scopes,
      secret: config.grantHashSecret
    });
    return connection ? [connection] : [];
  });
}

export function isSettingsMcpOwnerAllowed(config: EnabledMcpConfig, ownerId: string): boolean {
  return isMcpOwnerInRollout(config, ownerId);
}

export async function resolveSettingsMcpRevocationTarget(
  ownerId: string,
  connectionId: string,
  config: EnabledMcpConfig,
  dependencies: McpSettingsServerDependencies = {}
): Promise<SettingsMcpRevocationTarget | null> {
  if (!settingsMcpConnectionIdPattern.test(connectionId)) return null;

  if (config.authMode === "mock") {
    const matches = (await grantRepository(dependencies).list(ownerId)).filter(
      (grant) =>
        settingsMcpConnectionId(ownerId, grant.clientId, config.grantHashSecret) === connectionId
    );
    const clientIds = [...new Set(matches.map((grant) => grant.clientId))];
    if (clientIds.length > 1) throw new McpSettingsUnavailableError();
    return clientIds[0] ? { applicationId: null, clientId: clientIds[0] } : null;
  }

  const applications = await (dependencies.listAuthorized ?? listAuthorizedMcpApplications)(
    config,
    ownerId
  );
  const matches = applications.filter(
    (application) =>
      settingsMcpConnectionId(ownerId, application.clientId, config.grantHashSecret) ===
      connectionId
  );
  if (matches.length > 1) throw new McpSettingsUnavailableError();
  const application = matches[0];
  return application
    ? { applicationId: application.applicationId, clientId: application.clientId }
    : null;
}

export async function revokeSettingsMcpConnection(
  ownerId: string,
  target: SettingsMcpRevocationTarget,
  config: EnabledMcpConfig,
  dependencies: McpSettingsServerDependencies = {}
): Promise<void> {
  if (config.authMode === "workos") {
    if (!target.applicationId) throw new McpSettingsUnavailableError();
    await (dependencies.revokeAuthorized ?? revokeAuthorizedMcpApplication)(config, {
      ownerId,
      applicationId: target.applicationId
    });
  }

  await grantRepository(dependencies).revokeByClient(ownerId, target.clientId);
}

export function resolveMcpCleanupConfig(
  environment: McpEnvironment = process.env
): EnabledMcpConfig | null {
  const authMode = environment.UREDAN_MCP_AUTH_MODE;
  if (!authMode || authMode === "disabled") {
    if (environment.UREDAN_MCP_ENABLED === "true") {
      throw new McpSettingsUnavailableError();
    }
    return null;
  }

  try {
    const config = resolveMcpConfig(
      {
        ...environment,
        UREDAN_MCP_ENABLED: "true"
      },
      { requireProductionRolloutCohort: false }
    );
    if (!config.enabled) throw new McpSettingsUnavailableError();
    return config;
  } catch {
    throw new McpSettingsUnavailableError();
  }
}

export async function revokeMcpAccessForAccountDeletion(
  ownerId: string,
  environment: McpEnvironment = process.env,
  dependencies: McpSettingsServerDependencies = {}
): Promise<void> {
  const config = resolveMcpCleanupConfig(environment);
  if (!config) return;

  if (config.authMode === "workos") {
    await (dependencies.deleteStandaloneUser ?? deleteStandaloneConnectUser)(config, ownerId);
  }
  await grantRepository(dependencies).revokeAll(ownerId);
}
