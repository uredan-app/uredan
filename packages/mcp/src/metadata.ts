import type { WorkosMcpConfig } from "./config";

export interface ProtectedResourceMetadata {
  readonly authorization_servers: readonly [string];
  readonly bearer_methods_supported: readonly ["header"];
  readonly resource: string;
  readonly scopes_supported: readonly string[];
}

export const uredanMcpScopes = [
  "tasks:read",
  "tasks:write",
  "tasks:delete",
  "calendar:read",
  "calendar:write",
  "work-sources:read",
  "preferences:read",
  "preferences:write"
] as const;

// Identity-only WorkOS grants predate work sources. Keep their fixed policy
// stable so adding a newly supported scope never expands an existing grant.
export const uredanMcpStandardIdentityGrantScopes = uredanMcpScopes.filter(
  (scope) => scope !== "work-sources:read"
);

export const uredanMcpAuthorizationScopes = ["offline_access", ...uredanMcpScopes] as const;

export function protectedResourceMetadata(config: WorkosMcpConfig): ProtectedResourceMetadata {
  return {
    authorization_servers: [config.authKitDomain],
    bearer_methods_supported: ["header"],
    resource: config.resourceUrl,
    scopes_supported: [...uredanMcpAuthorizationScopes]
  };
}

export async function proxyAuthorizationServerMetadata(
  config: WorkosMcpConfig,
  request: typeof fetch = fetch
): Promise<unknown> {
  const response = await request(
    new URL("/.well-known/oauth-authorization-server", config.authKitDomain),
    {
      headers: { Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(5_000)
    }
  );
  if (!response.ok) {
    throw new Error("Authorization metadata is temporarily unavailable.");
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new Error("Authorization metadata is temporarily unavailable.");
  }
  return response.json();
}
